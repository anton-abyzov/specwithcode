import { describe, expect, it } from "vite-plus/test";
import { HostProcessEnvironment } from "@specweave-studio/shared/hostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Settings from "../serverSettings.ts";
import * as Providers from "../provider/ProviderRegistry.ts";
import * as Capacity from "./Capacity.ts";
import * as NativeRoute from "./NativeRoute.ts";
import {
  SwitchClient,
  SwitchFetch,
  SwitchListenerOwner,
  type SwitchListenerCheck,
  layer,
} from "./SwitchClient.ts";
import { SwitchSeen } from "./SwitchSeen.ts";
import { provider, rawSnapshot, settings } from "./fixtures.ts";

const run = <A, E>(effect: Effect.Effect<A, E, SwitchClient>, fake: typeof fetch) =>
  Effect.runPromise(effect.pipe(Effect.provide(layer), Effect.provideService(SwitchFetch, fake)));
describe("fixed local Switch transport", () => {
  it("uses only fixed URLs and reconstructed whitelisted mutation fields", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fake = (async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      return Response.json({ accounts: [] });
    }) as typeof fetch;
    await run(
      Effect.gen(function* () {
        const client = yield* SwitchClient;
        yield* client.read;
        yield* client.refresh;
        yield* client.policy({ mode: "reset-first", preferredProvider: "codex" });
        yield* client.select({ id: null });
      }),
      fake,
    );
    expect(calls.map((c) => c.url)).toEqual([
      "http://127.0.0.1:8318/api/state",
      "http://127.0.0.1:8318/api/refresh",
      "http://127.0.0.1:8318/api/policy",
      "http://127.0.0.1:8318/api/select",
    ]);
    expect(calls.map((c) => c.init.body)).toEqual([
      undefined,
      "{}",
      '{"mode":"reset-first","preferredProvider":"codex"}',
      '{"id":null}',
    ]);
    expect(calls.every((c) => c.init.redirect === "error" && c.init.credentials === "omit")).toBe(
      true,
    );
    expect(calls[1]!.init.headers).toMatchObject({ origin: "http://127.0.0.1:8318" });
  });
  it.each([
    [
      "raw upstream error",
      () => new Response("synthetic-secret-private-error", { status: 500 }),
      "switch-unavailable",
    ],
    [
      "busy refresh",
      () => Response.json({ error: "synthetic-private" }, { status: 409 }),
      "switch-busy",
    ],
    ["non-JSON", () => new Response("synthetic-private"), "switch-invalid-response"],
    [
      "oversized response",
      () => new Response("x".repeat(131073), { headers: { "content-type": "application/json" } }),
      "switch-invalid-response",
    ],
    [
      "malformed JSON",
      () => new Response("{synthetic-private", { headers: { "content-type": "application/json" } }),
      "switch-invalid-response",
    ],
  ])("sanitizes %s", async (_name, response, category) => {
    const result = await run(
      Effect.flatMap(SwitchClient, (client) => client.read).pipe(Effect.result),
      (async () => response()) as typeof fetch,
    );
    if (!Result.isFailure(result)) throw new Error("Expected a sanitized failure");
    const failure = result.failure;
    expect(failure.category).toBe(category);
    expect(JSON.stringify(failure)).not.toContain("synthetic-private");
    expect(failure.message).not.toContain("synthetic");
  });
});

describe("Switch only from the same OS user", () => {
  const recording = () => {
    const urls: string[] = [];
    const fake = (async (url) => {
      urls.push(String(url));
      return Response.json(rawSnapshot());
    }) as typeof fetch;
    return { urls, fake };
  };
  const everyRequest = Effect.gen(function* () {
    const client = yield* SwitchClient;
    const outcomes = [];
    for (const request of [
      client.read,
      client.refresh,
      client.policy({ mode: "reset-first" }),
      client.select({ id: null }),
    ])
      outcomes.push(yield* Effect.result(request));
    return outcomes;
  });
  const runWithCheck = <A, E>(
    effect: Effect.Effect<A, E, SwitchClient>,
    fake: typeof fetch,
    check: SwitchListenerCheck,
  ) =>
    Effect.runPromise(
      effect.pipe(
        Effect.provide(layer),
        Effect.provideService(SwitchFetch, fake),
        Effect.provideService(SwitchListenerOwner, check),
      ),
    );

  it("sends nothing, /api/state included, when another uid holds the port", async () => {
    const { urls, fake } = recording();
    const ports: number[] = [];
    const outcomes = await runWithCheck(everyRequest, fake, async (port) => {
      ports.push(port);
      return false;
    });
    expect(urls).toEqual([]);
    expect(ports).toEqual([8318, 8318, 8318, 8318]);
    for (const outcome of outcomes) {
      if (!Result.isFailure(outcome)) throw new Error("Expected a refused request");
      expect(outcome.failure.category).toBe("switch-unavailable");
    }
  });

  it("treats a failing check as another uid's listener", async () => {
    const { urls, fake } = recording();
    await runWithCheck(everyRequest, fake, () => Promise.reject(new Error("synthetic")));
    expect(urls).toEqual([]);
  });

  it("checks again before each request and sends when the listener is its own", async () => {
    const { urls, fake } = recording();
    const answers = [true, false, true, true];
    const outcomes = await runWithCheck(everyRequest, fake, async () => answers.shift()!);
    expect(urls).toEqual([
      "http://127.0.0.1:8318/api/state",
      "http://127.0.0.1:8318/api/policy",
      "http://127.0.0.1:8318/api/select",
    ]);
    expect(outcomes.map((outcome) => Result.isSuccess(outcome))).toEqual([true, false, true, true]);
  });

  it("reads as not installed in the Overview when another uid holds the port", async () => {
    const { urls, fake } = recording();
    const snapshot = await Effect.runPromise(
      Effect.flatMap(Capacity.Capacity, (capacity) => capacity.current).pipe(
        Effect.provide(Capacity.layer),
        Effect.provideService(SwitchSeen, {
          get: Effect.succeed(false),
          mark: Effect.die("another user's Switch must not count as seen"),
        }),
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(NativeRoute.NativeRoute, { verify: () => Effect.succeed(true) }),
            Layer.mock(Settings.ServerSettingsService)({ getSettings: Effect.succeed(settings) }),
            Layer.mock(Providers.ProviderRegistry)({
              getProviders: Effect.succeed([provider()]),
              refreshInstance: () => Effect.succeed([provider()]),
            }),
          ),
        ),
        Effect.provideService(HostProcessEnvironment, {}),
        Effect.provideService(SwitchFetch, fake),
        Effect.provideService(SwitchListenerOwner, async () => false),
      ),
    );
    expect(urls).toEqual([]);
    expect(snapshot).toMatchObject({ available: false, error: null, switchSeen: false });
  });
});
