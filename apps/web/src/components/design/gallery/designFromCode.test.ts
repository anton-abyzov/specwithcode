import type { DesignRef, DesignSystemSummary } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { designFromCodePrompt } from "./designFromCode";

const ref = {
  owner: { kind: "project", environmentId: "host", projectId: "web" },
  designId: "d_1",
  path: ".specweave/design/d_1/design.json",
} as unknown as DesignRef;

describe("designFromCodePrompt", () => {
  it("names the design, the design tools and the system", () => {
    const system = { name: "Weave", ref: { systemId: "weave" } } as unknown as DesignSystemSummary;
    const text = designFromCodePrompt({
      projectTitle: "Web app",
      ref,
      title: "Design from code",
      system,
      brief: "A notifications settings page",
    });
    expect(text).toContain("Design from code in Web app: A notifications settings page");
    expect(text).toContain("id d_1, file .specweave/design/d_1/design.json");
    for (const tool of ["design_get", "design_apply", "design_screenshot", "design_save_version"]) {
      expect(text).toContain(tool);
    }
    expect(text).toContain("Design system: Weave (id weave)");
    expect(text).toContain("design_system_get");
  });
});
