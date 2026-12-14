// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { ProjectArtifactApp } from "./projectArtifacts";
import {
  ARTIFACT_APPS_CHANGED_EVENT,
  ARTIFACT_APPS_FOCUS_REFRESH_MS,
  resetInstalledArtifactAppsStoreForTests,
  useInstalledArtifactApps,
} from "./useInstalledArtifactApps";

const makeApp = (installId: string, title: string): ProjectArtifactApp => ({
  installId,
  name: `${title}.app`,
  environmentId: "env-1",
  threadId: "thread-1",
  attachmentId: "att-1",
  title,
  installedAt: "2026-12-14T12:00:00.000Z",
});

describe("useInstalledArtifactApps", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T12:00:00.000Z"));
    resetInstalledArtifactAppsStoreForTests();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    resetInstalledArtifactAppsStoreForTests();
    delete (window as { desktopBridge?: unknown }).desktopBridge;
    container.remove();
    vi.useRealTimers();
  });

  it("shares one IPC call and one throttled focus listener across 20 mounts with zero redundant re-renders", async () => {
    let payload: ReadonlyArray<ProjectArtifactApp> = [makeApp("app-1", "Dashboard")];
    const listArtifactApps = vi.fn(async () => payload.map((item) => ({ ...item })));
    (window as { desktopBridge?: unknown }).desktopBridge = { listArtifactApps };

    let renderCount = 0;
    let latestObserved: ReadonlyArray<ProjectArtifactApp> = [];
    function Consumer() {
      renderCount += 1;
      latestObserved = useInstalledArtifactApps();
      return null;
    }

    const root = createRoot(container);
    await act(async () => {
      root.render(
        <>
          {Array.from({ length: 20 }, (_, i) => (
            <Consumer key={i} />
          ))}
        </>,
      );
      await Promise.resolve();
    });

    // 20 consumers mounted simultaneously -> exactly 1 IPC call.
    expect(listArtifactApps).toHaveBeenCalledTimes(1);
    expect(latestObserved).toHaveLength(1);
    const rendersAfterInitialLoad = renderCount;

    // Rapid Cmd-Tab focus events within the 5s throttle window -> 0 extra IPC calls.
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(listArtifactApps).toHaveBeenCalledTimes(1);
    expect(renderCount).toBe(rendersAfterInitialLoad);

    // After throttle expires, a focus refresh with structurally identical apps triggers
    // 1 shared IPC call and 0 React re-renders.
    vi.advanceTimersByTime(ARTIFACT_APPS_FOCUS_REFRESH_MS + 10);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(listArtifactApps).toHaveBeenCalledTimes(2);
    expect(renderCount).toBe(rendersAfterInitialLoad);

    // Explicit change event bypasses throttle and updates all consumers when data changes.
    payload = [makeApp("app-1", "Dashboard"), makeApp("app-2", "Metrics")];
    await act(async () => {
      window.dispatchEvent(new Event(ARTIFACT_APPS_CHANGED_EVENT));
      await Promise.resolve();
    });
    expect(listArtifactApps).toHaveBeenCalledTimes(3);
    expect(latestObserved).toHaveLength(2);
    expect(renderCount).toBeGreaterThan(rendersAfterInitialLoad);

    // Unmounting detaches the single shared focus listener cleanly.
    await act(async () => {
      root.unmount();
    });
    vi.advanceTimersByTime(ARTIFACT_APPS_FOCUS_REFRESH_MS + 10);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(listArtifactApps).toHaveBeenCalledTimes(3);
  });

  it("coalesces forced change events during an in-flight IPC into one trailing refresh", async () => {
    let resolveFirst!: (apps: ReadonlyArray<ProjectArtifactApp>) => void;
    const firstPromise = new Promise<ReadonlyArray<ProjectArtifactApp>>((resolve) => {
      resolveFirst = resolve;
    });
    const installedApp = makeApp("app-new", "Newly Installed");
    const listArtifactApps = vi
      .fn<() => Promise<ReadonlyArray<ProjectArtifactApp>>>()
      .mockReturnValueOnce(firstPromise)
      .mockResolvedValueOnce([installedApp]);
    (window as { desktopBridge?: unknown }).desktopBridge = { listArtifactApps };

    let latestObserved: ReadonlyArray<ProjectArtifactApp> = [];
    function Consumer() {
      latestObserved = useInstalledArtifactApps();
      return null;
    }

    const root = createRoot(container);
    await act(async () => {
      root.render(<Consumer />);
    });
    expect(listArtifactApps).toHaveBeenCalledTimes(1);

    // Multiple install events arrive while the initial IPC is still in flight.
    await act(async () => {
      window.dispatchEvent(new Event(ARTIFACT_APPS_CHANGED_EVENT));
      window.dispatchEvent(new Event(ARTIFACT_APPS_CHANGED_EVENT));
    });
    expect(listArtifactApps).toHaveBeenCalledTimes(1);

    // When the first IPC settles with the old empty list, one trailing refresh fires and publishes the new app.
    await act(async () => {
      resolveFirst([]);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(listArtifactApps).toHaveBeenCalledTimes(2);
    expect(latestObserved).toEqual([installedApp]);

    await act(async () => {
      root.unmount();
    });
  });
});
