/**
 * What every planner adapter shares: the call, the events it yields, the fixed error codes and an
 * incremental server-sent-events reader. Provider bodies never leave an adapter: a failure is one
 * of `LIVE_AGENT_TURN_ERRORS`, nothing else.
 */
import type { LiveAgentTurnError } from "@specweave-studio/shared/liveAgent/protocol";

export interface PlannerCall {
  readonly model: string;
  readonly system: string;
  readonly context: string;
  /** Base64 JPEG, sent in memory as a data URL. Omitted for text-only calls (risk scores). */
  readonly jpeg?: string;
  /** Claude validates every proposed line against this exact frame before releasing any. */
  readonly frame?: {
    readonly width: number;
    readonly height: number;
    readonly elements: readonly number[];
    readonly grid: boolean;
  };
  readonly maxOutputTokens: number;
  /** Only for an OpenAI preset that takes it; other adapters ignore it. */
  readonly reasoningEffort?: "none" | "low";
  readonly signal: AbortSignal;
}

export type PlannerEvent =
  | { readonly type: "headers" }
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "usage";
      readonly inputTokens: number;
      readonly outputTokens: number;
      readonly costUsd?: number;
    }
  | {
      readonly type: "end";
      readonly reason: "stop" | "length" | "refused" | "error";
      readonly code?: LiveAgentTurnError;
    };

export type PlannerAdapter = (call: PlannerCall) => AsyncIterable<PlannerEvent>;

/** A whole provider call must finish within this; the stream then ends with `provider_timeout`. */
export const PLANNER_DEADLINE_MS = 60_000;
/** One server-sent event larger than this is malformed. */
const MAX_EVENT_CHARS = 1024 * 1024;

export class PlannerFailure extends Error {
  readonly code: LiveAgentTurnError;
  constructor(code: LiveAgentTurnError) {
    super(code);
    this.code = code;
  }
}

/** The fixed code for a provider's HTTP status. The body is cancelled unread by the caller. */
export function statusCode(status: number): LiveAgentTurnError {
  if (status === 401 || status === 403) return "provider_auth";
  if (status === 429) return "provider_rate_limited";
  if (status === 408 || status === 504) return "provider_timeout";
  return "provider_unavailable";
}

/** The deadline and the caller's cancel as one signal, and which one fired. */
export function plannerSignal(signal: AbortSignal) {
  const deadline = AbortSignal.timeout(PLANNER_DEADLINE_MS);
  return {
    signal: AbortSignal.any([signal, deadline]),
    code: (): LiveAgentTurnError =>
      deadline.aborted ? "provider_timeout" : "provider_unavailable",
  };
}

export const finiteCount = (value: unknown): number | null =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;

/**
 * The `data` payload of each event, decoded across chunk boundaries (a UTF-8 sequence or a line
 * may be split anywhere, also between the CR and LF of one line break). Comments and other fields
 * are skipped. `[DONE]` is passed through. An event the connection cut before its blank line is
 * dropped, as the SSE standard says: it may be missing its end.
 */
export async function* sseData(
  body: ReadableStream<Uint8Array>,
  namedSignal?: AbortSignal,
): AsyncGenerator<string> {
  const strictNamed = namedSignal !== undefined;
  let name: string | null = null;
  let received = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const reader = body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  namedSignal?.addEventListener("abort", cancel, { once: true });
  let buffer = "";
  let data: string[] = [];
  let size = 0;
  try {
    for (;;) {
      namedSignal?.throwIfAborted();
      const { done, value } = await reader.read();
      namedSignal?.throwIfAborted();
      if (strictNamed && value && (received += value.byteLength) > 2 * MAX_EVENT_CHARS)
        throw new PlannerFailure("stream_too_large");
      let text: string;
      try {
        text = done ? decoder.decode() : decoder.decode(value, { stream: true });
      } catch {
        throw new PlannerFailure("provider_bad_output");
      }
      buffer += text;
      let index: number;
      while ((index = buffer.search(/\r\n|\r|\n/)) !== -1) {
        // A CR at the end of what has arrived may be the first half of a CRLF: wait for more.
        if (!done && index === buffer.length - 1 && buffer[index] === "\r") break;
        const line = buffer.slice(0, index);
        const width = buffer.startsWith("\r\n", index) ? 2 : 1;
        buffer = buffer.slice(index + width);
        if (line === "") {
          if (data.length > 0) {
            const payload = data.join("\n");
            if (strictNamed && (!name || parseEvent(payload)?.type !== name))
              throw new PlannerFailure("provider_bad_output");
            yield payload;
          } else if (strictNamed && name !== null) throw new PlannerFailure("provider_bad_output");
          name = null;
          data = [];
          size = 0;
          continue;
        }
        if (line.startsWith(":")) continue;
        const colon = line.indexOf(":");
        const field = colon === -1 ? line : line.slice(0, colon);
        const value = colon === -1 ? "" : line.slice(colon + (line[colon + 1] === " " ? 2 : 1));
        if (strictNamed && field === "event") {
          if (name !== null) throw new PlannerFailure("provider_bad_output");
          name = value;
        }
        if (field !== "data") continue;
        size += value.length;
        if (size > MAX_EVENT_CHARS) throw new PlannerFailure("provider_bad_output");
        data.push(value);
      }
      if (buffer.length > MAX_EVENT_CHARS) throw new PlannerFailure("provider_bad_output");
      if (done) {
        if (strictNamed && (name !== null || data.length || buffer.trim()))
          throw new PlannerFailure("provider_bad_output");
        return;
      }
    }
  } finally {
    namedSignal?.removeEventListener("abort", cancel);
    await reader.cancel().catch(() => undefined);
  }
}

export function parseEvent(data: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(data);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Runs one HTTP planner call and turns every failure into a fixed `end` event. */
export async function* guarded(
  signal: AbortSignal,
  run: (signal: AbortSignal) => AsyncGenerator<PlannerEvent>,
): AsyncGenerator<PlannerEvent> {
  const deadline = plannerSignal(signal);
  try {
    yield* run(deadline.signal);
  } catch (cause) {
    if (signal.aborted) return;
    yield {
      type: "end",
      reason: "error",
      code: cause instanceof PlannerFailure ? cause.code : deadline.code(),
    };
  }
}
