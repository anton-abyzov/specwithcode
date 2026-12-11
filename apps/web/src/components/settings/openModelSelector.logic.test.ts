import {
  type OpenModelPreset,
  openModelPresetById,
} from "@specweave-studio/shared/openModelPresets";
import { describe, expect, it } from "vite-plus/test";

import {
  addCustomOpenModel,
  bundledOpenModelList,
  canAddOpenModel,
  defaultOpenModelSelection,
  formatOpenModelContext,
  formatOpenModelPrice,
  makeDefaultOpenModel,
  toggleOpenModel,
  visibleOpenModels,
} from "./openModelSelector.logic";

function preset(id: string): OpenModelPreset {
  const found = openModelPresetById(id);
  if (!found) throw new Error(`Missing preset ${id}`);
  return found;
}

const list = (...ids: string[]) => ids.map((id) => ({ id }));

describe("defaultOpenModelSelection", () => {
  it("picks a fixed-id vendor's guide model when it is listed or bundled", () => {
    expect(defaultOpenModelSelection(preset("deepseek"), list("deepseek-v4-pro"))).toEqual([
      "deepseek-flash",
    ]);
    expect(defaultOpenModelSelection(preset("kimi"), list("kimi-k3", "kimi-k3.1-pro"))).toEqual([
      "kimi-k3",
    ]);
  });

  it("picks OpenRouter's first preferred model the list carries", () => {
    const openrouter = preset("openrouter");
    const second = openrouter.preferredModels![1]!;
    expect(defaultOpenModelSelection(openrouter, list("other/model", second))).toEqual([second]);
    expect(defaultOpenModelSelection(openrouter, list("other/model"))).toEqual([]);
  });

  it("picks a local runtime's first listed model, or none", () => {
    expect(defaultOpenModelSelection(preset("ollama"), list("qwen3:8b", "llama4"))).toEqual([
      "qwen3:8b",
    ]);
    expect(defaultOpenModelSelection(preset("lmstudio"), [])).toEqual([]);
  });
});

describe("bundledOpenModelList", () => {
  it("lists the preset's known models and carries the message", () => {
    const result = bundledOpenModelList(preset("zai"), "offline");
    expect(result.source).toBe("bundled");
    expect(result.message).toBe("offline");
    expect(result.models.map((model) => model.id)).toContain("glm-5.4");
    expect(bundledOpenModelList(preset("ollama")).models).toEqual([]);
  });
});

describe("visibleOpenModels", () => {
  const models = [
    { id: "moonshotai/kimi-k3.1-pro", name: "Kimi K3.1 Pro" },
    { id: "z-ai/glm-5.4", name: "GLM 5.4" },
    { id: "deepseek/deepseek-v4-pro", name: "DeepSeek V4 Pro" },
  ];

  it("matches every search word against id or name, ignoring case", () => {
    expect(visibleOpenModels(models, [], "KIMI pro").map((model) => model.id)).toEqual([
      "moonshotai/kimi-k3.1-pro",
    ]);
    expect(visibleOpenModels(models, [], "z-ai").map((model) => model.id)).toEqual([
      "z-ai/glm-5.4",
    ]);
    expect(visibleOpenModels(models, [], "  ")).toHaveLength(3);
    expect(visibleOpenModels(models, [], "kimi glm")).toEqual([]);
  });

  it("shows chosen ids the list lacks first", () => {
    expect(visibleOpenModels(models, ["mine/custom"], "").map((model) => model.id)).toEqual([
      "mine/custom",
      ...models.map((model) => model.id),
    ]);
  });
});

describe("selection order", () => {
  it("appends checked ids and removes unchecked ones", () => {
    expect(toggleOpenModel(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleOpenModel(["a", "b"], "a")).toEqual(["b"]);
  });

  it("moves a new default to the front and ignores unchecked ids", () => {
    expect(makeDefaultOpenModel(["a", "b", "c"], "c")).toEqual(["c", "a", "b"]);
    expect(makeDefaultOpenModel(["a"], "z")).toEqual(["a"]);
  });

  it("adds a trimmed custom id once", () => {
    expect(addCustomOpenModel(["a"], "  vendor/x ")).toEqual(["a", "vendor/x"]);
    expect(addCustomOpenModel(["a"], "a")).toEqual(["a"]);
    expect(addCustomOpenModel(["a"], "   ")).toEqual(["a"]);
  });
});

describe("row labels", () => {
  it("formats context sizes", () => {
    expect(formatOpenModelContext(262_144)).toBe("256K ctx");
    expect(formatOpenModelContext(1_048_576)).toBe("1M ctx");
    expect(formatOpenModelContext(1_572_864)).toBe("1.5M ctx");
    expect(formatOpenModelContext(undefined)).toBeNull();
    expect(formatOpenModelContext(0)).toBeNull();
  });

  it("formats prices only when both are known", () => {
    expect(formatOpenModelPrice({ inputPricePerMillion: 0.6, outputPricePerMillion: 2.5 })).toBe(
      "$0.60 / $2.50 per M",
    );
    expect(formatOpenModelPrice({ inputPricePerMillion: 0, outputPricePerMillion: 0 })).toBe(
      "Free",
    );
    expect(formatOpenModelPrice({ inputPricePerMillion: 1 })).toBeNull();
  });
});

describe("canAddOpenModel", () => {
  const base = { key: "sk-test", keyStatus: "valid" as const, selected: ["m"] };

  it("needs a key the vendor did not refuse and a model for keyed presets", () => {
    expect(canAddOpenModel({ preset: preset("openrouter"), ...base })).toBe(true);
    expect(canAddOpenModel({ preset: preset("openrouter"), ...base, key: " " })).toBe(false);
    expect(canAddOpenModel({ preset: preset("openrouter"), ...base, keyStatus: "invalid" })).toBe(
      false,
    );
    expect(canAddOpenModel({ preset: preset("deepseek"), ...base, selected: [] })).toBe(false);
    expect(canAddOpenModel({ preset: preset("deepseek"), ...base, keyStatus: null })).toBe(true);
  });

  it("lets a local runtime add with nothing checked", () => {
    expect(
      canAddOpenModel({ preset: preset("ollama"), key: "", keyStatus: null, selected: [] }),
    ).toBe(true);
  });
});
