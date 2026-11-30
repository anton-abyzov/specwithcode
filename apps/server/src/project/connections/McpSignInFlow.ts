// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off - the tool's login runs in a PTY driven by Node callbacks and timers.
/**
 * Runs an AI tool's own sign-in to a remote MCP server on this machine:
 * `claude mcp login <name> --no-browser` or `codex mcp login <name> --no-browser`.
 * Both print the server's authorize page, then wait for the browser to come
 * back to a localhost address on this machine, or for that address to be
 * pasted. Claude Code refuses to run its login without a terminal, so both run
 * in a PTY. The tool stores its own sign-in; this module only publishes the
 * authorize link and hands a checked redirect address to the tool. The
 * transcript and the pasted address never leave it.
 *
 * Output seen on macOS, November 28, 2026 (Claude Code 2.1.331, Codex 0.156.1):
 * Claude prints the link twice inside an OSC 8 terminal hyperlink, then
 * "Or paste the redirect URL here:"; Codex prints it once, then
 * "Callback URL (input hidden):".
 *
 * @module project/connections/McpSignInFlow
 */
import * as NodeCrypto from "node:crypto";

import type {
  McpSignInFlowState,
  McpSignInState,
  McpSignInTool,
} from "@specweave-studio/contracts";

import type { PtyProcess } from "../../terminal/PtyAdapter.ts";
import { safeLine } from "./McpSignInStatus.ts";

/** A person may need minutes for a password manager or a second factor. */
const DEFAULT_TIMEOUT_MS = 10 * 60_000;
/** How long the check after a login may take before the sign-in is called failed. */
const VERIFY_TIMEOUT_MS = 90_000;
const TRANSCRIPT_LIMIT = 32_768;

