import {
  ANTIGRAVITY_DEFAULT_MODEL,
  ProviderDriverKind,
  type AntigravitySettings,
  type ProviderOptionDescriptor,
  type ProviderSetupError,
  type ServerProvider,
  type ServerProviderModel,
  type ServerProviderSlashCommand,
  type ServerProviderUsageLimits,
} from "@specweave-studio/contracts";
import { createModelCapabilities } from "@specweave-studio/shared/model";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type * as EffectAcpErrors from "@specweave-studio/effect-acp/errors";
import type * as EffectAcpSchema from "@specweave-studio/effect-acp/compat";

import type { AcpSessionRuntimeStartResult } from "./acp/AcpSessionRuntime.ts";
import { ANTIGRAVITY_CLI_SIGN_IN_MESSAGE } from "./AntigravityAuth.ts";
import { isAntigravityDefaultIneligibleModel } from "./acp/AntigravityAcpSupport.ts";
import type { AntigravityLauncher } from "./antigravityAuthSupport.ts";
import {
  antigravityPlanLabel,
  attachAntigravityModelSlugs,
  bindAntigravityDefaultAlias,
  parseAntigravityQuota,
} from "./antigravityUsageLimits.ts";
import { makeUnavailableUsageLimits } from "./providerUsageLimits.ts";
import type { CommandProbe } from "./commandWatch.ts";
import { makeManagedServerProvider } from "./makeManagedServerProvider.ts";
import {
  makeManualOnlyProviderMaintenanceCapabilities,
  type ProviderMaintenanceCapabilities,
} from "./providerMaintenance.ts";
import {
  buildServerProvider,
  isCommandMissingCause,
  type ServerProviderDraft,
} from "./providerSnapshot.ts";

const EMPTY_MODEL_CAPABILITIES = createModelCapabilities({ optionDescriptors: [] });
const MAX_WORKSPACE_SNAPSHOTS = 32;
const HEALTH_CHECK_TIMEOUT = "90 seconds";
const SIGN_IN_MESSAGE = "Sign in with Google to use Antigravity.";
const AUTH_UNCHECKED_MESSAGE =
  "Antigravity is installed. Google account access is not checked yet.";
// An API key or Agent Platform method signs in with the settings' credential, not Google.
const CREDENTIAL_MESSAGE = "Antigravity needs the credential set in its provider settings.";
const CREDENTIAL_UNCHECKED_MESSAGE = "Antigravity is installed. Its credential is not checked yet.";
const CLI_UNCHECKED_MESSAGE =
  "The Antigravity CLI is installed. Its sign-in is checked when a session opens.";

type SessionSetupResult = Pick<
  AcpSessionRuntimeStartResult["sessionSetupResult"],
  "configOptions" | "models"
>;

type AvailableModels = NonNullable<SessionSetupResult["models"]>["availableModels"];

const THOUGHT_LEVEL_OPTION_ID = "thought_level";

/**
 * The Antigravity CLI has one session-wide `thought_level` select, but lists
 * each model once per level it accepts (`claude-opus-5-5-high`). A model gets
 * only the levels listed for it, so Claude never offers `xhigh`. No listing
 * (the bundle's models carry the level in their own ID) means no descriptor.
 */
function thinkingLevelDescriptor(
  slug: string,
  levelConfig: EffectAcpSchema.SessionConfigOption | undefined,
  availableModels: AvailableModels | undefined,
): ProviderOptionDescriptor | undefined {
  if (levelConfig?.type !== "select" || !availableModels?.length) return undefined;
  const listed = new Set(availableModels.map((model) => model.modelId));
  const levels = levelConfig.options
    .flatMap((entry) => ("value" in entry ? [entry] : entry.options))
    .filter((level) => level.value.trim() && listed.has(`${slug}-${level.value}`));
  if (levels.length === 0) return undefined;
  // The session's level when this model accepts it, else the highest it does.
  const current = levels.some((level) => level.value === levelConfig.currentValue)
    ? levelConfig.currentValue
    : levels[levels.length - 1]!.value;
  return {
    id: levelConfig.id,
    label: levelConfig.name.trim() || "Thinking Level",
    type: "select",
    options: levels.map((level) => ({
      id: level.value,
      label: level.name.trim() || level.value,
      ...(level.value === current ? { isDefault: true } : {}),
    })),
    currentValue: current,
  };
}

