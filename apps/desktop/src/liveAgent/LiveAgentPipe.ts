// @effect-diagnostics nodeBuiltinImport:off -- The helper's inherited fd 3 is a Node duplex socket.
// @effect-diagnostics globalTimers:off -- A missing helper reply must end the session even outside any Effect fiber.
/**
 * The desktop end of the Ask Persi helper wire (fd 3, one JSON object per line).
 *
 * - A record is at most `LIVE_AGENT_MAX_RECORD_BYTES` of UTF-8, its newline included. A partial
 *   line is kept across chunks as bytes, so a character split between two reads decodes whole.
 * - Every request gets a fresh id and exactly one reply with the same id and op, within the op's
 *   time limit. `state` gets none.
 * - EOF, a malformed record, an unknown or repeated reply id, a reply for another op or a missing
 *   reply closes the pipe and fails every request still waiting. The session then stops.
 * - Writes go out one after another and wait for `drain`, so a slow helper never loses a line.
 */
import {
  LIVE_AGENT_MAX_RECORD_BYTES,
  encodeRequest,
  parseHelperMessage,
  type HelperError,
  type HelperEvent,
  type HelperReply,
  type HelperReplyOp,
  type HelperRequest,
  type MouseButton,
} from "@specweave-studio/shared/liveAgent/protocol";
import {
  LIVE_AGENT_PLACE_REPLY_MS,
  typingBudgetMs,
} from "@specweave-studio/shared/liveAgent/limits";
import { gestureReplyMs } from "@specweave-studio/shared/liveAgent/strokes";
import type * as NodeStream from "node:stream";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export type HelperRequestBody = DistributiveOmit<HelperRequest, "id">;
/** The reply to one op: its own shape, or the typed error every op except `state` may answer. */
export type ReplyFor<Op extends HelperReplyOp> =
  | Extract<HelperReply, { readonly op: Op; readonly error?: never }>
  | { readonly id: number; readonly op: Op; readonly error: HelperError };

export type PipeCloseReason =
  | "eof"
  | "error"
  | "malformed"
  | "too_large"
  | "unknown_reply"
  | "timeout"
  | "ids"
  | "backlog"
  | "closed";

export class PipeClosedError extends Error {
  readonly reason: PipeCloseReason;
  constructor(reason: PipeCloseReason) {
    super(`The helper pipe closed (${reason}).`);
    this.reason = reason;
  }
}

/** How long each op may take to answer. A person-facing op allows for the person. */
export function replyTimeoutMs(request: HelperRequestBody): number {
  switch (request.op) {
    case "hello":
      return 5_000;
    case "permissions":
      // A system prompt waits on the person.
      if (request.action === "voiceCheck") return 65_000;
      return request.action === "request" ? 120_000 : 10_000;
    case "start":
      return 10_000;
    case "observe":
      // Yielding the front app (1.5 s) and capture (4 s) can both precede AX and JPEG work.
      return 8_000;
    case "facts":
    case "hitTest":
      return 2_000;
    case "apps":
      // The first answer of a session may list a few thousand apps.
      return 5_000;
    case "folders":
      return 3_000;
    case "labels":
      // Up to 2 s for the web content to appear after the switch, then a walk of up to 1 s.
      return 4_000;
    case "act":
      // Typing gets its own worst-case time from the runs it will post (R3-3), on top of the
      // usual allowance; the grammar refuses text whose time is over the bound.
      if (request.command.verb === "type" || request.command.verb === "typeElement")
        return 10_000 + typingBudgetMs(request.command.text);
      // A drag or draw gets its planned time plus 2 s, and a place 3 s a window (t83, 4.4).
      // Neither gets less than any other act: the helper's own checks take time too.
      if (request.command.verb === "drag" || request.command.verb === "draw")
        return Math.max(10_000, gestureReplyMs(request.command));
      if (request.command.verb === "place")
        return Math.max(10_000, LIVE_AGENT_PLACE_REPLY_MS * request.command.targets.length);
      return 10_000;
    case "waitChange":
      return request.timeoutMs + 2_000;
    case "fly":
      return 3_000;
    case "ink":
      return 2_000;
    case "confirm":
      return request.seconds * 1_000 + 3_000;
    case "handoff":
      // The person reads and edits the message.
      return 300_000;
    case "say":
      return 60_000;
    case "selectWindow":
      // The helper can wait out the 1.5 s quiet interval, then up to 1.2 s for activation.
      return 4_000;
    case "listen":
    case "windowTargets":
    case "showInput":
    case "recordable":
    case "textWindow":
    case "heard":
    case "speechKey":
    // Capability `liveVoice`: the helper queues a reply chunk or drops its queue and answers at
    // once; the desktop sends one chunk at a time, so a missing answer is a stuck helper.
    case "voicePlay":
    case "voiceStop":
      return 2_000;
    case "cancel":
      // The helper answers after the input in flight ends; an Accessibility action may wait 1 s.
      return 3_000;
    case "state":
      return 0;
  }
}