const TERMINAL_CODES =
  // oxlint-disable-next-line no-control-regex -- escape sequences are what this removes
  /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b\[[0-9;?]*[ -/]*[@-~]/gu;

export const mcpLoginArgs = (name: string) => ["mcp", "login", name, "--no-browser"];

const toolLabel = (tool: McpSignInTool) => (tool === "codex" ? "Codex" : "Claude Code");

/**
 * The authorize page a login printed: the first https address with
 * `response_type=code` or an `/authorize` path and a `state`. Only a link with
 * something after it counts, since output arrives in pieces.
 */
export function readMcpLoginLink(output: string): string | undefined {
  const text = output.replace(TERMINAL_CODES, " ");
  for (const match of text.matchAll(/https:\/\/[^\s"'<>]+(?=[\s"'<>])/gu)) {
    try {
      const url = new URL(match[0]);
      if (url.username || url.password) continue;
      const authorize =
        url.searchParams.get("response_type") === "code" || /\/authorize\b/u.test(url.pathname);
      if (authorize && url.searchParams.has("state")) return url.href;
    } catch {
      // Not an address after all; keep looking.
    }
  }
  return undefined;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The address the browser showed after approving, as one line for the tool:
 * http on this machine's loopback, with `code` and `state`. Anything else is
 * refused with a reason that never quotes it.
 */
export function readRedirectUrl(
  pasted: string,
): { readonly ok: true; readonly line: string } | { readonly ok: false; readonly reason: string } {
  const text = pasted.trim();
  // oxlint-disable-next-line no-control-regex -- a pasted line break would answer a second prompt
  if (text.length === 0 || text.length > 4096 || /[\u0000-\u001f\u007f\s]/u.test(text))
    return { ok: false, reason: "Paste the whole address from the browser's address bar." };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, reason: "That is not a web address. Copy it from the address bar." };
  }
  if (url.protocol !== "http:" || !LOOPBACK.has(url.hostname) || url.username || url.password)
    return {
      ok: false,
      reason:
        "That is not the address the sign-in returns to. It starts with http://localhost or http://127.0.0.1.",
    };
  if (url.searchParams.has("error"))
    return { ok: false, reason: "The server refused the sign-in. Start again." };
  if (!url.searchParams.get("code") || !url.searchParams.get("state"))
    return { ok: false, reason: "The address has no sign-in code. Approve the page first." };
  return { ok: true, line: url.href };
}

/** A short reason from the login's output, never the link or anything secret-shaped. */
export function mcpLoginFailure(tool: McpSignInTool, transcript: string): string {
  const text = transcript.replace(TERMINAL_CODES, "");
  if (/isn't an interactive terminal|not a tty/iu.test(text))
    return `${toolLabel(tool)} would not sign in without a terminal on this machine.`;
  if (/No MCP server|not found|unknown server/iu.test(text))
    return `${toolLabel(tool)} has no server by this name on this machine.`;
  if (/does not support OAuth|not support oauth|No OAuth/iu.test(text))
    return "This server does not use a sign-in.";
  const lines = text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(
      (line) =>
        line &&
        !/https?:\/\//u.test(line) &&
        !/^Callback URL \(input hidden\)|^Or paste|paste that URL here|copy the full URL/iu.test(
          line,
        ),
    );
  const reported = lines.findLast((line) => /^error\b/iu.test(line))?.replace(/^error:?\s*/iu, "");
  const detail = safeLine(reported ?? lines.at(-1) ?? "", 200, text);
  return detail
    ? `${toolLabel(tool)} could not finish signing in: ${detail}`
    : `${toolLabel(tool)} could not finish signing in. Start again.`;
}

/** Claude Code asks again after an address it cannot use; the person needs to know. */
const PASTE_REFUSED =
  /doesn't look like a redirect URL|does not match|not a valid (?:redirect|callback)/iu;

export interface McpSignInFlowDeps {
  /** Starts the tool's login in a PTY; rejects when it cannot start. */
  readonly spawn: (
    tool: McpSignInTool,
    args: ReadonlyArray<string>,
    cwd: string,
  ) => Promise<PtyProcess>;
  /** The tool's own report for this server, read after the login ends. */
  readonly check: (tool: McpSignInTool, name: string, cwd: string) => Promise<McpSignInState>;
  readonly timeoutMs?: number;
  readonly verifyTimeoutMs?: number;
  readonly now?: () => number;
  readonly newFlowId?: () => string;
}

export interface McpSignInFlow {
  /** `cwd` is where the tool runs, so Claude Code finds a project's own entry. */
  readonly start: (tool: McpSignInTool, name: string, cwd: string) => McpSignInFlowState;
  readonly status: () => McpSignInFlowState;
  readonly submit: (flowId: string, pasted: string) => McpSignInFlowState;
  readonly cancel: (flowId?: string) => McpSignInFlowState;
}

export class McpSignInRefused extends Error {}

const IDLE: McpSignInFlowState = {
  flowId: null,
  phase: "idle",
  tool: null,
  name: null,
  link: null,
  failure: null,
  message: null,
  expiresAt: null,
};
const ACTIVE = new Set<McpSignInFlowState["phase"]>(["starting", "waiting", "verifying"]);

export function makeMcpSignInFlow(deps: McpSignInFlowDeps): McpSignInFlow {
  const now = deps.now ?? Date.now;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const verifyTimeoutMs = deps.verifyTimeoutMs ?? VERIFY_TIMEOUT_MS;
  const newFlowId = deps.newFlowId ?? (() => NodeCrypto.randomUUID());
  let state: McpSignInFlowState = IDLE;
  let pty: PtyProcess | undefined;
  /** Output since the last pasted address, to notice the tool refusing it. */
  const afterPaste: { current: string | null } = { current: null };
  let stop: (() => void) | undefined;

  const isActive = (flowId: string) => state.flowId === flowId && ACTIVE.has(state.phase);
  const set = (flowId: string, patch: Partial<McpSignInFlowState>) => {
    // A finished or replaced flow never overwrites the current one.
    if (!isActive(flowId)) return;
    state = { ...state, ...patch };
    if (!ACTIVE.has(state.phase)) {
      const finish = stop;
      stop = undefined;
      finish?.();
    }
  };

  const verify = (
    flowId: string,
    tool: McpSignInTool,
    name: string,
    cwd: string,
    transcript: string,
  ) => {
    set(flowId, { phase: "verifying" });
    const settle = (after: McpSignInState | "late") =>
      set(
        flowId,
        after === "signed-in"
          ? { phase: "succeeded", message: `${toolLabel(tool)} is signed in to ${name}.` }
          : after === "late"
            ? {
                phase: "failed",
                failure: "timeout",
                message: `${toolLabel(tool)} did not report the sign-in in time. Use Check sign-in to see whether it is stored.`,
              }
            : { phase: "failed", failure: "failed", message: mcpLoginFailure(tool, transcript) },
      );
    // The check has its own deadline: a wedged one must not hold the one sign-in slot.
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"late">((resolve) => {
      deadline = setTimeout(() => resolve("late"), verifyTimeoutMs);
      deadline.unref?.();
    });
    void Promise.race([deps.check(tool, name, cwd).catch((): McpSignInState => "unknown"), late])
      .then(settle)
      .finally(() => clearTimeout(deadline));
  };

  const run = async (flowId: string, tool: McpSignInTool, name: string, cwd: string) => {
    let spawned: PtyProcess;
    try {
      spawned = await deps.spawn(tool, mcpLoginArgs(name), cwd);
    } catch (cause) {
      if (cause instanceof McpSignInRefused)
        return set(flowId, { phase: "failed", failure: "unavailable", message: cause.message });
      const missing = /ENOENT|not found/iu.test(
        String((cause as { cause?: unknown } | null)?.cause ?? cause),
      );
      return set(flowId, {
        phase: "failed",
        failure: missing ? "not-installed" : "unavailable",
        message: missing
          ? `${toolLabel(tool)} is not installed on this machine.`
          : `${toolLabel(tool)}'s sign-in could not start on this machine.`,
      });
    }
    if (!isActive(flowId)) {
      spawned.kill();
      return;
    }
    pty = spawned;
    let transcript = "";
    const detachData = spawned.onData((data) => {
      transcript = (transcript + data).slice(-TRANSCRIPT_LIMIT);
      if (afterPaste.current !== null) {
        afterPaste.current += data;
        if (PASTE_REFUSED.test(afterPaste.current.replace(TERMINAL_CODES, ""))) {
          afterPaste.current = null;
          set(flowId, {
            message: `${toolLabel(tool)} did not accept that address. Paste the address from the page this sign-in opened, after approving it.`,
          });
        }
      }
      if (state.link !== null) return;
      const link = readMcpLoginLink(transcript);
      if (link) set(flowId, { phase: "waiting", link });
    });
    const detachExit = spawned.onExit(({ exitCode }) => {
      pty = undefined;
      if (!isActive(flowId)) return;
      // Claude Code exits 0 when interrupted too, so the tool's own report decides.
      if (exitCode === 0 || state.link !== null) return verify(flowId, tool, name, cwd, transcript);
      set(flowId, {
        phase: "failed",
        failure: "failed",
        message: mcpLoginFailure(tool, transcript),
      });
    });
    const previous = stop;
    stop = () => {
      previous?.();
      detachData();
      detachExit();
      try {
        spawned.kill();
      } catch {
        /* The login may already have exited. */
      }
      pty = undefined;
    };
  };

  return {
    start: (tool, name, cwd) => {
      if (ACTIVE.has(state.phase)) {
        if (state.tool === tool && state.name === name) return state;
        throw new McpSignInRefused(
          `A sign-in to ${state.name ?? "a server"} in ${toolLabel(state.tool ?? tool)} is already running on this machine. Finish or cancel it first.`,
        );
      }
      const flowId = newFlowId();
      afterPaste.current = null;
      state = {
        ...IDLE,
        flowId,
        phase: "starting",
        tool,
        name,
        expiresAt: now() + timeoutMs,
      };
      const timer = setTimeout(() => {
        // Once the login exited the sign-in may be stored, so verifying runs to its end.
        if (state.flowId === flowId && state.phase === "verifying") return;
        set(flowId, {
          phase: "failed",
          failure: "timeout",
          message: "The sign-in waited too long. Start again.",
        });
      }, timeoutMs);
      timer.unref?.();
      stop = () => clearTimeout(timer);
      void run(flowId, tool, name, cwd).catch(() =>
        set(flowId, {
          phase: "failed",
          failure: "unavailable",
          message: `${toolLabel(tool)}'s sign-in could not run on this machine.`,
        }),
      );
      return state;
    },
    status: () => state,
    submit: (flowId, pasted) => {
      if (state.flowId !== flowId || state.phase !== "waiting" || pty === undefined)
        throw new McpSignInRefused("This sign-in is no longer waiting. Start again.");
      const read = readRedirectUrl(pasted);
      if (!read.ok) throw new McpSignInRefused(read.reason);
      afterPaste.current = "";
      state = { ...state, message: null };
      try {
        pty.write(`${read.line}\r`);
      } catch {
        throw new McpSignInRefused("The sign-in stopped before the address arrived. Start again.");
      }
      return state;
    },
    cancel: (flowId) => {
      if (
        state.flowId !== null &&
        ACTIVE.has(state.phase) &&
        (flowId === undefined || flowId === state.flowId)
      )
        set(state.flowId, { phase: "cancelled", message: "Sign-in cancelled." });
      return state;
    },
  };
}
