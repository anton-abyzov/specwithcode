// @effect-diagnostics nodeBuiltinImport:off - One private stdio app-server process owns the plan sign-in.
/**
 * The signed-in Codex CLI app-server as a planner on the person's ChatGPT plan (opt-in, never the
 * default). The guards follow the recorded-memo path: the native route is verified, the account
 * must be a ChatGPT sign-in, tools, MCP servers and the shell environment are off, and every turn
 * runs on a read-only ephemeral thread that no other request has used.
 *
 * Warm threads: the first turn of a new thread waits 0.6 to 0.8 s inside Codex before the model
 * starts (t79). So a session (`openSession`) gets one thread that has already run a fixed warm-up
 * turn: constant text, no screen, no request and no personal data, on the standard tier. A screen
 * turn takes that thread and uses it once; after the turn it is unsubscribed, so no screenshot or
 * request ever reaches a later request, and no thread grows. A spare is warmed in the background
 * as soon as the warm thread is taken. Warm-ups are counted, run only for an open session, at most
 * `MAX_UNUSED_WARMUPS` ahead of its requests, never while the plan limit is reached, and stop after
 * `MAX_WARM_FAILURES` failures in a row. Closing the session (or the process ending) drops every
 * thread it holds; a warm-up cut off by the close is interrupted, and a thread that starts after it
 * is unsubscribed. A closed session never opens again. `LANE_IDLE_MS` without use drops the
 * threads but keeps the session, so the next speech start warms again. A turn with no warm thread
 * ready starts a new one. Each screen turn costs one plan turn for itself and one for the spare.
 *
 * Streaming: only lines that cause no input may leave before their item completes. An item that
 * started as an answer releases its complete `say` and `ink` lines (a highlight, a drawing) while
 * it streams, each one only if it parses on the frame the model saw. The first other line (a
 * press, a click, a type, a done, a handoff, prose) holds it and the rest until `item/completed`
 * names the item an answer. A start that says answer is not enough for input, since the
 * completion can still call it commentary, and the desktop runs each line as it arrives: a
 * refusal after a released command could not undo it. A completion that does not name an answer,
 * a tool attempt, an unexpected item or a broken reply after released lines still refuses the
 * turn, so nothing after them runs; what was released was only speech or ink.
 *
 * Deltas are kept only when they carry this turn's thread and turn ids and belong to an answer
 * item, never commentary. Phases that disagree, a completion with no phase, text after
 * completion, and a turn that completes with an item still open or text bound to no started item
 * all refuse the turn. Any other item (a command, a file change, a tool call) or any request from
 * the server (an approval) refuses the turn and interrupts it. So does an agent message with a
 * `delivery` (the async user-message tools the model catalog adds and no flag removes). The
 * screenshot goes in as a data URL, so nothing is written to disk, and each thread unloads as soon
 * as it is let go, so the screen never stays in the warm process. Plan limits apply; there is no spend meter.
 *
 * A reached plan limit refuses the step, and the warm-up, before a thread starts, and a step again
 * before the screen is sent. Once the plan is spent, Codex would draw on bought credits, which is
 * paid use, so a spent plan counts as reached even when credits remain. The limit is read at each
 * handshake and session open, before a step or warm-up while it is reached or unknown, and from
 * every update the app-server sends. An unknown limit that cannot be read refuses the step, a
 * reached one stays reached, and a recheck that cannot read it reports `check_failed`, never `ready`.
 *
 * t103: a turn Codex (or the capacity gate) refuses with its usage limit holds even when the next
 * read still shows room (the read said 99% while every turn was refused). The hold is bound to the
 * fullest window and lasts until that window resets, a read shows it emptier than at the refusal
 * (a redeemed reset, another account) or a later reset, a read shows the limit reached, or
 * `REFUSAL_HOLD_MS` passes when no reset time is known. Without it each step re-read 99%, sent the
 * screen again, was refused again, and the setup went back to `ready`.
 *
 * Every thread and turn names its model, the service tier (`default`; `priority` when Faster is
 * chosen and the model offers it; `ultrafast` when Ultrafast is chosen and the model offers it,
 * else `priority`, else `default`; see `resolvePlanTier`) and, when the model lists reasoning efforts, the lowest one, so
 * the person's own Codex defaults (another model, a higher effort, a tier) never apply to a screen
 * step. A model that lists no effort gets none named. A thread that reports another effort than the
 * one named is refused. Only a ChatGPT sign-in may plan: an API key or a cloud account bills per
 * use and is refused, and no paid key is ever used in its place.
 *
 * The client's tool set comes from OpenAI's model catalog, not from these flags, and a new client
 * version can change it without Persi seeing the outgoing tool list. So only a tested release
 * (`TESTED_CODEX_VERSIONS`, read from the `initialize` user agent) may plan; any other is refused,
 * and the check names the release it saw. A feature-list check cannot stand in for the measured
 * list: a tool the catalog adds needs no flag, and `experimentalFeature/list` reports
 * `unified_exec` on while `config/read` reports it off under the same arguments (0.177.3 to 0.179.0).
 *
 * A cancel or the deadline rejects every pending request at once and is checked after each await,
 * before anything is sent: a turn cancelled while its thread starts never sends the screen, and a
 * thread that starts late is unsubscribed. A turn already started is interrupted exactly once.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";

import { parseCommandLine } from "@specweave-studio/shared/liveAgent/commandLines";
import {
  LIVE_AGENT_PLAN_TESTED_CODEX,
  planCodexTested,
  planModelLeftOut,
  planTierRuns,
  type LiveAgentPlanState,
  type LiveAgentPlanTier,
  type LiveAgentPlanTurn,
} from "@specweave-studio/shared/liveAgent/planStatus";
import type { LiveAgentTurnError } from "@specweave-studio/shared/liveAgent/protocol";

import { memoEnvironment } from "../../assets/recordedMemo.ts";
import { codexNativeRouteVerified } from "../../provider/CodexProvider.ts";
import { CODEX_TEXT_GENERATION_FEATURES_OFF } from "../../provider/codexLaunchArgs.ts";
import { PLANNER_DEADLINE_MS, type PlannerCall, type PlannerEvent } from "./stream.ts";

export interface CodexTransport {
  readonly write: (line: string) => void;
  readonly close: () => void;
  /**
   * After `close`: true once the process has exited and no process it started still runs. A
   * transport without it cannot show that, so a check that needs it does not pass.
   */
  readonly gone?: () => Promise<boolean>;
}

export type CodexOpen = (handlers: {
  readonly line: (line: string) => void;
  readonly closed: () => void;
}) => CodexTransport;

const DISABLED_FEATURES = [
  "shell_tool",
  "unified_exec",
  "js_repl",
  "code_mode",
  "multi_agent",
  "multi_agent_v2",
  "image_generation",
  "plugin_hooks",
  "enable_mcp_apps",
];
/**
 * Tools and context the model catalog would otherwise add on the tested client: local image
 * reads (direct and through code mode), sleep, goals, computer, browser and in-app browser use,
 * tool suggestions and memories. `view_image` and `code_mode_host` are the two that read a local
 * file the model names and send it out.
 */
const STRICT_FEATURES = [
  "view_image",
  "code_mode_host",
  "sleep_tool",
  "goals",
  "computer_use",
  "browser_use",
  "browser_use_external",
  "in_app_browser",
  "tool_suggest",
  "memories",
  // Off by default, so a person may turn them on in config.toml for normal Codex use: the network
  // proxy and the newer MCP and apps paths. Forced off and read back as false on 0.177.3, 0.177.4,
  // 0.178.0 and 0.179.0, also over a config.toml that turns all three on.
  "network_proxy",
  "codex_apps_mcp_2026_07_28",
  "mcp_2026_07_28",
];
/** No analytics, no update check, no AGENTS.md from parent folders, no skills list. */
const STRICT_SETTINGS = [
  "analytics.enabled=false",
  "check_for_update_on_startup=false",
  "project_doc_max_bytes=0",
  "skills.include_instructions=false",
  "skills.bundled.enabled=false",
];
/**
 * Exact client releases whose tool set and refusals were measured offline. A release is added
 * only after the tool-call and disk checks are rerun on it; a patch of a tested release is not
 * tested by itself.
 */
export const TESTED_CODEX_VERSIONS: readonly string[] = LIVE_AGENT_PLAN_TESTED_CODEX;
const GUARDED_FEATURES = [
  ...DISABLED_FEATURES,
  ...STRICT_FEATURES,
  ...CODEX_TEXT_GENERATION_FEATURES_OFF.flatMap((arg) => {
    const match = /^features\.(\w+)=false$/.exec(arg);
    return match ? [match[1]!] : [];
  }),
];
/** Items an answer may contain. Anything else means the model tried to act. */
const ANSWER_ITEMS = new Set(["userMessage", "agentMessage", "reasoning"]);
/** Characters per token used to bound the plan's output, which the app-server cannot cap. */
const CHARS_PER_TOKEN = 4;
const HANDSHAKE_MS = 15_000;
/** How long a reply to a cancelled request is still waited for, to clean up after it. */
const LATE_REPLY_MS = PLANNER_DEADLINE_MS;

