/**
 * The handoff mode document and the pure rules over it: effective mode, the
 * lease and its epoch, the side-effect journal, the badge, and what a
 * destination accepts (replicas, takeovers, heartbeats). No I/O here, so
 * every rule is tested without a server.
 */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  DEFAULT_HANDOFF_CONFIG,
  HANDOFF_LEASE_STALE_MS,
  type EnvironmentId,
  type HandoffBadge,
  HandoffCheckpoint,
  HandoffConfig,
  type HandoffConfigPatch,
  HandoffContinuation,
  HandoffIncomingReplica,
  HandoffLease,
  HandoffMachineRun,
  type HandoffModeErrorCode,
  HandoffModeSetting,
  type HandoffPreflightCheck,
  HandoffReplicaStatus,
  HandoffThreadModeSetting,
  ModelSelection,
  NonNegativeInt,
  ProjectId,
  ProviderInteractionMode,
  RuntimeMode,
  ThreadExecutionRecord,
  type ThreadId,
  ThreadSideEffect,
  type ThreadSideEffectKind,
  TeamRulesCarried,
} from "@specweave-studio/contracts";

import {
  HandoffLauncher,
  PeerTranscriptMessage,
  type ReplicateMeta,
  ReplicateSet,
  TakeoverRequest,
  TakeoverResponse,
} from "./handoffWire.ts";
import { HandoffReviewLock } from "./handoffReviewLock.ts";

export const HANDOFF_SIDE_EFFECT_JOURNAL_MAX = 200;

export const HandoffThreadRecord = Schema.Struct({
  projectId: ProjectId,
  mode: HandoffThreadModeSetting,
  checkpoint: Schema.NullOr(HandoffCheckpoint),
  replicas: Schema.Array(HandoffReplicaStatus),
  lease: Schema.NullOr(HandoffLease),
  continuedOn: Schema.NullOr(HandoffContinuation),
  fencedBranch: Schema.NullOr(Schema.String),
  lastError: Schema.NullOr(Schema.String),
  /** Set when handoff mode itself interrupted the latest run. */
  fencedBy: Schema.NullOr(Schema.Literals(["handoff", "sleep"])),
  sideEffects: Schema.Array(ThreadSideEffect),
  /** A continuation resumes the source's turn under its key. */
  resumeTurnKey: Schema.NullOr(Schema.String),
  /** The lease epoch each recent run started under, newest last. */
  runEpochs: Schema.Record(Schema.String, NonNegativeInt),
  /**
   * A takeover sent while handing off that got no answer. The source re-sends
   * it at the same epoch (the destination answers a repeat idempotently) until
   * the destination answers or definitely refuses. Added after the first
   * release, so older files decode to null.
   */
  pendingTakeover: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        destinationEnvironmentId: Schema.String,
        request: TakeoverRequest,
      }),
    ),
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /**
   * The handoff note and recent transcript for a continuation that arrived idle
   * (nothing to resume). Its first turn carries it ahead of the user's message;
   * cleared once a run starts. Added later, so older files decode to null.
   */
  pendingSeed: Schema.optionalKey(Schema.NullOr(Schema.String)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /**
   * Set while a machine that may continue this thread on its own (automatic
   * continuation) has gone quiet: no turn starts here until it answers again.
   * Saved so a restart keeps it. Added later, so older files decode to null.
   */
  autoFence: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        environmentId: Schema.String,
        machineLabel: Schema.String,
        at: Schema.String,
      }),
    ),
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /**
   * Another machine continued this thread, but the row that keeps its launcher
   * waiting for the result could not be written: what to write, tried again on
   * every lease tick until it is on disk. Absent when nothing is owed.
   */
  followOwed: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        destinationEnvironmentId: Schema.String,
        epoch: NonNegativeInt,
        threadId: Schema.String,
        projectId: Schema.NullOr(Schema.String),
      }),
    ),
  ),
  /**
   * For a continuation that arrived here: the machine where a thread waits for
   * its result and the machines that one can ask. This machine hands the work
   * on only within them. Absent when nobody waits.
   */
  launcher: Schema.optionalKey(Schema.NullOr(HandoffLauncher)),
});
export type HandoffThreadRecord = typeof HandoffThreadRecord.Type;

