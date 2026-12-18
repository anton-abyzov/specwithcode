/**
 * First-party Claude Developer API. Discovery sends credentials only. No fallback models,
 * remote tools or cache options. A final refusal can arrive after apparently useful text, so the
 * desktop receives no commands until the entire Messages stream is complete and validated.
 */
import { parseCommandLine } from "@specweave-studio/shared/liveAgent/commandLines";
import {
  LIVE_AGENT_MAX_TURN_LINES,
  LIVE_AGENT_MAX_TURN_TEXT,
} from "@specweave-studio/shared/liveAgent/limits";
import {
  anthropicPrices,
  isAnthropicApiKey,
  type LiveAgentConnectionCode,
  type LiveAgentConnectionResult,
  type LiveAgentRouteModel,
} from "@specweave-studio/shared/liveAgent/modelRoutes";
import type { LiveAgentTurnError } from "@specweave-studio/shared/liveAgent/protocol";
import * as Redacted from "effect/Redacted";
import { readBoundedJson } from "../../studioFleet.ts";
import { ANTHROPIC_ORIGIN } from "../LiveAgentConfig.ts";
import {
  finiteCount,
  guarded,
  parseEvent,
  PlannerFailure,
  sseData,
  statusCode,
  type PlannerAdapter,
  type PlannerCall,
  type PlannerEvent,
} from "./stream.ts";

const endpoint = ANTHROPIC_ORIGIN + "/v1/";
type Key = Redacted.Redacted<string>;
const headers = (key: Key) => ({
  "x-api-key": Redacted.value(key),
  "anthropic-version": "2026-10-21",
});
const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const replyAt = (response: Response, url: string) =>
  !response.redirected && (!response.url || response.url === url);
const discard = async (response: Response) => {
  await response.body?.cancel().catch(() => undefined);
};

function failure(status: number, type?: unknown, details?: unknown): LiveAgentTurnError {
  const code = record(details) ? details.error_code : undefined;
  if (
    status === 402 ||
    type === "billing_error" ||
    code === "contract_spend_limit_reached" ||
    code === "enforced_spend_limit_reached"
  )
    return "provider_billing";
  if (status === 529 || type === "overloaded_error") return "provider_overloaded";
  if (
    status === 400 ||
    status === 404 ||
    type === "not_found_error" ||
    type === "invalid_request_error"
  )
    return "provider_model";
  if (type === "authentication_error" || type === "permission_error") return "provider_auth";
  if (type === "rate_limit_error") return "provider_rate_limited";
  return statusCode(status);
}

/** Read bounded error data only for its documented `type` and spend-limit code. No upstream
 * message, key, organization detail or request identifier ever reaches the caller. */
async function httpFailure(response: Response): Promise<LiveAgentTurnError> {
  const data = await readBoundedJson(response, 16_384).catch(async () => {
    await discard(response);
    return null;
  });
  if (record(data) && record(data.error)) {
    const type = typeof data.error.type === "string" ? data.error.type : undefined;
    return failure(response.status, type, data.error.details);
  }
  return failure(response.status);
}

export async function checkAnthropic(
  model: string,
  key: Key | null,
  send: typeof fetch,
  signal: AbortSignal,
  allowed: (id: string) => boolean,
): Promise<LiveAgentConnectionResult> {
  const result = (
    code: LiveAgentConnectionCode,
    models: LiveAgentRouteModel[] = [],
  ): LiveAgentConnectionResult => ({ check: "connection", code, models });
  if (!key) return result("key_missing");
  if (!isAnthropicApiKey(Redacted.value(key))) return result("key_rejected");
  // A bounded catalog is enough for all reviewed Claude IDs. No provider-supplied next URL.
  const url = endpoint + "models?limit=1000";
  const response = await send(url, {
    method: "GET",
    headers: { ...headers(key), Accept: "application/json" },
    credentials: "omit",
    redirect: "error",
    signal,
  }).catch(() => null);
  if (!response || signal.aborted) return result(signal.aborted ? "timeout" : "unreachable");
  if (!replyAt(response, url)) {
    await discard(response);
    return result("unreachable");
  }
  if (!response.ok) {
    const error = await httpFailure(response);
    switch (error) {
      case "provider_auth":
        return result("key_rejected");
      case "provider_billing":
        return result("billing");
      case "provider_rate_limited":
        return result("rate_limited");
      case "provider_overloaded":
        return result("overloaded");
      case "provider_timeout":
        return result("timeout");
      default:
        return result("unreachable");
    }
  }
  const body = await readBoundedJson(response, 4 * 1024 * 1024).catch(async () => {
    await discard(response);
    return null;
  });
  if (signal.aborted) return result("timeout");
  if (!record(body) || !Array.isArray(body.data) || body.data.length > 1000)
    return result("not_compatible");
  const models = new Map<string, LiveAgentRouteModel>();
  for (const item of body.data) {
    if (
      !record(item) ||
      typeof item.id !== "string" ||
      !record(item.capabilities) ||
      !record(item.capabilities.image_input) ||
      item.capabilities.image_input.supported !== true ||
      (item.lifecycle !== undefined && item.lifecycle !== "active")
    )
      continue;
    const prices = anthropicPrices(item.id);
    if (!prices || !allowed(item.id)) continue;
    models.set(item.id, { id: item.id, vision: true, prices });
  }
  return result(
    !models.size || (model && !models.has(model)) ? "model_missing" : model ? "ok" : "listed",
    [...models.values()],
  );
}

