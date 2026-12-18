// @effect-diagnostics nodeBuiltinImport:off -- a real loopback socket for the pinned transport.
import * as NodeHttp from "node:http";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  LIVE_AGENT_OLLAMA_BASE_URL,
  LIVE_AGENT_OPENROUTER_BASE_URL,
  LIVE_AGENT_ROUTE_MODELS_MAX,
} from "@specweave-studio/shared/liveAgent/modelRoutes";
import {
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_SHARE_SCREEN,
} from "@specweave-studio/shared/liveAgent/protocol";
import type { TeamRulesState } from "@specweave-studio/shared/teamRules";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { TeamRules } from "../teamRules/TeamRules.ts";
import { checkedFetch, pinnedConnect } from "./adapters/endpointAddress.ts";
import * as LiveAgentConfig from "./LiveAgentConfig.ts";
import * as LiveAgentModels from "./LiveAgentModels.ts";
import { checkConnection, checkVision } from "./LiveAgentRouteCheck.ts";
import * as LiveAgentSpend from "./LiveAgentSpend.ts";
import { VISION_PROBES } from "./visionProbes.ts";

const signal = new AbortController().signal;
const secret = "route-key-canary";
const key = Redacted.make(secret);
const model = "vendor/vision";
const target = { baseUrl: LIVE_AGENT_OPENROUTER_BASE_URL, model };

it("keeps an allowed model visible when a restricted catalog exceeds the response cap", async () => {
  const data = Array.from({ length: LIVE_AGENT_ROUTE_MODELS_MAX }, (_, i) => ({
    id: "hidden-" + i,
  }));
  const result = await checkConnection(
    { baseUrl: LIVE_AGENT_OLLAMA_BASE_URL, model: "" },
    null,
    async () => Response.json({ data: [...data, { id: model }] }),
    signal,
    (id) => id === model,
  );
  expect(result.models.map((entry) => entry.id)).toEqual([model]);
});

