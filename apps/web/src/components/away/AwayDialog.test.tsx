// @vitest-environment jsdom
import type {
  AwayAccessRequestRecord,
  AwayPlan,
  AwaySession,
  EnvironmentId,
} from "@specweave-studio/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { pendingAccessRequests } from "./awayAccessRequests.logic";
import { AwayDialogView, type AwayDialogViewProps } from "./AwayDialog";
import { canRequestAccess } from "./awayDialog.logic";

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

const M4 = "env-m4" as EnvironmentId;
const MINI = "env-ministorm" as EnvironmentId;

const plan: AwayPlan = {
  targetEnvironmentId: MINI,
  targetLabel: "Ministorm",
  items: [
    {
      kind: "thread",
      id: "t1",
      title: "Fix the build",
      action: "move",
      reason: "Moves to Ministorm.",
    },
    {
      kind: "thread",
      id: "t2",
      title: "Write docs",
      action: "handoff-ready",
      reason: "Ministorm: no .env.local",
    },
    {
      kind: "routine",
      id: "r1",
      title: "Deploy hook",
      action: "pause",
      reason: "Its URL belongs to this machine, so it pauses here while you are away.",
    },
    { kind: "coordinator", id: "p1", title: "Insta", action: "move", reason: "Hands over." },
  ],
  missingGrants: [
    {
      kind: "routines",
      machineEnvironmentId: MINI,
      machineLabel: "Ministorm",
      detail: "Ministorm does not let M4's coordinator manage routines.",
      fix: "On Ministorm, turn on Routines for M4 in Settings > Machines > Who can run work here.",
    },
  ],
  ready: false,
  checkedAt: "2026-11-09T10:00:00.000Z",
};

const props = (patch: Partial<AwayDialogViewProps> = {}): AwayDialogViewProps => ({
  intent: "away",
  destinations: [{ environmentId: MINI, label: "Ministorm", state: "reachable" }],
  target: MINI,
  onTarget: vi.fn(),
  plan,
  checking: false,
  error: null,
  requesting: false,
  request: null,
  requestError: null,
  onRequestAccess: vi.fn(),
  onRecheck: vi.fn(),
  onClose: vi.fn(),
  onLeave: vi.fn(),
  ...patch,
});

const button = (text: string) =>
  [...document.querySelectorAll("button")].find((item) => item.textContent === text);

it("confirms before leaving, then leaves on the second press", async () => {
  const onLeave = vi.fn();
  const onConfirmLeave = vi.fn();
  await act(async () => root.render(<AwayDialogView {...props({ onLeave, onConfirmLeave })} />));
  await act(async () => button("Leave")?.click());
  expect(onLeave).toHaveBeenCalledOnce();
  expect(onConfirmLeave).not.toHaveBeenCalled();
  await act(async () =>
    root.render(<AwayDialogView {...props({ onLeave, onConfirmLeave, confirming: true })} />),
  );
  expect(document.querySelector('[data-testid="away-confirm"]')?.textContent).toContain(
    "go to Ministorm now",
  );
  await act(async () => button("Leave for Ministorm")?.click());
  expect(onConfirmLeave).toHaveBeenCalledOnce();
});

it("shows the summary after leaving, with Open on links, and offers Bring back", async () => {
  const onOpenThread = vi.fn();
  const onBringBack = vi.fn();
  const session: AwaySession = {
    sessionId: "s1",
    targetEnvironmentId: MINI,
    targetLabel: "Ministorm",
    trigger: "manual",
    coordinatorScope: "live",
    startedAt: "2026-11-09T10:00:00.000Z",
    finishedAt: "2026-11-09T10:01:00.000Z",
    stage: "done",
    bringBackStartedAt: null,
    broughtBackAt: null,
    items: [
      {
        kind: "thread",
        id: "t1",
        title: "Fix the build",
        outcome: "moved",
        detail: "Its queued message went too.",
        targetId: "t1-mini",
      },
      {
        kind: "thread",
        id: "t2",
        title: "Write docs",
        outcome: "handoff-ready",
        detail: "Ministorm: no .env.local",
      },
      {
        kind: "routine",
        id: "r1",
        title: "Deploy hook",
        outcome: "paused",
        detail: "Its URL belongs to this machine, so it is paused here until you are back.",
      },
    ],
  };
  await act(async () =>
    root.render(
      <AwayDialogView
        {...props({ session, selfEnvironmentId: M4, selfLabel: "M4", onOpenThread, onBringBack })}
      />,
    ),
  );
  await act(async () => button("Open on Ministorm")?.click());
  expect(onOpenThread).toHaveBeenCalledWith("t1-mini", MINI);
  await act(async () => button("Bring back")?.click());
  expect(onBringBack).toHaveBeenCalledOnce();
});

it("sends every missing item with one Request access button, then waits", async () => {
  const onRequestAccess = vi.fn();
  await act(async () => root.render(<AwayDialogView {...props({ onRequestAccess })} />));
  await act(async () => button("Request access")?.click());
  expect(onRequestAccess).toHaveBeenCalledOnce();

  await act(async () =>
    root.render(
      <AwayDialogView
        {...props({ request: { requestId: "r", status: "sent", detail: "Sent." } })}
      />,
    ),
  );
  expect(button("Request sent")?.disabled).toBe(true);
  expect(document.body.textContent).toContain("Waiting for approval on Ministorm.");
});

it("groups, counts and words the plan", () => {
  expect(canRequestAccess(plan)).toBe(true);
  expect(
    canRequestAccess({
      ...plan,
      missingGrants: [{ ...plan.missingGrants[0]!, machineEnvironmentId: M4 }],
    }),
  ).toBe(false);
});

it("lists pending access requests and what approving changes", () => {
  const request: AwayAccessRequestRecord = {
    requestId: "r1",
    fromEnvironmentId: M4,
    fromLabel: "M4",
    missing: [
      plan.missingGrants[0]!,
      { ...plan.missingGrants[0]!, kind: "secret-file", detail: "no .env.local" },
    ],
    changes: { routines: true },
    status: "pending",
    createdAt: "2026-11-09T10:00:00.000Z",
    decidedAt: null,
    detail: null,
  };
  expect(
    pendingAccessRequests([request, { ...request, requestId: "r0", status: "approved" }]),
  ).toEqual([request]);
});
