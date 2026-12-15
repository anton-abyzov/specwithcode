// @effect-diagnostics nodeBuiltinImport:off - One private stdio app-server process owns the plan sign-in.
/**
 * The signed-in Codex CLI app-server as a planner on the person's ChatGPT plan (opt-in, never the
 * default). The guards follow the recorded-memo path: the native route is verified, the account
 * must be a ChatGPT sign-in, tools, MCP servers and the shell environment are off, and every turn
 * runs on its own read-only ephemeral thread. Only the transport is kept warm.
 *
 * Deltas are forwarded only when they carry this turn's thread and turn ids and belong to an
 * answer item, never commentary. Any other item (a command, a file change, a tool call) or any
 * request from the server (an approval) refuses the turn and interrupts it. The screenshot goes in
 * as a data URL, so nothing is written to disk. Plan limits apply; there is no spend meter.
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
const GUARDED_FEATURES = [
  ...DISABLED_FEATURES,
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

export const codexArgs = (): string[] => [
  "app-server",
  ...CODEX_TEXT_GENERATION_FEATURES_OFF,
  ...DISABLED_FEATURES.flatMap((key) => ["-c", `features.${key}=false`]),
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

  private request(method: string, params: unknown): Promise<Rec> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const transport = this.transport;
      if (transport === null) return reject(new CodexRefused("provider_unavailable"));
      this.pending.set(id, (message) =>
        message.error !== undefined || rec(message.result) === null
          ? reject(new CodexRefused("provider_unavailable"))
          : resolve(rec(message.result)!),
      );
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
      await this.request("initialize", {
        clientInfo: { name: "persi_live_agent", version: "1.0.0" },
        capabilities: null,
      });
      this.notifyServer("initialized", null);
      const read = await this.request("config/read", { cwd: this.cwd, includeLayers: false });
      const config = rec(read.config);
      if (
        config === null ||
        !codexNativeRouteVerified(config as never) ||
        GUARDED_FEATURES.some((key) => rec(config.features)?.[key] === true)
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

  private async modelReady(model: string): Promise<void> {
    if (this.models.has(model)) return;
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const list = await this.request("model/list", {
        limit: 100,
        ...(cursor === undefined ? {} : { cursor }),
      });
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
    const interrupt = () => {
      if (threadId !== null && turnId !== null)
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
      await this.ready;
      await this.modelReady(call.model);
      if (signal.aborted) return;
      const started = await this.request("thread/start", {
        model: call.model,
        modelProvider: "openai",
        cwd: this.cwd,
        sandbox: "read-only",
        approvalPolicy: "untrusted",
        ephemeral: true,
        baseInstructions: call.system,
        config: { mcp_servers: this.servers, "shell_environment_policy.inherit": "none" },
      });
      const thread = rec(started.thread)?.id;
      if (
        typeof thread !== "string" ||
        started.model !== call.model ||
        (started.modelProvider !== undefined && started.modelProvider !== "openai") ||
        this.sinks.has(thread)
      )
        throw new CodexRefused("provider_unavailable");
      threadId = thread;
      const items = new Map<string, boolean>();
      const early = new Map<string, string[]>();
      const limit = call.maxOutputTokens * CHARS_PER_TOKEN;
      let written = 0;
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
            if (
              item.type === "agentMessage" &&
              typeof item.id === "string" &&
              !items.has(item.id)
            ) {
              const answer = item.phase !== "commentary";
              items.set(item.id, answer);
              const held = early.get(item.id);
              early.delete(item.id);
              if (answer && held) for (const text of held) forward(text);
            }
            return;
          }
          if (method === "item/agentMessage/delta") {
            if (params.turnId !== turnId || typeof params.itemId !== "string") return;
            if (typeof params.delta !== "string") return refuse();
            const known = items.get(params.itemId);
            if (known === true) forward(params.delta);
            else if (known === undefined)
              early.set(params.itemId, [...(early.get(params.itemId) ?? []), params.delta]);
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
      const turn = await this.request("turn/start", {
        threadId: thread,
        input: [
          { type: "text", text: call.context, text_elements: [] },
          ...(call.jpeg === undefined
            ? []
            : [{ type: "image", url: `data:image/jpeg;base64,${call.jpeg}` }]),
        ],
      });
      const id = rec(turn.turn)?.id;
      if (typeof id !== "string") throw new CodexRefused("provider_unavailable");
      turnId = id;
      // A refusal or cancel that came before the turn had an id interrupts it now.
      if (finished) interrupt();
      const replay = beforeTurn;
      beforeTurn = null;
      const sink = this.sinks.get(thread);
      for (const [method, params] of replay) sink?.notify(method, params);
      if (signal.aborted) return interrupt();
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
      if (threadId !== null) {
        this.sinks.delete(threadId);
        if (this.transport !== null)
          this.request("thread/unsubscribe", { threadId }).catch(() => undefined);
      }
    }
  }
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
