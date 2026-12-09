// @vitest-environment jsdom
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  isElectron: false,
  openMenu: vi.fn(),
  rename: vi.fn(async () => ({ _tag: "Success" })),
}));
vi.mock("../../chat/ThreadArtifacts", () => ({ ThreadArtifactsMenu: () => null }));
vi.mock("../../../env", () => ({
  get isElectron() {
    return state.isElectron;
  },
}));
vi.mock("../../../hooks/useThreadActionMenu", () => ({
  useThreadActionMenu: () => ({ openMenu: state.openMenu, closeMenu: vi.fn() }),
}));
vi.mock("../../../state/threads", () => ({ threadEnvironment: { updateMetadata: {} } }));
vi.mock("../../../state/use-orchestration-command", () => ({
  useOrchestrationCommand: () => state.rename,
}));
vi.mock("./ModelBadge", () => ({
  ModelBadge: (props: { model: string }) => <span className="sws-model">{props.model}</span>,
  ThreadModelBadge: (props: {
    thread: { modelSelection: { model: string }; modelIdentity?: { current: { model: string } } };
  }) => (
    <span className="sws-model">
      {props.thread.modelIdentity?.current.model ?? props.thread.modelSelection.model}
    </span>
  ),
  useProviderEntriesByEnvironment: () => new Map(),
  useProviderEntries: () => new Map(),
}));

import type { SubagentEntry } from "../../../studio/threadSubagents";
import { toastManager } from "../../ui/toast";
import { ProjectThreadHeader } from "./ProjectThreadHeader";

const thread = {
  id: "worker",
  environmentId: "host",
  title: "Studio background auto-update",
  settledOverride: null,
  archivedAt: null,
  pullRequests: [],
  modelSelection: { instanceId: "claude-native", model: "worker-model" },
} as unknown as EnvironmentThreadShell;

let container: HTMLDivElement;
let root: Root;
const handlers = {
  onBack: vi.fn(),
  onToggleResolved: vi.fn(),
  onToggleExpanded: vi.fn(),
  onClose: vi.fn(),
  onOpenPullRequest: vi.fn(),
};
const subagent = (key: string): SubagentEntry => ({
  key,
  childThreadId: key as SubagentEntry["childThreadId"],
  title: key,
  status: "completed",
  origin: "provider_native",
  providerInstanceId: null,
  model: null,
  prompt: null,
  result: null,
  startedAt: null,
  completedAt: null,
  depth: 0,
});
const SUBAGENTS = [subagent("a"), subagent("b")];
const render = (expanded = false, overrides: Partial<EnvironmentThreadShell> = {}) =>
  act(() =>
    root.render(
      <ProjectThreadHeader
        thread={{ ...thread, ...overrides }}
        subagents={SUBAGENTS}
        onPeekSubagent={vi.fn()}
        providerEntry={null}
        projectCwd="/scratch/atlas"
        canChange
        renameBlockedReason={null}
        resolveBlockedReason={null}
        expanded={expanded}
        {...handlers}
      />,
    ),
  );
const button = (label: string) =>
  container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;

