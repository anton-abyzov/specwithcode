import type { OrchestrationV2ThreadProjection } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { threadAllowsProviderSwitch } from "./thread-provider-switching";

const startedThread = {
  latestRun: { id: "run-1" },
  latestUserMessageAt: "2026-06-01T00:00:00.000Z",
  runtime: { status: "idle" },
} as never;

const unstartedThread = {
  latestRun: null,
  latestUserMessageAt: null,
  runtime: null,
} as never;

function projectionWithSession(supportsProviderSwitchingViaHandoff: boolean) {
  return {
    thread: { id: "thread", activeProviderThreadId: "provider-thread" },
    runs: [],
    providerThreads: [
      { id: "provider-thread", appThreadId: "thread", providerSessionId: "provider-session" },
    ],
    providerSessions: [
      {
        id: "provider-session",
        status: "running",
        capabilities: { sessions: { supportsProviderSwitchingViaHandoff } },
      },
    ],
  } as unknown as OrchestrationV2ThreadProjection;
}

describe("threadAllowsProviderSwitch", () => {
  it("keeps a started thread on its provider when the session cannot hand off", () => {
    expect(
      threadAllowsProviderSwitch({
        thread: startedThread,
        projection: projectionWithSession(false),
      }),
    ).toBe(false);
  });

  it("leaves a thread that never ran a turn unbound", () => {
    expect(threadAllowsProviderSwitch({ thread: unstartedThread, projection: null })).toBe(true);
  });

  it("allows an imported thread to hand off before opening a provider session", () => {
    expect(
      threadAllowsProviderSwitch({
        thread: startedThread,
        projection: {
          thread: { id: "thread", activeProviderThreadId: null, historyOrigin: "v1_import" },
          runs: [],
          providerThreads: [],
          providerSessions: [],
        } as unknown as OrchestrationV2ThreadProjection,
      }),
    ).toBe(true);
  });

  it("keeps a preparing turn bound before its provider session appears", () => {
    expect(
      threadAllowsProviderSwitch({
        thread: startedThread,
        projection: {
          thread: { id: "thread", activeProviderThreadId: null, historyOrigin: "v1_import" },
          runs: [{ status: "preparing", providerThreadId: "provider-thread" }],
          providerThreads: [],
          providerSessions: [],
        } as unknown as OrchestrationV2ThreadProjection,
      }),
    ).toBe(false);
  });

  it("keeps a started thread bound until its projection resolves a session", () => {
    expect(threadAllowsProviderSwitch({ thread: startedThread, projection: null })).toBe(false);
  });

  it("allows switching providers on an idle thread after a detached cross-provider turn", () => {
    expect(
      threadAllowsProviderSwitch({
        thread: startedThread,
        projection: {
          thread: {
            id: "thread",
            activeProviderThreadId: "codex-thread",
            modelSelection: { instanceId: "claudeAgent", model: "claude-opus-5-5" },
          },
          runs: [
            { id: "run-1", status: "completed", providerInstanceId: "claudeAgent" },
            { id: "run-2", status: "completed", providerInstanceId: "codex" },
          ],
          providerThreads: [
            {
              id: "claude-thread",
              appThreadId: "thread",
              providerInstanceId: "claudeAgent",
              providerSessionId: "claude-session",
              nativeThreadRef: { driver: "claudeAgent", nativeId: "s-1", strength: "strong" },
            },
            {
              id: "codex-thread",
              appThreadId: "thread",
              providerInstanceId: "codex",
              providerSessionId: "codex-shared-detached",
              nativeThreadRef: { driver: "codex", nativeId: "c-2", strength: "strong" },
            },
          ],
          providerSessions: [],
        } as unknown as OrchestrationV2ThreadProjection,
      }),
    ).toBe(true);
  });
});
