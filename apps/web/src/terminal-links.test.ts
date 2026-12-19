import { describe, expect, it } from "vite-plus/test";

import {
  collectWrappedTerminalLinkLine,
  extractTerminalLinks,
  isTerminalLinkActivation,
  isTerminalUrl,
  resolvePathLinkTarget,
  type TerminalBufferLineLike,
} from "./terminal-links";

function createBufferLine(text: string, isWrapped = false): TerminalBufferLineLike {
  return {
    isWrapped,
    translateToString: (trimRight = false) => (trimRight ? text.replace(/\s+$/u, "") : text),
  };
}

describe("extractTerminalLinks", () => {
  it("keeps URL priority when paths start before, inside and after URLs", () => {
    const line = "a/b /tmp/https://one.test/x src/c.ts https://two.test/y d/e";
    const expected = ["a/b", "https://one.test/x", "src/c.ts", "https://two.test/y", "d/e"];
    expect(extractTerminalLinks(line)).toEqual(
      expected.map((text) => ({
        kind: text.startsWith("https:") ? "url" : "path",
        text,
        start: line.indexOf(text),
        end: line.indexOf(text) + text.length,
      })),
    );
  });

  it("ignores plain output and trims long unmatched tails without losing balanced pairs", () => {
    expect(extractTerminalLinks("a".repeat(4096))).toEqual([]);
    const url = "https://example.org/a(b)";
    expect(extractTerminalLinks(url + ")".repeat(4096))).toEqual([
      { kind: "url", text: url, start: 0, end: url.length },
    ]);
  });

  it.each([
    ["server.py:48: RuntimeError: missing key", "server.py:48"],
    ["  io_test.go:84: timeout", "io_test.go:84"],
    ["18:33:12 log.go:3: started", "log.go:3"],
    ["go.work:15: malformed use", "go.work:15"],
    ["fr.po:8: invalid escape", "fr.po:8"],
    ["guide.texi:18: unknown macro", "guide.texi:18"],
    ["Index.java:9: warning: unchecked conversion", "Index.java:9"],
    ["View.hx:6: missing field", "View.hx:6"],
    ["rules.ll:38: undefined name", "rules.ll:38"],
    ["m4:deps.m4:14: Warning: extra argument", "deps.m4:14"],
    ["CODE.CBL:7: error: unknown name", "CODE.CBL:7"],
    ["lua: hello.lua:7: invalid value", "hello.lua:7"],
    ["\tfrom init.rake:8:in 'build'", "init.rake:8"],
    ["header.erb:12: syntax error", "header.erb:12"],
    ["run.zsh:14: command not found: xyz", "run.zsh:14"],
    ["Makefile:9: *** target missing", "Makefile:9"],
    ["make: *** [rules.mk:7: help] Error 2", "rules.mk:7"],
    ["ninja: error: test.ninja:9: unexpected token", "test.ninja:9"],
    ["Containerfile:9 DL3000 error: invalid", "Containerfile:9"],
    ["intro.md:7: MD040 Missing language", "intro.md:7"],
    ["notes.rst:9: (ERROR/3) Invalid block", "notes.rst:9"],
    ["readme.txt:8: D001 Long line", "readme.txt:8"],
    ["settings.xml:3: parser error : bad tag", "settings.xml:3"],
    ["gawk: events.awk:7: bad syntax", "events.awk:7"],
    ["mandoc: tool.1:5:2: ERROR: typo", "tool.1:5:2"],
    ["worker: lib test/worker.c:6: init: Assertion 'ok' failed.", "lib test/worker.c:6"],
    ["In file included from lib test/parser.h:2,", "lib test/parser.h:2"],
    ["                 from include.h:3:", "include.h:3"],
    ["psql:sql files/init.sql:8: ERROR: relation missing", "sql files/init.sql:8"],
    ["==321== by 0xC0DE: run (input.cpp:77)", "input.cpp:77"],
    ["reader.cc:6: warning: indent  [whitespace/indent] [3]", "reader.cc:6"],
    ["#2  0x1234 in test () at unit test/main.c:6", "unit test/main.c:6"],
  ])("links only the source location in %s", (line, text) => {
    const start = line.indexOf(text);
    const links = extractTerminalLinks(line);
    expect(links[0]).toEqual({ kind: "path", text, start, end: start + text.length });
    expect(resolvePathLinkTarget(text, "/repo")).toBe("/repo/" + text);
  });

  it.each([
    "see server.py:8: details",
    "copied from temp.h:8,",
    "plain: notes.c:7: read later",
    "In my script.sh line 5:",
    "app.log: 2: not found in cache",
    "gawk: cmd. line:1: invalid",
    "troff:<standard input>:3: warning: invalid",
    "a command (input.cpp:77)",
    "  depends on main.tf line 4, in resource",
    "Makefile:2: warning: unused",
    "notes.md:3: draft",
    "sh: 1: vite: not found",
    "dash: 2: Syntax error: bad substitution",
    "worker: 3: missing: not found",
    "foo .sh: line 2: bad",
    "10.0.0.1:3000 ready",
    "go.work:7",
    "readme.txt:9: unrelated",
    "12:03:04 clock.py:5: hello",
    "make[2]: *** [Makefile:2: build] Error 2",
    "README.md:7 error in draft",
  ])("does not turn prose or incomplete locations into links in %s", (line) =>
    expect(extractTerminalLinks(line)).toEqual([]),
  );

  it.each([
    ["  on state.tf line 3:", "state.tf", "3"],
    ["│   on plan.tf line 9, in resource:", "plan.tf", "9"],
    ["In check.sh line 8:", "check.sh", "8"],
    ["Died at Script.pm line 17.", "Script.pm", "17"],
    ["mawk: input.awk: line 5: syntax error", "input.awk", "5"],
    ["./start.sh: 8: cd: can't cd to folder", "./start.sh", "8"],
    ["./start: 9: missing: not found", "./start", "9"],
    ["deploy.sh: 5: missing: not found", "deploy.sh", "5"],
    ["/tmp/my scripts/task.sh: line 12: failed", "/tmp/my scripts/task.sh", "12"],
    ["./run.fish (line 14): ", "./run.fish", "14"],
    ["release jobs/build.sh: line 2: missing", "release jobs/build.sh", "2"],
  ])("uses the printed filename as the hit area for %s", (line, path, number) => {
    const start = line.indexOf(path);
    expect(extractTerminalLinks(line)).toEqual([
      { kind: "path", text: path + ":" + number, start, end: start + path.length },
    ]);
  });

  it.each([
    ["Error running /usr/bin/start.sh: line 2: failed", "/usr/bin/start.sh"],
    ["warning from ./tools/run.bash: line 9: failed", "./tools/run.bash"],
    ["Step 2 ../scripts/run.sh: line 9: failed", "../scripts/run.sh"],
    ["using ~/scripts/task.sh: line 4: failed", "~/scripts/task.sh"],
    ["dash: 12: cd: can't cd to /missing", "/missing"],
    ["psql:  main file.sql:4: ERROR: failed", "main file.sql:4"],
    ["In file included from  sub dir/api.h:4:", "sub dir/api.h:4"],
  ])("leaves the prefix outside the link for %s", (line, text) => {
    const start = line.indexOf(text);
    expect(extractTerminalLinks(line)).toEqual([
      { kind: "path", text, start, end: start + text.length },
    ]);
  });

  it("keeps URL priority over an embedded diagnostic", () => {
    const url = "https://example.org/(source.c:5)";
    const prefix = "==2== at 0x9: ";
    expect(extractTerminalLinks(prefix + url)).toEqual([
      { kind: "url", text: url, start: prefix.length, end: prefix.length + url.length },
    ]);
  });

  it("keeps a diagnostic from swallowing URLs or suffix links", () => {
    const line = "psql:https://example.com/test.sql:4: ERROR: broken";
    expect(extractTerminalLinks(line).map((link) => link.kind)).toEqual(["url"]);
    expect(
      extractTerminalLinks("psql:/tmp/data files/example.sql:6: ERROR: see src/sql.ts").map(
        (link) => link.text,
      ),
    ).toEqual(["/tmp/data files/example.sql:6", "src/sql.ts"]);
  });

  it("keeps ordinary paths available on long output rows", () => {
    const line = "log.py:2: " + "output ".repeat(600) + "src/module.ts:2";
    expect(extractTerminalLinks(line).map((link) => link.text)).toEqual(["src/module.ts:2"]);
  });

  it("preserves links in a diagnostic message and skips incomplete diagnostic rows", () => {
    const line = "input.py:7: see https://example.org/ref or src/run.py:9";
    expect(extractTerminalLinks(line).map((link) => link.text)).toEqual([
      "input.py:7",
      "https://example.org/ref",
      "src/run.py:9",
    ]);
    expect(extractTerminalLinks(line, { truncated: true }).map((link) => link.text)).toEqual([
      "https://example.org/ref",
      "src/run.py:9",
    ]);
  });

  it("finds http urls and path tokens", () => {
    const line =
      "failed at https://example.com/docs and src/components/ThreadTerminalDrawer.tsx:42";
    expect(extractTerminalLinks(line)).toEqual([
      {
        kind: "url",
        text: "https://example.com/docs",
        start: 10,
        end: 34,
      },
      {
        kind: "path",
        text: "src/components/ThreadTerminalDrawer.tsx:42",
        start: 39,
        end: 81,
      },
    ]);
  });

  it("classifies uppercase schemes as URLs at activation time too", () => {
    expect(isTerminalUrl("HTTPS://example.com/docs")).toBe(true);
    expect(isTerminalUrl("Http://example.com")).toBe(true);
    expect(isTerminalUrl("src/components/main.ts")).toBe(false);
    expect(isTerminalUrl("httpsdocs/readme.md")).toBe(false);
  });

  it("finds URLs regardless of scheme casing", () => {
    expect(extractTerminalLinks("open HTTPS://example.com/docs")).toEqual([
      {
        kind: "url",
        text: "HTTPS://example.com/docs",
        start: 5,
        end: 29,
      },
    ]);
  });

  it("trims trailing punctuation from links", () => {
    const line = "(https://example.com/docs), ./src/main.ts:12.";
    expect(extractTerminalLinks(line)).toEqual([
      {
        kind: "url",
        text: "https://example.com/docs",
        start: 1,
        end: 25,
      },
      {
        kind: "path",
        text: "./src/main.ts:12",
        start: 28,
        end: 44,
      },
    ]);
  });

  it("finds Windows absolute paths with forward slashes", () => {
    const line = "see C:/Users/someone/project/src/file.ts:42 for details";
    const path = "C:/Users/someone/project/src/file.ts:42";
    const start = line.indexOf(path);
    expect(extractTerminalLinks(line)).toEqual([
      {
        kind: "path",
        text: path,
        start,
        end: start + path.length,
      },
    ]);
  });

  it.each([
    "src\\main.ts:12:3",
    ".\\src\\main.ts:12",
    "..\\src\\main.ts",
    "~\\project\\main.ts",
    "\\\\server\\share\\main.ts:12",
    "C:\\Users\\dev\\项目\\main.ts:12",
    "项目/组件/main.ts:12",
    "проект\\исходники\\main.ts:12",
    "cafe\u0301/components/main.ts:12",
  ])("finds the whole Windows or Unicode path %s", (path) => {
    const line = `error at ${path}: cannot compile`;
    expect(extractTerminalLinks(line)).toEqual([
      { kind: "path", text: path, start: 9, end: 9 + path.length },
    ]);
  });

  it("trims trailing punctuation from Windows forward-slash paths", () => {
    const line = "(C:/tmp/x.ts).";
    expect(extractTerminalLinks(line)).toEqual([
      {
        kind: "path",
        text: "C:/tmp/x.ts",
        start: 1,
        end: 12,
      },
    ]);
  });

  it("keeps a trailing colon on URLs", () => {
    expect(extractTerminalLinks("GET https://example.test/items/foo:")).toEqual([
      { kind: "url", text: "https://example.test/items/foo:", start: 4, end: 35 },
    ]);
  });

  it.each([
    ["./main.go:10:5: undefined: x", "./main.go:10:5"],
    ["/home/dev/app/src/main.c:10:5: error: expected ';'", "/home/dev/app/src/main.c:10:5"],
    ["C:\\dev\\app\\src\\main.c:10:5: error: expected ';'", "C:\\dev\\app\\src\\main.c:10:5"],
    ["wrote ./out/report.txt:", "./out/report.txt"],
  ])("drops the colon that ends a compiler diagnostic location in %s", (line, text) => {
    const start = line.indexOf(text);
    expect(extractTerminalLinks(line)).toEqual([
      { kind: "path", text, start, end: start + text.length },
    ]);
  });
});

