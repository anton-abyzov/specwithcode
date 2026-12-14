import {
  defaultInstanceIdForDriver,
  ProviderDriverKind,
  ServerProviderUpdateError,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUpdatedPayload,
  type ServerProviderUpdateState,
} from "@specweave-studio/contracts";
import { resolveSpawnCommand } from "@specweave-studio/shared/shell";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { HttpClient } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import {
  stageProviderUpdate,
  assertProviderInstallerIdle,
  ProviderInUseError,
} from "./stagedProviderUpdate.ts";
import * as ModelManifest from "./ModelManifest.ts";
import { resolveProviderCompatibility } from "./providerCompatibility.ts";
import * as ProviderRegistry from "./ProviderRegistry.ts";
import { makeProviderMaintenanceCommandCoordinator } from "./providerMaintenanceCommandCoordinator.ts";
import {
  enrichProviderSnapshotWithVersionAdvisory,
  makeTargetedProviderUpdateAction,
  resolveLatestProviderVersion,
  type ProviderMaintenanceCommandAction,
  ProviderVersionCache,
} from "./providerMaintenance.ts";
import type { ProviderMaintenanceCapabilities } from "./providerMaintenance.ts";
import { collectUint8StreamText } from "../stream/collectUint8StreamText.ts";
const isServerProviderUpdateError = Schema.is(ServerProviderUpdateError);

export const ProviderInstallerIdleCheck = Context.Reference<
  (
    provider: string,
    action: ProviderMaintenanceCommandAction,
  ) => Effect.Effect<void, ProviderMaintenanceCommandError>
>("ProviderInstallerIdleCheck", {
  defaultValue: () => (provider, action) =>
    Effect.tryPromise({
      try: () => assertProviderInstallerIdle(provider, action.idlePaths, action.idlePackageName),
      catch: maintenanceCommandError,
    }),
});

const UPDATE_TIMEOUT_MS = 5 * 60_000;
const UPDATE_OUTPUT_MAX_BYTES = 10_000;

export interface ProviderMaintenanceCommandResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly stdoutTruncated: boolean;
  readonly stderrTruncated: boolean;
}

export interface ProviderMaintenanceRunnerShape {
  readonly updateProvider: (
    target:
      | ProviderDriverKind
      | {
          readonly provider: ProviderDriverKind;
          readonly instanceId?: ProviderInstanceId | undefined;
          readonly targetVersion?: string | undefined;
          /**
           * Proceed past an in-use refusal; running sessions keep the old files. An
           * installer that cannot be verified idle (no process list) is still refused.
           */
          readonly force?: boolean | undefined;
        },
  ) => Effect.Effect<ServerProviderUpdatedPayload, ServerProviderUpdateError>;
}

export class ProviderMaintenanceRunner extends Context.Service<
  ProviderMaintenanceRunner,
  ProviderMaintenanceRunnerShape
>()("specweave-studio/provider/providerMaintenanceRunner") {}

export class ProviderMaintenanceCommandError extends Data.TaggedError(
  "ProviderMaintenanceCommandError",
)<{
  readonly message: string;
  readonly cause?: unknown;
  /** Captured installer stderr/stdout when a staged or helper command threw. */
  readonly output?: string | null;
  /** Refused only because a matching CLI process is running; a forced retry may proceed. */
  readonly inUse?: boolean;
}> {}

function extractCauseOutput(cause: unknown): string | null {
  if (cause === null || typeof cause !== "object") {
    return null;
  }
  const record = cause as { readonly stderr?: unknown; readonly stdout?: unknown };
  const parts = [record.stderr, record.stdout].filter(
    (part): part is string => typeof part === "string" && part.trim().length > 0,
  );
  if (parts.length === 0) {
    return null;
  }
  return truncateText(parts.join("\n\n").trim(), UPDATE_OUTPUT_MAX_BYTES);
}

