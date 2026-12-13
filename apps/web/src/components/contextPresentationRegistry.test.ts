import { COMPOSER_CONTEXT_KINDS } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  CONTEXT_PRESENTATION_DEFINITIONS,
  contextPresentationDefinition,
  createContextPresentationRegistry,
} from "./contextPresentationRegistry";

describe("contextPresentationRegistry", () => {
  it("defines presentation capabilities for every known context kind", () => {
    expect([...CONTEXT_PRESENTATION_DEFINITIONS.keys()]).toEqual(COMPOSER_CONTEXT_KINDS);
    expect(contextPresentationDefinition("terminal").capabilities).toEqual({
      details: "popover",
      expanded: "none",
      defaultDraftView: "compact",
    });
  });

  it("uses the explicit fallback for unknown, missing, and mismatched records", () => {
    const registry = createContextPresentationRegistry<string, undefined, string>({
      handlers: [
        {
          kind: "terminal",
          canRender: (record) => record === "terminal",
          render: () => "rendered",
        },
      ],
      fallback: (kind) => `fallback:${kind}`,
    });

    expect(registry.render("terminal", "terminal", undefined)).toBe("rendered");
    expect(registry.render("terminal", "file", undefined)).toBe("fallback:terminal");
    expect(registry.render("terminal", undefined, undefined)).toBe("fallback:terminal");
    expect(registry.render("future-kind", "payload", undefined)).toBe("fallback:future-kind");
  });
});
