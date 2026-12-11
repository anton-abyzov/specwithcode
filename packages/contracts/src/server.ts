import { TeamRulesSummary } from "./teamRules.ts";
import { WorkflowPreflight } from "./workflowCapabilities.ts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AcpRegistryUrlAuthAction, ProviderAccountRefusal } from "./acpRegistry.ts";
import {
  type EnvironmentMachineKind,
  ExecutionEnvironmentDescriptor,
  ServerSelfUpdateMethod,
} from "./environment.ts";
import { ServerAuthDescriptor } from "./auth.ts";
import {
  ForwardCompatibleArray,
  ForwardCompatibleOptional,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import {
  KeybindingCommand,
  KeybindingValue,
  KeybindingWhen,
  ResolvedKeybindingsConfig,
} from "./keybindings.ts";
import { EditorId, FileManagerRevealKind, RemoteOpenTarget } from "./editor.ts";
import { ModelCapabilities } from "./model.ts";
import { RuntimeMode } from "./providerPolicy.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";
import { ServerProviderSkillCopy, ServerProviderSkillDiscovery } from "./skillDiscovery.ts";
import { ServerProviderUsageLimits, UsageLimitSourceSnapshots } from "./providerUsageLimits.ts";
import { ServerSettings } from "./settings.ts";

const KeybindingsMalformedConfigIssue = Schema.Struct({
  kind: Schema.Literal("keybindings.malformed-config"),
  message: TrimmedNonEmptyString,
});

const KeybindingsInvalidEntryIssue = Schema.Struct({
  kind: Schema.Literal("keybindings.invalid-entry"),
  message: TrimmedNonEmptyString,
  index: Schema.Number,
});

export const ServerConfigIssue = Schema.Union([
  KeybindingsMalformedConfigIssue,
  KeybindingsInvalidEntryIssue,
]);
export type ServerConfigIssue = typeof ServerConfigIssue.Type;

// Issue kinds grow over time; older clients must not fail the whole config
// decode over a kind they cannot render.
const ServerConfigIssues = ForwardCompatibleArray(ServerConfigIssue);

export const ServerProviderState = Schema.Literals(["ready", "warning", "error", "disabled"]);
export type ServerProviderState = typeof ServerProviderState.Type;

export const ServerProviderAuthStatus = Schema.Literals([
  "authenticated",
  "unauthenticated",
  "unknown",
]);
export type ServerProviderAuthStatus = typeof ServerProviderAuthStatus.Type;

export const ServerProviderSignOut = Schema.Literals(["app", "external", "unsupported"]);
export type ServerProviderSignOut = typeof ServerProviderSignOut.Type;

/** Where each Vertex AI value comes from: the instance's own settings or the machine. */
export const ServerProviderVertexTarget = Schema.Struct({
  project: Schema.optional(TrimmedNonEmptyString),
  projectSource: Schema.optional(Schema.Literals(["instance", "machine"])),
  location: Schema.optional(TrimmedNonEmptyString),
  locationSource: Schema.optional(Schema.Literals(["instance", "machine"])),
});
export type ServerProviderVertexTarget = typeof ServerProviderVertexTarget.Type;

export const ServerProviderAuth = Schema.Struct({
  status: ServerProviderAuthStatus,
  type: Schema.optional(TrimmedNonEmptyString),
  label: Schema.optional(TrimmedNonEmptyString),
  email: Schema.optional(TrimmedNonEmptyString),
  /** The account name the provider's CLI is signed in as, such as a GitHub login. */
  login: Schema.optional(TrimmedNonEmptyString),
  action: Schema.optional(AcpRegistryUrlAuthAction),
  /** Signed in, but the provider refuses to serve this account; older clients ignore it. */
  refusal: ForwardCompatibleOptional(ProviderAccountRefusal),
  canLogout: Schema.optional(Schema.Boolean),
  subscriptionSharing: Schema.optional(Schema.Boolean),
  profileId: Schema.optional(TrimmedNonEmptyString),
  /**
   * The instance's turns go straight to Anthropic's API and are billed to an
   * API organization's credits: its own environment holds an Anthropic API key
   * and no custom endpoint, or its CLI is signed in to the Claude Console.
   */
  apiKeyBilling: Schema.optional(Schema.Boolean),
  /** Vertex AI project and location this instance sends requests to; older clients ignore it. */
  vertexTarget: Schema.optional(ServerProviderVertexTarget),
  /** The quota project of the machine's shared application-default credentials, never a token. */
  quotaProject: Schema.optional(TrimmedNonEmptyString),
  /** A suspended Google Cloud project number as the provider reported it, masked. */
  suspendedProject: Schema.optional(TrimmedNonEmptyString),
  /** The server starts a fresh credential choice for `fresh` sign-ins; older servers omit it. */
  freshSignIn: Schema.optional(Schema.Boolean),
  /**
   * Who can sign this instance out: the app ("app"), only a tool outside it
   * ("external"), or nobody ("unsupported"). Older servers omit it.
   */
  signOut: ForwardCompatibleOptional(ServerProviderSignOut),
  /** Said before a sign-out that also affects other tools on the machine. */
  sharedCredentialWarning: Schema.optional(TrimmedNonEmptyString),
  /** Said before Change account when the fresh sign-in moves a login other tools share. */
  freshSignInWarning: Schema.optional(TrimmedNonEmptyString),
});
export type ServerProviderAuth = typeof ServerProviderAuth.Type;

/**
 * Who pays for one model's turns: a flat-rate seat, the user's own machine, a
 * per-token router (OpenRouter), a keyed cloud API, or not provable.
 */
export const ModelBilling = Schema.Literals([
  "subscription",
  "local",
  "paid-router",
  "api",
  "unknown",
]);
export type ModelBilling = typeof ModelBilling.Type;

/** Billing kinds where every turn costs money, so nothing may pick the model by itself. */
export function isPaidModelBilling(billing: ModelBilling | undefined): boolean {
  return billing === "paid-router" || billing === "api";
}

export const ModelReasoning = Schema.Literals(["none", "optional", "mandatory"]);
export type ModelReasoning = typeof ModelReasoning.Type;

export const ServerProviderModel = Schema.Struct({
  slug: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  shortName: Schema.optional(TrimmedNonEmptyString),
  subProvider: Schema.optional(TrimmedNonEmptyString),
  aliases: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  badge: Schema.optional(Schema.Literal("new")),
  isCustom: Schema.Boolean,
  isDefault: Schema.optional(Schema.Boolean),
  isLegacy: Schema.optional(Schema.Boolean),
  /** The model this one replaces, from the model manifest; a track entry on that model follows here. */
  succeeds: Schema.optional(TrimmedNonEmptyString),
  capabilities: Schema.NullOr(ModelCapabilities),
  /**
   * What the provider's own model data proves; absent means not reported.
   * The literal sets may grow, so a value this build does not know decodes
   * as absent instead of dropping the provider.
   */
  billing: ForwardCompatibleOptional(ModelBilling),
  toolCalls: Schema.optional(Schema.Boolean),
  reasoning: ForwardCompatibleOptional(ModelReasoning),
  imageInput: Schema.optional(Schema.Boolean),
  contextWindow: Schema.optional(PositiveInt),
  maxOutput: Schema.optional(PositiveInt),
});
export type ServerProviderModel = typeof ServerProviderModel.Type;

/** The billing a provider reports for one of its models, matched by slug. */
export function providerModelBilling(
  provider: { readonly models: ReadonlyArray<ServerProviderModel> } | undefined,
  slug: string | undefined,
): ModelBilling | undefined {
  if (slug === undefined) return undefined;
  return provider?.models.find((model) => model.slug === slug)?.billing;
}

export const ServerProviderSlashCommandInput = Schema.Struct({
  hint: TrimmedNonEmptyString,
});
export type ServerProviderSlashCommandInput = typeof ServerProviderSlashCommandInput.Type;

export const ServerProviderSlashCommand = Schema.Struct({
  name: TrimmedNonEmptyString,
  description: Schema.optional(TrimmedNonEmptyString),
  input: Schema.optional(ServerProviderSlashCommandInput),
});
export type ServerProviderSlashCommand = typeof ServerProviderSlashCommand.Type;

export const ServerProviderSkill = Schema.Struct({
  workflow: Schema.optionalKey(WorkflowPreflight),
  name: TrimmedNonEmptyString,
  description: Schema.optional(TrimmedNonEmptyString),
  path: TrimmedNonEmptyString,
  scope: Schema.optional(TrimmedNonEmptyString),
  enabled: Schema.Boolean,
  displayName: Schema.optional(TrimmedNonEmptyString),
  shortDescription: Schema.optional(TrimmedNonEmptyString),
  /**
   * The skill is hidden from the agent's own skill tool, so only the user can
   * start it — Claude Code's `disable-model-invocation`. Composers must offer
   * it as a slash command; naming it in prose does nothing.
   */
  userInvocationOnly: Schema.optional(Schema.Boolean),
  /**
   * The mirror of {@link ServerProviderSkill.userInvocationOnly}: Claude Code's
   * `user-invocable: false` keeps the skill out of its own slash commands, so
   * only the agent can start it. Composers must not offer it under `/`.
   */
  userInvocable: Schema.optional(Schema.Boolean),
  /**
   * The user config file that holds this agent's own on/off switch for the
   * skill (Grok, Gemini CLI, Copilot CLI, OpenCode, Pi). Settings > Skills
   * edits only that file, so other agents keep loading the skill.
   */
  switchFile: Schema.optional(TrimmedNonEmptyString),
  /** See {@link ServerProviderSkillDiscovery}. Display only. */
  discovery: Schema.optional(ServerProviderSkillDiscovery),
  /** Same-named files the folder scan found behind this one, in scan order. Display only. */
  otherCopies: Schema.optional(Schema.Array(ServerProviderSkillCopy)),
});
export type ServerProviderSkill = typeof ServerProviderSkill.Type;

export const ServerProviderWorkspaceSnapshot = Schema.Struct({
  /** Provider offers a machine-wide list; this is local dependency annotation, not a native cwd scan. */
  skillsDiscovery: Schema.optionalKey(Schema.Literal("machine")),
  cwd: TrimmedNonEmptyString,
  checkedAt: IsoDateTime,
  slashCommands: Schema.Array(ServerProviderSlashCommand),
  /** Skills are available, but command discovery still needs a retry. */
  slashCommandsPending: Schema.optional(Schema.Boolean),
  skills: Schema.Array(ServerProviderSkill),
  /**
   * A skill folder or its SKILL.md is there but could not be read, so a skill
   * missing from `skills` may still be installed. Absent when every folder read.
   */
  skillsIncomplete: Schema.optionalKey(Schema.Boolean),
  /**
   * The agent skipped this folder's project skills because the folder is not
   * trusted (Muse Code). `skillsIncomplete` is set too. Display only.
   */
  projectSkillsUntrusted: Schema.optionalKey(Schema.Boolean),
});
export type ServerProviderWorkspaceSnapshot = typeof ServerProviderWorkspaceSnapshot.Type;

/**
 * Availability of a configured provider instance from the runtime's POV.
 *
 *  - `available` — the build ships this driver and an instance is wired
 *    up. Default for legacy snapshots produced from the closed
 *    `ServerSettings.providers` map.
 *  - `unavailable` — the user's `ServerSettings.providerInstances` (or a
 *    persisted thread / session binding) references a driver this build
 *    doesn't ship. Common after rolling back from a fork or PR branch
 *    that introduced a new driver. The snapshot is preserved so the UI
 *    can render "missing driver" affordances and so the data round-trips
 *    when the user moves back to the fork.
 *
 * Snapshots with `availability: "unavailable"` MUST set
 * `installed: false` and `enabled: false`; the runtime refuses turn
 * starts against them with a structured error.
 */
export const ServerProviderAvailability = Schema.Literals(["available", "unavailable"]);
export type ServerProviderAvailability = typeof ServerProviderAvailability.Type;

/**
 * Why a command-line agent that is on cannot run, as the machine's own search
 * for its command found it. "missing": no file by that name in any folder the
 * machine looks in. "broken": the file is there and did not start.
 */
export const ServerProviderCli = Schema.Struct({
  state: Schema.Literals(["missing", "broken"]),
  /** The command as the machine runs it: a saved path, or a bare name. */
  command: TrimmedNonEmptyString.check(Schema.isMaxLength(4_096)),
  /** Where that command was found, when it was. */
  path: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(4_096))),
});
export type ServerProviderCli = typeof ServerProviderCli.Type;

