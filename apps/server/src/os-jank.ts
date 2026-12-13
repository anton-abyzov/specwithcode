import { studioDefaultHome } from "@specweave-studio/shared/studioIdentity";
import { HostProcessEnvironment, HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import {
  listLoginShellCandidates,
  mergePathEntries,
  readPathFromLoginShell,
  readPathFromLaunchctl,
  resolveKnownPosixCliDirs,
  resolveWindowsEnvironment,
} from "@specweave-studio/shared/shell";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as NodeOS from "node:os";

import {
  takeLoginShellPathPrefetch,
  type LoginShellPathOutcome,
} from "./loginShellPathPrefetch.ts";

function logPathHydrationWarning(message: string, error?: unknown): void {
  process.stderr.write(
    `[server] ${message} ${error instanceof Error ? error.message : (error ?? "")}\n`,
  );
}

/** What the prefetch started with the process learned from one login shell. */
export interface PrefetchedLoginShellPath {
  readonly shell: string;
  readonly outcome: LoginShellPathOutcome;
}

export function hydratePosixPath(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  prefetched?: PrefetchedLoginShellPath,
  readPath: (shell: string) => string | undefined = readPathFromLoginShell,
): void {
  let shellPath: string | undefined;
  for (const shell of listLoginShellCandidates(platform, env.SHELL)) {
    // The prefetch already ran this shell: take its answer and never run it a
    // second time, so a shell that timed out costs one wait, not two.
    if (prefetched?.shell === shell) {
      if (prefetched.outcome.status === "failed") {
        logPathHydrationWarning(
          `Failed to read PATH from login shell ${shell}.`,
          prefetched.outcome.error,
        );
      } else {
        shellPath = prefetched.outcome.path;
      }
      if (shellPath) break;
      continue;
    }
    try {
      shellPath = readPath(shell);
    } catch (error) {
      logPathHydrationWarning(`Failed to read PATH from login shell ${shell}.`, error);
    }

    if (shellPath) break;
  }

  const launchctlPath = platform === "darwin" && !shellPath ? readPathFromLaunchctl() : undefined;
  // The user's own order comes first. The installer folders fill the gaps left
  // when the login shell did not answer, as the known folders do on Windows.
  const mergedPath = mergePathEntries(
    mergePathEntries(shellPath ?? launchctlPath, env.PATH, platform),
    resolveKnownPosixCliDirs(env, platform).join(":"),
    platform,
  );
  if (mergedPath) {
    env.PATH = mergedPath;
  }
}

export function hydratePosixHome(
  env: NodeJS.ProcessEnv,
  resolveHomeDir = () => NodeOS.userInfo().homedir,
): void {
  if ((env.HOME?.trim() ?? "").length > 0) return;

  const homeDir = resolveHomeDir();
  if (homeDir.length > 0) {
    env.HOME = homeDir;
  }
}

export const fixPath = Effect.fn("fixPath")(function* (): Effect.fn.Return<
  void,
  never,
  FileSystem.FileSystem | Path.Path
> {
  const platform = yield* HostProcessPlatform;
  const env = yield* HostProcessEnvironment;

  if (platform === "win32") {
    const repairedEnvironment = yield* resolveWindowsEnvironment(env).pipe(
      Effect.catchDefect((defect) =>
        Effect.sync(() => {
          logPathHydrationWarning("Failed to hydrate PATH from the user environment.", defect);
          return {} as Partial<NodeJS.ProcessEnv>;
        }),
      ),
    );
    for (const [key, value] of Object.entries(repairedEnvironment)) {
      if (value !== undefined) {
        env[key] = value;
      }
    }
    return;
  }

  if (platform !== "darwin" && platform !== "linux") return;

  yield* Effect.sync(() => hydratePosixHome(env)).pipe(
    Effect.catchDefect((defect) =>
      Effect.sync(() => {
        logPathHydrationWarning("Failed to hydrate HOME from the user account.", defect);
      }),
    ),
  );
  const prefetch = takeLoginShellPathPrefetch();
  // Waited for only when it asked the shell this read would ask first.
  const prefetched =
    prefetch === undefined || listLoginShellCandidates(platform, env.SHELL)[0] !== prefetch.shell
      ? undefined
      : { shell: prefetch.shell, outcome: yield* Effect.promise(() => prefetch.outcome) };
  yield* Effect.sync(() => hydratePosixPath(env, platform, prefetched)).pipe(
    Effect.catchDefect((defect) =>
      Effect.sync(() => {
        logPathHydrationWarning("Failed to hydrate PATH from the user environment.", defect);
      }),
    ),
  );
});

export const expandHomePath = Effect.fn(function* (input: string) {
  const { join } = yield* Path.Path;
  if (input === "~") {
    return NodeOS.homedir();
  }
  if (input.startsWith("~/") || input.startsWith("~\\")) {
    return join(NodeOS.homedir(), input.slice(2));
  }
  return input;
});

export const resolveBaseDir = Effect.fn(function* (raw: string | undefined) {
  const { join, resolve } = yield* Path.Path;
  if (!raw || raw.trim().length === 0) {
    return studioDefaultHome(NodeOS.homedir());
  }
  return resolve(yield* expandHomePath(raw.trim()));
});