/** What a destination keeps beside an incoming replica to continue it. */
export const HandoffIncomingDetail = Schema.Struct({
  sourceProjectId: ProjectId,
  repositoryPath: Schema.String,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  transcript: Schema.Array(PeerTranscriptMessage),
  execution: Schema.NullOr(ThreadExecutionRecord),
  /** The ceiling the thread carries; absent from copies sent before it existed. */
  carried: Schema.optional(TeamRulesCarried),
  /** The reviewer lock as the source sent it (`ReplicateMeta.reviewLock`). */
  reviewLock: Schema.optional(Schema.NullOr(HandoffReviewLock)),
  /** The thread's worktree set at this checkpoint; absent for a thread in one repository. */
  set: Schema.optional(ReplicateSet),
  /** The epoch this machine continued the thread at, and what it answered. */
  takeoverEpoch: Schema.NullOr(NonNegativeInt),
  takeover: Schema.NullOr(TakeoverResponse),
  /** The handoff version the source ran when it sent this copy; absent before the check existed. */
  sourceProtocolVersion: Schema.optional(NonNegativeInt),
  sourceAppVersion: Schema.optional(Schema.String),
  /** Who waits for the result, when the copy is of a continuation that arrived on the source. */
  launcher: Schema.optional(HandoffLauncher),
  /**
   * The delay after which this machine continues the copy on its own, as the
   * source's latest heartbeat named it; null when the source named another
   * machine or none. Added later, so older files decode to null.
   */
  autoContinueMinutes: Schema.optionalKey(Schema.NullOr(NonNegativeInt)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
});
export type HandoffIncomingDetail = typeof HandoffIncomingDetail.Type;

/**
 * A machine this one named in a heartbeat as the one to continue its threads
 * automatically: the delay it was given and when its silence started counting.
 */
export const AutoContinuePeerState = Schema.Struct({
  minutes: NonNegativeInt,
  baselineAt: Schema.String,
});
export type AutoContinuePeerState = typeof AutoContinuePeerState.Type;

/**
 * What a takeover of one source thread started here: the continuation's id and the
 * epoch it took, saved with the continuation's lease before it launches and marked
 * once it launched. It outlives the replica's eviction and a later move of the
 * continuation, so the source thread's continuation can still be named.
 */
export const ContinuationReceipt = Schema.Struct({
  threadId: Schema.String,
  epoch: NonNegativeInt,
  launched: Schema.Boolean,
  at: Schema.String,
});
export type ContinuationReceipt = typeof ContinuationReceipt.Type;

export const HandoffDocument = Schema.Struct({
  version: Schema.Literal(1),
  config: HandoffConfig,
  projectModes: Schema.Record(Schema.String, HandoffModeSetting),
  threads: Schema.Record(Schema.String, HandoffThreadRecord),
  incoming: Schema.Array(HandoffIncomingReplica),
  /** Keyed by `incomingKey`; added after the first release, so older files decode to `{}`. */
  incomingDetails: Schema.optionalKey(Schema.Record(Schema.String, HandoffIncomingDetail)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed({})),
  ),
  pausedSince: Schema.NullOr(Schema.String),
  machineRun: Schema.NullOr(HandoffMachineRun),
  /** Keyed by environment id; added later, so older files decode to `{}`. */
  autoContinuePeers: Schema.optionalKey(Schema.Record(Schema.String, AutoContinuePeerState)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed({})),
  ),
  /**
   * Away mode's latest session (AwaySession, 1267), or null. Kept as raw JSON
   * and decoded by AwayRunner (`awaySessionOf`), so a session another version
   * wrote reads as none instead of emptying the whole file; an older server
   * drops the key and keeps the rest.
   */
  awaySession: Schema.optionalKey(Schema.Unknown).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /**
   * Keyed by `incomingKey`: the continuation a takeover of that source thread started
   * here. At most HANDOFF_CONTINUATION_RECEIPTS_MAX, the oldest unlaunched dropped
   * first. Added later, so older files decode to `{}`; an older server drops the key
   * and keeps the rest.
   */
  continuationReceipts: Schema.optionalKey(Schema.Record(Schema.String, ContinuationReceipt)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed({})),
  ),
});
export type HandoffDocument = typeof HandoffDocument.Type;

export const EMPTY_HANDOFF_DOCUMENT: HandoffDocument = {
  version: 1,
  config: DEFAULT_HANDOFF_CONFIG,
  projectModes: {},
  threads: {},
  incoming: [],
  incomingDetails: {},
  pausedSince: null,
  machineRun: null,
  autoContinuePeers: {},
  awaySession: null,
  continuationReceipts: {},
};

export function emptyThreadRecord(projectId: ProjectId): HandoffThreadRecord {
  return {
    projectId,
    mode: "inherit",
    checkpoint: null,
    replicas: [],
    lease: null,
    continuedOn: null,
    fencedBranch: null,
    lastError: null,
    fencedBy: null,
    sideEffects: [],
    resumeTurnKey: null,
    runEpochs: {},
    pendingTakeover: null,
    pendingSeed: null,
    autoFence: null,
  };
}

export function applyConfigPatch(config: HandoffConfig, patch: HandoffConfigPatch): HandoffConfig {
  return {
    defaultMode: patch.defaultMode ?? config.defaultMode,
    noteModel: patch.noteModel ?? config.noteModel,
    pushToOrigin: patch.pushToOrigin ?? config.pushToOrigin,
    sleepTarget: patch.sleepTarget === undefined ? config.sleepTarget : patch.sleepTarget,
    autoTakeoverMinutes: patch.autoTakeoverMinutes ?? config.autoTakeoverMinutes,
    ...pick("sleepTrigger", patch.sleepTrigger ?? config.sleepTrigger),
    ...pick("graceMinutes", patch.graceMinutes ?? config.graceMinutes),
    ...pick("bringBack", patch.bringBack ?? config.bringBack),
    ...pick("coordinatorScope", patch.coordinatorScope ?? config.coordinatorScope),
  };
}

