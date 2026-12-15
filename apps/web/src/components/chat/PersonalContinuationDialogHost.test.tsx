// @vitest-environment jsdom
import { createHash, webcrypto } from "node:crypto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  WS_METHODS,
  type PersonalContinuationPrepareInput,
} from "@specweave-studio/contracts";

const fixture = vi.hoisted(() => ({
  call: vi.fn(),
  navigate: vi.fn(),
  read: vi.fn(),
  copy: vi.fn(),
  toast: vi.fn(),
  shell: vi.fn(),
  approved: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ navigate: fixture.navigate }) }));
vi.mock("../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../../rpc/atomRegistry", () => ({ appAtomRegistry: {} }));
vi.mock("@specweave-studio/client-runtime/state/runtime", () => ({
  createEnvironmentRpcCommand: (_: unknown, { tag }: { tag: string }) => tag,
  runAtomCommand: fixture.call,
  squashAtomCommandFailure: ({ cause }: { cause: unknown }) => cause,
}));
vi.mock("../../lib/durableComposerDraftBindings", () => ({
  readContinuationDraft: fixture.read,
  createContinuationDraft: fixture.copy,
}));
vi.mock("../../state/session", () => ({
  useEnvironmentsWithScope: () => new Set(["one", "two"]),
  readEnvironmentScope: fixture.approved,
}));
vi.mock("../../state/environments", () => ({
  readEnvironments: () => machines,
  useEnvironments: () => ({ environments: machines }),
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => projects,
  readProjects: () => projects,
  readThreadShell: fixture.shell,
  useThreadShell: fixture.shell,
  waitForThreadShell: async () => true,
}));
vi.mock("../../studio/machineNickname", () => ({ useMachineNicknames: () => (id: string) => id }));
vi.mock("../ui/toast", () => ({ toastManager: { add: fixture.toast } }));
vi.mock("../../threadRoutes", () => ({ buildThreadRouteParams: (ref: unknown) => ref }));

import PersonalContinuationDialogHost from "./PersonalContinuationDialogHost";

