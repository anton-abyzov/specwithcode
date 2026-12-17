/**
 * The OpenAI Responses API as a streaming planner: `POST /v1/responses` with `stream: true`, the
 * system text and one user message holding the context and the screenshot as an in-memory data URL.
 * Nothing is stored at OpenAI (`store: false`) and no tools are offered.
 */
import * as Redacted from "effect/Redacted";
import { readBoundedJson } from "../../studioFleet.ts";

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

export const OPENAI_RESPONSES_URL = "https://api.openai.com/v1/responses";

export function responsesBody(call: PlannerCall) {
  return {
    model: call.model,
    stream: true,
    store: false,
    max_output_tokens: call.maxOutputTokens,
    ...(call.reasoningEffort === undefined ? {} : { reasoning: { effort: call.reasoningEffort } }),
    input: [
      { role: "system", content: [{ type: "input_text", text: call.system }] },
      {
        role: "user",
        content: [
          { type: "input_text", text: call.context },
          ...(call.jpeg === undefined
            ? []
            : [
                {
                  type: "input_image",
                  image_url: `data:image/jpeg;base64,${call.jpeg}`,
                  detail: "high",
                },
              ]),
        ],
      },
    ],
  };
}

const usageOf = (response: unknown): PlannerEvent | null => {
  if (response === null || typeof response !== "object") return null;
  const usage = (response as { usage?: unknown }).usage;
  if (usage === null || typeof usage !== "object") return null;
  const input = finiteCount((usage as { input_tokens?: unknown }).input_tokens);
  const output = finiteCount((usage as { output_tokens?: unknown }).output_tokens);
  return input === null || output === null
    ? null
    : { type: "usage", inputTokens: input, outputTokens: output };
};

/** The events of one Responses stream, already parsed from SSE. Exported for the adapter tests. */
export async function* responsesEvents(datas: AsyncIterable<string>): AsyncGenerator<PlannerEvent> {
  for await (const data of datas) {
    const event = parseEvent(data);
    if (event === null || typeof event.type !== "string")
      throw new PlannerFailure("provider_bad_output");
    switch (event.type) {
      case "response.output_text.delta":
        if (typeof event.delta !== "string") throw new PlannerFailure("provider_bad_output");
        if (event.delta !== "") yield { type: "text", text: event.delta };
        break;
      case "response.refusal.delta":
        yield { type: "end", reason: "refused", code: "provider_bad_output" };
        return;
      case "response.completed": {
        // Only a whole terminal event ends cleanly: it carries the response and a status that
        // says completed. Anything less may be a cut answer.
        const response = event.response as { status?: unknown } | null | undefined;
        if (
          response === null ||
          typeof response !== "object" ||
          Array.isArray(response) ||
          response.status !== "completed"
        )
          throw new PlannerFailure("provider_bad_output");
        const usage = usageOf(event.response);
        if (usage) yield usage;
        yield { type: "end", reason: "stop" };
        return;
      }
      case "response.incomplete": {
        const usage = usageOf(event.response);
        if (usage) yield usage;
        const response = event.response as { incomplete_details?: { reason?: unknown } } | null;
        const why = response?.incomplete_details?.reason;
        yield why === "max_output_tokens"
          ? { type: "end", reason: "length" }
          : why === "content_filter"
            ? { type: "end", reason: "refused", code: "provider_bad_output" }
            : { type: "end", reason: "error", code: "provider_bad_output" };
        return;
      }
      case "response.failed":
      case "error":
        yield { type: "end", reason: "error", code: "provider_unavailable" };
        return;
      default:
        break;
    }
  }
  // The connection closed without a terminal event: the text so far is not a whole answer.
  yield { type: "end", reason: "error", code: "provider_unavailable" };
}

/** Explicit metadata request only. Never send a frame, user text, or a compatible endpoint key. */
/** The model ids the key may use; `key_rejected` when OpenAI refuses the key; null otherwise. */
export async function openaiModelIds(
  key: Redacted.Redacted<string>,
  send: typeof fetch,
  signal: AbortSignal,
): Promise<Set<string> | "key_rejected" | null> {
  const response = await send("https://api.openai.com/v1/models", {
    method: "GET",
    headers: { Authorization: `Bearer ${Redacted.value(key)}`, Accept: "application/json" },
    redirect: "error",
    credentials: "omit",
    signal,
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    // The provider's own words never pass: a rejected key is one fixed word.
    return response.status === 401 || response.status === 403 ? ("key_rejected" as const) : null;
  }
  const data = await readBoundedJson(response, 512 * 1024);
  if (!data || typeof data !== "object" || !("data" in data) || !Array.isArray(data.data))
    return null;
  const ids = new Set<string>();
  for (const item of data.data) {
    if (typeof item?.id !== "string") return null;
    ids.add(item.id);
  }
  return ids;
}

export function openaiResponses(key: Redacted.Redacted<string>, send: typeof fetch) {
  return (call: PlannerCall): AsyncIterable<PlannerEvent> =>
    guarded(call.signal, async function* (signal) {
      const response = await send(OPENAI_RESPONSES_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${Redacted.value(key)}`,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify(responsesBody(call)),
        redirect: "error",
        credentials: "omit",
        signal,
      });
      if (!response.ok || response.body === null) {
        await response.body?.cancel().catch(() => undefined);
        throw new PlannerFailure(statusCode(response.status));
      }
      yield { type: "headers" };
      yield* responsesEvents(sseData(response.body));
    });
}