function messageBody(call: PlannerCall) {
  const { model } = call;
  // Haiku accepts disabled thinking. Sonnet 5.5's equivalent setting is between_tools.
  // Opus 5.5 and Fable cannot turn thinking off. Never forward their thinking or signatures.
  return {
    model,
    system: call.system,
    stream: true,
    max_tokens: call.maxOutputTokens,
    ...(/^claude-(?:haiku|sonnet|opus|fable)-5(?:-|$)/.test(model)
      ? { output_config: { effort: "low" } }
      : {}),
    ...(model === "claude-haiku-5-5"
      ? { thinking: { type: "disabled" } }
      : model === "claude-sonnet-5-5"
        ? { thinking: { type: "between_tools" } }
        : {}),
    messages: [
      {
        role: "user",
        content: [
          ...(call.jpeg === undefined
            ? []
            : [
                {
                  type: "image",
                  source: { type: "base64", media_type: "image/jpeg", data: call.jpeg },
                },
              ]),
          { type: "text", text: call.context },
        ],
      },
    ],
  };
}

function invalid(): never {
  throw new PlannerFailure("provider_bad_output");
}

function count(value: unknown): number {
  const n = finiteCount(value);
  if (n === null || n > 1_000_000) return invalid();
  return n;
}

/** Billed input includes any cached prefix. An unexpected write without a TTL is priced
 * at the higher one-hour rate. The threshold is per prompt, never per session. */
function usageOf(
  model: string,
  data: Record<string, unknown>,
): Extract<PlannerEvent, { type: "usage" }> {
  const plain = count(data.input_tokens);
  const reads = count(data.cache_read_input_tokens ?? 0);
  const writes = count(data.cache_creation_input_tokens ?? 0);
  const inputTokens = plain + reads + writes;
  const outputTokens = count(data.output_tokens);
  const prices = anthropicPrices(model, inputTokens);
  if (!prices || inputTokens === 0 || inputTokens > 1_000_000) return invalid();
  const five = record(data.cache_creation)
    ? count(data.cache_creation.ephemeral_5m_input_tokens ?? 0)
    : 0;
  if (five > writes) return invalid();
  const readRate =
    model === "claude-fable-5-2"
      ? 0.2
      : model === "claude-fable-5-1"
        ? 0.25
        : model === "claude-opus-5-5"
          ? 0.2
          : model === "claude-sonnet-5-5"
            ? 0.1
            : prices.inputPerM / 10;
  const costUsd =
    ((plain + 1.25 * five + 2 * (writes - five)) * prices.inputPerM +
      reads * readRate +
      outputTokens * prices.outputPerM) /
    1_000_000;
  return { type: "usage", inputTokens, outputTokens, costUsd };
}

function validLines(text: string, call: PlannerCall): boolean {
  // A Same model check has no image. Its separate, strict JSON parser reads the answer.
  if (call.jpeg === undefined) return true;
  if (!call.frame) return false;
  let complete = false;
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length || lines.length > LIVE_AGENT_MAX_TURN_LINES) return false;
  for (const line of lines) {
    const parsed = parseCommandLine(line, call.frame, call.frame);
    if (complete || parsed.kind === "reject" || parsed.kind === "prose" || parsed.kind === "note")
      return false;
    complete = parsed.kind === "done";
  }
  return true;
}

