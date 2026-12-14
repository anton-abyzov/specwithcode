// Pure helpers for attaching the desktop app to a Studio server that already
// owns this machine's Studio home (normally the installed launchd/systemd
// service). Two servers on one `userdata` directory would both write the same
// SQLite store, so the desktop discovers the running owner and talks to it as
// its local environment instead of starting a second backend.

import { AuthAdministrativeScopes } from "@specweave-studio/contracts";
import {
  isProcessExiting,
  readProcessState,
  type ProcessStateReader,
} from "@specweave-studio/shared/processExitState";
import { canonicalStudioPath } from "@specweave-studio/shared/studioIdentity";

export interface RunningServerRuntimeState {
  readonly pid: number;
  readonly port: number;
  readonly origin: string;
  readonly serviceManaged: boolean;
}

/** Parses the `server-runtime.json` a live server writes next to its database. */
export function parseServerRuntimeState(text: string): RunningServerRuntimeState | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const { pid, port, origin } = record;
  if (
    typeof pid !== "number" ||
    !Number.isInteger(pid) ||
    pid <= 0 ||
    typeof port !== "number" ||
    !Number.isInteger(port) ||
    typeof origin !== "string"
  ) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return { pid, port, origin: url.origin, serviceManaged: record.serviceManaged === true };
}

/**
 * A Studio home the fleet installer created under `~/.specwithcode/<identity>`
 * (or an unmigrated `~/.specweave-studio/<identity>`).
 */
export interface StudioInstallation {
  readonly identity: string;
  readonly studioHome: string;
  readonly stateDir: string;
  readonly serviceInstalled: boolean;
  /** The launchd job (`gui/501/com.specweave.studio.m4`) that runs the service, when recorded. */
  readonly launchdTarget?: string;
  /** The port the service listens on, when recorded. */
  readonly port?: number;
}

const LAUNCHD_DOMAIN = /^(?:gui|user)\/\d+$/;
const LAUNCHD_LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * Parses `<root>/<identity>/installation.json`, where `<root>` is `~/.specwithcode`
 * or an unmigrated `~/.specweave-studio`. The installed launchd service runs with its
 * own home (`STUDIO_HOME=<root>/<identity>`), so the desktop finds it here rather than
 * in the default home. A receipt that points anywhere but its own folder is ignored;
 * `canonical` maps a path recorded under a since-migrated legacy root to the branded one.
 */
export function parseStudioInstallation(
  text: string,
  expected: {
    readonly studioRoot: string;
    readonly directoryName: string;
    readonly join: (first: string, ...segments: string[]) => string;
    readonly canonical?: (path: string) => string;
  },
): StudioInstallation | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const studioHome = expected.join(expected.studioRoot, expected.directoryName);
  const stateDir = expected.join(studioHome, "userdata");
  // By default a receipt written under the legacy root before it became a link to the
  // branded root still describes the same folder.
  const userHome = expected.studioRoot.replace(/[\\/]+[^\\/]+[\\/]*$/, "");
  const canonical = expected.canonical ?? ((path: string) => canonicalStudioPath(path, userHome));
  if (
    record.schemaVersion !== 1 ||
    typeof record.studioHome !== "string" ||
    typeof record.stateDir !== "string" ||
    canonical(record.studioHome) !== canonical(studioHome) ||
    canonical(record.stateDir) !== canonical(stateDir)
  ) {
    return null;
  }
  const service = record.service as
    | { readonly installed?: unknown; readonly domain?: unknown; readonly label?: unknown }
    | null
    | undefined;
  const serviceInstalled = service?.installed === true;
  const launchdTarget =
    serviceInstalled &&
    typeof service?.domain === "string" &&
    LAUNCHD_DOMAIN.test(service.domain) &&
    typeof service.label === "string" &&
    LAUNCHD_LABEL.test(service.label)
      ? `${service.domain}/${service.label}`
      : undefined;
  const port =
    typeof record.port === "number" &&
    Number.isInteger(record.port) &&
    record.port > 0 &&
    record.port <= 65_535
      ? record.port
      : undefined;
  return {
    identity: typeof record.identity === "string" ? record.identity : expected.directoryName,
    studioHome,
    stateDir,
    serviceInstalled,
    ...(launchdTarget === undefined ? {} : { launchdTarget }),
    ...(port === undefined ? {} : { port }),
  };
}

