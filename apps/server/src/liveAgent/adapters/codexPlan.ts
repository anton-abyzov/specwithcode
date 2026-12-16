// @effect-diagnostics nodeBuiltinImport:off - One private stdio app-server process owns the plan sign-in.
/**
 * The signed-in Codex CLI app-server as a planner on the person's ChatGPT plan (opt-in, never the
 * default). The guards follow the recorded-memo path: the native route is verified, the account
 * must be a ChatGPT sign-in, tools, MCP servers and the shell environment are off, and every turn
 * runs on its own read-only ephemeral thread. Only the transport is kept warm.
 *
 * Deltas are kept only when they carry this turn's thread and turn ids and belong to an answer
 * item, never commentary. No text is released while its item is still open: every item is held,
 * within the output bound, until `item/completed` names it an answer, and then forwarded whole. A
 * start that says answer is not enough, since the completion can still call it commentary. Phases
 * that disagree, a completion with no phase, text after completion, and a turn that completes
 * with an item still open or text bound to no started item all refuse the turn. Any other item (a
 * command, a file change, a tool call) or any request from the server (an approval) refuses the
 * turn and interrupts it. So does an agent message with a `delivery` (the async user-message tools
 * the model catalog adds and no flag removes). The screenshot goes in as a data URL, so nothing is
 * written to disk, and each thread unloads as soon as it is let go, so the screen never stays in
 * the warm process. Plan limits apply; there is no spend meter.
 *
 * The client's tool set comes from OpenAI's model catalog, not from these flags, and a new client
 * version can change it without Persi seeing the outgoing tool list. So only a tested version
 * (`TESTED_CODEX_VERSIONS`, read from the `initialize` user agent) may plan; any other is refused.
 *
 * A cancel or the deadline rejects every pending request at once and is checked after each await,
 * before anything is sent: a turn cancelled while its thread starts never sends the screen, and a
 * thread that starts late is unsubscribed. A turn already started is interrupted exactly once.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";

import type { LiveAgentTurnError } from "@specweave-studio/shared/liveAgent/protocol";

import { memoEnvironment } from "../../assets/recordedMemo.ts";
import { codexNativeRouteVerified } from "../../provider/CodexProvider.ts";
import { CODEX_TEXT_GENERATION_FEATURES_OFF } from "../../provider/codexLaunchArgs.ts";
import { PLANNER_DEADLINE_MS, type PlannerCall, type PlannerEvent } from "./stream.ts";

export interface CodexTransport {
  readonly write: (line: string) => void;
  readonly close: () => void;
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
 * Client versions whose tool set and refusals were measured offline. A version is added only
 * after the tool-call and disk checks are rerun on it.
 */
export const TESTED_CODEX_VERSIONS: readonly string[] = ["0.177."];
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

export const codexArgs = (): string[] => [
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
];

/** The real app-server: filtered environment, no stderr, killed on close. */
export function spawnCodex(binary: string, cwd: string, homePath?: string): CodexOpen {
  return (handlers) => {
    const child = NodeChildProcess.spawn(binary, codexArgs(), {
      cwd,
      env: memoEnvironment(process.env, homePath),
      stdio: ["pipe", "pipe", "ignore"],
    });
    const lines = NodeReadline.createInterface({ input: child.stdout });
    let open = true;
    const close = () => {
      if (!open) return;
      open = false;
      lines.close();
      child.kill("SIGKILL");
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
    };
  };
}

class CodexRefused extends Error {
  readonly code: LiveAgentTurnError;
  constructor(code: LiveAgentTurnError) {
    super(code);
    this.code = code;
  }
}

type Rec = Record<string, unknown>;
const rec = (value: unknown): Rec | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Rec) : null;

interface Sink {
  readonly push: (event: PlannerEvent) => void;
  readonly notify: (method: string, params: Rec) => void;
  readonly refuse: () => void;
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
  private readonly models = new Set<string>();
  private servers: Rec = {};
  private readonly open: CodexOpen;
  private readonly cwd: string;