/** Maps an installer failure; only a `ProviderInUseError` refusal is marked `inUse`. */
export function maintenanceCommandError(cause: unknown): ProviderMaintenanceCommandError {
  const output = extractCauseOutput(cause);
  return new ProviderMaintenanceCommandError({
    message: cause instanceof Error ? cause.message : "Provider maintenance failed.",
    cause,
    ...(output ? { output } : {}),
    ...(cause instanceof ProviderInUseError ? { inUse: true } : {}),
  });
}

interface VerifiedProviderRefresh {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly verifiedProviders: ReadonlyArray<ServerProvider>;
}

const nowIso = Effect.map(DateTime.now, DateTime.formatIso);

const runProviderMaintenanceCommandWithSpawner = Effect.fn("ProviderMaintenanceRunner.runCommand")(
  function* (input: {
    readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
    readonly command: string;
    readonly args: ReadonlyArray<string>;
    readonly env?: NodeJS.ProcessEnv;
  }) {
    const collectCommandResult = Effect.fn("ProviderMaintenanceRunner.collectCommandResult")(
      function* () {
        // Resolve the executable for the host platform before spawning. On
        // Windows the update tools are batch shims (e.g. `npm` -> `npm.cmd`),
        // which a bare ChildProcess.spawn cannot launch (spawn npm ENOENT);
        // resolveSpawnCommand finds the real `.cmd` and routes it through the
        // shell. On Linux/macOS (incl. the WSL backend) this is a no-op.
        const resolved = yield* resolveSpawnCommand(input.command, input.args);
        const child = yield* input.spawner
          .spawn(
            ChildProcess.make(resolved.command, resolved.args, {
              shell: resolved.shell,
              ...(input.env ? { env: input.env, extendEnv: true } : {}),
            }),
          )
          .pipe(
            Effect.mapError(
              (cause) =>
                new ProviderMaintenanceCommandError({
                  message: `Failed to run update command ${input.command}: ${cause.message}`,
                  cause,
                }),
            ),
          );
        yield* Effect.addFinalizer(() => child.kill().pipe(Effect.ignore));

        const [stdout, stderr, exitCode] = yield* Effect.all(
          [
            collectUint8StreamText({
              stream: child.stdout,
              maxBytes: UPDATE_OUTPUT_MAX_BYTES,
            }),
            collectUint8StreamText({
              stream: child.stderr,
              maxBytes: UPDATE_OUTPUT_MAX_BYTES,
            }),
            child.exitCode,
          ],
          { concurrency: "unbounded" },
        ).pipe(
          Effect.mapError(
            (cause) =>
              new ProviderMaintenanceCommandError({
                message: cause instanceof Error ? cause.message : "Update command failed to run.",
                cause,
              }),
          ),
        );

        return {
          stdout: stdout.text,
          stderr: stderr.text,
          exitCode: Number(exitCode),
          timedOut: false,
          stdoutTruncated: stdout.truncated,
          stderrTruncated: stderr.truncated,
        } satisfies ProviderMaintenanceCommandResult;
      },
    );

    return yield* collectCommandResult().pipe(
      Effect.scoped,
      Effect.timeoutOption(Duration.millis(UPDATE_TIMEOUT_MS)),
      Effect.map((result) =>
        Option.match(result, {
          onSome: (value) => value,
          onNone: () =>
            ({
              stdout: "",
              stderr: "",
              exitCode: null,
              timedOut: true,
              stdoutTruncated: false,
              stderrTruncated: false,
            }) satisfies ProviderMaintenanceCommandResult,
        }),
      ),
    );
  },
);

