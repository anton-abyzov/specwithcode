import { describe, expect, it } from "vite-plus/test";

import {
  artifactLinkInValue,
  bufferEarlyOpenFiles,
  isOpenableFilePath,
  openRequestsInArgv,
} from "./DesktopOpenFile.ts";

const file = () => ({ isFile: () => true });
const folder = () => ({ isFile: () => false });
const board =
  process.platform === "win32" ? "C:\\boards\\plan.excalidraw" : "/boards/plan.excalidraw";

describe("isOpenableFilePath", () => {
  it("accepts an absolute path of an existing board, whatever the case of its extension", () => {
    expect(isOpenableFilePath(board, file)).toBe(true);
    expect(isOpenableFilePath(board.replace(".excalidraw", ".EXCALIDRAW"), file)).toBe(true);
  });

  it("refuses a URL, a flag and a relative path even when they end like a board", () => {
    for (const value of [
      "studio://app/artifact?project=p&path=a.excalidraw",
      "file:///boards/plan.excalidraw",
      "https://example.com/plan.excalidraw",
      "--open=/boards/plan.excalidraw",
      "-/boards/plan.excalidraw",
      "plan.excalidraw",
      "./plan.excalidraw",
    ])
      expect(isOpenableFilePath(value, file)).toBe(false);
  });

  it("refuses another type, a folder, a missing file, a NUL byte and a value that is not text", () => {
    expect(isOpenableFilePath(board.replace(".excalidraw", ".json"), file)).toBe(false);
    expect(isOpenableFilePath(board, folder)).toBe(false);
    expect(isOpenableFilePath(board, () => undefined)).toBe(false);
    expect(isOpenableFilePath(`${board}\0`, file)).toBe(false);
    expect(isOpenableFilePath(undefined, file)).toBe(false);
    expect(isOpenableFilePath(`/${"a".repeat(5000)}.excalidraw`, file)).toBe(false);
  });

  it("refuses a path it cannot read", () => {
    expect(
      isOpenableFilePath(board, () => {
        throw new Error("EACCES");
      }),
    ).toBe(false);
  });
});

describe("a file the system named itself", () => {
  it("is passed on whatever its type, so the window can name what it does not open", () => {
    const sheet = board.replace(".excalidraw", ".xlsx");
    expect(isOpenableFilePath(sheet, file)).toBe(false);
    expect(isOpenableFilePath(sheet, file, true)).toBe(true);
    expect(isOpenableFilePath(sheet, folder, true)).toBe(false);
    expect(isOpenableFilePath("--flag.xlsx", file, true)).toBe(false);
  });
});

describe("artifactLinkInValue", () => {
  it("keeps a well-formed project-file link of this build's scheme", () => {
    const link = "studio://app/artifact?project=p1&path=diagrams%2Fplan.excalidraw";
    expect(artifactLinkInValue(link, "studio")).toBe(link);
    expect(artifactLinkInValue(link, "studio-dev")).toBeNull();
  });

  it("passes on a link with a full path or a parent segment, so the window can say why", () => {
    for (const link of [
      "studio://app/artifact?project=p1&path=%2Fetc%2Fhosts",
      "studio://app/artifact?project=p1&path=..%2Fa",
      "STUDIO://APP/artifact?path=a.excalidraw",
    ]) {
      expect(artifactLinkInValue(link, "studio"), link).toBe(link);
    }
  });

  it("drops another route, another host and anything that is not an address", () => {
    expect(artifactLinkInValue("studio://app/artifact-app/0123", "studio")).toBeNull();
    expect(artifactLinkInValue("studio://app/artifacts?project=p1", "studio")).toBeNull();
    expect(artifactLinkInValue("studio://other/artifact?project=p1", "studio")).toBeNull();
    expect(artifactLinkInValue("studio://app/", "studio")).toBeNull();
    expect(artifactLinkInValue(board, "studio")).toBeNull();
    expect(artifactLinkInValue(42, "studio")).toBeNull();
  });
});

describe("openRequestsInArgv", () => {
  it("reads boards and links from a launch, skipping the executable, flags and the dev entry script", () => {
    const link = "studio://app/artifact?project=p1&path=a.excalidraw";
    expect(
      openRequestsInArgv(
        ["/Applications/App", "apps/desktop/dist/main.js", "--inspect", board, link],
        "studio",
        file,
      ),
    ).toEqual([
      { kind: "file", path: board },
      { kind: "link", url: link },
    ]);
  });

  it.skipIf(process.platform === "win32")(
    "reads a local file address as its path, and never another host's",
    () => {
      expect(
        openRequestsInArgv(
          ["/app", "file:///boards/my%20plan.excalidraw", "file://localhost/boards/b.excalidraw"],
          "studio",
          file,
        ),
      ).toEqual([
        { kind: "file", path: "/boards/my plan.excalidraw" },
        { kind: "file", path: "/boards/b.excalidraw" },
      ]);
      expect(
        openRequestsInArgv(["/app", "file://elsewhere/boards/a.excalidraw"], "studio", file),
      ).toEqual([]);
    },
  );
});

describe("bufferEarlyOpenFiles", () => {
  it("keeps the files that arrive before the app is ready and returns each once", () => {
    const listeners = new Map<string, (event: { preventDefault(): void }, value: string) => void>();
    const early = bufferEarlyOpenFiles({
      on: (event, listener) => listeners.set(event, listener),
      removeListener: (event) => listeners.delete(event),
    });
    let prevented = 0;
    listeners.get("open-file")?.({ preventDefault: () => (prevented += 1) }, board);
    expect(prevented).toBe(1);
    expect(early.take()).toEqual([board]);
    expect(early.take()).toEqual([]);
    // An address that started the app is noted and left for its other handlers.
    listeners.get("open-url")?.({ preventDefault: () => (prevented += 1) }, "studio://app/x");
    expect(prevented).toBe(1);
    expect(early.takeUrls()).toEqual(["studio://app/x"]);
    expect(early.takeUrls()).toEqual([]);
    early.dispose();
    expect(listeners.has("open-file")).toBe(false);
    expect(listeners.has("open-url")).toBe(false);
  });
});
it("queues only a plain share wrapper for this build and rejects extra credentials", () => {
  const link = "https://sender.example.test/s/" + "a".repeat(32) + "." + "b".repeat(64) + "/";
  const wrap = (value: string) => "studio://app/share?link=" + encodeURIComponent(value);
  const request = wrap(link);
  const long = link.replace("sender", "a".repeat(513 - link.length + 6));
  expect(long).toHaveLength(513);
  expect(artifactLinkInValue(wrap(long), "studio")).toBeNull();
  expect(
    artifactLinkInValue(
      request.replace("studio://app", "STUDIO://APP").replace("%3A", "%3a"),
      "studio",
    ),
  ).toBe(request);
  expect(artifactLinkInValue(request, "studio")).toBe(request);
  expect(artifactLinkInValue(request, "studio-dev")).toBeNull();
  for (const bad of [
    request + "&passcode=test",
    request + "&link=x",
    request + "#test",
    wrap(link + "zip"),
    wrap(link + "u/unlock/f/"),
    wrap(link.replace("https", "http")),
    wrap(link.replace("sender", "x@sender")),
    request.replace("//app", "//user@app"),
  ])
    expect(artifactLinkInValue(bad, "studio")).toBeNull();
});