/**
 * An MCP server name Codex accepts and a `-c` dotted path can carry bare. A name with anything
 * else (a dot, a quote, `=`) could not be turned off on its own, so the voice refuses it.
 */
const MCP_SERVER_NAME = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The MCP servers a `config/read` answer lists, or null when the table is missing or a name could
 * not be turned off by `codexArgs`. Only the names are read: never a command, URL or environment.
 */
export function mcpServerNames(config: unknown): string[] | null {
  const servers = rec(rec(config)?.mcp_servers);
  if (servers === null) return null;
  const names = Object.keys(servers);
  return names.every((name) => MCP_SERVER_NAME.test(name)) ? names.sort() : null;
}

/**
 * The app-server's flags. `disabledServers` turns each named MCP server off for this process
 * only, with `-c mcp_servers.<name>.enabled=false`: on 0.177.3, `mcp_servers={}` merges into the
 * config.toml table and stops nothing, while a per-server key reads back as off and the server
 * never starts. The person's config.toml is never read or written.
 */
export const codexArgs = (disabledServers: readonly string[] = []): string[] => [
  "app-server",
  ...CODEX_TEXT_GENERATION_FEATURES_OFF,
  ...[...DISABLED_FEATURES, ...STRICT_FEATURES].flatMap((key) => ["-c", `features.${key}=false`]),
  ...STRICT_SETTINGS.flatMap((setting) => ["-c", setting]),
  "-c",
  "mcp_servers={}",
  "-c",
  'web_search="disabled"',
  "-c",
  'model_provider="openai"',
  "-c",
  'forced_login_method="chatgpt"',
  ...disabledServers
    .filter((name) => MCP_SERVER_NAME.test(name))
    .flatMap((name) => ["-c", `mcp_servers.${name}.enabled=false`]),
];

/** The processes started by `root`, at any depth, from one `ps` listing. Empty if unreadable. */
function descendantsOf(root: number): number[] {
  let listing: string;
  try {
    listing = NodeChildProcess.execFileSync("/bin/ps", ["-A", "-o", "pid=,ppid="], {
      encoding: "utf8",
      timeout: 2_000,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return [];
  }
  const children = new Map<number, number[]>();
  for (const row of listing.split("\n")) {
    const [pid, ppid] = row.trim().split(/\s+/).map(Number);
    if (!Number.isSafeInteger(pid) || !Number.isSafeInteger(ppid)) continue;
    children.set(ppid!, [...(children.get(ppid!) ?? []), pid!]);
  }
  const found: number[] = [];
  const queue = [root];
  while (queue.length > 0 && found.length < 256) {
    for (const child of children.get(queue.shift()!) ?? []) {
      found.push(child);
      queue.push(child);
    }
  }
  return found;
}

/**
 * Freezes `root` and every process it started, at any depth, and returns the ones it started. A
 * stopped process starts nothing more, so the listing is taken again until it holds no new process:
 * a child started while the first listing ran is found by the next one, while its parent still
 * holds it. Bounded, like `descendantsOf`.
 */
function freezeTree(root: number): number[] {
  const stop = (pid: number) => {
    try {
      process.kill(pid, "SIGSTOP");
    } catch {}
  };
  stop(root);
  const frozen = new Set<number>();
  for (let round = 0; round < 8; round += 1) {
    const fresh = descendantsOf(root).filter((pid) => !frozen.has(pid));
    if (fresh.length === 0) break;
    for (const pid of fresh) {
      frozen.add(pid);
      stop(pid);
    }
  }
  return [...frozen];
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * The real app-server: filtered environment, no stderr, killed on close. `disabledServers` goes
 * to `codexArgs`. With `reap` (ChatGPT voice), every process it started is killed with it, and
 * `gone` can show that none still runs; the planner closes as before.
 */
export function spawnCodex(
  binary: string,
  cwd: string,
  homePath?: string,
  disabledServers: readonly string[] = [],
  options: { readonly reap?: boolean } = {},
): CodexOpen {
  return (handlers) => {
    const child = NodeChildProcess.spawn(binary, codexArgs(disabledServers), {
      cwd,
      env: memoEnvironment(process.env, homePath),
      stdio: ["pipe", "pipe", "ignore"],
    });
    const lines = NodeReadline.createInterface({ input: child.stdout });
    let open = true;
    let started: number[] = [];
    const exited = new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) resolve();
      child.once("exit", () => resolve());
      child.once("error", () => resolve());
    });
    const close = () => {
      if (!open) return;
      open = false;
      lines.close();
      // Its own children go with it: none of them may outlive the process Persi started.
      // A process that already ended left its children to launchd: its PID may name another now.
      const running = child.exitCode === null && child.signalCode === null;
      started =
        options.reap === true && running && child.pid !== undefined ? freezeTree(child.pid) : [];
      child.kill("SIGKILL");
      for (const pid of started) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {}
      }
      handlers.closed();
    };
    lines.on("line", (line) => handlers.line(line));
    child.on("error", close);
    child.on("exit", close);
    child.stdin.on("error", close);
    return {
      write: (line) => {
        if (open) child.stdin.write(line);
      },
      close,
      gone: async () => {
        if (open || options.reap !== true) return false;
        const pause = (ms: number) =>
          // @effect-diagnostics-next-line globalTimers:off - a plain transport; bounded waits.
          new Promise<void>((resolve) => setTimeout(resolve, ms).unref());
        const waited = await Promise.race([
          exited.then(() => true),
          pause(2_000).then(() => false),
        ]);
        if (!waited) return false;
        // A process just sent SIGKILL can still answer for a moment: it has about 1 s to go.
        for (let round = 0; round < 20; round += 1) {
          if (started.every((pid) => !alive(pid))) return true;
          await pause(50);
        }
        return false;
      },
    };
  };
}

class CodexRefused extends Error {
  readonly code: LiveAgentTurnError;
  /** What the plan check reports for this refusal. */
  readonly plan: LiveAgentPlanState;
  constructor(code: LiveAgentTurnError, plan: LiveAgentPlanState = "check_failed") {
    super(code);
    this.code = code;
    this.plan = plan;
  }
}

/** Reasoning efforts from lowest to highest. A model is always asked for its lowest one. */
const EFFORT_ORDER = ["none", "minimal", "low", "medium", "high", "xhigh"];

/**
 * The fixed warm-up turn. It names no screen, no request and nothing about the person; its answer
 * is read only to see that the turn completed, and never forwarded. It holds no command verb (no
 * `done`, `say` or input), so the history a screen turn starts from never shows one being asked
 * for or given.
 */
export const WARMUP_TEXT = "Connection check. Reply with the single word: ready";
/** The tier Codex is asked for on a turn. `default` is standard speed. */
const STANDARD_TIER = "default";
const PRIORITY_TIER = "priority";
const ULTRAFAST_TIER = "ultrafast";
/** Warm-ups a session may run ahead of its requests: the first warm thread and one spare. */
export const MAX_UNUSED_WARMUPS = 2;
/** Warm-ups that fail in a row before a session stops warming. */
export const MAX_WARM_FAILURES = 2;
/** A session not used for this long drops its threads, like an idle grant. */
export const LANE_IDLE_MS = 10 * 60_000;
/** How long a refused turn holds the limit as reached when no reset time is known. */
export const REFUSAL_HOLD_MS = 15 * 60_000;
/** Closed sessions remembered, so a late open for one of them is refused. */
const MAX_ENDED_SESSIONS = 64;

/**
 * A plan limit as the app-server reports it. Only the reached flag and reset time are kept. When
 * the limit is not reached the reset time is the fullest window's, so a refused turn knows how
 * long to hold; the setup shows it only for a reached limit.
 */
export interface CodexPlanLimit {
  readonly reached: boolean;
  readonly resetsAtMs: number | null;
}

/** One image model the plan offers, as `model/list` lists it. */
export interface CodexPlanModel {
  readonly id: string;
  readonly label: string;
  /** The lowest effort it lists; null when it takes none. */
  readonly effort: string | null;
  /** Whether it offers the priority tier. */
  readonly priority: boolean;
  /** Whether it offers the ultrafast tier. */
  readonly ultrafast: boolean;
}

/**
 * The service tier sent for a chosen tier on a model, and the tier that then runs. Ultrafast steps
 * down to priority, then default, on a model without it; Faster steps down to default. Used by
 * both the turn and its header, so the header always names what ran.
 */
export function resolvePlanTier(
  chosen: LiveAgentPlanTier | undefined,
  model: Pick<CodexPlanModel, "priority" | "ultrafast">,
): {
  readonly wire: typeof STANDARD_TIER | typeof PRIORITY_TIER | typeof ULTRAFAST_TIER;
  readonly ran: LiveAgentPlanTier;
} {
  const ran = planTierRuns(chosen ?? "standard", {
    faster: model.priority,
    ultrafast: model.ultrafast,
  });
  const wire = {
    standard: STANDARD_TIER,
    faster: PRIORITY_TIER,
    ultrafast: ULTRAFAST_TIER,
  } as const;
  return { wire: wire[ran], ran };
}