/** An optional config key, left out when unset so older files stay as they were. */
const pick = <K extends string, V>(key: K, value: V | undefined) =>
  (value === undefined ? {} : { [key]: value }) as { [P in K]?: V };

/** Thread setting, else the project's, else the global default. */
export function effectiveHandoffMode(
  document: Pick<HandoffDocument, "config" | "projectModes">,
  projectId: ProjectId,
  threadMode: HandoffThreadModeSetting,
): HandoffModeSetting {
  if (threadMode !== "inherit") return threadMode;
  return document.projectModes[projectId] ?? document.config.defaultMode;
}

// Lease

export interface LeaseHolder {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly threadId: ThreadId;
}

/** A new holder always gets a strictly greater epoch than any it replaces. */
export function acquireLease(
  current: HandoffLease | null,
  holder: LeaseHolder,
  now: string,
  minimumEpoch = 0,
): HandoffLease {
  return {
    holderEnvironmentId: holder.environmentId,
    holderLabel: holder.label,
    holderThreadId: holder.threadId,
    epoch: Math.max(current?.epoch ?? 0, minimumEpoch) + 1,
    renewedAt: now,
    state: "active",
  };
}

/** Only the active holder renews; anyone else's renewal is ignored. */
export function renewLease(
  lease: HandoffLease | null,
  environmentId: EnvironmentId,
  now: string,
): HandoffLease | null {
  if (lease === null || lease.state !== "active") return lease;
  if (lease.holderEnvironmentId !== environmentId) return lease;
  return { ...lease, renewedAt: now };
}

export const HANDOFF_RUN_EPOCHS_MAX = 20;

/** Remembers the epoch a run started under; the first observation wins. */
export function noteRunEpoch(
  runEpochs: Readonly<Record<string, number>>,
  runId: string,
  epoch: number,
): Record<string, number> {
  if (runEpochs[runId] !== undefined) return { ...runEpochs };
  const entries = [...Object.entries(runEpochs), [runId, epoch] as const];
  return Object.fromEntries(entries.slice(-HANDOFF_RUN_EPOCHS_MAX));
}

export function isLeaseStale(lease: HandoffLease, now: number): boolean {
  const renewed = Date.parse(lease.renewedAt);
  return !Number.isFinite(renewed) || now - renewed > HANDOFF_LEASE_STALE_MS;
}

export type EpochVerdict =
  | { readonly kind: "ok"; readonly epoch: number }
  | { readonly kind: "unleased" }
  | { readonly kind: "fenced"; readonly message: string }
  | { readonly kind: "stale"; readonly message: string };

/**
 * May this machine act for the thread under `epoch`? A copy that handed off
 * or saw a newer epoch is refused; a thread without a lease is unrestricted
 * (handoff mode was never used on it).
 */
export function checkEpoch(
  record: Pick<HandoffThreadRecord, "lease" | "continuedOn"> | undefined,
  environmentId: EnvironmentId,
  epoch?: number,
): EpochVerdict {
  if (record === undefined) return { kind: "unleased" };
  if (record.continuedOn !== null) {
    return {
      kind: "fenced",
      message: `This thread continues on ${record.continuedOn.machineLabel}; this copy is read-only.`,
    };
  }
  const lease = record.lease;
  if (lease === null) return { kind: "unleased" };
  if (lease.state === "fenced" || lease.holderEnvironmentId !== environmentId) {
    return {
      kind: "fenced",
      message: `Another machine (${lease.holderLabel}) runs this thread now; this copy is read-only.`,
    };
  }
  // Mid-transfer the destination may already act, so the source does nothing outward.
  // The handoff machinery itself never asks this question.
  if (lease.state === "handing-off") {
    return {
      kind: "fenced",
      message:
        "This thread is being handed off; it performs no side effects until the handoff finishes.",
    };
  }
  if (epoch !== undefined && epoch !== lease.epoch) {
    return {
      kind: "stale",
      message: `Stale lease epoch ${epoch}; the thread is at epoch ${lease.epoch}.`,
    };
  }
  return { kind: "ok", epoch: lease.epoch };
}

/** Fences the local copy: it never starts another turn or side effect. */
export function fenceRecord(
  record: HandoffThreadRecord,
  continuation: HandoffContinuation,
  fencedBy: "handoff" | "sleep" | null,
): HandoffThreadRecord {
  return {
    ...record,
    continuedOn: continuation,
    fencedBy: fencedBy ?? record.fencedBy,
    lease: record.lease === null ? null : { ...record.lease, state: "fenced" },
  };
}

// Side-effect journal

export type SideEffectVerdict =
  | { readonly kind: "proceed"; readonly epoch: number; readonly turnKey: string }
  | { readonly kind: "reuse"; readonly effect: ThreadSideEffect }
  | { readonly kind: "refuse"; readonly message: string };

/**
 * Before a turn's external side effect: refuse on a fenced or stale copy,
 * reuse a journaled result for the same turn, kind and target, else proceed.
 * A continuation checks the source's turn key too, so nothing the source
 * already did runs again.
 */