/** An installed service as the app sees it before it would start a backend of its own. */
export interface InstalledServiceClaim {
  readonly stateDir: string;
  readonly port?: number;
}

/** Ports installed services listen on; the app's own backend never takes one. */
export function reservedServicePorts(
  services: ReadonlyArray<InstalledServiceClaim>,
): ReadonlySet<number> {
  return new Set(services.flatMap((service) => (service.port === undefined ? [] : [service.port])));
}

/**
 * Why the app must not start its own backend, or null when it may. An installed
 * service keeps the person's projects in its own store: a backend the app starts
 * on its default home would show an empty workspace in their place, one on the
 * service's own home would be a second writer of that store, and one on the
 * service's port makes launchd's restarts of the service fail with EADDRINUSE.
 * An explicit STUDIO_HOME elsewhere (`defaultHome` false) is a deliberate
 * separate home and only has to stay off the service's port.
 */
export function embeddedBackendRefusal(input: {
  readonly services: ReadonlyArray<InstalledServiceClaim>;
  readonly stateDir: string;
  readonly port: number;
  readonly defaultHome: boolean;
}): string | null {
  const samePort = input.services.find((service) => service.port === input.port);
  if (samePort !== undefined) {
    return `port ${input.port} belongs to the installed Persi service for ${samePort.stateDir}`;
  }
  const sameHome = input.services.find((service) => service.stateDir === input.stateDir);
  if (sameHome !== undefined) {
    return `the installed Persi service owns ${sameHome.stateDir}; a second server would write the same store`;
  }
  const elsewhere = input.defaultHome ? input.services[0] : undefined;
  if (elsewhere !== undefined) {
    return `the installed Persi service keeps your projects in ${elsewhere.stateDir}; a server on ${input.stateDir} would show none of them`;
  }
  return null;
}

/**
 * Signal 0 delivers nothing; it reports whether the pid exists. EPERM means it
 * exists under another user, which still counts as alive. A pid that answers
 * but is exiting or a zombie (macOS `?E` when a thread is stuck in the kernel)
 * serves nothing and may never go away, so it counts as gone.
 */
export function isProcessAlive(
  pid: number,
  kill: (pid: number, signal: 0) => void = (target, signal) => process.kill(target, signal),
  readState: ProcessStateReader = readProcessState,
): boolean {
  try {
    kill(pid, 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code !== "EPERM") return false;
  }
  return !isProcessExiting(pid, readState);
}

/** Reads the one-time pairing token from `specweave-studio pair` output (JSON or text). */
export function parsePairToken(stdout: string): string | null {
  const trimmed = stdout.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as { readonly token?: unknown };
      return typeof parsed.token === "string" && parsed.token.length > 0 ? parsed.token : null;
    } catch {
      return null;
    }
  }
  const match = /^Token:\s*(\S+)\s*$/m.exec(stdout);
  return match?.[1] ?? null;
}

export interface ServiceCliCommand {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  /** Set when the command runs a script through a Node-compatible runtime. */
  readonly viaRuntime: boolean;
}

const SCRIPT_ENTRY = /\.(?:mjs|cjs|js)$/;
const MAX_WORDS_PER_PATH = 8;
const NODE_LIKE = /(?:^|[\\/])(?:node|node\.exe|electron|electron\.exe)$/i;

/**
 * Turns a running server's command line into a command that runs the same
 * installation's CLI. Minting a pairing token through the owner's own build
 * keeps a newer desktop from writing an older server's database.
 *
 * `argv` is the process argument vector when the platform exposes it
 * NUL-separated (Linux `/proc/<pid>/cmdline`). On macOS only the joined
 * `ps` string exists, so `joinedArgs` is split on spaces and paths that
 * contain spaces are rebuilt with `exists`. On Windows `argv` comes from
 * `parseWindowsCommandLine` and `executable` from `Win32_Process.ExecutablePath`.
 */
