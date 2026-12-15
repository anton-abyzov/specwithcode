// @effect-diagnostics nodeBuiltinImport:off globalFetchInEffect:off globalFetch:off -- real loopback socket, fake provider fetch.
import * as NodeHttp from "node:http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { AuthAccessWriteScope, AuthOrchestrationOperateScope } from "@specweave-studio/contracts";
import { currentScreenShareHostProof } from "@specweave-studio/shared/desktopBootstrapToken";
import { DESKTOP_OWNER_PROOF_HEADER } from "@specweave-studio/shared/httpObservability";
import {
  LIVE_AGENT_ROUTES,
  parseStreamChunk,
  type LiveAgentStreamChunk,
} from "@specweave-studio/shared/liveAgent/protocol";
import { mergeRisk } from "@specweave-studio/shared/liveAgent/safetyRules";
import type { TeamRulesState } from "@specweave-studio/shared/teamRules";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as TestClock from "effect/testing/TestClock";

import { DESKTOP_OWNER_SUBJECT } from "../auth/deviceApprover.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import { TeamRules } from "../teamRules/TeamRules.ts";
import { CodexPlanClient, type CodexOpen } from "./adapters/codexPlan.ts";
import { openaiResponses } from "./adapters/openaiResponses.ts";
import { chatEvents } from "./adapters/openaiCompatible.ts";
import { sseData, type PlannerEvent } from "./adapters/stream.ts";
import { LiveAgentAsk, makeAsk, type AskPort } from "./LiveAgentAsk.ts";
import * as LiveAgentConfig from "./LiveAgentConfig.ts";
import * as LiveAgentDecider from "./LiveAgentDecider.ts";
import { routeLayer } from "./LiveAgentHttp.ts";
import * as LiveAgentModels from "./LiveAgentModels.ts";
import * as LiveAgentSpend from "./LiveAgentSpend.ts";

const secret = "live-agent-route-fixture";
const CANARY = "CANARY7f3a";
const utf8 = new TextEncoder();

// A fake provider -----------------------------------------------------------------------------

interface Upstream {
  readonly url: string;
  readonly body: string;
  readonly signal: AbortSignal;
  readonly push: (text: string) => void;
  readonly close: () => void;
}

function fakeProvider() {
  const calls: Upstream[] = [];
  let next: (call: Upstream) => void = () => undefined;
  let answer: "stream" | "hang" = "stream";
  let waiting: ((call: Upstream) => void)[] = [];
  const send: typeof fetch = async (input, init) => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (c) => (controller = c) });
    const call: Upstream = {
      url: String(input),
      body: String(init?.body),
      signal: init!.signal!,
      push: (text) => controller.enqueue(utf8.encode(text)),
      close: () => controller.close(),
    };
    init?.signal?.addEventListener("abort", () => controller.error(new Error("aborted")));
    calls.push(call);
    for (const resolve of waiting) resolve(call);
    waiting = [];
    next(call);
    if (answer === "hang")
      return new Promise<Response>((_, reject) =>
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
      );
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  };
  return {
    send,
    calls,
    /** Resolves with the next provider call; ask before making the request. */
    nextCall: () => {
      const arrival = new Promise<Upstream>((resolve) => waiting.push(resolve));
      return Effect.promise(() => arrival);
    },
    onCall: (handler: (call: Upstream) => void) => (next = handler),
    hang: () => (answer = "hang"),
  };
}

const delta = (text: string) =>
  `data: ${JSON.stringify({ type: "response.output_text.delta", delta: text })}\n\n`;
const completed = (input: number, output: number) =>
  `data: ${JSON.stringify({
    type: "response.completed",
    response: { usage: { input_tokens: input, output_tokens: output } },
  })}\n\n`;

// The routes on a real loopback socket -------------------------------------------------------

