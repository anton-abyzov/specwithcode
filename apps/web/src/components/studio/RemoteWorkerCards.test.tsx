// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, ProjectId, ThreadId } from "@specweave-studio/contracts";
import type { StudioFleetRemoteWorker } from "@specweave-studio/contracts/studioFleet";

vi.mock("./shell/Tip", () => ({
  Tip: ({ children }: { children: React.ReactNode }) => children,
}));
const state = vi.hoisted(() => ({
  bootstrapped: true,
  checking: false,
  canOperate: true,
  workers: [] as StudioFleetRemoteWorker[],
  shells: [] as { environmentId: string; id: string }[],
  dismissed: [] as Array<{ environmentId: string; projectId: string; id: string }>,
}));
vi.mock("../../studio/fleet", () => ({
  useProjectRemoteWorkers: () => ({ workers: state.workers }),
  dismissStudioRemoteWorker: async (environmentId: string, projectId: string, id: string) => {
    state.dismissed.push({ environmentId, projectId, id });
    return { id, dismissed: true };
  },
}));
vi.mock("../../state/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/session")>()),
  useEnvironmentScope: () => state.canOperate,
}));
vi.mock("../../state/entities", () => ({
  useThreadShells: () => state.shells,
  useAllEnvironmentShellsBootstrapped: () => state.bootstrapped,
}));
vi.mock("../../hooks/useOpenThread", () => ({ useOpenThread: () => ({}) }));
vi.mock("../../studio/machineChecking", () => ({
  useMachineStillChecking: () => () => state.checking,
}));

import { RemoteWorkerCard, RemoteWorkerCardList, RemoteWorkerCards } from "./RemoteWorkerCards";

const worker: StudioFleetRemoteWorker = {
  id: "rwt:1",
  machineId: "m1",
  machineLabel: "M1",
  environmentId: EnvironmentId.make("env-m1"),
  callerThreadId: ThreadId.make("coordinator"),
  remoteThreadId: ThreadId.make("b-thread"),
  threadRef: "studio://thread/env-m1/b-thread",
  title: "Fix CI",
  state: "idle",
  lastStatus: "completed",
  reachable: true,
  updatedAt: "2026-10-12T00:00:00.000Z",
};

const pausedWorker: StudioFleetRemoteWorker = {
  ...worker,
  id: "rwt:paused-1",
  state: "paused_auth",
  lastStatus: null,
};

describe("remote worker card", () => {
  it("the list says Checking while that machine connects or its threads still load", () => {
    const list = () => renderToStaticMarkup(<RemoteWorkerCardList workers={[worker]} />);
    expect(list()).toContain("Connect M1 in Settings &gt; Machines");
    state.checking = true;
    try {
      expect(list()).toContain("Checking M1…");
    } finally {
      state.checking = false;
    }
    state.bootstrapped = false;
    try {
      expect(list()).toContain("Checking M1…");
      expect(list()).not.toContain("Settings &gt; Machines");
    } finally {
      state.bootstrapped = true;
    }
  });

  it("offers Open, not Connect, for a finished worker whose archived thread is not listed", () => {
    // m4 is connected (its other threads loaded) but the worker's thread was archived there.
    state.shells = [{ environmentId: "env-m1", id: "another-thread" }];
    try {
      const html = renderToStaticMarkup(<RemoteWorkerCardList workers={[worker]} />);
      expect(html).toContain("Open on M1");
      expect(html).not.toContain("Settings &gt; Machines");
    } finally {
      state.shells = [];
    }
  });

  it("asks no one to connect a machine for a start it never confirmed: there is no thread yet", () => {
    const unconfirmed: StudioFleetRemoteWorker = {
      ...worker,
      state: "launch_unknown",
      lastStatus: null,
      remoteThreadId: null,
      threadRef: null,
    };
    const html = renderToStaticMarkup(<RemoteWorkerCard worker={unconfirmed} onOpen={null} />);
    expect(html).toContain("M1 didn&#x27;t confirm the start; checking again");
    expect(html).not.toContain("Settings &gt; Machines");
    expect(html).toContain('aria-label="Thread Fix CI on M1, M1 didn&#x27;t confirm the start');
  });

  it("gates Stop following on paused_auth state and operate permission, and requires confirmation", async () => {
    state.workers = [pausedWorker];
    state.dismissed = [];
    state.canOperate = false;
    try {
      // UI gate: hidden when session lacks operate scope.
      const readOnlyHtml = renderToStaticMarkup(
        <RemoteWorkerCards
          environmentId={EnvironmentId.make("env-m5")}
          projectId={ProjectId.make("project-1")}
        />,
      );
      expect(readOnlyHtml).not.toContain("Stop following");

      // Never shown for non-paused_auth workers even when onDismiss is provided.
      const idleHtml = renderToStaticMarkup(
        <RemoteWorkerCardList workers={[worker]} onDismiss={() => undefined} />,
      );
      expect(idleHtml).not.toContain("Stop following");

      // Interactive 2-step confirmation when operate scope is granted.
      state.canOperate = true;
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(
            <RemoteWorkerCards
              environmentId={EnvironmentId.make("env-m5")}
              projectId={ProjectId.make("project-1")}
            />,
          );
        });
        const stopFollowing = container.querySelector<HTMLButtonElement>(
          '[data-action="dismiss-remote-worker"]',
        );
        expect(stopFollowing?.textContent).toBe("Stop following");

        // First click reveals inline confirmation; does not dismiss yet.
        await act(async () => {
          stopFollowing?.click();
        });
        expect(container.textContent).toContain("Won't notify coordinator");
        expect(state.dismissed).toEqual([]);

        // Cancel returns to initial state without calling dismiss.
        await act(async () => {
          container
            .querySelector<HTMLButtonElement>('[data-action="cancel-dismiss-remote-worker"]')
            ?.click();
        });
        expect(container.textContent).not.toContain("Won't notify coordinator");
        expect(state.dismissed).toEqual([]);

        // Confirm invokes dismissStudioRemoteWorker once with the worker id.
        await act(async () => {
          container
            .querySelector<HTMLButtonElement>('[data-action="dismiss-remote-worker"]')
            ?.click();
        });
        await act(async () => {
          container
            .querySelector<HTMLButtonElement>('[data-action="confirm-dismiss-remote-worker"]')
            ?.click();
        });
        expect(state.dismissed).toEqual([
          { environmentId: "env-m5", projectId: "project-1", id: "rwt:paused-1" },
        ]);
      } finally {
        await act(async () => {
          root.unmount();
        });
        container.remove();
      }
    } finally {
      state.workers = [];
      state.canOperate = true;
    }
  });
});
