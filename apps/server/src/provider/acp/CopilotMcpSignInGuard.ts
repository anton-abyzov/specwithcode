// @effect-diagnostics nodeBuiltinImport:off - Copilot owns these machine-local config and process logs.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
import { redactDiagnosticText } from "@specweave-studio/shared/crashReport";
import type { AcpRegistrySettings } from "@specweave-studio/contracts";
import { COPILOT_USAGE_AGENT_ID, resolveCopilotHome } from "../copilotUsageLimits.ts";
import type { AcpSpawnInput } from "./AcpSessionRuntime.ts";
import type { ResolvedAcpRegistryAgent } from "./AcpRegistrySupport.ts";

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function copilotHome(env: NodeJS.ProcessEnv, cwd: string) {
  return NodePath.resolve(
    cwd,
    resolveCopilotHome({ instanceEnvironment: {}, processEnvironment: env }, NodePath),
  );
}

export function isCopilotStart(settings: AcpRegistrySettings, resolved: ResolvedAcpRegistryAgent) {
  return (
    resolved.agent?.id === COPILOT_USAGE_AGENT_ID ||
    (settings.source === "local"
      ? /^copilot(?:\.(?:exe|cmd|bat))?$/iu.test(NodePath.basename(settings.commandPath))
      : settings.agentId === COPILOT_USAGE_AGENT_ID)
  );
}

export async function copilotRemoteMcpServerNames(home: string, cwd: string): Promise<string[]> {
  const names = new Set<string>();
  for (const file of [
    NodePath.join(home, "mcp-config.json"),
    NodePath.join(cwd, ".mcp.json"),
    NodePath.join(cwd, ".github", "mcp.json"),
  ]) {
    try {
      const config: unknown = JSON.parse(await NodeFSP.readFile(file, "utf8"));
      if (!object(config)) continue;
      const servers = config.mcpServers ?? config.servers;
      if (!object(servers)) continue;
      for (const [name, entry] of Object.entries(servers)) {
        if (!object(entry)) continue;
        if (entry.type !== "http" && entry.type !== "sse" && typeof entry.url !== "string")
          continue;
        if (
          object(entry.headers) &&
          Object.keys(entry.headers).some((key) => key.toLowerCase() === "authorization")
        )
          continue;
        names.add(name);
      }
    } catch {
      /* A missing or malformed config contributes no names. */
    }
  }
  return [...names];
}

export function withDisabledMcpServers(
  spawn: AcpSpawnInput,
  names: readonly string[],
): AcpSpawnInput {
  const disabled = new Set(
    spawn.args.flatMap((arg, i) =>
      arg === "--disable-mcp-server"
        ? spawn.args.slice(i + 1, i + 2)
        : arg.startsWith("--disable-mcp-server=")
          ? [arg.slice("--disable-mcp-server=".length)]
          : [],
    ),
  );
  const extra = [...new Set(names)].filter((name) => !disabled.has(name));
  return extra.length
    ? {
        ...spawn,
        args: [...spawn.args, ...extra.flatMap((name) => ["--disable-mcp-server", name])],
      }
    : spawn;
}

export async function backgroundCopilotSpawn(
  settings: AcpRegistrySettings,
  resolved: ResolvedAcpRegistryAgent,
  cwd: string,
  environment: NodeJS.ProcessEnv,
) {
  if (!isCopilotStart(settings, resolved)) return resolved.spawn;
  const startFolder = resolved.spawn.cwd ?? cwd;
  const home = copilotHome({ ...environment, ...resolved.spawn.env }, startFolder);
  const names = await copilotRemoteMcpServerNames(home, cwd);
  if (startFolder !== cwd) names.push(...(await copilotRemoteMcpServerNames(home, startFolder)));
  return withDisabledMcpServers(resolved.spawn, names);
}

export interface CopilotSignInFailure {
  readonly reason: string;
  readonly failedAt: number;
  readonly instanceId?: string;
}
type Failures = Record<string, CopilotSignInFailure>;
const failuresPattern =
  /\b(MCP OAuth login did not complete|could not start MCP OAuth login|MCP OAuth authorization failed)\s+(\{.*\})\s*$/iu;