/** The plan check: never a credential, an email or a plan name, only what the setup shows. */
export interface CodexPlanCheck {
  readonly state: LiveAgentPlanState;
  readonly version: string | null;
  readonly effort: string | null;
  /** The image models the plan offers now, left-out models removed. Empty when not reached. */
  readonly models: readonly CodexPlanModel[];
}

/** How a session's screen turn may use its warm thread. */
export interface CodexRunOptions {
  /** The open session whose warm thread a screen turn takes. */
  readonly session?: string;
  readonly tier?: LiveAgentPlanTier;
  /** The frame the model sees: lines that parse on it may be released while they stream. */
  readonly lines?: {
    readonly width: number;
    readonly height: number;
    readonly elements: readonly number[];
    readonly grid: boolean;
  };
  /** Told whether the turn ran on a warm thread, once its thread is known. */
  readonly onThread?: (warm: boolean) => void;
}

/** Counters for tests and the measure lane. Nothing in them names a thread or a screen. */
export interface CodexPlanStats {
  processes: number;
  warmupsStarted: number;
  warmupsReady: number;
  warmupsFailed: number;
  warmTurns: number;
  freshTurns: number;
  /** Input and output tokens the warm-ups reported, summed: what warming costs the plan. */
  warmupInputTokens: number;
  warmupOutputTokens: number;
}

type Rec = Record<string, unknown>;
const rec = (value: unknown): Rec | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Rec) : null;

interface Sink {
  readonly push: (event: PlannerEvent) => void;
  readonly notify: (method: string, params: Rec) => void;
  readonly refuse: () => void;
}

/** One open session's warm threads. */
interface Lane {
  readonly session: string;
  readonly model: string;
  readonly system: string;
  /** A warmed thread no request has used. */
  ready: string | null;
  warming: { readonly abort: AbortController; readonly done: Promise<void> } | null;
  warmups: number;
  requests: number;
  failures: number;
  closed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

/**
 * One warm app-server shared by every turn of this server. The handshake (native route, account,
 * features) runs once per process; each model's image support is checked once.
 */
export class CodexPlanClient {
  private transport: CodexTransport | null = null;
  private ready: Promise<void> | null = null;
  private nextId = 10;
  private readonly pending = new Map<number, (message: Rec) => void>();
  private readonly sinks = new Map<string, Sink>();
  /** Each checked model by id. */
  private readonly models = new Map<string, CodexPlanModel>();
  /** Models a check or a turn found missing since the last list. */
  private readonly missing = new Set<string>();
  private readonly lanes = new Map<string, Lane>();
  /** Sessions that closed, newest last: a late open for one of them starts nothing. */
  private readonly ended = new Set<string>();
  /** The client version from the last handshake. */
  private version: string | null = null;
  /**
   * The release the latest handshake read, kept after its process closes: a handshake that refuses
   * closes the process (which clears `version`) before the check reports, and the check still
   * names the release it refused.
   */
  private seenVersion: string | null = null;
  /** The last limit the app-server reported, by a read or an update. Null: not known. */
  private limit: CodexPlanLimit | null = null;
  /**
   * A turn Codex refused with its usage limit: the window reset the last read named (null until
   * one is known) and when the refusal came. It outlives a process, since the plan is the same.
   */
  private refusal: {
    windowResetMs: number | null;
    usedPercent: number | null;
    readonly atMs: number;
  } | null = null;
  /** The fullest window's used percent from the last reading. Null: not known. */
  private usage: number | null = null;
  private readonly now: () => number;
  /** Steps inside `run`, from entry to exit, so a recheck never restarts under one. */
  private active = 0;
  private servers: Rec = {};
  private readonly open: CodexOpen;
  private readonly cwd: string;
  readonly stats: CodexPlanStats = {
    processes: 0,
    warmupsStarted: 0,
    warmupsReady: 0,
    warmupsFailed: 0,
    warmTurns: 0,
    freshTurns: 0,
    warmupInputTokens: 0,
    warmupOutputTokens: 0,
  };

  // @effect-diagnostics-next-line globalDate:off - a plain class; tests pass their own clock.
  constructor(open: CodexOpen, cwd: string, now: () => number = () => Date.now()) {
    this.open = open;
    this.cwd = cwd;
    this.now = now;
  }

  close(): void {
    for (const session of [...this.lanes.keys()]) this.closeSession(session);
    this.transport?.close();
  }

  /** Ends the process now, so the next request starts a new one with a new handshake. */
  private restart(): void {
    const transport = this.transport;
    if (transport === null) return;
    transport.close();
    // A transport that does not report its own close is let go here.
    if (this.transport === transport) this.onClosed();
    this.forgetLimit();
    this.version = null;
  }

  /**
   * A new process may be another account, so its limit is read again. A reached limit stays until
   * that read succeeds: a recheck or a crash during an outage never lifts it.
   */
  private forgetLimit(): void {
    if (this.limit?.reached !== true) this.limit = null;
  }

  /** The last plan limit seen; a recheck reads it again. */
  lastLimit(): CodexPlanLimit | null {
    return this.limit;
  }

  /** Whether a check or a turn found this model gone from the plan since it was last listed. */
  modelMissing(model: string): boolean {
    return this.missing.has(model);
  }

  /**
   * The model, effort and tier a turn on this model runs on, once the model is checked. A chosen
   * tier the model lacks steps down (`resolvePlanTier`) and the tier that runs is named.
   */
  turnFacts(model: string, tier: LiveAgentPlanTier): LiveAgentPlanTurn | null {
    const info = this.models.get(model);
    if (info === undefined) return null;
    return {
      model,
      effort: info.effort,
      tier: resolvePlanTier(tier, info).ran,
    };
  }

  /**
   * The turn facts once the model is checked. Joins a handshake already under way but never starts
   * one, so a turn on a broken Codex connects once (in `run`), not twice. Nothing is sent about the
   * screen.
   */
  async prepareModel(model: string, tier: LiveAgentPlanTier, signal: AbortSignal) {
    const known = this.turnFacts(model, tier);
    if (known !== null || this.ready === null || this.missing.has(model)) return known;
    await this.connect(signal);
    await this.modelReady(model, signal);
    return this.turnFacts(model, tier);
  }

  /**
   * Ask Persi opened on the plan: start Codex, check the model and warm one thread for this
   * session. Nothing about the screen is sent. A failure changes nothing: the step reports it.
   */
  openSession(session: string, model: string, system: string): Promise<void> {
    // The session ended before this open ran (an end, a revoke, a new start): nothing is warmed.
    if (this.ended.has(session)) return Promise.resolve();
    const existing = this.lanes.get(session);
    if (existing !== undefined && (existing.model !== model || existing.system !== system))
      this.closeSession(session);
    let lane = this.lanes.get(session);
    if (lane === undefined) {
      lane = {
        session,
        model,
        system,
        ready: null,
        warming: null,
        warmups: 0,
        requests: 0,
        failures: 0,
        closed: false,
        timer: null,
      };
      this.lanes.set(session, lane);
    }
    this.touch(lane);
    const opened = lane;
    const signal = AbortSignal.timeout(PLANNER_DEADLINE_MS);
    return this.connect(signal)
      .then(() => this.modelReady(model, signal))
      .then(() => this.readLimit(signal))
      .then(() => this.refill(opened))
      .then(
        () => undefined,
        () => undefined,
      );
  }

  /**
   * Speech started: make sure the session has a warm thread or one on its way. A session that is
   * not open, or that stopped warming, answers `off`; nothing is started for it.
   */
  prepare(session: string): "ready" | "warming" | "off" {
    const lane = this.lanes.get(session);
    if (lane === undefined || lane.closed) return "off";
    this.touch(lane);
    if (lane.ready !== null) return "ready";
    this.refill(lane);
    return lane.warming === null ? "off" : "warming";
  }

  /** Resolves when the session's current warm-up settles. For tests and the measure lane. */
  warmSettled(session: string): Promise<void> {
    return this.lanes.get(session)?.warming?.done ?? Promise.resolve();
  }

  /** Whether the session holds a warm thread no request has used. */
  warmReady(session: string): boolean {
    return this.lanes.get(session)?.ready != null;
  }

  /** The session ended: its warm-up stops and every thread it holds is let go. */
  closeSession(session: string): void {
    this.ended.delete(session);
    this.ended.add(session);
    if (this.ended.size > MAX_ENDED_SESSIONS) this.ended.delete(this.ended.values().next().value!);
    const lane = this.lanes.get(session);
    if (lane === undefined) return;
    this.lanes.delete(session);
    lane.closed = true;
    if (lane.timer !== null) clearTimeout(lane.timer);
    lane.timer = null;
    lane.warming?.abort.abort();
    if (lane.ready !== null) this.drop(lane.ready);
    lane.ready = null;
  }

