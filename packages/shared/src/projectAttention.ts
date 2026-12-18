/** User action is independent of activity, failures, unread history and availability. */
/**
 * "message" is a decision asked only in a thread's last message: there is no
 * request to respond to, and replying to the thread clears it. "limit" is a
 * turn a usage limit stopped that nothing has continued yet: the person picks
 * another model, waits for the reset or resolves it.
 */
export type AttentionReason =
  | "approval"
  | "input"
  | "message"
  | "signin"
  | "plan"
  | "held"
  | "limit";
export type AttentionFreshness =
  | "empty"
  | "cached"
  | "synchronizing"
  | "live"
  | "offline"
  | "unauthorized";
export interface AttentionIdentity {
  readonly environmentId: string;
  readonly projectId: string;
  readonly threadId: string;
}
export const attentionIdentity = (identity: AttentionIdentity): string =>
  JSON.stringify([identity.environmentId, identity.projectId, identity.threadId]);
export interface AttentionObservation extends AttentionIdentity {
  readonly generation: string;
  readonly revision: string;
  readonly title?: string | undefined;
  readonly freshness: AttentionFreshness;
  readonly excluded: boolean;
  readonly settledAt: number | null;
  readonly settled: boolean;
  readonly active: boolean;
  readonly requests: readonly { reason: AttentionReason; id: string; createdAt: number | null }[];
}
export interface ProjectAction extends AttentionIdentity {
  readonly key: string;
  readonly reason: AttentionReason;
  readonly requestId?: string;
  readonly generation: string;
  readonly revision: string;
  readonly title?: string | undefined;
  readonly freshness: AttentionFreshness;
}
export function classifyProjectActions(observation: AttentionObservation): ProjectAction[] {
  if (observation.excluded) return [];
  return observation.requests
    .filter((request) => {
      if (request.reason === "held") return !observation.active;
      // A fresh request can reopen a resolved conversation. Legacy flags cannot.
      return (
        !observation.settled ||
        (observation.settledAt !== null &&
          request.createdAt !== null &&
          request.createdAt > observation.settledAt)
      );
    })
    .map((request) => ({
      environmentId: observation.environmentId,
      projectId: observation.projectId,
      threadId: observation.threadId,
      key: JSON.stringify([attentionIdentity(observation), observation.generation, request.id]),
      reason: request.reason,
      requestId: request.id,
      generation: observation.generation,
      revision: observation.revision,
      title: observation.title,
      freshness: observation.freshness,
    }));
}
/** Re-read immediately before delivery; an old notification is never action evidence. */
export function projectActionIsCurrent(
  action: ProjectAction,
  observation: AttentionObservation,
): boolean {
  return (
    observation.freshness === "live" &&
    classifyProjectActions(observation).some((current) => current.key === action.key)
  );
}

/** Forced updates may restore a card repeatedly; all copies keep one identity. */
export const runtimeRequestFamilyId = (id: string): string =>
  id.replace(/^(?:update-reopen(?:-approval)?:)+/, "");

export function runtimeRequestWasAnswered(request: {
  readonly status: string;
  readonly decision?: string | undefined;
  readonly answers?: Readonly<Record<string, unknown>> | undefined;
}): boolean {
  return (
    request.status === "resolved" &&
    ((request.decision !== undefined && request.decision !== "cancel") ||
      (request.answers !== undefined && Object.keys(request.answers).length > 0))
  );
}

export function answeredRuntimeRequestCopy(
  request: { readonly id: string },
  requests: readonly ({ readonly id: string } & Parameters<typeof runtimeRequestWasAnswered>[0])[],
): boolean {
  const family = runtimeRequestFamilyId(request.id);
  return requests.some(
    (candidate) =>
      runtimeRequestFamilyId(candidate.id) === family && runtimeRequestWasAnswered(candidate),
  );
}

const ENDED_RUN_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
  "rolled_back",
]);

export const USAGE_LIMIT_CONTINUATION_MESSAGE_PREFIXES = [
  "limit-resume:",
  "limit-fallback:",
  "limit-reset:",
  "limit-credits:",
  "limit-billing:",
  "limit-api:",
  "limit-return:",
] as const;

export interface SupersedeRunSlice {
  readonly id: string;
  readonly status: string;
  readonly ordinal: number;
  readonly rootNodeId?: string | null | undefined;
  readonly userMessageId?: string | null | undefined;
  readonly startMessageId?: string | null | undefined;
  readonly startedAt?: unknown;
  readonly completedAt?: unknown;
  readonly restartContinuationOfRunId?: string | null | undefined;
  readonly usageLimitContinuationOfRunId?: string | null | undefined;
  readonly delegatedCompletion?: unknown;
}

const isUsageLimitContinuationMessageId = (messageId: string | null | undefined): boolean =>
  typeof messageId === "string" &&
  USAGE_LIMIT_CONTINUATION_MESSAGE_PREFIXES.some((prefix) => messageId.startsWith(prefix));

export interface SupersedeNodeSlice {
  readonly id: string;
  readonly runId?: string | null | undefined;
}

