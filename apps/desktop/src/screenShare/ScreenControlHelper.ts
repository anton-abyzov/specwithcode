// @effect-diagnostics globalTimers:off -- The helper's start and release waits are plain timers at the native boundary.
// @effect-diagnostics nodeBuiltinImport:off -- The input helper runs as a child process of the app.
/**
 * Starts and talks to the input helper (`native/screen-control/main.swift`,
 * 1519) for one control session: commands down its stdin, replies up its
 * stdout, nothing else. It is started as an ordinary child of the app, so
 * macOS charges its events to the app's Accessibility grant.
 */
import * as NodeChildProcess from "node:child_process";

import {
  readScreenShareUnlock,
  SCREEN_CONTROL_LOCK,
  SCREEN_SHARE_RELOCK_CHECK_MS,
  SCREEN_SHARE_UNLOCK_RECORD_BYTES,
  type ScreenShareActionResult,
  type ScreenShareApp,
  type ScreenShareInputSource,
  type ScreenShareTypingBlock,
} from "@specweave-studio/contracts";

import {
  HelperRescue,
  parseHelperLine,
  RELOCK_RESCUE_KEYS,
  UNLOCK_RESCUE_KEYS,
  type HelperEvent,
  type ScreenControlExit,
  type ScreenControlGate,
  type ScreenControlLink,
  type ScreenControlLockState,
  type ScreenControlStart,
  type ScreenControlUnlockResult,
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
/** 1958: the helper answers an Unlock within its own 10 s; a little more for the line to come back. */
const UNLOCK_MS = 11_000;
/** 1958: how long a re-lock (release, then the lock shortcut) may take to be answered. */
const RELOCK_MS = 2_000;
/** 1958: how long a lock reading may take to be answered. */
const LOCK_STATE_MS = 1_000;

/**
 * 1958: the unlock line, a fixed header + the 256-byte record as 512 lowercase hex
 * characters + `"}` and a newline. Fixed length and ASCII only, so the helper matches it on raw
 * bytes before anything parses it, and no byte of the password can split the line.
 */
const UNLOCK_PREFIX = Uint8Array.from(`{"t":"${SCREEN_CONTROL_LOCK.unlock}","h":"`, (char) =>
  char.charCodeAt(0),
);
const UNLOCK_SUFFIX = Uint8Array.from('"}\n', (char) => char.charCodeAt(0));
export const UNLOCK_LINE_BYTES =
  UNLOCK_PREFIX.length + SCREEN_SHARE_UNLOCK_RECORD_BYTES * 2 + UNLOCK_SUFFIX.length;
const HEX_DIGITS = Uint8Array.from("0123456789abcdef", (char) => char.charCodeAt(0));

/**
 * The unlock line for `record`, written straight into a fresh buffer through a nibble table: no
 * `toString("hex")` or base64, so no JavaScript string ever holds the password.
 */
const unlockLine = (record: Uint8Array): Buffer => {
  const line = Buffer.alloc(UNLOCK_LINE_BYTES);
  line.set(UNLOCK_PREFIX, 0);
  let at = UNLOCK_PREFIX.length;
  for (const byte of record) {
    line[at] = HEX_DIGITS[byte >> 4]!;
    line[at + 1] = HEX_DIGITS[byte & 15]!;
    at += 2;
  }
  line.set(UNLOCK_SUFFIX, at);
  return line;
};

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
  /** A lock, as the viewer is told it: this session's own lock screen arrives here as `locked`. */
  readonly onBlocked: (blocked: ScreenShareTypingBlock | null) => void;
  /** 1958: the gate as the helper said it, `lock_screen` included. Called before `onBlocked`. */
  readonly onGate?: (raw: ScreenControlGate) => void;
  /** The helper went away without `stop`; `exitedArmed` (1958): it was to lock this Mac as it went. */
  readonly onExit: (info?: ScreenControlExit) => void;
  /** Reservation cleanup must also run when nobody calls stop after an unexpected exit. */
  readonly onFinished?: () => void;
  /** A version check reads readiness only. Never send it a config or any input. */
  readonly probeOnly?: true;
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
    let failed = false;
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
    if (input.onFinished) void finished.then(input.onFinished);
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
    // 1958: set from the ready line. Gate 3: the helper knows this session's own lock screen.
    let lockScreen = false;
    let lockAllowed = false;
    // 1958: what this side knows of the helper's exit re-lock: armed by an Unlock that went (or
    // may have gone) through, or by `relockOnExit`; disarmed only by its `left_unlocked`. It names
    // more than the helper armed, never less: a re-lock of a locked Mac changes nothing.
    let unlockedHere = false;
    let relockOnExit = false;
    let unlockRun: {
      readonly answer: (result: ScreenControlUnlockResult) => void;
      readonly cancel: (reason: "stopping" | "timeout") => void;
    } | null = null;
    // 1958: each request the helper answers once and in order, oldest first. One that timed out
    // stays until its answer comes, so a late answer never settles a later request.
    let relocking: Array<(answer: boolean | undefined) => void> = [];
    let leaving: Array<(answer: true | undefined) => void> = [];
    let reading: Array<(answer: ScreenControlLockState | undefined) => void> = [];
    const armed = () => unlockedHere || unlockRun !== null || relockOnExit;
    const write = (command: unknown) => {
      if (stopped || child.stdin.destroyed || input.probeOnly) return;
      try {
        child.stdin.write(`${JSON.stringify(command)}\n`);
      } catch {
        failPipe();
      }
    };
    /** A numbered line: `a` only to a helper that acknowledges, so an older one is sent what it knows. */
    const numbered = (command: Record<string, unknown>, number: () => number) =>
      acks && !stopped && !child.stdin.destroyed ? { ...command, a: number() } : command;
    /** 1958: every request still waiting is answered as not done; nothing is written after this. */
    const settleAsked = () => {
      unlockRun?.cancel("stopping");
      for (const waiter of [...relocking, ...leaving, ...reading]) waiter(undefined);
      relocking = [];
      leaving = [];
      reading = [];
    };
    /** 1958: one request and its answer; `read` turns the answer, or none, into the result. */
    const ask = <A, R>(
      queue: Array<(answer: A | undefined) => void>,
      command: unknown,
      ms: number,
      read: (answer: A | undefined) => R,
      pressed?: ReadonlyArray<string>,
    ): Promise<R> =>
      new Promise<R>((done) => {
        if (stopped || child.stdin.destroyed || !lockScreen) return done(read(undefined));
        const rescue = pressed === undefined ? null : rescueState.pressing(pressed);
        let settled = false;
        const timer = setTimeout(() => {
          settled = true;
          done(read(undefined));
        }, ms);
        queue.push((answer) => {
          if (answer !== undefined) rescue?.answered();
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          done(read(answer));
        });
        write(command);
      });
    const stop = (): Promise<void> => {
      if (stopped) return finished;
      stopped = true;
      for (const waiter of releaseWaiters) waiter(false);
      releaseWaiters = [];
      settleAsked();
      try {
        child.stdin.end();
      } catch {
        // An already broken pipe must not prevent the out-of-band stop.
      }
      if (!exited) {
        // 1519 security review: SIGTERM at once, out of band from the lines still queued for the
        // helper: its handler sets the stop flag off the input queue, so nothing queued is posted
        // after this, and it lets go of what it holds as it exits. SIGKILL if it does not.
        const kill = setTimeout(() => child.kill("SIGKILL"), EXIT_MS);
        child.once("exit", () => clearTimeout(kill));
        child.kill("SIGTERM");
      }
      return finished;
    };
    // With no request ids on the pipe, an uncertain write or a lost reply makes
    // this link unusable. Its late replies must never settle another request.
    function failPipe() {
      if (stopped) return;
      failed = true;
      void stop();
    }
    child.stdin.on("error", failPipe);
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
      get lockScreen() {
        return lockScreen;
      },
      configure: (options) => {
        if (!lockScreen || stopped || input.probeOnly) return;
        lockAllowed = options.lockScreen === true;
        relockOnExit = options.relockOnExit === true;
        write({
          t: "config",
          gate: 3,
          lockScreen: lockAllowed,
          lockClicks: lockAllowed && options.lockClicks === true,
          relockOnExit,
        });
      },
      unlock: (record) =>
        new Promise<ScreenControlUnlockResult>((done) => {
          const refuse = (reason: NonNullable<ScreenControlUnlockResult["reason"]>) => {
            record.fill(0);
            done({ ok: false, reason });
          };
          if (stopped || child.stdin.destroyed) return refuse("stopping");
          // An older helper has no Unlock: nothing was typed, so it is not a failed attempt.
          if (!lockScreen || !lockAllowed) return refuse("not_lock_screen");
          if (readScreenShareUnlock(record) === null) return refuse("malformed");
          if (unlockRun !== null) return refuse("busy");
          const line = unlockLine(record);
          record.fill(0);
          // The keys a run posts stay rescue targets until the helper answers it.
          const rescue = rescueState.pressing(UNLOCK_RESCUE_KEYS);
          let flushed = false;
          let reply: ScreenControlUnlockResult | undefined;
          const finish = (result: ScreenControlUnlockResult) => {
            if (unlockRun !== run) return;
            unlockRun = null;
            clearTimeout(timer);
            line.fill(0);
            done(result);
          };
          const run = {
            answer: (result: ScreenControlUnlockResult) => {
              if (reply !== undefined) return;
              reply = result;
              rescue.answered();
              if (result.ok) unlockedHere = true;
              // A response can beat the write callback. Require both before reporting success.
              if (flushed) finish(result);
            },
            cancel: (reason: "stopping" | "timeout") => {
              // Input may have reached the helper immediately before the pipe closed.
              unlockedHere = true;
              finish({ ok: false, reason });
            },
          };
          const timer = setTimeout(() => {
            run.cancel("timeout");
            failPipe();
          }, UNLOCK_MS);
          unlockRun = run;
          try {
            child.stdin.write(line, (error) => {
              line.fill(0);
              if (unlockRun !== run) return;
              if (error) return failPipe();
              flushed = true;
              if (reply !== undefined) finish(reply);
            });
          } catch {
            failPipe();
          }
        }),
      relock: () =>
        ask(
          relocking,
          { t: "relock" },
          RELOCK_MS,
          (answer: boolean | undefined) => answer === true,
          RELOCK_RESCUE_KEYS,
        ),
      leaveUnlocked: () =>
        ask(
          leaving,
          { t: "leave_unlocked" },
          RELEASE_MS,
          (answer: true | undefined) => answer === true,
        ),
      lockState: () =>
        ask(
          reading,
          { t: SCREEN_CONTROL_LOCK.state },
          LOCK_STATE_MS,
          (answer: ScreenControlLockState | undefined) => answer ?? null,
        ),
      keepAlive: () => write({ t: "keep" }),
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
        if (message.t === "ready" && !started && !stopped) {
          clearTimeout(readyTimer);
          if (!message.trusted) {
            resolve({ kind: "no_permission", exited: stop() });
            continue;
          }
          const gate = message.gate ?? 1;
          blocks = gate >= 2 ? BLOCKS : OLDER_HELPER_BLOCKS;
          lockScreen = gate >= 3;
          actions = message.actions === true;
          text = message.text === true;
          acks = message.ack === true;
          // `gate` 2: this host runs D-17; a new helper refuses presses from an older one. Gate 3
          // (1958): the same, and nothing passes at the lock screen until `configure` says so.
          write(
            lockScreen
              ? { t: "config", gate: 3, lockScreen: false, lockClicks: false, relockOnExit: false }
              : { t: "config", gate: 2 },
          );
          if (child.stdin.destroyed && !input.probeOnly) failPipe();
          if (stopped) resolve({ kind: "unavailable", exited: finished });
          else {
            // Only links handed to the session own an unexpected-exit notification.
            started = true;
            resolve({ kind: "ok", link });
          }
        } else if (message.t === "gate" && started && !stopped) {
          const raw = message.blocked;
          if (lockScreen) {
            // A future gate reason is a hard block until this host understands it.
            input.onGate?.(raw === null || raw === SCREEN_CONTROL_LOCK.gate ? raw : "locked");
            input.onBlocked(raw === null ? null : "locked");
          } else {
            input.onGate?.(raw === "locked" ? "locked" : null);
            input.onBlocked(
              raw !== null && blocks.has(raw) ? (raw as ScreenShareTypingBlock) : null,
            );
          }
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
        } else if (message.t === SCREEN_CONTROL_LOCK.unlock) {
          unlockRun?.answer({
            ok: message.ok,
            ...(message.reason === undefined ? {} : { reason: message.reason }),
          });
        } else if (message.t === "relocked") {
          relocking.shift()?.(message.ok);
        } else if (message.t === "left_unlocked" && leaving.length > 0) {
          lockAllowed = false;
          unlockedHere = false;
          relockOnExit = false;
          leaving.shift()?.(true);
        } else if (message.t === SCREEN_CONTROL_LOCK.state) {
          reading.shift()?.({ screenLocked: message.screenLocked, lockScreen: message.lockScreen });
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
      const unexpected = !stopped || failed;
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
      const exitedArmed = armed();
      stopped = true;
      for (const waiter of releaseWaiters) waiter(false);
      releaseWaiters = [];
      settleAsked();
      if (!started) return resolve({ kind: "unavailable" });
      if (unexpected) input.onExit({ exitedArmed });
    });
  });
}