export function guardSideEffect(input: {
  readonly record: HandoffThreadRecord | undefined;
  readonly environmentId: EnvironmentId;
  readonly turnKey: string;
  readonly kind: ThreadSideEffectKind;
  readonly target: string;
  readonly epoch?: number;
}): SideEffectVerdict {
  const verdict = checkEpoch(input.record, input.environmentId, input.epoch);
  if (verdict.kind === "fenced" || verdict.kind === "stale") {
    return { kind: "refuse", message: verdict.message };
  }
  const keys = new Set([input.turnKey]);
  if (input.record?.resumeTurnKey) keys.add(input.record.resumeTurnKey);
  const done = input.record?.sideEffects.find(
    (effect) =>
      keys.has(effect.turnKey) && effect.kind === input.kind && effect.target === input.target,
  );
  if (done !== undefined) return { kind: "reuse", effect: done };
  return {
    kind: "proceed",
    epoch: verdict.kind === "ok" ? verdict.epoch : 0,
    turnKey: input.turnKey,
  };
}

export function recordSideEffect(
  record: HandoffThreadRecord,
  effect: ThreadSideEffect,
): HandoffThreadRecord {
  return { ...record, sideEffects: mergeSideEffects(record.sideEffects, [effect]) };
}

/** Joins journals from the source and destination, keeping one entry per effect. */
export function mergeSideEffects(
  ...journals: ReadonlyArray<ReadonlyArray<ThreadSideEffect>>
): Array<ThreadSideEffect> {
  const byKey = new Map<string, ThreadSideEffect>();
  for (const effect of journals.flat()) {
    const key = `${effect.turnKey}\u0000${effect.kind}\u0000${effect.target}`;
    const seen = byKey.get(key);
    if (seen === undefined || seen.at <= effect.at) {
      byKey.delete(key);
      byKey.set(key, effect);
    }
  }
  return [...byKey.values()].slice(-HANDOFF_SIDE_EFFECT_JOURNAL_MAX);
}

// Badge

/**
 * continued: this copy is fenced. handing-off: a transfer is in flight.
 * paused: woke after a fence and no peer answered. ready: the latest
 * checkpoint reached every replica; no badge while no other machine holds one. behind:
 * a checkpoint exists but has not reached them yet.
 */
export function deriveHandoffBadge(input: {
  readonly record: HandoffThreadRecord | undefined;
  readonly effectiveMode: HandoffModeSetting;
  readonly paused: boolean;
}): HandoffBadge | null {
  const record = input.record;
  if (record?.continuedOn) return "continued";
  if (input.effectiveMode === "off" || record === undefined) return null;
  if (record.lease?.state === "handing-off") return "handing-off";
  if (input.paused) return "paused";
  const checkpoint = record.checkpoint;
  if (checkpoint === null) return null;
  // No other machine holds a copy, so none can continue it; an origin backup does not count.
  if (record.replicas.length === 0) return null;
  const allCurrent = record.replicas.every(
    (replica) =>
      replica.state === "current" &&
      replica.sequence !== null &&
      replica.sequence >= checkpoint.sequence,
  );
  return allCurrent ? "ready" : "behind";
}

// Destination: replicas, takeovers and heartbeats

export const HANDOFF_INCOMING_MAX = 500;

export function incomingKey(environmentId: string, threadId: string): string {
  return `${environmentId}/${threadId}`;
}

export function findIncoming(
  document: HandoffDocument,
  environmentId: string,
  threadId: string,
): HandoffIncomingReplica | undefined {
  return document.incoming.find(
    (replica) =>
      replica.sourceEnvironmentId === environmentId && replica.sourceThreadId === threadId,
  );
}

export interface LinkableProject {
  readonly id: ProjectId;
  readonly title: string;
  readonly deletedAt?: string | null | undefined;
  /** `null` when the project has no folder: it is never matched for a handoff. */
  readonly workspaceRoot: string | null;
  readonly workspaceSettings?:
    | {
        readonly logicalProject?:
          | {
              readonly members: ReadonlyArray<{
                readonly environmentId: string;
                readonly projectId: string;
              }>;
            }
          | null
          | undefined;
      }
    | null
    | undefined;
}

export type LinkedLocalProject<P> =
  | { readonly kind: "linked"; readonly project: P }
  | { readonly kind: "none" }
  | { readonly kind: "ambiguous"; readonly projects: ReadonlyArray<P> };

/**
 * The local project explicitly linked (0948) to the source's project. Two
 * projects that only share a name are never joined. As for a launch's binding,
 * the link must hold both ways: the project lists the source's project and its
 * own place here among the same members. Two that do are refused, never guessed.
 */
export function linkedLocalProject<P extends LinkableProject>(
  projects: ReadonlyArray<P>,
  selfEnvironmentId: string,
  sourceEnvironmentId: string,
  sourceProjectId: string,
): LinkedLocalProject<P> {
  const lists = (project: P, environmentId: string, projectId: string) =>
    (project.workspaceSettings?.logicalProject?.members ?? []).some(
      (member) => member.environmentId === environmentId && member.projectId === projectId,
    );
  const linked = projects.filter(
    (project) =>
      (project.deletedAt ?? null) === null &&
      project.workspaceRoot !== null &&
      lists(project, sourceEnvironmentId, sourceProjectId) &&
      lists(project, selfEnvironmentId, project.id),
  );
  if (linked.length === 0) return { kind: "none" };
  if (linked.length > 1) return { kind: "ambiguous", projects: linked };
  return { kind: "linked", project: linked[0]! };
}

