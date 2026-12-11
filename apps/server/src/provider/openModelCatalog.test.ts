import { describe, expect, it } from "vite-plus/test";

import { listOpenModels } from "./openModelCatalog.ts";

const KEY = "sk-test-secret-key-123";

interface Call {
  readonly url: string;
  readonly authorization: string | undefined;
}

type Responder = (url: string) => Response | Error;

/** A fetch that answers from a table and records what was asked. */
function fakeFetch(respond: Responder) {
  const calls: Array<Call> = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, authorization: headers.authorization });
    const reply = respond(url);
    if (reply instanceof Error) throw reply;
    return reply;
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const openRouterModels = {
  data: [
    {
      id: "vendor/alpha",
      name: "Alpha",
      context_length: 200_000,
      pricing: { prompt: "0.000003", completion: "0.0000150" },
      architecture: { output_modalities: ["text"] },
      supported_parameters: ["tools", "temperature"],
    },
    {
      id: "z-ai/glm-5.4",
      name: "GLM 5.4",
      context_length: 128_000,
      pricing: { prompt: "0.0000006", completion: "0.0000022" },
      architecture: { output_modalities: ["text"] },
      supported_parameters: ["tools"],
    },
    {
      id: "vendor/painter",
      name: "Painter",
      architecture: { output_modalities: ["image"] },
    },
    {
      id: "vendor/no-tools",
      name: "No Tools",
      architecture: { output_modalities: ["text"] },
      supported_parameters: ["temperature"],
    },
  ],
};

