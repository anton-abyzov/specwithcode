// @vitest-environment jsdom
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { RunId, ThreadId } from "@specweave-studio/contracts";

import { makeThreadShellFixture } from "../../test-fixtures";
import {
  buildThreadListV2Items,
  buildThreadListV2ListItems,
  threadListV2ListItemsAreEqual,
  type ThreadListV2ThreadListItem,
} from "./threadListV2";
import {
  useMobileLifecycleNow,
  type MobileLifecycleTimestampSource,
} from "./useMobileLifecycleNow";

describe("useMobileLifecycleNow", () => {
  let root: Root;
  let container: HTMLDivElement;
  let observedNow = 0;

  function Probe({
    threads,
    nowMinute,
  }: {
    readonly threads: ReadonlyArray<MobileLifecycleTimestampSource>;
    readonly nowMinute: string;
  }) {
    const value = useMobileLifecycleNow(threads, nowMinute);
    useLayoutEffect(() => {
      observedNow = value;
    });
    return null;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    observedNow = 0;
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("evaluates a mid-minute receipt as live on arrival and invalidates recycled rows at validUntil", async () => {
    vi.setSystemTime(Date.parse("2026-12-19T11:00:10.000Z"));
    const nowMinute = "2026-12-19T11:00";

    await act(async () => {
      root.render(<Probe threads={[]} nowMinute={nowMinute} />);
    });
    expect(observedNow).toBe(Date.parse("2026-12-19T11:00:10.000Z"));

    // Receipt recorded at 11:00:23Z arrives at 11:00:24Z while nowMinute is still 11:00,
    // and expires at 11:00:40Z (still inside the same minute).
    vi.setSystemTime(Date.parse("2026-12-19T11:00:24.000Z"));
    const thread = makeThreadShellFixture({
      id: ThreadId.make("mobile-mid-minute"),
      title: "Approve production cutover",
      latestRun: {
        runId: RunId.make("run-mid-minute"),
        status: "completed",
        requestedAt: "2026-12-19T10:59:00.000Z",
        startedAt: "2026-12-19T10:59:00.000Z",
        completedAt: "2026-12-19T11:00:20.000Z",
        assistantMessageId: null,
      },
      lifecycleSummary: {
        threadLifecycleRevision: "rev-1",
        runId: "run-mid-minute",
        acceptanceRevision: "rev-1",
        requestedAt: "2026-12-19T10:59:00.000Z",
        recordedAt: "2026-12-19T11:00:23.000Z",
        validUntil: "2026-12-19T11:00:40.000Z",
        kind: "code",
        scope: "Mid-minute cutover approval",
        reportedBy: "coordinator",
        obligationCount: 1,
        obligations: [
          {
            kind: "user_action",
            reason: "Approve cutover",
            owner: "owner",
            nextEvent: "Approval",
            needsUserOutput: true,
          },
        ],
        goalObligationCount: 0,
        goalObligations: [],
        gates: {
          push: "verified",
          merge: "verified",
          deployment: "verified",
          deliverable: "verified",
          verification: "verified",
        },
        pendingGates: [],
        scopedDeploymentExempt: false,
      },
    });

    await act(async () => {
      root.render(<Probe threads={[thread]} nowMinute={nowMinute} />);
    });
    expect(observedNow).toBe(Date.parse("2026-12-19T11:00:24.000Z"));

    const buildEntry = (lifecycleNowMs: number): ThreadListV2ThreadListItem => {
      const layout = buildThreadListV2Items({
        threads: [thread],
        allThreads: [thread],
        environmentId: null,
        searchQuery: "",
        now: new Date(lifecycleNowMs).toISOString(),
      });
      const list = buildThreadListV2ListItems({
        items: layout.items,
        pendingTasks: [],
        snoozeLabelNow: `${nowMinute}:00.000Z`,
        lifecycleNowMs,
      });
      return list.find((entry): entry is ThreadListV2ThreadListItem => entry.type === "v2-thread")!;
    };

    const onArrival = buildEntry(observedNow);
    expect(onArrival.status).toBe("input");
    expect(onArrival.statusDetail).toContain("Approve cutover");
    expect(onArrival.statusDetail).toContain("owner");
    expect(onArrival.statusDetail).toContain("Approval");
    expect(onArrival.statusDetail).not.toContain("Delivery evidence expired");

    // Advance past validUntil (11:00:40Z) BEFORE the next minute boundary (11:01:00Z).
    await act(async () => {
      vi.advanceTimersByTime(16_100);
    });
    expect(observedNow).toBeGreaterThan(Date.parse("2026-12-19T11:00:40.000Z"));

    const afterExpiry = buildEntry(observedNow);
    expect(afterExpiry.status).toBe("unknown");
    expect(afterExpiry.statusDetail).toContain("Delivery evidence expired");
    expect(threadListV2ListItemsAreEqual(onArrival, afterExpiry)).toBe(false);
  });
});