export const ServerProviderContinuation = Schema.Struct({
  groupKey: TrimmedNonEmptyString,
});
export type ServerProviderContinuation = typeof ServerProviderContinuation.Type;

export const ServerProviderCompatibilityStatus = Schema.Literals([
  "unknown",
  "supported",
  "graceful",
  "unsupported",
  "broken",
]);
export const ServerProviderCompatibilityAdvisory = Schema.Struct({
  status: ServerProviderCompatibilityStatus,
  latestVersionStatus: Schema.optionalKey(ServerProviderCompatibilityStatus),
  message: Schema.NullOr(TrimmedNonEmptyString),
  recommendedVersion: Schema.NullOr(TrimmedNonEmptyString),
  recommendedRange: Schema.NullOr(TrimmedNonEmptyString),
});
export type ServerProviderCompatibilityAdvisory = typeof ServerProviderCompatibilityAdvisory.Type;

export const ServerProviderVersionAdvisoryStatus = Schema.Literals([
  "unknown",
  "current",
  "behind_latest",
]);
export type ServerProviderVersionAdvisoryStatus = typeof ServerProviderVersionAdvisoryStatus.Type;

export const ServerProviderVersionAdvisory = Schema.Struct({
  status: ServerProviderVersionAdvisoryStatus,
  currentVersion: Schema.NullOr(TrimmedNonEmptyString),
  latestVersion: Schema.NullOr(TrimmedNonEmptyString),
  updateCommand: Schema.NullOr(TrimmedNonEmptyString),
  canUpdate: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  canInstallVersion: Schema.optionalKey(Schema.Boolean),
  checkedAt: Schema.NullOr(IsoDateTime),
  message: Schema.NullOr(TrimmedNonEmptyString),
});
export type ServerProviderVersionAdvisory = typeof ServerProviderVersionAdvisory.Type;

export const ServerProviderUpdateStatus = Schema.Literals([
  "idle",
  "queued",
  "running",
  "succeeded",
  "failed",
  "unchanged",
]);
export type ServerProviderUpdateStatus = typeof ServerProviderUpdateStatus.Type;

export const ServerProviderUpdateState = Schema.Struct({
  status: ServerProviderUpdateStatus,
  startedAt: Schema.NullOr(IsoDateTime),
  finishedAt: Schema.NullOr(IsoDateTime),
  message: Schema.NullOr(TrimmedNonEmptyString),
  output: Schema.NullOr(Schema.String.check(Schema.isMaxLength(10_000))),
  // Set on a failure caused only by a running CLI process, so clients can
  // offer a forced retry instead of a plain one.
  inUse: Schema.optionalKey(Schema.Boolean),
});
export type ServerProviderUpdateState = typeof ServerProviderUpdateState.Type;

