// @vitest-environment jsdom
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@specweave-studio/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

let resolveOpen: ((value: { _tag: "Success"; value: unknown }) => void) | null = null;
const openTerminal = vi.fn(
  () =>
    new Promise<{ _tag: "Success"; value: unknown }>((resolve) => {
      resolveOpen = resolve;
    }),
);
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => openTerminal }));

let session: { status: string; exitCode: number | null; text: string } = {
  status: "running",
  exitCode: null,
  text: "",
};
const sessionListeners = new Set<() => void>();
function setSession(next: Partial<typeof session>) {
  act(() => {
    session = { ...session, ...next };
    for (const listener of sessionListeners) listener();
  });
}
const currentSession = () => session;
const attached = vi.fn();
vi.mock("../../state/terminalSessions", async () => {
  const { EMPTY_TERMINAL_SESSION_STATE } =
    await import("@specweave-studio/client-runtime/state/terminal");
  const { useSyncExternalStore } = await import("react");
  return {
    useAttachedTerminalSession: (input: { terminal: unknown }) => {
      const session = useSyncExternalStore(
        (listener) => {
          sessionListeners.add(listener);
          return () => sessionListeners.delete(listener);
        },
        () => currentSession(),
      );
      attached(input.terminal);
      return input.terminal === null
        ? EMPTY_TERMINAL_SESSION_STATE
        : {
            ...EMPTY_TERMINAL_SESSION_STATE,
            status: session.status,
            exitCode: session.exitCode,
            output: {
              ...EMPTY_TERMINAL_SESSION_STATE.output,
              chunks: session.text === "" ? [] : [{ startOffset: 0, data: session.text }],
            },
          };
    },
  };
});
const showTerminal = vi.fn();
let worktreePending = false;
let terminalCount = 0;
const started = {
  _tag: "Success" as const,
  value: { status: "running", exitCode: null, history: "" },
};

const { CLAUDE_SHIP_LAUNCH_LINE } = await import("./claudeShip.logic");
const { ClaudeShipLaunchHost } = await import("./claudeShipLaunches");
const { useClaudeShip } = await import("./useClaudeShip");

let host: HTMLDivElement;
let root: Root;
let hostRoot: Root;
let hook: ReturnType<typeof useClaudeShip>;

function Harness({ thread = "thread-a" }: { readonly thread?: string }) {
  hook = useClaudeShip({
    environmentId: "env" as EnvironmentId,
    threadId: thread as ThreadId,
    threadTarget: { environmentId: "env", threadId: thread } as unknown as ScopedThreadRef,
    cwd: `/work/${thread}`,
    fallbackCwd: "/work/project-root",
    worktreePath: null,
    providerInstanceId: null,
    sessionId: null,
    cliVersion: "2.1.331",
    binaryPath: "claude",
    platformOs: "darwin",
    runtimeMode: "auto",
    interactionMode: "default",
    hasTerminalWriteAccess: () => true,
    allocateTerminalId: () => `t-${++terminalCount}`,
    env: undefined,
    worktreePending,
    showTerminal,
  });
  return hook.dialog as ReactNode;
}

beforeEach(() => {
  vi.useFakeTimers();
  session = { status: "running", exitCode: null, text: "" };
  worktreePending = false;
  terminalCount = 0;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  hostRoot = createRoot(document.createElement("div"));
  act(() => hostRoot.render(<ClaudeShipLaunchHost />));
  act(() => root.render(<Harness />));
});

afterEach(() => {
  act(() => vi.advanceTimersByTime(60_000));
  act(() => root.unmount());
  act(() => hostRoot.unmount());
  host.remove();
  resolveOpen = null;
  openTerminal.mockClear();
  showTerminal.mockClear();
  attached.mockClear();
  vi.useRealTimers();
});

it("clears the draft of the thread that asked, not the one shown when the terminal opens", async () => {
  const clearThreadA = vi.fn();
  const clearThreadB = vi.fn();
  hook.composer.clearDraft = clearThreadA;
  act(() => {
    hook.intercept("/ship", vi.fn());
  });
  act(() =>
    document.querySelector<HTMLButtonElement>('[data-testid="claude-ship-open-terminal"]')?.click(),
  );
  expect(openTerminal).toHaveBeenCalledTimes(1);

  // The view moved to thread B while the open was in flight.
  hook.composer.clearDraft = clearThreadB;
  await act(async () => {
    resolveOpen?.(started);
  });
  expect(clearThreadA).not.toHaveBeenCalled();
  expect(showTerminal).toHaveBeenCalledTimes(1);
  setSession({ text: CLAUDE_SHIP_LAUNCH_LINE });
  act(() => vi.advanceTimersByTime(3_100));

  expect(clearThreadA).toHaveBeenCalledTimes(1);
  // The composer checks this text, so a newer draft typed meanwhile is kept.
  expect(clearThreadA).toHaveBeenCalledWith("/ship");
  expect(clearThreadB).not.toHaveBeenCalled();
});