describe("listOpenModels", () => {
  it("lists OpenRouter's text models with tools, preferred first, with context and price", async () => {
    const { fetch, calls } = fakeFetch((url) =>
      url.endsWith("/key") ? json({ data: {} }) : json(openRouterModels),
    );
    const result = await listOpenModels({ presetId: "openrouter", key: ` ${KEY} ` }, { fetch });
    expect(result.source).toBe("live");
    expect(result.keyStatus).toBe("valid");
    expect(result.models).toEqual([
      {
        id: "z-ai/glm-5.4",
        name: "GLM 5.4",
        contextLength: 128_000,
        inputPricePerMillion: 0.6,
        outputPricePerMillion: 2.2,
      },
      {
        id: "vendor/alpha",
        name: "Alpha",
        contextLength: 200_000,
        inputPricePerMillion: 3,
        outputPricePerMillion: 15,
      },
    ]);
    expect(calls.map((call) => call.authorization)).toEqual([`Bearer ${KEY}`, `Bearer ${KEY}`]);
  });

  it("keeps OpenRouter models whose reply leaves out modality and parameters", async () => {
    const { fetch } = fakeFetch(() => json({ data: [{ id: "vendor/plain" }] }));
    const result = await listOpenModels({ presetId: "openrouter" }, { fetch });
    expect(result.source).toBe("live");
    expect(result.models.map((model) => model.id)).toEqual(["vendor/plain"]);
  });

  it("falls back to the known models when a vendor's list holds nothing readable", async () => {
    const { fetch } = fakeFetch(() => json({ data: [] }));
    const result = await listOpenModels({ presetId: "deepseek", key: KEY }, { fetch });
    expect(result).toMatchObject({ source: "bundled", keyStatus: "valid" });
    expect(result.models.map((model) => model.id)).toContain("deepseek-flash");
  });

  it("marks a refused OpenRouter key invalid and shows the bundled list", async () => {
    const { fetch } = fakeFetch((url) =>
      url.endsWith("/key") ? json({ error: "no" }, 401) : json(openRouterModels),
    );
    const result = await listOpenModels({ presetId: "openrouter", key: KEY }, { fetch });
    expect(result.source).toBe("bundled");
    expect(result.keyStatus).toBe("invalid");
    expect(result.models.map((model) => model.id)).toContain("z-ai/glm-5.4");
    expect(result.models.map((model) => model.id)).not.toContain("vendor/alpha");
  });

  it("does not call a key invalid when only OpenRouter's public list refuses", async () => {
    const { fetch } = fakeFetch((url) =>
      url.endsWith("/key") ? json({ data: {} }) : json({ error: "no" }, 401),
    );
    const checked = await listOpenModels({ presetId: "openrouter", key: KEY }, { fetch });
    expect(checked).toMatchObject({ source: "bundled", keyStatus: "valid" });
    const unkeyed = await listOpenModels({ presetId: "openrouter" }, { fetch });
    expect(unkeyed).toMatchObject({ source: "bundled", keyStatus: "unverified" });
  });

  it("lists OpenRouter without a key but does not vouch for one", async () => {
    const { fetch, calls } = fakeFetch(() => json(openRouterModels));
    const result = await listOpenModels({ presetId: "openrouter" }, { fetch });
    expect(result).toMatchObject({ source: "live", keyStatus: "unverified" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.authorization).toBeUndefined();
  });

  it("marks a DeepSeek key invalid on 401 and falls back to the known models", async () => {
    const { fetch } = fakeFetch(() => json({ error: { message: `bad key ${KEY}` } }, 401));
    const result = await listOpenModels({ presetId: "deepseek", key: KEY }, { fetch });
    expect(result.source).toBe("bundled");
    expect(result.keyStatus).toBe("invalid");
    expect(result.models.map((model) => model.id)).toEqual(["deepseek-flash", "deepseek-v4-pro"]);
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("lists DeepSeek live with the guide's default first", async () => {
    const { fetch, calls } = fakeFetch(() =>
      json({ data: [{ id: "deepseek-v4-pro" }, { id: "deepseek-flash", context_window: 1e6 }] }),
    );
    const result = await listOpenModels({ presetId: "deepseek", key: KEY }, { fetch });
    expect(result).toMatchObject({ source: "live", keyStatus: "valid" });
    expect(result.models).toEqual([
      { id: "deepseek-flash", contextLength: 1e6 },
      { id: "deepseek-v4-pro" },
    ]);
    expect(calls[0]?.url).toBe("https://api.deepseek.com/models");
  });

  it("shows Kimi's known models when the network fails, without the key in the message", async () => {
    const { fetch } = fakeFetch(() => new TypeError(`fetch failed for ${KEY}`));
    const result = await listOpenModels({ presetId: "kimi", key: KEY }, { fetch });
    expect(result.source).toBe("bundled");
    expect(result.keyStatus).toBe("unverified");
    expect(result.models.map((model) => model.id)).toContain("kimi-k3");
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("asks no vendor for a keyed preset without a key", async () => {
    const { fetch, calls } = fakeFetch(() => json({ data: [] }));
    const result = await listOpenModels({ presetId: "kimi", key: "  " }, { fetch });
    expect(result).toMatchObject({ source: "bundled", keyStatus: "unverified" });
    expect(calls).toHaveLength(0);
  });

  it("gives Z.ai's known models without asking Z.ai", async () => {
    const { fetch, calls } = fakeFetch(() => json({}, 401));
    const result = await listOpenModels({ presetId: "zai", key: KEY }, { fetch });
    expect(calls).toHaveLength(0);
    expect(result.source).toBe("bundled");
    expect(result.keyStatus).toBe("unverified");
    expect(result.models[0]?.id).toBe("glm-5.4");
  });

  it("lists Ollama's tags at the address the person typed", async () => {
    const { fetch, calls } = fakeFetch(() =>
      json({ models: [{ name: "qwen3-coder:30b" }, { name: "llama4" }] }),
    );
    const result = await listOpenModels(
      { presetId: "ollama", baseUrl: " http://127.0.0.1:11500/ " },
      { fetch },
    );
    expect(calls.map((call) => call.url)).toEqual(["http://127.0.0.1:11500/api/tags"]);
    expect(result.source).toBe("live");
    expect(result.models).toEqual([
      { id: "qwen3-coder:30b", name: "qwen3-coder:30b" },
      { id: "llama4", name: "llama4" },
    ]);
  });

  it("says a local runtime did not answer, with no models", async () => {
    const { fetch } = fakeFetch(() => new TypeError("connect ECONNREFUSED"));
    const result = await listOpenModels({ presetId: "ollama" }, { fetch });
    expect(result.source).toBe("bundled");
    expect(result.models).toEqual([]);
  });

  it("reads LM Studio's v0 list, and falls back to its OpenAI list", async () => {
    const v0 = fakeFetch(() =>
      json({
        data: [
          { id: "qwen3-coder-30b", type: "llm", max_context_length: 32_768 },
          { id: "nomic-embed", type: "embeddings" },
        ],
      }),
    );
    const fromV0 = await listOpenModels({ presetId: "lmstudio" }, { fetch: v0.fetch });
    expect(fromV0.models).toEqual([{ id: "qwen3-coder-30b", contextLength: 32_768 }]);
    expect(v0.calls.map((call) => call.url)).toEqual(["http://localhost:1234/api/v0/models"]);

    const v1 = fakeFetch((url) =>
      url.includes("/api/v0/") ? json({}, 404) : json({ data: [{ id: "gemma-4" }] }),
    );
    const fromV1 = await listOpenModels({ presetId: "lmstudio" }, { fetch: v1.fetch });
    expect(fromV1.source).toBe("live");
    expect(fromV1.models).toEqual([{ id: "gemma-4" }]);
    expect(v1.calls.map((call) => call.url)).toEqual([
      "http://localhost:1234/api/v0/models",
      "http://localhost:1234/v1/models",
    ]);
  });

  it("never sends a key to an address the client chose", async () => {
    const { fetch, calls } = fakeFetch(() => json({ data: [] }));
    await listOpenModels(
      { presetId: "deepseek", key: KEY, baseUrl: "http://attacker.example" },
      { fetch },
    );
    expect(calls.map((call) => call.url)).toEqual(["https://api.deepseek.com/models"]);
  });

  it("answers an unknown vendor with an empty list", async () => {
    const result = await listOpenModels({ presetId: "nobody" });
    expect(result).toMatchObject({ source: "bundled", models: [] });
    expect(result.message).toBeDefined();
  });
});