export const ServerProvider = Schema.Struct({
  // The model patterns Team rules allow, so a client can hold custom models it
  // merges from settings to the same list the server enforces.
  teamRulesModels: Schema.optionalKey(Schema.Array(Schema.String)),
  // Routing key for the configured instance this snapshot represents. This
  // is the only stable identity consumers may use for provider routing.
  instanceId: ProviderInstanceId,
  // Open driver kind slug that selects the implementation handling this
  // instance. It is metadata/capability context, not a routing key.
  driver: ProviderDriverKind,
  displayName: Schema.optional(TrimmedNonEmptyString),
  accentColor: Schema.optional(TrimmedNonEmptyString),
  // Optional visual identity supplied by the owning provider driver. Clients
  // must still validate remote URLs against that driver's trusted origin.
  iconUrl: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(2_048))),
  badgeLabel: Schema.optional(TrimmedNonEmptyString),
  continuation: Schema.optional(ServerProviderContinuation),
  showInteractionModeToggle: Schema.optional(Schema.Boolean),
  // The driver streams context window usage, so a started thread will have a
  // meter once its activities load. Clients reserve the meter's space on it.
  reportsContextWindow: Schema.optional(Schema.Boolean),
  supportedRuntimeModes: Schema.optional(ForwardCompatibleArray(RuntimeMode)),
  requiresNewThreadForModelChange: Schema.optional(Schema.Boolean),
  supportsConversationRollback: Schema.optional(Schema.Boolean),
  supportsTextGeneration: Schema.optional(Schema.Boolean),
  setup: Schema.optional(
    Schema.Struct({
      canAuthenticate: Schema.Boolean,
      canInstall: Schema.Boolean,
      documentationUrl: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(2_048))),
    }),
  ),
  nativeSessions: Schema.optional(
    Schema.Struct({
      canList: Schema.Boolean,
      canLoad: Schema.Boolean,
      canResume: Schema.Boolean,
      canDelete: Schema.optional(Schema.Boolean),
    }),
  ),
  configurableProviders: Schema.optional(Schema.Boolean),
  /**
   * The open-model preset a Claude Code instance was made from (`deepseek`,
   * `ollama`, ...), from its `SPECWITHCODE_OPEN_MODEL_PRESET` row. Such a route
   * is billed to the person's key or machine, and nothing picks it by itself.
   */
  openModelPreset: Schema.optional(TrimmedNonEmptyString),
  runtimePaths: Schema.optionalKey(
    Schema.Struct({
      homePath: TrimmedNonEmptyString,
      shadowHomePath: Schema.NullOr(TrimmedNonEmptyString),
    }),
  ),
  enabled: Schema.Boolean,
  installed: Schema.Boolean,
  version: Schema.NullOr(TrimmedNonEmptyString),
  status: ServerProviderState,
  auth: ServerProviderAuth,
  /**
   * The last sign-in a check did read, kept while `auth` is "unknown" because
   * a later check gave no answer. For display only: what may run is decided by
   * `auth`, never by this.
   */
  lastKnownAuth: Schema.optionalKey(ServerProviderAuth),
  checkedAt: IsoDateTime,
  message: Schema.optional(TrimmedNonEmptyString),
  /** Set until the background check of sign-in and models has answered. */
  probing: Schema.optionalKey(Schema.Boolean),
  /** Why a connected agent's session offered no models. */
  noModelsReason: Schema.optionalKey(TrimmedNonEmptyString),
  // Optional for back-compat: every legacy producer omits this field and
  // an absent value is interpreted as `"available"` by consumers (see
  // `isProviderAvailable`). New `ProviderInstanceRegistry` outputs set it
  // explicitly so the UI can render unavailable shadows from
  // `ServerSettings.providerInstances`.
  availability: Schema.optional(ServerProviderAvailability),
  // Human-readable reason populated when `availability === "unavailable"`.
  // Surfaces in the UI alongside the missing-driver affordance.
  unavailableReason: Schema.optional(TrimmedNonEmptyString),
  /**
   * Set while the agent is on and its command-line program is not installed
   * or does not start. Absent from older machines, and once it runs.
   */
  cli: ForwardCompatibleOptional(ServerProviderCli),
  models: Schema.Array(ServerProviderModel),
  slashCommands: Schema.Array(ServerProviderSlashCommand).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  skills: Schema.Array(ServerProviderSkill).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  /** As on a workspace snapshot: the machine-wide skill list missed folders it could not read. */
  skillsIncomplete: Schema.optionalKey(Schema.Boolean),
  /** As on a workspace snapshot: the agent skipped project skills of an untrusted folder. */
  projectSkillsUntrusted: Schema.optionalKey(Schema.Boolean),
  workspaceSnapshots: Schema.optionalKey(Schema.Array(ServerProviderWorkspaceSnapshot)),
  // Absent when the driver has no notion of subscription usage.
  usageLimits: Schema.optional(ServerProviderUsageLimits),
  versionAdvisory: Schema.optionalKey(ServerProviderVersionAdvisory),
  /**
   * ACP Registry agents only: the registry's version when it is newer than
   * the prepared install, so Install / update agent can say "Update to vX".
   * Absent when the install is current, and on older servers.
   */
  registryAvailableVersion: Schema.optionalKey(TrimmedNonEmptyString),
  compatibilityAdvisory: Schema.optionalKey(ServerProviderCompatibilityAdvisory),
  updateState: Schema.optionalKey(ServerProviderUpdateState),
});
export type ServerProvider = typeof ServerProvider.Type;

// Provider status kinds grow over time (ServerProviderState,
// ServerProviderAuthStatus, ServerProviderVersionAdvisoryStatus,
// ServerProviderUpdateStatus); an older client must not fail the whole config
// decode over one provider it cannot render.
export const ServerProviders = ForwardCompatibleArray(ServerProvider);
export type ServerProviders = typeof ServerProviders.Type;

/**
 * Treat the optional `availability` as "available" when absent. This is
 * the rule legacy producers (which omit the field) and new producers
 * (which set it explicitly) agree on so consumers never have to thread
 * `?? "available"` defaults through their code paths.
 */
export const isProviderAvailable = (snapshot: ServerProvider): boolean =>
  snapshot.availability !== "unavailable";

/**
 * Treat an absent `supportsTextGeneration` as supported so legacy
 * producers, which all support application text generation, keep working
 * without resending the field.
 */
export const isProviderTextGenerationCapable = (snapshot: ServerProvider): boolean =>
  snapshot.supportsTextGeneration !== false;

export const ServerObservability = Schema.Struct({
  // Older hosts omit these; absence means unknown, never assumed opt-out.
  productUsageEnabled: Schema.optionalKey(Schema.Boolean),
  productUsageDestinationConfigured: Schema.optionalKey(Schema.Boolean),
  /**
   * Effective automatic crash/error reporting state at startup: the
   * `crashReportsEnabled` setting combined with `STUDIO_CRASH_REPORTS` and team
   * rules. Absent on servers older than crash reporting.
   */
  crashReportsActive: Schema.optionalKey(Schema.Boolean),
  /** True when `STUDIO_CRASH_REPORTS=false` (or team rules) force reports off. */
  crashReportsForcedOff: Schema.optionalKey(Schema.Boolean),
  logsDirectoryPath: TrimmedNonEmptyString,
  localTracingEnabled: Schema.Boolean,
  otlpTracesUrl: Schema.optional(TrimmedNonEmptyString),
  otlpTracesEnabled: Schema.Boolean,
  otlpMetricsUrl: Schema.optional(TrimmedNonEmptyString),
  otlpMetricsEnabled: Schema.Boolean,
  otlpLogsUrl: Schema.optional(TrimmedNonEmptyString),
  // Absent on servers from before the log signal shipped, so a newer client
  // reads those as having no log export rather than rejecting the whole config.
  otlpLogsEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
});
export type ServerObservability = typeof ServerObservability.Type;