const one = EnvironmentId.make("one");
const two = EnvironmentId.make("two");
const home = ProjectId.make("home");
const away = ProjectId.make("away");
const main = ThreadId.make("main");
const machines = [one, two].map((environmentId) => ({
  environmentId,
  label: environmentId,
  connection: { phase: "connected" },
  serverConfig: { settings: { personalAssistantShared: { enabled: true } } },
}));
const members = [
  { environmentId: one, projectId: home, coordinatorThreadId: main },
  { environmentId: two, projectId: away, coordinatorThreadId: "another-main" },
];
const projects = members.map((member) => ({
  environmentId: member.environmentId,
  id: member.projectId,
  workspaceSettings: {
    kind: "personal",
    coordinatorThreadId: member.coordinatorThreadId,
    logicalProject: { id: "shared", members },
  },
}));
const local = {
  prompt: "Check this",
  attachments: [],
  pending: false,
  hasLocalReferences: false,
  missingImage: false,
};
const saved = { local, host: { ...local, revision: 1 } };
let root: Root;
let reused = false;
let opened: string | null = null;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("crypto", webcrypto);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  sessionStorage.clear();
  vi.resetAllMocks();
  opened = null;
  reused = false;
  fixture.approved.mockReturnValue(true);
  fixture.copy.mockResolvedValue(true);
  fixture.read.mockResolvedValue(saved);
  fixture.shell.mockImplementation(({ environmentId, threadId }) => ({
    environmentId,
    id: threadId,
    projectId: environmentId === one ? home : away,
    archivedAt: null,
    latestRun: null,
  }));
  fixture.call.mockImplementation(async (_registry, method, { input }) => {
    if (method === WS_METHODS.personalLinkPreviewContinuation)
      return {
        _tag: "Success",
        value: {
          plan: {
            sourceEnvironmentId: one,
            sourceProjectId: home,
            threadId: input.threadId,
            targetEnvironmentId: two,
            targetProjectId: away,
            linkId: "shared",
            digest: "b".repeat(64),
          },
          messageCount: 2,
          attachmentCount: 0,
          skippedCount: 0,
        },
      };
    if (method === WS_METHODS.personalLinkPrepareContinuation)
      return { _tag: "Success", value: { permit: "e".repeat(64) } };
    const { plan, requestId } = input as PersonalContinuationPrepareInput;
    opened =
      "persi-" +
      createHash("sha256")
        .update(
          JSON.stringify([one, home, plan.threadId, two, away, "shared", plan.digest, requestId]),
        )
        .digest("hex");
    return { _tag: "Success", value: { environmentId: two, threadId: opened, reused } };
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function choose(threadId = main, coordinatorProjectId?: ProjectId) {
  const threadRef = { environmentId: one, threadId };
  await act(async () =>
    root.render(
      <PersonalContinuationDialogHost
        request={coordinatorProjectId ? { threadRef, coordinatorProjectId } : { threadRef }}
        onClose={() => {}}
      />,
    ),
  );
  await act(async () => document.querySelector<HTMLElement>('[role="radio"]')!.click());
  expect(fixture.call).toHaveBeenCalledTimes(1);
  expect(fixture.copy).not.toHaveBeenCalled();
  return [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Continue on two",
  )!;
}

async function confirm(button: HTMLButtonElement) {
  expect(button.disabled).toBe(false);
  await act(async () => {
    button.click();
    await vi.waitFor(() => expect(fixture.navigate).toHaveBeenCalledOnce());
  });
}

it("uses the project composer for the main thread even from its menu, then opens one verified idle topic", async () => {
  const button = await choose();
  expect(fixture.read).toHaveBeenCalledWith({ environmentId: one, threadId: main }, home);
  await confirm(button);
  expect(fixture.call.mock.calls.map(([, tag, body]) => [tag, body.environmentId])).toEqual([
    [WS_METHODS.personalLinkPreviewContinuation, one],
    [WS_METHODS.personalLinkPrepareContinuation, two],
    [WS_METHODS.personalLinkSendContinuation, one],
  ]);
  expect(fixture.copy).toHaveBeenCalledWith(
    { environmentId: two, threadId: opened },
    { prompt: local.prompt, attachments: [] },
  );
  expect(fixture.navigate).toHaveBeenCalledWith(
    expect.objectContaining({ params: { environmentId: two, threadId: opened } }),
  );
});
it("never writes into a recovered topic and discloses the retained source draft", async () => {
  reused = true;
  const button = await choose(ThreadId.make("topic"));
  expect(fixture.read).toHaveBeenCalledWith({ environmentId: one, threadId: "topic" }, null);
  await confirm(button);
  expect(fixture.copy).not.toHaveBeenCalled();
  expect(fixture.toast).toHaveBeenCalledOnce();
});
it("invalidates a preview if the original editor changes before confirmation", async () => {
  const button = await choose(main, home);
  fixture.read.mockResolvedValue({ ...saved, host: { ...saved.host, revision: 2 } });
  await act(async () => {
    button.click();
    await vi.waitFor(() => expect(fixture.read).toHaveBeenCalledTimes(2));
  });
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
  expect(fixture.call).toHaveBeenCalledTimes(1);
  expect(fixture.copy).not.toHaveBeenCalled();
  expect(fixture.navigate).not.toHaveBeenCalled();
});

it.each(["stale_plan", "not_found"])(
  "retires only removed copy receipts after a %s refusal",
  async (code) => {
    const button = await choose(ThreadId.make("recovery-" + code));
    fixture.call
      .mockResolvedValueOnce({ _tag: "Success", value: { permit: "c".repeat(64) } })
      .mockResolvedValueOnce({
        _tag: "Failure",
        cause: { _tag: "PersonalLinkError", code, message: "Recheck." },
      });
    await act(async () => {
      button.click();
      await vi.waitFor(() => expect(fixture.call).toHaveBeenCalledTimes(3));
    });
    expect(fixture.navigate).not.toHaveBeenCalled();
    expect(button.disabled).toBe(true);
    const requestId = fixture.call.mock.calls[2]![2].input.requestId;
    const retry = [...document.querySelectorAll("button")].find(
      (candidate) => candidate.textContent === "Recheck",
    )!;
    await act(async () => retry.click());
    await confirm(
      [...document.querySelectorAll("button")].find(
        (candidate) => candidate.textContent === "Continue on two",
      )!,
    );
    const nextId = fixture.call.mock.calls[5]![2].input.requestId;
    if (code === "not_found") expect(nextId).not.toEqual(requestId);
    else expect(nextId).toEqual(requestId);
  },
);
