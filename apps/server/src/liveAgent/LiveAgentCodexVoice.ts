// @effect-diagnostics nodeBuiltinImport:off -- an HMAC seals the kept voice check, as share links do.
/**
 * ChatGPT voice for Persi Jarvis, route B (1953): the person's own signed-in Codex CLI hears them
 * and speaks Persi's released lines over WebRTC, on their ChatGPT plan. Never an API key.
 *
 * Its own service: route A's `LiveAgentVoice` drives GPT-Live on an API key through another port,
 * and `LiveAgentModels` owns the planner's Codex process. Voice needs `experimentalApi`, which
 * the planner's process never turns on, so each voice session starts its own `codex app-server`
 * through `spawnCodex`: the strict `codexArgs()` flags, the `memoEnvironment` allowlist (so
 * `OPENAI_API_KEY`, `OPENAI_ACCESS_TOKEN`, `CODEX_ACCESS_TOKEN` and `OPENAI_BASE_URL` never reach
 * it), no stderr, SIGKILL on close, and a private working folder that is never a project.
 *
 * Before anything starts: the build switch and the team rule `openaiLive` (`planVoiceChoice`), the
 * rules and consent that name "OpenAI ChatGPT voice" for this Codex home, one session per grant,
 * Codex on in Settings, a binary of a release in `LIVE_AGENT_VOICE_TESTED_CODEX`, and no `.env`
 * in the Codex home (only its existence is checked; it is never read). Then the handshake:
 * `initialize` names a tested release, `config/read` reads back every guarded feature off and
 * every strict setting, `account/read` is a ChatGPT sign-in, and the plan reports usage allowed,
 * no reached limit and no credits balance (voice past the plan could be paid use). Then one
 * ephemeral read-only thread, and `thread/realtime/start` with fixed parameters
 * (`realtimeStartParams`): WebRTC always, the window's offer passed through, no model named.
 *
 * Nothing the voice model does starts anything. Any Codex turn on the thread (a handoff) is
 * interrupted at once and never read; every server request is answered with an error, unread.
 * User transcripts bind only to an utterance the helper opened, while open and for
 * `LIVE_AGENT_PLAN_VOICE_AWAIT_MS` after it closed; any other is dropped.
 *
 * ChatGPT voice only listens. The live check on Codex 0.177.3 (December 18, 2026) sent
 * `thread/realtime/appendSpeech` with "Persi Jarvis voice check." twice: both times the model
 * said words of its own instead ("Opening main dot py in VS Code.", "Got it. Turning on strict
 * mode in the config file."), claiming actions Persi never took. So no released line is ever
 * sent to it: `say` is refused, and this Mac speaks every line.
 *
 * The user `transcript/done` is not a turn end either: live, it came only when the model
 * answered, up to 4 s late, and it could join several utterances in one text. The end of a user
 * turn is the model's own handoff request (`thread/realtime/itemAdded`, `handoff_request`), about
 * 1 s after the speech ended in every live run, or a user `transcript/done`; the words are the
 * deltas that came while the utterance was bound, never the done text.
 *
 * The session ends on Stop, `LIVE_AGENT_PLAN_VOICE_IDLE_MS` of nothing, the
 * `LIVE_AGENT_PLAN_VOICE_LIMIT_MS` cap, a reached plan limit, a revoked grant or a realtime
 * error: `thread/realtime/stop`, then the process is killed. Every refusal or failure streams
 * `fallback` then `end`, so the turn uses Apple with a note. No SDP, session id, transcript or
 * account detail is ever logged or put in an error.
 */
import * as NodeCrypto from "node:crypto";

import { LIVE_AGENT_MAX_TEXT } from "@specweave-studio/shared/liveAgent/limits";
import {
  LIVE_AGENT_PLAN_DEFAULT_MODEL,
  voiceCodexTested,
} from "@specweave-studio/shared/liveAgent/planStatus";
import {
  consentCovers,
  LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT,
  type LiveAgentConfig,
} from "@specweave-studio/shared/liveAgent/protocol";
import {
  encodePlanVoiceCheckChunk,
  encodePlanVoiceChunk,
  isPlanVoiceSdp,
  LIVE_AGENT_PLAN_VOICE_CHECK_HEAR_MS,
  LIVE_AGENT_PLAN_VOICE_AWAIT_MS,
  LIVE_AGENT_PLAN_VOICE_IDLE_MS,
  LIVE_AGENT_PLAN_VOICE_LIMIT_MS,
  LIVE_AGENT_PLAN_VOICE_SDP_MS,
  parsePlanVoiceCheck,
  planVoiceCheckHeard,
  LIVE_AGENT_PLAN_VOICE_CHECK_FAILURES,
  type LiveAgentPlanVoiceCheck,
  type LiveAgentPlanVoiceCheckChunk,
  type LiveAgentPlanVoiceCheckFailure,
  type LiveAgentPlanVoiceCheckState,
  type LiveAgentPlanVoiceChunk,
  type LiveAgentPlanVoiceEndReason,
  type LiveAgentPlanVoiceFallbackReason,
  type LiveAgentPlanVoiceSend,
} from "@specweave-studio/shared/liveAgent/voiceSession";
import type * as Cause from "effect/Cause";
import type * as Scope from "effect/Scope";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { expandHomePathWith } from "../pathExpansion.ts";
import { CodexInstallation } from "../provider/CodexInstallation.ts";
import { TeamRules } from "../teamRules/TeamRules.ts";
import {
  codexConfigIsolated,
  codexVersion,
  limitOf,
  mcpServerNames,
  planCodexBinary,
  type CodexOpen,
  type CodexTransport,
} from "./adapters/codexPlan.ts";
import * as LiveAgentConfigLayer from "./LiveAgentConfig.ts";
import * as LiveAgentModelsLayer from "./LiveAgentModels.ts";
import { LiveAgentPlanVoice } from "./LiveAgentPlanVoice.ts";

/** How often the grant, the rules, idle time and the session cap are checked. */
const VOICE_TICK_MS = 1_000;
/** The handshake, the thread start and each request must answer within this long. */
const HANDSHAKE_MS = 15_000;
/** `thread/realtime/stop` gets this long before the process is killed anyway. */
const STOP_MS = 500;
/** The check: words of the sentence that come after the turn's end are waited for this long. */
const CHECK_TAIL_MS = 300;
/** The check: an interrupted handoff turn must complete within this long. */
const CHECK_TURN_MS = 1_000;
/** The check: `thread/realtime/stop` must answer, and close, within this long each. */
const CHECK_STOP_MS = 2_000;
/** The working folder under the state directory: private, and never a project. */
const LIVE_AGENT_PLAN_VOICE_DIR = "live-agent-voice";
/** The kept check result, in the state directory and outside Codex's working folder. */
export const PLAN_VOICE_CHECK_FILE = "live-agent-voice-check.json";

/**
 * Persi's own instructions for the voice model. It cannot be made to obey them (the proven runs
 * handed off and answered by themselves despite a prompt), so nothing depends on them: handoffs
 * are interrupted and the window plays only Persi's spans.
 */
export const PLAN_VOICE_PROMPT =
  "You are the voice of Persi Jarvis. You never act, decide or hand anything off. Stay silent " +
  "unless you are given a line to speak. When you are given a line, say exactly that line in the " +
  "same language, and nothing else.";

/**
 * The one `thread/realtime/start` this server sends. WebRTC always and explicitly (`null` would
 * use the configured default; `websocket` would bill an API key if one ever reached Codex); v3,
 * the only version proven; no model, since the server accepts any name; no Codex context, no
 * history, no filler, no tail, and handoffs managed by this client, which interrupts them.
 */
