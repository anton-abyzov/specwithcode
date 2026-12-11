import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import { readEnvPath } from "@specweave-studio/shared/shell";

export const CODEX_BINARY_UPDATED_REASON =
  "Codex CLI binary changed on disk; restarting its idle process so the next turn uses the updated CLI.";

export interface CodexBinaryFingerprint {
  readonly resolvedPath: string;
  readonly realPath: string;
  readonly mtimeMs: number | null;
  readonly size: number;
  readonly content: string | null;
}

const WRAPPER_CONTENT_LIMIT_BYTES = 4096;

function looksLikePath(command: string): boolean {
  return command.includes("/") || command.includes("\\");
}

function joinDirAndFile(dir: string, name: string): string {
  const separator = dir.includes("\\") ? "\\" : "/";
  const trimmed = dir.replace(/[/\\]+$/u, "");
  return trimmed.length === 0 ? `${separator}${name}` : `${trimmed}${separator}${name}`;
}

function resolveExecutableOnPath(
  fileSystem: FileSystem.FileSystem,
  command: string,
  env: NodeJS.ProcessEnv,
): Effect.Effect<string | null> {
  return Effect.gen(function* () {
    const trimmed = command.trim();
    if (trimmed.length === 0) return null;
    if (looksLikePath(trimmed)) {
      const exists = yield* fileSystem.exists(trimmed).pipe(Effect.orElseSucceed(() => false));
      return exists ? trimmed : null;
    }
    const pathValue = readEnvPath(env);
    if (!pathValue) return null;
    const isWindows = typeof env.PATHEXT === "string" && env.PATHEXT.trim().length > 0;
    const delimiter = isWindows ? ";" : ":";
    const candidates =
      isWindows && !/\.(?:exe|cmd|bat|com)$/iu.test(trimmed)
        ? [trimmed, `${trimmed}.cmd`, `${trimmed}.exe`, `${trimmed}.bat`]
        : [trimmed];
    for (const rawDir of pathValue.split(delimiter)) {
      const dir = rawDir.trim().replace(/^"(.*)"$/u, "$1");
      if (!dir) continue;
      for (const name of candidates) {
        const fullPath = joinDirAndFile(dir, name);
        const info = yield* fileSystem.stat(fullPath).pipe(Effect.option);
        if (Option.isSome(info) && info.value.type === "File") {
          return fullPath;
        }
      }
    }
    return null;
  });
}

export function readCodexBinaryFingerprint(
  fileSystem: FileSystem.FileSystem,
  command: string,
  env: NodeJS.ProcessEnv,
): Effect.Effect<CodexBinaryFingerprint | null> {
  return Effect.gen(function* () {
    const resolvedPath = yield* resolveExecutableOnPath(fileSystem, command, env);
    if (!resolvedPath) return null;
    const realPath = yield* fileSystem
      .realPath(resolvedPath)
      .pipe(Effect.orElseSucceed(() => resolvedPath));
    const statOption = yield* fileSystem.stat(realPath).pipe(Effect.option);
    if (Option.isNone(statOption)) return null;
    const stat = statOption.value;
    const size = Number(stat.size);
    const mtimeMs = Option.isSome(stat.mtime) ? stat.mtime.value.getTime() : null;
    const content =
      size <= WRAPPER_CONTENT_LIMIT_BYTES
        ? yield* fileSystem.readFileString(realPath).pipe(Effect.orElseSucceed(() => null))
        : null;
    return {
      resolvedPath,
      realPath,
      mtimeMs,
      size,
      content,
    };
  });
}

export function codexBinaryFingerprintsEqual(
  left: CodexBinaryFingerprint,
  right: CodexBinaryFingerprint,
): boolean {
  return (
    left.resolvedPath === right.resolvedPath &&
    left.realPath === right.realPath &&
    left.mtimeMs === right.mtimeMs &&
    left.size === right.size &&
    left.content === right.content
  );
}

export function codexBinaryReplacement(
  opened: CodexBinaryFingerprint | null,
  current: CodexBinaryFingerprint | null,
): string | null {
  if (!opened || !current) return null;
  return codexBinaryFingerprintsEqual(opened, current) ? null : CODEX_BINARY_UPDATED_REASON;
}
