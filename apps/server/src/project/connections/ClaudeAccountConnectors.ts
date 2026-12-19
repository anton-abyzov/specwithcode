/**
 * The MCP servers Claude Code on this machine gets from the claude.ai account
 * it is signed in to, as `claude mcp list` prints them:
 *
 *   claude.ai Higgsfield: https://mcp.higgsfield.ai/mcp - ✔ Connected
 *   claude.ai Stripe: https://mcp.stripe.com - ! Needs authentication
 *
 * The line format is not a contract. Only lines that start with `claude.ai `
 * are read, the words this module knows are mapped, and anything else is
 * "unknown". Only the name, origin, opaque endpoint match and state leave this
 * module. Tool output is never logged.
 * Checked against Claude Code 2.1.331 on macOS, November 28, 2026.
 *
 * @module project/connections/ClaudeAccountConnectors
 */
import * as NodeUtil from "node:util";

import type { McpAccountConnector, McpAccountConnectorsResult } from "@specweave-studio/contracts";

import { endpointMatch } from "./McpEndpoint.ts";
import type { McpToolRun } from "./McpSignInStatus.ts";

export const CLAUDE_LIST_ARGS = ["mcp", "list"] as const;
/** An answer is reused this long unless a fresh one is asked for. */
export const ACCOUNT_CONNECTORS_REUSE_MS = 60_000;
const MAX_CONNECTORS = 200;

const LINE = /^claude\.ai (.+): (https?:\/\/\S+) - (.*)$/u;

function connectorState(words: string): string {
  if (/needs? auth|sign.?in|log.?in/iu.test(words)) return "needs_sign_in";
  if (/fail|error|unreachable|timed? ?out/iu.test(words)) return "failed";
  if (/\bconnected\b/iu.test(words) && !/\b(?:not|dis)\s*connected\b|disconnected/iu.test(words))
    return "connected";
  return "unknown";
}

/**
 * The address as it may be shown: scheme and host only. A path can carry a
 * key (`/s/<secret>/mcp`), as credentials, a query and a fragment can.
 */
function shownAddress(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return `${url.protocol}//${url.host}`.slice(0, 500);
  } catch {
    return null;
  }
}

/** The claude.ai lines of one `claude mcp list` run; every other line is ignored. */
export function parseAccountConnectors(stdout: string): McpAccountConnector[] {
  const connectors: McpAccountConnector[] = [];
  const seen = new Set<string>();
  for (const raw of NodeUtil.stripVTControlCharacters(stdout).split(/\r?\n/u)) {
    const match = LINE.exec(raw.replace(/[^\P{C}]/gu, "").trim());
    if (!match) continue;
    const name = match[1]!.trim().slice(0, 128);
    const address = shownAddress(match[2]!);
    if (name === "" || address === null || seen.has(name)) continue;
    seen.add(name);
    connectors.push({
      name,
      address,
      ...endpointMatch(match[2]),
      state: connectorState(match[3]!),
    });
    if (connectors.length === MAX_CONNECTORS) break;
  }
  return connectors;
}

/** What the run says about the read as a whole. */
export function accountConnectorsStatus(run: McpToolRun): McpAccountConnectorsResult["status"] {
  if (run.missing || run.exitCode !== 0) {
    return /not (?:logged|signed) in|please (?:run )?\/?login|claude (?:auth )?login/iu.test(
      `${run.stdout}\n${run.stderr}`,
    )
      ? "signed_out"
      : "unavailable";
  }
  return "read";
}

export interface AccountConnectorsReader {
  /**
   * `fresh` always runs the command; otherwise an answer under a minute old is
   * reused. `now` is the caller's clock reading, in milliseconds.
   */
  readonly read: (fresh: boolean, now: number) => Promise<McpAccountConnectorsResult>;
}

export function makeAccountConnectorsReader(deps: {
  readonly run: (args: ReadonlyArray<string>) => Promise<McpToolRun>;
}): AccountConnectorsReader {
  type Result = McpAccountConnectorsResult;
  let last: Result | undefined;
  let running: Promise<Result> | undefined;
  /** The one run asked for after the run in flight began. */
  let waiting:
    | { readonly now: number; readonly promise: Promise<Result>; readonly begin: () => void }
    | undefined;
  const run = async (now: number): Promise<Result> => {
    try {
      const result = await deps.run(CLAUDE_LIST_ARGS);
      const status = accountConnectorsStatus(result);
      return {
        status,
        checkedAt: now,
        connectors: status === "read" ? parseAccountConnectors(result.stdout) : [],
      };
    } catch {
      return { status: "unavailable", checkedAt: now, connectors: [] };
    }
  };
  const start = (now: number): Promise<Result> => {
    const mine = run(now).then((result) => {
      // Only a read that worked is kept: after signing in or installing Claude
      // Code, the next ask must not repeat the old failure for a minute.
      last = result.status === "read" ? result : undefined;
      // The waiting run starts in this same step, so no ask ever finds a gap
      // between two runs and starts a third beside them.
      const next = waiting;
      waiting = undefined;
      if (next) next.begin();
      else running = undefined;
      return result;
    });
    running = mine;
    return mine;
  };
  return {
    read: (fresh, now) => {
      if (!running) {
        if (!fresh && last && now - last.checkedAt < ACCOUNT_CONNECTORS_REUSE_MS)
          return Promise.resolve(last);
        return start(now);
      }
      // One run at a time. A plain ask waits for the one in flight, which is
      // newer than anything kept. A fresh ask was made after that run began, so
      // it gets the next run; fresh asks that arrive before that run starts
      // share it, and one that arrives after it starts waits for the run after.
      if (!fresh) return running;
      if (!waiting) {
        let begin = (): void => undefined;
        const promise = new Promise<Result>((resolve) => {
          begin = () => resolve(start(now));
        });
        waiting = { now, promise, begin };
      }
      return waiting.promise;
    },
  };
}