  private touch(lane: Lane): void {
    if (lane.timer !== null) clearTimeout(lane.timer);
    // @effect-diagnostics-next-line globalTimers:off - a plain class; the timer ends with the session.
    const timer = setTimeout(() => this.idle(lane), LANE_IDLE_MS);
    (timer as { unref?: () => void }).unref?.();
    lane.timer = timer;
  }

  /**
   * Unused for `LANE_IDLE_MS`: the threads go, the session stays open, so the next speech start or
   * turn warms again while the grant lives.
   */
  private idle(lane: Lane): void {
    if (lane.timer !== null) clearTimeout(lane.timer);
    lane.timer = null;
    lane.warming?.abort.abort();
    lane.warming = null;
    if (lane.ready !== null) this.drop(lane.ready);
    lane.ready = null;
  }

  private drop(thread: string): void {
    this.sinks.delete(thread);
    if (this.transport !== null)
      this.request("thread/unsubscribe", { threadId: thread }).catch(() => undefined);
  }

  /** Starts one warm-up when the session has none ready or on its way, within the caps. */
  private refill(lane: Lane): void {
    if (lane.closed || lane.ready !== null || lane.warming !== null) return;
    if (lane.failures >= MAX_WARM_FAILURES) return;
    if (lane.warmups >= lane.requests + MAX_UNUSED_WARMUPS) return;
    if (this.limit?.reached === true) return;
    const abort = new AbortController();
    const done = this.warmThread(lane, abort.signal).then(
      (thread) => {
        if (lane.warming?.abort === abort) lane.warming = null;
        if (lane.closed || abort.signal.aborted || lane.ready !== null) return this.drop(thread);
        lane.failures = 0;
        lane.ready = thread;
        this.stats.warmupsReady += 1;
      },
      (cause: unknown) => {
        if (lane.warming?.abort === abort) lane.warming = null;
        // A plan limit is no failure of the warm-up: warming starts again once it resets.
        const limited = cause instanceof CodexRefused && cause.plan === "limit_reached";
        if (!abort.signal.aborted && !limited) {
          lane.failures += 1;
          this.stats.warmupsFailed += 1;
        }
      },
    );
    lane.warming = { abort, done };
  }

  /** A new thread for this session that has run the warm-up turn, or a rejection. */
  private async warmThread(lane: Lane, cancel: AbortSignal): Promise<string> {
    const signal = AbortSignal.any([cancel, AbortSignal.timeout(PLANNER_DEADLINE_MS)]);
    await this.connect(signal);
    if (signal.aborted) throw new CodexRefused("provider_unavailable");
    const info = await this.modelReady(lane.model, signal);
    if (signal.aborted) throw new CodexRefused("provider_unavailable");
    // A warm-up is a plan turn too: never on a spent plan, so never on bought credits.
    await this.admitLimit(signal);
    if (signal.aborted) throw new CodexRefused("provider_unavailable");
    const thread = await this.startThread(lane.model, lane.system, info.effort, signal);
    let turnId: string | null = null;
    let interrupted = false;
    const interrupt = () => {
      if (interrupted || turnId === null || this.transport === null) return;
      interrupted = true;
      this.request("turn/interrupt", { threadId: thread, turnId }).catch(() => undefined);
    };
    let settle: { resolve: () => void; reject: (cause: unknown) => void } | null = null;
    const finished = new Promise<void>((resolve, reject) => (settle = { resolve, reject }));
    finished.catch(() => undefined);
    const fail = (code: LiveAgentTurnError = "provider_bad_output") => {
      interrupt();
      settle?.reject(new CodexRefused(code));
    };
    let beforeTurn: [string, Rec][] | null = [];
    /** The last usage the warm-up reported, added to the stats once it completes. */
    let usage: [number, number] | null = null;
    const notify = (method: string, params: Rec) => {
      if (beforeTurn !== null) {
        beforeTurn.push([method, params]);
        return;
      }
      if (typeof params.turnId === "string" && params.turnId !== turnId) return;
      if (method === "thread/tokenUsage/updated") {
        const last = rec(rec(params.tokenUsage)?.last);
        if (Number.isSafeInteger(last?.inputTokens) && Number.isSafeInteger(last?.outputTokens))
          usage = [last!.inputTokens as number, last!.outputTokens as number];
        return;
      }
      if (method === "item/started" || method === "item/completed") {
        const item = rec(params.item);
        if (item === null || typeof item.type !== "string" || !ANSWER_ITEMS.has(item.type))
          return fail();
        if (item.type === "agentMessage" && item.delivery !== undefined && item.delivery !== null)
          return fail();
        return;
      }
      if (method === "turn/completed") {
        const turn = rec(params.turn);
        if (turn?.id !== turnId) return;
        if (usage !== null) {
          this.stats.warmupInputTokens += usage[0];
          this.stats.warmupOutputTokens += usage[1];
          usage = null;
        }
        if (turn?.status === "completed") settle?.resolve();
        else fail(this.failureCode(turn?.error));
        return;
      }
      if (method === "error") fail(this.failureCode(params.error));
    };
    this.sinks.set(thread, {
      push: (event) => {
        if (event.type === "end") fail("provider_unavailable");
      },
      refuse: () => fail(),
      notify,
    });
    const onAbort = () => fail("provider_unavailable");
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      if (signal.aborted) throw new CodexRefused("provider_unavailable");
      lane.warmups += 1;
      this.stats.warmupsStarted += 1;
      const started = await this.request(
        "turn/start",
        {
          threadId: thread,
          model: lane.model,
          ...(info.effort === null ? {} : { effort: info.effort }),
          serviceTierForTurn: STANDARD_TIER,
          input: [{ type: "text", text: WARMUP_TEXT, text_elements: [] }],
        },
        signal,
        (late) => {
          const id = rec(late.turn)?.id;
          if (typeof id === "string" && turnId === null) {
            turnId = id;
            interrupt();
          }
        },
      );
      const id = rec(started.turn)?.id;
      if (typeof id !== "string") throw new CodexRefused("provider_unavailable");
      turnId = id;
      const replay = beforeTurn ?? [];
      beforeTurn = null;
      for (const [method, params] of replay) notify(method, params);
      if (signal.aborted) throw new CodexRefused("provider_unavailable");
      await finished;
      return thread;
    } catch (cause) {
      interrupt();
      this.drop(thread);
      throw cause;
    } finally {
      signal.removeEventListener("abort", onAbort);
      if (this.sinks.get(thread)?.notify === notify) this.sinks.delete(thread);
    }
  }

  /**
   * The plan check: version, sign-in, the image models the plan offers and the chosen one's
   * effort, then the limit. `fresh` starts a new process when no step or warm thread holds it, and
   * otherwise reads the account again, so a sign-in, a sign-out or an API-key login made since is
   * seen. The model list is read again on every check.
   */
  async check(model: string, fresh: boolean, signal: AbortSignal): Promise<CodexPlanCheck> {
    // A warm thread waiting for a request counts as running: a recheck never throws it away.
    const warm = [...this.lanes.values()].some(
      (lane) => lane.ready !== null || lane.warming !== null,
    );
    // A process that stays (a step or a warm thread holds it) has its account read again below.
    // A step counts from the moment it enters `run`, before its thread exists.
    const kept =
      fresh && this.transport !== null && (this.active > 0 || this.sinks.size > 0 || warm);
    if (fresh && !kept) this.restart();
    let effort: string | null = null;
    let models: readonly CodexPlanModel[] = [];
    try {
      await this.connect(signal);
      // A process kept for its warm threads read the account at its handshake. A fresh check reads
      // it again, so a sign-out or a switch to an API key is seen while Ask Persi is open.
      if (kept) await this.accountHeld(signal);
      models = await this.listModels(signal);
      const chosen = models.find((entry) => entry.id === model);
      if (chosen === undefined) {
        this.missing.add(model);
        return { state: "no_model", version: this.version, effort: null, models };
      }
      effort = chosen.effort;
    } catch (cause) {
      return {
        state: cause instanceof CodexRefused ? cause.plan : "check_failed",
        version: this.version ?? this.seenVersion,
        effort: null,
        models,
      };
    }
    // A failed read keeps a reached limit (a recheck during an outage never lifts it) and otherwise
    // leaves the limit unknown, with a turn Codex refused still holding. An unknown limit is no
    // ready plan: a spent plan would draw on bought credits.
    if (!(await this.readLimit(signal)) && this.limit?.reached !== true)
      this.limit = this.held(null);
    return {
      state: this.limit === null ? "check_failed" : this.limit.reached ? "limit_reached" : "ready",
      version: this.version,
      effort,
      models,
    };
  }

  /**
   * The fixed code for a failed turn. A used-up plan is remembered as reached, so the setup shows
   * it before the next check; its reset time comes from the next limit read or update.
   */
  private failureCode(error: unknown): LiveAgentTurnError {
    const info = rec(error)?.codexErrorInfo;
    if (info === "usageLimitExceeded") {
      this.holdRefusal(null);
      return "provider_rate_limited";
    }
    if (info === "rateLimitExceeded" || info === "serverOverloaded") return "provider_rate_limited";
    if (info === "unauthorized") return "provider_auth";
    return "provider_unavailable";
  }

