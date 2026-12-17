import type {
  MachineResourceActionInput,
  MachineResourceActionResult,
  MachineResourceOwner,
} from "@specweave-studio/contracts";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { leaderboardSnapshot } from "./machineResources.fixtures";
import { OwnerActionsView } from "./OwnerActions";

let renderer: ReactTestRenderer | null = null;

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

function textOf(node: ReactTestInstance): string {
  return node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");
}

const ownerById = (id: string) => leaderboardSnapshot.owners.find((owner) => owner.id === id)!;
const processesOf = (id: string) =>
  leaderboardSnapshot.processes.filter((process) => process.ownerId === id);

async function render(
  owner: MachineResourceOwner,
  options: {
    canAct?: boolean;
    confirm?: (message: string) => Promise<boolean>;
    run?: (input: MachineResourceActionInput) => Promise<MachineResourceActionResult>;
    onOpenThread?: (owner: MachineResourceOwner) => void;
  } = {},
) {
  const confirm = vi.fn(options.confirm ?? (async () => true));
  const run = vi.fn(options.run ?? (async () => ({ ok: true })));
  const onOpenThread = vi.fn(options.onOpenThread ?? (() => {}));
  await act(() => {
    renderer = create(
      <OwnerActionsView
        owner={owner}
        processes={processesOf(owner.id)}
        canAct={options.canAct ?? true}
        onOpenThread={onOpenThread}
        confirm={confirm}
        run={run}
      />,
    );
  });
  const root = renderer!.root;
  const labels = () => root.findAll((node) => node.type === "button").map((node) => textOf(node));
  const press = (label: string) =>
    act(() =>
      root
        .find((node) => node.type === "button" && textOf(node) === label)
        .props.onClick({ stopPropagation() {} }),
    );
  return { root, labels, press, confirm, run, onOpenThread };
}

describe("OwnerActionsView (AC-12, AC-15)", () => {
  it("offers only the actions the server listed for the owner", async () => {
    const preview = await render(ownerById("thread:thread-light"));
    expect(preview.labels()).toEqual(["Close preview", "Pause preview", "Open thread"]);
    act(() => renderer?.unmount());

    const build = await render(ownerById("thread:thread-build"));
    expect(build.labels()).toEqual(["Stop thread", "Close terminal", "Open thread"]);
    act(() => renderer?.unmount());

    const idle = await render(ownerById("thread:thread-idle"));
    expect(idle.labels()).toEqual(["Open thread"]);
  });

  it("asks before it stops anything, and does nothing when the person says no", async () => {
    const view = await render(ownerById("thread:thread-light"), { confirm: async () => false });
    await view.press("Close preview");
    expect(view.confirm).toHaveBeenCalledWith(
      "Close the preview tabs of “Character demo with WebGL”? The page stops and its memory is freed. The thread keeps running.",
      "Close preview",
    );
    expect(view.run).not.toHaveBeenCalled();
  });

  it("calls the server after the confirmation, with the terminal it names", async () => {
    const view = await render({ ...ownerById("thread:thread-build"), actionRevision: "seen-1" });
    await view.press("Close terminal");
    expect(view.confirm).toHaveBeenCalledTimes(1);
    expect(view.run).toHaveBeenCalledWith({
      ownerId: "thread:thread-build",
      action: "close-terminal",
      terminalId: "term-1",
      actionRevision: "seen-1",
    });
  });

  it("resumes and opens a thread without asking", async () => {
    const paused: MachineResourceOwner = {
      ...ownerById("thread:thread-light"),
      flags: ["paused-preview"],
      actions: ["open-thread", "resume-preview"],
    };
    const view = await render(paused);
    await view.press("Resume preview");
    expect(view.confirm).not.toHaveBeenCalled();
    expect(view.run).toHaveBeenCalledWith({
      ownerId: paused.id,
      action: "resume-preview",
    });
    await view.press("Open thread");
    expect(view.onOpenThread).toHaveBeenCalledWith(paused);
    expect(view.run).toHaveBeenCalledTimes(1);
  });

  it("shows the server's refusal inline", async () => {
    const view = await render(ownerById("thread:thread-build"), {
      run: async () => ({ ok: false, message: "That work is no longer running on this machine." }),
    });
    await view.press("Stop thread");
    const alert = view.root.find((node) => node.props.role === "alert");
    expect(textOf(alert)).toBe("That work is no longer running on this machine.");
  });

  it("hides stop and pause without the right to change the machine", async () => {
    const view = await render(ownerById("thread:thread-light"), { canAct: false });
    expect(view.labels()).toEqual(["Open thread"]);
  });

  it("never offers anything for the Persi app, other apps or the system", async () => {
    for (const id of ["persi", "app:Google Chrome", "system"]) {
      const owner: MachineResourceOwner = {
        ...ownerById(id),
        // Even if a server listed them.
        actions: ["close-preview", "stop-thread", "close-terminal", "open-thread"],
      };
      await render(owner);
      expect(renderer!.toJSON()).toBeNull();
      act(() => renderer?.unmount());
    }
  });
});