it("drops a card left open when the view moves to another thread", () => {
  const sendAsWritten = vi.fn();
  act(() => {
    hook.intercept("/ship", sendAsWritten);
  });
  const dialog = () => document.querySelector('[data-testid="claude-ship-dialog"]');
  expect(dialog()).not.toBeNull();

  act(() => root.render(<Harness thread="thread-b" />));
  expect(dialog()).toBeNull();

  // Back on the first thread, the old card and its pending send are gone.
  act(() => root.render(<Harness thread="thread-a" />));
  expect(dialog()).toBeNull();
  expect(openTerminal).not.toHaveBeenCalled();
  expect(sendAsWritten).not.toHaveBeenCalled();
});

it("leaves a card opened on the next thread alone when the last thread's open finishes", async () => {
  hook.composer.clearDraft = vi.fn();
  act(() => {
    hook.intercept("/ship", vi.fn());
  });
  const openButton = () =>
    document.querySelector<HTMLButtonElement>('[data-testid="claude-ship-open-terminal"]');
  act(() => openButton()?.click());
  expect(openTerminal).toHaveBeenCalledTimes(1);

  act(() => root.render(<Harness thread="thread-b" />));
  act(() => {
    hook.intercept("/steward", vi.fn());
  });
  // Thread B's card is its own: not stuck in thread A's opening state.
  expect(openButton()?.disabled).toBe(false);

  await act(async () => {
    resolveOpen?.(started);
  });
  setSession({ text: CLAUDE_SHIP_LAUNCH_LINE });
  act(() => vi.advanceTimersByTime(3_100));
  expect(document.querySelector('[data-testid="claude-ship-dialog"]')).not.toBeNull();
  expect(openButton()?.disabled).toBe(false);
});

it("opens only in the thread's own folder, never the project root as a fallback", async () => {
  act(() => {
    hook.intercept("/ship", vi.fn());
  });
  act(() =>
    document.querySelector<HTMLButtonElement>('[data-testid="claude-ship-open-terminal"]')?.click(),
  );
  const request = (
    openTerminal.mock.calls[0] as unknown as [{ input: Record<string, unknown> }]
  )[0];
  expect(request.input.cwd).toBe("/work/thread-a");
  expect(request.input).not.toHaveProperty("fallbackCwd");
  await act(async () => {
    resolveOpen?.(started);
  });
});

const openButton = () =>
  document.querySelector<HTMLButtonElement>('[data-testid="claude-ship-open-terminal"]');
const alertText = () => document.querySelector('[role="alert"]')?.textContent ?? null;

async function startLaunch(clearDraft: () => void) {
  hook.composer.clearDraft = clearDraft;
  act(() => {
    hook.intercept("/ship", vi.fn());
  });
  act(() => openButton()?.click());
  expect(showTerminal).not.toHaveBeenCalled();
  await act(async () => {
    resolveOpen?.(started);
  });
}

it("shows the tab once open and clears the draft only once Claude Code stayed up", async () => {
  const clearDraft = vi.fn();
  await startLaunch(clearDraft);
  expect(showTerminal).toHaveBeenCalledTimes(1);
  // Watched without a folder: such an attach never starts a shell.
  expect(attached).toHaveBeenLastCalledWith({ threadId: "thread-a", terminalId: "t-1" });
  setSession({ text: `banner\r\n${CLAUDE_SHIP_LAUNCH_LINE}\r\n` });
  act(() => vi.advanceTimersByTime(2_900));
  expect(clearDraft).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(200));
  expect(clearDraft).toHaveBeenCalledWith("/ship");
  expect(openButton()).toBeNull();
});