export interface SupersedeRequestSlice {
  readonly id: string;
  readonly kind: string;
  readonly nodeId?: string | null | undefined;
  readonly createdAt?: unknown;
  readonly responseCapability?: { readonly type?: string | undefined } | null | undefined;
}

const toEpochMs = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (
    value !== null &&
    typeof value === "object" &&
    "epochMillis" in value &&
    typeof (value as { readonly epochMillis: unknown }).epochMillis === "number" &&
    Number.isFinite((value as { readonly epochMillis: number }).epochMillis)
  ) {
    return (value as { readonly epochMillis: number }).epochMillis;
  }
  return null;
};

/**
 * Whether a pending `message`-capable `user_input` request has been superseded by
 * later completed work on the same thread (increment 1921).
 *
 * Applies strictly to `kind === "user_input"` with `responseCapability.type === "message"`.
 * Live blocking approvals (`command`, `file-read`, `file-change`, `permission`,
 * `mcp-elicitation`, `auth_refresh`, `secret_request`, `access_request`) and
 * live-answered questions are never superseded by this rule.
 *
 * A card is superseded only once its asking run has ended AND a later normal
 * completed run (not a restart continuation, usage-limit continuation, or
 * automatic delegated-completion wake) finished without re-asking the same
 * request family. For an `update-reopen*` copy, if the original request was
 * already superseded by a later normal completed run, the copy is superseded too.
 */
export function supersededMessageUserInputRequest(
  request: SupersedeRequestSlice,
  context: {
    readonly runs?: readonly SupersedeRunSlice[] | undefined;
    readonly nodes?: readonly SupersedeNodeSlice[] | undefined;
    readonly runtimeRequests?: readonly SupersedeRequestSlice[] | undefined;
  },
): boolean {
  if (request.kind !== "user_input" || request.responseCapability?.type !== "message") {
    return false;
  }
  const runs = context.runs ?? [];
  const nodes = context.nodes ?? [];
  const runtimeRequests = context.runtimeRequests ?? [];
  const runById = new Map<string, SupersedeRunSlice>();
  const runByRootNodeId = new Map<string, SupersedeRunSlice>();
  for (const run of runs) {
    runById.set(run.id, run);
    if (typeof run.rootNodeId === "string" && run.rootNodeId.length > 0) {
      runByRootNodeId.set(run.rootNodeId, run);
    }
  }
  const nodeRunIdByNodeId = new Map<string, string>();
  for (const node of nodes) {
    if (typeof node.runId === "string" && node.runId.length > 0) {
      nodeRunIdByNodeId.set(node.id, node.runId);
    }
  }
  const runIdForRequest = (candidate: SupersedeRequestSlice): string | null => {
    const nodeId = candidate.nodeId;
    if (typeof nodeId !== "string" || nodeId.length === 0) return null;
    return nodeRunIdByNodeId.get(nodeId) ?? runByRootNodeId.get(nodeId)?.id ?? null;
  };
  const isNormalCompletedRun = (run: SupersedeRunSlice): boolean =>
    run.status === "completed" &&
    (run.restartContinuationOfRunId ?? null) === null &&
    (run.usageLimitContinuationOfRunId ?? null) === null &&
    !isUsageLimitContinuationMessageId(run.startMessageId) &&
    !isUsageLimitContinuationMessageId(run.userMessageId) &&
    (run.delegatedCompletion ?? null) === null;

  const family = runtimeRequestFamilyId(request.id);
  const runReaskedFamily = (runId: string): boolean =>
    runtimeRequests.some(
      (other) =>
        other.id !== request.id &&
        !other.id.startsWith("update-reopen") &&
        runtimeRequestFamilyId(other.id) === family &&
        runIdForRequest(other) === runId,
    );

  const origins: SupersedeRequestSlice[] = [request];
  if (request.id.startsWith("update-reopen")) {
    const original = runtimeRequests.find((candidate) => candidate.id === family);
    if (original !== undefined && original.id !== request.id) {
      origins.push(original);
    }
  }

  for (const origin of origins) {
    const askingRunId = runIdForRequest(origin);
    const askingRun = askingRunId === null ? undefined : runById.get(askingRunId);
    if (askingRun !== undefined) {
      if (!ENDED_RUN_STATUSES.has(askingRun.status)) continue;
      const superseded = runs.some(
        (later) =>
          isNormalCompletedRun(later) &&
          later.ordinal > askingRun.ordinal &&
          !runReaskedFamily(later.id),
      );
      if (superseded) return true;
      continue;
    }
    const askedMs = toEpochMs(origin.createdAt);
    if (askedMs === null) continue;
    const superseded = runs.some((later) => {
      if (!isNormalCompletedRun(later)) return false;
      const laterAt = toEpochMs(later.startedAt) ?? toEpochMs(later.completedAt);
      return laterAt !== null && laterAt > askedMs && !runReaskedFamily(later.id);
    });
    if (superseded) return true;
  }

  return false;
}