export function resolveServiceCliCommand(input: {
  readonly argv?: ReadonlyArray<string>;
  readonly executable?: string;
  readonly joinedArgs?: string;
  readonly exists: (path: string) => boolean;
}): ServiceCliCommand | null {
  const argv =
    input.argv && input.argv.length > 0
      ? input.argv
      : input.joinedArgs !== undefined
        ? rebuildArgv(input.joinedArgs, input.executable, input.exists)
        : [];
  const executable = input.executable ?? argv[0];
  if (!executable || !input.exists(executable)) return null;

  // A packaged Electron server is named after the app. Its first script
  // can be a --require preload, which is not a CLI entry point.
  const entry = argv
    .slice(1)
    .find((arg) => /[\\/]apps[\\/]server[\\/]dist[\\/]bin\.mjs$/.test(arg));
  if (entry) {
    return input.exists(entry) ? { command: executable, args: [entry], viaRuntime: true } : null;
  }
  if (NODE_LIKE.test(executable)) {
    const script = argv.slice(1).find((arg) => SCRIPT_ENTRY.test(arg) && input.exists(arg));
    return script ? { command: executable, args: [script], viaRuntime: true } : null;
  }
  // Never run an unidentified GUI executable with bare "pair" arguments.
  if (!/(?:^|[\\/])specweave-studio(?:\.exe)?$/i.test(executable)) return null;
  return { command: executable, args: [], viaRuntime: false };
}

function rebuildArgv(
  joined: string,
  executable: string | undefined,
  exists: (path: string) => boolean,
): string[] {
  let rest = joined.trim();
  const argv: string[] = [];
  if (executable && rest.startsWith(executable)) {
    argv.push(executable);
    rest = rest.slice(executable.length).trim();
  }
  const words = rest.length > 0 ? rest.split(" ") : [];
  let index = 0;
  while (index < words.length) {
    // Prefer the longest run of words (a path with spaces) that names a file.
    let taken = 1;
    for (let count = Math.min(MAX_WORDS_PER_PATH, words.length - index); count > 1; count -= 1) {
      if (exists(words.slice(index, index + count).join(" "))) {
        taken = count;
        break;
      }
    }
    argv.push(words.slice(index, index + taken).join(" "));
    index += taken;
  }
  return argv;
}

/**
 * Splits a Windows command line (`Win32_Process.CommandLine`) into argv with
 * the `CommandLineToArgvW` rules: whitespace separates words, double quotes
 * group them, and backslashes are literal unless they precede a quote.
 */
export function parseWindowsCommandLine(commandLine: string): string[] {
  const argv: string[] = [];
  let current = "";
  let inWord = false;
  let quoted = false;
  let index = 0;
  while (index < commandLine.length) {
    const char = commandLine[index]!;
    if (char === "\\") {
      let slashes = 0;
      while (commandLine[index] === "\\") {
        slashes += 1;
        index += 1;
      }
      if (commandLine[index] === '"') {
        current += "\\".repeat(Math.floor(slashes / 2));
        if (slashes % 2 === 1) {
          current += '"';
          index += 1;
        }
      } else {
        current += "\\".repeat(slashes);
      }
      inWord = true;
      continue;
    }
    if (char === '"') {
      if (quoted && commandLine[index + 1] === '"') {
        current += '"';
        index += 2;
        continue;
      }
      quoted = !quoted;
      inWord = true;
      index += 1;
      continue;
    }
    if (!quoted && (char === " " || char === "\t")) {
      if (inWord) argv.push(current);
      current = "";
      inWord = false;
      index += 1;
      continue;
    }
    current += char;
    inWord = true;
    index += 1;
  }
  if (inWord) argv.push(current);
  return argv;
}

/**
 * The app pairs through the service's own CLI, which only someone who can run
 * it against this home can do, so it gets the same administrative scopes a
 * backend the app starts itself grants. Without them Settings hid pairing
 * links, authorized clients and fleet invites on a machine running the service.
 */
export function buildPairArgs(input: { readonly baseDir: string; readonly label: string }) {
  return [
    "pair",
    "--base-dir",
    input.baseDir,
    "--ttl",
    "2m",
    "--label",
    input.label,
    ...AuthAdministrativeScopes.flatMap((scope) => ["--scope", scope]),
  ];
}