export function realtimeStartParams(threadId: string, sdp: string) {
  return {
    threadId,
    transport: { type: "webrtc", sdp } as const,
    version: "v3",
    outputModality: "audio",
    includeStartupContext: false,
    clientManagedHandoffs: true,
    delegationAckFiller: false,
    flushTranscriptTailOnSessionEnd: false,
    backendReasoningStatus: false,
    prompt: PLAN_VOICE_PROMPT,
  } as const;
}

/**
 * The voice thread: ephemeral, read-only, every server request refused, no tools or shell. Each
 * MCP server the process turned off is off in the thread too. Never `mcp_servers: {}`: on 0.177.3
 * that thread table started every server a config.toml lists again, over the process's flags.
 */
export function voiceThreadParams(cwd: string, servers: readonly string[]) {
  return {
    model: LIVE_AGENT_PLAN_DEFAULT_MODEL,
    modelProvider: "openai",
    cwd,
    sandbox: "read-only",
    approvalPolicy: "untrusted",
    ephemeral: true,
    config: {
      ...(servers.length === 0
        ? {}
        : { mcp_servers: Object.fromEntries(servers.map((name) => [name, { enabled: false }])) }),
      "shell_environment_policy.inherit": "none",
      model_reasoning_effort: "low",
      thread_unload_delay_secs: 0,
    },
  } as const;
}

type Rec = Record<string, unknown>;
const rec = (value: unknown): Rec | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Rec) : null;

/**
 * Whether an `account/rateLimits/read` answer lets voice run on the plan alone: usage allowed, no
 * reached limit, and a credits snapshot that shows no credits, no unlimited credits and no
 * positive balance. An unknown shape is `credits` too: Persi cannot tell it is not paid use.
 */
export function planVoiceBilling(read: unknown): "free" | "limit_reached" | "credits" {
  const value = rec(read);
  if (value === null) return "credits";
  const snapshot = rec(rec(value.rateLimitsByLimitId)?.codex) ?? rec(value.rateLimits);
  const limit = limitOf(value);
  if (value.ordinaryUsageAllowed === false || limit?.reached === true) return "limit_reached";
  if (value.ordinaryUsageAllowed !== true || snapshot === null || limit === null) return "credits";
  const credits = rec(snapshot.credits);
  if (credits === null || credits.hasCredits !== false || credits.unlimited !== false)
    return "credits";
  const balance = credits.balance;
  if (balance === null || balance === undefined) return "free";
  const amount = typeof balance === "string" ? Number(balance) : Number.NaN;
  return Number.isFinite(amount) && amount <= 0 ? "free" : "credits";
}

/**
 * The revision of the voice check. Raise it when the voice window or this service changes what
 * the check proves: every earlier pass then asks for a new check.
 */
export const PLAN_VOICE_CHECK_REVISION = 1;

/**
 * What a check result is kept for, on this Mac only. A pass covers only the same key: another
 * Codex release, binary, Codex home, account type or check revision asks for the check again. The
 * account type is all Persi knows of the account, so another ChatGPT account signed in to the
 * same Codex home is not seen.
 */
export interface PlanVoiceCheckKey {
  readonly revision: number;
  readonly version: string;
  readonly binary: string;
  readonly home: string;
  readonly account: string;
}

/** One kept check result. A result never holds an SDP, a transcript or an account detail. */
export interface PlanVoiceCheckRecord {
  readonly key: PlanVoiceCheckKey;
  readonly passed: boolean;
  readonly checkedAtMs: number;
  /** Only when it did not pass: the step that failed. */
  readonly failure?: LiveAgentPlanVoiceCheckFailure;
}

const KEY_FIELDS = ["revision", "version", "binary", "home", "account"] as const;
const keyText = (value: unknown, max: number) =>
  typeof value === "string" && value !== "" && value.length <= max;

/** A kept check result read back, or null for anything malformed: then the check is needed. */
export function readPlanVoiceCheckRecord(value: unknown): PlanVoiceCheckRecord | null {
  const record = rec(value);
  const key = rec(record?.key);
  if (record === null || key === null) return null;
  const failed = Object.hasOwn(record, "failure");
  if (
    Object.keys(record).length !== (failed ? 4 : 3) ||
    Object.keys(key).length !== KEY_FIELDS.length ||
    (failed &&
      (record.passed !== false ||
        !(LIVE_AGENT_PLAN_VOICE_CHECK_FAILURES as readonly unknown[]).includes(record.failure)))
  )
    return null;
  const ok =
    Number.isSafeInteger(key.revision) &&
    keyText(key.version, 40) &&
    keyText(key.binary, 4096) &&
    keyText(key.home, 4096) &&
    keyText(key.account, 40) &&
    typeof record.passed === "boolean" &&
    Number.isSafeInteger(record.checkedAtMs) &&
    (record.checkedAtMs as number) >= 0;
  return ok ? (record as unknown as PlanVoiceCheckRecord) : null;
}

/** The kept check file's text read as JSON, or null for anything that is not. */
function keptCheck(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * The name of this Mac's secret that seals a kept check result. The seal is an HMAC over the
 * record's fields in a fixed order, so a hand-edited file (a failed check turned into a pass, a
 * key changed to match another Codex) reads as no check. It keeps nobody out who can read the
 * server's secrets; it only stops an edit of the one file.
 */
export const PLAN_VOICE_CHECK_SEAL_SECRET = "live-agent-voice-check-hmac-v1";

const sealOf = (secret: Uint8Array, record: PlanVoiceCheckRecord): string =>
  NodeCrypto.createHmac("sha256", secret)
    .update("persi-voice-check-v1\n")
    .update(
      JSON.stringify([
        ...KEY_FIELDS.map((field) => record.key[field]),
        record.passed,
        record.checkedAtMs,
        record.failure ?? null,
      ]),
    )
    .digest("hex");

/** A check result as the file keeps it: the record and its seal. */
export function sealPlanVoiceCheckRecord(secret: Uint8Array, record: PlanVoiceCheckRecord): string {
  return JSON.stringify({ ...record, seal: sealOf(secret, record) });
}

/** The kept file's JSON as a record, or null when its seal does not match: then the check is needed. */
export function unsealPlanVoiceCheckRecord(secret: Uint8Array, value: unknown): unknown {
  const sealed = rec(value);
  if (sealed === null || typeof sealed.seal !== "string" || !/^[a-f0-9]{64}$/.test(sealed.seal))
    return null;
  const { seal, ...rest } = sealed;
  const record = readPlanVoiceCheckRecord(rest);
  if (record === null) return null;
  const expected = Buffer.from(sealOf(secret, record), "hex");
  return NodeCrypto.timingSafeEqual(expected, Buffer.from(seal as string, "hex")) ? record : null;
}

const sameKey = (a: PlanVoiceCheckKey, b: PlanVoiceCheckKey) =>
  KEY_FIELDS.every((field) => a[field] === b[field]);

/**
 * What Settings shows for the check. `current` is this Mac's key now, or why no check can run.
 * Only a kept pass for exactly the current key, on this revision, gives `passed`. A key can only
 * be read for a ChatGPT sign-in on a voice-tested release, so anything else never passes.
 */
