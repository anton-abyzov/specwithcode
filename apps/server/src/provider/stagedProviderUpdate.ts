// @effect-diagnostics nodeBuiltinImport:off -- Installer boundary; only verified private provider files are accessed.
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
export interface StagedProviderUpdate {
  readonly provider: "codex" | "claude";
  readonly wrapperPath: string;
  readonly expectedWrapper: string;
  readonly releasesDirectory: string;
  readonly nodePath: string;
  readonly npmCliPath: string;
}

const CLAUDE_NATIVE_PACKAGE = "@anthropic-ai/claude-code-darwin-arm64";
export const MAX_RETAINED_STAGED_RELEASES = 3;

function stagedReleaseNamesInWrapper(
  wrapper: string,
  provider: "codex" | "claude",
): readonly string[] {
  const pattern = new RegExp(`(?:^|[\\\\/\\s])${provider}-\\d+\\.\\d+\\.\\d+-[^\\\\/\\s"]+`, "g");
  const names = new Set<string>();
  for (const match of wrapper.matchAll(pattern)) {
    const cleaned = match[0].replace(/^[\\/\s]+/, "");
    if (cleaned) names.add(cleaned);
  }
  return [...names];
}

/**
 * Best-effort cleanup of older staged `<provider>-<semver>-*` directories so
 * repeated updates do not accumulate gigabytes of stale packages. Always keeps
 * the newly activated stage, any directory referenced by the previous wrapper,
 * and the newest remaining releases up to `maxRetained`. Unrelated files and
 * other providers' directories are never touched.
 */
export async function pruneStagedProviderReleases(input: {
  readonly releasesDirectory: string;
  readonly provider: "codex" | "claude";
  readonly keepNames: readonly string[];
  readonly maxRetained?: number;
}): Promise<number> {
  const maxRetained = Math.max(1, input.maxRetained ?? MAX_RETAINED_STAGED_RELEASES);
  const pattern = new RegExp(`^${input.provider}-\\d+\\.\\d+\\.\\d+-`);
  const entries = await fs.readdir(input.releasesDirectory, { withFileTypes: true });
  const matching: Array<{
    readonly name: string;
    readonly fullPath: string;
    readonly mtimeMs: number;
  }> = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !pattern.test(entry.name)) continue;
    const fullPath = path.join(input.releasesDirectory, entry.name);
    const stat = await fs.stat(fullPath).catch(() => null);
    matching.push({ name: entry.name, fullPath, mtimeMs: stat?.mtimeMs ?? 0 });
  }
  if (matching.length <= maxRetained) return 0;

  const kept = new Set<string>(
    input.keepNames.filter((name) => matching.some((entry) => entry.name === name)),
  );
  const candidates = matching
    .filter((entry) => !kept.has(entry.name))
    .sort((left, right) => right.mtimeMs - left.mtimeMs || right.name.localeCompare(left.name));
  const extraKeep = Math.max(0, maxRetained - kept.size);
  let removed = 0;
  for (const stale of candidates.slice(extraKeep)) {
    await fs.rm(stale.fullPath, { recursive: true, force: true }).catch(() => undefined);
    removed += 1;
  }
  return removed;
}

