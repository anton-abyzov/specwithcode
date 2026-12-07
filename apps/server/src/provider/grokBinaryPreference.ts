import { resolveCommandPath } from "@specweave-studio/shared/shell";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as NodeOS from "node:os";

/**
 * A pinned copy SpecWithCode prepared for the Grok ACP agent. Older app
 * builds let Grok's npm postinstall link `~/.local/bin/grok` to it, so a plain
 * `grok` on PATH ran that copy. `grok update` never touches it (it updates
 * Grok's own install under `GROK_HOME`), so an update "succeeded" and the
 * provider still ran the old version (m1, 1.0.78 against 1.0.100, December 4, 2026).
 */
export function isAppPinnedGrokCopy(realPath: string): boolean {
  const normalized = realPath.replaceAll("\\", "/");
  return normalized.includes("/tools/grok-build/") || normalized.includes("/.grok-install/");
}

/** Grok's own install, the one `grok update` keeps current. */
export function officialGrokBinaryPath(
  environment: NodeJS.ProcessEnv,
  path: Path.Path,
  home: string = NodeOS.homedir(),
  platform: NodeJS.Platform = process.platform,
): string {
  const grokHome = environment.GROK_HOME?.trim() || path.join(home, ".grok");
  return path.join(grokHome, "bin", platform === "win32" ? "grok.exe" : "grok");
}

/**
 * The command the native Grok provider runs. An explicit path the person set
 * is kept as is. A plain `grok` that resolves to an app-pinned agent copy runs
 * Grok's own install instead, when there is one.
 */
export const preferredGrokBinaryPath = Effect.fn("preferredGrokBinaryPath")(function* (
  binaryPath: string | undefined,
  environment: NodeJS.ProcessEnv,
) {
  const configured = binaryPath?.trim() ?? "";
  if (configured !== "" && configured !== "grok") return binaryPath ?? "";
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const resolved = yield* resolveCommandPath("grok", { env: environment }).pipe(
    Effect.orElseSucceed(() => null),
  );
  if (!resolved) return binaryPath ?? "";
  const real = yield* fileSystem.realPath(resolved).pipe(Effect.orElseSucceed(() => resolved));
  if (!isAppPinnedGrokCopy(real)) return binaryPath ?? "";
  // The instance's own HOME (or USERPROFILE on Windows) decides where Grok lives.
  const home = environment.HOME?.trim() || environment.USERPROFILE?.trim() || NodeOS.homedir();
  const official = officialGrokBinaryPath(environment, path, home);
  const exists = yield* fileSystem.exists(official).pipe(Effect.orElseSucceed(() => false));
  return exists ? official : (binaryPath ?? "");
});
