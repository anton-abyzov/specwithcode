import { expect, it } from "vite-plus/test";
import {
  LIVE_AGENT_OLLAMA_BASE_URL,
  LIVE_AGENT_OPENROUTER_BASE_URL,
  isOllamaCloudModel,
  liveAgentRoute,
  parseRouteCheckRequest,
  parseRouteCheckResult,
  visionCheckFor,
} from "./modelRoutes.ts";
import { parseConfigPatch } from "./protocol.ts";

const provider = "openai-compatible";
const baseUrl = LIVE_AGENT_OLLAMA_BASE_URL;

it("keeps custom hosts distinct from the named destinations and local cloud models", () => {
  const route = (address: string) => liveAgentRoute({ provider, baseUrl: address });
  expect(route(LIVE_AGENT_OPENROUTER_BASE_URL)).toMatchObject({
    name: "OpenRouter",
    cost: "provider-billed",
  });
  expect(route("https://openrouter.ai.example.com/v1")).toMatchObject({
    id: "custom",
    recipient: "openrouter.ai.example.com",
  });
  expect(route("https://models.example.com:11434/v1").local).toBe(false);
  expect(route("http://[::1]:11434/v1")).toMatchObject({ id: "ollama", local: true });
  expect(route("http://localhost:1234/v1").id).toBe("custom");
  expect(isOllamaCloudModel("gpt-oss:120b-cloud")).toBe(true);
  expect(isOllamaCloudModel("model:cloud")).toBe(true);
  expect(isOllamaCloudModel("gemma3:4b")).toBe(false);
});

it("never accepts a client's own vision verdict or reuses one on a different target", () => {
  const visionCheck = { baseUrl, model: "example", ok: true, atMs: 100 };
  const config = { provider, baseUrl, model: "example", visionCheck } as const;
  expect(parseConfigPatch({ visionCheck })).toBeNull();
  const setup = { provider, baseUrl, model: "example", requireVision: true };
  expect(parseConfigPatch(setup)).toEqual(setup);
  expect(parseConfigPatch({ ...setup, requireVision: false })).toBeNull();
  expect(parseConfigPatch({ ...setup, visionCheck })).toBeNull();
  expect(visionCheckFor(config)).toEqual(visionCheck);
  expect(visionCheckFor({ ...config, model: "changed" })).toBeNull();
  expect(visionCheckFor({ ...config, baseUrl: baseUrl + "/other" })).toBeNull();
  expect(visionCheckFor({ ...config, provider: "openai" })).toBeNull();
});

it("refuses credentials in addresses and extra response fields before crossing the bridge", () => {
  const request = { check: "vision", model: "example", baseUrl };
  expect(
    parseRouteCheckRequest({ ...request, baseUrl: "https://example.com/v1?key=private" }),
  ).toBeNull();
  expect(
    parseRouteCheckResult({
      check: "connection",
      code: "ok",
      models: [{ id: "example", vision: true, prices: null, apiKey: "private" }],
    }),
  ).toBeNull();
});
