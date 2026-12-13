// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { HostProcessPlatform } from "./hostProcess.ts";

import { RotatingFileSink, rotatingFileSinkErrorCode } from "./logging.ts";

const windowsHost = HostProcessPlatform.defaultValue() === "win32";
const tempDirectories: string[] = [];

const makeTempDirectory = (): string => {
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studio-logging-"));
  tempDirectories.push(directory);
  return directory;
};

const captureError = (run: () => unknown): unknown => {
  try {
    run();
  } catch (cause) {
    return cause;
  }
  throw new Error("Expected operation to throw");
};

afterEach(() => {
  for (const directory of tempDirectories.splice(0)) {
    NodeFS.rmSync(directory, { recursive: true, force: true });
  }
});

describe("RotatingFileSink", () => {
  it("starts an absent log file at zero bytes", () => {
    const directory = makeTempDirectory();
    const filePath = NodePath.join(directory, "log.ndjson");
    const sink = new RotatingFileSink({ filePath, maxBytes: 100, maxFiles: 1 });

    sink.write("entry");

    expect(NodeFS.readFileSync(filePath, "utf8")).toBe("entry");
  });
});

describe("rotatingFileSinkErrorCode", () => {
  it("reads the errno code behind a failed write", () => {
    const directory = makeTempDirectory();
    // A directory at the log path fails every append, like an unwritable disk.
    const filePath = NodePath.join(directory, "trace.log");
    NodeFS.mkdirSync(filePath);
    // Larger than any directory's st_size (4096 on Linux), so the sink never rotates it away.
    const sink = new RotatingFileSink({
      filePath,
      maxBytes: 1024 * 1024,
      maxFiles: 1,
      throwOnError: true,
    });

    const thrown = captureError(() => sink.write("record\n"));

    expect(rotatingFileSinkErrorCode(thrown)).toEqual(windowsHost ? expect.any(String) : "EISDIR");
    expect(rotatingFileSinkErrorCode(Object.assign(new Error("full"), { code: "ENOSPC" }))).toBe(
      "ENOSPC",
    );
    expect(rotatingFileSinkErrorCode(new Error("no code"))).toBeUndefined();
    expect(rotatingFileSinkErrorCode(undefined)).toBeUndefined();
  });
});
