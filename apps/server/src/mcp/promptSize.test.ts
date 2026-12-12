import { describe, expect, it } from "vite-plus/test";

import ceilings from "../../../../scripts/prompt-size.baseline.json" with { type: "json" };
import {
  promptLayerSizes,
  promptSizeViolations,
  TOOLKIT_MODULES,
  toolSizes,
} from "./promptSize.ts";

describe("prompt size", () => {
  it("finds tools in every toolkit and describes each one", () => {
    for (const [name, module] of Object.entries(TOOLKIT_MODULES)) {
      const tools = toolSizes(module);
      expect(tools.length, name).toBeGreaterThan(0);
      for (const tool of tools) expect(tool.description, tool.name).toBeGreaterThan(0);
    }
  });

  it("counts the office tools registered outside the sheet toolkit", () => {
    const names = Object.values(TOOLKIT_MODULES).flatMap((module) =>
      toolSizes(module).map((tool) => tool.name),
    );
    for (const prefix of ["sheet", "form", "whiteboard", "doc"]) {
      expect(names).toContain(`${prefix}_read`);
      expect(names).toContain(`${prefix}_write`);
    }
  });

  it("keeps every layer at or under its recorded ceiling", () => {
    // Text every thread pays for on every provider. To add some, cut some, or
    // record the new size with `node scripts/prompt-size.ts --write` and say why.
    expect(promptSizeViolations(promptLayerSizes(), ceilings)).toEqual([]);
  });

  it("reports a layer above its ceiling and a layer with none", () => {
    expect(promptSizeViolations({ a: 11, b: 5, c: 1 }, { a: 10, b: 5 })).toEqual([
      "a: 11 characters, ceiling 10",
      "c: 1 characters, no ceiling recorded",
    ]);
  });
});
