// @effect-diagnostics globalTimers:off -- The helper's start and release waits are plain timers at the native boundary.
// @effect-diagnostics nodeBuiltinImport:off -- The input helper runs as a child process of the app.
/**
 * Starts and talks to the input helper (`native/screen-control/main.swift`,
 * 1519) for one control session: commands down its stdin, replies up its
 * stdout, nothing else. It is started as an ordinary child of the app, so
 * macOS charges its events to the app's Accessibility grant.
 */
import * as NodeChildProcess from "node:child_process";

import type {
  ScreenShareActionResult,
  ScreenShareApp,
  ScreenShareInputSource,
  ScreenShareTypingBlock,
} from "@specweave-studio/contracts";

import {
  HelperRescue,
  parseHelperLine,
  type HelperEvent,
  type ScreenControlLink,
  type ScreenControlStart,
} from "./screenControl.logic.ts";
import { withoutText } from "./screenShareText.logic.ts";

export const SCREEN_CONTROL_HELPER_NAME = "studio-screen-control";
/** How long the helper may take to say it is ready. */
const READY_MS = 3_000;
/** How long a release may take before the app goes on without the helper's word. */
const RELEASE_MS = 500;
/** After the helper is told to stop (SIGTERM, stdin closed), how long before it is killed. */
const EXIT_MS = 1_000;
/**
 * How long a rescue helper may take to answer one release before it is stopped anyway: longer
 * than a session's own release, because nothing else will let go of those keys (round 2).
 */
const RESCUE_RELEASE_MS = 3_000;

/** Only a lock stops input now (D-02); the owner removed the typing blocks of 1490 D-04 on November 30, 2026. */
/** What a helper that lets every key through (`gate` 2, D-17) can report: only a lock. */
const BLOCKS: ReadonlySet<string> = new Set(["locked"]);
/**
 * An older helper (no `gate`) still drops typing at a browser, secure input or a prompt itself.
 * Its reasons are passed on, so the viewer says why a key did nothing (a mixed install).
 */
const OLDER_HELPER_BLOCKS: ReadonlySet<string> = new Set([
  "locked",
  "browser",
  "secure_input",
  "system_prompt",
]);

type Spawn = (path: string) => NodeChildProcess.ChildProcessWithoutNullStreams;

const defaultSpawn: Spawn = (path) =>
  NodeChildProcess.spawn(path, [], { stdio: ["pipe", "pipe", "pipe"], env: {} });

