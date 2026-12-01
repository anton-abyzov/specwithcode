import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@specweave-studio/client-runtime/state/runtime";
import { terminalOutputText } from "@specweave-studio/client-runtime/state/terminal";
import type {
  EnvironmentId,
  ProviderInstanceId,
  RuntimeMode,
  ScopedThreadRef,
  ThreadId,
} from "@specweave-studio/contracts";
import { defaultInstanceIdForDriver, ProviderDriverKind } from "@specweave-studio/contracts";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useLatestRef } from "../../hooks/useLatestRef";
import { terminalEnvironment } from "../../state/terminal";
import { useAttachedTerminalSession } from "../../state/terminalSessions";
import { useAtomCommand } from "../../state/use-atom-command";
import { ClaudeShipDialog } from "./ClaudeShipDialog";
import {
  buildClaudeShipTerminalCommand,
  claudeShipLaunchFailure,
  claudeShipPermissionMode,
  claudeShipPlan,
  CLAUDE_SHIP_LAUNCH_LINE,
  ClaudeShipCommandError,
  parseClaudeShipCommand,
  type ClaudeShipLine,
} from "./claudeShip.logic";

/** How long Claude Code must stay up after its launch line to count as started. */
const LAUNCH_SETTLE_MS = 3_000;
/** A launch not confirmed by then frees the card and keeps the draft. */
const LAUNCH_UNCONFIRMED_MS = 30_000;

interface ClaudeShipLaunch {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly terminalId: string;
  readonly onStarted: () => void;
  readonly onFailed: (message: string) => void;
}

