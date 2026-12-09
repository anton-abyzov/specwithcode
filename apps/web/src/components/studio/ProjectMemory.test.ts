import { describe, expect, it } from "vite-plus/test";
import { memorySyncBadges, toggleLocalOnlyMemoryFile } from "./ProjectMemory";

describe("project memory names", () => {

  it("returns clear badges for localOnly and secretDetected memory files", () => {
    expect(memorySyncBadges({})).toEqual([]);
    expect(memorySyncBadges({ localOnly: true })).toEqual([
      { kind: "local-only", label: "Kept on this machine" },
    ]);
    expect(memorySyncBadges({ secretDetected: true })).toEqual([
      { kind: "secret-excluded", label: "Secret detected · not synced" },
    ]);
    expect(memorySyncBadges({ localOnly: true, secretDetected: true })).toEqual([
      { kind: "local-only", label: "Kept on this machine" },
      { kind: "secret-excluded", label: "Secret detected · not synced" },
    ]);
  });

  it("toggles Keep on this machine cleanly without duplicates", () => {
    expect(toggleLocalOnlyMemoryFile([], "user_private.md", true)).toEqual(["user_private.md"]);
    expect(
      toggleLocalOnlyMemoryFile(["user_private.md", "notes.md"], "user_private.md", true),
    ).toEqual(["notes.md", "user_private.md"]);
    expect(
      toggleLocalOnlyMemoryFile(["notes.md", "user_private.md"], "user_private.md", false),
    ).toEqual(["notes.md"]);
  });
});