  /** Reads the plan limit now. False when the read failed; the last value is then kept. */
  private async readLimit(signal: AbortSignal): Promise<boolean> {
    const read = await this.request("account/rateLimits/read", null, signal).catch(() => null);
    if (read === null) return false;
    this.limit = this.held(limitOf(read), fullestWindow(read)?.usedPercent ?? null);
    return true;
  }

  /**
   * A usage-limit refusal of a step (by Codex, or by the capacity gate with its reset time): the
   * limit counts as reached from now, so no step or warm-up sends anything until the hold ends.
   */
  holdRefusal(resetsAtMs: number | null): void {
    const windowResetMs = resetsAtMs ?? this.limit?.resetsAtMs ?? null;
    this.refusal = { windowResetMs, usedPercent: this.usage, atMs: this.now() };
    this.limit = { reached: true, resetsAtMs: windowResetMs };
  }

  /**
   * A limit read or update, with a turn refusal still in force laid over it. Null in: no new
   * reading. The refusal ends at the reset of the window it came in, when a reading shows a later
   * window or a reached limit, or after `REFUSAL_HOLD_MS` with no reset time known.
   */
  private held(
    limit: CodexPlanLimit | null,
    usedPercent: number | null = null,
  ): CodexPlanLimit | null {
    if (limit !== null) this.usage = usedPercent;
    const refusal = this.refusal;
    if (refusal === null) return limit;
    if (limit?.reached === true) {
      this.refusal = null;
      return limit;
    }
    const window = limit?.resetsAtMs ?? null;
    // A refusal before any reading binds to the first one.
    if (refusal.windowResetMs === null && window !== null) refusal.windowResetMs = window;
    if (refusal.usedPercent === null && usedPercent !== null) refusal.usedPercent = usedPercent;
    const now = this.now();
    const over =
      (refusal.windowResetMs === null
        ? now - refusal.atMs >= REFUSAL_HOLD_MS
        : now >= refusal.windowResetMs || (window !== null && window > refusal.windowResetMs)) ||
      (usedPercent !== null && refusal.usedPercent !== null && usedPercent < refusal.usedPercent);
    if (over) {
      this.refusal = null;
      return limit;
    }
    return { reached: true, resetsAtMs: refusal.windowResetMs };
  }

  /**
   * Refuses a step while the plan limit is reached, so a spent plan never runs on bought credits.
   * A reached or unknown limit is read again first. A limit that stays unknown (the read failed or
   * was not understood) refuses too: a spent plan would draw on bought credits.
   */
  private async admitLimit(signal: AbortSignal): Promise<void> {
    // A new process starts with no limit known; a turn refusal still holds over it.
    if (this.limit === null) this.limit = this.held(null);
    if (this.limit === null || this.limit.reached) await this.readLimit(signal);
    if (this.limit === null) throw new CodexRefused("provider_unavailable", "check_failed");
    if (this.limit.reached) throw new CodexRefused("provider_rate_limited", "limit_reached");
  }

  /** The shared handshake, started once per process. */
  private connect(signal: AbortSignal): Promise<void> {
    if (this.ready === null) {
      const ready = this.handshake();
      this.ready = ready;
      ready.catch(() => {
        if (this.ready === ready) this.transport?.close();
      });
    }
    return untilAborted(this.ready, signal);
  }