/** The refusal for two projects here that both list the same source project. */
export const ambiguousLinkMessage = (projects: ReadonlyArray<LinkableProject>) =>
  `more than one project here lists this source: ${projects
    .map((project) => `${project.title} (${project.id}, ${project.workspaceRoot})`)
    .join(", ")}. Archive or remove the stale one here, then hand it off again.`;

export type IncomingVerdict =
  | { readonly kind: "stored"; readonly document: HandoffDocument }
  | { readonly kind: "refused"; readonly code: HandoffModeErrorCode; readonly message: string };

/**
 * Stores a replicated checkpoint. A copy this machine already continued is
 * refused (the source must fence itself); an older sequence only refreshes
 * when the source was last seen. Continued entries are evicted last.
 */
export function upsertIncoming(
  document: HandoffDocument,
  input: {
    readonly meta: ReplicateMeta;
    readonly projectId: ProjectId | null;
    readonly machineLabel: string;
    readonly now: string;
  },
): IncomingVerdict {
  const { meta, now } = input;
  const existing = findIncoming(document, meta.sourceEnvironmentId, meta.sourceThreadId);
  if (existing?.continuedThreadId != null) {
    return {
      kind: "refused",
      code: "fenced",
      message: `${input.machineLabel} already continues this thread; this copy is read-only.`,
    };
  }
  const key = incomingKey(meta.sourceEnvironmentId, meta.sourceThreadId);
  const lease: HandoffLease = meta.lease ?? {
    holderEnvironmentId: meta.sourceEnvironmentId,
    holderLabel: meta.sourceLabel,
    holderThreadId: meta.sourceThreadId,
    epoch: meta.checkpoint.epoch,
    renewedAt: now,
    state: "active",
  };
  if (existing !== undefined && existing.checkpoint.sequence > meta.checkpoint.sequence) {
    return {
      kind: "stored",
      document: replaceIncoming(document, {
        ...existing,
        sourceLastSeenAt: now,
        sourceUnreachable: false,
      }),
    };
  }
  const replica: HandoffIncomingReplica = {
    sourceEnvironmentId: meta.sourceEnvironmentId,
    sourceLabel: meta.sourceLabel,
    sourceThreadId: meta.sourceThreadId,
    projectId: input.projectId,
    title: meta.title,
    checkpoint: meta.checkpoint,
    lease,
    sourceLastSeenAt: now,
    sourceUnreachable: false,
    receivedAt: now,
    continuedThreadId: null,
  };
  const detail: HandoffIncomingDetail = {
    sourceProjectId: meta.sourceProjectId,
    repositoryPath: meta.repositoryPath,
    modelSelection: meta.modelSelection,
    runtimeMode: meta.runtimeMode,
    interactionMode: meta.interactionMode,
    transcript: meta.transcript,
    execution: meta.execution,
    ...(meta.carried === undefined ? {} : { carried: meta.carried }),
    ...(meta.reviewLock === undefined ? {} : { reviewLock: meta.reviewLock }),
    ...(meta.set === undefined ? {} : { set: meta.set }),
    takeoverEpoch: null,
    takeover: null,
    // A newer checkpoint keeps the designation the latest heartbeat gave.
    autoContinueMinutes: (document.incomingDetails ?? {})[key]?.autoContinueMinutes ?? null,
    ...(meta.protocolVersion === undefined ? {} : { sourceProtocolVersion: meta.protocolVersion }),
    ...(meta.appVersion === undefined ? {} : { sourceAppVersion: meta.appVersion }),
    ...(meta.launcher === undefined ? {} : { launcher: meta.launcher }),
  };
  const next = replaceIncoming(document, replica);
  return {
    kind: "stored",
    document: capIncoming({
      ...next,
      incomingDetails: { ...next.incomingDetails, [key]: detail },
    }),
  };
}

function replaceIncoming(
  document: HandoffDocument,
  replica: HandoffIncomingReplica,
): HandoffDocument {
  const others = document.incoming.filter(
    (entry) =>
      entry.sourceEnvironmentId !== replica.sourceEnvironmentId ||
      entry.sourceThreadId !== replica.sourceThreadId,
  );
  return { ...document, incoming: [...others, replica] };
}

function capIncoming(document: HandoffDocument): HandoffDocument {
  const excess = document.incoming.length - HANDOFF_INCOMING_MAX;
  if (excess <= 0) return document;
  const order = [
    ...document.incoming.filter((entry) => entry.continuedThreadId === null),
    ...document.incoming.filter((entry) => entry.continuedThreadId !== null),
  ];
  const drop = new Set(
    order
      .slice(0, excess)
      .map((entry) => incomingKey(entry.sourceEnvironmentId, entry.sourceThreadId)),
  );
  const details = Object.fromEntries(
    Object.entries(document.incomingDetails ?? {}).filter(([key]) => !drop.has(key)),
  );
  return {
    ...document,
    incoming: document.incoming.filter(
      (entry) => !drop.has(incomingKey(entry.sourceEnvironmentId, entry.sourceThreadId)),
    ),
    incomingDetails: details,
  };
}