export function startScreenControlHelper(input: {
  readonly path: string;
  readonly onBlocked: (blocked: ScreenShareTypingBlock | null) => void;
  /** The helper went away without `stop`. */
  readonly onExit: () => void;
  /** 1519 `actions`: the machine's open apps, after an `apps` action and whenever they change. */
  readonly onApps?: (apps: ReadonlyArray<ScreenShareApp>) => void;
  /** 1519 `actions`: how one action went. */
  readonly onActionDone?: (result: ScreenShareActionResult) => void;
  /** 1519 `text`: the input source this Mac types with, at start and whenever it changes. */
  readonly onInputSource?: (source: ScreenShareInputSource) => void;
  /** 1519 `text`: how a numbered input command ("Type text…") went. */
  readonly onInputDone?: (id: number, ok: boolean, posted?: number) => void;
  readonly spawn?: Spawn;
  /** Off for the helper that itself lets go of an earlier one's keys. */
  readonly rescue?: boolean;
}): Promise<ScreenControlStart> {
  return new Promise((resolve) => {
    let child: NodeChildProcess.ChildProcessWithoutNullStreams;
    try {
      child = (input.spawn ?? defaultSpawn)(input.path);
    } catch {
      return resolve({ kind: "unavailable" });
    }
    let started = false;
    let blocks = BLOCKS;
    let stopped = false;
    // 1519 security review: set from the ready line. A helper that acknowledges lines keeps its
    // rescue state until it says it handled them; an older one gets today's release-only rescue.
    let acks = false;
    const rescueState = new HelperRescue();
    let exited = false;
    // Settled once the process really exited and, after an abnormal exit, the rescue that lets
    // go of what it could have left down finished. Never on a timer (round 2): a helper whose
    // exit is not confirmed is still treated as able to post input.
    let markFinished: () => void = () => {};
    const finished = new Promise<void>((resolve) => {
      markFinished = resolve;
    });
    let buffered = "";
    let releaseWaiters: Array<(answered: boolean) => void> = [];
    // Each release the helper has not answered yet, oldest first. It answers each one
    // once and in order, so a reply settles only the oldest; a release that timed out
    // stays here until its reply comes.
    const unanswered: Array<{
      readonly keys: ReadonlyArray<string>;
      readonly buttons: ReadonlyArray<string>;
      readonly settle: (answered: boolean) => void;
    }> = [];
    const write = (command: unknown) => {
      if (stopped || child.stdin.destroyed) return;
      try {
        child.stdin.write(`${JSON.stringify(command)}\n`);
      } catch {
        // A helper that went away is reported by its exit.
      }
    };
    /** A numbered line: `a` only to a helper that acknowledges, so an older one is sent what it knows. */
    const numbered = (command: Record<string, unknown>, number: () => number) =>
      acks && !stopped && !child.stdin.destroyed ? { ...command, a: number() } : command;
    const stop = (): Promise<void> => {
      if (stopped) return finished;
      stopped = true;
      for (const waiter of releaseWaiters) waiter(false);
      releaseWaiters = [];
      child.stdin.end();
      if (!exited) {
        // 1519 security review: SIGTERM at once, out of band from the lines still queued for the
        // helper: its handler sets the stop flag off the input queue, so nothing queued is posted
        // after this, and it lets go of what it holds as it exits. SIGKILL if it does not.
        child.kill("SIGTERM");
        const kill = setTimeout(() => child.kill("SIGKILL"), EXIT_MS);
        child.once("exit", () => clearTimeout(kill));
      }
      return finished;
    };
    const readyTimer = setTimeout(() => {
      if (started) return;
      resolve({ kind: "unavailable", exited: stop() });
    }, READY_MS);
    // Set from the ready line, before the link is handed out.
    let actions = false;
    let text = false;
    const link: ScreenControlLink = {
      get actions() {
        return actions;
      },
      get text() {
        return text;
      },
      // An empty command is sent too: the helper drops an edge push's remaining moves on it.
      // A helper built before `text` (a mixed development build) is never sent a text event.
      post: (events: ReadonlyArray<HelperEvent>, id?: number) => {
        const sent = withoutText(events, text);
        write(
          numbered({ t: "input", events: sent, ...(id === undefined ? {} : { k: id }) }, () =>
            rescueState.input(sent),
          ),
        );
      },
      keep: () => write({ t: "keep" }),
      // Numbered input still waiting in the helper is refused there, not posted after an unlock.
      stopTyping: () => {
        if (text) write({ t: "typing_stop" });
      },
      release: (held, options) =>
        new Promise<boolean>((done) => {
          if (stopped) return done(false);
          const timer = setTimeout(() => finish(false), options?.waitMs ?? RELEASE_MS);
          function finish(answered: boolean) {
            clearTimeout(timer);
            releaseWaiters = releaseWaiters.filter((waiter) => waiter !== finish);
            done(answered);
          }
          releaseWaiters.push(finish);
          unanswered.push({ keys: [...held.keys], buttons: [...held.buttons], settle: finish });
          write(
            numbered(
              {
                t: "release",
                keys: held.keys,
                buttons: held.buttons,
                ...(options?.rescue === true ? { rescue: true } : {}),
              },
              () => rescueState.release(held),
            ),
          );
        }),
      action: (action) =>
        write(numbered({ t: "action", ...action }, () => rescueState.action(action.name))),
      get rescues() {
        return acks && (input.rescue ?? true);
      },
      stop,
    };
    child.stderr.resume();
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffered += chunk;
      // An app list with its icons is the longest line, a few hundred KB at most.
      if (buffered.length > 1024 * 1024) buffered = buffered.slice(-1024 * 1024);
      let newline = buffered.indexOf("\n");
      while (newline >= 0) {
        const message = parseHelperLine(buffered.slice(0, newline));
        buffered = buffered.slice(newline + 1);
        newline = buffered.indexOf("\n");
        if (message === null) continue;
        if (message.t === "ready" && !started) {
          started = true;
          clearTimeout(readyTimer);
          if (!message.trusted) {
            resolve({ kind: "no_permission", exited: stop() });
            continue;
          }
          blocks = (message.gate ?? 1) >= 2 ? BLOCKS : OLDER_HELPER_BLOCKS;
          actions = message.actions === true;
          text = message.text === true;
          acks = message.ack === true;
          // `gate` 2: this host runs D-17; a new helper refuses presses from an older one.
          write({ t: "config", gate: 2 });
          resolve({ kind: "ok", link });
        } else if (message.t === "gate" && started && !stopped) {
          const blocked =
            message.blocked !== null && blocks.has(message.blocked)
              ? (message.blocked as ScreenShareTypingBlock)
              : null;
          input.onBlocked(blocked);
        } else if (message.t === "released") {
          unanswered.shift()?.settle(true);
        } else if (message.t === "handled") {
          rescueState.handled(message.through);
        } else if (message.t === "apps" && started && !stopped) {
          input.onApps?.(message.apps);
        } else if (message.t === "action_done" && started && !stopped) {
          input.onActionDone?.(message.result);
        } else if (message.t === "input_source" && started && !stopped) {
          input.onInputSource?.(message.source);
        } else if (message.t === "input_done" && started && !stopped) {
          input.onInputDone?.(message.id, message.ok, message.posted);
        }
      }
    });
    child.once("error", () => {
      clearTimeout(readyTimer);
      if (!started) resolve({ kind: "unavailable" });
    });
    child.once("exit", (code: number | null, signal: NodeJS.Signals | null) => {
      clearTimeout(readyTimer);
      exited = true;
      const unexpected = !stopped;
      // A clean exit (0, no signal) is the helper's own `finish()`, which let go of everything it
      // held first: nothing to rescue. Any other exit, stopped or not, may have left keys down.
      const clean = code === 0 && signal === null;
      if (started && !clean && (input.rescue ?? true)) {
        // A helper that acknowledges lines: everything a line it never acknowledged could have
        // pressed, plus what acknowledged lines left down. An older one: only releases it never
        // answered; what the session still holds, the session lets go of itself.
        const keys = new Set(unanswered.flatMap((entry) => entry.keys));
        const buttons = new Set(unanswered.flatMap((entry) => entry.buttons));
        if (acks) {
          const targets = rescueState.targets();
          for (const key of targets.keys) keys.add(key);
          for (const button of targets.buttons) buttons.add(button);
        }
        if (keys.size > 0 || buttons.size > 0)
          void releaseWithFreshHelper(
            input.path,
            { keys: [...keys], buttons: [...buttons] },
            input.spawn,
          )
            .catch(() => false)
            .finally(markFinished);
        else markFinished();
      } else markFinished();
      unanswered.length = 0;
      stopped = true;
      for (const waiter of releaseWaiters) waiter(false);
      releaseWaiters = [];
      if (!started) return resolve({ kind: "unavailable" });
      if (unexpected) input.onExit();
    });
  });
}

