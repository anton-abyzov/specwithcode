import type { RelayAgentActivityState } from "@specweave-studio/contracts/relay";
import { describe, expect, it } from "@effect/vitest";

import { isWaitingOnPerson, notificationCollapseId, waitingCount } from "./notificationBadge.ts";
import { makeApnsDeliveryJobPayload } from "./apnsDeliveryJobs.ts";

const now = Date.parse("2026-12-06T12:00:00.000Z");

function row(
  threadId: string,
  phase: RelayAgentActivityState["phase"],
  overrides: Partial<RelayAgentActivityState> = {},
): RelayAgentActivityState {
  return {
    environmentId: "env" as RelayAgentActivityState["environmentId"],
    threadId: threadId as RelayAgentActivityState["threadId"],
    projectTitle: "Project",
    threadTitle: "Thread",
    modelTitle: "model",
    phase,
    headline: "Headline",
    updatedAt: "2026-12-06T11:59:00.000Z",
    deepLink: "/",
    ...overrides,
  };
}

describe("notificationCollapseId", () => {
  it("stays within the 64-byte APNs limit for any id length", () => {
    const longThread = `thread:delegated-task:command%3Amcp%3A${"a".repeat(400)}`;
    const id = notificationCollapseId("environment-".repeat(20), longThread);
    expect(new TextEncoder().encode(id).length).toBeLessThanOrEqual(64);
    expect(id).toMatch(/^t-[0-9a-f]{16}$/);
  });

  it("is stable for one thread and differs between threads and machines", () => {
    expect(notificationCollapseId("env", "thread")).toBe(notificationCollapseId("env", "thread"));
    expect(notificationCollapseId("env", "thread")).not.toBe(
      notificationCollapseId("env", "thread-2"),
    );
    expect(notificationCollapseId("env", "thread")).not.toBe(
      notificationCollapseId("env-2", "thread"),
    );
  });
});

describe("waitingCount", () => {
  it("counts approvals and questions only, each thread once", () => {
    const states = [
      row("a", "waiting_for_approval"),
      row("a", "waiting_for_approval"),
      row("b", "waiting_for_input"),
      row("b", "waiting_for_input", { environmentId: "env-2" as never }),
      row("c", "completed"),
      row("d", "failed"),
      row("e", "running"),
      row("f", "stale"),
    ];
    expect(waitingCount(states, now)).toBe(3);
  });

  it("leaves out quiet and expired rows", () => {
    expect(
      waitingCount(
        [
          row("quiet", "waiting_for_input", { quiet: true }),
          row("old", "waiting_for_approval", { updatedAt: "2026-12-01T00:00:00.000Z" }),
        ],
        now,
      ),
    ).toBe(0);
  });

  it("treats a missing row as not waiting", () => {
    expect(isWaitingOnPerson(null, now)).toBe(false);
  });
});

describe("badge-only jobs", () => {
  it("keep older alert jobs' payload unchanged when the flag is absent", () => {
    const payload = makeApnsDeliveryJobPayload({
      kind: "push_notification",
      userId: "user",
      deviceId: "device",
      token: "token",
      aggregate: null,
      notification: {
        title: "Thread",
        body: "Done: Project",
        environmentId: "env",
        threadId: "thread",
        deepLink: "/",
      },
      createdAt: "1970-01-01T00:00:00.000Z",
      expiresAt: "1970-01-01T00:10:00.000Z",
      jobId: "job",
    });
    expect(payload.notification).not.toHaveProperty("badgeOnly");
  });
});
