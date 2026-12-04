import { assert, describe, it } from "@effect/vitest";

import {
  matchProject,
  oneLine,
  parseDurationMs,
  parseToolArguments,
  table,
  localThreadIdFromRef,
  threadIdFromRef,
} from "./toolCommand.ts";

const projects = [
  { id: "project-1", title: "Shop", workspaceRoot: "/work/shop" },
  { id: "project-2", title: "Shop API", workspaceRoot: "/work/shop/api" },
  { id: "project-3", title: "shop", workspaceRoot: "/work/other" },
];

describe("toolCommand", () => {
  it("reads durations with a unit and refuses anything else", () => {
    assert.strictEqual(parseDurationMs("90s"), 90_000);
    assert.strictEqual(parseDurationMs("10m"), 600_000);
    assert.strictEqual(parseDurationMs("2h"), 7_200_000);
    assert.strictEqual(parseDurationMs("1d"), 86_400_000);
    assert.strictEqual(parseDurationMs("1500ms"), 1_500);
    assert.strictEqual(parseDurationMs("10"), null);
    assert.strictEqual(parseDurationMs("0s"), null);
    assert.strictEqual(parseDurationMs("soon"), null);
  });

  it("builds tool arguments from JSON and key=value pairs, pairs winning", () => {
    assert.deepStrictEqual(
      parseToolArguments(
        [
          "limit=5",
          "settled=false",
          "title=hello world",
          'statuses=["idle"]',
          "id:=007",
          "none=null",
        ],
        '{"limit":1,"projectId":"p"}',
      ),
      {
        ok: true,
        value: {
          limit: 5,
          projectId: "p",
          settled: false,
          title: "hello world",
          statuses: ["idle"],
          id: "007",
          none: null,
        },
      },
    );
    assert.strictEqual(parseToolArguments(["oops"], undefined).ok, false);
    assert.strictEqual(parseToolArguments([], "[1]").ok, false);
    assert.strictEqual(parseToolArguments([], "{").ok, false);
    assert.deepStrictEqual(parseToolArguments([], undefined), { ok: true, value: {} });
  });

  it("names a project by id, folder or unique title, else by the working directory", () => {
    const match = (ref: string | undefined, cwd = "/elsewhere", refPath?: string) =>
      matchProject({ projects, ref, cwd, ...(refPath === undefined ? {} : { refPath }) });
    assert.deepStrictEqual(match("project-2"), { ok: true, project: projects[1]! });
    assert.deepStrictEqual(match("/work/shop"), { ok: true, project: projects[0]! });
    assert.deepStrictEqual(match("api", "/work/shop", "/work/shop/api"), {
      ok: true,
      project: projects[1]!,
    });
    assert.deepStrictEqual(match("shop api"), { ok: true, project: projects[1]! });
    // Two projects share the title "shop" in different cases: ask for the id.
    const ambiguous = match("Shop");
    assert.strictEqual(ambiguous.ok, false);
    assert.include(ambiguous.ok ? "" : ambiguous.reason, "project-1, project-3");
    // The innermost project that holds the working directory wins.
    assert.deepStrictEqual(match(undefined, "/work/shop/api/src"), {
      ok: true,
      project: projects[1]!,
    });
    assert.deepStrictEqual(match(undefined, "/work/shop/web"), { ok: true, project: projects[0]! });
    // A sibling whose name only starts the same is not inside it.
    assert.strictEqual(match(undefined, "/work/shop-old").ok, false);
    assert.strictEqual(match("missing").ok, false);
    // A symlinked folder matches in either spelling.
    const linked = [
      { id: "p", title: "Demo", workspaceRoot: "/tmp/demo", realRoot: "/private/tmp/demo" },
    ];
    assert.strictEqual(
      matchProject({ projects: linked, ref: undefined, cwd: ["/private/tmp/demo/src"] }).ok,
      true,
    );
    assert.strictEqual(
      matchProject({ projects: linked, ref: ".", cwd: "/x", refPath: ["/private/tmp/demo"] }).ok,
      true,
    );
  });

  it("takes a thread id from an id or a studio link", () => {
    assert.strictEqual(threadIdFromRef(" thread-1 "), "thread-1");
    assert.strictEqual(
      threadIdFromRef("[Fix](studio://thread/abc%3A1)"),
      "studio://thread/abc%3A1",
    );
    assert.strictEqual(threadIdFromRef("studio://thread/abc"), "studio://thread/abc");
    assert.strictEqual(localThreadIdFromRef("thread-3"), "thread-3");
    assert.strictEqual(localThreadIdFromRef("[Fix](studio://thread/abc%3A1)"), "abc:1");
    assert.strictEqual(localThreadIdFromRef("studio://thread/env-2/abc"), null);
  });

  it("prints aligned tables and one-line text", () => {
    assert.strictEqual(
      table(
        ["A", "LONGER"],
        [
          ["1", "x"],
          ["222", "y z"],
        ],
      ),
      ["A    LONGER", "1    x", "222  y z"].join("\n"),
    );
    assert.strictEqual(oneLine("a\n  b   c", 20), "a b c");
    assert.strictEqual(oneLine("abcdefgh", 5), "abcd…");
  });
});