function trimNullable(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function truncateText(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : value.slice(0, maxLength);
}

function commandOutput(result: ProviderMaintenanceCommandResult): string | null {
  const output = trimNullable([result.stderr, result.stdout].filter(Boolean).join("\n\n"));
  if (!output) {
    return null;
  }
  return truncateText(output, UPDATE_OUTPUT_MAX_BYTES);
}

const FAILURE_SUMMARY_MAX_CHARS = 180;
const DIAGNOSTIC_LINE_PATTERN =
  /\b(?:npm error|ERR!|EACCES|ENOENT|ENOTEMPTY|EPERM|EEXIST|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|Error:|permission denied|command not found|not found|failed|cannot|unable to)\b/iu;
const LOW_SIGNAL_LINE_PATTERN =
  /^(?:npm (?:notice|warn)|added \d+ packages|up to date|changed \d+ packages|\s*$)/iu;

/**
 * Picks one concise diagnostic line from installer output so failure toasts
 * explain why an update exited non-zero without dumping the full log.
 */
export function extractFailureSummary(output: string | null | undefined): string | null {
  if (!output) {
    return null;
  }
  const lines = output
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) {
    return null;
  }
  const diagnostic =
    lines.find((line) => DIAGNOSTIC_LINE_PATTERN.test(line)) ??
    lines.find((line) => !LOW_SIGNAL_LINE_PATTERN.test(line)) ??
    lines[0]!;
  return diagnostic.length <= FAILURE_SUMMARY_MAX_CHARS
    ? diagnostic
    : `${diagnostic.slice(0, FAILURE_SUMMARY_MAX_CHARS - 1).trimEnd()}…`;
}

function failureMessage(result: ProviderMaintenanceCommandResult): string {
  if (result.timedOut) {
    return "Update timed out.";
  }
  if (result.exitCode !== null && result.exitCode !== 0) {
    const summary = extractFailureSummary(commandOutput(result));
    return summary
      ? `Update command exited with code ${result.exitCode}: ${summary}`
      : `Update command exited with code ${result.exitCode}.`;
  }
  return "Update command failed.";
}

/** "Provider updated to 1.0.100." when the checked version is known. */
export function updatedMessage(verifiedProviders: ReadonlyArray<ServerProvider>): string {
  const version = verifiedProviders.find((provider) => provider.version)?.version;
  return version ? `Provider updated to ${version}.` : "Provider updated.";
}

/**
 * The provider binary an update result names: a staged install's wrapper,
 * else the binary the installer manages, never the installer (npm, brew) or
 * the bundled Node that runs a staged update.
 */
function checkedProviderBinary(
  action:
    | Pick<ProviderMaintenanceCommandAction, "staged" | "idlePaths" | "executable">
    | null
    | undefined,
): string | undefined {
  if (!action) return undefined;
  return action.staged?.wrapperPath ?? action.idlePaths?.[0] ?? action.executable;
}

/** Who ran the update, in a still-outdated message. */
function updaterLabel(
  action: Pick<ProviderMaintenanceCommandAction, "staged" | "executable">,
): string {
  return action.staged ? "The staged update" : action.executable;
}

/** Every update result names the binary Persi checked afterwards. */
function withCheckedBinary(message: string, binaryPath: string): string {
  return binaryPath.trim() ? `${message} Checked ${binaryPath}.` : message;
}

function isOutdatedProvider(provider: ServerProvider | undefined): boolean {
  return provider?.versionAdvisory?.status === "behind_latest";
}

/**
 * After the updater exited 0, the provider was checked again from its binary
 * and still reads behind. Say which version it read, the latest, and that the
 * updater may have written another copy than the one this machine runs.
 */
function stillOutdatedMessage(
  verifiedProviders: ReadonlyArray<ServerProvider>,
  updater: string,
): string {
  const outdated = verifiedProviders.find((provider) => isOutdatedProvider(provider));
  const current = outdated?.version ?? outdated?.versionAdvisory?.currentVersion ?? null;
  const latest = outdated?.versionAdvisory?.latestVersion ?? null;
  const versions =
    current && latest ? ` The provider still runs ${current}; the latest is ${latest}.` : "";
  return `The update command finished, but nothing changed.${versions} ${updater} may have updated a different copy than the one Persi runs. If it did, restart Persi to switch to it, or set the binary path in this provider's Runtime settings.`;
}

function isStillInstalled(provider: ServerProvider): boolean {
  return provider.installed;
}