  /**
   * One request. With a signal, a cancel rejects at once; a reply that still comes goes to `late`
   * (to clean up what the request started), and the entry is dropped after `LATE_REPLY_MS`.
   */
  private request(
    method: string,
    params: unknown,
    signal?: AbortSignal,
    late?: (result: Rec) => void,
  ): Promise<Rec> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const transport = this.transport;
      if (transport === null) return reject(new CodexRefused("provider_unavailable"));
      if (signal?.aborted) return reject(new CodexRefused("provider_unavailable"));
      const onAbort = () => {
        reject(new CodexRefused("provider_unavailable"));
        let replied = false;
        AbortSignal.timeout(LATE_REPLY_MS).addEventListener(
          "abort",
          () => {
            if (!replied) this.pending.delete(id);
          },
          { once: true },
        );
        this.pending.set(id, (message) => {
          replied = true;
          const result = rec(message.result);
          if (message.error === undefined && result !== null) late?.(result);
        });
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.pending.set(id, (message) => {
        signal?.removeEventListener("abort", onAbort);
        if (message.error !== undefined || rec(message.result) === null)
          reject(new CodexRefused("provider_unavailable"));
        else resolve(rec(message.result)!);
      });
      transport.write(JSON.stringify({ jsonrpc: "2.0", method, id, params }) + "\n");
    });
  }

  private notifyServer(method: string, params: unknown): void {
    this.transport?.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  }

  private onClosed = () => {
    this.transport = null;
    this.ready = null;
    this.models.clear();
    // The next process may be another account: its limit and version are read again.
    this.forgetLimit();
    this.version = null;
    for (const settle of this.pending.values()) settle({ error: "closed" });
    this.pending.clear();
    const sinks = [...this.sinks.values()];
    this.sinks.clear();
    for (const sink of sinks)
      sink.push({ type: "end", reason: "error", code: "provider_unavailable" });
    // Threads live in the process: a warm thread is gone with it.
    for (const lane of this.lanes.values()) lane.ready = null;
  };

  private onLine = (line: string) => {
    let message: Rec | null;
    try {
      message = rec(JSON.parse(line));
    } catch {
      message = null;
    }
    if (message === null) return this.transport?.close();
    const id = message.id;
    if (typeof message.method === "string" && id !== undefined && id !== null) {
      // An approval or any other request from the server: answer no, and refuse its turn.
      this.transport?.write(
        JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "refused" } }) + "\n",
      );
      const thread = rec(message.params)?.threadId;
      const sink = typeof thread === "string" ? this.sinks.get(thread) : undefined;
      if (sink) sink.refuse();
      else for (const each of [...this.sinks.values()]) each.refuse();
      return;
    }
    if (typeof id === "number") {
      const settle = this.pending.get(id);
      this.pending.delete(id);
      settle?.(message);
      return;
    }
    const params = rec(message.params);
    if (typeof message.method !== "string" || params === null) return;
    if (message.method === "account/rateLimits/updated") {
      const update = limitOf(params);
      if (update !== null)
        this.limit = this.held(update, fullestWindow(params)?.usedPercent ?? null);
      return;
    }
    const thread = params.threadId;
    if (typeof thread !== "string") return;
    this.sinks.get(thread)?.notify(message.method, params);
  };

  private handshake(): Promise<void> {
    this.seenVersion = null;
    this.transport = this.open({ line: this.onLine, closed: this.onClosed });
    this.stats.processes += 1;
    const steps = (async () => {
      const hello = await this.request("initialize", {
        clientInfo: { name: "persi_live_agent", version: "1.0.0" },
        capabilities: null,
      });
      this.version = codexVersion(hello.userAgent);
      this.seenVersion = this.version;
      if (!testedCodexVersion(hello.userAgent))
        throw new CodexRefused("provider_unavailable", "untested_version");
      this.notifyServer("initialized", null);
      // Both reads go out together: `account/read` is most of the handshake (t79).
      const configRead = this.request("config/read", { cwd: this.cwd, includeLayers: false });
      const accountRead = this.request("account/read", {});
      accountRead.catch(() => undefined);
      const read = await configRead;
      const config = rec(read.config);
      // Each guarded feature and strict setting must read back as set: one the client leaves out
      // (renamed, dropped) is refused, never taken as off.
      const features = config === null ? null : rec(config.features);
      if (
        config === null ||
        features === null ||
        !codexNativeRouteVerified(config as never) ||
        GUARDED_FEATURES.some((key) => features[key] !== false) ||
        !strictSettingsHeld(config)
      )
        throw new CodexRefused("provider_unavailable");
      const configured = rec(config.mcp_servers);
      if (configured === null) throw new CodexRefused("provider_unavailable");
      this.servers = Object.fromEntries(
        Object.keys(configured).map((name) => [name, { enabled: false }]),
      );
      // Only the account type is read. The email and plan name in the reply are not kept.
      const account = await accountRead;
      const signedIn = rec(account.account);
      if (signedIn === null) throw new CodexRefused("provider_auth", "signed_out");
      // An API key (or a cloud account) bills per use: refused, never used instead of the plan.
      if (signedIn.type !== "chatgpt") throw new CodexRefused("provider_auth", "api_key");
    })();
    return withTimeout(steps, HANDSHAKE_MS);
  }

  /**
   * Reads the account again. Anything but a ChatGPT sign-in drops every warm thread and ends the
   * process, so no turn goes on in the old one, and refuses like the handshake does. The sessions
   * stay open: a later warm-up starts a new process, whose handshake checks the account again.
   */
  private async accountHeld(signal: AbortSignal): Promise<void> {
    const account = rec((await this.request("account/read", {}, signal)).account);
    if (account !== null && account.type === "chatgpt") return;
    for (const lane of this.lanes.values()) this.idle(lane);
    this.restart();
    if (account === null) throw new CodexRefused("provider_auth", "signed_out");
    throw new CodexRefused("provider_auth", "api_key");
  }

  /** Every image model the plan lists now, left-out models removed. Refreshes the cache. */
  private async listModels(signal: AbortSignal): Promise<readonly CodexPlanModel[]> {
    const found: CodexPlanModel[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const list = await this.request(
        "model/list",
        { limit: 100, ...(cursor === undefined ? {} : { cursor }) },
        signal,
      );
      if (!Array.isArray(list.data)) throw new CodexRefused("provider_unavailable");
      for (const entry of (list.data as unknown[]).map(rec)) {
        const info = modelOf(entry);
        if (info !== null && !found.some((each) => each.id === info.id)) found.push(info);
      }
      if (typeof list.nextCursor !== "string" || list.nextCursor === "") break;
      cursor = list.nextCursor;
    }
    this.models.clear();
    this.missing.clear();
    for (const info of found) this.models.set(info.id, info);
    return found;
  }

  /** The model once it is shown to take pictures on this plan. */
  private async modelReady(model: string, signal: AbortSignal): Promise<CodexPlanModel> {
    const known = this.models.get(model);
    if (known !== undefined) return known;
    await this.listModels(signal);
    const info = this.models.get(model);
    if (info !== undefined) return info;
    this.missing.add(model);
    throw new CodexRefused("not_configured", "no_model");
  }

  /** A new read-only ephemeral thread with the base instructions; checked before it is used. */
  private async startThread(
    model: string,
    system: string,
    effort: string | null,
    signal: AbortSignal,
  ): Promise<string> {
    // A thread that starts after a cancel is let go at once; it never gets the screen.
    const unsubscribeLate = (result: Rec) => {
      const late = rec(result.thread)?.id;
      if (typeof late === "string" && this.transport !== null)
        this.request("thread/unsubscribe", { threadId: late }).catch(() => undefined);
    };
    const started = await this.request(
      "thread/start",
      {
        model,
        modelProvider: "openai",
        cwd: this.cwd,
        sandbox: "read-only",
        approvalPolicy: "untrusted",
        ephemeral: true,
        baseInstructions: system,
        config: {
          mcp_servers: this.servers,
          "shell_environment_policy.inherit": "none",
          // The thread, and the screen in it, leaves memory as soon as it is unsubscribed.
          thread_unload_delay_secs: 0,
          ...(effort === null ? {} : { model_reasoning_effort: effort }),
        },
      },
      signal,
      unsubscribeLate,
    );
    if (signal.aborted) {
      unsubscribeLate(started);
      throw new CodexRefused("provider_unavailable");
    }
    const thread = rec(started.thread)?.id;
    if (
      typeof thread !== "string" ||
      started.model !== model ||
      (started.modelProvider !== undefined && started.modelProvider !== "openai") ||
      (effort !== null &&
        started.reasoningEffort !== undefined &&
        started.reasoningEffort !== effort) ||
      this.sinks.has(thread)
    ) {
      unsubscribeLate(started);
      throw new CodexRefused("provider_unavailable");
    }
    return thread;
  }

  async *run(call: PlannerCall, options: CodexRunOptions = {}): AsyncGenerator<PlannerEvent> {
    this.active++;
    const queue: PlannerEvent[] = [];
    let wake: (() => void) | null = null;
    let finished = false;
    const push = (event: PlannerEvent) => {
      if (finished) return;
      if (event.type === "end") finished = true;
      queue.push(event);
      wake?.();
    };
    let threadId: string | null = null;
    let turnId: string | null = null;
    /** The turn (and the screen in it) went to the thread: it can never serve another request. */
    let sent = false;
    let warm = false;
    /** The process the warm thread lives in. */
    let process = 0;
    let interrupted = false;
    /** The app-server said this turn is over; anything else still running is interrupted. */
    let completed = false;
    // At most once per turn, and only once the turn has an id.
    const interrupt = () => {
      if (interrupted || threadId === null || turnId === null) return;
      interrupted = true;
      this.request("turn/interrupt", { threadId, turnId }).catch(() => undefined);
    };
    const onAbort = () => {
      interrupt();
      finished = true;
      wake?.();
    };
    const deadline = AbortSignal.timeout(PLANNER_DEADLINE_MS);
    const signal = AbortSignal.any([call.signal, deadline]);
    signal.addEventListener("abort", onAbort, { once: true });
    // Only a screen turn of an open session for the same model and instructions takes its thread.
    const found = options.session === undefined ? undefined : this.lanes.get(options.session);
    const lane =
      found !== undefined &&
      !found.closed &&
      call.jpeg !== undefined &&
      found.model === call.model &&
      found.system === call.system
        ? found
        : undefined;
    try {
      await this.connect(signal);
      if (signal.aborted) throw new CodexRefused("provider_unavailable");
      // Named on every thread and turn, so the person's own Codex default never applies.
      const info = await this.modelReady(call.model, signal);
      const effort = info.effort;
      const tier = resolvePlanTier(options.tier, info).wire;
      if (signal.aborted) throw new CodexRefused("provider_unavailable");
      await this.admitLimit(signal);
      if (signal.aborted) throw new CodexRefused("provider_unavailable");
      let thread: string;
      if (lane !== undefined && lane.ready !== null && !lane.closed) {
        thread = lane.ready;
        lane.ready = null;
        warm = true;
        process = this.stats.processes;
        this.sinks.delete(thread);
      } else thread = await this.startThread(call.model, call.system, effort, signal);
      threadId = thread;
      if (lane !== undefined) this.touch(lane);
      options.onThread?.(warm);
      if (signal.aborted) throw new CodexRefused("provider_unavailable");
      /**
       * Each agent message by id: `held` waits for its completion, `dropped` is commentary and
       * `done` has completed (its text was forwarded or dropped). Only an item that started as an
       * answer releases lines before `done`, and only lines that parse.
       */
      const items = new Map<string, { kind: "held" | "dropped" | "done"; phase: unknown }>();
      const held = new Map<string, string[]>();
      const early = new Map<string, string[]>();
      /** Characters of a held item already released while it streamed. */
      const released = new Map<string, number>();
      /** Items whose next line did not parse: the rest waits for the completion. */
      const stuck = new Set<string>();
      const limit = call.maxOutputTokens * CHARS_PER_TOKEN;
      let written = 0;
      /** Characters waiting in `held` and `early`, bounded like the output. */
      let buffered = 0;
      let usage: PlannerEvent | null = null;
      // Notifications that arrive before turn/start answers are replayed once its id is known.
      let beforeTurn: [string, Rec][] | null = [];
      const forward = (text: string) => {
        if (written + text.length > limit) {
          push({ type: "text", text: text.slice(0, Math.max(0, limit - written)) });
          interrupt();
          push({ type: "end", reason: "length" });
          return;
        }
        written += text.length;
        if (text !== "") push({ type: "text", text });
      };
      const refuse = () => {
        interrupt();
        push({ type: "end", reason: "refused", code: "provider_bad_output" });
      };
      const hold = (store: Map<string, string[]>, id: string, text: string) => {
        buffered += text.length;
        if (buffered > limit) {
          interrupt();
          push({ type: "end", reason: "length" });
          return;
        }
        store.set(id, [...(store.get(id) ?? []), text]);
      };
      const take = (store: Map<string, string[]>, id: string) => {
        const list = store.get(id) ?? [];
        store.delete(id);
        for (const text of list) buffered -= text.length;
        return list;
      };
      const answerish = (p: unknown) => p === "final_answer" || p === "partial_answer";
      const frame = options.lines;
      /** A complete line that may leave before its item completes. */
      const releasable = (raw: string) => {
        const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
        if (line.trim() === "") return true;
        if (frame === undefined) return false;
        const parsed = parseCommandLine(line, frame, {
          grid: frame.grid,
          elements: frame.elements,
        });
        return STREAMED_KINDS.has(parsed.kind);
      };
      /** Releases the complete lines of a held answer item that parse, in order. */
      const stream = (id: string) => {
        if (frame === undefined || stuck.has(id) || finished) return;
        const known = items.get(id);
        if (known?.kind !== "held" || !answerish(known.phase)) return;
        // One answer at a time: with another item still open, everything waits.
        if ([...items.entries()].some(([other, item]) => other !== id && item.kind === "held"))
          return;
        const text = (held.get(id) ?? []).join("");
        const from = released.get(id) ?? 0;
        let end = from;
        for (;;) {
          const nl = text.indexOf("\n", end);
          if (nl < 0) break;
          if (!releasable(text.slice(end, nl))) {
            stuck.add(id);
            break;
          }
          end = nl + 1;
        }
        if (end === from) return;
        released.set(id, end);
        forward(text.slice(from, end));
      };
      this.sinks.set(thread, {
        push,
        refuse,
        notify: (method, params) => {
          if (beforeTurn !== null) {
            beforeTurn.push([method, params]);
            return;
          }
          // A notification about another turn on this thread can only be stale or foreign: the
          // warm-up turn, or a turn that is not this one.
          if (typeof params.turnId === "string" && turnId !== null && params.turnId !== turnId)
            return;
          if (method === "item/started" || method === "item/completed") {
            const item = rec(params.item);
            if (item === null || typeof item.type !== "string" || !ANSWER_ITEMS.has(item.type))
              return refuse();
            if (item.type !== "agentMessage") return;
            // A message with a delivery came from a user-message tool, not the answer.
            if (item.delivery !== undefined && item.delivery !== null) return refuse();
            if (typeof item.id !== "string") return;
            const phase = item.phase ?? null;
            if (phase !== null && !KNOWN_PHASES.has(phase as string)) return refuse();
            const known = items.get(item.id);
            if (method === "item/started") {
              if (known !== undefined) return;
              const kind = phase === "commentary" ? "dropped" : "held";
              items.set(item.id, { kind, phase });
              const before = take(early, item.id);
              if (kind === "held") for (const text of before) hold(held, item.id, text);
              stream(item.id);
              return;
            }
            // item/completed: the last word on the phase, and the point the rest is released.
            if (known?.kind === "done") return refuse();
            const startPhase = known?.phase ?? null;
            if (phase !== null && startPhase !== null && answerish(phase) !== answerish(startPhase))
              return refuse();
            const text =
              known === undefined
                ? take(early, item.id)
                : known.kind === "held"
                  ? take(held, item.id)
                  : [];
            const kind = known?.kind ?? "held";
            items.set(item.id, { kind: "done", phase });
            if (kind !== "held") return;
            const sent = released.get(item.id) ?? 0;
            // Lines already released belong to an answer only if the completion says so.
            if (sent > 0 && !answerish(phase)) return refuse();
            const words = text.some((each) => each !== "");
            // Released only when the completion itself names an answer. A completion with no
            // phase may be commentary: text in it refuses the turn rather than become input.
            if (!answerish(phase)) return words && phase === null ? refuse() : undefined;
            if (sent === 0) for (const each of text) forward(each);
            else forward(text.join("").slice(sent));
            // The next open answer may stream now.
            for (const [other, each] of items) if (each.kind === "held") stream(other);
            return;
          }
          if (method === "item/agentMessage/delta") {
            if (params.turnId !== turnId || typeof params.itemId !== "string") return;
            if (typeof params.delta !== "string") return refuse();
            const known = items.get(params.itemId);
            if (known === undefined) hold(early, params.itemId, params.delta);
            else if (known.kind === "held") {
              hold(held, params.itemId, params.delta);
              stream(params.itemId);
            }
            // Text for an item that already completed was never classified: refuse it.
            else if (known.kind === "done" && params.delta !== "") return refuse();
            return;
          }
          if (method === "thread/tokenUsage/updated") {
            const last = rec(rec(params.tokenUsage)?.last);
            const input = last?.inputTokens;
            const output = last?.outputTokens;
            if (Number.isSafeInteger(input) && Number.isSafeInteger(output))
              usage = {
                type: "usage",
                inputTokens: input as number,
                outputTokens: output as number,
              };
            return;
          }
          if (method === "turn/completed") {
            const turn = rec(params.turn);
            if (turn?.id !== turnId) return;
            completed = true;
            // An item still open, or text bound to no started item, never completed as an answer:
            // the answer is not whole, and the rest of it was not released.
            const open = [...items.values()].some((item) => item.kind === "held");
            const unbound = [...early.values()].some((list) => list.some((text) => text !== ""));
            if (open || unbound) {
              push({ type: "end", reason: "error", code: "provider_bad_output" });
              return;
            }
            if (usage) push(usage);
            push(
              turn?.status === "completed"
                ? { type: "end", reason: "stop" }
                : { type: "end", reason: "error", code: this.failureCode(turn?.error) },
            );
            return;
          }
          if (method === "error")
            push({ type: "end", reason: "error", code: this.failureCode(params.error) });
        },
      });
      // The last checks before the screen is sent: a cancel, or a limit reached since.
      if (signal.aborted) throw new CodexRefused("provider_unavailable");
      if (this.limit?.reached === true)
        throw new CodexRefused("provider_rate_limited", "limit_reached");
      // A turn whose start answers after a cancel is interrupted as soon as its id is known.
      const interruptLate = (result: Rec) => {
        const late = rec(result.turn)?.id;
        if (typeof late !== "string" || turnId !== null) return;
        turnId = late;
        interrupt();
      };
      sent = true;
      // Counted only once the request goes out: a cancel before it uses no warm-up.
      if (lane !== undefined) lane.requests += 1;
      if (warm) this.stats.warmTurns += 1;
      else this.stats.freshTurns += 1;
      const turn = await this.request(
        "turn/start",
        {
          threadId: thread,
          model: call.model,
          ...(effort === null ? {} : { effort }),
          serviceTierForTurn: tier,
          input: [
            { type: "text", text: call.context, text_elements: [] },
            ...(call.jpeg === undefined
              ? []
              : [{ type: "image", url: `data:image/jpeg;base64,${call.jpeg}` }]),
          ],
        },
        signal,
        interruptLate,
      );
      const id = rec(turn.turn)?.id;
      if (typeof id !== "string") throw new CodexRefused("provider_unavailable");
      turnId = id;
      // The spare is warmed while this turn runs, once the screen has gone out first.
      if (lane !== undefined) this.refill(lane);
      // A refusal or cancel that came before the turn had an id interrupts it now.
      if (finished || signal.aborted) interrupt();
      const replay = beforeTurn;
      beforeTurn = null;
      const sink = this.sinks.get(thread);
      for (const [method, params] of replay) sink?.notify(method, params);
      if (signal.aborted) {
        interrupt();
        throw new CodexRefused("provider_unavailable");
      }
      yield { type: "headers" };
      for (;;) {
        while (queue.length > 0) {
          const event = queue.shift()!;
          yield event;
          if (event.type === "end") {
            if (event.reason === "stop" && lane !== undefined) lane.failures = 0;
            return;
          }
        }
        if (finished || signal.aborted) {
          if (!call.signal.aborted)
            yield { type: "end", reason: "error", code: "provider_timeout" };
          return;
        }
        await new Promise<void>((resolve) => (wake = resolve));
        wake = null;
      }
    } catch (cause) {
      if (call.signal.aborted) return;
      yield {
        type: "end",
        reason: "error",
        code: deadline.aborted
          ? "provider_timeout"
          : cause instanceof CodexRefused
            ? cause.code
            : "provider_unavailable",
      };
    } finally {
      this.active--;
      signal.removeEventListener("abort", onAbort);
      // A reader that left early (the stream closed, a cap, an error) never leaves the turn running.
      if (!completed) interrupt();
      // The thread served one request: it is let go, with the screen and the request in it. A
      // warm thread a cancel reached before anything was sent to it goes back unused.
      if (threadId !== null) {
        if (
          warm &&
          !sent &&
          lane !== undefined &&
          !lane.closed &&
          lane.ready === null &&
          this.transport !== null &&
          this.stats.processes === process
        ) {
          this.sinks.delete(threadId);
          lane.ready = threadId;
        } else this.drop(threadId);
      }
      if (lane !== undefined) this.refill(lane);
    }
  }
}

