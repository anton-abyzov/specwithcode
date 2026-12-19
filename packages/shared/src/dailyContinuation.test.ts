/**
 * Which Daily entries may take complex work by themselves (1934 D-01), and the
 * entries a Complex thread counts as its own on this machine (AC-06).
 */
import {
  type ModelLanes,
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  complexWorkEntries,
  crossesToDaily,
  dailyForComplexWork,
  trackEntriesHere,
} from "./dailyContinuation.ts";

const id = ProviderInstanceId.make;

function source(
  instanceId: string,
  driver: string,
  models: ReadonlyArray<string>,
  over: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    instanceId: id(instanceId),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated", type: "max" },
    checkedAt: "2026-12-17T00:00:00.000Z",
    version: null,
    models: models.map((slug) => ({ slug, name: slug, isCustom: false, capabilities: null })),
    slashCommands: [],
    skills: [],
    ...over,
  } as ServerProvider;
}

const claude = source("claudeAgent", "claudeAgent", ["claude-opus-5-5", "claude-fable-5-2"]);
const codex = source("codex", "codex", ["gpt-6.2-sol", "gpt-6-luna"], {
  auth: { status: "authenticated", type: "chatgpt" },
});
const apiKey = source("claude-api", "claudeAgent", ["claude-sonnet-5-5"], {
  auth: { status: "authenticated", type: "apiKey", apiKeyBilling: true },
});
const deepseek = source("deepseek", "claudeAgent", ["deepseek-v4"], {
  openModelPreset: "deepseek",
} as Partial<ServerProvider>);
const providers = [claude, codex, apiKey, deepseek];

const opus: ModelSelection = { instanceId: id("claudeAgent"), model: "claude-opus-5-5" };
const fable: ModelSelection = { instanceId: id("claudeAgent"), model: "claude-fable-5-2" };
const sol: ModelSelection = { instanceId: id("codex"), model: "gpt-6.2-sol" };
const luna: ModelSelection = { instanceId: id("codex"), model: "gpt-6-luna" };
const perToken: ModelSelection = { instanceId: id("claude-api"), model: "claude-sonnet-5-5" };
const openRoute: ModelSelection = { instanceId: id("deepseek"), model: "deepseek-v4" };
const elsewhere: ModelSelection = { instanceId: id("copilot"), model: "claude-opus-5.5" };

const lanes = (over: Partial<ModelLanes> = {}): ModelLanes => ({
  complex: [],
  routine: [perToken, luna, opus, openRoute, sol],
  ...over,
});

describe("the Daily entries that may take complex work", () => {
  it("keeps Daily's order including free models, and leaves out open-model routes and held sources", () => {
    // Per-token and open-model routes stay out; free models in Daily's order are included.
    expect(dailyForComplexWork(lanes(), providers)).toEqual([luna, opus, sol]);
  });

  it("leaves out an entry Complex already lists: it was tried there", () => {
    expect(dailyForComplexWork(lanes({ complex: [opus] }), providers)).toEqual([luna, sol]);
  });

  it("keeps an entry this machine does not list, so routing can say why it cannot run", () => {
    expect(dailyForComplexWork(lanes({ routine: [elsewhere, sol] }), providers)).toEqual([
      elsewhere,
      sol,
    ]);
  });
});

describe("the entries complex work may run on", () => {
  it("is Complex, then the Daily entries that may take it, with the switch on", () => {
    expect(complexWorkEntries(lanes({ complex: [fable] }), providers)).toEqual([
      fable,
      luna,
      opus,
      sol,
    ]);
    expect(
      complexWorkEntries(lanes({ complexEmpty: true, complexFallsBackToDaily: true }), providers),
    ).toEqual([luna, opus, sol]);
  });

  it("is Complex only with the switch off", () => {
    expect(
      complexWorkEntries(lanes({ complex: [fable], complexFallsBackToDaily: false }), providers),
    ).toEqual([fable]);
    expect(
      complexWorkEntries(lanes({ complexEmpty: true, complexFallsBackToDaily: false }), providers),
    ).toEqual([]);
  });
});

describe("the entries a thread counts as its own track here (AC-06)", () => {
  it("adds Daily to a Complex track with no models when the switch is on", () => {
    expect(trackEntriesHere("complex", lanes({ complexEmpty: true }), providers)).toEqual([
      luna,
      opus,
      sol,
    ]);
  });

  it("adds nothing with the switch off: the track is out here", () => {
    expect(
      trackEntriesHere(
        "complex",
        lanes({ complexEmpty: true, complexFallsBackToDaily: false }),
        providers,
      ),
    ).toEqual([]);
  });

  it("keeps a Complex track with models its own, so a machine with Complex goes first (1579)", () => {
    expect(trackEntriesHere("complex", lanes({ complex: [fable] }), providers)).toEqual([fable]);
  });

  it("never adds anything to Daily", () => {
    const daily = lanes({ complexEmpty: true });
    expect(trackEntriesHere("routine", daily, providers)).toBe(daily.routine);
  });
});

describe("the limit crossing", () => {
  it("needs the switch on, and stays a Tracks rule for Complex work only", () => {
    const off = lanes({ complexFallsBackToDaily: false });
    expect(crossesToDaily({ threadModelMode: "tracks", lane: "complex", modelLanes: off })).toBe(
      false,
    );
    expect(
      crossesToDaily({ threadModelMode: "tracks", lane: "complex", modelLanes: lanes() }),
    ).toBe(true);
    expect(crossesToDaily({ threadModelMode: "model", lane: "complex", modelLanes: lanes() })).toBe(
      false,
    );
    expect(
      crossesToDaily({
        threadModelMode: "tracks",
        lane: "complex",
        review: true,
        modelLanes: lanes(),
      }),
    ).toBe(false);
  });
});
