// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { EnvironmentProject } from "@specweave-studio/client-runtime/state/shell";
import { CommandId, ProjectMutationError } from "@specweave-studio/contracts";

const state = vi.hoisted(() => ({ detachFolder: vi.fn(), options: [] as unknown[] }));
vi.mock("../../state/projects", () => ({ projectEnvironment: { detachFolder: "detachFolder" } }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: "detachFolder", options: unknown) => {
    state.options.push(options);
    return state[command];
  },
}));
vi.mock("@specweave-studio/client-runtime/state/runtime", () => ({
  squashAtomCommandFailure: (r: { error: unknown }) => r.error,
}));
import { ProjectFolderDetach, detachRefusalText } from "./ProjectFolderDetach";

const project = {
  id: "research",
  environmentId: "host",
  title: "Research",
  workspaceRoot: "/Users/me/Projects/research",
} as EnvironmentProject;

let root: Root, container: HTMLDivElement;
const onDetached = vi.fn();
beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  state.detachFolder.mockReset();
  state.options = [];
  onDetached.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(target: EnvironmentProject = project, blockedReason: string | null = null) {
  act(() =>
    root.render(
      <ProjectFolderDetach
        project={target}
        disabled={false}
        blockedReason={blockedReason}
        onDetached={onDetached}
      />,
    ),
  );
}
const buttons = (name: string) =>
  [...container.querySelectorAll("button")].filter((b) => b.textContent === name);
async function click(name: string) {
  await act(async () => {
    buttons(name).at(-1)!.click();
  });
}

describe("Detach folder (1646)", () => {
  it("asks first, saying nothing on disk is deleted and what the project keeps", async () => {
    render();
    expect(state.options).toContainEqual({ reportFailure: false });
    await click("Detach folder");
    expect(state.detachFolder).not.toHaveBeenCalled();
    const text = container.textContent ?? "";
    expect(text).toContain("Nothing on disk is deleted.");
    expect(text).toContain("Threads, goal, instructions and memory stay with the project");

    await click("Cancel");
    expect(container.textContent).not.toContain("Nothing on disk is deleted.");
  });

  it("sends project.folder.detach through the project command, then reports the change", async () => {
    state.detachFolder.mockResolvedValue({ _tag: "Success", value: {} });
    render();
    await click("Detach folder");
    await click("Detach folder");
    expect(state.detachFolder).toHaveBeenCalledExactlyOnceWith({
      environmentId: "host",
      input: { projectId: "research" },
    });
    expect(onDetached).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("shows the server's busy refusal in place, and the project keeps its folder", async () => {
    const detail =
      "A thread is still working in this project's folder. Stop it or wait, then detach the folder.";
    state.detachFolder.mockResolvedValue({
      _tag: "Failure",
      // What projects.mutate sends back: the server's refusal detail as the message.
      error: new ProjectMutationError({ commandId: CommandId.make("c1"), message: detail }),
    });
    render();
    await click("Detach folder");
    await click("Detach folder");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(detail);
    expect(onDetached).not.toHaveBeenCalled();
    // The confirmation stays, so trying again after stopping is one click.
    expect(buttons("Detach folder")).toHaveLength(1);
  });

  it("is off while other edits are unsaved, and absent for a project with no folder", () => {
    render(project, "Save or discard your unsaved changes to change the folder.");
    expect(buttons("Detach folder")[0]?.disabled).toBe(true);
    render({ ...project, workspaceRoot: null });
    expect(buttons("Detach folder")).toHaveLength(0);
  });

  it("falls back to a plain sentence when the refusal has no words", () => {
    expect(detachRefusalText({ detail: " Remove them first. " })).toBe("Remove them first.");
    expect(detachRefusalText(new Error(""))).toBe("The folder was not detached. Try again.");
  });
});