async function* events(
  body: ReadableStream<Uint8Array>,
  call: PlannerCall,
  signal: AbortSignal,
): AsyncGenerator<PlannerEvent> {
  let usage: Record<string, unknown> | null = null;
  let block: "text" | "thinking" | "redacted_thinking" | null = null;
  let index = 0;
  let text = "";
  let sawText = false;
  let ended = false;
  let reason: string | null = null;
  let finalUsage = false;
  let finishing = false;
  for await (const data of sseData(body, signal)) {
    signal.throwIfAborted();
    const event = parseEvent(data);
    if (!event || ended) return invalid();
    if (event.type === "ping") continue;
    if (event.type === "error") {
      if (!record(event.error)) return invalid();
      throw new PlannerFailure(failure(0, event.error.type, event.error.details));
    }
    if (event.type === "message_start") {
      const message = event.message;
      if (
        usage ||
        !record(message) ||
        message.role !== "assistant" ||
        message.model !== call.model ||
        !Array.isArray(message.content) ||
        message.content.length ||
        !record(message.usage) ||
        message.stop_reason != null
      )
        return invalid();
      usage = message.usage;
      continue;
    }
    if (!usage) return invalid();
    switch (event.type) {
      case "content_block_start": {
        const part = event.content_block;
        if (finishing || block || event.index !== index || !record(part) || sawText)
          return invalid();
        if (part.type === "text" && part.text === "") {
          block = "text";
          sawText = true;
        } else if (part.type === "thinking" || part.type === "redacted_thinking") block = part.type;
        else return invalid();
        break;
      }
      case "content_block_delta": {
        const delta = event.delta;
        if (!block || event.index !== index || !record(delta)) return invalid();
        if (block === "text" && delta.type === "text_delta" && typeof delta.text === "string") {
          text += delta.text;
          if (text.length > LIVE_AGENT_MAX_TURN_TEXT) throw new PlannerFailure("stream_too_large");
        } else if (
          block !== "thinking" ||
          !(
            (delta.type === "thinking_delta" && typeof delta.thinking === "string") ||
            (delta.type === "signature_delta" && typeof delta.signature === "string")
          )
        )
          return invalid();
        break;
      }
      case "content_block_stop":
        if (!block || event.index !== index) return invalid();
        block = null;
        index++;
        break;
      case "message_delta": {
        if (
          block ||
          !record(event.delta) ||
          (event.delta.model !== undefined && event.delta.model !== call.model)
        )
          return invalid();
        finishing = true;
        const stop = event.delta.stop_reason;
        if (stop != null) {
          if (reason !== null || typeof stop !== "string") return invalid();
          reason = stop;
        }
        if (event.usage !== undefined) {
          if (!record(event.usage)) return invalid();
          for (const counter of [
            "input_tokens",
            "output_tokens",
            "cache_read_input_tokens",
            "cache_creation_input_tokens",
          ]) {
            if (
              event.usage[counter] !== undefined &&
              count(event.usage[counter]) < count(usage[counter] ?? 0)
            )
              return invalid();
          }
          if (event.usage.output_tokens !== undefined) finalUsage = true;
          usage = { ...usage, ...event.usage };
        }
        break;
      }
      case "message_stop":
        if (!reason || block) return invalid();
        ended = true;
        break;
      default:
        return invalid();
    }
  }
  signal.throwIfAborted();
  if (!ended || !usage || !reason) return invalid();
  if (!finalUsage) {
    yield { type: "end", reason: "refused", code: "provider_bad_output" };
    return;
  }
  const reported = usageOf(call.model, usage);
  yield reported;
  if (reason === "refusal") {
    yield { type: "end", reason: "refused", code: "provider_bad_output" };
  } else if (reason === "max_tokens" || reason === "model_context_window_exceeded") {
    yield { type: "end", reason: "length" };
  } else if (
    reason !== "end_turn" ||
    !text.trim() ||
    !validLines(text, call) ||
    reported.outputTokens === 0 ||
    reported.outputTokens > call.maxOutputTokens
  ) {
    yield { type: "end", reason: "error", code: "provider_bad_output" };
  } else {
    signal.throwIfAborted();
    yield { type: "text", text };
    yield { type: "end", reason: "stop" };
  }
}

export function anthropicMessages(key: Key, send: typeof fetch): PlannerAdapter {
  return (call) =>
    guarded(call.signal, async function* (signal) {
      if (!isAnthropicApiKey(Redacted.value(key))) throw new PlannerFailure("provider_auth");
      if (!anthropicPrices(call.model)) throw new PlannerFailure("provider_model");
      signal.throwIfAborted();
      const url = endpoint + "messages";
      const response = await send(url, {
        method: "POST",
        headers: {
          ...headers(key),
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify(messageBody(call)),
        redirect: "error",
        credentials: "omit",
        signal,
      });
      if (!replyAt(response, url)) {
        await discard(response);
        throw new PlannerFailure("provider_unavailable");
      }
      if (!response.ok) throw new PlannerFailure(await httpFailure(response));
      if (
        !response.body ||
        !/^text\/event-stream(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")
      ) {
        await discard(response);
        return invalid();
      }
      yield { type: "headers" };
      yield* events(response.body, call, signal);
    });
}
