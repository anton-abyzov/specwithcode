import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";

import { describe, expect, it } from "vite-plus/test";

import {
  promptLayerSizes,
  promptSizeViolations,
  TOOLKIT_MODULES,
  toolSizes,
} from "./promptSize.ts";

const ceilings: Record<string, number> = JSON.parse(
  NodeFS.readFileSync(
    NodeURL.fileURLToPath(
      new URL("../../../../scripts/prompt-size.baseline.json", import.meta.url),
    ),
    "utf8",
  ),
);

describe("prompt size", () => {
  it("measures every toolkit folder", () => {
    const folders = NodeFS.readdirSync(
      NodeURL.fileURLToPath(new URL("./toolkits", import.meta.url)),
      {
        withFileTypes: true,
      },
    )
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .toSorted();
    expect(Object.keys(TOOLKIT_MODULES).toSorted()).toEqual(folders);
  });

  it("finds tools in every toolkit and describes each one", () => {
    for (const [name, module] of Object.entries(TOOLKIT_MODULES)) {
      const tools = toolSizes(module);
      expect(tools.length, name).toBeGreaterThan(0);
      for (const tool of tools) expect(tool.description, tool.name).toBeGreaterThan(0);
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