it("requires OpenRouter key verification, lists vision models with per-million prices and strips reflected keys", async () => {
  const calls: string[] = [];
  const send: typeof fetch = async (url, init) => {
    calls.push(String(url));
    expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${secret}`);
    if (String(url).endsWith("/key")) return Response.json({ data: { label: secret } });
    return Response.json({
      data: [
        { id: "text-only", architecture: { input_modalities: ["text"] } },
        { id: `leak/${secret}` },
        {
          id: model,
          architecture: { input_modalities: ["text", "image"] },
          pricing: { prompt: "0.0000004", completion: "0.0000025" },
        },
      ],
    });
  };
  const result = await checkConnection(target, key, send, signal);
  expect(calls).toEqual([
    "https://openrouter.ai/api/v1/key",
    "https://openrouter.ai/api/v1/models",
  ]);
  expect(result).toEqual({
    check: "connection",
    code: "ok",
    models: [
      { id: model, vision: true, prices: { inputPerM: 0.4, outputPerM: 2.5 } },
      { id: "text-only", vision: false, prices: null },
    ],
  });
  const rejected = await checkConnection(
    target,
    key,
    async () => Response.json({ error: secret }, { status: 401 }),
    signal,
  );
  expect(rejected).toEqual({ check: "connection", code: "key_rejected", models: [] });
});

const stream = (text: string, reason = "stop") =>
  new Response(
    `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: reason }] })}\n\ndata: [DONE]\n\n`,
  );

it("requires the number in a complete planner answer and distinguishes refusal from temporary failure", async () => {
  const probe = VISION_PROBES[0];
  const check = (response: Response) =>
    checkVision(target, key, async () => response, signal, probe);
  expect(await check(stream(probe.answer, "length"))).toBe("bad_output");
  expect(await check(stream(probe.answer + "0"))).toBe("wrong_answer");
  expect(await check(new Response(secret, { status: 422 }))).toBe("rejected");
  expect(await check(new Response(secret, { status: 429 }))).toBe("rate_limited");
  expect(await check(new Response(secret, { status: 402 }))).toBe("unreachable");
});

it.live(
  "reaches Ollama via a pinned loopback socket without a key and excludes its cloud models",
  () =>
    Effect.promise(async () => {
      const requests: string[] = [];
      const server = NodeHttp.createServer((req, res) => {
        requests.push(`${req.method} ${req.url} ${req.headers.authorization ?? "-"}`);
        res.end(JSON.stringify({ data: [{ id: "local:4b" }, { id: "remote:cloud" }] }));
      });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      try {
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("No loopback socket");
        const send = checkedFetch(
          true,
          async () => [],
          (addresses) => (input, init) => {
            // Never connect to a real installation. Move just the port to our private listener.
            const url = new URL(String(input));
            expect(url.origin).toBe("http://127.0.0.1:11434");
            url.port = String(address.port);
            return pinnedConnect(addresses)(url, init);
          },
        );
        const cloud = { baseUrl: LIVE_AGENT_OLLAMA_BASE_URL, model: "remote:cloud" };
        expect(await checkConnection(cloud, null, send, signal)).toEqual({
          check: "connection",
          code: "model_missing",
          models: [{ id: "local:4b", vision: null, prices: null }],
        });
        expect(await checkVision(cloud, null, send, signal)).toBe("rejected");
        expect(requests).toEqual(["GET /v1/models -"]);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }),
);

it.effect(
  "a draft cannot borrow another endpoint's key or erase a saved failure, which blocks grants across a restart",
  () => {
    const baseUrl = "https://example.org/v1";
    const check = { check: "vision", baseUrl, model } as const;
    const calls: Array<{ url: string; auth: string | null; body: string }> = [];
    let correct = true;
    const send: typeof fetch = async (url, init) => {
      const body = String(init?.body);
      calls.push({ url: String(url), auth: new Headers(init?.headers).get("Authorization"), body });
      const image = VISION_PROBES.find(({ jpeg }) =>
        body.includes(`data:image/jpeg;base64,${jpeg}`),
      );
      return stream(correct && image ? image.answer : "00000");
    };
    const rules = { state: { status: "none" } as TeamRulesState };
    const current = Effect.sync(() => rules.state);
    const layer = LiveAgentModels.layer.pipe(
      Layer.provideMerge(Layer.mergeAll(LiveAgentConfig.layer, LiveAgentSpend.layer)),
      Layer.provide(Layer.succeed(TeamRules, { current, forFolder: () => current })),
      Layer.provide(
        Layer.succeed(LiveAgentModels.LiveAgentResolve, async () => [
          { address: "8.8.8.8", family: 4 },
        ]),
      ),
      Layer.provide(Layer.succeed(LiveAgentModels.LiveAgentConnect, () => send)),
      Layer.provideMerge(ServerSecretStore.layer),
      Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "persi-route-" })),
      Layer.provideMerge(NodeServices.layer),
    );
    return Effect.gen(function* () {
      const store = yield* LiveAgentConfig.LiveAgentConfigStore;
      const models = yield* LiveAgentModels.LiveAgentModels;
      rules.state = { status: "hold", issues: ["check"] };
      expect(yield* models.routeCheck({ ...check, apiKey: secret })).toBe("rules_hold");
      expect(calls).toHaveLength(0);
      rules.state = { status: "none" };
      const draft = yield* models.routeCheck({ ...check, apiKey: secret });
      expect(draft).toMatchObject({ code: "ok", saved: { baseUrl, model, ok: true } });
      expect(JSON.stringify(draft)).not.toContain(secret);
      expect(calls[0]).toMatchObject({
        url: `${baseUrl}/chat/completions`,
        auth: `Bearer ${secret}`,
      });
      const payload = JSON.parse(calls[0]!.body);
      expect(payload).toMatchObject({
        model,
        stream: true,
        stream_options: { include_usage: true },
      });
      expect(payload.messages[1].content[1].type).toBe("image_url");
      expect(yield* store.read).toMatchObject({ enabled: false, hasKey: false });
      // A second draft can be tried before the person returns to the first one and saves it.
      expect(
        yield* models.routeCheck({ ...check, baseUrl: LIVE_AGENT_OLLAMA_BASE_URL }),
      ).toMatchObject({ code: "ok" });
      expect(calls[1]?.auth).toBeNull();
      const saved = yield* store.save({
        requireVision: true,
        provider: "openai-compatible",
        enabled: true,
        baseUrl,
        model,
        apiKey: secret,
        prices: { inputPerM: 1, outputPerM: 2 },
        decider: "planner",
        consent: {
          version: LIVE_AGENT_CONSENT_VERSION,
          share: LIVE_AGENT_SHARE_SCREEN,
          recipients: ["example.org"],
        },
      });
      expect(saved.visionCheck).toMatchObject({ baseUrl, model, ok: true });
      expect(saved).not.toHaveProperty("requireVision");
      const opened = yield* models.start("act");
      if (!opened.ok) throw new Error(opened.error);
      expect(yield* models.routeCheck({ ...check, baseUrl: `${baseUrl}/other` })).toMatchObject({
        code: "key_missing",
      });
      expect(calls).toHaveLength(2);
      correct = false;
      expect(yield* models.routeCheck(check)).toMatchObject({ code: "wrong_answer" });
      expect(calls[2]?.auth).toBe(`Bearer ${secret}`);
      expect(yield* models.check(opened.grant.session)).toEqual({
        ok: false,
        error: "grant_revoked",
      });
      correct = true;
      expect(yield* models.routeCheck({ ...check, model: "other" })).toMatchObject({ code: "ok" });
      expect(yield* models.status).toMatchObject({ ready: false, reason: "vision_failed" });
      expect(yield* models.start("act")).toEqual({ ok: false, error: "not_configured" });
      const config = yield* ServerConfig.ServerConfig;
      const file = (yield* Path.Path).join(config.stateDir, LiveAgentConfig.LIVE_AGENT_CONFIG_FILE);
      expect(yield* (yield* FileSystem.FileSystem).readFileString(file)).not.toContain(secret);
      const restarted = yield* Effect.service(LiveAgentConfig.LiveAgentConfigStore).pipe(
        Effect.provide(Layer.fresh(LiveAgentConfig.layer)),
      );
      const before = yield* restarted.read;
      expect(before.visionCheck).toMatchObject({ baseUrl, model, ok: false });
      // The successful check for "other" belonged to the previous process. Losing it must
      // preserve the original settings, consent, key and failed verdict.
      const rejected = yield* restarted
        .save({
          provider: "openai-compatible",
          baseUrl,
          model: "other",
          requireVision: true,
          apiKey: "replacement-canary",
          prices: { inputPerM: 3, outputPerM: 4 },
        })
        .pipe(Effect.result);
      expect(rejected).toMatchObject({ _tag: "Failure", failure: { reason: "invalid" } });
      expect(yield* restarted.read).toEqual(before);
      expect(Redacted.value((yield* restarted.apiKey(before))!)).toBe(secret);
      expect((yield* restarted.save({ model: "new" })).visionCheck).toBeUndefined();
    }).pipe(Effect.provide(layer));
  },
);