/**
 * Lets go of keys and buttons a helper pressed and did not let go of, because
 * it went away: a fresh helper starts, releases them, and exits. True when it
 * answered every release; false when it never started or a release went unanswered.
 */
export async function releaseWithFreshHelper(
  path: string,
  held: { readonly keys: ReadonlyArray<string>; readonly buttons: ReadonlyArray<string> },
  spawn?: Spawn,
): Promise<boolean> {
  if (held.keys.length === 0 && held.buttons.length === 0) return true;
  const started = await startScreenControlHelper({
    path,
    onBlocked: () => {},
    onExit: () => {},
    rescue: false,
    ...(spawn === undefined ? {} : { spawn }),
  });
  if (started.kind !== "ok") {
    // A rescue helper that never came up is still waited on until its process is gone.
    await started.exited;
    return false;
  }
  // The helper reads at most `RESCUE_BATCH` key names from one line: more go in more lines, each
  // waited on before the helper is stopped (1519 security review rounds 2 and 3).
  let answered = true;
  for (const batch of rescueBatches(held))
    if (!(await started.link.release(batch, { rescue: true, waitMs: RESCUE_RELEASE_MS })))
      answered = false;
  await started.link.stop();
  return answered;
}

/** Key names one release line may carry: the helper reads no more (`main.swift`, `release`). */
export const RESCUE_BATCH = 64;

/** A rescue in lines the helper reads whole: keys in groups of `RESCUE_BATCH`, buttons in the first. */
export function rescueBatches(held: {
  readonly keys: ReadonlyArray<string>;
  readonly buttons: ReadonlyArray<string>;
}): Array<{ readonly keys: ReadonlyArray<string>; readonly buttons: ReadonlyArray<string> }> {
  const batches: Array<{ keys: ReadonlyArray<string>; buttons: ReadonlyArray<string> }> = [];
  for (let start = 0; start === 0 || start < held.keys.length; start += RESCUE_BATCH)
    batches.push({
      keys: held.keys.slice(start, start + RESCUE_BATCH),
      buttons: start === 0 ? held.buttons : [],
    });
  return batches;
}