interface ClaudeShipCard {
  /** One card's own id: a launch speaks only for the card that asked for it. */
  readonly id: number;
  readonly line: ClaudeShipLine;
  readonly text: string;
  readonly threadKey: string;
  readonly opening: boolean;
  readonly error: string | null;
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

const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");

export interface ClaudeShipContext {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly threadTarget: ScopedThreadRef | null;
  /** The thread's folder: its worktree when it has one. */
  readonly cwd: string | null;
  readonly fallbackCwd: string | null;
  readonly worktreePath: string | null;
  readonly providerInstanceId: ProviderInstanceId | null;
  /** The thread's Claude session, from its active provider thread. */
  readonly sessionId: string | null;
  readonly cliVersion: string | null;
  readonly binaryPath: string;
  readonly platformOs: string | null;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: string;
  readonly hasTerminalWriteAccess: () => boolean;
  readonly allocateTerminalId: () => string;
  /** The project's script environment, as every other thread terminal gets. */
  readonly env: Record<string, string> | undefined;
  /** New worktree is chosen and not made yet, so the folder is still the project's own checkout. */
  readonly worktreePending: boolean;
  /** Adds the tab. Called only for a terminal that opened, so its attach never starts a shell. */
  readonly showTerminal: (threadTarget: ScopedThreadRef, terminalId: string) => void;
}

/** Set by the composer each render: clears the draft once the terminal opened. */
export interface ClaudeShipComposerHandlers {
  /** Clears the draft only while it still reads `sentText`: newer text is the person's. */
  clearDraft?: (sentText: string) => void;
}

/**
 * `/ship` and `/steward` typed in a Claude thread open a card that hands the
 * line to a Claude Code session in the thread's terminal (increment 1458).
 */
export function useClaudeShip(context: ClaudeShipContext): {
  /**
   * True when the draft was one of these commands and the card took it.
   * `sendAsWritten` sends that same draft past the card, for a custom command of the same name.
   */
  readonly intercept: (text: string, sendAsWritten: () => void) => boolean;
  readonly composer: ClaudeShipComposerHandlers;
  readonly dialog: ReactNode;
} {
  const openTerminal = useAtomCommand(terminalEnvironment.open, "terminal open");
  // The card belongs to the thread whose draft it took. The view is reused
  // across threads, so a card left open is dropped when the thread changes,
  // and its actions never run on another thread's folder, session or draft.
  const threadKey = `${context.environmentId}\u0000${context.threadId ?? ""}`;
  const [card, setCard] = useState<ClaudeShipCard | null>(null);
  const cardRef = useLatestRef(card);
  const nextCardId = useRef(0);
  const shown = card !== null && card.threadKey === threadKey ? card : null;
  const closeCard = () => setCard(null);
  const updateCard = (id: number, change: Partial<Pick<ClaudeShipCard, "opening" | "error">>) =>
    setCard((current) => (current?.id === id ? { ...current, ...change } : current));
  const [launches, setLaunches] = useState<ReadonlyArray<ClaudeShipLaunch>>([]);
  const composer = useRef<ClaudeShipComposerHandlers>({}).current;
  const sendAsWrittenRef = useRef<(() => void) | null>(null);

  const intercept = useCallback(
    (text: string, sendAsWritten: () => void) => {
      const parsed = parseClaudeShipCommand(text);
      if (parsed === null) return false;
      sendAsWrittenRef.current = sendAsWritten;
      nextCardId.current += 1;
      setCard({
        id: nextCardId.current,
        line: parsed,
        text,
        threadKey,
        opening: false,
        error: null,
      });
      return true;
    },
    [threadKey],
  );
  useEffect(() => {
    // A card from another thread is gone for good, with its pending send.
    if (card === null || card.threadKey === threadKey) return;
    sendAsWrittenRef.current = null;
    setCard(null);
  }, [threadKey, card]);
  const plan = claudeShipPlan({
    cliVersion: context.cliVersion,
    interactionMode: context.interactionMode,
    runtimeMode: context.runtimeMode,
    platform: context.platformOs,
    sessionId: context.sessionId,
  });

  const onOpenTerminal = async () => {
    if (shown === null) return;
    const cardId = shown.id;
    const setError = (error: string) => updateCard(cardId, { opening: false, error });
    const { threadId, threadTarget, cwd } = context;
    if (threadId === null || threadTarget === null || cwd === null) {
      setError("This thread has no folder to open a terminal in.");
      return;
    }
    if (context.worktreePending) {
      setError(
        "New worktree is selected, and this thread's worktree does not exist yet. Send a first message to create it, or choose the project folder, then try again.",
      );
      return;
    }
    if (!context.hasTerminalWriteAccess()) {
      setError("This connection can't open terminals on that machine.");
      return;
    }
    let command: string;
    try {
      command = buildClaudeShipTerminalCommand({
        binaryPath: context.binaryPath,
        sessionId: context.sessionId,
        permissionMode: claudeShipPermissionMode(context.runtimeMode),
      });
    } catch (cause) {
      setError(cause instanceof ClaudeShipCommandError ? cause.message : String(cause));
      return;
    }
    // The composer swaps this callback on every render, and the view can move to
    // another thread while the terminal opens: clear the draft of the thread
    // that asked, never the one shown when the open finishes.
    const clearDraft = composer.clearDraft;
    const { text: sentText, threadKey: askedFrom } = shown;
    const { showTerminal } = context;
    updateCard(cardId, { opening: true, error: null });
    const terminalId = context.allocateTerminalId();
    const result = await openTerminal({
      environmentId: context.environmentId,
      input: {
        threadId,
        terminalId,
        cwd,
        // No fallback folder: Claude must start in the thread's own checkout. When
        // its worktree is gone the open fails and says so, rather than running
        // /ship against the project root's branch.
        ...(context.worktreePath !== null ? { worktreePath: context.worktreePath } : {}),
        ...(context.providerInstanceId !== null
          ? { providerInstanceId: context.providerInstanceId }
          : {}),
        ...(context.env !== undefined ? { env: context.env } : {}),
        command,
      },
    });
    // Every answer below goes to the card that asked. One opened since, on this
    // thread or another, is left alone.
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) {
        updateCard(cardId, { opening: false });
        return;
      }
      const cause = squashAtomCommandFailure(result);
      setError(cause instanceof Error ? cause.message : "The terminal could not open.");
      return;
    }
    // A shell that could not start still answers, with its snapshot saying so.
    const snapshot = result.value;
    if (snapshot.status === "error" || snapshot.status === "exited") {
      setError(claudeShipLaunchFailure({ exitCode: snapshot.exitCode, output: snapshot.history }));
      return;
    }
    // Handed to the drawer at once, so moving to another thread or leaving the
    // view never strands the session. Only the draft waits for the start.
    showTerminal(threadTarget, terminalId);
    const launch: ClaudeShipLaunch = {
      environmentId: context.environmentId,
      threadId,
      terminalId,
      onStarted: () => {
        // A newer card on this thread took the draft again: the draft is that card's.
        const current = cardRef.current;
        if (current === null || current.id === cardId || current.threadKey !== askedFrom) {
          clearDraft?.(sentText);
        }
        setCard((open) => (open?.id === cardId ? null : open));
      },
      onFailed: setError,
    };
    setLaunches((current) => [...current, launch]);
  };

  const onSendAnyway = () => {
    if (shown === null) return;
    const sendAsWritten = sendAsWrittenRef.current;
    sendAsWrittenRef.current = null;
    closeCard();
    sendAsWritten?.();
  };

  const cardDialog =
    shown === null ? null : (
      <ClaudeShipDialog
        open
        onOpenChange={(next) => {
          if (!next && !shown.opening) closeCard();
        }}
        line={shown.line}
        plan={plan}
        opening={shown.opening}
        error={shown.error}
        onOpenTerminal={() => void onOpenTerminal()}
        onSendAnyway={onSendAnyway}
      />
    );

  const dialog = (
    <>
      {cardDialog}
      {launches.map((launch) => (
        <ClaudeShipLaunchWatcher
          key={`${launch.environmentId}:${launch.threadId}:${launch.terminalId}`}
          launch={launch}
          onDone={() => setLaunches((current) => current.filter((entry) => entry !== launch))}
        />
      ))}
    </>
  );

  return { intercept, composer, dialog };
}