describe("collectWrappedTerminalLinkLine", () => {
  it("reconstructs a wrapped line from any physical row", () => {
    const firstSegment = "see https://example.com/a";
    const secondSegment = "/bc?x=1";
    const lines = [
      createBufferLine("prompt> "),
      createBufferLine(firstSegment),
      createBufferLine(secondSegment, true),
      createBufferLine("done"),
    ];

    const fromFirstRow = collectWrappedTerminalLinkLine(2, (index) => lines[index]);
    const fromWrappedRow = collectWrappedTerminalLinkLine(3, (index) => lines[index]);

    expect(fromFirstRow).toEqual({
      text: `${firstSegment}${secondSegment}`,
      segments: [
        {
          bufferLineNumber: 2,
          text: firstSegment,
          startIndex: 0,
          endIndex: firstSegment.length,
        },
        {
          bufferLineNumber: 3,
          text: secondSegment,
          startIndex: firstSegment.length,
          endIndex: firstSegment.length + secondSegment.length,
        },
      ],
    });
    expect(fromWrappedRow).toEqual(fromFirstRow);
  });

  it("preserves trailing spaces on continued segments for downstream offsets", () => {
    const firstSegment = "prefix   ";
    const secondSegment = "https://example.com/path";
    const lines = [createBufferLine(firstSegment), createBufferLine(secondSegment, true)];

    const wrappedLine = collectWrappedTerminalLinkLine(2, (index) => lines[index]);

    expect(wrappedLine?.text).toBe(`${firstSegment}${secondSegment}`);
    expect(extractTerminalLinks(wrappedLine?.text ?? "")).toEqual([
      {
        kind: "url",
        text: secondSegment,
        start: firstSegment.length,
        end: firstSegment.length + secondSegment.length,
      },
    ]);
  });
});