function harness(
  options: {
    readonly rules?: { state: TeamRulesState };
    readonly decisionModel?: {
      readonly provider: "off" | "openrouter" | "typesafe";
      readonly apiKey?: string;
    };
  } = {},
) {
  const provider = fakeProvider();
  const rules = options.rules ?? { state: { status: "none" } as TeamRulesState };
  const logs: string[] = [];
  const sends: string[] = [];
  const port: AskPort = {
    find: Effect.succeed({ projectId: "p" as never, threadId: "t" as never }),
    exists: (_target, key) => Effect.succeed(sends.includes(key)),
    send: (_target, key) =>
      Effect.sync(() => {
        sends.push(key);
        return true;
      }),
    observe: (_target, key) =>
      Effect.succeed(
        sends.includes(key)
          ? { state: "done" as const, text: "The March invoice\n\nis the **largest**." }
          : null,
      ),
  };
  const config = Layer.effect(
    ServerConfig.ServerConfig,
    Effect.map(ServerConfig.ServerConfig, (c) =>
      ServerConfig.make({ ...c, desktopBootstrapSecret: secret }),
    ),
  ).pipe(Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "persi-hands-" })));
  const services = Layer.mergeAll(
    LiveAgentDecider.layer,
    Layer.effect(LiveAgentAsk, makeAsk(port)),
  ).pipe(
    Layer.provideMerge(LiveAgentModels.layer),
    Layer.provideMerge(Layer.mergeAll(LiveAgentConfig.layer, LiveAgentSpend.layer)),
    Layer.provide(Layer.succeed(LiveAgentModels.LiveAgentFetch, provider.send)),
    Layer.provide(
      Layer.succeed(TeamRules, {
        current: Effect.sync(() => rules.state),
        forFolder: () => Effect.sync(() => rules.state),
      }),
    ),
  );
  const capture = Logger.make(({ message, fiber }) => {
    logs.push(
      JSON.stringify({ message, annotations: fiber.getRef(References.CurrentLogAnnotations) }),
    );
  });
  const socket = HttpRouter.serve(routeLayer, { disableListenLog: true, disableLogger: true }).pipe(
    Layer.provide(services),
    Layer.provideMerge(
      ServerSettings.layerTest({ decisionModel: options.decisionModel ?? { provider: "off" } }),
    ),
    Layer.provideMerge(EnvironmentAuth.layer),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(ServerSecretStore.layer),
    Layer.provideMerge(ServerEnvironment.layerIdentity),
    Layer.provideMerge(config),
    Layer.provideMerge(NodeServices.layer),
    Layer.provideMerge(
      NodeHttpServer.layer(() => NodeHttp.createServer(), { host: "127.0.0.1", port: 0 }),
    ),
    Layer.provide(Logger.layer([capture], { mergeWithExisting: false })),
  );

  const client = Effect.gen(function* () {
    const address = (yield* HttpServer.HttpServer).address;
    if (!("port" in address)) throw new Error("TCP fixture unavailable");
    const base = "http://127.0.0.1:" + address.port;
    const sessions = yield* SessionStore.SessionStore;
    const scopes = [AuthAccessWriteScope, AuthOrchestrationOperateScope];
    const owner = yield* sessions.issue({
      subject: DESKTOP_OWNER_SUBJECT,
      method: "bearer-access-token",
      client: { deviceType: "desktop" },
      scopes,
    });
    const readOnly = yield* sessions.issue({
      subject: DESKTOP_OWNER_SUBJECT,
      method: "bearer-access-token",
      client: { deviceType: "desktop" },
      scopes: [AuthAccessWriteScope],
    });
    const bearer = "Bearer " + owner.token;
    /** The main process's headers, with a proof for the current (test) time. */
    const mainNow = Effect.map(Clock.currentTimeMillis, (now) => ({
      authorization: bearer,
      [DESKTOP_OWNER_PROOF_HEADER]: currentScreenShareHostProof(secret, now),
    }));
    const main = yield* mainNow;
    const call = (
      method: string,
      path: string,
      body: unknown,
      headers: Record<string, string>,
      signal?: AbortSignal,
    ) =>
      fetch(base + path, {
        method,
        headers: { "content-type": "application/json", ...headers },
        ...(body === undefined
          ? {}
          : { body: typeof body === "string" ? body : JSON.stringify(body) }),
        ...(signal ? { signal } : {}),
      });
    const json = (method: string, path: string, body?: unknown) =>
      Effect.flatMap(mainNow, (headers) =>
        Effect.promise(async () => {
          const res = await call(method, path, body, headers);
          return { status: res.status, body: (await res.json()) as Record<string, unknown> };
        }),
      );
    return { call, json, main, readOnly: "Bearer " + readOnly.token };
  });
  return { provider, socket, client, logs, sends, rules };
}

const READY = {
  enabled: true,
  provider: "openai",
  model: "gpt-test",
  apiKey: `sk-${CANARY}-key`,
  prices: { inputPerM: 1, outputPerM: 1 },
  decider: "planner",
  consent: { recipients: ["OpenAI"], version: 1 },
} as const;

const turnBody = (session: string, task = "show me what matters here") => ({
  session,
  turn: 1,
  of: 6,
  mode: "guide",
  task,
  transcripts: [task],
  speculative: false,
  frame: { jpeg: "AAAA", width: 1280, height: 800, ageMs: 40 },
  cursor: null,
  app: { name: "Safari" },
  elements: [{ n: 1, role: "AXButton", name: `Send ${CANARY}`, x: 0, y: 0, w: 10, h: 10 }],
  history: [],
});

/** Reads NDJSON lines from a streamed response as they arrive. */
function lineReader(res: Response) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  return async (): Promise<LiveAgentStreamChunk | null> => {
    for (;;) {
      const index = buffer.indexOf("\n");
      if (index !== -1) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        return parseStreamChunk(line);
      }
      const { done, value } = await reader.read();
      if (done) return null;
      buffer += decoder.decode(value, { stream: true });
    }
  };
}

// Routes ------------------------------------------------------------------------------------