export const ServerTraceDiagnosticsErrorKind = Schema.Literals([
  "trace-file-not-found",
  "trace-file-read-failed",
]);
export type ServerTraceDiagnosticsErrorKind = typeof ServerTraceDiagnosticsErrorKind.Type;

export const ServerTraceDiagnosticsSpanSummary = Schema.Struct({
  name: TrimmedNonEmptyString,
  count: NonNegativeInt,
  failureCount: NonNegativeInt,
  totalDurationMs: Schema.Number,
  averageDurationMs: Schema.Number,
  maxDurationMs: Schema.Number,
});
export type ServerTraceDiagnosticsSpanSummary = typeof ServerTraceDiagnosticsSpanSummary.Type;

export const ServerTraceDiagnosticsFailureSummary = Schema.Struct({
  name: TrimmedNonEmptyString,
  cause: TrimmedNonEmptyString,
  count: NonNegativeInt,
  lastSeenAt: Schema.DateTimeUtc,
  traceId: TrimmedNonEmptyString,
  spanId: TrimmedNonEmptyString,
});
export type ServerTraceDiagnosticsFailureSummary = typeof ServerTraceDiagnosticsFailureSummary.Type;

export const ServerTraceDiagnosticsRecentFailure = Schema.Struct({
  name: TrimmedNonEmptyString,
  cause: TrimmedNonEmptyString,
  durationMs: Schema.Number,
  endedAt: Schema.DateTimeUtc,
  traceId: TrimmedNonEmptyString,
  spanId: TrimmedNonEmptyString,
});
export type ServerTraceDiagnosticsRecentFailure = typeof ServerTraceDiagnosticsRecentFailure.Type;

export const ServerTraceDiagnosticsSpanOccurrence = Schema.Struct({
  name: TrimmedNonEmptyString,
  durationMs: Schema.Number,
  endedAt: Schema.DateTimeUtc,
  traceId: TrimmedNonEmptyString,
  spanId: TrimmedNonEmptyString,
});
export type ServerTraceDiagnosticsSpanOccurrence = typeof ServerTraceDiagnosticsSpanOccurrence.Type;

export const ServerTraceDiagnosticsLogEvent = Schema.Struct({
  spanName: TrimmedNonEmptyString,
  level: TrimmedNonEmptyString,
  message: TrimmedNonEmptyString,
  seenAt: Schema.DateTimeUtc,
  traceId: TrimmedNonEmptyString,
  spanId: TrimmedNonEmptyString,
});
export type ServerTraceDiagnosticsLogEvent = typeof ServerTraceDiagnosticsLogEvent.Type;

export const ServerTraceDiagnosticsResult = Schema.Struct({
  traceFilePath: TrimmedNonEmptyString,
  scannedFilePaths: Schema.Array(TrimmedNonEmptyString),
  readAt: Schema.DateTimeUtc,
  recordCount: NonNegativeInt,
  parseErrorCount: NonNegativeInt,
  firstSpanAt: Schema.Option(Schema.DateTimeUtc),
  lastSpanAt: Schema.Option(Schema.DateTimeUtc),
  failureCount: NonNegativeInt,
  interruptionCount: NonNegativeInt,
  slowSpanThresholdMs: NonNegativeInt,
  slowSpanCount: NonNegativeInt,
  logLevelCounts: Schema.Record(TrimmedNonEmptyString, NonNegativeInt),
  topSpansByCount: Schema.Array(ServerTraceDiagnosticsSpanSummary),
  slowestSpans: Schema.Array(ServerTraceDiagnosticsSpanOccurrence),
  commonFailures: Schema.Array(ServerTraceDiagnosticsFailureSummary),
  latestFailures: Schema.Array(ServerTraceDiagnosticsRecentFailure),
  latestWarningAndErrorLogs: Schema.Array(ServerTraceDiagnosticsLogEvent),
  partialFailure: Schema.Option(Schema.Boolean),
  error: Schema.Option(
    Schema.Struct({
      kind: ServerTraceDiagnosticsErrorKind,
      message: TrimmedNonEmptyString,
    }),
  ),
});
export type ServerTraceDiagnosticsResult = typeof ServerTraceDiagnosticsResult.Type;

export const ServerProcessSignal = Schema.Literals(["SIGINT", "SIGKILL"]);
export type ServerProcessSignal = typeof ServerProcessSignal.Type;

export const ServerProcessDiagnosticsEntry = Schema.Struct({
  pid: PositiveInt,
  startTimeMs: NonNegativeInt,
  ppid: NonNegativeInt,
  pgid: Schema.Option(Schema.Int),
  status: TrimmedNonEmptyString,
  cpuPercent: Schema.Number,
  rssBytes: NonNegativeInt,
  elapsed: TrimmedNonEmptyString,
  command: TrimmedNonEmptyString,
  depth: NonNegativeInt,
  childPids: Schema.Array(PositiveInt),
});
export type ServerProcessDiagnosticsEntry = typeof ServerProcessDiagnosticsEntry.Type;

export const ServerProcessDiagnosticsResult = Schema.Struct({
  serverPid: PositiveInt,
  readAt: Schema.DateTimeUtc,
  processCount: NonNegativeInt,
  totalRssBytes: NonNegativeInt,
  totalCpuPercent: Schema.Number,
  processes: Schema.Array(ServerProcessDiagnosticsEntry),
  error: Schema.Option(
    Schema.Struct({
      message: TrimmedNonEmptyString,
    }),
  ),
});
export type ServerProcessDiagnosticsResult = typeof ServerProcessDiagnosticsResult.Type;

export const ServerProcessResourceHistoryInput = Schema.Struct({
  windowMs: NonNegativeInt,
  bucketMs: NonNegativeInt,
});
export type ServerProcessResourceHistoryInput = typeof ServerProcessResourceHistoryInput.Type;

export const ServerProcessResourceHistoryBucket = Schema.Struct({
  startedAt: Schema.DateTimeUtc,
  endedAt: Schema.DateTimeUtc,
  avgCpuPercent: Schema.Number,
  maxCpuPercent: Schema.Number,
  maxRssBytes: NonNegativeInt,
  maxProcessCount: NonNegativeInt,
});
export type ServerProcessResourceHistoryBucket = typeof ServerProcessResourceHistoryBucket.Type;

export const ServerProcessResourceHistorySummary = Schema.Struct({
  processKey: TrimmedNonEmptyString,
  pid: PositiveInt,
  ppid: NonNegativeInt,
  command: TrimmedNonEmptyString,
  depth: NonNegativeInt,
  isServerRoot: Schema.Boolean,
  firstSeenAt: Schema.DateTimeUtc,
  lastSeenAt: Schema.DateTimeUtc,
  currentCpuPercent: Schema.Number,
  avgCpuPercent: Schema.Number,
  maxCpuPercent: Schema.Number,
  cpuSecondsApprox: Schema.Number,
  currentRssBytes: NonNegativeInt,
  maxRssBytes: NonNegativeInt,
  sampleCount: NonNegativeInt,
});
export type ServerProcessResourceHistorySummary = typeof ServerProcessResourceHistorySummary.Type;

export const ServerProcessResourceHistoryFailureTag = Schema.Literals([
  "ProcessDiagnosticsQueryTimeoutError",
  "ProcessDiagnosticsQueryFailedError",
  "ProcessDiagnosticsServerProcessSignalError",
  "ProcessDiagnosticsNotDescendantError",
  "ProcessDiagnosticsSignalFailedError",
]);
export type ServerProcessResourceHistoryFailureTag =
  typeof ServerProcessResourceHistoryFailureTag.Type;