describe("resolvePathLinkTarget", () => {
  it.each([
    ["src\\main.ts:12:3", "C:\\Users\\dev\\project\\src\\main.ts:12:3"],
    [".\\src\\main.ts:12", "C:\\Users\\dev\\project\\src\\main.ts:12"],
    ["..\\shared\\main.ts", "C:\\Users\\dev\\shared\\main.ts"],
  ])("resolves Windows relative path %s", (path, expected) => {
    expect(resolvePathLinkTarget(path, "C:\\Users\\dev\\project")).toBe(expected);
  });

  it.each(["c:\\users\\dev\\project", "c:/users/dev/project"])(
    "expands both home path separators from %s without case-sensitive matching",
    (cwd) => {
      expect(resolvePathLinkTarget("~/src/main.ts:12", cwd)).toBe(
        "c:\\users\\dev\\src\\main.ts:12",
      );
      expect(resolvePathLinkTarget("~\\src\\main.ts:12", cwd)).toBe(
        "c:\\users\\dev\\src\\main.ts:12",
      );
    },
  );

  it("resolves relative paths with a forward-slash Windows cwd", () => {
    expect(resolvePathLinkTarget("src/main.ts:12", "C:/Users/dev/project")).toBe(
      "C:\\Users\\dev\\project\\src\\main.ts:12",
    );
  });

  it("resolves relative paths against cwd", () => {
    expect(
      resolvePathLinkTarget("src/components/ThreadTerminalDrawer.tsx:42:7", "/Users/dev/project"),
    ).toBe("/Users/dev/project/src/components/ThreadTerminalDrawer.tsx:42:7");
  });

  it("keeps absolute paths unchanged", () => {
    expect(resolvePathLinkTarget("/Users/dev/project/src/main.ts:12", "/Users/dev/project")).toBe(
      "/Users/dev/project/src/main.ts:12",
    );
  });

  it("keeps Windows absolute paths with forward slashes unchanged", () => {
    expect(
      resolvePathLinkTarget("C:/Users/dev/project/src/main.ts:12", "C:\\Users\\dev\\project"),
    ).toBe("C:/Users/dev/project/src/main.ts:12");
  });

  it("keeps the line and column of a compiler diagnostic", () => {
    const [link] = extractTerminalLinks("/Users/dev/project/main.c:10:5: error: expected ';'");
    expect(resolvePathLinkTarget(link?.text ?? "", "/Users/dev/project")).toBe(
      "/Users/dev/project/main.c:10:5",
    );
  });
});

describe("isTerminalLinkActivation", () => {
  it("requires cmd on macOS", () => {
    expect(
      isTerminalLinkActivation(
        {
          metaKey: true,
          ctrlKey: false,
        },
        "MacIntel",
      ),
    ).toBe(true);
    expect(
      isTerminalLinkActivation(
        {
          metaKey: false,
          ctrlKey: true,
        },
        "MacIntel",
      ),
    ).toBe(false);
  });

  it("requires ctrl on non-macOS", () => {
    expect(
      isTerminalLinkActivation(
        {
          metaKey: false,
          ctrlKey: true,
        },
        "Win32",
      ),
    ).toBe(true);
    expect(
      isTerminalLinkActivation(
        {
          metaKey: true,
          ctrlKey: false,
        },
        "Linux",
      ),
    ).toBe(false);
  });
});
