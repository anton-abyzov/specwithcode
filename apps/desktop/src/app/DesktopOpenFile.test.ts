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

describe("artifactLinkInValue", () => {
  it("keeps a well-formed project-file link of this build's scheme", () => {
    const link = "studio://app/artifact?project=p1&path=diagrams%2Fplan.excalidraw";
    expect(artifactLinkInValue(link, "studio")).toBe(link);
    expect(artifactLinkInValue(link, "studio-dev")).toBeNull();
  });

  it("drops a link with a full path, a parent segment or another route", () => {
    expect(
      artifactLinkInValue("studio://app/artifact?project=p1&path=%2Fetc%2Fhosts", "studio"),
    ).toBeNull();
    expect(
      artifactLinkInValue("studio://app/artifact?project=p1&path=..%2Fa", "studio"),
    ).toBeNull();
    expect(artifactLinkInValue("studio://app/artifact-app/0123", "studio")).toBeNull();
    expect(artifactLinkInValue("studio://app/", "studio")).toBeNull();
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

  it("never treats the executable as a file to open", () => {
    expect(openRequestsInArgv([board], "studio", file)).toEqual([]);
  });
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
    early.dispose();
    expect(listeners.has("open-file")).toBe(false);
  });
});
