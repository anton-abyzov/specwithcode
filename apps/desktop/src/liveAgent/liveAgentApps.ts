// @effect-diagnostics nodeBuiltinImport:off -- The one-shot native listing has no shell or renderer arguments.
import * as NodeChildProcess from "node:child_process";
import * as NodeUtil from "node:util";
import {
  isLiveAgentShare,
  LIVE_AGENT_SHAREABLE_APPS_MAX,
  type LiveAgentShareableApp,
} from "@specweave-studio/shared/liveAgent/protocol";

const execute = NodeUtil.promisify(NodeChildProcess.execFile);
const list = async (helper: string, signal: AbortSignal) =>
  (await execute(helper, ["--agent-apps"], { signal, timeout: 3000, maxBuffer: 256 * 1024 }))
    .stdout;

/** Read only the helper's one-line allowlist. No renderer-supplied path reaches the icon reader. */
export async function shareableApps(
  executable: (signal: AbortSignal) => Promise<string>,
  icon: (path: string) => Promise<string | null>,
  read = list,
): Promise<readonly LiveAgentShareableApp[]> {
  try {
    const signal = AbortSignal.timeout(3000);
    const line = (await read(await executable(signal), signal)).replace(/\r?\n$/, "");
    if (signal.aborted || /[\r\n]/.test(line)) return [];
    const result = JSON.parse(line) as { apps?: unknown };
    if (
      !Array.isArray(result?.apps) ||
      Object.keys(result).length !== 1 ||
      result.apps.length > LIVE_AGENT_SHAREABLE_APPS_MAX
    )
      return [];
    const rows: Omit<LiveAgentShareableApp, "icon">[] = [];
    for (const row of result.apps) {
      if (!row || typeof row !== "object" || Object.hasOwn(row, "kind")) return [];
      const app = { kind: "app", ...row };
      if (!isLiveAgentShare(app) || app.kind !== "app") return [];
      const { bundleId, name, path } = app;
      if (!rows.some((item) => item.bundleId === bundleId && item.path === path))
        rows.push({ bundleId, name, path });
    }
    return await Promise.all(
      rows.map(async (app) => ({ ...app, icon: await icon(app.path).catch(() => null) })),
    );
  } catch {
    // Includes a timeout, a malformed line and a helper that predates --agent-apps.
    return [];
  }
}
