import { describe, expect, it } from "vite-plus/test";

import {
  heldRepositories,
  safeTitle,
  sharedRepositories,
  sharedRepositoryContext,
} from "./sharedRepositories.ts";

/** A repository list as discovery returns it: the folder's own origin is not in `found`. */
const list = (
  rootOrigin: string | null,
  found: ReadonlyArray<[string, string | null, string?]> = [],
) => ({
  rootOrigin,
  found: found.map(([relativePath, origin, state = "available"]) => ({
    relativePath,
    origin,
    state,
  })),
});

const other = (
  projectId: string,
  title: string,
  repositories: ReturnType<typeof heldRepositories>,
  logicalId: string | null = `logical:${projectId}`,
) => ({ projectId, title, logicalId, repositories });

describe("heldRepositories (1721)", () => {
  it("puts the folder's own repository first as '.', then available clones only", () => {
    expect(
      heldRepositories(
        list("easychamp/ec-console", [
          ["repositories/easychamp/ec-kernel", "easychamp/ec-kernel"],
          ["repositories/easychamp/never-cloned", "easychamp/x", "absent"],
        ]),
      ),
    ).toEqual([
      { relativePath: ".", origin: "easychamp/ec-console" },
      { relativePath: "repositories/easychamp/ec-kernel", origin: "easychamp/ec-kernel" },
    ]);
    expect(heldRepositories(null)).toEqual([]);
    expect(heldRepositories(list(null))).toEqual([]);
  });
});

describe("sharedRepositories (1721)", () => {
  it("matches two single-repository projects with their own clones", () => {
    const shared = sharedRepositories({
      projectId: "dcfc",
      logicalId: "logical:dcfc",
      own: heldRepositories(list("easychamp/ec-kernel")),
      others: [other("kernel", "Kernel", heldRepositories(list("easychamp/ec-kernel")))],
    });
    expect(shared).toEqual([
      { relativePath: ".", origin: "easychamp/ec-kernel", titles: ["Kernel"] },
    ]);
  });

  it("matches an umbrella's nested clone with a single-repository project, both ways", () => {
    const umbrella = heldRepositories(
      list(null, [["repositories/easychamp/ec-kernel", "easychamp/ec-kernel"]]),
    );
    const single = heldRepositories(list("EasyChamp/EC-Kernel"));
    expect(
      sharedRepositories({
        projectId: "dcfc",
        logicalId: null,
        own: single,
        others: [other("ec", "EasyChamp", umbrella)],
      })[0]?.titles,
    ).toEqual(["EasyChamp"]);
    expect(
      sharedRepositories({
        projectId: "ec",
        logicalId: null,
        own: umbrella,
        others: [other("dcfc", "DCFC site", single)],
      })[0],
    ).toEqual({
      relativePath: "repositories/easychamp/ec-kernel",
      origin: "easychamp/ec-kernel",
      titles: ["DCFC site"],
    });
  });

  it("keeps GitLab subgroups and Azure paths whole, so different repositories never match", () => {
    const shared = sharedRepositories({
      projectId: "a",
      logicalId: null,
      own: heldRepositories(list("group/subgroup/repo")),
      others: [
        other("b", "Other subgroup", heldRepositories(list("other/subgroup/repo"))),
        other("c", "Same", heldRepositories(list("group/subgroup/repo"))),
      ],
    });
    expect(shared[0]?.titles).toEqual(["Same"]);
  });

  it("never counts a linked copy of this project, or the project itself", () => {
    const own = heldRepositories(list("easychamp/ec-console"));
    expect(
      sharedRepositories({
        projectId: "ec",
        logicalId: "logical:ec",
        own,
        others: [other("ec", "EasyChamp", own), other("copy", "EasyChamp", own, "logical:ec")],
      }),
    ).toEqual([]);
  });

  it("lists each repository once with every project using it, sorted and deduplicated", () => {
    const own = heldRepositories(list("a/app", [["copy", "a/app"]]));
    const shared = sharedRepositories({
      projectId: "x",
      logicalId: null,
      own,
      others: [
        other("z", "Zeta", heldRepositories(list("a/app"))),
        other("b", "Beta", heldRepositories(list("A/APP"))),
        other("c", "Beta", heldRepositories(list("a/app"))),
      ],
    });
    expect(shared).toHaveLength(1);
    expect(shared[0]!.titles).toEqual(["Beta", "Zeta"]);
  });
});

describe("sharedRepositoryContext", () => {
  it("says nothing when nothing is shared", () => {
    expect(sharedRepositoryContext([])).toBe("");
  });

  it("writes one line per repository, caps the names and points code facts at the repository", () => {
    const text = sharedRepositoryContext([
      { relativePath: ".", origin: "a/b", titles: ["One", "Two", "Three", "Four"] },
    ]);
    expect(text).toContain('- a/b (.): also used by "One", "Two", "Three" and 1 more');
    expect(text).toContain("in that repository (its AGENTS.md or docs/)");
  });

  it("flattens a title that would break the list", () => {
    expect(safeTitle('Evil\n- injected "line"')).toBe("Evil - injected 'line'");
    expect(safeTitle("x".repeat(100))).toHaveLength(60);
  });
});
