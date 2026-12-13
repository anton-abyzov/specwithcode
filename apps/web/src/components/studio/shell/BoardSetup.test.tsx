// @vitest-environment jsdom
import {
  EnvironmentId,
  ProjectId,
  type ProjectWorkspaceReadResult,
} from "@specweave-studio/contracts";
import { act, cloneElement, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  canWrite: true,
  setUp: vi.fn(),
  answer: vi.fn(),
  install: vi.fn(),
  reducedMotion: false,
}));
vi.mock("../../ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ render, children }: { render: ReactElement; children: ReactNode }) =>
    cloneElement(render, {}, children),
  TooltipPopup: () => null,
}));
vi.mock("../../../studio/projectWorkspace", () => ({
  projectWorkspace: { specweaveSetUp: "set-up", specweaveAnswer: "answer", read: () => null },
}));
vi.mock("../../../state/query", () => ({
  useEnvironmentQuery: () => ({ data: undefined, error: null, isPending: false, refresh: vi.fn() }),
}));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: (command: string) => (command === "set-up" ? state.setUp : state.answer),
}));
vi.mock("../../../state/session", async (original) => ({
  ...(await original<typeof import("../../../state/session")>()),
  useEnvironmentScope: (_environmentId: unknown, scope: string) =>
    scope === "filesystem:write" ? state.canWrite : true,
}));
vi.mock("../../machineTools/machineToolInstallRequest", () => ({
  requestMachineToolInstall: state.install,
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("../../settings/useSettingsProjectGroups", () => ({ useSettingsProjectGroups: () => [] }));

const { BoardSetupView } = await import("./BoardSetup");
const { resetBoardExamplePlay } = await import("./BoardExample");
const { BoardSpecweaveSetup } = await import("../ProjectSpecweaveSetting");

const environmentId = EnvironmentId.make("env-m4");
const projectId = ProjectId.make("project-atlas");

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "matchMedia",
    (query: string) =>
      ({
        matches: query.includes("reduce") && state.reducedMotion,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList,
  );
  state.canWrite = true;
  state.reducedMotion = false;
  state.setUp.mockReset();
  state.setUp.mockResolvedValue({ _tag: "Success", value: { alreadySetUp: false } });
  state.answer.mockReset();
  state.answer.mockResolvedValue({
    _tag: "Success",
    value: { specweaveDeclined: true, specweaveAdviceSeen: false },
  });
  state.install.mockReset();
  resetBoardExamplePlay();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// The setup's own buttons; the example board's are inert.
const buttons = () =>
  [...container.querySelectorAll(".sws-board-setup button")].map((entry) => entry.textContent);
const button = (name: string) =>
  [...container.querySelectorAll<HTMLButtonElement>(".sws-board-setup button")].find(
    (entry) => entry.textContent === name,
  );
const noop = () => undefined;

describe("BoardSetupView", () => {
  const view = (props: Partial<Parameters<typeof BoardSetupView>[0]> = {}) =>
    act(async () =>
      root.render(
        <BoardSetupView
          kind="off"
          gitRepository
          shown={{ state: "asking" }}
          offerNotNow
          onSetUp={noop}
          onNotNow={noop}
          onInstallNode={noop}
          exampleColumns
          {...props}
        />,
      ),
    );

  it("has the card's states", async () => {
    await view({ shown: { state: "setting_up" } });
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Setting up SpecWeave…");
    expect(button("Set up SpecWeave")?.disabled).toBe(true);
    await view({ shown: { state: "failed", detail: "Inside another repository." } });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Inside another repository.",
    );
    expect(buttons()).toEqual(["Retry", "Not now"]);
    await view({ shown: { state: "node_missing", detail: "x" } });
    expect(buttons()).toEqual(["Install Node.js", "Retry", "Not now"]);
    await view({ shown: { state: "not_allowed", detail: "No file access." } });
    expect(buttons()).toEqual(["Not now"]);
    await view({ offerNotNow: false });
    expect(buttons()).toEqual(["Set up SpecWeave"]);
  });
});

describe("BoardSpecweaveSetup", () => {
  // An older server leaves fields out, so a test may set one to undefined.
  type Fields = {
    [K in keyof ProjectWorkspaceReadResult]?: ProjectWorkspaceReadResult[K] | undefined;
  };
  const snapshot = (fields: Fields = {}) =>
    ({
      settings: { kind: "code" },
      memory: { files: [], totalBytes: 0 },
      specweave: false,
      specweaveState: "off",
      gitRepository: true,
      ...fields,
    }) as ProjectWorkspaceReadResult;
  const onChanged = vi.fn();
  const render = (fields: Fields = {}) =>
    act(async () =>
      root.render(
        <BoardSpecweaveSetup
          project={{ environmentId, id: projectId }}
          snapshot={snapshot(fields)}
          disabled={false}
          onChanged={onChanged}
          exampleColumns={false}
        />,
      ),
    );

  it("runs setup in one press, with Git in a folder without it, and reads again", async () => {
    await render({ gitRepository: false });
    await act(async () => button("Set up Git and SpecWeave")!.click());
    expect(state.setUp).toHaveBeenCalledWith({
      environmentId,
      input: { projectId, initGit: true },
    });
    expect(onChanged).toHaveBeenCalled();
  });

  it("shows a failure stored on the server until a setup succeeds", async () => {
    await render({
      specweaveSetupFailure: { detail: "npx failed", failedAt: "2026-11-18T10:00:00.000Z" },
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("npx failed");
    expect(buttons()).toEqual(["Retry", "Not now"]);
    await render({
      specweaveSetupFailure: {
        detail: "no node",
        needsNode: true,
        failedAt: "2026-11-18T10:00:00.000Z",
      },
    });
    await act(async () => button("Install Node.js")!.click());
    expect(state.install).toHaveBeenCalledWith({ environmentId, tool: "node", machineLabel: null });
  });

  it("stores Not now, and keeps the offer without it once declined", async () => {
    await render();
    await act(async () => button("Not now")!.click());
    expect(state.answer).toHaveBeenCalledWith({
      environmentId,
      input: { projectId, answer: "not_now" },
    });
    await render({ specweaveDeclined: true });
    expect(buttons()).toEqual(["Set up SpecWeave"]);
    // An older server cannot store it: no Not now there.
    await render({ specweaveState: undefined });
    expect(buttons()).toEqual(["Set up SpecWeave"]);
  });

  it("reads Not allowed in a window that cannot change files", async () => {
    state.canWrite = false;
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("cannot change files");
    expect(button("Set up SpecWeave")).toBeUndefined();
  });
});
