import { describe, expect, it, vi } from "vite-plus/test";

import {
  type ShareBundlePathConflict,
  SHARE_BUNDLE_MAX_PATH_BYTES,
  shareBundlePath,
  shareBundlePathConflict,
  shareBundlePathKey,
} from "./shareBundlePath.ts";

const reasonOf = (path: string) => {
  const result = shareBundlePath(path);
  return result.ok ? null : result.reason;
};

describe("shareBundlePath (1930 AC-05)", () => {
  it("passes ordinary relative paths exactly as written", () => {
    for (const path of [
      "index.html",
      "week 1/notes.md",
      "media/intro.mp4",
      "données/café.json",
      ".hidden/file",
      "console.txt",
      "com10.txt",
      "a".repeat(255),
    ]) {
      expect(shareBundlePath(path), path).toEqual({ ok: true, path });
    }
  });

  it.each([
    ["", "empty"],
    ["/etc/passwd", "leading-slash"],
    ["a\\b.txt", "backslash"],
    ["C:notes.txt", "drive-letter"],
    ["a//b", "empty-segment"],
    ["a/", "empty-segment"],
    ["./a", "dot-segment"],
    ["a/../b", "dot-segment"],
    ["a/b\u0000.txt", "control-character"],
    ["a/b\n.txt", "control-character"],
    ["a/\u0085b", "control-character"],
    ["a/\ud800b", "malformed"],
    ["what?.txt", "reserved-character"],
    ["a<b", "reserved-character"],
    ["a>b", "reserved-character"],
    ["ab:c", "reserved-character"],
    ['a"b', "reserved-character"],
    ["a|b", "reserved-character"],
    ["a*b", "reserved-character"],
    ["notes./a.txt", "trailing-dot-or-space"],
    ["notes /a.txt", "trailing-dot-or-space"],
    ["a/file.", "trailing-dot-or-space"],
    ["CON", "device-name"],
    ["docs/nul.txt", "device-name"],
    ["Aux.tar.gz", "device-name"],
    ["com1", "device-name"],
    ["LPT9.log", "device-name"],
    [`${"a".repeat(256)}/b`, "segment-too-long"],
    // 2-byte characters: 128 of them are 256 bytes in one name.
    ["é".repeat(128), "segment-too-long"],
    [Array.from({ length: 6 }, () => "a".repeat(100)).join("/"), "too-long"],
  ])("refuses %j as %s", (path, reason) => {
    expect(reasonOf(path)).toBe(reason);
  });

  it("counts the whole path in bytes and never trims it to fit", () => {
    const longest = `${"a".repeat(255)}/${"b".repeat(254)}/c`;
    expect(new TextEncoder().encode(longest).length).toBeLessThanOrEqual(
      SHARE_BUNDLE_MAX_PATH_BYTES,
    );
    expect(reasonOf(longest)).toBeNull();
    expect(reasonOf(`${longest}c`)).toBe("too-long");
  });
});

describe("shareBundlePathConflict (1930 AC-05)", () => {
  it("folds case and normalization into one key", () => {
    expect(shareBundlePathKey("Notes/Café.MD")).toBe(shareBundlePathKey("notes/café.md"));
  });

  it("lets distinct paths through", () => {
    expect(shareBundlePathConflict(["a/b.txt", "a/c.txt", "ab", "a.b/c"])).toBeNull();
  });

  it("refuses two paths that are one file after case folding", () => {
    expect(shareBundlePathConflict(["docs/Readme.md", "x", "docs/README.md"])).toEqual({
      kind: "same-name",
      first: "docs/Readme.md",
      second: "docs/README.md",
    });
  });

  it("refuses a composed and a decomposed spelling of one name", () => {
    expect(shareBundlePathConflict(["café.txt", "café.txt"])?.kind).toBe("same-name");
  });

  it("refuses a path that is a folder prefix of another, in either order and any case", () => {
    expect(shareBundlePathConflict(["a/b", "a/b/c"])).toEqual({
      kind: "folder-and-file",
      first: "a/b",
      second: "a/b/c",
    });
    expect(shareBundlePathConflict(["A/B/c", "a/b"])?.kind).toBe("folder-and-file");
  });
});