export const ServerProcessResourceHistoryResult = Schema.Struct({
  readAt: Schema.DateTimeUtc,
  windowMs: NonNegativeInt,
  bucketMs: NonNegativeInt,
  sampleIntervalMs: NonNegativeInt,
  retainedSampleCount: NonNegativeInt,
  totalCpuSecondsApprox: Schema.Number,
  buckets: Schema.Array(ServerProcessResourceHistoryBucket),
  topProcesses: Schema.Array(ServerProcessResourceHistorySummary),
  error: Schema.Option(
    Schema.Struct({
      failureTag: ServerProcessResourceHistoryFailureTag,
      message: TrimmedNonEmptyString,
    }),
  ),
});
export type ServerProcessResourceHistoryResult = typeof ServerProcessResourceHistoryResult.Type;

export const ServerSignalProcessInput = Schema.Struct({
  pid: PositiveInt,
  startTimeMs: NonNegativeInt,
  signal: ServerProcessSignal,
});
export type ServerSignalProcessInput = typeof ServerSignalProcessInput.Type;

export const ServerSignalProcessResult = Schema.Struct({
  pid: PositiveInt,
  signal: ServerProcessSignal,
  signaled: Schema.Boolean,
  message: Schema.Option(TrimmedNonEmptyString),
});
export type ServerSignalProcessResult = typeof ServerSignalProcessResult.Type;

/**
 * A palette the environment's machine publishes for Persi to follow, read
 * from a theme file next to the rest of the environment's state. Two seed
 * colors rather than a full palette: clients derive the remaining roles with
 * the same generator the guided theme editor uses, so a desktop theme carries
 * over as a coherent Persi palette instead of a foreign one.
 */
export const EnvironmentThemeColor = Schema.String.check(
  Schema.isPattern(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/),
);
export type EnvironmentThemeColor = typeof EnvironmentThemeColor.Type;

/**
 * Matches the client-side theme id rule, so a published id is selectable.
 * The appearance keywords are excluded outright: a published `dark.json`
 * would otherwise capture every client whose stored preference is the stock
 * `"dark"`, retinting people who never chose it.
 */
export const EnvironmentThemeId = Schema.String.check(
  Schema.isPattern(/^(?!(?:system|light|dark)$)[a-z0-9](?:[a-z0-9-]{0,47})$/),
);
export type EnvironmentThemeId = typeof EnvironmentThemeId.Type;

/**
 * Role colors as published. Values are any CSS color the client's theme
 * parser accepts (exported theme files use oklch), canonicalized client-side;
 * roles a build does not know are dropped there, so a machine may publish
 * roles a newer client added without breaking an older one. Keys must still
 * be role-shaped and values color-sized, so the record stays open to future
 * vocabulary without being an arbitrary-payload channel.
 */
const EnvironmentThemeColors = Schema.Record(
  Schema.String.check(Schema.isPattern(/^[a-zA-Z][a-zA-Z0-9]{0,63}$/)),
  TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
);

const environmentThemeFields = {
  /**
   * Standard exported theme files (the Download button's output) carry
   * `version: 1`; the seeded short form a desktop generates has no version.
   */
  version: Schema.optional(Schema.Literal(1)),
  /** Shown on the theme card, e.g. the desktop theme's own name. */
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(48)),
  appearance: Schema.Literals(["light", "dark"]),
  /**
   * Seed colors. When present, clients derive the full palette from them with
   * the guided theme editor's generator and layer `colors` on top; when
   * absent, `colors` is the palette, as in an exported theme file.
   */
  canvas: Schema.optional(EnvironmentThemeColor),
  accent: Schema.optional(EnvironmentThemeColor),
  colors: Schema.optional(EnvironmentThemeColors),
  /** The other appearance's palette, as exported theme files carry it. */
  variants: Schema.optional(
    Schema.Struct({
      light: Schema.optional(EnvironmentThemeColors),
      dark: Schema.optional(EnvironmentThemeColors),
    }),
  ),
};

/** One published theme file. The id is the filename, not part of the content,
 * so a file cannot claim another file's identity; an embedded `id` is ignored. */
export const EnvironmentThemeFile = Schema.Struct(environmentThemeFields);
export type EnvironmentThemeFile = typeof EnvironmentThemeFile.Type;

export const EnvironmentTheme = Schema.Struct({
  /** The publishing filename without its extension, stable across recolors. */
  id: EnvironmentThemeId,
  ...environmentThemeFields,
});
export type EnvironmentTheme = typeof EnvironmentTheme.Type;

/**
 * Whether a theme file carries anything to render. A file with neither seeds
 * nor colors would show as the stock palette wearing a name, which reads as a
 * bug rather than a theme — the CLI and the server watcher both reject it,
 * through this one predicate so they cannot drift.
 */
export function environmentThemeFileHasColors(file: EnvironmentThemeFile): boolean {
  return (
    (file.canvas !== undefined && file.accent !== undefined) ||
    (file.colors !== undefined && Object.keys(file.colors).length > 0)
  );
}

export const ServerDirectEndpointKind = Schema.Literals(["lan", "tailnet"]);
export type ServerDirectEndpointKind = typeof ServerDirectEndpointKind.Type;

export const ServerDirectEndpoint = Schema.Struct({
  kind: ServerDirectEndpointKind,
  httpBaseUrl: TrimmedNonEmptyString,
});
export type ServerDirectEndpoint = typeof ServerDirectEndpoint.Type;

/**
 * How full the disk holding a machine's app data is, in the decimal units a
 * Mac shows: `low` is under 5 GB free and `critical` under 1 GB. The server
 * clears `low` only above 6 GB and `critical` only above 1.5 GB, so a disk
 * hovering at a line does not flap. A level this build does not know drops
 * the whole status rather than the config (see `ServerConfig.storage`).
 */
export const StorageStatusLevel = Schema.Literals(["ok", "low", "critical"]);
export type StorageStatusLevel = typeof StorageStatusLevel.Type;

/**
 * The size of the app's home folder (`~/.specwithcode`) and its parts, as a
 * bounded walk that counts each file once measured it. `large` passes the
 * size set in Storage settings; `growing` means a part grew abnormally since
 * the measurement before. Part keys are open-ended (`worktrees`, `database`,
 * `backups`, `scratch`, `evidence`, `release`, `logs`, `other`).
 */
export const StorageHomeUsageLevel = Schema.Literals(["ok", "large", "growing"]);
export type StorageHomeUsageLevel = typeof StorageHomeUsageLevel.Type;

export const StorageHomeUsagePart = Schema.Struct({
  key: TrimmedNonEmptyString,
  bytes: NonNegativeInt,
  /** Bytes added since the measurement before, when it grew abnormally. */
  grewBytes: Schema.optionalKey(NonNegativeInt),
});
export type StorageHomeUsagePart = typeof StorageHomeUsagePart.Type;

export const StorageHomeUsage = Schema.Struct({
  level: StorageHomeUsageLevel,
  path: TrimmedNonEmptyString,
  totalBytes: NonNegativeInt,
  /** The warning size from settings in bytes, or null when the warning is off. */
  warnAboveBytes: Schema.NullOr(NonNegativeInt),
  parts: Schema.Array(StorageHomeUsagePart),
  /** Checkouts (folders holding `.git`) under the worktrees folder. */
  worktreeCount: NonNegativeInt,
  /** False when the walk stopped at its time or entry limit: sizes are lower bounds. */
  complete: Schema.Boolean,
  checkedAt: IsoDateTime,
});
export type StorageHomeUsage = typeof StorageHomeUsage.Type;

/** A home usage this build cannot read drops itself, never the disk status. */
const BestEffortStorageHomeUsage = StorageHomeUsage.pipe(
  Schema.catchDecoding(() => Effect.succeedNone),
  Schema.catchEncoding(() => Effect.succeedNone),
);

