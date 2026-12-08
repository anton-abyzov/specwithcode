import { describe, expect, it } from "vite-plus/test";

import {
  ownerNameOfCanonicalKey,
  sharedRepositories,
  sharedRepositoryContext,
} from "./sharedRepositories.ts";

const own = [
  { relativePath: ".", origin: "easychamp/ec-console" },
  { relativePath: "repositories/easychamp/ec-kernel", origin: "EasyChamp/ec-kernel" },
  { relativePath: "repositories/easychamp/no-remote", origin: null },
];

describe("sharedRepositories (1721)", () => {
  it("names another project that uses the same repository from its own folder", () => {
    const shared = sharedRepositories({
      projectId: "easychamp",
      logicalId: "logical:easychamp",
      own,
      others: [
        {
          projectId: "dcfc",
          title: "DCFC site",
          logicalId: "logical:dcfc",
          repository: "easychamp/ec-kernel",
        },
        {
          projectId: "other",
          title: "Halfturn",
          logicalId: "logical:h",
          repository: "anton/halfturn",
        },
      ],
    });
    expect(shared).toEqual([
      {
        relativePath: "repositories/easychamp/ec-kernel",
        origin: "EasyChamp/ec-kernel",
        titles: ["DCFC site"],
      },
    ]);
  });

  it("never counts a linked copy of this project, or the project itself, as another project", () => {
    const shared = sharedRepositories({
      projectId: "easychamp",
      logicalId: "logical:easychamp",
      own,
      others: [
        {
          projectId: "easychamp",
          title: "EasyChamp",
          logicalId: "logical:easychamp",
          repository: "easychamp/ec-console",
        },
        {
          projectId: "copy",
          title: "EasyChamp",
          logicalId: "logical:easychamp",
          repository: "easychamp/ec-console",
        },
      ],
    });
    expect(shared).toEqual([]);
  });

  it("lists each repository once with every project using it, sorted", () => {
    const shared = sharedRepositories({
      projectId: "a",
      logicalId: null,
      own: [own[0]!, { relativePath: "copy", origin: "easychamp/ec-console" }],
      others: [
        { projectId: "z", title: "Zeta", logicalId: null, repository: "easychamp/ec-console" },
        { projectId: "b", title: "Beta", logicalId: null, repository: "EASYCHAMP/EC-CONSOLE" },
        { projectId: "c", title: "Beta", logicalId: null, repository: "easychamp/ec-console" },
      ],
    });
    expect(shared).toHaveLength(1);
    expect(shared[0]!.titles).toEqual(["Beta", "Zeta"]);
  });

  it("says nothing when nothing is shared", () => {
    expect(sharedRepositoryContext([])).toBe("");
  });

  it("writes one line per repository and caps the names", () => {
    const text = sharedRepositoryContext([
      { relativePath: ".", origin: "a/b", titles: ["One", "Two", "Three", "Four"] },
    ]);
    expect(text).toContain('- a/b (.): also used by "One", "Two", "Three" and 1 more');
    expect(text).toMatch(/^Repositories other projects on this machine also use\./u);
  });
});

describe("ownerNameOfCanonicalKey", () => {
  it("drops the host and any .git suffix", () => {
    expect(ownerNameOfCanonicalKey("github.com/Anton-Abyzov/SpecWeave.git")).toBe(
      "anton-abyzov/specweave",
    );
    expect(ownerNameOfCanonicalKey("specweave")).toBeNull();
    expect(ownerNameOfCanonicalKey(null)).toBeNull();
  });
});