it("keeps the draft when a slow profile prints a banner and the program is missing", async () => {
  const clearDraft = vi.fn();
  await startLaunch(clearDraft);
  setSession({ text: "Welcome\r\n" });
  act(() => vi.advanceTimersByTime(10_000));
  expect(clearDraft).not.toHaveBeenCalled();
  setSession({
    status: "exited",
    exitCode: 127,
    text: "Welcome\r\n\u001b[31mclaude: program not found\u001b[0m\r\n",
  });
  act(() => vi.advanceTimersByTime(40_000));
  expect(clearDraft).not.toHaveBeenCalled();
  expect(alertText()).toContain("exit code 127");
  expect(alertText()).toContain("claude: program not found");
  expect(alertText()).not.toContain("\u001b");
  expect(openButton()?.disabled).toBe(false);
});

it("frees the card and keeps the draft when the start is never confirmed", async () => {
  const clearDraft = vi.fn();
  await startLaunch(clearDraft);
  act(() => vi.advanceTimersByTime(30_100));
  expect(clearDraft).not.toHaveBeenCalled();
  expect(alertText()).toContain("has not started yet");
  expect(openButton()?.disabled).toBe(false);
});

it("keeps each thread's tab when a second launch starts before the first settled", async () => {
  await startLaunch(vi.fn());
  act(() => root.render(<Harness thread="thread-b" />));
  hook.composer.clearDraft = vi.fn();
  act(() => {
    hook.intercept("/steward", vi.fn());
  });
  act(() => openButton()?.click());
  await act(async () => {
    resolveOpen?.(started);
  });
  expect(showTerminal.mock.calls.map(([target]) => target.threadId)).toEqual([
    "thread-a",
    "thread-b",
  ]);
});

it("keeps the draft when the open answers with a failed terminal", async () => {
  const clearDraft = vi.fn();
  hook.composer.clearDraft = clearDraft;
  act(() => {
    hook.intercept("/ship", vi.fn());
  });
  act(() => openButton()?.click());
  await act(async () => {
    resolveOpen?.({
      _tag: "Success",
      value: { status: "error", exitCode: null, history: "spawn failed" },
    });
  });
  act(() => vi.advanceTimersByTime(20_000));
  expect(clearDraft).not.toHaveBeenCalled();
  expect(showTerminal).not.toHaveBeenCalled();
  expect(alertText()).toContain("spawn failed");
});

it("does not open while the selected worktree does not exist", () => {
  worktreePending = true;
  act(() => root.render(<Harness />));
  act(() => {
    hook.intercept("/ship", vi.fn());
  });
  act(() => openButton()?.click());
  expect(openTerminal).not.toHaveBeenCalled();
  expect(alertText()).toContain("worktree does not exist yet");
});

it("keeps a launch of one thread apart from another's that answered first", async () => {
  const clearA = vi.fn();
  const clearB = vi.fn();
  hook.composer.clearDraft = clearA;
  act(() => {
    hook.intercept("/ship", vi.fn());
  });
  act(() => openButton()?.click());
  const resolveA = resolveOpen;

  act(() => root.render(<Harness thread="thread-b" />));
  hook.composer.clearDraft = clearB;
  act(() => {
    hook.intercept("/steward", vi.fn());
  });
  act(() => openButton()?.click());
  await act(async () => {
    resolveOpen?.(started);
  });
  await act(async () => {
    resolveA?.(started);
  });
  setSession({ text: CLAUDE_SHIP_LAUNCH_LINE });
  act(() => vi.advanceTimersByTime(3_100));
  expect(clearA).toHaveBeenCalledWith("/ship");
  expect(clearB).toHaveBeenCalledWith("/steward");
  expect(openButton()).toBeNull();
});

it("leaves a newer card and its draft on the same thread alone", async () => {
  const clearDraft = vi.fn();
  await startLaunch(clearDraft);
  act(() => root.render(<Harness thread="thread-b" />));
  act(() => root.render(<Harness />));
  act(() => {
    hook.intercept("/steward", vi.fn());
  });
  setSession({ text: CLAUDE_SHIP_LAUNCH_LINE });
  act(() => vi.advanceTimersByTime(3_100));
  expect(clearDraft).not.toHaveBeenCalled();
  expect(openButton()?.disabled).toBe(false);
  expect(document.querySelector('[data-testid="claude-ship-line"]')?.textContent).toBe("/steward");
});

it("clears the draft of a chat left while Claude Code was starting", async () => {
  const clearDraft = vi.fn();
  await startLaunch(clearDraft);
  act(() => root.render(null));
  setSession({ text: CLAUDE_SHIP_LAUNCH_LINE });
  act(() => vi.advanceTimersByTime(3_100));
  expect(clearDraft).toHaveBeenCalledWith("/ship");
});
