/**
 * Connection reads metadata only. Vision makes one planner request with a synthetic picture.
 * An upstream error body, key label or model's answer never goes back to the settings page.
 */
import {
  compatibleRouteId,
  isLocalBaseUrl,
  isOllamaCloudModel,
  LIVE_AGENT_ROUTE_MODELS_MAX,
  type LiveAgentConnectionCode,
  type LiveAgentConnectionResult,
  type LiveAgentRouteCheckRequest,
  type LiveAgentRouteModel,
  type LiveAgentVisionCode,
} from "@specweave-studio/shared/liveAgent/modelRoutes";
import { parseConfigPatch } from "@specweave-studio/shared/liveAgent/protocol";
import * as Redacted from "effect/Redacted";

import { readBoundedJson } from "../studioFleet.ts";
import { openaiCompatible } from "./adapters/openaiCompatible.ts";
import { VISION_PROBES } from "./visionProbes.ts";

type Target = Pick<LiveAgentRouteCheckRequest, "baseUrl" | "model">;
type Key = Redacted.Redacted<string> | null;

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const perMillion = (value: unknown) => {
  if (typeof value !== "string" || value.trim() === "") return null;
  // Keep the conversion from rendering a price like 0.4 as 0.39999999999999997.
  const usd = Number((Number(value) * 1_000_000).toPrecision(15));
  return Number.isFinite(usd) && usd >= 0 && usd <= 1000 ? usd : null;
};

function listedModel(
  item: unknown,
  key: Key,
  route: ReturnType<typeof compatibleRouteId>,
): LiveAgentRouteModel | null {
  if (!record(item)) return null;
  const { id, architecture, pricing } = item;
  if (typeof id !== "string" || !id || !parseConfigPatch({ model: id })) return null;
  // A compatible server controls the model ids. Do not pass back a reflected key.
  if (key !== null && id.includes(Redacted.value(key))) return null;
  if (route === "ollama" && isOllamaCloudModel(id)) return null;
  const inputs = record(architecture) ? architecture.input_modalities : null;
  const vision = Array.isArray(inputs) ? inputs.includes("image") : null;
  // Only OpenRouter documents these as USD per token. Custom servers use the person's prices.
  if (route === "openrouter" && record(pricing)) {
    const inputPerM = perMillion(pricing.prompt);
    const outputPerM = perMillion(pricing.completion);
    if (inputPerM !== null && outputPerM !== null)
      return { id, vision, prices: { inputPerM, outputPerM } };
  }
  return { id, vision, prices: null };
}

export async function checkConnection(
  { baseUrl, model }: Target,
  key: Key,
  send: typeof fetch,
  signal: AbortSignal,
  allowed: (id: string) => boolean = () => true,
): Promise<LiveAgentConnectionResult> {
  const result = (
    code: LiveAgentConnectionCode,
    models: LiveAgentRouteModel[] = [],
  ): LiveAgentConnectionResult => ({ check: "connection", code, models });
  if (key === null && !isLocalBaseUrl(baseUrl)) return result("key_missing");
  const route = compatibleRouteId(baseUrl);
  const base = baseUrl.replace(/\/+$/, "");
  // OpenRouter publishes a public catalog, so listing a model says nothing about the key.
  const paths = route === "openrouter" ? ["key", "models"] : ["models"];
  for (const path of paths) {
    const response = await send(`${base}/${path}`, {
      method: "GET",
      headers: {
        Accept: "application/json",
        ...(key === null ? {} : { Authorization: `Bearer ${Redacted.value(key)}` }),
      },
      redirect: "error",
      credentials: "omit",
      signal,
    }).catch(() => null);
    if (response === null) return result("unreachable");
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 401 || response.status === 403)
        return result(key === null ? "key_missing" : "key_rejected");
      if (response.status === 408 || response.status === 504) return result("timeout");
      return result(response.status === 404 ? "not_compatible" : "unreachable");
    }
    const reply = await readBoundedJson(
      response,
      path === "key" ? 64 * 1024 : 4 * 1024 * 1024,
    ).catch(async () => {
      await response.body?.cancel().catch(() => undefined);
      return null;
    });
    if (!record(reply)) return result("not_compatible");
    if (path === "key") {
      if (!record(reply.data)) return result("not_compatible");
      continue;
    }
    if (!Array.isArray(reply.data)) return result("not_compatible");
    if (
      reply.data.length &&
      !reply.data.some((item) => record(item) && typeof item.id === "string")
    )
      return result("not_compatible");
    const candidates = new Map<string, LiveAgentRouteModel>();
    for (const item of reply.data) {
      const entry = listedModel(item, key, route);
      if (entry && allowed(entry.id)) candidates.set(entry.id, entry);
    }
    // A named model must still be selectable in a catalog larger than the response cap.
    const rank = (entry: LiveAgentRouteModel) =>
      entry.id === model ? 0 : entry.vision === true ? 1 : entry.vision === null ? 2 : 3;
    const models = [...candidates.values()]
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, LIVE_AGENT_ROUTE_MODELS_MAX);
    return result(model === "" ? "listed" : candidates.has(model) ? "ok" : "model_missing", models);
  }
  return result("not_compatible");
}

export async function checkVision(
  { baseUrl, model }: Target,
  key: Key,
  send: typeof fetch,
  signal: AbortSignal,
  probe: (typeof VISION_PROBES)[number] = VISION_PROBES[0],
): Promise<LiveAgentVisionCode> {
  if (key === null && !isLocalBaseUrl(baseUrl)) return "key_missing";
  if (compatibleRouteId(baseUrl) === "ollama" && isOllamaCloudModel(model)) return "rejected";
  let rejected = false;
  const planner = openaiCompatible(baseUrl, key, async (input, init) => {
    const response = await send(input, init);
    rejected = [400, 404, 415, 422].includes(response.status);
    return response;
  });
  let answer = "";
  for await (const event of planner({
    model,
    system: "Read the picture. Reply with the digits only.",
    context: "What number is printed in this picture?",
    jpeg: probe.jpeg,
    maxOutputTokens: 128,
    signal,
  })) {
    if (event.type === "text") {
      answer += event.text;
      if (answer.length > 1024) return "bad_output";
    }
    if (event.type !== "end") continue;
    if (event.reason === "stop") return answer.trim() === probe.answer ? "ok" : "wrong_answer";
    if (rejected) return "rejected";
    if (event.code === "provider_auth") return key === null ? "key_missing" : "key_rejected";
    if (event.code === "provider_rate_limited") return "rate_limited";
    if (event.code === "provider_timeout") return "timeout";
    if (event.reason !== "error" || event.code === "provider_bad_output") return "bad_output";
    return "unreachable";
  }
  return "unreachable";
}
