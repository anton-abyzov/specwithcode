// @vitest-environment jsdom
import { sha256 } from "@noble/hashes/sha2";
import * as Hex from "effect/encoding/Hex";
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
  wait: vi.fn(),
  toast: vi.fn(),
  shell: vi.fn(),
  approved: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ navigate: fixture.navigate }) }));
vi.mock("../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../../connection/catalog", () => ({ environmentCatalog: { stateAtom: () => ({}) } }));
vi.mock("../../rpc/atomRegistry", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return { appAtomRegistry: { get: () => AsyncResult.success({ phase: "connected" }) } };
});
vi.mock("@specweave-studio/client-runtime/state/runtime", () => ({
  createEnvironmentRpcCommand: (_: unknown, { tag }: { tag: string }) => tag,
  runAtomCommand: fixture.call,
  squashAtomCommandFailure: ({ cause }: { cause: unknown }) => cause,
}));
vi.mock("../../lib/attachmentUploadQueue", () => ({
  readAttachmentUpload: vi.fn(),
  releaseDraftAttachment: vi.fn(),
  startAttachmentUpload: vi.fn(),
}));
vi.mock("../../lib/durableComposerDraftBindings", () => ({
  readContinuationDraft: fixture.read,
}));
vi.mock("../../state/session", () => ({
  environmentSession: { sessionStateAtom: () => ({}) },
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
  waitForThreadShell: fixture.wait,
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
let draftCopied: boolean | undefined;
let opened: string | null = null;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  sessionStorage.clear();
  vi.resetAllMocks();
  opened = null;
  reused = false;
  draftCopied = true;
  fixture.approved.mockReturnValue(true);
  fixture.wait.mockResolvedValue(true);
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
      return { _tag: "Success", value: { permit: "e".repeat(64), draftDigest: input.draftDigest } };
    if (method !== WS_METHODS.personalLinkSendContinuation) throw new Error("Unexpected RPC");
    const { plan, requestId } = input as PersonalContinuationPrepareInput;
    const encoded = new TextEncoder().encode(
      JSON.stringify([one, home, plan.threadId, two, away, "shared", plan.digest, requestId]),
    );
    opened = "persi-" + Hex.encode(sha256(encoded));
    return {
      _tag: "Success",
      value: { environmentId: two, threadId: opened, reused, draftCopied },
    };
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
  const digest = Hex.encode(sha256(new TextEncoder().encode(JSON.stringify([local.prompt, []]))));
  const approval = fixture.call.mock.calls[1]![2].input;
  expect(approval.draftDigest).toEqual(digest);
  expect(approval).not.toHaveProperty("draft");
  expect(fixture.call.mock.calls[2]![2].input).toEqual({
    ...approval,
    permit: "e".repeat(64),
    draft: { prompt: local.prompt, attachments: [] },
  });
  expect(fixture.toast).not.toHaveBeenCalled();
  expect(fixture.navigate).toHaveBeenCalledWith(
    expect.objectContaining({ params: { environmentId: two, threadId: opened } }),
  );
});
it.each([
  { recovered: true, copied: true },
  { recovered: false, copied: false },
  { recovered: false, copied: undefined },
])(
  "warns without a second write for a recovered or uncertain draft %j",
  async ({ recovered, copied }) => {
    reused = recovered;
    draftCopied = copied;
    const button = await choose(ThreadId.make("topic"));
    expect(fixture.read).toHaveBeenCalledWith({ environmentId: one, threadId: "topic" }, null);
    await confirm(button);
    expect(fixture.call).toHaveBeenCalledTimes(3);
    expect(fixture.toast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "warning", title: "Check the draft before sending" }),
    );
  },
);
it("explains the local file before confirmation and rechecks the corrected draft", async () => {
  const prompt = "Read `plan.pdf`";
  fixture.read.mockResolvedValueOnce({
    local: { ...local, prompt },
    host: { ...saved.host, prompt },
  });
  const button = await choose(main, home);
  expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/plain text.*attach/i);
  expect(document.body.textContent).not.toContain("will stay editable");
  expect(button.disabled).toBe(true);
  expect(fixture.call.mock.calls.map(([, method]) => method)).toEqual([
    WS_METHODS.personalLinkPreviewContinuation,
  ]);
  expect(fixture.navigate).not.toHaveBeenCalled();

  const recheck = [...document.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === "Recheck",
  )!;
  await act(async () => recheck.click());
  expect(fixture.call.mock.calls.map(([, method]) => method)).toEqual([
    WS_METHODS.personalLinkPreviewContinuation,
    WS_METHODS.personalLinkPreviewContinuation,
  ]);
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(document.body.textContent).toContain("will stay editable");
  expect(button.disabled).toBe(false);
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
  expect(fixture.navigate).not.toHaveBeenCalled();
});