/**
 * Line kinds that may leave before their item completes: speech and ink, which cause no input. A
 * command, `done` or a handoff waits for the completion that names the item an answer.
 */
const STREAMED_KINDS = new Set(["ink", "say"]);

/** One image model from a `model/list` entry, or null for any other or a left-out model. */
function modelOf(entry: Rec | null): CodexPlanModel | null {
  if (entry === null) return null;
  const id = typeof entry.model === "string" && entry.model !== "" ? entry.model : entry.id;
  if (typeof id !== "string" || !/^[A-Za-z0-9._:-]{1,100}$/.test(id)) return null;
  if (entry.hidden === true || planModelLeftOut(id)) return null;
  if (!Array.isArray(entry.inputModalities) || !entry.inputModalities.includes("image"))
    return null;
  const effort = lowestEffort(entry.supportedReasoningEfforts);
  if (effort === undefined) return null;
  const tiers = Array.isArray(entry.serviceTiers) ? entry.serviceTiers.map(rec) : [];
  const label =
    typeof entry.displayName === "string" && /^[\x20-\x7e]{1,80}$/.test(entry.displayName)
      ? entry.displayName
      : id;
  return {
    id,
    label,
    effort,
    priority: tiers.some((tier) => tier?.id === PRIORITY_TIER),
    ultrafast: tiers.some((tier) => tier?.id === ULTRAFAST_TIER),
  };
}

const KNOWN_PHASES = new Set(["commentary", "partial_answer", "final_answer"]);

