/**
 * The Mac voice bridge's conversation logic (1690 AC-03), with no I/O: each
 * sideband event, timer or Persi result goes in with the time it happened, and
 * the commands to carry out come back. `VoiceBridge.ts` runs it.
 *
 * What the December 6, 2026 test taught:
 * - `session.delegation.created` carries no task text, so the request is
 *   rebuilt from the driver's transcript, waiting until no new words arrive for
 *   500 ms (never more than 4 s after the delegation).
 * - Attaching again replays the last ~3 s, delegations included, so events and
 *   delegations already seen are ignored and a replay never asks Persi twice.
 * - Both engines spoke a stale result after a correction. Here a new
 *   delegation supersedes every older one the moment it is created, and a
 *   result for a superseded request is dropped, never spoken. A genuinely
 *   parallel second question also supersedes the first; that is the accepted
 *   price.
 * - At a time or spend limit the machine drops the WebSocket at once and the
 *   phone says the notice with its built-in voice (`liveSession.ts`), so no
 *   notice is ever billed as GPT-Live time.
 */
import type { GptLiveClientEvent, GptLiveServerEvent, GptLiveUsage } from "./gptLivePort.ts";

/** No new words for this long: the driver finished the request. */
const SETTLE_QUIET_MS = 500;
/** A request is sent at most this long after its delegation, words or not. */
export const SETTLE_CAP_MS = 4_000;
const SEEN_LIMIT = 512;
const DELEGATION_LIMIT = 32;

export const NEEDS_YOU_LINE = "Persi needs your OK. Open Persi on your phone.";
/** Said once when Persi is in the middle of other work and the request waits its turn (1886 AC-08). */
export const QUEUED_LINE =
  "Persi is busy with other work. Your request is queued and the answer will follow.";
export const NOT_HEARD_LINE = "Sorry, I did not catch that. Please say it again.";

type DelegationStatus = "settling" | "asked" | "answered" | "superseded";

interface Delegation {
  readonly id: string;
  readonly createdAt: number;
  readonly status: DelegationStatus;
  /** What was sent to Persi. */
  readonly request: string | null;
  /** The request this one replaced, while that one had not been answered. */
  readonly corrects: string | null;
  readonly needsYouSaid: boolean;
  readonly queuedSaid: boolean;
}

export interface LiveConversationState {
  readonly open: boolean;
  /** Set once the session is being ended; nothing more is said after it. */
  readonly closing: { readonly closeSent: boolean } | null;
  readonly seen: ReadonlySet<string>;
  /** The driver's words since the last request or model reply. */
  readonly heard: string;
  readonly lastHeardAt: number | null;
  readonly previousHeard: string;
  readonly modelSpokeSinceHeard: boolean;
  readonly delegations: ReadonlyArray<Delegation>;
  readonly current: string | null;
  readonly sequence: number;
}

export const initialLiveConversation: LiveConversationState = {
  open: true,
  closing: null,
  seen: new Set(),
  heard: "",
  lastHeardAt: null,
  previousHeard: "",
  modelSpokeSinceHeard: false,
  delegations: [],
  current: null,
  sequence: 0,
};

export type PercyOutcome =
  | { readonly kind: "answer"; readonly spoken: string }
  | { readonly kind: "needs-you" }
  | { readonly kind: "failed"; readonly spoken: string };

export type LiveConversationInput =
  | { readonly type: "event"; readonly event: GptLiveServerEvent; readonly at: number }
  | { readonly type: "settle"; readonly delegationId: string; readonly at: number }
  | {
      readonly type: "percy";
      readonly delegationId: string;
      readonly outcome: PercyOutcome;
      readonly at: number;
    }
  /** Persi took the request but is busy: it waits behind other work. */
  | { readonly type: "queued"; readonly delegationId: string; readonly at: number }
  /** The phone hung up or went idle: close now. */
  | { readonly type: "close"; readonly at: number };

export type LiveConversationCommand =
  | { readonly type: "settle-later"; readonly delegationId: string; readonly afterMs: number }
  | { readonly type: "ask-percy"; readonly delegationId: string; readonly text: string }
  /** Stop waiting for Persi on this request; Persi's own turn is never interrupted. */
  | { readonly type: "stop-waiting"; readonly delegationId: string }
  | { readonly type: "send"; readonly event: GptLiveClientEvent }
  | {
      readonly type: "dropped";
      readonly delegationId: string;
      readonly why: "superseded" | "closed" | "unknown";
    }
  | { readonly type: "usage"; readonly usage: GptLiveUsage }
  | {
      readonly type: "closed";
      readonly reason: string | null;
      readonly usage: GptLiveUsage | null;
    }
  | { readonly type: "history"; readonly role: "user" | "assistant"; readonly text: string };