  constructor(open: CodexOpen, cwd: string) {
    this.open = open;
    this.cwd = cwd;
  }

  close(): void {
    this.transport?.close();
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
    for (const settle of this.pending.values()) settle({ error: "closed" });
    this.pending.clear();
    for (const sink of this.sinks.values())
      sink.push({ type: "end", reason: "error", code: "provider_unavailable" });
    this.sinks.clear();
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
      else for (const each of this.sinks.values()) each.refuse();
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
    const thread = params.threadId;
    if (typeof thread !== "string") return;
    this.sinks.get(thread)?.notify(message.method, params);
  };

  private handshake(): Promise<void> {
    this.transport = this.open({ line: this.onLine, closed: this.onClosed });
    const steps = (async () => {
      const hello = await this.request("initialize", {
        clientInfo: { name: "persi_live_agent", version: "1.0.0" },
        capabilities: null,
      });
      if (!testedCodexVersion(hello.userAgent)) throw new CodexRefused("provider_unavailable");
      this.notifyServer("initialized", null);
      const read = await this.request("config/read", { cwd: this.cwd, includeLayers: false });
      const config = rec(read.config);
      if (
        config === null ||
        !codexNativeRouteVerified(config as never) ||
        GUARDED_FEATURES.some((key) => rec(config.features)?.[key] === true) ||
        !strictSettingsHeld(config)
      )
        throw new CodexRefused("provider_unavailable");
      const configured = rec(config.mcp_servers ?? {});
      if (configured === null) throw new CodexRefused("provider_unavailable");
      this.servers = Object.fromEntries(
        Object.keys(configured).map((name) => [name, { enabled: false }]),
      );
      const account = await this.request("account/read", {});
      if (rec(account.account)?.type !== "chatgpt") throw new CodexRefused("provider_auth");
    })();
    return withTimeout(steps, HANDSHAKE_MS);
  }