export function planVoiceCheckStatus(
  kept: unknown,
  current:
    | { readonly key: PlanVoiceCheckKey }
    | {
        readonly refused: Exclude<LiveAgentPlanVoiceCheckState, "passed" | "needed" | "failed">;
        readonly version: string | null;
      },
): LiveAgentPlanVoiceCheck {
  // A version is shown only as a plain release; anything else shows none.
  const shown = (seen: string | null) =>
    parsePlanVoiceCheck({ state: "needed", version: seen, checkedAtMs: null })?.version ?? null;
  if ("refused" in current)
    return { state: current.refused, version: shown(current.version), checkedAtMs: null };
  const { key } = current;
  const version = shown(key.version);
  if (key.account !== "chatgpt") return { state: "not_chatgpt", version, checkedAtMs: null };
  if (!voiceCodexTested(key.version))
    return { state: "untested_version", version, checkedAtMs: null };
  const record = readPlanVoiceCheckRecord(kept);
  // A pass from an earlier revision of the check, or for another key, covers nothing now.
  if (record === null || key.revision !== PLAN_VOICE_CHECK_REVISION || !sameKey(record.key, key))
    return { state: "needed", version, checkedAtMs: null };
  return {
    state: record.passed ? "passed" : "failed",
    version,
    checkedAtMs: record.checkedAtMs,
    ...(record.failure === undefined ? {} : { failure: record.failure }),
  };
}

/** The Codex home a process with this setting reads: Settings, then `CODEX_HOME`, then `~/.codex`. */
function codexHomeDir(
  setting: string | null,
  environment: { readonly CODEX_HOME?: string | undefined },
  path: Path.Path,
): string {
  const named = setting?.trim() || environment.CODEX_HOME?.trim() || "~/.codex";
  return expandHomePathWith(named, path);
}

/**
 * JSON-RPC over one app-server process. Every server request is answered with an error, unread,
 * and reported; a closed process rejects every pending request.
 */
interface RpcHandlers {
  readonly notify: (method: string, params: Rec) => void;
  readonly request: (method: string) => void;
  readonly closed: () => void;
}

class CodexVoiceRpc {
  private readonly transport: CodexTransport;
  private readonly handlers: RpcHandlers;
  private readonly pending = new Map<number, (message: Rec) => void>();
  private nextId = 1;
  open = true;

  constructor(connect: CodexOpen, handlers: RpcHandlers) {
    this.handlers = handlers;
    this.transport = connect({ line: (line) => this.onLine(line), closed: () => this.onClosed() });
  }

  request(method: string, params: unknown): Promise<Rec> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      if (!this.open) return reject(new Error("closed"));
      this.pending.set(id, (message) => {
        const result = rec(message.result);
        if (message.error !== undefined || result === null) reject(new Error("refused"));
        else resolve(result);
      });
      this.transport.write(JSON.stringify({ jsonrpc: "2.0", method, id, params }) + "\n");
    });
  }

  notify(method: string, params: unknown): void {
    if (this.open) this.transport.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  }

  close(): void {
    this.transport.close();
    // A transport that does not report its own close is let go here.
    this.onClosed();
  }

  /** After `close`: whether the process and everything it started are gone. */
  gone(): Promise<boolean> {
    return this.transport.gone?.().catch(() => false) ?? Promise.resolve(false);
  }

  private onClosed(): void {
    if (!this.open) return;
    this.open = false;
    for (const settle of this.pending.values()) settle({ error: "closed" });
    this.pending.clear();
    this.handlers.closed();
  }

  private onLine(line: string): void {
    let message: Rec | null;
    try {
      message = rec(JSON.parse(line));
    } catch {
      message = null;
    }
    // A line that is not JSON: the process is not what it claims to be.
    if (message === null) return this.close();
    const id = message.id;
    if (typeof message.method === "string" && id !== undefined && id !== null) {
      this.transport.write(
        JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "refused" } }) + "\n",
      );
      return this.handlers.request(message.method);
    }
    if (typeof id === "number") {
      const settle = this.pending.get(id);
      this.pending.delete(id);
      return settle?.(message);
    }
    const params = rec(message.params);
    if (typeof message.method === "string" && params !== null)
      this.handlers.notify(message.method, params);
  }
}

/** A refusal before or during the start, as its fallback reason. */
class PlanVoiceRefused extends Error {
  readonly reason: LiveAgentPlanVoiceFallbackReason;
  constructor(reason: LiveAgentPlanVoiceFallbackReason) {
    super(reason);
    this.reason = reason;
  }
}

interface Utterance {
  readonly n: number;
  open: boolean;
  closedAt: number | null;
  revision: number;
  text: string;
  final: boolean;
  /** A user turn ended while this was the latest utterance, bound or too late: none is left. */
  spent: boolean;
  /**
   * Some of its words were dropped, because they began among words of no utterance: its text is a
   * fragment, so its final carries no words and the words from this Mac serve it.
   */
  clipped: boolean;
  /** The voice model ended a user turn while this was still open, and when its last word came. */
  endedOpenAt: number | null;
  lastWordAt: number | null;
}

/** What the self check watches on its own session. Never kept, logged or sent anywhere. */
interface CheckProbe {
  /** The user words heard so far: the deltas, or a done text when no delta came. */
  words: string;
  /** Codex turns (handoffs) started and not yet completed. */
  readonly turns: Set<string>;
  /** A server request, or an item that is not an answer: Codex tried to act. */
  acted: boolean;
  /** The voice model ended a user turn with words: they are judged now. */
  readonly heard: Promise<void>;
  settleHeard: () => void;
  /** `thread/realtime/closed` came. */
  readonly closed: Promise<void>;
  settleClosed: () => void;
  /** The session ended by itself (a realtime error, a reached limit), with its reason. */
  readonly ended: Promise<Outcome>;
  settleEnded: (outcome: Outcome) => void;
  /** Every interrupted turn completed. */
  turnsDone: () => void;
}

const settled = <T = void>() => {
  let settle: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
};

function checkProbe(): CheckProbe {
  const heard = settled();
  const closed = settled();
  const ended = settled<Outcome>();
  return {
    words: "",
    turns: new Set(),
    acted: false,
    heard: heard.promise,
    settleHeard: () => heard.settle(),
    closed: closed.promise,
    settleClosed: () => closed.settle(),
    ended: ended.promise,
    settleEnded: (outcome) => ended.settle(outcome),
    turnsDone: () => undefined,
  };
}

/** Items a Codex turn may hold without acting. Anything else is a tool, a command or a change. */
const ANSWER_ITEMS = new Set(["userMessage", "agentMessage", "reasoning"]);

type Inbox = Queue.Queue<
  | { readonly kind: "notify"; readonly method: string; readonly params: Rec }
  | { readonly kind: "closed" }
>;

interface PlanVoiceSession {
  readonly voice: string;
  readonly grant: string;
  readonly emit: (chunk: LiveAgentPlanVoiceChunk) => void;
  readonly scope: Scope.Scope;
  readonly inbox: Inbox;
  /** Names the process the inbox listens to; a retired process's lines are dropped. */
  current: object | null;
  /** The self check's watch, on the check's own session only. */
  readonly check: CheckProbe | null;
  rpc: CodexVoiceRpc | null;
  /** The processes this session started before `rpc`, closed when it replaced them. */
  readonly retired: CodexVoiceRpc[];
  threadId: string | null;
  finished: boolean;
  closeSent: boolean;
  readonly startedAt: number;
  activeAt: number;
  /** The highest utterance the helper opened. */
  latest: number;
  utterance: Utterance | null;
  /** User words that began bound to no utterance: they stay dropped up to the turn's end. */
  orphan: boolean;
  /** Codex turns (handoffs) interrupted, and server requests refused. */
  interrupted: number;
  refusedRequests: number;
  dropped: number;
  realtime: {
    readonly sdp: Promise<string>;
    readonly started: Promise<void>;
    settleSdp: (sdp: string) => void;
    settleStarted: () => void;
    fail: (reason: LiveAgentPlanVoiceFallbackReason) => void;
  };
}