it("folds compatibility forms and default ignorables for duplicates and prefixes", () => {
  for (const mark of ["\u200b", "\u200c", "\u200d", "\ufeff", "\u00ad", "\ufe0f"]) {
    expect(shareBundlePathKey("AGENT" + mark + "ſ.md")).toBe("agents.md");
  }
  expect(shareBundlePathKey("e\u200b\u0301")).toBe("é");
  for (const part of ["\u200b", ".\u200b", "..\u200b"])
    expect(shareBundlePath("a/" + part + "/file").ok).toBe(false);
  expect(shareBundlePathConflict(["K/ſ", "k/S"])?.kind).toBe("same-name");
  expect(shareBundlePathConflict([".vſcode", ".VSCode/settings.json"])?.kind).toBe(
    "folder-and-file",
  );
  // Turkish dotless i has no default case fold to i. Its Git lookalike
  // is separately refused at the policy boundary.
  expect(shareBundlePathKey(".gıt")).not.toBe(shareBundlePathKey(".GIT"));
  expect(shareBundlePathConflict(["ı.txt", "i.txt"])).toBeNull();
});

it("checks all 20,000 paths for folder spellings, including nested prefixes", () => {
  const paths = Array.from({ length: 20_000 }, (_, i) => "root/Docs/" + i + "/file");
  // Count just the synchronous check, including the cache of parent spellings.
  const lookups = vi.spyOn(Map.prototype, "get");
  let count: number;
  let conflict;
  try {
    conflict = shareBundlePathConflict(paths);
    count = lookups.mock.calls.length;
  } finally {
    lookups.mockRestore();
  }
  expect(conflict).toBeNull();
  expect(count).toBeGreaterThanOrEqual(paths.length);
  expect(count).toBeLessThanOrEqual(paths.length * 7);
  paths[19_999] = "root/docs/end/other";
  expect(shareBundlePathConflict(paths)).toEqual({
    kind: "folder-spelling",
    first: paths[0],
    second: paths[19_999],
  });
  expect(shareBundlePathConflict(["Docs/a.txt", "Docs/b.txt"])).toBeNull();
  expect(shareBundlePathConflict(["a／b/c", "a／b/d"])).toBeNull();
});

it("keeps compatibility slashes inside their original segment", () => {
  for (const name of ["℅", "℀", "℁", "℆"]) {
    expect(shareBundlePathConflict([name + "/sub1/a.txt", name + "/sub2/b.txt"])).toBeNull();
    expect(shareBundlePathConflict([name + "x", name.normalize("NFKC") + "x"])).toBeNull();
  }
  expect(shareBundlePathConflict(["c/foo.txt", "℅/bar.txt"])).toBeNull();
  expect(shareBundlePathConflict(["℅x", "c/ox"])).toBeNull();
  expect(shareBundlePathConflict(["Docs/a.txt", "docs/b.txt"])?.kind).toBe("folder-spelling");
  expect(shareBundlePathConflict(["a/b", "a/b/c"])?.kind).toBe("folder-and-file");
});

it("checks 20,000 files under 250 shared folders without walking every prefix again", () => {
  const base = "a/".repeat(250);
  const paths = Array.from({ length: 20_000 }, (_, i) => base + i + ".txt");
  const lookups = vi.spyOn(Map.prototype, "get");
  let conflict;
  let count: number;
  try {
    conflict = shareBundlePathConflict(paths);
    count = lookups.mock.calls.length;
  } finally {
    lookups.mockRestore();
  }
  expect(conflict).toBeNull();
  // Parent and file per path, plus three lookups per distinct ancestor.
  expect(count).toBeLessThanOrEqual(2 * paths.length + 3 * 250);
});