export interface LiveConversationStep {
  readonly state: LiveConversationState;
  readonly commands: ReadonlyArray<LiveConversationCommand>;
}

const join = (a: string, b: string) => (a === "" ? b : `${a}${b}`).replace(/\s+/g, " ");

const remember = (seen: ReadonlySet<string>, id: string): ReadonlySet<string> => {
  const next = new Set(seen);
  next.add(id);
  if (next.size > SEEN_LIMIT) {
    const oldest = next.values().next();
    if (oldest.done !== true) next.delete(oldest.value);
  }
  return next;
};

const say = (
  state: LiveConversationState,
  delegationId: string | null,
  content: string,
): { readonly state: LiveConversationState; readonly command: LiveConversationCommand } => {
  const sequence = state.sequence + 1;
  return {
    state: { ...state, sequence },
    command: {
      type: "send",
      event: {
        type: "session.commentary.append",
        event_id: `say_${sequence}`,
        delegation_id: delegationId,
        content,
      },
    },
  };
};

const closeNow = (state: LiveConversationState): LiveConversationStep => {
  if (!state.open || state.closing?.closeSent === true) return { state, commands: [] };
  const sequence = state.sequence + 1;
  return {
    state: { ...state, sequence, closing: { closeSent: true } },
    commands: [{ type: "send", event: { type: "session.close", event_id: `close_${sequence}` } }],
  };
};

const withDelegation = (
  state: LiveConversationState,
  id: string,
  change: (delegation: Delegation) => Delegation,
): LiveConversationState => ({
  ...state,
  delegations: state.delegations.map((delegation) =>
    delegation.id === id ? change(delegation) : delegation,
  ),
});

const onEvent = (
  state: LiveConversationState,
  event: GptLiveServerEvent,
  at: number,
): LiveConversationStep => {
  if (event.event_id !== undefined) {
    if (state.seen.has(event.event_id)) return { state, commands: [] };
    state = { ...state, seen: remember(state.seen, event.event_id) };
  }
  switch (event.type) {
    case "session.input_transcript.delta": {
      const delta = event.delta ?? "";
      if (delta === "") return { state, commands: [] };
      const settling = state.delegations.some(
        (delegation) => delegation.id === state.current && delegation.status === "settling",
      );
      // After the model spoke, new words start a new turn, unless a request
      // is still gathering its words ("let me check" can come before the end).
      if (state.modelSpokeSinceHeard && !settling) {
        return {
          state: {
            ...state,
            previousHeard: state.heard.trim() === "" ? state.previousHeard : state.heard.trim(),
            heard: delta,
            lastHeardAt: at,
            modelSpokeSinceHeard: false,
          },
          commands: [],
        };
      }
      return {
        state: { ...state, heard: join(state.heard, delta), lastHeardAt: at },
        commands: [],
      };
    }
    case "session.output_transcript.delta": {
      return state.heard.trim() === ""
        ? { state, commands: [] }
        : { state: { ...state, modelSpokeSinceHeard: true }, commands: [] };
    }
    case "session.delegation.created": {
      const id = event.delegation?.id;
      if (id === undefined || id === "" || state.delegations.some((d) => d.id === id)) {
        return { state, commands: [] };
      }
      if (!state.open || state.closing !== null) return { state, commands: [] };
      const commands: LiveConversationCommand[] = [];
      let corrects: string | null = null;
      const delegations = state.delegations.map((delegation) => {
        if (delegation.status !== "settling" && delegation.status !== "asked") return delegation;
        if (delegation.status === "asked") {
          corrects = delegation.request;
          commands.push({ type: "stop-waiting", delegationId: delegation.id });
        }
        return { ...delegation, status: "superseded" as const };
      });
      delegations.push({
        id,
        createdAt: at,
        status: "settling",
        request: null,
        corrects,
        needsYouSaid: false,
        queuedSaid: false,
      });
      commands.push({ type: "settle-later", delegationId: id, afterMs: SETTLE_QUIET_MS });
      return {
        state: { ...state, delegations: delegations.slice(-DELEGATION_LIMIT), current: id },
        commands,
      };
    }
    case "session.usage.updated":
      return event.usage === undefined
        ? { state, commands: [] }
        : { state, commands: [{ type: "usage", usage: event.usage }] };
    case "session.closed": {
      if (!state.open) return { state, commands: [] };
      const waiting = state.delegations.filter((delegation) => delegation.status === "asked");
      return {
        state: { ...state, open: false },
        commands: [
          ...waiting.map((delegation): LiveConversationCommand => ({
            type: "stop-waiting",
            delegationId: delegation.id,
          })),
          { type: "closed", reason: event.reason ?? null, usage: event.usage ?? null },
        ],
      };
    }
    default:
      return { state, commands: [] };
  }
};