/** The lowest known effort a model lists; null when it lists none, undefined when none is known. */
export function lowestEffort(supported: unknown): string | null | undefined {
  if (!Array.isArray(supported) || supported.length === 0) return null;
  const listed = supported.map((entry) => rec(entry)?.reasoningEffort);
  return EFFORT_ORDER.find((effort) => listed.includes(effort));
}

/**
 * Whether the plan's limit is reached and when it resets, from an `account/rateLimits/read`
 * reply or an `account/rateLimits/updated` notification. The Codex bucket wins over the summary;
 * a snapshot for another bucket is no reading of the plan limit (`codexSnapshot`). Bought credits never lift it: a spent plan with credits left is reached, since a step would
 * then be paid for from the credits.
 */
export function limitOf(value: Rec): CodexPlanLimit | null {
  const snapshot = codexSnapshot(value);
  if (snapshot === null) return null;
  const windows = [rec(snapshot.primary), rec(snapshot.secondary)].filter(
    (window): window is Rec => window !== null,
  );
  const full = windows.filter(
    (window) => typeof window.usedPercent === "number" && window.usedPercent >= 100,
  );
  const reached =
    full.length > 0 ||
    (typeof snapshot.rateLimitReachedType === "string" && snapshot.rateLimitReachedType !== "") ||
    snapshot.ordinaryUsageAllowed === false ||
    snapshot.spendControlReached === true ||
    value.ordinaryUsageAllowed === false;
  // A limit not reached keeps the fullest window's reset: a turn refused now holds until then.
  if (!reached) return { reached: false, resetsAtMs: fullestWindow(value)?.resetsAtMs ?? null };
  // The later reset of the full windows; with none full, the later of any window.
  const resets = (full.length > 0 ? full : windows)
    .map((window) => window.resetsAt)
    .filter((at): at is number => typeof at === "number" && Number.isSafeInteger(at) && at > 0);
  return { reached: true, resetsAtMs: resets.length > 0 ? Math.max(...resets) * 1000 : null };
}

/**
 * The fullest window of a limit reading (the Codex bucket over the summary): its used percent and
 * reset time. Of two equally full windows, the one that resets later. Null with no window.
 */
export function fullestWindow(
  value: Rec,
): { readonly usedPercent: number; readonly resetsAtMs: number | null } | null {
  const snapshot = codexSnapshot(value);
  let best: { usedPercent: number; resetsAtMs: number | null } | null = null;
  for (const window of [rec(snapshot?.primary), rec(snapshot?.secondary)]) {
    if (window === null || typeof window.usedPercent !== "number") continue;
    const at = window.resetsAt;
    const resetsAtMs =
      typeof at === "number" && Number.isSafeInteger(at) && at > 0 ? at * 1000 : null;
    if (
      best === null ||
      window.usedPercent > best.usedPercent ||
      (window.usedPercent === best.usedPercent && (resetsAtMs ?? 0) > (best.resetsAtMs ?? 0))
    )
      best = { usedPercent: window.usedPercent, resetsAtMs };
  }
  return best;
}

/**
 * The Codex bucket of a limit reading, else the summary, unless the summary names another bucket
 * (`limitId` set and not `codex`): that one says nothing about the plan limit, so it is null.
 */
function codexSnapshot(value: Rec): Rec | null {
  const codex = rec(rec(value.rateLimitsByLimitId)?.codex);
  if (codex !== null) return codex;
  const summary = rec(value.rateLimits);
  if (summary === null) return null;
  const id = summary.limitId;
  return id === undefined || id === null || id === "codex" ? summary : null;
}

/** Longer than any real `initialize` user agent (about 90 characters); refused unread. */
const MAX_USER_AGENT = 1_000;
/**
 * A release with an optional pre-release, at most 9 + 1 + 9 + 1 + 9 + 61 = 90 characters, so the
 * plan status can carry it (its ids hold 100). The suffix must start with `-` or `.`, so the last
 * digits never compete with it and a long agent that does not match fails in linear time.
 */
const USER_AGENT_VERSION =
  /^[A-Za-z0-9_.-]+\/(\d{1,9}\.\d{1,9}\.\d{1,9}(?:[-.][A-Za-z0-9.-]{1,60})?)(?:\s|$)/;

/** The version in an `initialize` user agent, or null. */
export function codexVersion(userAgent: unknown): string | null {
  if (typeof userAgent !== "string" || userAgent.length > MAX_USER_AGENT) return null;
  return USER_AGENT_VERSION.exec(userAgent)?.[1] ?? null;
}

/**
 * The version in an `initialize` user agent such as `persi_live_agent/0.177.3 (Mac OS ...)`. Only
 * a plain release of a tested line passes; a pre-release, a missing or a malformed agent does not.
 */
export function testedCodexVersion(userAgent: unknown): boolean {
  if (typeof userAgent !== "string" || userAgent.length > MAX_USER_AGENT) return false;
  const version = /^[A-Za-z0-9_.-]+\/(\d+\.\d+\.\d+)(?:\s|$)/.exec(userAgent)?.[1];
  return version !== undefined && testedCodexRelease(version);
}

/** Whether a plain Codex version ("0.177.3") is one the plan route was tested on. */
export function testedCodexRelease(version: string): boolean {
  return planCodexTested(version);
}

/**
 * t101: a `codex` on PATH wins over the copy Persi installs. When that one is a version the plan
 * route refuses (Homebrew moved on to 0.178) and Persi's own copy is installed, the plan uses
 * Persi's copy, so "Install Codex from Settings" is never a dead end. `tested` is the route's own
 * list: the planner's by default, ChatGPT voice passes `voiceCodexTested`.
 */
export function planCodexBinary(
  resolved: { readonly executablePath: string; readonly source: string; readonly version: string },
  managed: { readonly executablePath: string; readonly version: string } | null,
  tested: (version: string) => boolean = testedCodexRelease,
): string {
  if (resolved.source !== "local" || tested(resolved.version)) return resolved.executablePath;
  return managed !== null && tested(managed.version)
    ? managed.executablePath
    : resolved.executablePath;
}

/**
 * The realtime settings a config.toml can point elsewhere: the WebRTC call and WebSocket hosts,
 * the model and the prompts. Each must read back as null. 0.177.3 reports every one of them.
 */
const REALTIME_SETTINGS = [
  "realtime",
  "experimental_realtime_webrtc_call_base_url",
  "experimental_realtime_ws_base_url",
  "experimental_realtime_ws_model",
  "experimental_realtime_start_instructions",
  "experimental_realtime_ws_backend_prompt",
  "experimental_realtime_ws_startup_context",
] as const;

/**
 * Whether a `config/read` answer shows the voice process isolated as `codexArgs()` asks: the
 * native route, every guarded feature read back as false, every strict setting present, every
 * realtime setting null (also one a later release adds) and every MCP server a config.toml lists
 * read back as `enabled: false`, under a name `codexArgs` can turn off. `mcp_servers={}` stops no
 * listed server, so a server that reads back enabled, or with no `enabled` at all, fails. A field
 * the client leaves out (renamed, dropped) fails, never counts as off.
 */
export function codexConfigIsolated(config: unknown): boolean {
  const read = rec(config);
  const features = read === null ? null : rec(read.features);
  const servers = read === null ? null : rec(read.mcp_servers);
  return (
    read !== null &&
    features !== null &&
    codexNativeRouteVerified(read as never) &&
    GUARDED_FEATURES.every((key) => features[key] === false) &&
    strictSettingsHeld(read) &&
    REALTIME_SETTINGS.every((key) => read[key] === null) &&
    Object.entries(read).every(
      ([key, value]) => !key.startsWith("experimental_realtime_") || value === null,
    ) &&
    servers !== null &&
    mcpServerNames(read) !== null &&
    Object.values(servers).every((server) => rec(server)?.enabled === false)
  );
}

/**
 * The settings read back must be the strict ones, each present: no project docs, no skills, no
 * analytics, no update check, no web search, the OpenAI provider and a ChatGPT sign-in. Every
 * tested release reports all of them, also over a config.toml that sets the opposite.
 */
function strictSettingsHeld(config: Rec): boolean {
  const skills = rec(config.skills);
  return (
    config.project_doc_max_bytes === 0 &&
    skills?.include_instructions === false &&
    rec(skills.bundled)?.enabled === false &&
    rec(config.analytics)?.enabled === false &&
    config.check_for_update_on_startup === false &&
    config.web_search === "disabled" &&
    config.model_provider === "openai" &&
    config.forced_login_method === "chatgpt"
  );
}

/** The promise, or a rejection as soon as the signal aborts. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new CodexRefused("provider_unavailable"));
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      signal.addEventListener("abort", () => reject(new CodexRefused("provider_unavailable")), {
        once: true,
      }),
    ),
  ]);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  const deadline = AbortSignal.timeout(ms);
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      deadline.addEventListener("abort", () => reject(new CodexRefused("provider_timeout")), {
        once: true,
      }),
    ),
  ]);
}