export async function readCopilotSessionSignInFailures(
  home: string,
  sessionId: string | readonly string[],
  since: number,
): Promise<Failures> {
  const logs = NodePath.join(home, "logs");
  const result: Failures = Object.create(null);
  const ids = (typeof sessionId === "string" ? [sessionId] : sessionId).filter(Boolean);
  if (!ids.length) return result;
  const session = new RegExp(
    "(?<![\\w-])" +
      "(?:" +
      ids.map((id) => id.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("|") +
      ")(?![\\w-])",
    "u",
  );
  for (const file of await NodeFSP.readdir(logs, { withFileTypes: true }).catch(() => [])) {
    if (!file.isFile() || !/^process-.*\.log$/u.test(file.name)) continue;
    const filename = NodePath.join(logs, file.name);
    try {
      const stat = await NodeFSP.stat(filename);
      if (stat.mtimeMs < since || (stat.birthtimeMs > 0 && stat.birthtimeMs < since - 2)) continue;
      const handle = await NodeFSP.open(filename);
      const found: Failures = Object.create(null);
      let matches = false;
      try {
        for await (const line of handle.readLines()) {
          matches ||= session.test(line);
          const match = failuresPattern.exec(line);
          if (!match) continue;
          let fields: unknown;
          try {
            fields = JSON.parse(match[2]!);
          } catch {
            continue;
          }
          if (!object(fields) || typeof fields.server_name !== "string") continue;
          const reason = typeof fields.error === "string" ? fields.error : match[1]!;
          const timestamp = /^\[?(\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2}))/u.exec(line);
          const time = timestamp ? Date.parse(timestamp[1]!) : NaN;
          found[fields.server_name] = {
            reason: redactDiagnosticText(reason.replace(/\s+/gu, " ")).slice(0, 300),
            failedAt: Number.isFinite(time) ? time : stat.mtimeMs,
          };
        }
      } finally {
        await handle.close();
      }
      if (matches) Object.assign(result, found);
    } catch {
      /* A rotated or unreadable process log is not evidence of a failure. */
    }
  }
  return result;
}

const stateFile = (dir: string) => NodePath.join(dir, "copilot-mcp-sign-in.json");
async function readState(dir: string): Promise<Record<string, Failures>> {
  try {
    const value: unknown = JSON.parse(await NodeFSP.readFile(stateFile(dir), "utf8"));
    if (!object(value)) throw new Error("Invalid Copilot sign-in records");
    const state: Record<string, Failures> = Object.create(null);
    for (const [home, entries] of Object.entries(value)) {
      if (!object(entries)) continue;
      const rows: Failures = Object.create(null);
      for (const [name, row] of Object.entries(entries))
        if (object(row) && typeof row.reason === "string" && typeof row.failedAt === "number")
          rows[name] = {
            reason: row.reason,
            failedAt: row.failedAt,
            ...(typeof row.instanceId === "string" ? { instanceId: row.instanceId } : {}),
          };
      state[home] = rows;
    }
    return state;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return Object.create(null);
    throw error;
  }
}

export async function readCopilotFailures(dir: string, home: string): Promise<Failures> {
  return (await readState(dir))[home] ?? Object.create(null);
}

// Only opaque selectors cross the wire. Never accept a client-provided directory.
const homeId = (home: string) => NodeCrypto.createHash("sha256").update(home).digest("hex");
export function copilotFailureTools(dir: string) {
  return {
    copilotFailures: async () =>
      Object.entries(await readState(dir)).flatMap(([home, rows]) =>
        Object.entries(rows).map(([name, row]) => ({ ...row, name, homeId: homeId(home) })),
      ),
    clearCopilotFailure: async (name: string, id: string) => {
      const home = Object.keys(await readState(dir)).find((key) => homeId(key) === id);
      if (home) await updateCopilotFailures(dir, home, name);
    },
  };
}

// The server owns its state folder. Serialize concurrent closes and retries across all instances.
let pending = Promise.resolve();
export function updateCopilotFailures(dir: string, home: string, change: Failures | string) {
  const next = pending.then(async () => {
    const state = await readState(dir);
    const rows = (state[home] ??= Object.create(null));
    if (typeof change === "string") delete rows[change];
    else
      for (const [name, row] of Object.entries(change)) {
        if (!rows[name] || rows[name].failedAt <= row.failedAt) rows[name] = row;
      }
    if (!Object.keys(rows).length) delete state[home];
    const tmp = stateFile(dir) + "." + NodeCrypto.randomUUID();
    await NodeFSP.mkdir(dir, { recursive: true, mode: 0o700 });
    try {
      await NodeFSP.writeFile(tmp, JSON.stringify(state), { mode: 0o600, flag: "wx" });
      await NodeFSP.rename(tmp, stateFile(dir));
    } finally {
      await NodeFSP.rm(tmp, { force: true });
    }
  });
  pending = next.catch(() => {});
  return next;
}
