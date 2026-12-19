// @vitest-environment jsdom
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { evaluateLifecycleSummary } from "@specweave-studio/client-runtime/state/thread-status-engine";
import { RunId } from "@specweave-studio/contracts";

import { useLifecycleNow, type LifecycleTimestampSource } from "./useLifecycleNow";

describe("useLifecycleNow", () => {
  let root: Root;
  let container: HTMLDivElement;
  let observedNow = 0;

  function Probe({
    source,
  }: {
    source: LifecycleTimestampSource | ReadonlyArray<LifecycleTimestampSource> | null;
  }) {
    const value = useLifecycleNow(source);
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

  it("evaluates a mid-minute receipt as current on arrival and transitions promptly at validUntil", async () => {
    vi.setSystemTime(Date.parse("2026-12-19T11:00:10.000Z"));

    await act(async () => {
      root.render(<Probe source={[]} />);
    });
    expect(observedNow).toBe(Date.parse("2026-12-19T11:00:10.000Z"));

    // Receipt recorded at 11:00:23Z arrives at 11:00:24Z (mid-minute), expires at 11:00:40Z.
    vi.setSystemTime(Date.parse("2026-12-19T11:00:24.000Z"));
    const shell = {
      latestRun: {
        runId: RunId.make("run-mid-minute"),
        status: "completed" as const,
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
        kind: "code" as const,
        scope: "Mid-minute arrival test",
        reportedBy: "coordinator",
        obligationCount: 1,
        obligations: [
          {
            kind: "user_action" as const,
            reason: "Approve cutover",
            owner: "owner",
            nextEvent: "Approval",
            needsUserOutput: true,
          },
        ],
        goalObligationCount: 0,
        goalObligations: [],
        gates: {
          push: "verified" as const,
          merge: "verified" as const,
          deployment: "verified" as const,
          deliverable: "verified" as const,
          verification: "verified" as const,
        },
        pendingGates: [],
        scopedDeploymentExempt: false,
      },
    };

    await act(async () => {
      root.render(<Probe source={[shell]} />);
    });
    expect(observedNow).toBe(Date.parse("2026-12-19T11:00:24.000Z"));
    expect(evaluateLifecycleSummary(shell, observedNow)?.kind).toBe("needs_you");

    // Advance past validUntil (11:00:40Z) BEFORE the next minute boundary (11:01:00Z).
    await act(async () => {
      vi.advanceTimersByTime(16_100);
    });
    expect(observedNow).toBeGreaterThan(Date.parse("2026-12-19T11:00:40.000Z"));
    expect(evaluateLifecycleSummary(shell, observedNow)?.kind).toBe("expired");
  });
});