function makeUpdateState(input: {
  readonly status: ServerProviderUpdateState["status"];
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly message: string | null;
  readonly output?: string | null;
  readonly inUse?: boolean;
}): ServerProviderUpdateState {
  return {
    status: input.status,
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    message: input.message,
    output: input.output ?? null,
    ...(input.inUse ? { inUse: true } : {}),
  };
}

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.fn("ProviderMaintenanceRunner.make")(function* () {
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const manifestService = yield* ModelManifest.ModelManifest;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const checkInstallerIdle = yield* ProviderInstallerIdleCheck;
  const httpClient = yield* HttpClient.HttpClient;
  const versionCache = yield* ProviderVersionCache;
  const runMaintenanceCommand = (update: ProviderMaintenanceCommandAction) =>
    runProviderMaintenanceCommandWithSpawner({
      spawner,
      command: update.executable,
      args: update.args,
      ...(update.env ? { env: update.env } : {}),
    });
  const commandCoordinator = yield* makeProviderMaintenanceCommandCoordinator({
    makeAlreadyRunningError: () =>
      new ServerProviderUpdateError({
        provider: ProviderDriverKind.make("unknown"),
        reason: "An update is already running for this provider.",
      }),
  });

  const verifyRefreshedProvider = (
    provider: ProviderDriverKind,
    maintenanceCapabilities: ProviderMaintenanceCapabilities,
    instanceId: ProviderInstanceId,
  ): Effect.Effect<VerifiedProviderRefresh> =>
    providerRegistry.getProviders.pipe(
      Effect.map((providers) => {
        const instanceIds: Array<ProviderInstanceId> = [];
        for (const candidate of providers) {
          if (candidate.driver === provider && candidate.instanceId === instanceId) {
            instanceIds.push(candidate.instanceId);
          }
        }
        return instanceIds;
      }),
      Effect.flatMap((instanceIds) =>
        instanceIds.length === 0
          ? providerRegistry.refreshInstance(instanceId)
          : Effect.forEach(
              instanceIds,
              (instanceId) => providerRegistry.refreshInstance(instanceId),
              {
                concurrency: "unbounded",
                discard: true,
              },
            ).pipe(Effect.andThen(providerRegistry.getProviders)),
      ),
      Effect.flatMap((providers) => {
        const refreshedProviders = providers.filter(
          (candidate) => candidate.driver === provider && candidate.instanceId === instanceId,
        );
        if (refreshedProviders.length === 0) {
          return Effect.succeed<VerifiedProviderRefresh>({
            providers,
            verifiedProviders: [],
          });
        }
        return Effect.forEach(
          refreshedProviders,
          (refreshedProvider) =>
            enrichProviderSnapshotWithVersionAdvisory(
              refreshedProvider,
              maintenanceCapabilities,
            ).pipe(
              Effect.provideService(HttpClient.HttpClient, httpClient),
              Effect.provideService(ProviderVersionCache, versionCache),
            ),
          {
            concurrency: "unbounded",
          },
        ).pipe(
          Effect.map((verifiedProviders): VerifiedProviderRefresh => ({
            providers,
            verifiedProviders,
          })),
          Effect.catchCause((cause) =>
            Effect.logWarning("Provider post-update version verification failed", {
              provider,
              cause: Cause.pretty(cause),
            }).pipe(
              Effect.as<VerifiedProviderRefresh>({
                providers,
                verifiedProviders: refreshedProviders,
              }),
            ),
          ),
        );
      }),
    );

  const updateProvider: ProviderMaintenanceRunnerShape["updateProvider"] = Effect.fn(
    "ProviderMaintenanceRunner.updateProvider",
  )(function* (target) {
    const provider = typeof target === "string" ? target : target.provider;
    const instanceId =
      typeof target === "string"
        ? defaultInstanceIdForDriver(provider)
        : (target.instanceId ?? defaultInstanceIdForDriver(provider));
    const targetVersion = typeof target === "string" ? undefined : target.targetVersion;
    const force = typeof target === "string" ? false : target.force === true;
    const targetKey = `instance:${instanceId}`;
    const capabilities = yield* providerRegistry.getProviderMaintenanceCapabilitiesForInstance(
      instanceId,
      provider,
    );
    const update = capabilities.update;
    if (!update) {
      return yield* new ServerProviderUpdateError({
        provider,
        reason: "This provider does not support one-click updates.",
      });
    }

    const setUpdateState = (state: ServerProviderUpdateState | null) =>
      providerRegistry.setProviderMaintenanceActionState({
        instanceId,
        action: "update",
        state,
      });
    const setQueuedState = setUpdateState(
      makeUpdateState({
        status: "queued",
        startedAt: null,
        finishedAt: null,
        message: "Waiting for another provider update to finish.",
      }),
    ).pipe(Effect.asVoid);

    const runProviderUpdate = Effect.fn("ProviderMaintenanceRunner.runProviderUpdate")(
      function* () {
        const finish = (state: ServerProviderUpdateState, loggedCommand: string = update.command) =>
          (state.status === "failed" || state.status === "unchanged"
            ? Effect.logWarning("Provider update did not succeed", {
                provider,
                instanceId,
                status: state.status,
                command: loggedCommand,
                message: state.message,
                inUse: state.inUse === true,
                outputPreview: state.output ? truncateText(state.output, 1500) : null,
              })
            : state.status === "succeeded"
              ? Effect.logInfo("Provider update succeeded", {
                  provider,
                  instanceId,
                  command: loggedCommand,
                  message: state.message,
                })
              : Effect.void
          ).pipe(
            Effect.andThen(setUpdateState(state)),
            Effect.map((providers) => ({ providers })),
          );
        const startedAtRef = yield* Ref.make<string | null>(null);

        const runCommandAndVerify = Effect.fn("ProviderMaintenanceRunner.runCommandAndVerify")(
          function* () {
            const startedAt = yield* nowIso;
            yield* Ref.set(startedAtRef, startedAt);
            yield* setUpdateState(
              makeUpdateState({
                status: "running",
                startedAt,
                finishedAt: null,
                message: "Updating provider.",
              }),
            );

            // The cached capabilities chose the lock; re-derive ownership
            // now so the command that runs matches the executable as it is
            // at click time, not as it was at the last health refresh.
            const fresh = yield* providerRegistry.getProviderMaintenanceCapabilitiesForInstance(
              instanceId,
              provider,
              { fresh: true },
            );
            if (!fresh.update || fresh.update.lockKey !== update.lockKey) {
              return yield* finish(
                makeUpdateState({
                  status: "failed",
                  startedAt,
                  finishedAt: yield* nowIso,
                  message: "Provider installation changed. Refresh and try again.",
                }),
              );
            }

            const manifest = yield* manifestService.current;
            const candidateVersion =
              targetVersion ??
              (yield* resolveLatestProviderVersion(fresh).pipe(
                Effect.provideService(HttpClient.HttpClient, httpClient),
                Effect.provideService(ProviderVersionCache, versionCache),
              ));
            const advisory =
              resolveProviderCompatibility(manifest.compatibility, provider, candidateVersion) ??
              resolveProviderCompatibility(
                ModelManifest.BUNDLED_MODEL_MANIFEST.compatibility,
                provider,
                candidateVersion,
              );
            const command =
              targetVersion !== undefined
                ? makeTargetedProviderUpdateAction(fresh, targetVersion)
                : fresh.update;
            const rejected =
              targetVersion !== undefined
                ? !command ||
                  advisory?.recommendedVersion !== targetVersion ||
                  advisory.status !== "supported"
                : advisory?.status === "broken" || advisory?.status === "unsupported";
            if (rejected || !command) {
              return yield* finish(
                makeUpdateState({
                  status: "failed",
                  startedAt,
                  finishedAt: yield* nowIso,
                  message:
                    targetVersion !== undefined
                      ? "This version is no longer recommended or this installer cannot install a specific version. Refresh provider settings."
                      : "The latest provider version is incompatible with this Persi release. Review provider settings.",
                }),
              );
            }
            const result = command.staged
              ? {
                  stdout: yield* Effect.tryPromise({
                    try: () => stageProviderUpdate(command.staged!, candidateVersion ?? ""),
                    catch: maintenanceCommandError,
                  }),
                  stderr: "",
                  exitCode: 0,
                  timedOut: false,
                  stdoutTruncated: false,
                  stderrTruncated: false,
                }
              : yield* Effect.gen(function* () {
                  yield* checkInstallerIdle(provider, command).pipe(
                    Effect.catchIf(
                      (error) => force && error.inUse === true,
                      () => Effect.void,
                    ),
                  );
                  return yield* runMaintenanceCommand(command);
                });
            const finishedAt = yield* nowIso;
            if (result.timedOut || result.exitCode !== 0) {
              return yield* finish(
                makeUpdateState({
                  status: "failed",
                  startedAt,
                  finishedAt,
                  message: failureMessage(result),
                  output: commandOutput(result),
                }),
                command.command,
              );
            }

            // Homebrew's "latest" moves once the upgrade lands; read it again.
            const verified = yield* providerRegistry.getProviderMaintenanceCapabilitiesForInstance(
              instanceId,
              provider,
              { fresh: true },
            );
            const { verifiedProviders } = yield* verifyRefreshedProvider(
              provider,
              verified,
              instanceId,
            );
            // "Succeeded" needs the provider to still be installed: an
            // installer that exits 0 and leaves the binary missing is not a
            // success. A missing version alone is not held against it, since
            // Cursor's `about` probe can fail transiently on a healthy binary.
            const couldNotVerify =
              verifiedProviders.length === 0 ||
              verifiedProviders.some(
                (verifiedProvider) =>
                  !isStillInstalled(verifiedProvider) ||
                  (targetVersion !== undefined &&
                    verifiedProvider.version?.replace(/^v/, "") !== targetVersion),
              );
            const stillOutdated =
              targetVersion === undefined &&
              verifiedProviders.some((verifiedProvider) => isOutdatedProvider(verifiedProvider));
            return yield* finish(
              makeUpdateState({
                status: couldNotVerify || stillOutdated ? "unchanged" : "succeeded",
                startedAt,
                finishedAt,
                message: withCheckedBinary(
                  couldNotVerify
                    ? "Update command completed, but Persi could not verify the provider version."
                    : stillOutdated
                      ? stillOutdatedMessage(verifiedProviders, updaterLabel(command))
                      : updatedMessage(verifiedProviders),
                  checkedProviderBinary(verified.update) ?? checkedProviderBinary(command) ?? "",
                ),
                output: commandOutput(result),
              }),
              command.command,
            );
          },
        );

        const recordFailedUpdate = Effect.fn("ProviderMaintenanceRunner.recordFailedUpdate")(
          function* (cause: Cause.Cause<unknown>) {
            const failure = Cause.squash(cause);
            const startedAt = yield* Ref.get(startedAtRef);
            return yield* finish(
              makeUpdateState({
                status: "failed",
                startedAt,
                finishedAt: yield* nowIso,
                message: failure instanceof Error ? failure.message : "Update command failed.",
                output:
                  failure instanceof ProviderMaintenanceCommandError
                    ? (failure.output ?? null)
                    : null,
                inUse: failure instanceof ProviderMaintenanceCommandError && failure.inUse === true,
              }),
            );
          },
        );

        return yield* runCommandAndVerify().pipe(Effect.catchCause(recordFailedUpdate));
      },
    );

    return yield* commandCoordinator
      .withCommandLock({
        targetKey,
        lockKey: update.lockKey,
        onQueued: setQueuedState,
        run: runProviderUpdate(),
      })
      .pipe(
        Effect.mapError((error) =>
          isServerProviderUpdateError(error)
            ? new ServerProviderUpdateError({
                provider,
                reason: error.reason,
              })
            : error,
        ),
      );
  });

  return ProviderMaintenanceRunner.of({
    updateProvider,
  });
});

export const layer = Layer.effect(ProviderMaintenanceRunner, make());