/** Reasons that start nothing any more (1390 AC-36); an earlier release may still send them. */
export const isRetiredReason = (reason: TakeoverRequest["reason"]) =>
  reason === "sleep" || reason === "auto-takeover";

export const RETIRED_START_REFUSAL =
  "a thread moves only when someone hands it off; sleep and silence start nothing";

/**
 * What this machine knows about continuing one source thread: a thread here
 * continues it (recorded, or launched and proven by the thread itself), nothing
 * began here for it, or a start whose outcome it cannot read.
 */
export type ContinuationEvidence =
  | { readonly kind: "continued"; readonly threadId: string }
  | { readonly kind: "none" }
  | { readonly kind: "unresolved" };

/** The prefix every continuation thread id carries (`continuationThreadId`). */
export const CONTINUATION_ID_PREFIX = "handoff:";

/** The most epochs a lookup of a source thread's continuations derives an id for. */
const CONTINUATION_EPOCH_SCAN_MAX = 10_000;

/**
 * The continuation leases a takeover of this source thread saved here, at any
 * epoch. A takeover saves its lease under the continuation's id before it
 * launches, and that id is derived from the source and the epoch it took. The
 * continuation's own lease only rises after that (a later move of it), and no
 * thread record is ever removed from the document, so the id of every epoch up
 * to the highest continuation lease here is looked up, and the epochs a caller
 * names (`epochs`) as well. `complete` is false when the highest lease is past
 * the scan limit: some epoch was not looked up, so absence is not shown.
 */
export function preparedContinuations(
  document: Pick<HandoffDocument, "threads">,
  idFor: (epoch: number) => string,
  epochs: ReadonlyArray<number> = [],
): {
  readonly found: ReadonlyArray<{ readonly threadId: string; readonly epoch: number }>;
  readonly complete: boolean;
} {
  let highest = 0;
  for (const [threadId, record] of Object.entries(document.threads)) {
    if (!threadId.startsWith(CONTINUATION_ID_PREFIX) || record.lease === null) continue;
    highest = Math.max(highest, record.lease.epoch);
  }
  const probed = new Set<number>(epochs);
  for (let epoch = 0; epoch <= Math.min(highest, CONTINUATION_EPOCH_SCAN_MAX); epoch += 1) {
    probed.add(epoch);
  }
  const found: Array<{ threadId: string; epoch: number }> = [];
  for (const epoch of [...probed].toSorted((a, b) => a - b)) {
    const threadId = idFor(epoch);
    if (document.threads[threadId] !== undefined) found.push({ threadId, epoch });
  }
  return { found, complete: highest <= CONTINUATION_EPOCH_SCAN_MAX };
}

export const HANDOFF_CONTINUATION_RECEIPTS_MAX = 2_000;

/**
 * Keeps the newest receipts: unlaunched ones go first, then the oldest launched.
 * A dropped receipt never makes a continuation read as absent: its lease record
 * stays, and a source thread with neither receipt nor replica reads unresolved.
 */
function capReceipts(document: HandoffDocument): HandoffDocument {
  const entries = Object.entries(document.continuationReceipts ?? {});
  const excess = entries.length - HANDOFF_CONTINUATION_RECEIPTS_MAX;
  if (excess <= 0) return document;
  const drop = new Set(
    entries
      .toSorted(
        ([, a], [, b]) =>
          Number(a.launched) - Number(b.launched) || (a.at < b.at ? -1 : a.at > b.at ? 1 : 0),
      )
      .slice(0, excess)
      .map(([key]) => key),
  );
  return {
    ...document,
    continuationReceipts: Object.fromEntries(entries.filter(([key]) => !drop.has(key))),
  };
}

/**
 * Notes a takeover of the source thread (`key`, its `incomingKey`) starting a
 * continuation, or that it launched. One that launched is never replaced: it
 * names the source thread's continuation for good.
 */
export function noteContinuation(
  document: HandoffDocument,
  key: string,
  receipt: ContinuationReceipt,
): HandoffDocument {
  const receipts = document.continuationReceipts ?? {};
  if (receipts[key]?.launched === true) return document;
  return capReceipts({ ...document, continuationReceipts: { ...receipts, [key]: receipt } });
}

export type TakeoverVerdict =
  | {
      readonly kind: "proceed";
      readonly replica: HandoffIncomingReplica;
      readonly detail: HandoffIncomingDetail;
    }
  | { readonly kind: "repeat"; readonly response: TakeoverResponse }
  | {
      readonly kind: "refuse";
      readonly code: HandoffModeErrorCode;
      readonly message: string;
      readonly check?: HandoffPreflightCheck;
    };

/**
 * May this machine continue the thread at `request.epoch`? A repeat of the
 * takeover it already did answers the same thread (idempotent); a lower or
 * equal epoch than the newest it saw is stale and refused.
 */
