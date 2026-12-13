import { ANTIGRAVITY_AUTH_METHODS } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { antigravityAuthLabel } from "./antigravityAuthSupport.ts";

describe("antigravityAuthLabel (1761)", () => {
  it("names each method as the method list does, so Settings says one name", () => {
    for (const method of ANTIGRAVITY_AUTH_METHODS)
      expect(antigravityAuthLabel(method.value)).toBe(method.label);
  });
});