it.each(["stale_plan", "not_found"])(
  "retires only removed copy receipts after a %s refusal",
  async (code) => {
    const button = await choose(ThreadId.make("recovery-" + code));
    fixture.call
      .mockImplementationOnce(async (_registry, _method, { input }) => ({
        _tag: "Success",
        value: { permit: "c".repeat(64), draftDigest: input.draftDigest },
      }))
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

it.each(["revocation", "wrong project"])(
  "stops on %s while opening the target without writing a draft after the wait",
  async (reason) => {
    const button = await choose(ThreadId.make("waiting"));
    fixture.wait.mockImplementationOnce(async () => {
      if (reason === "revocation") fixture.approved.mockReturnValue(false);
      else fixture.shell.mockReturnValueOnce({ id: opened, environmentId: two, projectId: home });
      return true;
    });
    await act(async () => {
      button.click();
      await vi.waitFor(() => expect(fixture.wait).toHaveBeenCalledOnce());
    });
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    expect(fixture.navigate).not.toHaveBeenCalled();
    expect(fixture.call.mock.calls.map(([, method]) => method)).toEqual([
      WS_METHODS.personalLinkPreviewContinuation,
      WS_METHODS.personalLinkPrepareContinuation,
      WS_METHODS.personalLinkSendContinuation,
    ]);
  },
);

it("restores the destination's staged prompt and image through its normal composer without a second write", async () => {
  const dataBase64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
  const bytes = Uint8Array.from(atob(dataBase64), (char) => char.charCodeAt(0));
  const file = new File([bytes], "paste.png", { type: "image/png" });
  // jsdom File lacks Blob.arrayBuffer on older test runtimes.
  Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer });
  const photo = {
    type: "image",
    id: "original",
    name: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
  };
  fixture.read.mockResolvedValue({
    local: { ...local, attachments: [{ ...photo, file }] },
    host: { ...saved.host, attachments: [photo] },
  });
  const button = await choose(ThreadId.make("with-image"));
  await confirm(button);
  const sent = fixture.call.mock.calls[2]![2].input.draft;
  expect(sent.attachments[0]).toMatchObject({ dataBase64, name: file.name });
  expect(sent.attachments[0].id).not.toEqual(photo.id);

  // The target assigns its own attachment IDs and persists the draft before opening.
  const target = { environmentId: two, threadId: ThreadId.make(opened!) };
  const key = "thread:" + target.threadId;
  fixture.call.mockResolvedValueOnce({
    _tag: "Success",
    value: {
      draft: {
        key,
        prompt: sent.prompt,
        attachments: [{ ...sent.attachments[0], id: "target-image" }],
        editedAt: 1,
        revision: 1,
      },
    },
  });
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL() {
        return "blob:preview";
      }
    },
  );
  const { useDurableThreadDraftRestore, durableComposerDrafts } = await vi.importActual<
    typeof import("../../lib/durableComposerDraftBindings")
  >("../../lib/durableComposerDraftBindings");
  const { composerTargetKey, useComposerDraftStore } = await import("../../composerDraftStore");
  function RestoredComposer() {
    useDurableThreadDraftRestore(target);
    return null;
  }
  await act(async () => root.render(<RestoredComposer />));
  const restored = () =>
    useComposerDraftStore.getState().draftsByThreadKey[composerTargetKey(target)];
  await vi.waitFor(() => expect(restored()?.prompt).toEqual(local.prompt));
  const image = restored()?.images[0];
  expect(image).toMatchObject({ id: "target-image", previewUrl: "blob:preview" });
  expect(image?.file).toBeInstanceOf(File);
  expect(image?.file?.size).toEqual(bytes.byteLength);
  const restoredBytes = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result), { once: true });
    reader.addEventListener("error", () => reject(reader.error), { once: true });
    reader.readAsDataURL(image!.file!);
  });
  expect(restoredBytes).toEqual("data:image/png;base64," + dataBase64);
  await durableComposerDrafts.flush();
  expect(fixture.call.mock.calls.slice(3).map(([, tag, body]) => [tag, body])).toEqual([
    [WS_METHODS.composerDraftsGet, { environmentId: two, input: { key } }],
  ]);
});