/** No scripts, shell, global installs, auth homes, or old-release mutations. */
export async function stageProviderUpdate(
  input: StagedProviderUpdate,
  version: string,
  run: (command: string, args: readonly string[]) => Promise<string> = async (command, args) =>
    (await exec(command, [...args], { timeout: 240_000, maxBuffer: 2 * 1024 * 1024 })).stdout,
) {
  const label = input.provider === "codex" ? "Codex" : "Claude";
  const packageName = input.provider === "codex" ? "@openai/codex" : "@anthropic-ai/claude-code";
  if (!/^\d+\.\d+\.\d+$/.test(version))
    throw new Error(
      `Cannot verify the latest stable ${label} version. Refresh Providers and retry.`,
    );
  const assertUnchanged = async () => {
    for (const target of [
      input.wrapperPath,
      input.releasesDirectory,
      input.nodePath,
      input.npmCliPath,
    ]) {
      if ((await fs.realpath(target)) !== target)
        throw new Error("Provider installation changed. Refresh Providers and retry.");
    }
    if ((await fs.readFile(input.wrapperPath, "utf8")) !== input.expectedWrapper)
      throw new Error("Provider wrapper changed. Refresh Providers and retry.");
  };
  await fs.mkdir(input.releasesDirectory, { mode: 0o700 }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  });
  await assertUnchanged();
  const stage = await fs.mkdtemp(
    path.join(input.releasesDirectory, `${input.provider}-${version}-`),
  );
  try {
    await fs.chmod(stage, 0o700);
    // Claude's postinstall only copies the native binary over a stub; the
    // wrapper runs the platform package's binary directly, so scripts stay off.
    await run(input.nodePath, [
      input.npmCliPath,
      "install",
      "--prefix",
      stage,
      "--ignore-scripts",
      "--save-exact",
      "--registry=https://registry.npmjs.org",
      `${packageName}@${version}`,
    ]);
    const mismatch = new Error(
      `The staged ${label} package did not match the requested version. Existing installation preserved.`,
    );
    const readManifest = async (name: string) =>
      JSON.parse(await fs.readFile(path.join(stage, "node_modules", name, "package.json"), "utf8"));
    for (const name of input.provider === "codex"
      ? [packageName]
      : [packageName, CLAUDE_NATIVE_PACKAGE]) {
      const manifest = await readManifest(name);
      if (manifest.name !== name || manifest.version !== version) throw mismatch;
    }
    const entrypoint =
      input.provider === "codex"
        ? path.join(stage, "node_modules/@openai/codex/bin/codex.js")
        : path.join(stage, "node_modules", CLAUDE_NATIVE_PACKAGE, "claude");
    if ((await fs.realpath(entrypoint)) !== entrypoint)
      throw new Error(
        `The staged ${label} entrypoint is redirected. Existing installation preserved.`,
      );
    const output = (
      input.provider === "codex"
        ? await run(input.nodePath, [entrypoint, "--version"])
        : await run(entrypoint, ["--version"])
    ).trim();
    if (
      output !== (input.provider === "codex" ? `codex-cli ${version}` : `${version} (Claude Code)`)
    )
      throw new Error(
        `The staged ${label} executable reported ${JSON.stringify(output)}. Existing installation preserved.`,
      );
    await assertUnchanged();
    const command = input.provider === "codex" ? `${input.nodePath} ${entrypoint}` : entrypoint;
    const next = `#!/bin/sh\nset -eu\nexec ${command} "$@"\n`;
    const temporary = path.join(
      path.dirname(input.wrapperPath),
      `.${input.provider}-update-${path.basename(stage)}`,
    );
    await fs.writeFile(temporary, next, { mode: 0o700, flag: "wx" });
    try {
      await assertUnchanged();
      await fs.rename(temporary, input.wrapperPath);
    } finally {
      await fs.unlink(temporary).catch(() => undefined);
    }
  } catch (error) {
    await fs.rm(stage, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
  await pruneStagedProviderReleases({
    releasesDirectory: input.releasesDirectory,
    provider: input.provider,
    keepNames: [
      path.basename(stage),
      ...stagedReleaseNamesInWrapper(input.expectedWrapper, input.provider),
    ],
  }).catch(() => undefined);
  return `Verified ${label} ${version}. New sessions use the update; existing release files were preserved.`;
}

/**
 * Exact configured paths and package identities also catch renamed and Node entrypoints;
 * the bare-name match always applies, so a shell-started `claude -p` or `codex exec` counts.
 * When paths or a package are known, a process running from Codex's own managed package
 * store (`~/.codex/packages/`, e.g. the managed app-server daemon) does not: this installer
 * never touches those files.
 */
export function providerProcessesInUse(
  commands: string,
  provider: string,
  paths: readonly string[],
  packageName?: string,
  options: { readonly selfPid?: number } = {},
): boolean {
  return findProviderProcessesInUse(commands, provider, paths, packageName, options).length > 0;
}

interface PsRow {
  readonly pid: number | null;
  readonly ppid: number | null;
  readonly command: string;
}

/** Rows of `ps -o pid=,ppid=,command=`; `pid=,command=` rows and bare commands also parse. */
function parsePsRows(output: string): PsRow[] {
  return output.split(/\r?\n/).flatMap((line): PsRow[] => {
    if (!line.trim()) return [];
    const full = /^\s*(\d+)\s+(\d+)\s+(\S.*)$/.exec(line);
    if (full) return [{ pid: Number(full[1]), ppid: Number(full[2]), command: full[3]! }];
    const pidOnly = /^\s*(\d+)\s+(\S.*)$/.exec(line);
    if (pidOnly) return [{ pid: Number(pidOnly[1]), ppid: null, command: pidOnly[2]! }];
    return [{ pid: null, ppid: null, command: line }];
  });
}

const INTERACTIVE_SHELLS = new Set([
  "sh",
  "bash",
  "zsh",
  "fish",
  "dash",
  "ksh",
  "tcsh",
  "csh",
  "nu",
  "pwsh",
  "powershell",
  "cmd",
]);

/** argv0 basename, leading "-" (login shell) stripped, is an interactive shell. */
function isInteractiveShell(command: string | undefined) {
  if (command === undefined) return false;
  const [argv0 = "", ...args] = commandTokens(command);
  const name = basename(argv0).replace(/^-/, "").toLowerCase();
  // `cmd /c` runs one command (how Node starts a `.cmd` shim); only a prompt is a terminal.
  if (name.replace(/\.exe$/, "") === "cmd" && args.some((arg) => /^\/c$/i.test(arg))) return false;
  return INTERACTIVE_SHELLS.has(name.replace(/\.exe$/, ""));
}

/**
 * True when `pid` descends from `selfPid` with no interactive shell strictly between them,
 * so the process is Persi's own session and not one the user runs in a terminal tab.
 */
function ownedByServer(
  pid: number | null,
  selfPid: number,
  parents: ReadonlyMap<number, number>,
  commandsByPid: ReadonlyMap<number, string>,
) {
  if (pid === null) return false;
  const seen = new Set<number>();
  let throughShell = false;
  for (let current: number | null = pid; current !== null && current > 0 && !seen.has(current);) {
    if (current === selfPid) return !throughShell;
    if (current !== pid && isInteractiveShell(commandsByPid.get(current))) throughShell = true;
    seen.add(current);
    current = parents.get(current) ?? null;
  }
  return false;
}

/** Either separator, so Windows paths (`C:\\...\\claude.exe`) name their file too. */
const basename = (value: string) => value.split(/[\\/]/).pop() ?? value;
const forwardSlashes = (value: string) => value.replaceAll("\\", "/");

/** Whitespace-separated words; a double-quoted word (`"C:\\Program Files\\..."`) stays whole. */
function commandTokens(command: string): string[] {
  return [...command.trim().matchAll(/"([^"]*)"|(\S+)/g)].map((match) => match[1] ?? match[2]!);
}

/**
 * Processes that would hold this installer's files. `commands` is `ps -o pid=,ppid=,command=`
 * output. `selfPid` (this server) and its descendants, such as Persi's own provider
 * sessions, never count, unless an interactive shell (a terminal tab's pty) sits between.
 */
export function findProviderProcessesInUse(
  commands: string,
  provider: string,
  paths: readonly string[],
  packageName?: string,
  options: { readonly selfPid?: number } = {},
): Array<{ readonly pid: number | null; readonly command: string }> {
  const name = provider === "claudeAgent" ? "claude" : provider;
  // argv0's basename only, case-sensitive: "Claude" (the desktop app) and a "/codex/" folder
  // in an argument are not the CLI.
  const argv0 = (command: string) => basename(commandTokens(command)[0] ?? "");
  const named = (command: string) => argv0(command).replace(/\.(?:exe|cmd)$/i, "") === name;
  const targets = paths.filter((target) => target.length > 0);
  const scoped = targets.length > 0 || !!packageName;
  // `node <dir>/bin/codex`: the CLI's JS entrypoint, often through a version-manager shim.
  const nodeEntrypoint = (command: string) => {
    const [executable = "", script] = commandTokens(command);
    const scriptName = script ? basename(script).toLowerCase() : "";
    return (
      /^node(?:js)?(?:\.exe)?$/i.test(basename(executable)) &&
      (scriptName === name.toLowerCase() || scriptName === `${name.toLowerCase()}.js`)
    );
  };
  // Windows paths compare without case: `C:\\Users` and `c:\\users` are one file.
  const windowsPath = (value: string) => forwardSlashes(value).toLowerCase();
  const runsInstall = (command: string) =>
    targets.some(
      (target) =>
        command.includes(target) ||
        (/^[a-z]:[\\/]/i.test(target) && windowsPath(command).includes(windowsPath(target))) ||
        forwardSlashes(command).includes(forwardSlashes(target)),
    ) ||
    (!!packageName && forwardSlashes(command).includes(`/node_modules/${packageName}/`));
  const rows = parsePsRows(commands);
  const parents = new Map<number, number>();
  const commandsByPid = new Map<number, string>();
  for (const row of rows) {
    if (row.pid !== null) commandsByPid.set(row.pid, row.command);
    if (row.pid !== null && row.ppid !== null) parents.set(row.pid, row.ppid);
  }
  // Codex's own managed daemon runs from its package store, never from the install updated here.
  const managedStore = (command: string) =>
    name === "codex" &&
    !targets.some((target) => command.includes(target)) &&
    forwardSlashes(commandTokens(command)[0] ?? "").includes("/.codex/packages/");
  return rows.flatMap((row) => {
    if (
      options.selfPid !== undefined &&
      ownedByServer(row.pid, options.selfPid, parents, commandsByPid)
    )
      return [];
    if (scoped && managedStore(row.command)) return [];
    const inUse = named(row.command) || nodeEntrypoint(row.command) || runsInstall(row.command);
    return inUse ? [{ pid: row.pid, command: row.command }] : [];
  });
}

/** Executable basename plus a path tail or subcommand; later arguments may hold prompts or secrets. */
export function shortProcessLabel(command: string): string {
  // Only argv0 is unquoted; a quoted later word (a prompt) stays quoted and is dropped.
  const [argv0 = ""] = commandTokens(command);
  const rest = command.trim().startsWith('"')
    ? command.trim().slice(argv0.length + 2)
    : command.trim().slice(argv0.length);
  const executable = forwardSlashes(argv0);
  const word = rest.trim().split(/\s+/)[0];
  const second = word ? forwardSlashes(word) : undefined;
  const tail = (value: string) => {
    const parts = value.split("/").filter(Boolean);
    return parts.length > 2 ? `.../${parts.slice(-2).join("/")}` : value;
  };
  const head = executable.split("/").pop() ?? executable;
  const detail =
    second === undefined
      ? ""
      : second.includes("/")
        ? ` ${tail(second)}`
        : /^[a-z][\w-]{0,30}$/.test(second)
          ? ` ${second}`
          : "";
  return `${head}${detail}`.slice(0, 80);
}

/** The installer-idle check refused because a matching CLI process is running. */
export class ProviderInUseError extends Error {}

export async function assertProviderInstallerIdle(
  provider: string,
  paths: readonly string[] = [],
  packageName?: string,
) {
  const name = provider === "claudeAgent" ? "claude" : provider;
  const unverifiable = () =>
    new Error(
      "Cannot verify that this installer is idle. Update with its owning installer after closing provider sessions.",
    );
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw unverifiable();
  const stdout =
    process.platform === "win32"
      ? await listWindowsProcesses().catch(() => {
          throw unverifiable();
        })
      : (
          await exec("/bin/ps", ["-axww", "-o", "pid=,ppid=,command="], {
            timeout: 5000,
            maxBuffer: 4 * 1024 * 1024,
          })
        ).stdout;
  const matches = findProviderProcessesInUse(stdout, provider, paths, packageName, {
    selfPid: process.pid,
  });
  if (matches.length > 0) {
    const first = matches[0]!;
    const more = matches.length > 1 ? ` and ${matches.length - 1} more` : "";
    throw new ProviderInUseError(
      `${name} is running (pid ${first.pid ?? "unknown"}: ${shortProcessLabel(first.command)}${more}). ` +
        "Update anyway to install now; running sessions keep the current version until they restart. No processes were stopped.",
    );
  }
}

/**
 * Windows has no `ps`: the same `pid ppid command` rows from Win32_Process.
 * A process whose command line is hidden (another user's) reports its name.
 */
export const WINDOWS_PROCESS_LIST_SCRIPT =
  'Get-CimInstance Win32_Process -ErrorAction Stop | ForEach-Object { $c = if ($_.CommandLine) { $_.CommandLine } else { $_.Name }; Write-Output ("{0} {1} {2}" -f $_.ProcessId, $_.ParentProcessId, ($c -replace "[\\r\\n]+", " ")) }';

export async function listWindowsProcesses(): Promise<string> {
  const systemRoot = process.env.SystemRoot ?? "C:\\Windows";
  const { stdout } = await exec(
    `${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
    ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_PROCESS_LIST_SCRIPT],
    { timeout: 15_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
  );
  if (!/^\s*\d+\s+\d+\s+\S/m.test(stdout)) throw new Error("Empty Windows process list");
  return stdout;
}
