import { ProjectId } from "@specweave-studio/contracts";
import { expect, it } from "vite-plus/test";

import { shouldRedirectMissingRestoredDesign } from "./design.$designKey";
import { shouldRedirectMissingRestoredSystem } from "./design.systems.$systemKey";

it("waits for project snapshots before redirecting a restored project design", () => {
  expect(shouldRedirectMissingRestoredDesign(true, true, false, null)).toBe(false);
  expect(shouldRedirectMissingRestoredDesign(true, true, true, null)).toBe(true);
});

it("does not redirect Playground or loading design systems", () => {
  expect(
    shouldRedirectMissingRestoredSystem(
      true,
      { owner: { kind: "playground" }, systemId: "s1" as never },
      false,
      null,
    ),
  ).toBe(false);
  expect(
    shouldRedirectMissingRestoredSystem(
      true,
      { owner: { kind: "project", projectId: ProjectId.make("p1") }, systemId: "s1" as never },
      false,
      null,
    ),
  ).toBe(false);
  expect(
    shouldRedirectMissingRestoredSystem(
      true,
      { owner: { kind: "project", projectId: ProjectId.make("p1") }, systemId: "s1" as never },
      true,
      null,
    ),
  ).toBe(true);
});
