/**
 * An OpenAI-compatible server as a streaming planner (OpenRouter, Ollama, LM Studio and similar):
 * `POST <baseUrl>/chat/completions` with `stream: true`, the screenshot as an in-memory data URL.
 * The key is optional for a loopback server. Redirects are refused, so the reviewed origin is the
 * only one that receives the screen.
 */
import * as Redacted from "effect/Redacted";

import {
  finiteCount,
  guarded,
  parseEvent,
  PlannerFailure,
  sseData,
  statusCode,
  type PlannerCall,
  type PlannerEvent,
} from "./stream.ts";

export function chatCompletionsUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
}

export function chatBody(call: PlannerCall) {
  return {
    model: call.model,
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: call.maxOutputTokens,
    messages: [
      { role: "system", content: call.system },
      {
        role: "user",
        content: [
          { type: "text", text: call.context },
          ...(call.jpeg === undefined
            ? []
            : [{ type: "image_url", image_url: { url: `data:image/jpeg;base64,${call.jpeg}` } }]),
        ],
      },
    ],
  };
}

type Finish = "stop" | "length" | "refused";

const finishOf = (value: unknown): Finish | null | "bad" => {
  if (value === null || value === undefined) return null;
  if (value === "stop") return "stop";
  if (value === "length") return "length";
  if (value === "content_filter" || value === "tool_calls" || value === "function_call")
    return "refused";
  return "bad";
};

/**
 * The events of one chat-completions stream, already parsed from SSE. After the finish reason only
 * usage may follow: more text or a different finish reason is malformed, so a `length` can never
 * turn into a clean `stop`.
 */
export async function* chatEvents(datas: AsyncIterable<string>): AsyncGenerator<PlannerEvent> {
  let finish: Finish | null = null;
  let usage: PlannerEvent | null = null;
  const end = function* (): Generator<PlannerEvent> {
    if (usage) yield usage;
    if (finish === "refused") yield { type: "end", reason: "refused", code: "provider_bad_output" };
    else if (finish === null) yield { type: "end", reason: "error", code: "provider_unavailable" };
    else yield { type: "end", reason: finish };
  };
  for await (const data of datas) {
    if (data.trim() === "[DONE]") {
      yield* end();
      return;
    }
    const chunk = parseEvent(data);
    if (chunk === null) throw new PlannerFailure("provider_bad_output");
    if (chunk.error !== undefined) {
      yield { type: "end", reason: "error", code: "provider_unavailable" };
      return;
    }
    if (chunk.usage !== undefined && chunk.usage !== null) {
      const raw = chunk.usage as { prompt_tokens?: unknown; completion_tokens?: unknown };
      const input = finiteCount(raw.prompt_tokens);
      const output = finiteCount(raw.completion_tokens);
      if (input !== null && output !== null)
        usage = { type: "usage", inputTokens: input, outputTokens: output };
    }
    const choices = chunk.choices;
    if (choices === undefined || (Array.isArray(choices) && choices.length === 0)) continue;
    if (!Array.isArray(choices) || choices.length !== 1)
      throw new PlannerFailure("provider_bad_output");
    const choice = choices[0] as { delta?: unknown; finish_reason?: unknown } | null;
    if (choice === null || typeof choice !== "object")
      throw new PlannerFailure("provider_bad_output");
    const delta = (choice.delta ?? {}) as {
      content?: unknown;
      tool_calls?: unknown;
      function_call?: unknown;
      refusal?: unknown;
    };
    if (
      (delta.tool_calls !== undefined && delta.tool_calls !== null) ||
      (delta.function_call !== undefined && delta.function_call !== null) ||
      (typeof delta.refusal === "string" && delta.refusal !== "")
    ) {
      finish = "refused";
      yield* end();
      return;
    }
    if (delta.content !== undefined && delta.content !== null) {
      if (typeof delta.content !== "string") throw new PlannerFailure("provider_bad_output");
      if (delta.content !== "") {
        if (finish !== null) throw new PlannerFailure("provider_bad_output");
        yield { type: "text", text: delta.content };
      }
    }
    const reason = finishOf(choice.finish_reason);
    if (reason === "bad") throw new PlannerFailure("provider_bad_output");
    if (reason !== null) {
      if (finish !== null && finish !== reason) throw new PlannerFailure("provider_bad_output");
      finish = reason;
    }
  }
  // Some servers close after the finish reason without `[DONE]`; others close mid-answer.
  yield* end();
}

export function openaiCompatible(
  baseUrl: string,
  key: Redacted.Redacted<string> | null,
  send: typeof fetch,
) {
  const url = chatCompletionsUrl(baseUrl);
  return (call: PlannerCall): AsyncIterable<PlannerEvent> =>
    guarded(call.signal, async function* (signal) {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      };
      if (key !== null) headers.Authorization = `Bearer ${Redacted.value(key)}`;
      const response = await send(url, {
        method: "POST",
        headers,
        body: JSON.stringify(chatBody(call)),
        redirect: "error",
        credentials: "omit",
        signal,
      });
      if (!response.ok || response.body === null) {
        await response.body?.cancel().catch(() => undefined);
        throw new PlannerFailure(statusCode(response.status));
      }
      yield { type: "headers" };
      yield* chatEvents(sseData(response.body));
    });
}
