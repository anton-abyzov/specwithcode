import { it, expect } from "@effect/vitest";
import { vi } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { type LiveSelection } from "@specweave-studio/shared/liveSelection";
import * as ServerSettings from "../serverSettings.ts";
import { requestAlternative, selectLiveControl } from "./LiveSelection.ts";

const id = "AA0000000001";
const q: LiveSelection = {
  engine: "typesafe",
  request: "make this larger",
  controls: [{ id, name: "zoom in" }],
};
const signal = () => new AbortController().signal;
it.effect(
  "binds the reviewed provider and model through the real Jev client and does not reroute",
  () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const send: typeof fetch = async (url, init) => {
        calls.push(String(url));
        expect(init?.redirect).toEqual("error");
        expect(JSON.parse(String(init?.body))).toMatchObject({
          state: q.request,
          questions: {
            control: { type: "choice", criteria: { [id]: "zoom in", none: "No single match" } },
          },
        });
        return Response.json({
          model: "jev",
          answers: {
            control: {
              type: "choice",
              choice: id,
              confidence: 0.91,
              probabilities: { [id]: 0.9, none: 0.1 },
            },
          },
        });
      };
      const select = (provider: "typesafe" | "openrouter" | "off", model = "", query = q) =>
        selectLiveControl(query, send).pipe(
          Effect.orElseSucceed(() => null),
          Effect.provide(
            ServerSettings.layerTest({ decisionModel: { provider, model, apiKey: "fixture" } }),
          ),
        );
      expect(yield* select("openrouter")).toBeNull();
      expect(yield* select("off")).toBeNull();
      expect(yield* select("typesafe", "different-model")).toBeNull();
      expect(calls).toEqual([]);
      expect(yield* select("typesafe")).toBe(id);
      expect(yield* select("openrouter", "", { ...q, engine: "openrouter" })).toBe(id);
      expect(calls).toEqual([
        "https://api.typesafe.ai/v1/systemone",
        "https://openrouter.ai/api/v1/systemone",
      ]);
    }),
);

it("translates Decisions independently and refuses refusal, stale options, malformed distributions and large bodies", async () => {
  const route = { engine: "openai" as const, key: Redacted.make("fixture") };
  const select = (answers: unknown[]) =>
    requestAlternative({ ...q, engine: route.engine }, route, signal(), async (url, init) => {
      expect(String(url)).toBe("https://api.openai.com/v1/decisions");
      expect(JSON.parse(String(init?.body))).toMatchObject({
        model: "gpt-6-luna",
        input: q.request,
        questions: [
          { name: "control", type: "choice", choices: [{ value: "none" }, { value: id }] },
        ],
      });
      return Response.json({ answers });
    });
  const a = {
    type: "choice",
    name: "control",
    choice: id,
    confidence: 0.98,
    probabilities: [
      { value: id, probability: 0.99 },
      { value: "none", probability: 0.01 },
    ],
  };
  expect(await select([a])).toBe(id);
  for (const invalid of [
    [{ type: "refusal" }],
    [a, a],
    [{ ...a, choice: "old" }],
    [{ ...a, probabilities: [a.probabilities[0], a.probabilities[0]] }],
  ])
    expect(await select(invalid)).toBeNull();
  await expect(select(["A".repeat(70000)])).rejects.toThrow();
});

it("a local model receives no key or tools and can return only an exact current ID", async () => {
  const ask = { ...q, engine: "ollama" as const };
  const route = { engine: ask.engine, model: "example" };
  const accepted = [id, id + "\n", " \t" + id + "\r\n"];
  for (const content of [
    ...accepted,
    "old",
    id + " click",
    id + "\n" + id,
    "\u00a0" + id,
    " ".repeat(128) + id,
    id.slice(0, 2) + "\n" + id.slice(2),
    [id],
    null,
  ]) {
    const result = await requestAlternative(ask, route, signal(), async (url, init) => {
      expect(String(url)).toBe("http://127.0.0.1:11434/v1/chat/completions");
      expect(new Headers(init?.headers).has("authorization")).toBe(false);
      expect(JSON.parse(String(init?.body))).not.toHaveProperty("tools");
      return Response.json({ choices: [{ message: { content }, finish_reason: "stop" }] });
    });
    expect(result).toBe(typeof content === "string" && accepted.includes(content) ? id : null);
  }
  const send = vi.fn<typeof fetch>();
  expect(await requestAlternative(ask, route, AbortSignal.abort(), send)).toBeNull();
  expect(
    await requestAlternative(ask, { ...route, model: "hosted:cloud" }, signal(), send),
  ).toBeNull();
  expect(send).not.toHaveBeenCalled();
});