/**
 * A mounted local volume on the same machine with far more room than the one
 * holding the app's data (Linux only: `/srv`, `/data`, a second disk), named
 * while the disk is low so the card can say where the app folder belongs.
 */
export const StorageRoomierVolume = Schema.Struct({
  path: TrimmedNonEmptyString,
  freeBytes: NonNegativeInt,
  fileSystem: TrimmedNonEmptyString,
  /** Copy-on-write clones (XFS, Btrfs): worktree and folder copies cost almost nothing. */
  clones: Schema.Boolean,
});
export type StorageRoomierVolume = typeof StorageRoomierVolume.Type;

export const StorageStatus = Schema.Struct({
  level: StorageStatusLevel,
  freeBytes: NonNegativeInt,
  totalBytes: NonNegativeInt,
  checkedAt: IsoDateTime,
  /** Present only while the disk is low and such a volume exists. */
  roomierVolume: Schema.optionalKey(StorageRoomierVolume),
  /** Absent before the first measurement and on servers that predate it. */
  homeUsage: Schema.optionalKey(BestEffortStorageHomeUsage),
});
export type StorageStatus = typeof StorageStatus.Type;

/**
 * A byte count from statfs as a wire-safe integer. Some network, FUSE and
 * cloud mounts report capacities near 2^64, past what `NonNegativeInt`
 * accepts, so the count is capped at `Number.MAX_SAFE_INTEGER` (8 PB).
 */
export function statfsBytes(blocks: bigint, blockSize: bigint): number {
  const bytes = blocks * blockSize;
  if (bytes <= 0n) return 0;
  return bytes >= BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(bytes);
}

/**
 * Free space as people read it on a Mac (decimal units): "3.2 GB", "640 MB".
 * One decimal under 10 GB, whole numbers above. Rounds before picking the
 * unit, so 9.97 GB reads "10 GB" and 999.7 MB reads "1.0 GB".
 */
export function formatStorageFreeSpace(bytes: number): string {
  const tenthsOfGigabyte = Math.round(bytes / 1e8);
  if (tenthsOfGigabyte >= 100) return `${Math.round(bytes / 1e9)} GB`;
  const megabytes = Math.max(0, Math.round(bytes / 1e6));
  if (megabytes >= 1000) return `${(tenthsOfGigabyte / 10).toFixed(1)} GB`;
  return `${megabytes} MB`;
}

/**
 * The storage field of a config: a status this build cannot read or write
 * (a newer level, an out-of-range count) drops the key instead of failing
 * the whole config, which would read as the machine being offline.
 */
const BestEffortStorageStatus = StorageStatus.pipe(
  Schema.catchDecoding(() => Effect.succeedNone),
  Schema.catchEncoding(() => Effect.succeedNone),
);

export const ServerConfig = Schema.Struct({
  environment: ExecutionEnvironmentDescriptor,
  auth: ServerAuthDescriptor,
  cwd: TrimmedNonEmptyString,
  keybindingsConfigPath: TrimmedNonEmptyString,
  keybindings: ResolvedKeybindingsConfig,
  issues: ServerConfigIssues,
  providers: ServerProviders,
  // Editor ids grow over time; drop ones this build does not know rather than
  // failing the whole config decode.
  availableEditors: ForwardCompatibleArray(EditorId),
  /**
   * SSH hosts this environment advertises for remote open-in-editor links.
   * Absent on servers that predate the feature; empty when the machine has no
   * sshd or no advertisable name.
   */
  remoteOpenTargets: Schema.optionalKey(ForwardCompatibleArray(RemoteOpenTarget)),
  /**
   * Direct addresses this server listens on right now (LAN and tailnet), so a
   * client connected one way can learn the others. Hints only: the client
   * checks each address answers as this environment before using it. Absent on
   * servers that predate the feature; empty when bound to loopback only.
   */
  directEndpoints: Schema.optionalKey(ForwardCompatibleArray(ServerDirectEndpoint)),
  observability: ServerObservability,
  settings: ServerSettings,
  /** The machine's Team rules. Absent with no rules, and on servers that predate them. */
  teamRules: Schema.optionalKey(TeamRulesSummary),
  /** Whether shell subscriptions can emit an opt-in catch-up completion marker. */
  shellResumeCompletionMarker: Schema.optionalKey(Schema.Boolean),
  /** Whether shell.openInEditor honors `LaunchEditorInput.reveal` for the
      file-manager editor. */
  shellRevealInFileManager: Schema.optionalKey(Schema.Boolean),
  /** File-manager wording clients should use for reveal actions. */
  shellRevealInFileManagerKind: Schema.optionalKey(FileManagerRevealKind),
  /** Whether thread subscriptions can emit an opt-in catch-up completion marker. */
  threadResumeCompletionMarker: Schema.optionalKey(Schema.Boolean),
  /**
   * Whether thread detail reads accept a turn window (`turnLimit`/
   * `beforeCursor`) and return `page` metadata. Clients must not send window
   * fields to servers that don't advertise this.
   */
  threadSnapshotPagination: Schema.optionalKey(Schema.Boolean),
  /**
   * Whether projects.createNew accepts `specweave` and projects.specweaveSetUp
   * exists. Older servers drop the field silently, so clients hide the option.
   */
  specweaveSetUp: Schema.optionalKey(Schema.Boolean),
  /**
   * Whether projects.createNew accepts `sample: "first-feature"` and
   * projects.firstFeatureGuide exists (1398). Without it clients show no first
   * feature offer and never send `sample`.
   */
  firstFeatureSample: Schema.optionalKey(Schema.Boolean),
  /**
   * Whether this server keeps projects with no folder: projects.createNew takes
   * `noFolder` and `project.folder.detach` exists (1646). Without it clients
   * always ask for a folder.
   */
  folderlessProjects: Schema.optionalKey(Schema.Boolean),
  /**
   * A first feature guide on this machine ended `finished` (1398 AC-21), in a
   * project that may since have been removed. The offer is then gone for good;
   * the command palette can still make a new sample. Absent means not known.
   */
  firstFeatureFinished: Schema.optionalKey(Schema.Boolean),
  /** Whether thread reads accept the reasoningMessages opt-in. */
  reasoningMessages: Schema.optionalKey(Schema.Boolean),
  /**
   * Folder behind this environment's Scratch project, for threads that need
   * no repository. Present only on servers that answer projects.ensureScratch
   * and whose data dir is outside a Git checkout.
   */
  scratchWorkspaceRoot: Schema.optionalKey(TrimmedNonEmptyString),
  /**
   * Folder that holds projects started from just a name. Present only on
   * servers that answer projects.createNew.
   */
  newProjectsRoot: Schema.optionalKey(TrimmedNonEmptyString),
  /**
   * The folder this machine's owner keeps projects in (such as ~/Projects),
   * offered first when choosing where a new project goes. It may not exist
   * yet. Present only on servers that also answer filesystem.createDirectory.
   */
  suggestedProjectsRoot: Schema.optionalKey(TrimmedNonEmptyString),
  /**
   * Palettes published by this environment's machine. Never sent in a config
   * snapshot: the theme stream emits the current set before any change, so a
   * snapshot carrying it too would hand every subscriber the same array twice
   * per connect. Clients populate this by projecting `environmentThemesUpdated`,
   * and it stays absent for subscribers that did not opt in.
   */
  environmentThemes: Schema.optional(Schema.Array(EnvironmentTheme)),
  /**
   * Quota reported by configured `usageLimitSources`. Like themes, never in
   * a snapshot: the source stream emits the current set on subscribe, and it
   * stays absent for subscribers that did not opt in.
   */
  usageLimitSources: Schema.optional(UsageLimitSourceSnapshots),
  /**
   * Free space on the disk holding this machine's app data. Absent on servers
   * that predate the feature, before the first check, and when the status
   * cannot be read. The server resends the snapshot when the level or the
   * free space changes noticeably, so clients that predate the field just
   * ignore it.
   */
  storage: Schema.optionalKey(BestEffortStorageStatus),
});
export type ServerConfig = typeof ServerConfig.Type;

