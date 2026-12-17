import { ProviderDriverKind, ProviderInstanceId } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  codexSpeedDescriptor,
  fitCodexSpeed,
  fittedCodexSpeed,
  withoutUnlistedCodexStandard,
  requestedCodexSpeedUnavailable,
  withTrackEntryCodexSpeed,
} from "./codexSpeed.ts";

const instanceId = ProviderInstanceId.make("codex");

const tiersDescriptor = (tiers: string[]) => ({
  id: "serviceTier",
  type: "select" as const,
  label: "Speed",
  options: tiers.map((id) => ({ id, label: id })),
});

const codex = (tiers: string[] | null) => ({
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  models: [
    {
      slug: "gpt-6.3-astra",
      name: "GPT-6.3 Astra",
      isCustom: false,
      capabilities: tiers === null ? null : { optionDescriptors: [tiersDescriptor(tiers)] },
    },
  ],
});

const saved = (value: string) => ({
  instanceId,
  model: "gpt-6.3-astra",
  options: [
    { id: "effort", value: "high" },
    { id: "serviceTier", value },
  ],
});

describe("fitCodexSpeed", () => {
  it("steps a saved Ultrafast down to Fast on a model that lists only Fast", () => {
    expect(fitCodexSpeed(saved("ultrafast"), [codex(["default", "priority"])])).toEqual(
      saved("priority"),
    );
  });

  it("drops a saved Ultrafast on a model with no faster tier", () => {
    const fitted = fitCodexSpeed(saved("ultrafast"), [codex(["default"])]);
    expect(fitted.options).toEqual([{ id: "effort", value: "high" }]);
    expect(fitCodexSpeed(saved("ultrafast"), [codex(null)]).options).toEqual([
      { id: "effort", value: "high" },
    ]);
  });

  it("keeps Ultrafast where the model lists it", () => {
    const selection = saved("ultrafast");
    expect(fitCodexSpeed(selection, [codex(["default", "priority", "ultrafast"])])).toBe(selection);
  });

  it("never upgrades Fast", () => {
    expect(fitCodexSpeed(saved("priority"), [codex(["default", "ultrafast"])]).options).toEqual([
      { id: "effort", value: "high" },
    ]);
  });

  it("still refuses an explicit Ultrafast the model does not list", () => {
    expect(
      requestedCodexSpeedUnavailable(saved("ultrafast").options, [
        tiersDescriptor(["default", "priority"]),
      ]),
    ).toBe("ultrafast");
  });
});

describe("withTrackEntryCodexSpeed", () => {
  const row = saved("ultrafast");
  const selection = { instanceId, model: "gpt-6.3-astra" };

  it("contributes Fast from an Ultrafast row on a Fast-only model", () => {
    expect(withTrackEntryCodexSpeed(selection, row, [codex(["default", "priority"])])).toEqual({
      ...selection,
      options: [{ id: "serviceTier", value: "priority" }],
    });
  });

  it("contributes nothing on a model with no faster tier", () => {
    expect(withTrackEntryCodexSpeed(selection, row, [codex(["default"])])).toBe(selection);
  });
});

describe("fittedCodexSpeed", () => {
  const listing = (tiers: string[]) => codexSpeedDescriptor([tiersDescriptor(tiers)]);

  it("names the speed a saved one runs at, as a track row shows it", () => {
    expect(fittedCodexSpeed("ultrafast", listing(["default", "priority", "ultrafast"]))).toBe(
      "ultrafast",
    );
    expect(fittedCodexSpeed("ultrafast", listing(["default", "priority"]))).toBe("priority");
    expect(fittedCodexSpeed("ultrafast", listing(["default"]))).toBeUndefined();
    expect(fittedCodexSpeed("priority", listing(["default", "ultrafast"]))).toBeUndefined();
  });
});

describe("withoutUnlistedCodexStandard", () => {
  it("keeps a faster entry named beside an unlisted Standard, so it is still checked", () => {
    expect(
      withoutUnlistedCodexStandard(
        [
          { id: "serviceTier", value: "ultrafast" },
          { id: "serviceTier", value: "default" },
        ],
        undefined,
      ),
    ).toEqual([{ id: "serviceTier", value: "ultrafast" }]);
  });
});