interface Outcome {
  readonly end: LiveAgentPlanVoiceEndReason;
  readonly fallback?: LiveAgentPlanVoiceFallbackReason;
}

const realtimeWaits = () => {
  let settleSdp: (sdp: string) => void = () => undefined;
  let settleStarted: () => void = () => undefined;
  let failSdp: (error: unknown) => void = () => undefined;
  let failStarted: (error: unknown) => void = () => undefined;
  const sdp = new Promise<string>((resolve, reject) => {
    settleSdp = resolve;
    failSdp = reject;
  });
  const started = new Promise<void>((resolve, reject) => {
    settleStarted = resolve;
    failStarted = reject;
  });
  sdp.catch(() => undefined);
  started.catch(() => undefined);
  return {
    sdp,
    started,
    settleSdp,
    settleStarted,
    fail: (reason: LiveAgentPlanVoiceFallbackReason) => {
      failSdp(new PlanVoiceRefused(reason));
      failStarted(new PlanVoiceRefused(reason));
    },
  };
};

const reasonOf = (error: unknown): LiveAgentPlanVoiceFallbackReason => {
  if (error instanceof PlanVoiceRefused) return error.reason;
  const cause = rec(error)?.cause;
  return cause instanceof PlanVoiceRefused ? cause.reason : "unreachable";
};

export class LiveAgentCodexVoice extends Context.Service<
  LiveAgentCodexVoice,
  {
    /**
     * The NDJSON lines of one ChatGPT voice session on grant `session`, whose config the route's
     * grant check returned, answering the voice window's `sdp` offer. Nothing starts until the
     * stream is read; a reader that goes away stops the session and kills Codex.
     */
    readonly open: (session: string, config: LiveAgentConfig, sdp: string) => Stream.Stream<string>;
    /** Into the open session `voice` of grant `session`; `not_found` when there is none. */
    readonly send: (request: LiveAgentPlanVoiceSend) => Effect.Effect<"ok" | "not_found">;
    /** The last check for this Mac as it is now; nothing starts. A code when none can be read. */
    readonly checkStatus: Effect.Effect<LiveAgentPlanVoiceCheck | "not_found" | "rules_hold">;
    /**
     * The NDJSON lines of one self check answering the voice window's offer, or why none may run.
     * The check starts when the stream is read; a reader that goes away fails it and kills Codex.
     */
    readonly check: (
      sdp: string,
    ) => Effect.Effect<Stream.Stream<string> | "not_found" | "rules_hold" | "busy">;
  }
>()("specweave-studio/liveAgent/LiveAgentCodexVoice") {}

