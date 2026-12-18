// @effect-diagnostics nodeBuiltinImport:off - shared by the plain Node CLI and the Effect release build.
/**
 * Stages the pinned sherpa-onnx static library and its C header for the local speech
 * engine in persi-live-control. Both downloads are checked against their SHA-256 pins
 * before anything is unpacked; a moved release asset fails the build.
 *
 * Layout of a staged directory:
 *   lib/*.a                                the archive's lib/ folder, unchanged
 *   include/sherpa-onnx/c-api/c-api.h      the header at the same tag
 *   .staged.json                           the pins and library names, written last
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  MAC_LOCAL_SPEECH_HEADER_PATH,
  MAC_LOCAL_SPEECH_LIBRARY_DIRECTORY,
  MAC_LOCAL_SPEECH_PINS,
  MAC_LOCAL_SPEECH_STAMP_NAME,
  isCurrentMacLocalSpeechStamp,
  type MacLocalSpeechStamp,
} from "./mac-live-control.ts";

export interface StagedMacLocalSpeech {
  readonly directory: string;
  /** Absolute path of c-api.h. */
  readonly header: string;
  /** Absolute paths of every archive in lib/, sorted, the excluded ones included. */
  readonly libraries: ReadonlyArray<string>;
  /** False when a stamp for the current pins was already there. */
  readonly downloaded: boolean;
}

export type MacLocalSpeechRunner = (
  command: string,
  args: ReadonlyArray<string>,
  signal?: AbortSignal,
) => Promise<void>;

export interface StageMacLocalSpeechOptions {
  readonly destination: string;
  /** Runs curl and tar; defaults to execFile. */
  readonly run?: MacLocalSpeechRunner;
  /** Defaults to MAC_LOCAL_SPEECH_PINS; another set skips the already-staged check. */
  readonly pins?: {
    readonly [
      Key in
        | "archiveUrl"
        | "archiveSha256"
        | "archiveRoot"
        | "headerUrl"
        | "headerSha256"
        | "version"
    ]: string;
  };
  readonly log?: (line: string) => void;
  /** Stops curl and tar when the caller is interrupted. */
  readonly signal?: AbortSignal;
}

export class MacLocalSpeechHashMismatchError extends Error {
  readonly url: string;
  readonly expected: string;
  readonly actual: string;
  constructor(url: string, expected: string, actual: string) {
    super(
      `SHA-256 of ${url} is ${actual}, expected ${expected}. The pinned sherpa-onnx release asset changed; update the pins only after checking the new file.`,
    );
    this.name = "MacLocalSpeechHashMismatchError";
    this.url = url;
    this.expected = expected;
    this.actual = actual;
  }
}

const runFile: MacLocalSpeechRunner = (command, args, signal) =>
  new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      command,
      [...args],
      { maxBuffer: 16 * 1024 * 1024, ...(signal ? { signal } : {}) },
      (error, _out, stderr) => {
        if (error)
          reject(
            new Error(
              `${command} ${args.join(" ")} failed: ${String(stderr).trim() || error.message}`,
            ),
          );
        else resolve();
      },
    );
  });