it.effect("refuses pages, other sessions and missing proof before reading any body", () => {
  const h = harness();
  return Effect.gen(function* () {
    const { call, main, readOnly } = yield* h.client;
    // Larger than the config cap: a refusal other than too_large proves the body was not read.
    const big = "X".repeat(9000);
    const status = (headers: Record<string, string>) =>
      Effect.promise(async () => {
        const res = await call("PUT", LIVE_AGENT_ROUTES.config, big, headers);
        return [res.status, await res.text(), res.headers.get("cache-control")] as const;
      });
    expect(yield* status({})).toEqual([401, '{"error":"unauthorized"}', "no-store"]);
    expect((yield* status({ ...main, cookie: "session=abc" }))[0]).toBe(403);
    expect((yield* status({ ...main, origin: "http://127.0.0.1:1" }))[0]).toBe(403);
    expect((yield* status({ authorization: main.authorization }))[0]).toBe(403);
    expect((yield* status({ ...main, authorization: readOnly }))[1]).toBe('{"error":"forbidden"}');
    expect((yield* status(main))[1]).toBe('{"error":"too_large"}');
  }).pipe(Effect.provide(h.socket));
});

it.effect(
  "keeps the key write-only, bumps the version and clears consent when recipients change",
  () => {
    const h = harness();
    return Effect.gen(function* () {
      const { json } = yield* h.client;
      const saved = yield* json("PUT", LIVE_AGENT_ROUTES.config, READY);
      expect(saved.status).toBe(200);
      expect(saved.body).toMatchObject({ version: 1, hasKey: true, consent: READY.consent });
      expect(JSON.stringify(saved.body)).not.toContain(CANARY);
      const read = yield* json("GET", LIVE_AGENT_ROUTES.config);
      expect(JSON.stringify(read.body)).not.toContain(CANARY);
      expect(read.body.hasKey).toBe(true);
      // The model changes what the recipient sees: consent is asked again.
      const changed = yield* json("PUT", LIVE_AGENT_ROUTES.config, { model: "gpt-other" });
      expect(changed.body).toMatchObject({ version: 2, consent: null, hasKey: true });
      const speak = yield* json("PUT", LIVE_AGENT_ROUTES.config, {
        consent: READY.consent,
      });
      expect((yield* json("PUT", LIVE_AGENT_ROUTES.config, { speak: false })).body).toMatchObject({
        version: 4,
        consent: READY.consent,
      });
      expect(speak.body.version).toBe(3);
      // A key is bound to its endpoint: another server never receives it.
      const moved = yield* json("PUT", LIVE_AGENT_ROUTES.config, {
        provider: "openai-compatible",
        baseUrl: "https://router.example/v1",
      });
      expect(moved.body).toMatchObject({ hasKey: false, consent: null });
      const cleared = yield* json("PUT", LIVE_AGENT_ROUTES.config, {
        provider: "openai",
        apiKey: "",
      });
      expect(cleared.body.hasKey).toBe(false);
      expect(
        (yield* json("PUT", LIVE_AGENT_ROUTES.config, { baseUrl: "https://a.example/v1?key=1" }))
          .status,
      ).toBe(400);
    }).pipe(Effect.provide(h.socket));
  },
);

it.effect("starts a session only when every gate passes, and a change ends the grant", () => {
  const rules = { state: { status: "none" } as TeamRulesState };
  const h = harness({ rules });
  return Effect.gen(function* () {
    const { json } = yield* h.client;
    const start = () =>
      Effect.map(json("POST", LIVE_AGENT_ROUTES.session, { action: "start", mode: "guide" }), (r) =>
        r.status === 200 ? "ok" : r.body.error,
      );
    expect(yield* start()).toBe("disabled");
    yield* json("PUT", LIVE_AGENT_ROUTES.config, { ...READY, apiKey: "", consent: null });
    expect(yield* start()).toBe("not_configured");
    yield* json("PUT", LIVE_AGENT_ROUTES.config, { apiKey: "sk-test-123" });
    expect(yield* start()).toBe("consent_required");
    yield* json("PUT", LIVE_AGENT_ROUTES.config, { consent: READY.consent });
    rules.state = { status: "hold", issues: ["broken"] };
    expect(yield* start()).toBe("rules_hold");
    rules.state = {
      status: "active",
      rules: { tools: { computerUse: false } },
      fingerprint: "f",
      warnings: [],
    } as unknown as TeamRulesState;
    expect(yield* start()).toBe("rules_hold");
    rules.state = {
      status: "active",
      rules: { ai: { providers: ["codex"] } },
      fingerprint: "f",
      warnings: [],
    } as unknown as TeamRulesState;
    expect(yield* start()).toBe("rules_hold");
    rules.state = { status: "none" };
    const granted = yield* json("POST", LIVE_AGENT_ROUTES.session, {
      action: "start",
      mode: "guide",
    });
    expect(granted.body).toMatchObject({
      provider: "openai",
      model: "gpt-test",
      recipients: ["OpenAI"],
    });
    const session = granted.body.session as string;
    const status = yield* json("GET", LIVE_AGENT_ROUTES.status);
    expect(status.body).toMatchObject({ ready: true, session });
    // A hold during the session revokes the grant at the next request.
    rules.state = { status: "hold", issues: ["broken"] };
    const held = yield* json("POST", LIVE_AGENT_ROUTES.turn, turnBody(session));
    expect(held).toEqual({ status: 403, body: { error: "rules_hold" } });
    rules.state = { status: "none" };
    expect((yield* json("POST", LIVE_AGENT_ROUTES.turn, turnBody(session))).body.error).toBe(
      "grant_revoked",
    );
    const again = (yield* json("POST", LIVE_AGENT_ROUTES.session, {
      action: "start",
      mode: "guide",
    })).body.session as string;
    yield* json("PUT", LIVE_AGENT_ROUTES.config, { speak: false });
    expect((yield* json("POST", LIVE_AGENT_ROUTES.turn, turnBody(again))).body.error).toBe(
      "grant_revoked",
    );
    const idle = (yield* json("POST", LIVE_AGENT_ROUTES.session, {
      action: "start",
      mode: "guide",
    })).body.session as string;
    yield* TestClock.adjust(LiveAgentModels.LIVE_AGENT_GRANT_IDLE_MS + 1);
    expect((yield* json("POST", LIVE_AGENT_ROUTES.turn, turnBody(idle))).body.error).toBe(
      "grant_expired",
    );
    expect(h.provider.calls).toHaveLength(0);
  }).pipe(Effect.provide(h.socket));
});