/**
 * The machine an environment should be drawn as: the user's pick, else what
 * the server detected, else a generic server. Settings only exist once
 * connected; a descriptor alone (relay discovery, before any connection)
 * still yields the detected kind. A null config (nothing known yet, or an
 * older server) resolves to the same generic so rows never flicker between
 * glyphs.
 */
export function resolveEnvironmentMachineKind(
  config: {
    readonly environment: Pick<ExecutionEnvironmentDescriptor, "platform">;
    readonly settings?: Pick<ServerSettings, "environmentIcon">;
  } | null,
): EnvironmentMachineKind {
  return config?.settings?.environmentIcon ?? config?.environment.platform.machine ?? "server";
}

const ServerUpsertKeybindingReplaceTarget = Schema.Struct({
  key: KeybindingValue,
  command: KeybindingCommand,
  when: Schema.optional(KeybindingWhen),
});

export const ServerUpsertKeybindingInput = Schema.Struct({
  key: KeybindingValue,
  command: KeybindingCommand,
  when: Schema.optional(KeybindingWhen),
  replace: Schema.optional(ServerUpsertKeybindingReplaceTarget),
});
export type ServerUpsertKeybindingInput = typeof ServerUpsertKeybindingInput.Type;

export const ServerRemoveKeybindingInput = ServerUpsertKeybindingReplaceTarget;
export type ServerRemoveKeybindingInput = typeof ServerRemoveKeybindingInput.Type;

export const ServerUpsertKeybindingResult = Schema.Struct({
  keybindings: ResolvedKeybindingsConfig,
  issues: ServerConfigIssues,
});
export type ServerUpsertKeybindingResult = typeof ServerUpsertKeybindingResult.Type;

export const ServerRemoveKeybindingResult = ServerUpsertKeybindingResult;
export type ServerRemoveKeybindingResult = typeof ServerRemoveKeybindingResult.Type;

export const ServerConfigUpdatedPayload = Schema.Struct({
  issues: ServerConfigIssues,
  providers: ServerProviders,
  settings: Schema.optional(ServerSettings),
});
export type ServerConfigUpdatedPayload = typeof ServerConfigUpdatedPayload.Type;

export const ServerConfigKeybindingsUpdatedPayload = Schema.Struct({
  keybindings: ResolvedKeybindingsConfig,
  issues: ServerConfigIssues,
});
export type ServerConfigKeybindingsUpdatedPayload =
  typeof ServerConfigKeybindingsUpdatedPayload.Type;

export const ServerConfigProviderStatusesPayload = Schema.Struct({
  providers: ServerProviders,
  /** Rules change what providers offer, so they travel with the list. */
  teamRules: Schema.optionalKey(TeamRulesSummary),
});
export type ServerConfigProviderStatusesPayload = typeof ServerConfigProviderStatusesPayload.Type;

export const ServerConfigSettingsUpdatedPayload = Schema.Struct({
  settings: ServerSettings,
});
export type ServerConfigSettingsUpdatedPayload = typeof ServerConfigSettingsUpdatedPayload.Type;

export const ServerConfigStreamSnapshotEvent = Schema.Struct({
  version: Schema.Literal(1),
  type: Schema.Literal("snapshot"),
  config: ServerConfig,
});
export type ServerConfigStreamSnapshotEvent = typeof ServerConfigStreamSnapshotEvent.Type;

export const ServerConfigStreamKeybindingsUpdatedEvent = Schema.Struct({
  version: Schema.Literal(1),
  type: Schema.Literal("keybindingsUpdated"),
  payload: ServerConfigKeybindingsUpdatedPayload,
});
export type ServerConfigStreamKeybindingsUpdatedEvent =
  typeof ServerConfigStreamKeybindingsUpdatedEvent.Type;

export const ServerConfigStreamProviderStatusesEvent = Schema.Struct({
  version: Schema.Literal(1),
  type: Schema.Literal("providerStatuses"),
  payload: ServerConfigProviderStatusesPayload,
});
export type ServerConfigStreamProviderStatusesEvent =
  typeof ServerConfigStreamProviderStatusesEvent.Type;

export const ServerConfigStreamSettingsUpdatedEvent = Schema.Struct({
  version: Schema.Literal(1),
  type: Schema.Literal("settingsUpdated"),
  payload: ServerConfigSettingsUpdatedPayload,
});
export type ServerConfigStreamSettingsUpdatedEvent =
  typeof ServerConfigStreamSettingsUpdatedEvent.Type;

export const ServerConfigEnvironmentThemesUpdatedPayload = Schema.Struct({
  /** The full published set; empty once the machine publishes none. */
  themes: Schema.Array(EnvironmentTheme),
});
export type ServerConfigEnvironmentThemesUpdatedPayload =
  typeof ServerConfigEnvironmentThemesUpdatedPayload.Type;

export const ServerConfigStreamEnvironmentThemesUpdatedEvent = Schema.Struct({
  version: Schema.Literal(1),
  type: Schema.Literal("environmentThemesUpdated"),
  payload: ServerConfigEnvironmentThemesUpdatedPayload,
});
export type ServerConfigStreamEnvironmentThemesUpdatedEvent =
  typeof ServerConfigStreamEnvironmentThemesUpdatedEvent.Type;

export const ServerConfigUsageLimitSourcesUpdatedPayload = Schema.Struct({
  /** The full set; empty once no source is configured. */
  sources: UsageLimitSourceSnapshots,
});
export type ServerConfigUsageLimitSourcesUpdatedPayload =
  typeof ServerConfigUsageLimitSourcesUpdatedPayload.Type;

export const ServerConfigStreamUsageLimitSourcesUpdatedEvent = Schema.Struct({
  version: Schema.Literal(1),
  type: Schema.Literal("usageLimitSourcesUpdated"),
  payload: ServerConfigUsageLimitSourcesUpdatedPayload,
});
export type ServerConfigStreamUsageLimitSourcesUpdatedEvent =
  typeof ServerConfigStreamUsageLimitSourcesUpdatedEvent.Type;

export const ServerConfigStreamEvent = Schema.Union([
  ServerConfigStreamSnapshotEvent,
  ServerConfigStreamKeybindingsUpdatedEvent,
  ServerConfigStreamProviderStatusesEvent,
  ServerConfigStreamSettingsUpdatedEvent,
  ServerConfigStreamEnvironmentThemesUpdatedEvent,
  ServerConfigStreamUsageLimitSourcesUpdatedEvent,
]);
export type ServerConfigStreamEvent = typeof ServerConfigStreamEvent.Type;

/** Terminal selection recorded by the service launcher for one update. */
export const ServerSelfUpdateOutcome = Schema.Struct({
  id: TrimmedNonEmptyString,
  fromVersion: TrimmedNonEmptyString,
  targetVersion: TrimmedNonEmptyString,
  status: Schema.Literals(["committed", "rolled-back", "failed"]),
  reason: Schema.optionalKey(TrimmedNonEmptyString),
});
export type ServerSelfUpdateOutcome = typeof ServerSelfUpdateOutcome.Type;

export const ServerLifecycleReadyPayload = Schema.Struct({
  at: IsoDateTime,
  environment: ExecutionEnvironmentDescriptor,
  /** Present when this process resumed a launcher-managed update. */
  updateOutcome: Schema.optionalKey(ServerSelfUpdateOutcome),
});
export type ServerLifecycleReadyPayload = typeof ServerLifecycleReadyPayload.Type;

