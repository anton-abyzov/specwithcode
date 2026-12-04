import {
  listLoginShellCandidates,
  readEnvironmentFromLoginShellAsync,
  type ShellEnvironmentReaderAsync,
} from "@specweave-studio/shared/shell";

/** How a prefetched read ended. A failed shell is not asked again by `fixPath`. */
export type LoginShellPathOutcome =
  | { readonly status: "read"; readonly path: string | undefined }
  | { readonly status: "failed"; readonly error: unknown };

/** A login shell that was asked for its PATH while the server's modules loaded. */
export interface LoginShellPathPrefetch {
  readonly shell: string;
  /** Never rejects. */
  readonly outcome: Promise<LoginShellPathOutcome>;
}

let pending: LoginShellPathPrefetch | undefined;

/** Arguments that make the CLI print something and exit without starting the server. */
const PRINTS_AND_EXITS = new Set(["--help", "-h", "--version", "-v", "help", "--completions"]);
const printsAndExits = (arg: string): boolean =>
  PRINTS_AND_EXITS.has(arg) || arg.startsWith("--completions=");

/**
 * True when these CLI arguments start the server (`serve`, `start`, or no
 * subcommand) and do not only print help, the version or a completion script.
 */
export const startsServer = (args: ReadonlyArray<string>): boolean => {
  if (args.some(printsAndExits)) return false;
  const command = args[0];
  return (
    command === undefined || command === "serve" || command === "start" || command.startsWith("-")
  );
};

/**
 * Asks the user's login shell for its PATH without holding the process. The
 * server needs that PATH before it starts (`fixPath`), and a login shell with
 * a long startup file takes hundreds of milliseconds. Started before the CLI
 * modules load, the two run side by side and `fixPath` picks the answer up.
 *
 * Skipped when HOME is unset: `fixPath` fills HOME in first, and a shell
 * started without it could read other startup files.
 */
export function startLoginShellPathPrefetch(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  read: ShellEnvironmentReaderAsync = readEnvironmentFromLoginShellAsync,
): void {
  if (pending !== undefined) return;
  if (platform !== "darwin" && platform !== "linux") return;
  if ((env.HOME?.trim() ?? "").length === 0) return;
  const shell = listLoginShellCandidates(platform, env.SHELL)[0];
  if (shell === undefined) return;
  pending = {
    shell,
    outcome: read(shell, ["PATH"]).then(
      (environment): LoginShellPathOutcome => ({ status: "read", path: environment.PATH }),
      (error: unknown): LoginShellPathOutcome => ({ status: "failed", error }),
    ),
  };
}

/** The prefetch under way, handed out once. */
export function takeLoginShellPathPrefetch(): LoginShellPathPrefetch | undefined {
  const prefetch = pending;
  pending = undefined;
  return prefetch;
}