const MAX_ID = 2 ** 31 - 1;
/** Requests waiting to be written; the loop sends one at a time, so this only bounds a bug. */
const MAX_BACKLOG = 64;

interface Waiting {
  readonly op: HelperReplyOp;
  readonly resolve: (reply: HelperReply) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

export interface LiveAgentPipeOptions {
  readonly onEvent: (event: HelperEvent) => void;
  readonly onReleaseFailure?: (held: readonly string[]) => void;
  /**
   * Once, with the first reason. `actOpen` includes a cancelled act whose
   * independent release receipt has not arrived.
   */
  readonly onClose: (
    reason: PipeCloseReason,
    info: { readonly actOpen: boolean; readonly buttons: readonly MouseButton[] },
  ) => void;
}

export class LiveAgentPipe {
  readonly #socket: NodeStream.Duplex;
  readonly #options: LiveAgentPipeOptions;
  readonly #waiting = new Map<number, Waiting>();
  // One act normally runs at a time. Key by wire ID so an earlier release
  // can never discharge a later act, even when replies arrive out of order.
  readonly #unreleased = new Set<number>();
  /** The mouse button each open drag or draw holds while it runs, by wire ID. */
  readonly #buttons = new Map<number, MouseButton>();
  #lastCancelId = 0;
  #releasedThrough = 0;
  #releasedOnStop = false;
  readonly #decoder = new TextDecoder("utf-8", { fatal: true });
  #parts: Buffer[] = [];
  #partBytes = 0;
  #nextId = 1;
  #closed = false;
  #draining = false;
  #backlog: string[] = [];

  constructor(socket: NodeStream.Duplex, options: LiveAgentPipeOptions) {
    this.#socket = socket;
    this.#options = options;
    socket.on("data", (chunk: Buffer | string) =>
      this.#receive(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk),
    );
    socket.on("end", () => this.close("eof"));
    socket.on("close", () => this.close("eof"));
    socket.on("error", () => this.close("error"));
  }

  get closed(): boolean {
    return this.#closed;
  }

  /** Input may still be down, including after an early stopped/unknown act answer. */
  get actOpen(): boolean {
    return this.#unreleased.size !== 0;
  }

