import type {
  ServiceUpdateBlocker,
  StudioServiceUpdateRun,
  StudioServiceUpdateRunStep,
  StudioServiceUpdateState,
} from "@specweave-studio/contracts";

/**
 * What every window shows for an Update now run (updates/run.json, 0988).
 * The windows only follow the run: nothing here starts a timer that ends it,
 * and no button is offered until the run is terminal.
 */

/** The run going on, or null when there is none or it ended. */
export function liveServiceUpdateRun(
  state: StudioServiceUpdateState | null | undefined,
): StudioServiceUpdateRun | null {
  const run = state?.run ?? null;
  return run !== null && !run.terminal ? run : null;
}

/** "m:ss", or "h:mm:ss" past an hour. */
export function formatRunDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * The threads whose open questions or approvals the blockers count, quoted:
 * three by name, then "and N other threads", counting threads (not requests).
 * A title two threads share is named once and the other counted. Null when
 * none has one.
 */
export function nameQuestionThreads(blockers: ReadonlyArray<ServiceUpdateBlocker>): string | null {
  return nameThreads(blockers.filter((blocker) => blocker.kind === "request"))?.names ?? null;
}

/** The threads of these blockers, three by name then a count. Null when none has a count. */
function nameThreads(
  blockers: ReadonlyArray<ServiceUpdateBlocker>,
): { readonly names: string; readonly count: number } | null {
  const threads = new Set<string>();
  const titles: string[] = [];
  let others = 0;
  for (const [index, blocker] of blockers.entries()) {
    if (blocker.count <= 0) continue;
    const title = blocker.threadTitle?.trim();
    const thread = blocker.threadId ?? (title ? `title:${title}` : `blocker:${index}`);
    if (threads.has(thread)) continue;
    threads.add(thread);
    if (title && !titles.includes(title)) titles.push(title);
    else others += 1;
  }
  if (threads.size === 0) return null;
  const named = titles.slice(0, 3).map((title) => `"${title}"`);
  const more = titles.length - named.length + others;
  const list = more > 0 ? [...named, plural(more, "other thread", "other threads")] : named;
  return {
    names:
      list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`,
    count: threads.size,
  };
}

/** The work an update waits on or pauses, as opposed to a person's answer. */
const RUNNING_KINDS: ReadonlySet<ServiceUpdateBlocker["kind"]> = new Set([
  "run",
  "queued",
  "effect",
  "session",
]);

/** "2 running threads: "Fix login" and "Docs"", or null when no thread is running. */
export function describeRunningThreads(
  blockers: ReadonlyArray<ServiceUpdateBlocker>,
): string | null {
  const running = nameThreads(blockers.filter((blocker) => RUNNING_KINDS.has(blocker.kind)));
  if (running === null) return null;
  const unnamed = running.names === "" || /^\d+ other threads?$/.test(running.names);
  const count = plural(running.count, "running thread", "running threads");
  return unnamed ? count : `${count}: ${running.names}`;
}

/**
 * Names the threads whose open questions or approvals keep the install
 * waiting, for the toast and the sidebar. Null when none does.
 */
export function describeQuestionWait(blockers: ReadonlyArray<ServiceUpdateBlocker>): string | null {
  const threads = nameQuestionThreads(blockers);
  return threads === null ? null : `Waiting for answers in ${threads}.`;
}

/**
 * How many of the `request` blockers wait on the person, as questions and as
 * approvals. A service that sends no split (older) counts every request as a
 * question; a request that is neither (a tool call the app answers) is left out.
 */
export function countPersonRequests(blockers: ReadonlyArray<ServiceUpdateBlocker>): {
  readonly questions: number;
  readonly approvals: number;
  /** Requests that are neither. */
  readonly other: number;
} {
  let questions = 0;
  let approvals = 0;
  let other = 0;
  for (const blocker of blockers) {
    if (blocker.kind !== "request" || blocker.count <= 0) continue;
    if (blocker.questions === undefined && blocker.approvals === undefined) {
      questions += blocker.count;
      continue;
    }
    questions += blocker.questions ?? 0;
    approvals += blocker.approvals ?? 0;
    other += Math.max(0, blocker.count - (blocker.questions ?? 0) - (blocker.approvals ?? 0));
  }
  return { questions, approvals, other };
}

/** The `request` blockers with a question or an approval: a thread that holds only other requests is not named. */
export function personRequestBlockers(
  blockers: ReadonlyArray<ServiceUpdateBlocker>,
): ReadonlyArray<ServiceUpdateBlocker> {
  return blockers.filter(
    (blocker) =>
      blocker.kind === "request" &&
      blocker.count > 0 &&
      ((blocker.questions === undefined && blocker.approvals === undefined) ||
        (blocker.questions ?? 0) + (blocker.approvals ?? 0) > 0),
  );
}

/** "2 questions and 1 approval", or null for none. */
export function describePersonRequests(counts: {
  readonly questions: number;
  readonly approvals: number;
}): string | null {
  const parts = [
    counts.questions > 0 ? plural(counts.questions, "question", "questions") : null,
    counts.approvals > 0 ? plural(counts.approvals, "approval", "approvals") : null,
  ].filter((part): part is string => part !== null);
  return parts.length === 0 ? null : parts.join(" and ");
}

/** "2:41 PM" in the person's locale. */
export function formatPauseTime(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export interface AutomaticInstallWait {
  readonly line: string;
  readonly detail: string;
  /**
   * Set when the agent waits for running work and has said when it pauses it
   * (`automaticPauseAt`): the sidebar then offers Install now and Later beside
   * the hint.
   */
  readonly pauseAt?: string;
  /**
   * The pause time, when open questions or approvals are what `line` names:
   * shown under it so the person still sees when running work pauses.
   */
  readonly pauseLine?: string;
  /**
   * Set when the agent waits for running work, has no pause time, and its
   * message says the automatic pause did not happen: the sidebar then offers
   * Update now beside the hint.
   */
  readonly updateNow?: true;
}

/** What the agent's message says when its automatic pause did not happen. */
const MISSED_PAUSE_MARKER = "Choose Update now";

const MISSED_PAUSE_DETAIL =
  "The update could not pause running work on its own. Update now pauses the running turns, installs and restarts the background service, and the paused turns continue where they left off.";

/** The agent's message, when it says the automatic pause did not happen. */
function missedPauseMessage(message: string | null | undefined): string | null {
  const text = message?.trim() ?? "";
  return text.includes(MISSED_PAUSE_MARKER) ? text : null;
}

const PAUSE_DETAIL =
  "The update has waited for running work to finish. Then Persi pauses the running turns, installs and restarts its background service, and the paused turns continue where they left off. Install now does it right away; Later waits another hour.";

/**
 * What an automatic install that waits says, under Update now: a short hint
 * (`line`), with where and what happens in its tooltip (`detail`).
 *
 * Open questions or approvals come first: the install does not wait on them
 * for good (one left 2 minutes on a quiet thread is closed for the install
 * and asked again after the restart), and their wording stays as it was.
 * When the agent has also published when it pauses running work (`pauseAt`,
 * from `automaticPauseAt`), that time follows as `pauseLine`. With no
 * question or approval, the pause time is the line itself; a time already
 * passed means the agent's next pass, minutes away. With no pause time and
 * an agent `message` saying the automatic pause did not happen, that message
 * is the line (after any questions) and `updateNow` offers Update now.
 * Null when nothing holds it that the person can act on.
 */
export function describeAutomaticInstallWait(
  blockers: ReadonlyArray<ServiceUpdateBlocker>,
  pause: {
    readonly pauseAt?: string | null;
    readonly nowMs?: number;
    readonly formatTime?: (ms: number) => string;
    readonly message?: string | null;
  } = {},
): AutomaticInstallWait | null {
  const waiting = personRequestBlockers(blockers);
  const threads = nameQuestionThreads(waiting);
  const counts = countPersonRequests(waiting);
  const what = describePersonRequests(counts);
  const pauseAt = pause.pauseAt ?? null;
  const pauseMs = pauseAt === null ? Number.NaN : Date.parse(pauseAt);
  const pauseLine =
    pauseAt !== null && Number.isFinite(pauseMs)
      ? `${
          pauseMs > (pause.nowMs ?? Date.now())
            ? `Installs at ${(pause.formatTime ?? formatPauseTime)(pauseMs)}.`
            : "Installs shortly."
        } Running turns pause then and continue after the update.`
      : null;
  const missed = pauseLine === null ? missedPauseMessage(pause.message) : null;
  if (threads !== null && what !== null) {
    const one = counts.questions + counts.approvals === 1;
    const detail = `In ${threads}. The update installs once ${one ? "it is" : "they are"} answered or ${one ? "has" : "have"} waited 2 minutes; anything still open is asked again after the restart. Update now installs right away.`;
    if (missed !== null) {
      return {
        line: `Update waits on ${what}.`,
        detail: `${detail} ${missed}`,
        updateNow: true,
      };
    }
    return pauseLine === null || pauseAt === null
      ? { line: `Update waits on ${what}.`, detail }
      : {
          line: `Update waits on ${what}.`,
          detail: `${detail} ${PAUSE_DETAIL}`,
          pauseAt,
          pauseLine,
        };
  }
  if (missed !== null) return { line: missed, detail: MISSED_PAUSE_DETAIL, updateNow: true };
  if (pauseLine === null || pauseAt === null) return null;
  return { line: pauseLine, detail: PAUSE_DETAIL, pauseAt };
}

export const RUN_NO_PROGRESS_LINE = "No progress for 2 min, still installing.";
export const RUN_SERVICE_BACK_LINE = "Service is back, finishing checks.";
export const RUN_ROLLBACK_LINE = "The install did not pass its checks; restoring.";
export const RUN_NOT_APPLIED_LINE =
  "The install did not apply; Persi stays on the running version.";

/** The helper's rollback phase (install_progress.py ROLLBACK). */
const ROLLBACK_STEP = "rollback";

export const RUN_LONG_READ_LINE =
  "Checking every row of this machine's history, which takes minutes on a large database.";
export const RUN_LONG_STEP_LINE = "This is taking longer than usual.";

/** The app half after the service is verified: its download is staged, then it relaunches. */
const APP_HALF_MS = 15_000;
/** The bar stops here until the run really ends. */
const MAX_PROGRESS = 0.97;
/** A phase counts as long past 1.5 times what it should take, and never under this. */
const LONG_PHASE_MIN_MS = 20_000;

/**
 * Time left from what the helper expects of this phase and the ones after it,
 * or null from a helper that does not say. Elapsed time is never estimated, so
 * elapsed plus time left can only exceed elapsed.
 */
export function estimateInstall(
  step: StudioServiceUpdateRunStep,
  elapsedMs: number,
  nowMs: number,
  appHalf: boolean,
): { readonly leftMs: number | null; readonly progress: number; readonly long: boolean } | null {
  const started = step.phaseStartedAt ? Date.parse(step.phaseStartedAt) : Number.NaN;
  if (
    step.phaseExpectedMs === undefined ||
    step.remainingAfterMs === undefined ||
    !Number.isFinite(started)
  ) {
    return null;
  }
  const inPhaseMs = Math.max(0, nowMs - started);
  const leftMs =
    Math.max(0, step.phaseExpectedMs - inPhaseMs) +
    step.remainingAfterMs +
    (appHalf ? APP_HALF_MS : 0);
  const done = Math.max(0, elapsedMs);
  return {
    leftMs: inPhaseMs >= step.phaseExpectedMs ? null : leftMs,
    progress: Math.min(MAX_PROGRESS, done + leftMs > 0 ? done / (done + leftMs) : 0),
    long: inPhaseMs > Math.max(LONG_PHASE_MIN_MS, step.phaseExpectedMs * 1.5),
  };
}

export interface ServiceUpdateRunViewModel {
  readonly tone: "loading" | "success" | "error" | "info";
  readonly title: string;
  readonly lines: ReadonlyArray<string>;
  /** 0 to 1 while there is real progress to show; null while waiting on others or at the end. */
  readonly progress: number | null;
  /** Amber: no sign of life for over 2 minutes. Never comes with a button. */
  readonly warning: string | null;
  /** Only once the run is terminal. */
  readonly action: { readonly kind: "retry" | "restart-app"; readonly label: string } | null;
  /** The sidebar button's text while the run is live. */
  readonly label: string;
}

export function describeServiceUpdateRun(
  run: StudioServiceUpdateRun,
  nowMs: number,
  blockers: ReadonlyArray<ServiceUpdateBlocker> = [],
): ServiceUpdateRunViewModel {
  const version = run.targetVersion;
  const started = Date.parse(run.startedAt);
  const elapsed = Number.isFinite(started) ? formatRunDuration(nowMs - started) : null;
  const live = (
    title: string,
    label: string,
    lines: ReadonlyArray<string | null> = [],
    progress: number | null = null,
  ): ServiceUpdateRunViewModel => ({
    tone: "loading",
    title,
    lines: lines.filter((line): line is string => line !== null),
    progress,
    warning: run.noProgress ? RUN_NO_PROGRESS_LINE : null,
    action: null,
    label,
  });

  if (run.terminal) {
    // From the press to done: a run with an app half ends when the app did.
    const endedAt =
      run.appTargetVersion !== null && run.app?.finishedAt ? run.app.finishedAt : run.endedAt;
    const ended = endedAt ? Date.parse(endedAt) : Number.NaN;
    const took =
      Number.isFinite(started) && Number.isFinite(ended)
        ? ` in ${formatRunDuration(ended - started)}`
        : "";
    const end = (
      tone: ServiceUpdateRunViewModel["tone"],
      title: string,
      lines: ReadonlyArray<string | null>,
      action: ServiceUpdateRunViewModel["action"],
    ): ServiceUpdateRunViewModel => ({
      tone,
      title,
      lines: lines.filter((line): line is string => line !== null),
      progress: null,
      warning: null,
      action,
      label: title,
    });
    switch (run.outcome) {
      case "updated":
        return end("success", `Updated to ${run.appTargetVersion ?? version}${took}`, [], null);
      case "cancelled":
        return end(
          "info",
          "Update cancelled",
          [run.message === "Update cancelled" ? null : run.message],
          null,
        );
      case "expired":
        return end("error", "The update stopped", [run.message], {
          kind: "retry",
          label: "Try again",
        });
      default:
        if (run.app?.phase === "failed") {
          return end(
            "error",
            `The service updated to ${version}, but the app did not`,
            [run.app.message ?? "App update did not apply."],
            { kind: "restart-app", label: "Restart now" },
          );
        }
        return end("error", "The update did not finish", [run.message], {
          kind: "retry",
          label: "Try again",
        });
    }
  }

  switch (run.phase) {
    case "preparing":
    case "requested": {
      const running = describeRunningThreads(blockers);
      return live(`Starting the update to ${version}`, "Starting update…", [
        running === null ? null : `Pausing ${running}. They continue after the update.`,
        elapsed ? `${elapsed} elapsed.` : null,
      ]);
    }
    case "downloading":
      return live(`Downloading Persi ${version}`, "Downloading update…");
    case "waiting": {
      const running = describeRunningThreads(blockers);
      return live(`Waiting to install Persi ${version}`, "Waiting to update…", [
        describeQuestionWait(blockers) ??
          (running === null ? "Waiting for running work to stop." : `Waiting for ${running}.`),
      ]);
    }
    case "installing": {
      const step = run.step;
      if (step === null) {
        return live(`Installing Persi ${version}`, "Installing update…", [
          elapsed ? `${elapsed} elapsed.` : null,
        ]);
      }
      // A failed apply puts the running release back (or has ended without
      // it): never "installing" or "service is back" over that.
      const result = step.result ?? null;
      if (step.label === ROLLBACK_STEP || (result !== null && result !== "verified")) {
        const restoring = result === null;
        return live(
          restoring
            ? "Putting Persi back to the running version"
            : `Persi ${version} was not installed`,
          restoring ? "Restoring…" : "Finishing…",
          [
            restoring ? RUN_ROLLBACK_LINE : RUN_NOT_APPLIED_LINE,
            elapsed ? `${elapsed} elapsed.` : null,
          ],
        );
      }
      // The estimate is the helper's apply only, so it is measured on the helper's
      // clock, not from the press (stopping work, waiting, download).
      const helperStarted = step.startedAt ? Date.parse(step.startedAt) : Number.NaN;
      const elapsedMs = Number.isFinite(helperStarted) ? nowMs - helperStarted : nowMs - started;
      const installing = Number.isFinite(elapsedMs) ? formatRunDuration(elapsedMs) : null;
      const estimate = estimateInstall(step, elapsedMs, nowMs, run.appTargetVersion !== null);
      const left =
        estimate?.leftMs == null
          ? null
          : estimate.leftMs >= 5_000
            ? `about ${formatRunDuration(estimate.leftMs)} left`
            : "almost done";
      return live(
        `Installing Persi ${version}`,
        estimate?.leftMs != null && estimate.leftMs >= 5_000
          ? `Installing, ${formatRunDuration(estimate.leftMs)} left…`
          : estimate?.leftMs === null && step.label === "readiness"
            ? "Verifying update…"
            : "Installing update…",
        [
          step.serviceBack ? RUN_SERVICE_BACK_LINE : null,
          installing ? `${installing} elapsed${left ? `, ${left}` : ""}.` : null,
          estimate?.long
            ? step.label === "readiness" || step.label === "beforeRead"
              ? RUN_LONG_READ_LINE
              : RUN_LONG_STEP_LINE
            : null,
        ],
        estimate?.progress ?? null,
      );
    }
    default: {
      // Verified, with the app still to install.
      const appVersion = run.appTargetVersion ?? version;
      if (run.app?.phase === "relaunching") {
        return live(`Restarting Persi into ${appVersion}`, "Restarting…", [
          `The service runs ${version}.`,
        ]);
      }
      return live(`Installing the Persi app ${appVersion}`, "Installing app update…", [
        `The service runs ${version}.`,
        run.app?.message ?? null,
      ]);
    }
  }
}