it.effect(
  "streams each line as it arrives, cancels the provider on disconnect and keeps the charge",
  () => {
    const h = harness();
    return Effect.gen(function* () {
      const { call, json, main } = yield* h.client;
      yield* json("PUT", LIVE_AGENT_ROUTES.config, READY);
      const session = (yield* json("POST", LIVE_AGENT_ROUTES.session, {
        action: "start",
        mode: "guide",
      })).body.session as string;
      const abort = new AbortController();
      const arrival = h.provider.nextCall();
      const pending = call("POST", LIVE_AGENT_ROUTES.turn, turnBody(session), main, abort.signal);
      const upstream = yield* arrival;
      const sent = JSON.parse(upstream.body);
      expect(sent).toMatchObject({ stream: true, store: false, max_output_tokens: 600 });
      expect(JSON.stringify(sent.input[1].content[1])).toContain("data:image/jpeg;base64,AAAA");
      expect(sent.input[1].content[0].text).toContain("<<<untrusted request");
      upstream.push(delta('point 10 20 "Send"\n'));
      const res = yield* Effect.promise(() => pending);
      expect(res.headers.get("content-type")).toBe("application/x-ndjson");
      expect(res.headers.get("cache-control")).toBe("no-store, no-transform");
      const next = lineReader(res);
      expect(yield* Effect.promise(next)).toMatchObject({ t: "timing" });
      // Line two is withheld: line one already reached the desktop.
      expect(yield* Effect.promise(next)).toEqual({ t: "text", v: 'point 10 20 "Send"\n' });
      const reserved = (yield* json("GET", LIVE_AGENT_ROUTES.status)).body.spentUsd as number;
      expect(reserved).toBeGreaterThan(0);
      const cancelled = new Promise<void>((resolve) =>
        upstream.signal.addEventListener("abort", () => resolve()),
      );
      abort.abort();
      yield* Effect.promise(() => cancelled);
      // No usage came back, so the whole reservation stays charged.
      expect((yield* json("GET", LIVE_AGENT_ROUTES.status)).body.spentUsd).toBe(reserved);
      // A finished turn commits what the provider reported.
      h.provider.onCall((second) => {
        second.push(delta("done\n"));
        second.push(completed(1_000_000, 0));
        second.close();
      });
      const whole = yield* Effect.promise(async () => {
        const r = await call("POST", LIVE_AGENT_ROUTES.turn, turnBody(session), main);
        return (await r.text()).trim().split("\n").map(parseStreamChunk);
      });
      expect(whole.slice(1)).toEqual([
        { t: "text", v: "done\n" },
        { t: "usage", inputTokens: 1_000_000, outputTokens: 0, costUsd: 1 },
        { t: "end", reason: "stop" },
      ]);
      expect((yield* json("GET", LIVE_AGENT_ROUTES.status)).body.spentUsd).toBeCloseTo(
        reserved + 1,
      );
      // Nothing the screen or the person said, and no key, reached a log line.
      expect(h.logs.length).toBeGreaterThan(0);
      expect(h.logs.join("\n")).not.toContain(CANARY);
    }).pipe(Effect.provide(h.socket));
  },
);

it.effect("refuses a turn whose worst case passes the session cap, with no provider call", () => {
  const h = harness();
  return Effect.gen(function* () {
    const { json } = yield* h.client;
    yield* json("PUT", LIVE_AGENT_ROUTES.config, {
      ...READY,
      capUsd: 0.1,
      prices: { inputPerM: 1000, outputPerM: 1000 },
    });
    const session = (yield* json("POST", LIVE_AGENT_ROUTES.session, {
      action: "start",
      mode: "guide",
    })).body.session as string;
    expect(yield* json("POST", LIVE_AGENT_ROUTES.turn, turnBody(session))).toEqual({
      status: 402,
      body: { error: "budget" },
    });
    expect(h.provider.calls).toHaveLength(0);
  }).pipe(Effect.provide(h.socket));
});