  private async modelReady(model: string, signal: AbortSignal): Promise<void> {
    if (this.models.has(model)) return;
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const list = await this.request(
        "model/list",
        { limit: 100, ...(cursor === undefined ? {} : { cursor }) },
        signal,
      );
      if (!Array.isArray(list.data)) throw new CodexRefused("provider_unavailable");
      const found = (list.data as unknown[]).some((entry) => {
        const item = rec(entry);
        return (
          item?.model === model &&
          Array.isArray(item.inputModalities) &&
          item.inputModalities.includes("image")
        );
      });
      if (found) {
        this.models.add(model);
        return;
      }
      if (typeof list.nextCursor !== "string" || list.nextCursor === "") break;
      cursor = list.nextCursor;
    }
    throw new CodexRefused("provider_unavailable");
  }

  async *run(call: PlannerCall): AsyncGenerator<PlannerEvent> {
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
    try {
      if (this.ready === null) {
        const ready = this.handshake();
        this.ready = ready;
        ready.catch(() => {
          if (this.ready === ready) this.close();
        });
      }
      await untilAborted(this.ready, signal);
      if (signal.aborted) throw new CodexRefused("provider_unavailable");
      await this.modelReady(call.model, signal);
      if (signal.aborted) throw new CodexRefused("provider_unavailable");
      // A thread that starts after a cancel is let go at once; it never gets the screen.
      const unsubscribeLate = (result: Rec) => {
        const late = rec(result.thread)?.id;
        if (typeof late === "string" && this.transport !== null)
          this.request("thread/unsubscribe", { threadId: late }).catch(() => undefined);
      };
      const started = await this.request(
        "thread/start",
        {
          model: call.model,
          modelProvider: "openai",
          cwd: this.cwd,
          sandbox: "read-only",
          approvalPolicy: "untrusted",
          ephemeral: true,
          baseInstructions: call.system,
          config: {
            mcp_servers: this.servers,
            "shell_environment_policy.inherit": "none",
            // The thread, and the screen in it, leaves memory as soon as it is unsubscribed.
            thread_unload_delay_secs: 0,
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
        started.model !== call.model ||
        (started.modelProvider !== undefined && started.modelProvider !== "openai") ||
        this.sinks.has(thread)
      )
        throw new CodexRefused("provider_unavailable");
      threadId = thread;
      /**
       * Each agent message by id: `held` waits for its completion, `dropped` is commentary and
       * `done` has completed (its text was forwarded or dropped). Nothing streams before `done`.
       */
      const items = new Map<string, { kind: "held" | "dropped" | "done"; phase: unknown }>();
      const held = new Map<string, string[]>();
      const early = new Map<string, string[]>();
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
      this.sinks.set(thread, {
        push,
        refuse,
        notify: (method, params) => {
          if (beforeTurn !== null) {
            beforeTurn.push([method, params]);
            return;
          }
          // A notification about another turn on this thread can only be stale or foreign.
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
              return;
            }
            // item/completed: the last word on the phase, and the only point text is released.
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
            const words = text.some((each) => each !== "");
            // Released only when the completion itself names an answer. A completion with no
            // phase may be commentary: text in it refuses the turn rather than become input.
            if (!answerish(phase)) return words && phase === null ? refuse() : undefined;
            for (const each of text) forward(each);
            return;
          }
          if (method === "item/agentMessage/delta") {
            if (params.turnId !== turnId || typeof params.itemId !== "string") return;
            if (typeof params.delta !== "string") return refuse();
            const known = items.get(params.itemId);
            if (known === undefined) hold(early, params.itemId, params.delta);
            else if (known.kind === "held") hold(held, params.itemId, params.delta);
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
            // the answer is not whole, and none of it was released.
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
                : { type: "end", reason: "error", code: "provider_unavailable" },
            );
            return;
          }
          if (method === "error")
            push({ type: "end", reason: "error", code: "provider_unavailable" });
        },
      });
      // The last check before the screen is sent.
      if (signal.aborted) throw new CodexRefused("provider_unavailable");
      // A turn whose start answers after a cancel is interrupted as soon as its id is known.
      const interruptLate = (result: Rec) => {
        const late = rec(result.turn)?.id;
        if (typeof late !== "string" || turnId !== null) return;
        turnId = late;
        interrupt();
      };
      const turn = await this.request(
        "turn/start",
        {
          threadId: thread,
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
          if (event.type === "end") return;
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
      signal.removeEventListener("abort", onAbort);
      // A reader that left early (the stream closed, a cap, an error) never leaves the turn running.
      if (!completed) interrupt();
      if (threadId !== null) {
        this.sinks.delete(threadId);
        if (this.transport !== null)
          this.request("thread/unsubscribe", { threadId }).catch(() => undefined);
      }
    }
  }
}

const KNOWN_PHASES = new Set(["commentary", "partial_answer", "final_answer"]);

/**
 * The version in an `initialize` user agent such as `persi_live_agent/0.177.3 (Mac OS ...)`. Only
 * a plain release of a tested line passes; a pre-release, a missing or a malformed agent does not.
 */
export function testedCodexVersion(userAgent: unknown): boolean {
  if (typeof userAgent !== "string") return false;
  const version = /^[A-Za-z0-9_.-]+\/(\d+\.\d+\.\d+)(?:\s|$)/.exec(userAgent)?.[1];
  return version !== undefined && TESTED_CODEX_VERSIONS.some((line) => version.startsWith(line));
}

/** The settings read back must be the strict ones: no project docs, no skills, no analytics. */
function strictSettingsHeld(config: Rec): boolean {
  const docBytes = config.project_doc_max_bytes;
  if (docBytes !== undefined && docBytes !== null && docBytes !== 0) return false;
  const skills = rec(config.skills);
  if (skills?.include_instructions === true || rec(skills?.bundled)?.enabled === true) return false;
  return rec(config.analytics)?.enabled !== true;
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