/** Read only the trusted helper's ready line. A failed check can be retried. */
export async function probeScreenControlHelper(
  path: string,
  spawn?: Spawn,
): Promise<boolean | null> {
  const started = await startScreenControlHelper({
    path,
    onBlocked: () => {},
    onExit: () => {},
    rescue: false,
    probeOnly: true,
    ...(spawn === undefined ? {} : { spawn }),
  });
  if (started.kind !== "ok") {
    await started.exited;
    return null;
  }
  await started.link.stop();
  return started.link.lockScreen;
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

/**
 * 1958: locks this Mac with a fresh helper after the one that unlocked it went away: it starts,
 * is told to keep nothing open at the lock screen and not to re-lock on its own exit, posts the
 * lock shortcut, checks the lock after `SCREEN_SHARE_RELOCK_CHECK_MS`, and stops.
 * Resolves that reading, or null when no gate-3 helper came up or it gave none.
 */
export async function relockWithFreshHelper(path: string, spawn?: Spawn): Promise<boolean | null> {
  const started = await startScreenControlHelper({
    path,
    onBlocked: () => {},
    onExit: () => {},
    rescue: false,
    ...(spawn === undefined ? {} : { spawn }),
  });
  if (started.kind !== "ok") {
    await started.exited;
    return null;
  }
  const { link } = started;
  try {
    if (!link.lockScreen) return null;
    link.configure({ lockScreen: false, lockClicks: false, relockOnExit: false });
    await link.relock();
    await new Promise((resolve) => setTimeout(resolve, SCREEN_SHARE_RELOCK_CHECK_MS));
    return (await link.lockState())?.screenLocked ?? null;
  } finally {
    await link.stop();
  }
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