export function takeoverVerdict(
  document: HandoffDocument,
  request: TakeoverRequest,
  machineLabel: string,
): TakeoverVerdict {
  const at = (message: string) => `${machineLabel}: ${message}`;
  const replica = findIncoming(document, request.sourceEnvironmentId, request.sourceThreadId);
  const detail = (document.incomingDetails ?? {})[
    incomingKey(request.sourceEnvironmentId, request.sourceThreadId)
  ];
  if (replica === undefined || detail === undefined) {
    return {
      kind: "refuse",
      code: "not_found",
      message: at("no checkpoint for this thread"),
      check: "checkpoint",
    };
  }
  if (replica.continuedThreadId !== null) {
    if (detail.takeoverEpoch === request.epoch && detail.takeover !== null) {
      return { kind: "repeat", response: detail.takeover };
    }
    return {
      kind: "refuse",
      code: "fenced",
      message: at(`already continued this thread at epoch ${detail.takeoverEpoch ?? 0}`),
      check: "lease",
    };
  }
  // Sleep and silence start nothing (1390 AC-36): never a launch. The receiver answers
  // a start an earlier release began here from its durable evidence before this check.
  if (isRetiredReason(request.reason)) {
    return {
      kind: "refuse",
      code: "invalid",
      message: at(RETIRED_START_REFUSAL),
      check: "lease",
    };
  }
  if (replica.checkpoint.sequence < request.sequence) {
    return {
      kind: "refuse",
      code: "invalid",
      message: at(
        `checkpoint ${request.sequence} not received yet (has ${replica.checkpoint.sequence})`,
      ),
      check: "checkpoint",
    };
  }
  if (request.epoch <= replica.lease.epoch) {
    return {
      kind: "refuse",
      code: "fenced",
      message: at(
        `stale lease epoch ${request.epoch}; this machine saw epoch ${replica.lease.epoch}`,
      ),
      check: "lease",
    };
  }
  return { kind: "proceed", replica, detail };
}

/**
 * Marks the replica continued here and keeps a receipt of the launch, which stays
 * when the replica is gone; a heartbeat from the source then fences it.
 */
export function markContinued(
  document: HandoffDocument,
  request: TakeoverRequest,
  response: TakeoverResponse,
  now: string,
): HandoffDocument {
  const key = incomingKey(request.sourceEnvironmentId, request.sourceThreadId);
  const received = noteContinuation(document, key, {
    threadId: response.threadId,
    epoch: request.epoch,
    launched: true,
    at: now,
  });
  const replica = findIncoming(received, request.sourceEnvironmentId, request.sourceThreadId);
  const detail = (received.incomingDetails ?? {})[key];
  if (replica === undefined || detail === undefined) return received;
  const next = replaceIncoming(received, {
    ...replica,
    continuedThreadId: response.threadId,
    lease: {
      ...replica.lease,
      epoch: request.epoch,
      renewedAt: now,
      state: "fenced",
    },
  });
  return {
    ...next,
    incomingDetails: {
      ...next.incomingDetails,
      [key]: { ...detail, takeoverEpoch: request.epoch, takeover: response },
    },
  };
}

/**
 * A heartbeat from a source: every thread it still holds that this machine
 * continued comes back, whatever epoch the source names, so the source fences
 * that copy (a continued source thread never runs again; a handback is a new
 * thread). A launch receipt names it after its replica was evicted, or before
 * the replica was marked. For a replica not continued, the epoch the source
 * holds raises the replica's lease, so a delayed takeover at a lower epoch is
 * refused. Also records that the source answered.
 */
export function heartbeatContinued(
  document: HandoffDocument,
  request: {
    readonly sourceEnvironmentId: string;
    readonly leases: ReadonlyArray<{
      readonly sourceThreadId: ThreadId;
      readonly epoch: number;
      readonly autoContinueMinutes?: number | undefined;
    }>;
  },
  now: string,
): readonly [
  Array<{ readonly sourceThreadId: ThreadId; readonly epoch: number; readonly threadId: ThreadId }>,
  HandoffDocument,
] {
  const continued: Array<{ sourceThreadId: ThreadId; epoch: number; threadId: ThreadId }> = [];
  const held = new Map(request.leases.map((lease) => [lease.sourceThreadId, lease.epoch]));
  for (const sourceThreadId of held.keys()) {
    const key = incomingKey(request.sourceEnvironmentId, sourceThreadId);
    const replica = findIncoming(document, request.sourceEnvironmentId, sourceThreadId);
    const detail = (document.incomingDetails ?? {})[key];
    if (replica?.continuedThreadId != null) {
      continued.push({
        sourceThreadId,
        epoch: detail?.takeoverEpoch ?? replica.lease.epoch,
        threadId: replica.continuedThreadId,
      });
      continue;
    }
    const receipt = (document.continuationReceipts ?? {})[key];
    if (receipt?.launched !== true) continue;
    continued.push({
      sourceThreadId,
      epoch: receipt.epoch,
      threadId: receipt.threadId as ThreadId,
    });
  }
  const incoming = document.incoming.map((replica) => {
    if (replica.sourceEnvironmentId !== request.sourceEnvironmentId) return replica;
    const epoch = held.get(replica.sourceThreadId);
    const lease =
      replica.continuedThreadId === null && epoch !== undefined && epoch >= replica.lease.epoch
        ? { ...replica.lease, epoch, renewedAt: now, state: "active" as const }
        : replica.lease;
    return { ...replica, lease, sourceLastSeenAt: now, sourceUnreachable: false };
  });
  // No copy is continued here on silence (1390 AC-36). A delay a source on an earlier
  // release names is not kept, and one saved here by an earlier release is dropped.
  let incomingDetails = document.incomingDetails ?? {};
  for (const replica of incoming) {
    if (replica.sourceEnvironmentId !== request.sourceEnvironmentId) continue;
    const key = incomingKey(replica.sourceEnvironmentId, replica.sourceThreadId);
    const detail = incomingDetails[key];
    if (detail === undefined || (detail.autoContinueMinutes ?? null) === null) continue;
    incomingDetails = { ...incomingDetails, [key]: { ...detail, autoContinueMinutes: null } };
  }
  return [continued, { ...document, incoming, incomingDetails }];
}