/**
 * Keep the native model IDs, including model-specific thinking levels.
 * `availableModels` overrides the setup's own list, for a catalog read or
 * config update that carries only config options.
 */
export function buildAntigravityModelsFromSession(
  setup: SessionSetupResult,
  availableModels: AvailableModels | undefined = setup.models?.availableModels,
): ReadonlyArray<ServerProviderModel> {
  const config = setup.configOptions?.find(
    (option) => option.id === "model" || option.category === "model",
  );
  const levelConfig = setup.configOptions?.find((option) => option.id === THOUGHT_LEVEL_OPTION_ID);
  const agentCurrent =
    config?.type === "select" ? config.currentValue : setup.models?.currentModelId;
  const entries =
    config?.type === "select"
      ? config.options.flatMap((entry) => ("value" in entry ? [entry] : entry.options))
      : config === undefined
        ? (setup.models?.availableModels.map((model) => ({
            value: model.modelId,
            name: model.name,
          })) ?? [])
        : [];
  // The default alias never lands on Claude or an orchestrator. The manifest
  // default, when offered, takes the alias over later (applyManifestDefault).
  const currentValue = isAntigravityDefaultIneligibleModel(agentCurrent)
    ? entries.find(
        (entry) => entry.value.trim() && !isAntigravityDefaultIneligibleModel(entry.value),
      )?.value
    : agentCurrent;
  const seen = new Set<string>();
  return entries.flatMap((entry): ServerProviderModel[] => {
    if (!entry.value.trim() || seen.has(entry.value)) return [];
    seen.add(entry.value);
    const thinkingLevel = thinkingLevelDescriptor(entry.value, levelConfig, availableModels);
    return [
      {
        slug: entry.value,
        name: entry.name.trim() ? entry.name : entry.value,
        isCustom: false,
        ...(entry.value === currentValue
          ? { isDefault: true, aliases: [ANTIGRAVITY_DEFAULT_MODEL] }
          : {}),
        capabilities: thinkingLevel
          ? createModelCapabilities({ optionDescriptors: [thinkingLevel] })
          : EMPTY_MODEL_CAPABILITIES,
      },
    ];
  });
}

function nativeCommands(
  commands: ReadonlyArray<EffectAcpSchema.AvailableCommand>,
): ReadonlyArray<ServerProviderSlashCommand> {
  const seen = new Set<string>();
  return commands.flatMap((command): ServerProviderSlashCommand[] => {
    if (!command.name.trim() || seen.has(command.name)) return [];
    seen.add(command.name);
    const description = command.description.trim();
    const hint = command.input?.hint.trim();
    return [
      {
        name: command.name,
        ...(description ? { description } : {}),
        ...(hint ? { input: { hint } } : {}),
      },
    ];
  });
}

function isMissingInstallation(error: EffectAcpErrors.AcpError | ProviderSetupError): boolean {
  if (error._tag === "AcpSpawnError") {
    return (
      isCommandMissingCause(error.cause) ||
      (Predicate.isObject(error.cause) && error.cause.code === "ENOENT")
    );
  }
  return (
    error._tag === "ProviderSetupError" &&
    error.operation === "resolve" &&
    /not installed|missing|incomplete|does not publish/i.test(error.detail)
  );
}

interface AntigravityProviderState {
  readonly draft: ServerProviderDraft;
  readonly authRevision: number;
  readonly lastClearRevision: number;
  /**
   * The last session's model listing. A catalog read and a config update
   * carry config options only; this keeps their per-model thinking levels.
   * Cleared with the account.
   */
  readonly availableModels?: AvailableModels;
}

interface AntigravityProviderOptions {
  readonly stampIdentity: (snapshot: ServerProviderDraft) => Effect.Effect<ServerProvider>;
  readonly probe: Effect.Effect<
    EffectAcpSchema.InitializeResponse,
    EffectAcpErrors.AcpError | ProviderSetupError
  >;
  readonly supportsTextGeneration: Effect.Effect<boolean>;
  readonly maintenanceCapabilities?: ProviderMaintenanceCapabilities;
  /** Auth type and label published once a session authenticates. */
  readonly auth?: {
    readonly type: string;
    readonly label: string;
    /** Change account starts without the saved Google sign-in (browser methods only). */
    readonly freshSignIn?: boolean;
    /** The CLI uses the machine's shared sign-in, which only the CLI or the app changes. */
    readonly launcher?: AntigravityLauncher;
  };
  /** The executable looked for on this machine, so one installed later shows without a click. */
  readonly installProbe?: CommandProbe;
}

