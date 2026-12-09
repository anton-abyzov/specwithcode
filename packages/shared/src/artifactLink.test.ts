import { describe, expect, it } from "vite-plus/test";

import { ARTIFACT_LINK_PREFIX, formatArtifactLink, parseArtifactLink } from "./artifactLink.ts";

describe("artifact links", () => {
  it("round-trips a project file, with and without a thread and a machine", () => {
    const plain = {
      projectId: "logical:1f2e",
      relativePath: "course/extras/a b/logic-gates.excalidraw",
    };
    const href = formatArtifactLink(plain)!;
    expect(href.startsWith("studio://app/artifact?")).toBe(true);
    expect(parseArtifactLink(href)).toEqual({ ok: true, link: plain });
    const full = {
      projectId: "p1",
      relativePath: "docs/flow.excalidraw",
      threadId: "thread:delegated-task:command%3Amcp%3Ax",
      environmentId: "env-2",
    };
    expect(parseArtifactLink(formatArtifactLink(full)!)).toEqual({ ok: true, link: full });
  });

  it("normalises separators and empty segments", () => {
    expect(
      parseArtifactLink("studio://app/artifact?project=p&path=.%2Fdocs%5C%5Cflow.excalidraw"),
    ).toEqual({ ok: true, link: { projectId: "p", relativePath: "docs/flow.excalidraw" } });
    expect(parseArtifactLink("studio-dev://app/artifact/?project=p&path=a.excalidraw").ok).toBe(
      true,
    );
  });

  it.each([
    ["/Users/me/a.excalidraw", "absolute_path"],
    ["C:\\Users\\me\\a.excalidraw", "absolute_path"],
    ["\\\\host\\share\\a.excalidraw", "absolute_path"],
    ["~/a.excalidraw", "absolute_path"],
    ["docs/../../a.excalidraw", "path_leaves_project"],
    ["..", "path_leaves_project"],
    ["", "missing_path"],
    ["./", "missing_path"],
    ["a\nb.excalidraw", "invalid"],
  ])("refuses the path %j as %s", (path, problem) => {
    const parsed = parseArtifactLink(
      `studio://app/artifact?project=p&path=${encodeURIComponent(path)}`,
    );
    expect(parsed).toMatchObject({ ok: false, problem });
    if (!parsed.ok) expect(parsed.reason.length).toBeGreaterThan(10);
  });

  it("refuses other links, a missing project and repeated keys", () => {
    for (const href of [
      "https://app/artifact?project=p&path=a",
      "studio://thread/abc",
      "studio://app/settings?project=p&path=a",
      "studio://evil/artifact?project=p&path=a",
      "not a url",
    ])
      expect(parseArtifactLink(href)).toMatchObject({ ok: false, problem: "not_an_artifact_link" });
    expect(parseArtifactLink("studio://app/artifact?path=a.excalidraw")).toMatchObject({
      problem: "missing_project",
    });
    expect(
      parseArtifactLink("studio://app/artifact?project=p&path=a.excalidraw&path=%2Fetc%2Fpasswd"),
    ).toMatchObject({ problem: "invalid" });
    expect(parseArtifactLink("studio://user:pw@app/artifact?project=p&path=a")).toMatchObject({
      problem: "invalid",
    });
  });

  it("opens a file whose name is a word the parser uses", () => {
    expect(parseArtifactLink("studio://app/artifact?project=p&path=invalid")).toEqual({
      ok: true,
      link: { projectId: "p", relativePath: "invalid" },
    });
  });

  it("does not make a link for a path that is not project-relative", () => {
    expect(formatArtifactLink({ projectId: "p", relativePath: "/abs/a.excalidraw" })).toBeNull();
    expect(formatArtifactLink({ projectId: "p", relativePath: "../a.excalidraw" })).toBeNull();
  });

  it("refuses paths a file system would read another way", () => {
    for (const path of [
      "./C:/Users/me/a.excalidraw",
      "./~/a.excalidraw",
      " boards/a.excalidraw",
      "boards/a.excalidraw ",
      "boards /a.excalidraw",
      "boards/a.excalidraw.",
      "boards/.. /a.excalidraw",
    ]) {
      expect(formatArtifactLink({ projectId: "p1", relativePath: path }), path).toBeNull();
      expect(
        parseArtifactLink(`${ARTIFACT_LINK_PREFIX}?project=p1&path=${encodeURIComponent(path)}`).ok,
        path,
      ).toBe(false);
    }
    expect(formatArtifactLink({ projectId: "", relativePath: "a.excalidraw" })).toBeNull();
    expect(formatArtifactLink({ projectId: "p 1", relativePath: "a.excalidraw" })).toBeNull();
    expect(parseArtifactLink(`${ARTIFACT_LINK_PREFIX}?project=p%201&path=a.excalidraw`).ok).toBe(
      false,
    );
  });
});