it.effect(
  "binds a risk score to its command and grants nothing for a late or malformed answer",
  () => {
    const h = harness();
    return Effect.gen(function* () {
      const { json } = yield* h.client;
      yield* json("PUT", LIVE_AGENT_ROUTES.config, READY);
      const session = (yield* json("POST", LIVE_AGENT_ROUTES.session, {
        action: "start",
        mode: "act",
      })).body.session as string;
      const decide = (answer: string) => {
        h.provider.onCall((upstream) => {
          upstream.push(delta(answer));
          upstream.push(completed(10, 5));
          upstream.close();
        });
        return Effect.map(
          json("POST", LIVE_AGENT_ROUTES.decide, {
            session,
            command: "press #3",
            target: { role: "AXButton", name: "Send" },
            app: "Mail",
            task: "reply to Anna",
          }),
          (r) => r.body,
        );
      };
      const allow = { verdict: "allow", reason: "ok" } as const;
      const below = yield* decide('{"score": 0.59}');
      expect(below).toEqual({ command: "press #3", score: 0.59 });
      expect(mergeRisk(allow, below.score as number).verdict).toBe("allow");
      const at = yield* decide('{"score":0.6}');
      expect(mergeRisk(allow, at.score as number).verdict).toBe("confirm");
      expect((yield* decide('Sure: {"score": 0.9}')).score).toBeNull();
      expect((yield* decide('{"score": 1.4}')).score).toBeNull();
      // A provider that never answers: 2.5 s later the answer is "no judgment".
      h.provider.onCall(() => undefined);
      h.provider.hang();
      const arrival = h.provider.nextCall();
      const late = yield* Effect.forkChild(decide("unused"));
      yield* arrival;
      yield* TestClock.adjust(2_500);
      expect(yield* Fiber.join(late)).toEqual({ command: "press #3", score: null });
    }).pipe(Effect.provide(h.socket));
  },
);

it.effect("queues a reviewed hand-off once per request id and answers in one spoken line", () => {
  const h = harness();
  return Effect.gen(function* () {
    const { json } = yield* h.client;
    yield* json("PUT", LIVE_AGENT_ROUTES.config, READY);
    const session = (yield* json("POST", LIVE_AGENT_ROUTES.session, {
      action: "start",
      mode: "guide",
    })).body.session as string;
    const body = { session, requestId: "req-00000001", text: "Compare my last three invoices" };
    expect((yield* json("POST", LIVE_AGENT_ROUTES.handoff, body)).body).toEqual({
      state: "queued",
    });
    expect((yield* json("POST", LIVE_AGENT_ROUTES.handoff, body)).body).toEqual({
      state: "queued",
    });
    expect(h.sends).toHaveLength(1);
    const answer = yield* json(
      "GET",
      `${LIVE_AGENT_ROUTES.handoff}?session=${session}&requestId=req-00000001`,
    );
    expect(answer.body).toEqual({ state: "done", answer: "The March invoice. is the largest." });
    expect(
      (yield* json("GET", `${LIVE_AGENT_ROUTES.handoff}?session=${session}&requestId=req-00000002`))
        .status,
    ).toBe(404);
  }).pipe(Effect.provide(h.socket));
});

// Adapters ----------------------------------------------------------------------------------

const bodyOf = (...parts: readonly Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });

async function collect(events: AsyncIterable<PlannerEvent>) {
  const out: PlannerEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

it("reads Responses events across split UTF-8 and ends a malformed stream with a fixed code", async () => {
  const bytes = utf8.encode(delta('type "café"\n') + completed(3, 2));
  const split = bytes.indexOf(0xc3) + 1;
  const send =
    (body: ReadableStream<Uint8Array>): typeof fetch =>
    async () =>
      new Response(body);
  const run = (body: ReadableStream<Uint8Array>) =>
    collect(
      openaiResponses(
        Redacted.make("sk-test"),
        send(body),
      )({
        model: "m",
        system: "s",
        context: "c",
        maxOutputTokens: 600,
        signal: new AbortController().signal,
      }),
    );
  expect(await run(bodyOf(bytes.slice(0, split), bytes.slice(split)))).toEqual([
    { type: "headers" },
    { type: "text", text: 'type "café"\n' },
    { type: "usage", inputTokens: 3, outputTokens: 2 },
    { type: "end", reason: "stop" },
  ]);
  expect(await run(bodyOf(utf8.encode(delta("click 1 2\n") + "data: {not json\n\n")))).toEqual([
    { type: "headers" },
    { type: "text", text: "click 1 2\n" },
    { type: "end", reason: "error", code: "provider_bad_output" },
  ]);
  // A cut connection is never a clean end.
  expect((await run(bodyOf(utf8.encode(delta("click 3 4"))))).at(-1)).toEqual({
    type: "end",
    reason: "error",
    code: "provider_unavailable",
  });
});

it("reads chat-completion streams with the usage chunk after the finish reason", async () => {
  const chunk = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
  const stream = bodyOf(
    utf8.encode(
      chunk({ choices: [{ delta: { content: "scroll 1 2 0 120\n" }, finish_reason: null }] }) +
        chunk({ choices: [{ delta: {}, finish_reason: "length" }] }) +
        chunk({ choices: [], usage: { prompt_tokens: 7, completion_tokens: 600 } }) +
        "data: [DONE]\n\n",
    ),
  );
  expect(await collect(chatEvents(sseData(stream)))).toEqual([
    { type: "text", text: "scroll 1 2 0 120\n" },
    { type: "usage", inputTokens: 7, outputTokens: 600 },
    { type: "end", reason: "length" },
  ]);
  const tools = bodyOf(utf8.encode(chunk({ choices: [{ delta: { tool_calls: [{}] } }] })));
  expect((await collect(chatEvents(sseData(tools)))).at(-1)).toMatchObject({ reason: "refused" });
});

// The plan adapter against a stub app-server ----------------------------------------------

type Rpc = { method?: string; id?: number; params?: Record<string, unknown> };

function stubAppServer(
  script: (turn: string, thread: string) => readonly unknown[],
  account = "chatgpt",
) {
  const seen: Rpc[] = [];
  let threads = 0;
  const open: CodexOpen = ({ line }) => {
    const emit = (message: unknown) => line(JSON.stringify(message));
    return {
      close: () => undefined,
      write: (text) => {
        const rpc = JSON.parse(text) as Rpc;
        seen.push(rpc);
        if (rpc.id === undefined) return;
        if (rpc.method === "thread/start") {
          threads += 1;
          return emit({
            id: rpc.id,
            result: {
              model: rpc.params!.model,
              modelProvider: "openai",
              thread: { id: `th-${threads}` },
            },
          });
        }
        if (rpc.method === "turn/start") {
          const turn = `tu-${threads}`;
          emit({ id: rpc.id, result: { turn: { id: turn, status: "inProgress", items: [] } } });
          for (const message of script(turn, rpc.params!.threadId as string)) emit(message);
          return;
        }
        const results: Record<string, unknown> = {
          initialize: {},
          "config/read": { config: {} },
          "account/read": { account: { type: account } },
          "model/list": { data: [{ model: "gpt-plan", inputModalities: ["text", "image"] }] },
        };
        emit({ id: rpc.id, result: results[rpc.method!] ?? {} });
      },
    };
  };
  return { open, seen };
}

const planCall = () => ({
  model: "gpt-plan",
  system: "fixed system text",
  context: "context",
  jpeg: "AAAA",
  maxOutputTokens: 600,
  signal: new AbortController().signal,
});

it("streams only this turn's answer deltas from an isolated ephemeral thread per turn", async () => {
  const stub = stubAppServer((turn, thread) => [
    {
      method: "item/started",
      params: {
        threadId: thread,
        turnId: turn,
        item: { type: "agentMessage", id: "c1", phase: "commentary", text: "" },
      },
    },
    {
      method: "item/agentMessage/delta",
      params: { threadId: thread, turnId: turn, itemId: "c1", delta: "thinking aloud" },
    },
    {
      method: "item/agentMessage/delta",
      params: { threadId: thread, turnId: turn, itemId: "a1", delta: "click 1 2\n" },
    },
    {
      method: "item/started",
      params: {
        threadId: thread,
        turnId: turn,
        item: { type: "agentMessage", id: "a1", phase: "final_answer", text: "" },
      },
    },
    {
      method: "item/agentMessage/delta",
      params: { threadId: thread, turnId: "tu-other", itemId: "a1", delta: "stale\n" },
    },
    {
      method: "item/agentMessage/delta",
      params: { threadId: "th-foreign", turnId: turn, itemId: "a1", delta: "foreign\n" },
    },
    {
      method: "item/agentMessage/delta",
      params: { threadId: thread, turnId: turn, itemId: "a1", delta: "done\n" },
    },
    {
      method: "thread/tokenUsage/updated",
      params: {
        threadId: thread,
        turnId: turn,
        tokenUsage: { last: { inputTokens: 9, outputTokens: 4 } },
      },
    },
    {
      method: "turn/completed",
      params: { threadId: thread, turn: { id: turn, status: "completed" } },
    },
  ]);
  const client = new CodexPlanClient(stub.open, "/Users/example/plan");
  const expected = [
    { type: "headers" },
    { type: "text", text: "click 1 2\n" },
    { type: "text", text: "done\n" },
    { type: "usage", inputTokens: 9, outputTokens: 4 },
    { type: "end", reason: "stop" },
  ];
  expect(await collect(client.run(planCall()))).toEqual(expected);
  expect(await collect(client.run(planCall()))).toEqual(expected);
  expect(stub.seen.filter((rpc) => rpc.method === "initialize")).toHaveLength(1);
  const starts = stub.seen.filter((rpc) => rpc.method === "thread/start").map((rpc) => rpc.params);
  expect(starts).toHaveLength(2);
  expect(starts[0]).toMatchObject({
    ephemeral: true,
    sandbox: "read-only",
    approvalPolicy: "untrusted",
    baseInstructions: "fixed system text",
    config: { mcp_servers: {}, "shell_environment_policy.inherit": "none" },
  });
  const input = stub.seen.find((rpc) => rpc.method === "turn/start")!.params!.input;
  // The screenshot travels in memory; no local file path is ever named.
  expect(input).toEqual([
    { type: "text", text: "context", text_elements: [] },
    { type: "image", url: "data:image/jpeg;base64,AAAA" },
  ]);
});

it("refuses and interrupts a plan turn that starts a command or asks for approval", async () => {
  const tool = stubAppServer((turn, thread) => [
    {
      method: "item/agentMessage/delta",
      params: { threadId: thread, turnId: turn, itemId: "a1", delta: "x" },
    },
    {
      method: "item/started",
      params: { threadId: thread, turnId: turn, item: { type: "commandExecution", id: "x1" } },
    },
  ]);
  const events = await collect(
    new CodexPlanClient(tool.open, "/Users/example/plan").run(planCall()),
  );
  expect(events.at(-1)).toEqual({ type: "end", reason: "refused", code: "provider_bad_output" });
  expect(tool.seen.find((rpc) => rpc.method === "turn/interrupt")?.params).toEqual({
    threadId: "th-1",
    turnId: "tu-1",
  });
  const approval = stubAppServer((_turn, thread) => [
    { id: 99, method: "item/commandExecution/requestApproval", params: { threadId: thread } },
  ]);
  const asked = await collect(
    new CodexPlanClient(approval.open, "/Users/example/plan").run(planCall()),
  );
  expect(asked.at(-1)).toMatchObject({ reason: "refused" });
  expect(approval.seen.find((rpc) => rpc.id === 99)).toMatchObject({ error: { code: -32601 } });
  expect(approval.seen.some((rpc) => rpc.method === "turn/interrupt")).toBe(true);
  const keyed = stubAppServer(() => [], "apiKey");
  expect(
    await collect(new CodexPlanClient(keyed.open, "/Users/example/plan").run(planCall())),
  ).toEqual([{ type: "end", reason: "error", code: "provider_auth" }]);
  expect(keyed.seen.some((rpc) => rpc.method === "thread/start")).toBe(false);
});

// Review fixes ------------------------------------------------------------------------------

const JEV_READY = {
  ...READY,
  decider: "jev",
  consent: { recipients: ["OpenAI", "OpenRouter"], version: 1 },
} as const;

const decideBody = (session: string) => ({
  session,
  command: "press #3",
  target: { role: "AXButton", name: "Send" },
  app: "Mail",
  task: "reply to Anna",
});

it.effect("sends a Jev risk question only to the destination the grant was issued for", () => {
  const h = harness({ decisionModel: { provider: "openrouter", apiKey: "jev-test-key" } });
  return Effect.gen(function* () {
    const { json } = yield* h.client;
    yield* json("PUT", LIVE_AGENT_ROUTES.config, JEV_READY);
    const granted = yield* json("POST", LIVE_AGENT_ROUTES.session, {
      action: "start",
      mode: "act",
    });
    expect(granted.body).toMatchObject({ recipients: ["OpenAI", "OpenRouter"] });
    const session = granted.body.session as string;
    h.provider.onCall((upstream) => upstream.close());
    expect((yield* json("POST", LIVE_AGENT_ROUTES.decide, decideBody(session))).status).toBe(200);
    expect(h.provider.calls.map((call) => new URL(call.url).hostname)).toEqual(["openrouter.ai"]);
    // A generic settings change moves Jev without a new Persi Hands config version.
    const settings = yield* ServerSettings.ServerSettingsService;
    yield* settings.updateSettings({ decisionModel: { provider: "typesafe" } });
    expect(yield* json("POST", LIVE_AGENT_ROUTES.decide, decideBody(session))).toEqual({
      status: 409,
      body: { error: "grant_revoked" },
    });
    expect(h.provider.calls).toHaveLength(1);
    expect((yield* json("POST", LIVE_AGENT_ROUTES.turn, turnBody(session))).body.error).toBe(
      "grant_revoked",
    );
  }).pipe(Effect.provide(h.socket));
});

it.effect("revokes a grant when Jev is turned on after it was issued without Jev", () => {
  const h = harness();
  return Effect.gen(function* () {
    const { json } = yield* h.client;
    yield* json("PUT", LIVE_AGENT_ROUTES.config, { ...JEV_READY, consent: READY.consent });
    const granted = yield* json("POST", LIVE_AGENT_ROUTES.session, {
      action: "start",
      mode: "act",
    });
    expect(granted.body).toMatchObject({ recipients: ["OpenAI"] });
    const session = granted.body.session as string;
    const settings = yield* ServerSettings.ServerSettingsService;
    yield* settings.updateSettings({
      decisionModel: { provider: "typesafe", apiKey: "jev-test-key" },
    });
    expect((yield* json("POST", LIVE_AGENT_ROUTES.decide, decideBody(session))).body).toEqual({
      error: "grant_revoked",
    });
    expect(h.provider.calls).toHaveLength(0);
  }).pipe(Effect.provide(h.socket));
});

it.effect("prices OpenAI Decisions at its own published price, not the planner's", () => {
  const h = harness();
  return Effect.gen(function* () {
    const { json } = yield* h.client;
    expect(LiveAgentModels.OPENAI_DECISIONS_PRICES).toEqual({ inputPerM: 0.1, outputPerM: 0 });
    yield* json("PUT", LIVE_AGENT_ROUTES.config, { ...READY, decider: "openai-decisions" });
    const status = (yield* json("GET", LIVE_AGENT_ROUTES.status)).body as { reason?: string };
    expect(status.reason).not.toBe("no_decision_price");
  }).pipe(Effect.provide(h.socket));
});

it("reads only the exact OpenAI Decisions answer shape", () => {
  const answer = (probabilities: unknown, extra: object = {}) => ({
    answers: [{ name: "risk", type: "choice", probabilities, ...extra }],
  });
  const both = [
    { value: "risky", probability: 0.7 },
    { value: "safe", probability: 0.3 },
  ];
  expect(LiveAgentDecider.decisionsScore(answer(both))).toBe(0.7);
  expect(
    LiveAgentDecider.decisionsScore(answer([...both, { value: "other", probability: 0 }])),
  ).toBeNull();
  expect(LiveAgentDecider.decisionsScore(answer([both[0], both[0]]))).toBeNull();
  expect(
    LiveAgentDecider.decisionsScore(answer([{ ...both[0], probability: 2 }, both[1]])),
  ).toBeNull();
  expect(LiveAgentDecider.decisionsScore({ answers: [] })).toBeNull();
  expect(
    LiveAgentDecider.decisionsScore({
      answers: [{ name: "intent", type: "choice", probabilities: both }],
    }),
  ).toBeNull();
});

it.effect("keeps the session's spend across a mode change in the same panel", () => {
  const h = harness();
  return Effect.gen(function* () {
    const { call, json, main } = yield* h.client;
    yield* json("PUT", LIVE_AGENT_ROUTES.config, READY);
    const first = (yield* json("POST", LIVE_AGENT_ROUTES.session, { action: "start", mode: "act" }))
      .body.session as string;
    h.provider.onCall((upstream) => {
      upstream.push(delta("done\n"));
      upstream.push(completed(1_000_000, 0));
      upstream.close();
    });
    yield* Effect.promise(async () => {
      const r = await call("POST", LIVE_AGENT_ROUTES.turn, turnBody(first), main);
      await r.text();
    });
    expect((yield* json("GET", LIVE_AGENT_ROUTES.status)).body.spentUsd).toBeCloseTo(1);
    // The panel switched to Guide: a new grant, the same meter.
    const second = yield* json("POST", LIVE_AGENT_ROUTES.session, {
      action: "start",
      mode: "guide",
      previous: first,
    });
    expect(second.status).toBe(200);
    expect((yield* json("GET", LIVE_AGENT_ROUTES.status)).body.spentUsd).toBeCloseTo(1);
    // A new panel session starts its own meter.
    yield* json("POST", LIVE_AGENT_ROUTES.session, { action: "start", mode: "guide" });
    expect((yield* json("GET", LIVE_AGENT_ROUTES.status)).body.spentUsd).toBe(0);
  }).pipe(Effect.provide(h.socket));
});

it.effect("takes a turn in a narrower mode than its grant, never a wider one", () => {
  const h = harness();
  return Effect.gen(function* () {
    const { call, json, main } = yield* h.client;
    yield* json("PUT", LIVE_AGENT_ROUTES.config, READY);
    const guide = (yield* json("POST", LIVE_AGENT_ROUTES.session, {
      action: "start",
      mode: "guide",
    })).body.session as string;
    expect(
      (yield* json("POST", LIVE_AGENT_ROUTES.turn, { ...turnBody(guide), mode: "act" })).body,
    ).toEqual({ error: "bad_request" });
    const act = (yield* json("POST", LIVE_AGENT_ROUTES.session, { action: "start", mode: "act" }))
      .body.session as string;
    const arrival = h.provider.nextCall();
    h.provider.onCall((upstream) => {
      upstream.push(completed(1, 1));
      upstream.close();
    });
    yield* Effect.promise(async () => {
      const r = await call("POST", LIVE_AGENT_ROUTES.turn, turnBody(act), main);
      await r.text();
    });
    // The prompt follows the request's narrower mode.
    expect(JSON.parse((yield* arrival).body).input[0].content[0].text).toContain("Mode: guide.");
  }).pipe(Effect.provide(h.socket));
});

it.effect("keeps a whole risk score that ended at the output cap", () => {
  const h = harness();
  return Effect.gen(function* () {
    const { json } = yield* h.client;
    yield* json("PUT", LIVE_AGENT_ROUTES.config, READY);
    const session = (yield* json("POST", LIVE_AGENT_ROUTES.session, {
      action: "start",
      mode: "act",
    })).body.session as string;
    const arrival = h.provider.nextCall();
    h.provider.onCall((upstream) => {
      upstream.push(delta('{"score": 0.8}'));
      upstream.push(
        `data: ${JSON.stringify({
          type: "response.incomplete",
          response: { incomplete_details: { reason: "max_output_tokens" } },
        })}\n\n`,
      );
      upstream.close();
    });
    expect((yield* json("POST", LIVE_AGENT_ROUTES.decide, decideBody(session))).body).toEqual({
      command: "press #3",
      score: 0.8,
    });
    expect(JSON.parse((yield* arrival).body)).toMatchObject({
      max_output_tokens: LiveAgentDecider.DECIDE_OUTPUT_TOKENS,
    });
    expect(LiveAgentDecider.DECIDE_OUTPUT_TOKENS).toBeGreaterThanOrEqual(256);
  }).pipe(Effect.provide(h.socket));
});