export const ServerLifecycleWelcomePayload = Schema.Struct({
  environment: ExecutionEnvironmentDescriptor,
  cwd: TrimmedNonEmptyString,
  projectName: TrimmedNonEmptyString,
  bootstrapStatus: Schema.optional(Schema.Literals(["pending", "complete"])),
  bootstrapProjectId: Schema.optional(ProjectId),
  bootstrapThreadId: Schema.optional(ThreadId),
  bootstrapProjectCreated: Schema.optional(Schema.Boolean),
  bootstrapThreadCreated: Schema.optional(Schema.Boolean),
});
export type ServerLifecycleWelcomePayload = typeof ServerLifecycleWelcomePayload.Type;

export const ServerLifecycleLegacyThreadMigrationPayload = Schema.Struct({
  status: Schema.Union([Schema.Literal("running"), Schema.Literal("complete")]),
  totalThreadCount: NonNegativeInt,
});
export type ServerLifecycleLegacyThreadMigrationPayload =
  typeof ServerLifecycleLegacyThreadMigrationPayload.Type;

export const ServerLifecycleStreamWelcomeEvent = Schema.Struct({
  version: Schema.Literal(1),
  sequence: NonNegativeInt,
  type: Schema.Literal("welcome"),
  payload: ServerLifecycleWelcomePayload,
});
export type ServerLifecycleStreamWelcomeEvent = typeof ServerLifecycleStreamWelcomeEvent.Type;

export const ServerLifecycleStreamReadyEvent = Schema.Struct({
  version: Schema.Literal(1),
  sequence: NonNegativeInt,
  type: Schema.Literal("ready"),
  payload: ServerLifecycleReadyPayload,
});
export type ServerLifecycleStreamReadyEvent = typeof ServerLifecycleStreamReadyEvent.Type;

export const ServerLifecycleStreamLegacyThreadMigrationEvent = Schema.Struct({
  version: Schema.Literal(1),
  sequence: NonNegativeInt,
  type: Schema.Literal("legacyThreadMigration"),
  payload: ServerLifecycleLegacyThreadMigrationPayload,
});
export type ServerLifecycleStreamLegacyThreadMigrationEvent =
  typeof ServerLifecycleStreamLegacyThreadMigrationEvent.Type;

export const ServerLifecycleStreamEvent = Schema.Union([
  ServerLifecycleStreamWelcomeEvent,
  ServerLifecycleStreamReadyEvent,
  ServerLifecycleStreamLegacyThreadMigrationEvent,
]);
export type ServerLifecycleStreamEvent = typeof ServerLifecycleStreamEvent.Type;

/**
 * How far the search for one agent's command got. `installed` runs, but this
 * search does not read its sign-in.
 */
export const AgentSearchState = Schema.Literals([
  "ready",
  "signed-out",
  "installed",
  "not-installed",
  "unknown",
]);
export type AgentSearchState = typeof AgentSearchState.Type;

export const FoundAgent = Schema.Struct({
  /** A built-in driver kind, or the registry id of an agent that is only offered. */
  agent: TrimmedNonEmptyString,
  kind: Schema.Literals(["builtIn", "registry"]),
  /** The command or path that was run. */
  command: Schema.String,
  /** The file that command is on this machine, when it was found. Older servers leave it out. */
  path: Schema.optionalKey(Schema.String),
  state: AgentSearchState,
});
export type FoundAgent = typeof FoundAgent.Type;

/** What the search for installed agents has found so far on a machine. */
export const AgentSearch = Schema.Struct({
  /** Every agent that has answered, from this search or the one before it. */
  agents: Schema.Array(FoundAgent),
  /** Agents still being checked. Empty once the search is done. */
  pending: Schema.Array(TrimmedNonEmptyString),
  /** The folders a command name was looked up in. */
  searched: Schema.Array(Schema.String),
  /** When the last finished search ended. Absent until one has. */
  checkedAt: Schema.optionalKey(IsoDateTime),
  /**
   * Whether the machine has Git, which agents use to track and undo their
   * changes. Absent from a server that does not look, and when the check gave
   * no answer.
   */
  git: Schema.optionalKey(Schema.Literals(["present", "missing"])),
});
export type AgentSearch = typeof AgentSearch.Type;

export const ServerProviderUpdatedPayload = Schema.Struct({
  providers: ServerProviders,
  /**
   * Sent when the request asked to find agents and this server can; `providers`
   * is then empty, because the reply is read again while the search runs. A
   * search in a shape this build does not know reads as absent, not as a
   * failed call.
   */
  agentSearch: ForwardCompatibleOptional(AgentSearch),
});
export type ServerProviderUpdatedPayload = typeof ServerProviderUpdatedPayload.Type;

export const ServerProviderUpdateInput = Schema.Struct({
  provider: ProviderDriverKind,
  targetVersion: Schema.optionalKey(TrimmedNonEmptyString),
  instanceId: Schema.optionalKey(ProviderInstanceId),
  // Skip the installer-idle check. Running sessions keep the old files until
  // they restart; the installer replaces them by unlink/rename.
  force: Schema.optionalKey(Schema.Boolean),
});
export type ServerProviderUpdateInput = typeof ServerProviderUpdateInput.Type;

export class ServerProviderUpdateError extends Schema.TaggedError<ServerProviderUpdateError>()(
  "ServerProviderUpdateError",
  {
    provider: ProviderDriverKind,
    reason: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Provider update failed for ${this.provider}: ${this.reason}`;
  }
}

export const ServerSelfUpdateInput = Schema.Struct({
  /** Exact npm version of the `specweave-studio` package to install (never a dist-tag, so
      the server and the acknowledging client agree on what was requested). */
  targetVersion: TrimmedNonEmptyString,
  /** Opt-in recovery for provider turns that are running when the server
      hands off to its replacement. Missing and false keep restart behavior
      conservative under version skew. */
  continueRunningThreads: Schema.optionalKey(Schema.Boolean),
});
export type ServerSelfUpdateInput = typeof ServerSelfUpdateInput.Type;

/** Acknowledgement that the update artifact is installed and the server is
    about to restart into it — the connection will drop moments later. */
export const ServerSelfUpdateResult = Schema.Struct({
  targetVersion: TrimmedNonEmptyString,
  method: ServerSelfUpdateMethod,
  /** Launcher-generated correlation ID. Absent when talking to older servers. */
  updateId: Schema.optionalKey(TrimmedNonEmptyString),
  /** Desktop preparation token. Present only for the desktop-app method. */
  desktopUpdateToken: Schema.optionalKey(TrimmedNonEmptyString),
});
export type ServerSelfUpdateResult = typeof ServerSelfUpdateResult.Type;

export const DesktopUpdateCommitInput = Schema.Struct({
  requestId: TrimmedNonEmptyString,
});
export type DesktopUpdateCommitInput = typeof DesktopUpdateCommitInput.Type;

export const ServerSelfUpdateProgressStage = Schema.Literals(["downloading", "installing"]);
export type ServerSelfUpdateProgressStage = typeof ServerSelfUpdateProgressStage.Type;

export const ServerSelfUpdateProgressEvent = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("progress"),
    stage: ServerSelfUpdateProgressStage,
  }),
  Schema.Struct({
    type: Schema.Literal("complete"),
    result: ServerSelfUpdateResult,
  }),
]);
export type ServerSelfUpdateProgressEvent = typeof ServerSelfUpdateProgressEvent.Type;

export class ServerSelfUpdateError extends Schema.TaggedError<ServerSelfUpdateError>()(
  "ServerSelfUpdateError",
  {
    reason: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Server update failed: ${this.reason}`;
  }
}