const onSettle = (
  correct: ((text: string) => string) | undefined,
  state: LiveConversationState,
  delegationId: string,
  at: number,
): LiveConversationStep => {
  const delegation = state.delegations.find((candidate) => candidate.id === delegationId);
  if (
    delegation === undefined ||
    delegation.status !== "settling" ||
    state.current !== delegationId ||
    !state.open ||
    state.closing !== null
  ) {
    return { state, commands: [] };
  }
  const waited = at - delegation.createdAt;
  const quiet = at - Math.max(state.lastHeardAt ?? delegation.createdAt, delegation.createdAt);
  if (quiet < SETTLE_QUIET_MS && waited < SETTLE_CAP_MS) {
    return {
      state,
      commands: [
        {
          type: "settle-later",
          delegationId,
          afterMs: Math.min(SETTLE_QUIET_MS - quiet, SETTLE_CAP_MS - waited),
        },
      ],
    };
  }
  const heard = state.heard.trim() === "" ? state.previousHeard : state.heard.trim();
  if (heard === "") {
    const said = say(state, delegationId, NOT_HEARD_LINE);
    return {
      state: withDelegation(said.state, delegationId, (d) => ({ ...d, status: "answered" })),
      commands: [said.command],
    };
  }
  // Keep raw history for reconnects. Only the request sent to Persi is corrected.
  const resolved = correct?.(heard) ?? heard;
  const request =
    delegation.corrects === null
      ? resolved
      : `${resolved}\n\n(This corrects an earlier voice request: "${delegation.corrects}")`;
  return {
    state: withDelegation(
      { ...state, previousHeard: heard, heard: "", lastHeardAt: null, modelSpokeSinceHeard: false },
      delegationId,
      (d) => ({ ...d, status: "asked", request }),
    ),
    commands: [
      { type: "history", role: "user", text: heard },
      { type: "ask-percy", delegationId, text: request },
    ],
  };
};

const onPercy = (
  state: LiveConversationState,
  delegationId: string,
  outcome: PercyOutcome,
): LiveConversationStep => {
  const delegation = state.delegations.find((candidate) => candidate.id === delegationId);
  if (delegation === undefined) {
    return { state, commands: [{ type: "dropped", delegationId, why: "unknown" }] };
  }
  if (!state.open || state.closing !== null) {
    return { state, commands: [{ type: "dropped", delegationId, why: "closed" }] };
  }
  if (state.current !== delegationId || delegation.status !== "asked") {
    return { state, commands: [{ type: "dropped", delegationId, why: "superseded" }] };
  }
  if (outcome.kind === "needs-you") {
    if (delegation.needsYouSaid) return { state, commands: [] };
    const said = say(state, delegationId, NEEDS_YOU_LINE);
    return {
      state: withDelegation(said.state, delegationId, (d) => ({ ...d, needsYouSaid: true })),
      commands: [said.command],
    };
  }
  const said = say(state, delegationId, outcome.spoken);
  return {
    state: withDelegation(said.state, delegationId, (d) => ({ ...d, status: "answered" })),
    commands: [said.command, { type: "history", role: "assistant", text: outcome.spoken }],
  };
};

const onQueued = (state: LiveConversationState, delegationId: string): LiveConversationStep => {
  const delegation = state.delegations.find((candidate) => candidate.id === delegationId);
  if (
    delegation === undefined ||
    delegation.status !== "asked" ||
    delegation.queuedSaid ||
    state.current !== delegationId ||
    !state.open ||
    state.closing !== null
  ) {
    return { state, commands: [] };
  }
  const said = say(state, delegationId, QUEUED_LINE);
  return {
    state: withDelegation(said.state, delegationId, (d) => ({ ...d, queuedSaid: true })),
    commands: [said.command],
  };
};

export const stepLiveConversation = (
  state: LiveConversationState,
  input: LiveConversationInput,
  correct?: (text: string) => string,
): LiveConversationStep => {
  switch (input.type) {
    case "event":
      return onEvent(state, input.event, input.at);
    case "settle":
      return onSettle(correct, state, input.delegationId, input.at);
    case "percy":
      return onPercy(state, input.delegationId, input.outcome);
    case "queued":
      return onQueued(state, input.delegationId);
    case "close":
      return closeNow(state);
  }
};
