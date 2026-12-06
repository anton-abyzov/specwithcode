import { describe, expect, it } from "vite-plus/test";

import {
  isMemoryHidden,
  memoryDay,
  memoryKindFromName,
  memoryMetaOf,
  memoryMetaProblem,
  memoryStatusOn,
  trimToWholeLines,
} from "./projectMemoryMeta.ts";

describe("project memory frontmatter", () => {
  it("reads a file without frontmatter as an active note of the kind its name says", () => {
    expect(memoryMetaOf("decision_install_path.md", "# Install path\n\nText.")).toEqual({
      kind: "decision",
      status: "active",
      supersedes: [],
      supersededBy: null,
      expiresAt: null,
      tags: [],
    });
    expect(memoryKindFromName("feedback_show_media_inline.md")).toBe("feedback");
    expect(memoryKindFromName("process-rules.md")).toBe("other");
    expect(memoryKindFromName("other_notes.md")).toBe("other");
  });

  it("reads every known field and ignores the ones it does not know", () => {
    const content = [
      "---",
      "name: Single release track",
      "description: status: active in the description is not the status",
      "kind: decision",
      "status: superseded",
      "superseded_by: decision_one_release_channel.md",
      "supersedes: [decision_a.md, 'decision_b.md']",
      "expires_at: 2026-12-12",
      "tags: [Releases, desktop]",
      "---",
      "",
      "Body with status: active in it.",
    ].join("\n");
    expect(memoryMetaOf("reference_named_otherwise.md", content)).toEqual({
      kind: "decision",
      status: "superseded",
      supersedes: ["decision_a.md", "decision_b.md"],
      supersededBy: "decision_one_release_channel.md",
      expiresAt: "2026-12-12",
      tags: ["releases", "desktop"],
    });
  });

  it("reads block lists, hyphenated keys and the older type field, nested or not", () => {
    const content = [
      "---",
      "name: x",
      "metadata:",
      "  type: reference",
      "  status: superseded",
      "superseded-by: b.md",
      "tags:",
      "  - sync",
      "  - machines",
      "---",
      "Body",
    ].join("\r\n");
    const meta = memoryMetaOf("notes.md", content);
    expect(meta.kind).toBe("reference");
    // A nested status belongs to something else; only the file's own key counts.
    expect(meta.status).toBe("active");
    expect(meta.supersededBy).toBe("b.md");
    expect(meta.tags).toEqual(["sync", "machines"]);
    expect(memoryMetaOf("notes.md", "---\ntype: feedback\n---\nBody").kind).toBe("feedback");
  });

  it("splits a list before it strips quotes or shortens an entry", () => {
    const names = Array.from(
      { length: 12 },
      (_, at) => `decision_a_rather_long_file_name_${at}.md`,
    );
    const quoted = memoryMetaOf(
      "decision_x.md",
      `---\nsupersedes: "a.md", "b.md"\ntags: ['One', "two"]\n---\n`,
    );
    expect(quoted.supersedes).toEqual(["a.md", "b.md"]);
    expect(quoted.tags).toEqual(["one", "two"]);
    const inline = memoryMetaOf("decision_x.md", `---\nsupersedes: [${names.join(", ")}]\n---\n`);
    expect(inline.supersedes).toEqual(names);
    const block = memoryMetaOf(
      "decision_x.md",
      `---\nsupersedes:\n${names.map((name) => `  - "${name}"`).join("\n")}\n---\n`,
    );
    expect(block.supersedes).toEqual(names);
  });

  it("only reads a block that opens the file", () => {
    const content = "# Title\n\n---\nstatus: superseded\n---\n";
    expect(memoryMetaOf("project_x.md", content).status).toBe("active");
    expect(memoryMetaOf("project_x.md", "---\nstatus: superseded\n").status).toBe("active");
  });

  it("treats unreadable values as absent when reading and names them when saving", () => {
    const content = "---\nstatus: retired\nexpires_at: next week\n---\nBody";
    expect(memoryMetaOf("decision_x.md", content)).toMatchObject({
      status: "active",
      expiresAt: null,
    });
    expect(memoryMetaProblem(content)).toContain('status "retired"');
    expect(memoryMetaProblem("---\nexpires_at: next week\n---\n")).toContain("YYYY-MM-DD");
    expect(memoryMetaProblem("---\nexpires_at: 2026-02-30\n---\n")).toContain("not a date");
    expect(
      memoryMetaProblem("---\nstatus: Expired\nexpires_at: 2026-12-01\n---\n"),
    ).toBeUndefined();
    expect(memoryMetaProblem("# No frontmatter\nstatus: whatever")).toBeUndefined();
    expect(memoryMetaProblem("---\nname: x\nmetadata:\n  status: odd\n---\n")).toBeUndefined();
  });

  it("accepts a date with a time and refuses impossible days", () => {
    expect(memoryDay("2026-12-12T08:00:00Z")).toBe("2026-12-12");
    expect(memoryDay("2026-13-01")).toBeNull();
    expect(memoryDay("12/12/2026")).toBeNull();
  });

  it("hides replaced notes and notes past their last day", () => {
    const active = memoryMetaOf("decision_x.md", "---\nexpires_at: 2026-12-12\n---\n");
    expect(isMemoryHidden(active, "2026-12-12")).toBe(false);
    expect(isMemoryHidden(active, "2026-12-13")).toBe(true);
    expect(memoryStatusOn(active, "2026-12-13")).toBe("expired");
    for (const status of ["superseded", "expired", "archived"]) {
      const meta = memoryMetaOf("decision_x.md", `---\nstatus: ${status}\n---\n`);
      expect(isMemoryHidden(meta, "2026-01-01")).toBe(true);
      expect(memoryStatusOn(meta, "2026-01-01")).toBe(status);
    }
  });
});

describe("trimToWholeLines", () => {
  it("returns text that fits unchanged", () => {
    expect(trimToWholeLines("one\ntwo\n", 20)).toEqual({ text: "one\ntwo\n", trimmed: false });
  });

  it("ends on the last whole line within the limit", () => {
    expect(trimToWholeLines("one\ntwo\nthree\nfour", 10)).toEqual({
      text: "one\ntwo",
      trimmed: true,
    });
  });

  it("cuts one over-long line without splitting a surrogate pair", () => {
    const trimmed = trimToWholeLines(`ab${"😀".repeat(4)}`, 5);
    expect(trimmed).toEqual({ text: "ab😀", trimmed: true });
  });
});