interface ClaudeShipProjection {
  readonly thread: { readonly activeProviderThreadId: string | null };
  readonly providerThreads: ReadonlyArray<{
    readonly id: string;
    readonly driver: string;
    readonly providerInstanceId: string;
    readonly nativeThreadRef: { readonly nativeId: string | null } | null;
  }>;
}

/**
 * The thread's own Claude facts: its session (only when it belongs to the
 * selected Claude instance, whose sign-in folder holds the transcript), the
 * CLI version that instance reported and its configured program.
 */
export function claudeShipContextValues(input: {
  readonly projection: ClaudeShipProjection | null | undefined;
  readonly driverKind: string | null | undefined;
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly providerStatus: { readonly version: string | null } | null;
  readonly providerInstances: Readonly<Record<string, { readonly config?: unknown }>> | undefined;
  /**
   * The legacy `settings.providers` blob. The server builds the default Claude
   * instance from `providers.claudeAgent` when `providerInstances` has no
   * entry for it, so its program is read from there too.
   */
  readonly legacyProviders?: Readonly<Record<string, unknown>> | undefined;
  readonly platformOs: string | null;
}): Pick<
  ClaudeShipContext,
  "providerInstanceId" | "sessionId" | "cliVersion" | "binaryPath" | "platformOs"
> {
  const isClaude = input.driverKind === "claudeAgent";
  const projection = input.projection ?? null;
  const active =
    projection === null
      ? undefined
      : projection.providerThreads.find(
          (thread) => thread.id === projection.thread.activeProviderThreadId,
        );
  const sessionId =
    isClaude &&
    active !== undefined &&
    active.driver === "claudeAgent" &&
    active.providerInstanceId === input.providerInstanceId
      ? (active.nativeThreadRef?.nativeId ?? null)
      : null;
  const instanceId = input.providerInstanceId;
  const instances = input.providerInstances;
  const legacy = input.legacyProviders;
  const config =
    instanceId === null
      ? undefined
      : instances !== undefined && Object.hasOwn(instances, instanceId)
        ? instances[instanceId]?.config
        : instanceId === defaultInstanceIdForDriver(CLAUDE_DRIVER) &&
            legacy !== undefined &&
            Object.hasOwn(legacy, CLAUDE_DRIVER)
          ? legacy[CLAUDE_DRIVER]
          : undefined;
  const binaryPath =
    config !== null &&
    typeof config === "object" &&
    "binaryPath" in config &&
    typeof config.binaryPath === "string"
      ? config.binaryPath.trim()
      : "";
  return {
    providerInstanceId: isClaude ? input.providerInstanceId : null,
    sessionId,
    cliVersion: isClaude ? (input.providerStatus?.version ?? null) : null,
    binaryPath: binaryPath || "claude",
    platformOs: input.platformOs,
  };
}