/** Health uses initialize only. Session callbacks supply account-specific metadata. */
export const makeAntigravityProvider = Effect.fn("makeAntigravityProvider")(function* (
  settings: AntigravitySettings,
  options: AntigravityProviderOptions,
) {
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  // A Google sign-in lives in the instance's profile, which the app moves to a
  // backup on sign-out and Change account. An API key or Agent Platform method
  // is the settings' credential, so neither is promised for it.
  // The CLI's sign-in is the machine's, so it is signed in and out outside Persi.
  const cli = options.auth?.launcher === "cli";
  const signInCapabilities = cli
    ? { signOut: "external" as const }
    : options.auth?.freshSignIn
      ? { signOut: "app" as const, freshSignIn: true }
      : {};
  // No method configured is the default Google sign-in.
  const usesGoogle = options.auth === undefined || options.auth.freshSignIn === true;
  const signInMessage = cli
    ? ANTIGRAVITY_CLI_SIGN_IN_MESSAGE
    : usesGoogle
      ? SIGN_IN_MESSAGE
      : CREDENTIAL_MESSAGE;
  const uncheckedMessage = cli
    ? CLI_UNCHECKED_MESSAGE
    : usesGoogle
      ? AUTH_UNCHECKED_MESSAGE
      : CREDENTIAL_UNCHECKED_MESSAGE;
  const initialDraft = {
    ...buildServerProvider({
      presentation: { displayName: "Antigravity", showInteractionModeToggle: false },
      enabled: settings.enabled,
      checkedAt,
      models: [],
      probe: {
        installed: false,
        version: null,
        status: "warning",
        // The configured method rides along so the registry can tell a saved
        // account for this method from one left by a previous configuration.
        auth: {
          status: "unknown",
          ...(options.auth ? { type: options.auth.type } : {}),
          ...signInCapabilities,
        },
        message: settings.enabled
          ? "Checking Antigravity availability."
          : "Antigravity is disabled in Persi settings.",
      },
    }),
    // Persi neither signs in nor installs the CLI.
    setup: cli
      ? { canAuthenticate: false, canInstall: false }
      : { canAuthenticate: true, canInstall: true },
    supportsConversationRollback: false,
    supportsTextGeneration: false,
    workspaceSnapshots: [],
  } satisfies ServerProviderDraft;
  const metadata = yield* SubscriptionRef.make<AntigravityProviderState>({
    draft: initialDraft,
    authRevision: 0,
    lastClearRevision: 0,
  });
  // Skills the driver discovered on disk per workspace. Session callbacks
  // rewrite the workspace entry with native commands and must keep these, or
  // the registry drops the suggestions and never re-reads the workspace.
  const discoveredSkills = new Map<string, ServerProvider["skills"]>();
  // The manifest may move the default alias off the session's current model
  // while stamping, so windows bind the alias only once the final models are known.
  const withDefaultAliasWindows = (provider: ServerProvider): ServerProvider =>
    provider.usageLimits
      ? {
          ...provider,
          usageLimits: bindAntigravityDefaultAlias(
            provider.usageLimits,
            provider.models,
            ANTIGRAVITY_DEFAULT_MODEL,
          ),
        }
      : provider;
  const stamp = (draft: ServerProviderDraft) =>
    options.stampIdentity(draft).pipe(Effect.map(withDefaultAliasWindows));
  const getSnapshot = SubscriptionRef.get(metadata).pipe(
    Effect.flatMap((state) => stamp(state.draft)),
  );

  const checkProvider = Effect.fn("checkAntigravityProvider")(function* () {
    if (!settings.enabled) return yield* getSnapshot;
    const before = yield* SubscriptionRef.get(metadata);
    const result = yield* options.probe.pipe(
      Effect.timeoutOption(HEALTH_CHECK_TIMEOUT),
      Effect.result,
    );
    const initialized =
      Result.isSuccess(result) && Option.isSome(result.success) ? result.success.value : undefined;
    const failure = Result.isFailure(result) ? result.failure : undefined;
    const missingInstallation = failure !== undefined && isMissingInstallation(failure);
    const errorMessage =
      initialized !== undefined
        ? undefined
        : failure?._tag === "ProviderSetupError"
          ? failure.detail.trim() || "Antigravity could not complete its local health check."
          : missingInstallation
            ? "Antigravity is not installed or its executable could not be found."
            : failure
              ? "Antigravity could not complete its local health check."
              : `Antigravity did not respond to its local health check within ${HEALTH_CHECK_TIMEOUT}.`;
    const supportsTextGeneration =
      initialized !== undefined ? yield* options.supportsTextGeneration : false;
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    const next = yield* SubscriptionRef.updateAndGet(metadata, (state) => {
      if (state.authRevision !== before.authRevision) return state;
      const { message: _previousMessage, ...draft } = state.draft;
      const authenticated = draft.auth.status === "authenticated";
      const message =
        errorMessage ??
        (authenticated
          ? undefined
          : draft.auth.status === "unauthenticated"
            ? signInMessage
            : uncheckedMessage);
      return {
        ...state,
        draft: {
          ...draft,
          installed: !missingInstallation,
          version: initialized?.agentInfo?.version || draft.version,
          status: errorMessage ? "error" : authenticated ? "ready" : "warning",
          checkedAt: updatedAt,
          ...(missingInstallation
            ? {
                models: [],
                slashCommands: [],
                skills: [],
                workspaceSnapshots: [],
                supportsTextGeneration: false,
              }
            : {}),
          ...(initialized !== undefined
            ? {
                supportsTextGeneration:
                  supportsTextGeneration && draft.auth.status !== "unauthenticated",
              }
            : {}),
          ...(message ? { message } : {}),
        },
      } satisfies AntigravityProviderState;
    });
    return yield* stamp(next.draft);
  });

  const maintenanceCapabilities =
    options.maintenanceCapabilities ??
    makeManualOnlyProviderMaintenanceCapabilities({
      provider: ProviderDriverKind.make("antigravity"),
      packageName: null,
    });
  const managed = yield* makeManagedServerProvider({
    resolveMaintenance: () => Effect.succeed(maintenanceCapabilities),
    getSettings: Effect.succeed(settings),
    streamSettings: Stream.empty,
    haveSettingsChanged: () => false,
    initialSnapshot: () => getSnapshot,
    checkProvider: checkProvider(),
    ...(options.installProbe ? { installProbe: options.installProbe } : {}),
    enrichSnapshot: ({ publishSnapshot }) =>
      SubscriptionRef.changes(metadata).pipe(
        Stream.runForEach((state) => stamp(state.draft).pipe(Effect.flatMap(publishSnapshot))),
      ),
  });
  // Session metadata owns the plan and quota: the managed health snapshot has
  // no account identity, so its own usage merge could carry a previous
  // sign-in's reading forward. Every published snapshot takes them from here.
  const withSessionUsage = (provider: ServerProvider) =>
    SubscriptionRef.get(metadata).pipe(
      Effect.map((state): ServerProvider => {
        const { usageLimits: _managed, ...rest } = provider;
        const usageLimits = state.draft.usageLimits;
        return usageLimits ? withDefaultAliasWindows({ ...rest, usageLimits }) : rest;
      }),
    );

  let latestCatalogRead = 0;
  const onSessionStarted = Effect.fn("AntigravityProvider.onSessionStarted")(function* (
    started: AcpSessionRuntimeStartResult,
    cwd?: string,
    readCatalog?: Effect.Effect<{
      readonly report?: string;
      /** Limits the Antigravity CLI's `agy usage --json` already parsed. */
      readonly limits?: ServerProviderUsageLimits;
      /** Why no `/usage` report was read, for the unavailable message. */
      readonly quotaNote?: string;
      readonly commands?: ReadonlyArray<EffectAcpSchema.AvailableCommand>;
      readonly configOptions?: ReadonlyArray<EffectAcpSchema.SessionConfigOption>;
    }>,
  ) {
    const before = yield* SubscriptionRef.get(metadata);
    const catalogRead = readCatalog ? ++latestCatalogRead : undefined;
    const catalog = readCatalog ? yield* readCatalog : undefined;
    const planLabel = antigravityPlanLabel(started.sessionSetupResult._meta);
    const supportsTextGeneration = yield* options.supportsTextGeneration;
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    yield* SubscriptionRef.update(metadata, (state) => {
      if (
        before.authRevision < state.lastClearRevision ||
        (catalogRead !== undefined && catalogRead !== latestCatalogRead)
      ) {
        return state;
      }
      const { message: _previousMessage, ...draft } = state.draft;
      const workspaces = draft.workspaceSnapshots ?? [];
      const workspace = cwd ? workspaces.find((entry) => entry.cwd === cwd) : undefined;
      const previous =
        draft.auth.status === "authenticated" &&
        (!planLabel || planLabel === draft.usageLimits?.planLabel)
          ? draft.usageLimits
          : undefined;
      const availableModels =
        started.sessionSetupResult.models?.availableModels ?? state.availableModels;
      const models = buildAntigravityModelsFromSession(
        catalog?.configOptions
          ? { configOptions: catalog.configOptions }
          : started.sessionSetupResult,
        availableModels,
      );
      const read =
        catalog?.limits ??
        (catalog?.report === undefined
          ? undefined
          : parseAntigravityQuota(catalog.report, updatedAt));
      const observed = read ? attachAntigravityModelSlugs(read, models) : undefined;
      // A failed or skipped read cannot renew the observation time of a prior balance.
      // A session that read nothing (an ordinary turn, or the first after a
      // restart) says nothing about quota: it is unread, not unsupported, so
      // the chip keeps asking for a read.
      const limits = observed?.windows.length
        ? observed
        : previous?.windows.length
          ? previous
          : catalog === undefined
            ? { checkedAt: updatedAt, windows: [] }
            : (observed ??
              makeUnavailableUsageLimits({
                checkedAt: updatedAt,
                reason: "unsupported",
                message:
                  catalog?.quotaNote ??
                  "This session supplied no quota percentages or reset times.",
              }));
      return {
        authRevision: state.authRevision + 1,
        lastClearRevision: state.lastClearRevision,
        ...(availableModels ? { availableModels } : {}),
        draft: {
          ...draft,
          installed: true,
          status: settings.enabled ? "ready" : "disabled",
          version: started.initializeResult.agentInfo?.version || draft.version,
          auth: {
            status: "authenticated",
            type: options.auth?.type ?? "oauth-personal",
            label: options.auth?.label ?? "Google account",
            ...signInCapabilities,
          },
          checkedAt: updatedAt,
          usageLimits: {
            ...limits,
            ...(planLabel ? { planLabel } : {}),
          },
          ...(catalog?.commands ? { slashCommands: nativeCommands(catalog.commands) } : {}),
          models,
          supportsTextGeneration,
          ...(cwd
            ? {
                workspaceSnapshots: [
                  ...workspaces.filter((entry) => entry.cwd !== cwd),
                  {
                    cwd,
                    checkedAt: updatedAt,
                    slashCommands: workspace?.slashCommands ?? draft.slashCommands,
                    skills: workspace?.skills ?? discoveredSkills.get(cwd) ?? [],
                  },
                ].slice(-MAX_WORKSPACE_SNAPSHOTS),
              }
            : {}),
        },
      } satisfies AntigravityProviderState;
    });
  });

  const onConfigOptionsUpdated = Effect.fn("AntigravityProvider.onConfigOptionsUpdated")(function* (
    configOptions: ReadonlyArray<EffectAcpSchema.SessionConfigOption>,
  ) {
    yield* SubscriptionRef.update(metadata, (state) => {
      if (state.draft.auth.status !== "authenticated") return state;
      const models = buildAntigravityModelsFromSession({ configOptions }, state.availableModels);
      return { ...state, draft: { ...state.draft, models } };
    });
  });

  const onAvailableCommands = Effect.fn("AntigravityProvider.onAvailableCommands")(function* (
    commands: ReadonlyArray<EffectAcpSchema.AvailableCommand>,
    cwd?: string,
  ) {
    const slashCommands = nativeCommands(commands);
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    yield* SubscriptionRef.update(metadata, (state) => {
      if (state.draft.auth.status === "unauthenticated") return state;
      return {
        ...state,
        draft: {
          ...state.draft,
          slashCommands,
          ...(cwd
            ? {
                workspaceSnapshots: [
                  ...(state.draft.workspaceSnapshots ?? []).filter((entry) => entry.cwd !== cwd),
                  {
                    cwd,
                    checkedAt: updatedAt,
                    slashCommands,
                    skills:
                      state.draft.workspaceSnapshots?.find((entry) => entry.cwd === cwd)?.skills ??
                      discoveredSkills.get(cwd) ??
                      [],
                  },
                ].slice(-MAX_WORKSPACE_SNAPSHOTS),
              }
            : {}),
        },
      };
    });
  });

  const clearAccountMetadata = Effect.fn("AntigravityProvider.clearAccountMetadata")(function* () {
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    yield* SubscriptionRef.update(
      metadata,
      (state) =>
        ({
          authRevision: state.authRevision + 1,
          lastClearRevision: state.authRevision + 1,
          draft: {
            ...state.draft,
            usageLimits: undefined,
            // The configured method stays, so the card keeps naming the right sign-in.
            auth: {
              status: "unauthenticated",
              ...(options.auth ? { type: options.auth.type } : {}),
              ...signInCapabilities,
            },
            status: settings.enabled ? "warning" : "disabled",
            message: signInMessage,
            checkedAt: updatedAt,
            models: [],
            slashCommands: [],
            skills: [],
            workspaceSnapshots: [],
            supportsTextGeneration: false,
          },
        }) satisfies AntigravityProviderState,
    );
    discoveredSkills.clear();
  });

  /**
   * A finished sign-in may be another Google account, even when the provider
   * stayed signed in throughout ("Change account"). Drop the previous plan and
   * quota and discard reads started before, so only the new account's read shows.
   */
  const forgetAccountUsage = Effect.fn("AntigravityProvider.forgetAccountUsage")(function* () {
    // A new check time makes the change publish: the managed snapshot only
    // republishes when it differs from the last one.
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    yield* SubscriptionRef.update(metadata, (state) => {
      const { usageLimits: _previous, ...draft } = state.draft;
      return {
        authRevision: state.authRevision + 1,
        lastClearRevision: state.authRevision + 1,
        draft: { ...draft, checkedAt: updatedAt },
      } satisfies AntigravityProviderState;
    });
  });

  const snapshotForCwd = Effect.fn("AntigravityProvider.snapshotForCwd")(function* (
    cwd: string,
    skills?: ServerProvider["skills"],
  ) {
    if (skills) {
      discoveredSkills.set(cwd, skills);
      // A rescan replaces the stored entry's skills. Session callbacks and
      // health checks republish that entry, so it must not keep old ones.
      yield* SubscriptionRef.update(metadata, (state) =>
        state.draft.workspaceSnapshots?.some((entry) => entry.cwd === cwd)
          ? {
              ...state,
              draft: {
                ...state.draft,
                workspaceSnapshots: state.draft.workspaceSnapshots.map((entry) =>
                  entry.cwd === cwd ? { ...entry, skills } : entry,
                ),
              },
            }
          : state,
      );
    }
    const snapshot = yield* getSnapshot;
    const workspace = snapshot.workspaceSnapshots?.find((entry) => entry.cwd === cwd);
    const resolvedSkills = skills ?? workspace?.skills ?? discoveredSkills.get(cwd) ?? [];
    return workspace
      ? { ...snapshot, slashCommands: workspace.slashCommands, skills: resolvedSkills }
      : { ...snapshot, skills: resolvedSkills };
  });

  return {
    snapshot: {
      ...managed,
      getSnapshot,
      refresh: managed.refresh.pipe(Effect.flatMap(withSessionUsage)),
      // The managed stream ends with the provider's scope; only its usage is replaced.
      get streamChanges() {
        return managed.streamChanges.pipe(Stream.mapEffect(withSessionUsage));
      },
    },
    forgetAccountUsage: forgetAccountUsage(),
    onSessionStarted,
    onConfigOptionsUpdated,
    onAvailableCommands,
    onSignedOut: clearAccountMetadata(),
    onAuthRequired: clearAccountMetadata(),
    snapshotForCwd,
  };
});