beforeEach(() => {
  state.isElectron = false;
  vi.clearAllMocks();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("an open thread's header", () => {
  it("shows the authoritative active model instead of the persisted next model", async () => {
    await render(false, {
      modelIdentity: {
        current: { instanceId: thread.modelSelection.instanceId, model: "active-model" },
        preferred: thread.modelSelection,
        kind: "running",
      },
    });
    expect(container.querySelector(".sws-thread-head-chips")?.textContent).toContain(
      "active-model",
    );
    expect(container.querySelector(".sws-thread-head-chips")?.textContent).not.toContain(
      "worker-model",
    );
  });

  it("renames on a double-click of the title", async () => {
    await render();
    await act(async () =>
      container.querySelector("h2")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })),
    );
    const input = container.querySelector<HTMLInputElement>('[aria-label="Thread title"]')!;
    expect(input.closest(".sws-pane-head")).not.toBeNull();
    input.value = "Auto-update";
    await act(async () =>
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })),
    );
    expect(state.rename).toHaveBeenCalledWith({
      environmentId: "host",
      input: { threadId: "worker", title: "Auto-update" },
    });
  });
  it("renames a coordinator-named worker's title too", async () => {
    await render(false, { createdBy: "agent" } as Partial<EnvironmentThreadShell>);
    await act(async () =>
      container.querySelector("h2")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })),
    );
    const input = container.querySelector<HTMLInputElement>('[aria-label="Thread title"]')!;
    input.value = "Release notes";
    await act(async () =>
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })),
    );
    expect(state.rename).toHaveBeenCalledWith({
      environmentId: "host",
      input: { threadId: "worker", title: "Release notes" },
    });
  });
  it("cancels a rename on Escape and keeps the title", async () => {
    await render();
    await act(async () =>
      container.querySelector("h2")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })),
    );
    const input = container.querySelector<HTMLInputElement>('[aria-label="Thread title"]')!;
    input.value = "Discarded";
    // Chromium blurs a focused input as it leaves the page; that blur must not save.
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    expect(container.querySelector('[aria-label="Thread title"]')).toBeNull();
    expect(container.querySelector("h2")?.textContent).toBe("Studio background auto-update");
    expect(state.rename).not.toHaveBeenCalled();
  });
  it("saves once when Enter is followed by the input's blur", async () => {
    await render();
    await act(async () =>
      container.querySelector("h2")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })),
    );
    const input = container.querySelector<HTMLInputElement>('[aria-label="Thread title"]')!;
    input.value = "Once";
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    expect(state.rename).toHaveBeenCalledOnce();
  });
  it("says why when the thread's machine cannot take a rename", async () => {
    const add = vi.spyOn(toastManager, "add");
    await act(() =>
      root.render(
        <ProjectThreadHeader
          thread={thread}
          subagents={[]}
          onPeekSubagent={vi.fn()}
          providerEntry={null}
          projectCwd="/scratch/atlas"
          canChange={false}
          renameBlockedReason="Ministorm isn't connected right now."
          resolveBlockedReason={null}
          expanded={false}
          {...handlers}
        />,
      ),
    );
    await act(async () =>
      container.querySelector("h2")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })),
    );
    expect(container.querySelector('[aria-label="Thread title"]')).toBeNull();
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({ description: "Ministorm isn't connected right now." }),
    );
  });

  it("resolves another machine's thread: Resolve does not follow this machine's access", async () => {
    await act(() =>
      root.render(
        <ProjectThreadHeader
          thread={{
            ...thread,
            environmentId: "ministorm" as EnvironmentThreadShell["environmentId"],
          }}
          subagents={[]}
          onPeekSubagent={vi.fn()}
          providerEntry={null}
          projectCwd="/scratch/atlas"
          // What the project passes for a thread that runs on another machine.
          canChange={false}
          renameBlockedReason={null}
          resolveBlockedReason={null}
          expanded={false}
          {...handlers}
        />,
      ),
    );
    const resolve = button("Resolve thread");
    expect(resolve.disabled).toBe(false);
    expect(resolve.getAttribute("aria-disabled")).toBeNull();
    await act(async () => resolve.click());
    expect(handlers.onToggleResolved).toHaveBeenCalledOnce();
  });
  it.each([
    [{}, "Can't resolve this thread"],
    [{ settledOverride: "settled" }, "Can't reopen this thread"],
  ] as const)(
    "says why instead of resolving when the thread's machine is out of reach",
    async (lifecycle, title) => {
      const add = vi.spyOn(toastManager, "add");
      const reason = "Ministorm isn't connected right now, so this thread can't be resolved.";
      await act(() =>
        root.render(
          <ProjectThreadHeader
            thread={{ ...thread, ...lifecycle } as EnvironmentThreadShell}
            subagents={[]}
            onPeekSubagent={vi.fn()}
            providerEntry={null}
            projectCwd="/scratch/atlas"
            canChange
            renameBlockedReason={null}
            resolveBlockedReason={reason}
            expanded={false}
            {...handlers}
          />,
        ),
      );
      const resolve = container.querySelector<HTMLButtonElement>(".sws-thread-resolve")!;
      // Not natively disabled: a disabled button shows no tip and takes no click.
      expect(resolve.disabled).toBe(false);
      expect(resolve.getAttribute("aria-disabled")).toBe("true");
      await act(async () => resolve.click());
      expect(handlers.onToggleResolved).not.toHaveBeenCalled();
      expect(add).toHaveBeenCalledWith({
        id: "thread-resolve-blocked:host:worker",
        type: "warning",
        title,
        description: reason,
      });
      // A second click replaces that notice: the same id, never a second toast beside it.
      await act(async () => resolve.click());
      expect(new Set(add.mock.calls.map(([toast]) => toast.id))).toEqual(
        new Set(["thread-resolve-blocked:host:worker"]),
      );
    },
  );
  it("renames while Resolve is off, as on another machine's thread", async () => {
    await act(() =>
      root.render(
        <ProjectThreadHeader
          thread={thread}
          subagents={[]}
          onPeekSubagent={vi.fn()}
          providerEntry={null}
          projectCwd="/scratch/atlas"
          canChange={false}
          renameBlockedReason={null}
          resolveBlockedReason="Ministorm runs an older version that can't resolve threads. Update it first."
          expanded={false}
          {...handlers}
        />,
      ),
    );
    await act(async () =>
      container.querySelector("h2")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })),
    );
    expect(container.querySelector('[aria-label="Thread title"]')).not.toBeNull();
  });
});

it.each([
  { archivedAt: "2026-10-14T00:00:00Z", settledOverride: null },
  { archivedAt: null, settledOverride: "settled" },
])("shows Resolved and an explicit Reopen action for %j", async (lifecycle) => {
  await act(() =>
    root.render(
      <ProjectThreadHeader
        thread={{ ...thread, ...lifecycle } as EnvironmentThreadShell}
        subagents={[]}
        onPeekSubagent={vi.fn()}
        providerEntry={null}
        projectCwd="/scratch/atlas"
        canChange
        renameBlockedReason={null}
        resolveBlockedReason={null}
        expanded={false}
        {...handlers}
      />,
    ),
  );
  expect(container.querySelector('[role="status"]')?.textContent).toBe("Resolved");
  expect(button("Reopen thread").textContent).toBe("Reopen");
  await act(async () => button("Reopen thread").click());
  expect(handlers.onToggleResolved).toHaveBeenCalledOnce();
});