// Reference from 8281fc70b. Only use on small, bounded inputs.
function referenceConflict(paths: ReadonlyArray<string>): ShareBundlePathConflict | null {
  // A compatibility character can fold to text containing "/". Only a
  // literal separator in the source creates a boundary. NUL is forbidden.
  const files = new Map<string, string>();
  type Prefix = { key: string; first?: string };
  const prefixes = new Map<string, Prefix>();
  // Paths are byte-bounded. Each distinct directory needs one fold, even
  // when every file is in a different child of the same deep directory.
  const prefixOf = (spelling: string): Prefix => {
    const known = prefixes.get(spelling);
    if (known !== undefined) return known;
    const slash = spelling.lastIndexOf("/");
    const parent = slash < 0 ? "" : prefixOf(spelling.slice(0, slash)).key + "\0";
    const prefix = { key: parent + shareBundlePathKey(spelling.slice(slash + 1)) };
    prefixes.set(spelling, prefix);
    return prefix;
  };
  for (const path of paths) {
    const slash = path.lastIndexOf("/");
    const parent = slash < 0 ? null : prefixOf(path.slice(0, slash));
    if (parent) parent.first ??= path;
    const key = (parent ? parent.key + "\0" : "") + shareBundlePathKey(path.slice(slash + 1));
    const taken = files.get(key);
    if (taken !== undefined) return { kind: "same-name", first: taken, second: path };
    files.set(key, path);
  }
  const folders = new Map<string, { spelling: string; first: string }>();
  for (const [raw, { key: folded, first: path }] of prefixes) {
    if (path === undefined) continue;
    let spelling = raw;
    let key = folded;
    while (true) {
      const previous = folders.get(key);
      if (previous) {
        // An identical prefix also proves every ancestor has been checked.
        if (previous.spelling === spelling) break;
        return { kind: "folder-spelling", first: previous.first, second: path };
      }
      const file = files.get(key);
      if (file !== undefined) return { kind: "folder-and-file", first: file, second: path };
      folders.set(key, { spelling, first: path });
      const slash = spelling.lastIndexOf("/");
      if (slash < 0) break;
      spelling = spelling.slice(0, slash);
      key = key.slice(0, key.lastIndexOf("\0"));
    }
  }
  return null;
}

it("agrees with the prior conflict check on 5,000 deterministic small selections", () => {
  let seed = 1930;
  const pick = (limit: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed * limit) / 2 ** 32);
  };
  const parts = [
    "a",
    "A",
    "aa",
    "b",
    "C",
    "c",
    "x",
    "café",
    "cafe\u0301",
    "℅",
    "℆",
    "o",
    "ſ",
    "S",
    "ß",
    "ss",
    "日本語",
    "Å",
    "A\u030a",
  ];
  const coverage = new Set<string>();
  for (let i = 0; i < 5000; i++) {
    const names = Array.from({ length: 2 + pick(8) }, () =>
      Array.from({ length: 1 + pick(5) }, () => parts[pick(parts.length)]!).join("/"),
    );
    const previous = referenceConflict(names);
    const current = shareBundlePathConflict(names);
    coverage.add(current?.kind ?? "ok");
    // Multiple valid conflicts can change which pair sorts first. In that
    // case the reference must independently confirm the reported witnesses.
    expect(current === null).toBe(previous === null);
    if (current) {
      const pair = [current.first, current.second];
      expect(referenceConflict(pair)).toEqual(current);
      if (previous?.kind === "same-name" || names.length === 2) expect(current).toEqual(previous);
      if (current.kind === "folder-spelling")
        expect(names.indexOf(current.first)).toBeLessThan(names.indexOf(current.second));
    }
  }
  expect(coverage).toEqual(new Set(["ok", "same-name", "folder-and-file", "folder-spelling"]));
});

it("handles 20,000 disjoint 511-byte paths at depth 255", () => {
  const paths = Array.from(
    { length: 20_000 },
    (_, i) => i.toString(36).padStart(3, "0") + "/a".repeat(254),
  );
  expect(paths[0]!.length).toBe(511);
  expect(shareBundlePathConflict(paths)).toBeNull();
});
