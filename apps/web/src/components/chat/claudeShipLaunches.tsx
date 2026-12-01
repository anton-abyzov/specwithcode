import { terminalOutputText } from "@specweave-studio/client-runtime/state/terminal";
import type { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import { useEffect, useMemo, useRef } from "react";
import { create } from "zustand";

import { useLatestRef } from "../../hooks/useLatestRef";
import { useAttachedTerminalSession } from "../../state/terminalSessions";
import { CLAUDE_SHIP_LAUNCH_LINE, claudeShipLaunchFailure } from "./claudeShip.logic";

/** How long Claude Code must stay up after its launch line to count as started. */
const LAUNCH_SETTLE_MS = 3_000;
/** A launch not confirmed by then frees the card and keeps the draft. */
const LAUNCH_UNCONFIRMED_MS = 30_000;

export interface ClaudeShipLaunch {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly terminalId: string;
  readonly onStarted: () => void;
  readonly onFailed: (message: string) => void;
}

const useLaunchStore = create<{ readonly launches: ReadonlyArray<ClaudeShipLaunch> }>(() => ({
  launches: [],
}));

export function watchClaudeShipLaunch(launch: ClaudeShipLaunch): void {
  useLaunchStore.setState((state) => ({ launches: [...state.launches, launch] }));
}

function forgetLaunch(launch: ClaudeShipLaunch): void {
  useLaunchStore.setState((state) => ({
    launches: state.launches.filter((entry) => entry !== launch),
  }));
}

/**
 * Watches one launch. The open answers once the shell started; a missing program
 * or a refused session ends that shell a moment later, so the launch counts as
 * started only when Claude Code has stayed up. The session is watched without a
 * folder: an attach that names none never starts a shell.
 */
function ClaudeShipLaunchWatcher(props: {
  readonly launch: ClaudeShipLaunch;
  readonly onDone: () => void;
}): null {
  const { launch } = props;
  const onDoneRef = useLatestRef(props.onDone);
  const terminal = useMemo(
    () => ({ threadId: launch.threadId, terminalId: launch.terminalId }),
    [launch],
  );
  const session = useAttachedTerminalSession({ environmentId: launch.environmentId, terminal });
  const output = terminalOutputText(session.output);
  // Closing a terminal clears its buffer, so the last output seen is what explains the failure.
  const lastOutputRef = useRef("");
  const seenRef = useRef(false);
  const doneRef = useRef(false);
  useEffect(() => {
    if (output !== "") lastOutputRef.current = output;
    if (session.status !== "closed") seenRef.current = true;
    const ended =
      session.status === "exited" ||
      session.status === "error" ||
      (session.status === "closed" && seenRef.current);
    if (!ended || doneRef.current) return;
    doneRef.current = true;
    launch.onFailed(
      claudeShipLaunchFailure({
        exitCode: session.exitCode,
        output: lastOutputRef.current || (session.error ?? ""),
      }),
    );
    onDoneRef.current();
  }, [launch, onDoneRef, output, session.error, session.exitCode, session.status]);
  const confirmed = output.includes(CLAUDE_SHIP_LAUNCH_LINE);
  useEffect(() => {
    const timer = setTimeout(
      () => {
        if (doneRef.current) return;
        doneRef.current = true;
        if (confirmed) launch.onStarted();
        else
          launch.onFailed(
            "Claude Code has not started yet. Check its terminal tab. Your draft is kept.",
          );
        onDoneRef.current();
      },
      confirmed ? LAUNCH_SETTLE_MS : LAUNCH_UNCONFIRMED_MS,
    );
    return () => clearTimeout(timer);
  }, [launch, confirmed, onDoneRef]);
  return null;
}

/**
 * Lives at the app's root, so a launch is watched to its end when the person
 * leaves the chat that started it.
 */
export function ClaudeShipLaunchHost() {
  const launches = useLaunchStore((state) => state.launches);
  return launches.map((launch) => (
    <ClaudeShipLaunchWatcher
      key={`${launch.environmentId}:${launch.threadId}:${launch.terminalId}`}
      launch={launch}
      onDone={() => forgetLaunch(launch)}
    />
  ));
}