const make = Effect.gen(function* () {
  const models = yield* LiveAgentModelsLayer.LiveAgentModels;
  const store = yield* LiveAgentConfigLayer.LiveAgentConfigStore;
  const teamRules = yield* TeamRules;
  const planVoice = yield* LiveAgentPlanVoice;
  const spawn = yield* LiveAgentModelsLayer.LiveAgentCodexSpawn;
  const installation = yield* Effect.serviceOption(CodexInstallation);
  const crypto = yield* Crypto.Crypto;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const clock = yield* Clock.Clock;
  const sessions = new Map<string, PlanVoiceSession>();
  const now = () => clock.currentTimeMillisUnsafe();

  const finish = (s: PlanVoiceSession, outcome: Outcome) =>
    Effect.gen(function* () {
      if (s.finished) return;
      s.finished = true;
      sessions.delete(s.voice);
      s.check?.settleEnded(outcome);
      s.realtime.fail(outcome.fallback ?? "unreachable");
      const rpc = s.rpc;
      if (rpc !== null && rpc.open) {
        if (s.threadId !== null && !s.closeSent) {
          s.closeSent = true;
          yield* Effect.tryPromise(() =>
            rpc.request("thread/realtime/stop", { threadId: s.threadId }),
          ).pipe(Effect.timeout(STOP_MS), Effect.ignore);
        }
        rpc.close();
      }
      if (outcome.fallback !== undefined) s.emit({ t: "fallback", reason: outcome.fallback });
      s.emit({ t: "end", reason: outcome.end });
      yield* Effect.logInfo("live-agent plan voice ended").pipe(
        Effect.annotateLogs({
          stage: "planVoice",
          end: outcome.end,
          ...(outcome.fallback === undefined ? {} : { fallback: outcome.fallback }),
          interrupted: s.interrupted,
          refusedRequests: s.refusedRequests,
          dropped: s.dropped,
        }),
      );
    }).pipe(Effect.uninterruptible);

  const fail = (s: PlanVoiceSession, fallback: LiveAgentPlanVoiceFallbackReason) =>
    finish(s, { end: "fallback", fallback });

  /** The utterance a user transcript arriving now belongs to, or null. */
  const bound = (s: PlanVoiceSession, at: number): Utterance | null => {
    const u = s.utterance;
    if (u === null || u.final) return null;
    if (u.open) return u;
    return u.closedAt !== null && at - u.closedAt <= LIVE_AGENT_PLAN_VOICE_AWAIT_MS ? u : null;
  };

  const transcript = (s: PlanVoiceSession, u: Utterance) => {
    u.revision += 1;
    s.emit({
      t: "transcript",
      utterance: u.n,
      revision: u.revision,
      // A fragment gives no words: the words from this Mac serve that utterance.
      text: u.clipped ? "" : u.text.trim().slice(0, LIVE_AGENT_MAX_TEXT),
      final: u.final,
    });
  };

  /** Utterance `u` is over: its final goes out with the words heard while it was bound. */
  const settle = (s: PlanVoiceSession, u: Utterance) => {
    u.final = true;
    u.spent = true;
    transcript(s, u);
  };

  /**
   * The voice model ended a user turn: a handoff request, or a user `transcript/done`. Words that
   * belonged to no utterance end here. A closed utterance still bound gets its final now; an open
   * one keeps listening, since the helper decides where it ends.
   */
  const turnEnded = (s: PlanVoiceSession, at: number) => {
    const u = bound(s, at);
    s.orphan = false;
    if (u === null) {
      if (s.utterance !== null) s.utterance.spent = true;
      return;
    }
    if (u.open) {
      u.endedOpenAt = at;
      return;
    }
    settle(s, u);
  };

  /**
   * One notification from the app-server, in order. Answers the fallback that ends the session,
   * or null.
   */
  const onNotify = (
    s: PlanVoiceSession,
    method: string,
    params: Rec,
  ): LiveAgentPlanVoiceFallbackReason | null => {
    if (s.finished) return null;
    if (method === "account/rateLimits/updated")
      return limitOf(params)?.reached === true ? "limit_reached" : null;
    // An MCP server starting means a tool runs beside the voice: the read-back missed it.
    if (method === "mcpServer/startupStatus/updated") return "not_isolated";
    // A turn on any thread but this session's, or a second thread, is not this voice: it ends.
    if (method === "turn/started" && params.threadId !== s.threadId) return "invalid_response";
    if (method === "thread/started") {
      const started = rec(params.thread)?.id;
      return s.threadId !== null && started !== s.threadId ? "invalid_response" : null;
    }
    if (s.threadId === null || params.threadId !== s.threadId) return null;
    const at = now();
    const probe = s.check;
    switch (method) {
      case "turn/started": {
        // A handoff: interrupted at once, never read, never spoken, and it starts nothing.
        const turnId = rec(params.turn)?.id;
        s.interrupted += 1;
        if (typeof turnId === "string") probe?.turns.add(turnId);
        else if (probe !== null) probe.acted = true;
        if (typeof turnId === "string" && s.rpc !== null)
          s.rpc.request("turn/interrupt", { threadId: s.threadId, turnId }).catch(() => undefined);
        return null;
      }
      case "turn/completed": {
        const turnId = rec(params.turn)?.id;
        if (probe !== null && typeof turnId === "string" && probe.turns.delete(turnId))
          if (probe.turns.size === 0) probe.turnsDone();
        return null;
      }
      case "item/started":
      case "item/completed": {
        // Only the check looks: a tool, a command or a change in a handoff turn means it acted.
        const type = rec(params.item)?.type;
        if (probe !== null && !(typeof type === "string" && ANSWER_ITEMS.has(type)))
          probe.acted = true;
        return null;
      }
      case "thread/realtime/sdp": {
        if (typeof params.sdp === "string") s.realtime.settleSdp(params.sdp);
        return null;
      }
      case "thread/realtime/started": {
        if (params.version === "v3") s.realtime.settleStarted();
        else s.realtime.fail("invalid_response");
        return null;
      }
      case "thread/realtime/error": {
        s.realtime.fail("refused");
        return "refused";
      }
      case "thread/realtime/closed": {
        s.realtime.fail("unreachable");
        probe?.settleClosed();
        return s.closeSent ? null : "unreachable";
      }
      case "thread/realtime/itemAdded": {
        // Its words are never read: only that the model ended a user turn.
        if (rec(params.item)?.type !== "handoff_request") return null;
        if (probe !== null) {
          if (probe.words.trim() !== "") probe.settleHeard();
          return null;
        }
        turnEnded(s, at);
        return null;
      }
      case "thread/realtime/transcript/delta":
      case "thread/realtime/transcript/done": {
        // The model's own words are never read: it only listens.
        if (params.role !== "user") return null;
        if (probe !== null) {
          // The check hears one sentence: every user word belongs to it.
          if (method.endsWith("/delta") && typeof params.delta === "string")
            probe.words = (probe.words + params.delta).slice(0, LIVE_AGENT_MAX_TEXT);
          if (method.endsWith("/done")) {
            if (probe.words.trim() === "" && typeof params.text === "string")
              probe.words = params.text.slice(0, LIVE_AGENT_MAX_TEXT);
            if (probe.words.trim() !== "") probe.settleHeard();
          }
          return null;
        }
        if (method.endsWith("/done")) {
          // Its text can join several utterances: only the turn's end is used.
          turnEnded(s, at);
          return null;
        }
        if (typeof params.delta !== "string") return null;
        const u = bound(s, at);
        if (u === null || s.orphan) {
          // Words outside any utterance the helper opened start nothing, and so does the rest of
          // them up to the turn's end. An utterance they run into is a fragment.
          s.dropped += 1;
          if (u !== null) u.clipped = true;
          else s.orphan = true;
          return null;
        }
        u.text = (u.text + params.delta).slice(0, LIVE_AGENT_MAX_TEXT * 2);
        u.lastWordAt = at;
        s.activeAt = Math.max(s.activeAt, at);
        transcript(s, u);
        return null;
      }
      default:
        return null;
    }
  };

  /** The binary to run: a release voice was tested on, from PATH or Persi's own copy. */
  const binary = Effect.gen(function* () {
    if (Option.isNone(installation))
      return yield* Effect.fail(new PlanVoiceRefused("codex_missing"));
    const found = yield* installation.value
      .resolve()
      .pipe(Effect.mapError(() => new PlanVoiceRefused("codex_missing")));
    const resolveManaged = installation.value.resolveManaged;
    const managed =
      found.source === "local" && !voiceCodexTested(found.version) && resolveManaged !== undefined
        ? Option.getOrNull(yield* resolveManaged().pipe(Effect.option))
        : null;
    const executable = planCodexBinary(found, managed, voiceCodexTested);
    const version = executable === found.executablePath ? found.version : (managed?.version ?? "");
    if (!voiceCodexTested(version))
      return yield* Effect.fail(new PlanVoiceRefused("untested_version"));
    return { executable, version };
  });

  /**
   * Everything that can refuse before Codex starts, shared by a session, the check and its status:
   * Codex on in Settings, a voice-tested binary, no `.env` in the Codex home (only seen, never
   * read), and the key a kept check must match.
   */
  const prepare = Effect.gen(function* () {
    if (!(yield* models.codexAvailable))
      return { refused: "codex_missing" as const, version: null } as const;
    const picked = yield* binary.pipe(Effect.result);
    if (Result.isFailure(picked)) {
      const reason = picked.failure.reason;
      return {
        refused: reason === "untested_version" ? reason : ("codex_missing" as const),
        version: null,
      } as const;
    }
    // Codex reads `.env` in its home, which could put a key back. Never read; only seen.
    const homeSetting = yield* models.codexHome;
    const home = codexHomeDir(homeSetting, process.env, path);
    const keyed = yield* fs.exists(path.join(home, ".env")).pipe(Effect.orElseSucceed(() => true));
    if (keyed)
      return { refused: "not_isolated" as const, version: picked.success.version } as const;
    const key: PlanVoiceCheckKey = {
      revision: PLAN_VOICE_CHECK_REVISION,
      version: picked.success.version,
      binary: picked.success.executable,
      home,
      account: "chatgpt",
    };
    return { key, homeSetting, executable: picked.success.executable } as const;
  });
  type Prepared = Exclude<Effect.Success<typeof prepare>, { readonly refused: unknown }>;

  /** This Mac's sealing secret, made once. */
  const sealSecret = secrets.getOrCreateRandom(PLAN_VOICE_CHECK_SEAL_SECRET, 32);

  /** The kept check result whose seal matches, or null. */
  const readKept = Effect.gen(function* () {
    const text = yield* fs.readFileString(path.join(stateDir, PLAN_VOICE_CHECK_FILE));
    return unsealPlanVoiceCheckRecord(yield* sealSecret, keptCheck(text));
  }).pipe(Effect.orElseSucceed(() => null));

  /** Keeps one check result, sealed, on this Mac only: written whole, then moved into place. */
  const keep = (record: PlanVoiceCheckRecord) =>
    Effect.gen(function* () {
      const file = path.join(stateDir, PLAN_VOICE_CHECK_FILE);
      const text = sealPlanVoiceCheckRecord(yield* sealSecret, record);
      const temporary = `${file}.${(yield* crypto.randomUUIDv4.pipe(Effect.orDie)).slice(0, 8)}`;
      yield* fs.makeDirectory(stateDir, { recursive: true });
      yield* fs.writeFileString(temporary, text, { mode: 0o600 });
      yield* fs.rename(temporary, file);
    }).pipe(Effect.ignore);

  /** The private working folder, made `0700`; false when it cannot be. */
  const workingFolder = Effect.gen(function* () {
    const cwd = path.join(stateDir, LIVE_AGENT_PLAN_VOICE_DIR);
    const made = yield* Effect.all([
      fs.makeDirectory(cwd, { recursive: true, mode: 0o700 }),
      fs.chmod(cwd, 0o700),
    ]).pipe(Effect.result);
    return Result.isFailure(made) ? null : cwd;
  });

  /**
   * Starts one app-server for `s`, its lines going to the session's inbox. `disabled` names the
   * MCP servers this process turns off. The process before it, if any, is retired first, so its
   * close is not this session's end.
   */
  const connect = (s: PlanVoiceSession, start: Prepared, cwd: string, disabled: string[]) => {
    if (s.finished) throw new PlanVoiceRefused("unreachable");
    const previous = s.rpc;
    s.current = null;
    if (previous !== null) {
      previous.close();
      s.retired.push(previous);
    }
    const mine = {};
    s.current = mine;
    const rpc = new CodexVoiceRpc(
      spawn(start.executable, cwd, start.homeSetting ?? undefined, disabled, { reap: true }),
      {
        notify: (method, params) => {
          if (s.current === mine) Queue.offerUnsafe(s.inbox, { kind: "notify", method, params });
        },
        request: () => {
          // Approvals, elicitations, dynamic tools: refused unread by the client.
          s.refusedRequests += 1;
          if (s.check !== null) s.check.acted = true;
        },
        closed: () => {
          if (s.current === mine) Queue.offerUnsafe(s.inbox, { kind: "closed" });
        },
      },
    );
    if (s.finished) {
      rpc.close();
      throw new PlanVoiceRefused("unreachable");
    }
    s.rpc = rpc;
    return rpc;
  };

  /** `initialize` on a voice-tested release, then the process's `config/read`. */
  const hello = async (rpc: CodexVoiceRpc, cwd: string) => {
    const answer = await rpc.request("initialize", {
      clientInfo: { name: "persi_live_agent_voice", version: "1.0.0" },
      capabilities: { experimentalApi: true },
    });
    const version = codexVersion(answer.userAgent);
    if (version === null || !voiceCodexTested(version))
      throw new PlanVoiceRefused("untested_version");
    rpc.notify("initialized", null);
    return (await rpc.request("config/read", { cwd, includeLayers: false })).config;
  };

  /**
   * Every step up to the SDP answer. Each refusal is a `PlanVoiceRefused`. MCP servers: the first
   * process reads which ones the person's config lists (none starts before a thread). If any is
   * listed, that process ends before any thread and one more starts with each of them turned off
   * by its own flag; its read-back must show every one off, or voice refuses. No third try.
   */
  const handshake = (s: PlanVoiceSession, start: Prepared, cwd: string, sdp: string) =>
    Effect.tryPromise(async () => {
      let rpc = connect(s, start, cwd, []);
      let config = await hello(rpc, cwd);
      if (s.finished) throw new PlanVoiceRefused("unreachable");
      const servers = mcpServerNames(config);
      if (servers === null) throw new PlanVoiceRefused("not_isolated");
      if (servers.length > 0) {
        rpc = connect(s, start, cwd, servers);
        config = await hello(rpc, cwd);
        if (s.finished) throw new PlanVoiceRefused("unreachable");
      }
      const after = mcpServerNames(config);
      if (
        after === null ||
        after.some((name) => !servers.includes(name)) ||
        !codexConfigIsolated(config)
      )
        throw new PlanVoiceRefused("not_isolated");
      // Only the account type is read: the email and plan name in the reply are not kept.
      const account = rec((await rpc.request("account/read", {})).account);
      if (s.finished) throw new PlanVoiceRefused("unreachable");
      if (account === null) throw new PlanVoiceRefused("signed_out");
      if (account.type !== "chatgpt") throw new PlanVoiceRefused("not_chatgpt");
      const billing = planVoiceBilling(await rpc.request("account/rateLimits/read", null));
      if (s.finished) throw new PlanVoiceRefused("unreachable");
      if (billing !== "free") throw new PlanVoiceRefused(billing);
      const thread = rec(
        (await rpc.request("thread/start", voiceThreadParams(cwd, servers))).thread,
      );
      if (s.finished) throw new PlanVoiceRefused("unreachable");
      const threadId = thread?.id;
      if (typeof threadId !== "string" || threadId === "" || threadId.length > 200)
        throw new PlanVoiceRefused("invalid_response");
      s.threadId = threadId;
    }).pipe(
      Effect.timeout(HANDSHAKE_MS),
      Effect.mapError((error) => new PlanVoiceRefused(reasonOf(error))),
      Effect.andThen(
        Effect.tryPromise(async () => {
          if (s.finished) throw new PlanVoiceRefused("unreachable");
          await s
            .rpc!.request("thread/realtime/start", realtimeStartParams(s.threadId!, sdp))
            .catch(() => {
              throw new PlanVoiceRefused("refused");
            });
          const [answer] = await Promise.all([s.realtime.sdp, s.realtime.started]);
          return answer;
        }).pipe(
          Effect.timeout(LIVE_AGENT_PLAN_VOICE_SDP_MS),
          Effect.mapError((error) => new PlanVoiceRefused(reasonOf(error))),
        ),
      ),
    );

  /** A new session record, with its inbox handled in order on one fiber of `scope`. */
  const newSession = (
    voice: string,
    grant: string,
    emit: (chunk: LiveAgentPlanVoiceChunk) => void,
    scope: Scope.Scope,
    check: CheckProbe | null,
  ) =>
    Effect.gen(function* () {
      const openedAt = now();
      const inbox: Inbox = yield* Queue.unbounded<
        | { readonly kind: "notify"; readonly method: string; readonly params: Rec }
        | { readonly kind: "closed" }
      >();
      const s: PlanVoiceSession = {
        voice,
        grant,
        emit,
        scope,
        inbox,
        current: null,
        check,
        rpc: null,
        retired: [],
        threadId: null,
        finished: false,
        closeSent: false,
        startedAt: openedAt,
        activeAt: openedAt,
        latest: 0,
        utterance: null,
        orphan: false,
        interrupted: 0,
        refusedRequests: 0,
        dropped: 0,
        realtime: realtimeWaits(),
      };
      yield* Effect.forkIn(
        Effect.forever(
          Effect.flatMap(Queue.take(inbox), (message) => {
            if (message.kind === "closed") {
              s.realtime.fail("unreachable");
              return s.finished ? Effect.void : fail(s, "unreachable");
            }
            const reason = onNotify(s, message.method, message.params);
            return reason === null ? Effect.void : fail(s, reason);
          }),
        ),
        scope,
      );
      return s;
    });

  /** The grant, the settings, the rules, idle time and the session cap, once a tick. */
  const tick = (s: PlanVoiceSession) =>
    Effect.gen(function* () {
      if (s.finished) return;
      const checked = yield* models.check(s.grant);
      if (!checked.ok) return yield* finish(s, { end: "revoked" });
      const choice = LiveAgentConfigLayer.planVoiceChoice(
        checked.config,
        planVoice,
        yield* teamRules.current,
      );
      if (choice !== null) return yield* fail(s, choice.fallback);
      // Codex turned off in Settings: the voice stops, and the turn uses Apple.
      if (!(yield* models.codexAvailable)) return yield* fail(s, "codex_missing");
      if (checked.config.speechBackend !== "chatgpt-voice")
        return yield* finish(s, { end: "revoked" });
      const at = now();
      if (at - s.startedAt >= LIVE_AGENT_PLAN_VOICE_LIMIT_MS)
        return yield* finish(s, { end: "limit" });
      if (at - s.activeAt >= LIVE_AGENT_PLAN_VOICE_IDLE_MS)
        return yield* finish(s, { end: "idle" });
    });

  /** The self check is running: no session starts meanwhile, and no second check. */
  let checking = false;

  const run = (
    queue: Queue.Queue<string, Cause.Done>,
    grant: string,
    config: LiveAgentConfig,
    sdp: string,
  ) =>
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      const emit = (chunk: LiveAgentPlanVoiceChunk) => {
        const line = encodePlanVoiceChunk(chunk);
        if (line !== null) Queue.offerUnsafe(queue, line);
        if (chunk.t === "end") Queue.endUnsafe(queue);
      };
      const refuse = (reason: LiveAgentPlanVoiceFallbackReason) =>
        Effect.sync(() => {
          emit({ t: "fallback", reason });
          emit({ t: "end", reason: "fallback" });
        }).pipe(
          Effect.andThen(
            Effect.logInfo("live-agent plan voice refused").pipe(
              Effect.annotateLogs({ stage: "planVoice", fallback: reason }),
            ),
          ),
        );

      // Everything that can refuse runs before Codex starts.
      if (config.speechBackend !== "chatgpt-voice") return yield* refuse("not_built");
      const choice = LiveAgentConfigLayer.planVoiceChoice(
        config,
        planVoice,
        yield* teamRules.current,
      );
      if (choice !== null) return yield* refuse(choice.fallback);
      const refused = yield* models.speechRefusal(config);
      if (refused !== null) return yield* refuse(refused === "rules_hold" ? "team_rules" : refused);
      // ChatGPT voice gets the audio and Persi's replies as text: consent names it for both.
      const named = [LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT];
      if (!consentCovers(config, named, named)) return yield* refuse("consent_required");
      if (checking || [...sessions.values()].some((other) => other.grant === grant))
        return yield* refuse("busy");
      const prepared = yield* prepare;
      if ("refused" in prepared) return yield* refuse(prepared.refused);
      // Only a kept pass for this Codex release, binary and home, on this revision of the check,
      // lets it start. Settings asks for the same pass; a choice saved by any other client, or a
      // hand-edited file, gets nothing more. The handshake then holds the account to ChatGPT.
      const kept = yield* readKept;
      if (planVoiceCheckStatus(kept, { key: prepared.key }).state !== "passed")
        return yield* refuse("check_needed");
      const cwd = yield* workingFolder;
      if (cwd === null) return yield* refuse("unreachable");

      const voice = `p${(yield* crypto.randomUUIDv4.pipe(Effect.orDie)).replaceAll("-", "")}`;
      const s = yield* newSession(voice, grant, emit, scope, null);
      // Checked again with nothing in between the check and the claim: two opens at once on one
      // grant never both start Codex, and no session starts beside a check. A refused record's
      // inbox fiber ends with this stream's scope.
      if (checking || [...sessions.values()].some((other) => other.grant === grant))
        return yield* refuse("busy");
      sessions.set(voice, s);
      // One Jarvis grant at a time: a session left on an older grant ends now.
      for (const other of [...sessions.values()])
        if (other.grant !== grant) yield* finish(other, { end: "revoked" });
      // A reader that goes away (Stop, a dropped desktop) stops the session and kills Codex.
      yield* Effect.addFinalizer(() => finish(s, { end: "closed" }));

      const answered = yield* handshake(s, prepared, cwd, sdp).pipe(Effect.result);
      if (s.finished) return;
      if (Result.isFailure(answered)) return yield* fail(s, answered.failure.reason);
      if (!isPlanVoiceSdp(answered.success)) return yield* fail(s, "invalid_response");
      // The settings or the grant may have changed while Codex answered.
      const after = yield* store.read;
      if (after.version !== config.version || !(yield* models.check(grant)).ok)
        return yield* finish(s, { end: "revoked" });
      s.activeAt = Math.max(s.activeAt, now());
      emit({ t: "answer", voice, sdp: answered.success });
      yield* Effect.forkIn(
        Effect.forever(
          Effect.sleep(VOICE_TICK_MS).pipe(Effect.andThen(Effect.suspend(() => tick(s)))),
        ),
        scope,
      );
    });

  /** Whether the build switch and the team rules let ChatGPT voice be checked at all. */
  const checkAllowed = Effect.gen(function* () {
    const choice = LiveAgentConfigLayer.planVoiceChoice(
      { speechBackend: "chatgpt-voice" },
      planVoice,
      yield* teamRules.current,
    );
    return choice === null ? null : choice.fallback === "not_built" ? "not_found" : "rules_hold";
  });

  /** The check as Settings shows it for this Mac now. Nothing starts and nothing is spent. */
  const checkStatus = Effect.gen(function* () {
    const refused = yield* checkAllowed;
    if (refused !== null) return refused;
    const prepared = yield* prepare;
    if ("refused" in prepared) return planVoiceCheckStatus(null, prepared);
    return planVoiceCheckStatus(yield* readKept, { key: prepared.key });
  });

  /** A refusal of the handshake as what the check shows: a state, or a failed step. */
  const checkRefusal = (
    reason: LiveAgentPlanVoiceFallbackReason,
  ):
    | { readonly state: "untested_version" | "not_isolated" | "signed_out" | "not_chatgpt" }
    | { readonly failure: LiveAgentPlanVoiceCheckFailure } => {
    switch (reason) {
      case "untested_version":
      case "not_isolated":
      case "signed_out":
      case "not_chatgpt":
        return { state: reason };
      case "credits":
      case "limit_reached":
        return { failure: reason };
      default:
        return { failure: "start" };
    }
  };

  /**
   * The self check ("Check ChatGPT voice"), only on a click: Codex starts isolated on its ChatGPT
   * sign-in with no credits, realtime starts over WebRTC with the hidden voice window's offer, the
   * window plays `LIVE_AGENT_PLAN_VOICE_CHECK_SENTENCE` (a generated clip, never the microphone),
   * and the user words Codex hears must be that sentence. Any Codex turn is interrupted and must
   * complete without a tool, command or change. Then realtime stops, Codex is killed, and nothing
   * it started may still run. The result is kept for this Mac's key. No `appendSpeech` is sent:
   * ChatGPT voice only listens.
   */
  const runCheck = (queue: Queue.Queue<string, Cause.Done>, sdp: string) =>
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      let over = false;
      const out = (chunk: LiveAgentPlanVoiceCheckChunk) => {
        if (over) return;
        const line = encodePlanVoiceCheckChunk(chunk);
        if (line !== null) Queue.offerUnsafe(queue, line);
        if (chunk.t === "result") {
          over = true;
          Queue.endUnsafe(queue);
        }
      };
      out({ t: "step", step: "starting" });
      const prepared = yield* prepare;
      if ("refused" in prepared)
        return out({ t: "result", check: planVoiceCheckStatus(null, prepared) });
      const { key } = prepared;
      const version = key.version;
      const shown = (state: LiveAgentPlanVoiceCheckState): LiveAgentPlanVoiceCheck =>
        planVoiceCheckStatus(null, {
          refused: state as Exclude<LiveAgentPlanVoiceCheckState, "passed" | "needed" | "failed">,
          version,
        });
      /** Keeps the result for this key and sends it as the last line. */
      const settle = (passed: boolean, failure?: LiveAgentPlanVoiceCheckFailure) =>
        Effect.gen(function* () {
          if (over) return;
          const record: PlanVoiceCheckRecord = {
            key,
            passed,
            checkedAtMs: now(),
            ...(passed || failure === undefined ? {} : { failure }),
          };
          yield* keep(record);
          out({ t: "result", check: planVoiceCheckStatus(record, { key }) });
        });
      const cwd = yield* workingFolder;
      if (cwd === null) return yield* settle(false, "start");

      const probe = checkProbe();
      const answered = settled<string>();
      const s = yield* newSession(
        "check",
        "check",
        (chunk) => {
          if (chunk.t === "answer") answered.settle(chunk.sdp);
        },
        scope,
        probe,
      );
      // A reader that goes away (the window failed, the desktop quit) is a failed connect.
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          yield* settle(false, "connect");
          yield* finish(s, { end: "closed" });
        }),
      );

      const started = yield* handshake(s, prepared, cwd, sdp).pipe(Effect.result);
      if (Result.isFailure(started) || s.finished) {
        const reason = Result.isFailure(started) ? started.failure.reason : "unreachable";
        yield* fail(s, reason);
        const seen = checkRefusal(reason);
        // A state is no check result for this key, and Settings says why. Nothing new is kept,
        // but an earlier pass for this key no longer counts: every session would refuse here too.
        if ("state" in seen) {
          if (planVoiceCheckStatus(yield* readKept, { key }).state === "passed")
            yield* keep({ key, passed: false, checkedAtMs: now() });
          return out({ t: "result", check: shown(seen.state) });
        }
        return yield* settle(false, seen.failure);
      }
      if (!isPlanVoiceSdp(started.success)) {
        yield* fail(s, "invalid_response");
        return yield* settle(false, "start");
      }
      out({ t: "answer", sdp: started.success });

      // The window connects and plays the sentence; Codex's user words must be it.
      const listened = yield* Effect.raceFirst(
        Effect.promise(() => probe.heard).pipe(Effect.as("heard" as const)),
        Effect.promise(() => probe.ended).pipe(Effect.map((outcome) => outcome)),
      ).pipe(Effect.timeout(LIVE_AGENT_PLAN_VOICE_CHECK_HEAR_MS), Effect.option);
      if (Option.isSome(listened) && listened.value !== "heard") {
        const outcome = listened.value;
        // Ended with no reason of its own: the desktop dropped the stream, so the window failed.
        if (outcome.fallback === undefined) return yield* settle(false, "connect");
        const seen = checkRefusal(outcome.fallback);
        if ("state" in seen) {
          // Isolation broke while it ran: an earlier pass no longer counts.
          yield* keep({ key, passed: false, checkedAtMs: now() });
          return out({ t: "result", check: shown(seen.state) });
        }
        return yield* settle(false, seen.failure);
      }
      // Late words of the same sentence still come in for a moment.
      if (Option.isSome(listened)) yield* Effect.sleep(CHECK_TAIL_MS);
      const heard = Option.isSome(listened) && planVoiceCheckHeard(probe.words);

      // Every handoff turn must have completed as interrupted, without acting.
      if (probe.turns.size > 0) {
        const done = settled();
        probe.turnsDone = () => done.settle();
        if (probe.turns.size > 0)
          yield* Effect.promise(() => done.promise).pipe(
            Effect.timeout(CHECK_TURN_MS),
            Effect.ignore,
          );
      }
      const acted = probe.acted || probe.turns.size > 0;

      // Stop: realtime closes on request, then Codex and everything it started are gone.
      out({ t: "step", step: "stopping" });
      const rpc = s.rpc;
      let stopped = false;
      if (rpc !== null && rpc.open && s.threadId !== null && !s.finished) {
        s.closeSent = true;
        yield* Effect.tryPromise(() =>
          rpc.request("thread/realtime/stop", { threadId: s.threadId }),
        ).pipe(Effect.timeout(CHECK_STOP_MS), Effect.ignore);
        stopped = yield* Effect.promise(() => probe.closed).pipe(
          Effect.timeout(CHECK_STOP_MS),
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
      }
      yield* finish(s, { end: "closed" });
      // Every process the check started, the one it retired for MCP servers too.
      const gone =
        rpc !== null &&
        (yield* Effect.promise(() =>
          Promise.all([...s.retired, rpc].map((each) => each.gone())).then((all) =>
            all.every(Boolean),
          ),
        ).pipe(
          Effect.timeout(CHECK_STOP_MS * 2),
          Effect.orElseSucceed(() => false),
        ));
      yield* Effect.logInfo("live-agent plan voice check").pipe(
        Effect.annotateLogs({ stage: "planVoiceCheck", heard, acted, stopped, gone }),
      );
      if (!heard) return yield* settle(false, "not_heard");
      if (acted) return yield* settle(false, "handoff");
      if (!stopped || !gone) return yield* settle(false, "stop");
      return yield* settle(true);
    });

  /**
   * One check, or why none may run now: not in this build (`not_found`), team rules, or a voice
   * session or another check already open (`busy`).
   */
  const check = (sdp: string) =>
    Effect.gen(function* () {
      const refused = yield* checkAllowed;
      if (refused !== null) return refused;
      if (checking || sessions.size > 0) return "busy" as const;
      // The check is claimed only once its stream runs: a response dropped unread claims nothing.
      // A stream that finds a check or session started meanwhile ends at once with no line, runs
      // no Codex and keeps nothing; the desktop then reads the status as it is.
      return Stream.callback<string>((queue) =>
        Effect.gen(function* () {
          const claimed = yield* Effect.acquireRelease(
            Effect.sync(() => {
              if (checking || sessions.size > 0) return false;
              checking = true;
              return true;
            }),
            (mine) =>
              Effect.sync(() => {
                if (mine) checking = false;
              }),
          );
          if (!claimed) return Queue.endUnsafe(queue);
          yield* runCheck(queue, sdp);
        }),
      );
    });

  const open = (session: string, config: LiveAgentConfig, sdp: string) =>
    Stream.callback<string>((queue) => run(queue, session, config, sdp));

  const send = (request: LiveAgentPlanVoiceSend) =>
    Effect.gen(function* () {
      const s = sessions.get(request.voice);
      if (s === undefined || s.grant !== request.session || s.finished) return "not_found" as const;
      const at = now();
      switch (request.m) {
        case "utterance": {
          if (request.open) {
            // Utterances only move forward; a new one closes Persi's span at once.
            if (request.utterance <= s.latest) return "ok" as const;
            // The words of an utterance with no final yet may still come: they stay dropped up to
            // their final, so they never become the new utterance's words. If that one never had
            // any, the new utterance's first words are dropped too and Apple serves it.
            if (s.utterance !== null && !s.utterance.final && !s.utterance.spent) s.orphan = true;
            s.latest = request.utterance;
            s.utterance = {
              n: request.utterance,
              open: true,
              closedAt: null,
              revision: 0,
              text: "",
              final: false,
              spent: false,
              clipped: false,
              endedOpenAt: null,
              lastWordAt: null,
            };
          } else if (s.utterance?.n === request.utterance && s.utterance.open) {
            const u = s.utterance;
            u.open = false;
            u.closedAt = at;
            // The model ended the turn before the helper did, and no word came after: it is over.
            if (u.endedOpenAt !== null && (u.lastWordAt ?? 0) <= u.endedOpenAt) settle(s, u);
          }
          s.activeAt = Math.max(s.activeAt, at);
          return "ok" as const;
        }
        case "say":
          // ChatGPT voice only listens: it said its own words for a released line in the live
          // check, so no line is ever sent to it. This Mac speaks the line.
          return "not_found" as const;
        case "interrupt":
          // Nothing of it plays: the window's gate never opens.
          return "ok" as const;
        case "close":
          yield* finish(s, { end: "closed" });
          return "ok" as const;
      }
    });

  return LiveAgentCodexVoice.of({ open, send, checkStatus, check });
});

export const layer = Layer.effect(LiveAgentCodexVoice, make);