async function sha256(file: string): Promise<string> {
  const hash = NodeCrypto.createHash("sha256");
  for await (const chunk of NodeFS.createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

async function readStamp(directory: string): Promise<MacLocalSpeechStamp | null> {
  try {
    const value: unknown = JSON.parse(
      await NodeFSP.readFile(NodePath.join(directory, MAC_LOCAL_SPEECH_STAMP_NAME), "utf8"),
    );
    return isCurrentMacLocalSpeechStamp(value) ? value : null;
  } catch {
    return null;
  }
}

function staged(
  directory: string,
  stamp: MacLocalSpeechStamp,
  downloaded: boolean,
): StagedMacLocalSpeech {
  const libraryDirectory = NodePath.join(directory, MAC_LOCAL_SPEECH_LIBRARY_DIRECTORY);
  return {
    directory,
    header: NodePath.join(directory, MAC_LOCAL_SPEECH_HEADER_PATH),
    libraries: stamp.libraries.map((name) => NodePath.join(libraryDirectory, name)),
    downloaded,
  };
}

async function present(file: string): Promise<boolean> {
  return NodeFSP.stat(file).then(
    (entry) => entry.isFile(),
    () => false,
  );
}

/** Reads an existing staged directory for the current pins, or null. Never downloads. */
export async function readStagedMacLocalSpeech(
  directory: string,
): Promise<StagedMacLocalSpeech | null> {
  const stamp = await readStamp(directory);
  if (!stamp) return null;
  const result = staged(directory, stamp, false);
  const files = await Promise.all([result.header, ...result.libraries].map(present));
  return files.every(Boolean) ? result : null;
}

/**
 * Downloads, verifies and unpacks the library into `destination`, replacing whatever is
 * there. Skips all of it when a stamp for the current pins and every file it names exist.
 */
export async function stageMacLocalSpeech(
  options: StageMacLocalSpeechOptions,
): Promise<StagedMacLocalSpeech> {
  const pins = options.pins ?? MAC_LOCAL_SPEECH_PINS;
  const run = options.run ?? runFile;
  const log = options.log ?? (() => {});
  const destination = NodePath.resolve(options.destination);
  if (pins === MAC_LOCAL_SPEECH_PINS) {
    const existing = await readStagedMacLocalSpeech(destination);
    if (existing) {
      log(`sherpa-onnx ${pins.version} is already staged in ${destination}.`);
      return existing;
    }
  }
  await NodeFSP.mkdir(NodePath.dirname(destination), { recursive: true });
  // A sibling of the destination, so the finished folder moves into place with one rename.
  const work = await NodeFSP.mkdtemp(`${destination}.staging-`);
  try {
    const archive = NodePath.join(work, "sherpa-onnx.tar.bz2");
    const header = NodePath.join(work, "c-api.h");
    // --retry does not cover a transfer that stalls; the speed floor and the overall cap end it.
    const curl = [
      "-fsSL",
      "--proto",
      "=https",
      "--retry",
      "3",
      "--connect-timeout",
      "30",
      "--speed-limit",
      "1024",
      "--speed-time",
      "60",
      "--max-time",
      "900",
    ];
    log(`Downloading ${pins.archiveUrl}`);
    await run("curl", [...curl, "-o", archive, pins.archiveUrl], options.signal);
    log(`Downloading ${pins.headerUrl}`);
    await run("curl", [...curl, "-o", header, pins.headerUrl], options.signal);
    for (const [file, url, expected] of [
      [archive, pins.archiveUrl, pins.archiveSha256],
      [header, pins.headerUrl, pins.headerSha256],
    ] as const) {
      const actual = await sha256(file);
      if (actual !== expected) throw new MacLocalSpeechHashMismatchError(url, expected, actual);
    }
    const unpacked = NodePath.join(work, "unpacked");
    await NodeFSP.mkdir(unpacked);
    await run("tar", ["-xjf", archive, "-C", unpacked], options.signal);
    const stage = NodePath.join(work, "stage");
    const libraryDirectory = NodePath.join(stage, MAC_LOCAL_SPEECH_LIBRARY_DIRECTORY);
    await NodeFSP.mkdir(stage);
    await NodeFSP.rename(NodePath.join(unpacked, pins.archiveRoot, "lib"), libraryDirectory);
    const libraries = (await NodeFSP.readdir(libraryDirectory))
      .filter((name) => name.endsWith(".a"))
      .sort();
    if (libraries.length === 0) {
      throw new Error(`The sherpa-onnx ${pins.version} archive has no static libraries in lib/.`);
    }
    const stagedHeader = NodePath.join(stage, MAC_LOCAL_SPEECH_HEADER_PATH);
    await NodeFSP.mkdir(NodePath.dirname(stagedHeader), { recursive: true });
    await NodeFSP.rename(header, stagedHeader);
    const stamp: MacLocalSpeechStamp = {
      version: pins.version,
      archiveSha256: pins.archiveSha256,
      headerSha256: pins.headerSha256,
      libraries,
    };
    await NodeFSP.writeFile(
      NodePath.join(stage, MAC_LOCAL_SPEECH_STAMP_NAME),
      `${JSON.stringify(stamp, null, 2)}\n`,
    );
    await NodeFSP.rm(destination, { recursive: true, force: true });
    await NodeFSP.rename(stage, destination);
    log(
      `Staged sherpa-onnx ${pins.version} (${String(libraries.length)} libraries) in ${destination}.`,
    );
    return staged(destination, stamp, true);
  } finally {
    await NodeFSP.rm(work, { recursive: true, force: true });
  }
}