  /** Mouse buttons an open drag or draw may still hold down (t83), for the person's notice. */
  get heldButtons(): readonly MouseButton[] {
    return [...new Set([...this.#unreleased].flatMap((id) => this.#buttons.get(id) ?? []))];
  }

  get releasedOnStop(): boolean {
    return this.#releasedOnStop;
  }

  /** One request and its one reply. Rejects with `PipeClosedError` when the pipe closes first. */
  request<R extends Exclude<HelperRequestBody, { readonly op: "state" }>>(
    body: R,
  ): Promise<ReplyFor<R["op"]>> {
    if (this.#closed || this.#releasedOnStop) return Promise.reject(new PipeClosedError("closed"));
    if (this.#nextId > MAX_ID) {
      this.close("ids");
      return Promise.reject(new PipeClosedError("ids"));
    }
    const id = this.#nextId;
    const line = encodeRequest({ ...body, id } as HelperRequest);
    // A request the contract refuses is a desktop bug: it is never sent and the pipe stays up.
    if (line === null) return Promise.reject(new Error(`Refused to send an invalid ${body.op}.`));
    this.#nextId++;
    if (body.op === "act" && !body.dryRun && body.command.verb !== "wait") {
      this.#unreleased.add(id);
      const verb = body.command.verb;
      if (verb === "drag" || verb === "draw")
        this.#buttons.set(id, verb === "drag" ? body.command.button : "left");
    }
    if (body.op === "cancel") this.#lastCancelId = id;
    return new Promise<ReplyFor<R["op"]>>((resolve, reject) => {
      const timer = setTimeout(() => this.close("timeout"), replyTimeoutMs(body));
      this.#waiting.set(id, {
        op: body.op,
        resolve: resolve as (reply: HelperReply) => void,
        reject,
        timer,
      });
      this.#write(line);
    });
  }

  /** A `state` record: the helper shows it and never answers. */
  notify(body: Extract<HelperRequestBody, { readonly op: "state" }>): boolean {
    if (this.#closed || this.#releasedOnStop || this.#nextId > MAX_ID) return false;
    const line = encodeRequest({ ...body, id: this.#nextId } as HelperRequest);
    if (line === null) return false;
    this.#nextId++;
    this.#write(line);
    return true;
  }

  close(reason: PipeCloseReason = "closed"): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#parts = [];
    this.#partBytes = 0;
    this.#backlog = [];
    const waiting = [...this.#waiting.values()];
    const actOpen = this.actOpen;
    const buttons = this.heldButtons;
    this.#unreleased.clear();
    this.#buttons.clear();
    this.#waiting.clear();
    for (const item of waiting) {
      clearTimeout(item.timer);
      item.reject(new PipeClosedError(reason));
    }
    this.#socket.destroy();
    this.#options.onClose(reason, { actOpen, buttons });
  }

  #write(line: string): void {
    if (this.#closed) return;
    if (this.#draining) {
      if (this.#backlog.length >= MAX_BACKLOG) return this.close("backlog");
      this.#backlog.push(line);
      return;
    }
    if (this.#send(line)) return;
    if (this.#closed) return;
    this.#draining = true;
    this.#socket.once("drain", () => this.#drain());
  }

  /**
   * One write. A socket that throws (already destroyed, a broken pipe) closes the pipe at once,
   * so every waiting request fails now instead of at its time limit (L-02).
   */
  #send(line: string): boolean {
    try {
      return this.#socket.write(line);
    } catch {
      this.close("error");
      return false;
    }
  }

  #drain(): void {
    this.#draining = false;
    while (!this.#closed && !this.#draining) {
      const next = this.#backlog.shift();
      if (next === undefined) return;
      if (!this.#send(next) && !this.#closed) {
        this.#draining = true;
        this.#socket.once("drain", () => this.#drain());
      }
    }
  }

  #receive(chunk: Buffer): void {
    let start = 0;
    while (!this.#closed) {
      const end = chunk.indexOf(10, start);
      if (end === -1) {
        const rest = chunk.subarray(start);
        // The unfinished record already passed the cap, newline still to come.
        if (this.#partBytes + rest.length > LIVE_AGENT_MAX_RECORD_BYTES - 1)
          return this.close("too_large");
        if (rest.length > 0) {
          this.#parts.push(rest);
          this.#partBytes += rest.length;
        }
        return;
      }
      const piece = chunk.subarray(start, end);
      start = end + 1;
      if (this.#partBytes + piece.length > LIVE_AGENT_MAX_RECORD_BYTES - 1)
        return this.close("too_large");
      const record = this.#parts.length === 0 ? piece : Buffer.concat([...this.#parts, piece]);
      this.#parts = [];
      this.#partBytes = 0;
      this.#record(record);
    }
  }

  #record(bytes: Buffer): void {
    let line: string;
    try {
      line = this.#decoder.decode(bytes);
    } catch {
      return this.close("malformed");
    }
    const message = parseHelperMessage(line);
    if (message === null) return this.close("malformed");
    if (message.type === "event") {
      const event = message.event;
      if (event.event === "stop" && event.released === true) {
        if (event.held !== undefined) {
          this.#options.onReleaseFailure?.(event.held);
          return this.close("malformed");
        }
        // The helper latched Stop before releasing the ledger. No later input can
        // post. Publish that proof before the session synchronously starts teardown.
        this.#unreleased.clear();
        this.#buttons.clear();
        this.#releasedOnStop = true;
      }
      this.#options.onEvent(event);
      return;
    }
    const reply = message.reply;
    const waiting = this.#waiting.get(reply.id);
    // A reply nobody asked for, a second reply or one for another op: the helper is not trusted.
    if (waiting === undefined || waiting.op !== reply.op) return this.close("unknown_reply");
    this.#waiting.delete(reply.id);
    clearTimeout(waiting.timer);
    if (reply.op === "act" && this.#unreleased.has(reply.id)) {
      // A cancellation answers the act first. Even "stopped" can arrive
      // while the helper's input queue is still draining.
      const clean =
        "error" in reply
          ? [
              "bad_request",
              "guide_mode",
              "stale_observation",
              "unknown_observation",
              "busy",
            ].includes(reply.error)
          : ["done", "refused", "stale_target"].includes(reply.outcome) &&
            reply.reason !== "release_failed";
      // Once a cancel is on the wire, even a crossing "done" is not the
      // release receipt. A later act still handles its own clean reply.
      if (clean && reply.id > this.#lastCancelId) {
        this.#unreleased.delete(reply.id);
        this.#buttons.delete(reply.id);
      } else if (!("error" in reply) && reply.reason === "release_failed")
        this.#options.onReleaseFailure?.([]);
    } else if (reply.op === "cancel" && reply.id > this.#releasedThrough) {
      if (!("error" in reply) && reply.stopped && reply.released) {
        this.#releasedThrough = reply.id;
        for (const id of this.#unreleased)
          if (id < reply.id) {
            this.#unreleased.delete(id);
            this.#buttons.delete(id);
          }
      } else if (!("error" in reply) || this.actOpen) {
        this.#options.onReleaseFailure?.("error" in reply ? [] : (reply.held ?? []));
      }
    }
    waiting.resolve(reply);
  }
}