/**
 * Every machine this one still keeps a protective hold for, from the sleep and silence
 * starts an earlier release made: one it armed that has not confirmed it is disarmed,
 * one a thread here is fenced for (it may have continued it), the destination of a
 * takeover sleep started that has no answer yet, and the target of a lid-close Away
 * intent the wake check has not settled. Empty means confirmed: nothing from sleep or
 * silence can still move a thread.
 */
export function pendingDisarm(
  document: Pick<HandoffDocument, "threads" | "autoContinuePeers"> & {
    readonly awaySession?: unknown;
  },
): Array<{ environmentId: EnvironmentId; machineLabel: string; since: string }> {
  const pending = new Map<string, { machineLabel: string | null; since: string }>();
  const note = (peer: string, machineLabel: string | null, since: string) => {
    const seen = pending.get(peer);
    if (seen === undefined || since < seen.since) {
      pending.set(peer, { machineLabel: machineLabel ?? seen?.machineLabel ?? null, since });
    }
  };
  for (const [peer, state] of Object.entries(document.autoContinuePeers ?? {})) {
    note(peer, null, state.baselineAt);
  }
  for (const record of Object.values(document.threads)) {
    const fence = record.autoFence ?? null;
    if (fence !== null) note(fence.environmentId, fence.machineLabel, fence.at);
    const pendingTakeover = record.pendingTakeover ?? null;
    if (
      pendingTakeover !== null &&
      pendingTakeover.request.reason === "sleep" &&
      record.lease?.state === "handing-off"
    ) {
      note(pendingTakeover.destinationEnvironmentId, null, record.lease.renewedAt);
    }
  }
  // A lid-close intent (the saved Away session's `sleep`) may still be acted on, or its
  // outcome is not settled, until the wake check settles it: the record dropped (nothing
  // moved, or the card cleared), the wake prompt (what moved is known), or Bring back.
  // Read as raw JSON, so a session this version cannot decode still names its target.
  const away = document.awaySession;
  if (typeof away === "object" && away !== null) {
    const session = away as Record<string, unknown>;
    const intent = session.sleep;
    if (
      session.trigger === "sleep" &&
      typeof intent === "object" &&
      intent !== null &&
      typeof session.broughtBackAt !== "string"
    ) {
      const sleep = intent as Record<string, unknown>;
      const target =
        typeof sleep.targetEnvironmentId === "string"
          ? sleep.targetEnvironmentId
          : session.targetEnvironmentId;
      if (sleep.state !== "wake-prompt" && typeof target === "string" && target.trim() !== "") {
        const label = typeof session.targetLabel === "string" ? session.targetLabel.trim() : "";
        note(
          target.trim(),
          label === "" ? null : label,
          typeof sleep.sentAt === "string" ? sleep.sentAt : "",
        );
      }
    }
  }
  return [...pending].map(([peer, entry]) => {
    let machineLabel = entry.machineLabel ?? peer;
    if (entry.machineLabel === null) {
      for (const record of Object.values(document.threads)) {
        const named = record.replicas.find((replica) => replica.environmentId === peer);
        if (named === undefined) continue;
        machineLabel = named.machineLabel;
        break;
      }
    }
    return { environmentId: peer as EnvironmentId, machineLabel, since: entry.since };
  });
}

/** Replicas whose source has not answered for longer than a stale lease read "unknown". */
export function markUnreachable(document: HandoffDocument, now: number): HandoffDocument {
  let changed = false;
  const incoming = document.incoming.map((replica) => {
    if (replica.continuedThreadId !== null || replica.sourceUnreachable) return replica;
    const seen = Date.parse(replica.sourceLastSeenAt ?? replica.receivedAt);
    if (Number.isFinite(seen) && now - seen <= HANDOFF_LEASE_STALE_MS) return replica;
    changed = true;
    return { ...replica, sourceUnreachable: true };
  });
  return changed ? { ...document, incoming } : document;
}
