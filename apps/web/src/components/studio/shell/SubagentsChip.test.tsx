// @vitest-environment jsdom
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../ChatView", () => ({ default: () => null }));
const mockProjection = vi.hoisted(() => ({
  current: null as unknown,
}));
vi.mock("../../../state/entities", () => ({
  useThreadProjection: () => mockProjection.current,
}));
vi.mock("./ModelBadge", () => ({
  ModelBadge: (props: { model: string }) => <span className="sws-model">{props.model}</span>,
  useProviderEntriesByEnvironment: () => new Map(),
}));

import type { SubagentEntry } from "../../../studio/threadSubagents";
import { SubagentPeek } from "./SubagentPeek";
import { SubagentsChip } from "./SubagentsChip";

const entry = (key: string, overrides: Partial<SubagentEntry> = {}): SubagentEntry => ({
  key,
  childThreadId: key as SubagentEntry["childThreadId"],
  title: key,
  status: "running",
  origin: "provider_native",
  providerInstanceId: null,
  model: null,
  prompt: null,
  result: null,
  startedAt: null,
  completedAt: null,
  depth: 0,
  ...overrides,
});

const thread = {
  id: "worker",
  environmentId: "host",
  title: "Install dependencies",
  modelSelection: { instanceId: "codex", model: "worker-model" },
} as unknown as EnvironmentThreadShell;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  mockProjection.current = null;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("a subagent blocked on the person", () => {
  it("reads as needing you in the chip's list, and is not counted working", async () => {
    await act(() =>
      root.render(
        <SubagentsChip
          environmentId="host"
          entries={[
            entry("approve", { status: "waiting", awaitingPerson: "approval" }),
            entry("answer", { status: "waiting", awaitingPerson: "answer" }),
            entry("sign-in", { status: "waiting", awaitingPerson: "sign-in" }),
            entry("busy"),
          ]}
          onPeek={vi.fn()}
        />,
      ),
    );
    const trigger = container.querySelector<HTMLButtonElement>(".sws-subagents-chip")!;
    expect(trigger.getAttribute("aria-label")).toBe("4 subagents, 1 working · 3 need your input");
    await act(async () => {
      trigger.click();
    });
    const rows = [...document.querySelectorAll('[aria-label="Subagents"] li')].map(
      (row) => row.textContent ?? "",
    );
    expect(rows).toHaveLength(4);
    expect(rows[0]).toContain("Approval requested");
    expect(rows[1]).toContain("Answer needed");
    expect(rows[2]).toContain("Sign-in needed");
    expect(rows[3]).toContain("Working");
    expect(document.body.textContent).toContain("1 working");
  });

  it("marks the closed chip with a still waiting dot, which outranks the working pulse", async () => {
    const renderChip = (entries: SubagentEntry[]) =>
      act(() =>
        root.render(<SubagentsChip environmentId="host" entries={entries} onPeek={vi.fn()} />),
      );
    await renderChip([entry("approve", { status: "waiting", awaitingPerson: "approval" })]);
    const trigger = () => container.querySelector<HTMLButtonElement>(".sws-subagents-chip")!;
    expect(trigger().getAttribute("data-awaiting")).toBe("true");
    const dots = () => [...trigger().querySelectorAll<HTMLElement>(".sws-dot")];
    expect(dots().map((dot) => dot.dataset.tone)).toEqual(["waiting"]);
    expect(dots()[0]!.style.animation).toBe("none");
    await renderChip([
      entry("approve", { status: "waiting", awaitingPerson: "answer" }),
      entry("busy"),
    ]);
    expect(trigger().getAttribute("data-running")).toBe("true");
    expect(dots().map((dot) => dot.dataset.tone)).toEqual(["waiting"]);
    await renderChip([entry("busy")]);
    expect(trigger().hasAttribute("data-awaiting")).toBe(false);
    expect(dots().map((dot) => dot.dataset.tone)).toEqual(["working"]);
  });

  it("names what it waits on in the peek header", async () => {
    await act(() =>
      root.render(
        <SubagentPeek
          thread={thread}
          entry={entry("worker", { status: "waiting", awaitingPerson: "approval" })}
          parentTitle="Coordinator"
          onClose={vi.fn()}
        />,
      ),
    );
    const status = container.querySelector(".sws-subagent-status")!;
    expect(status.textContent).toBe("Approval requested");
    expect(status.getAttribute("data-tone")).toBe("waiting");
  });

  it("renders a historical subagent peek even when its shell was omitted in compact mode", async () => {
    await act(() =>
      root.render(
        <SubagentPeek
          thread={null}
          environmentId={"host" as never}
          threadId={"historical-child" as never}
          projectId={"project-1" as never}
          entry={entry("historical-child", {
            title: "Completed audit",
            status: "completed",
            model: "gpt-5.4",
            shellLoaded: false,
          })}
          parentTitle="Worker"
          onClose={vi.fn()}
        />,
      ),
    );
    expect(container.querySelector("[data-subagent-peek='historical-child']")).not.toBeNull();
    expect(container.textContent).toContain("Completed audit");
    expect(container.textContent).toContain("Done");
    expect(container.textContent).toContain("gpt-5.4");
  });

  it("lazily lists nested historical child subagents inside SubagentPeek from its hydrated projection", async () => {
    const onPeekSubagent = vi.fn();
    mockProjection.current = {
      projection: {
        thread: {
          id: "historical-middle",
          title: "Middle audit",
          projectId: "project-1",
          modelSelection: { instanceId: "codex", model: "gpt-5.4" },
          routing: null,
        },
        subagents: [
          {
            id: "sub-leaf",
            threadId: "historical-middle",
            childThreadId: "historical-leaf",
            title: "Leaf verification",
            prompt: "Verify leaf",
            status: "completed",
            origin: "provider_native",
            providerInstanceId: "codex",
            model: "gpt-5.4",
            result: "Verified",
            startedAt: null,
            completedAt: null,
          },
        ],
        turnItems: [],
        providerThreads: [],
      },
    };
    await act(() =>
      root.render(
        <SubagentPeek
          thread={null}
          environmentId={"host" as never}
          threadId={"historical-middle" as never}
          projectId={"project-1" as never}
          entry={entry("historical-middle", {
            title: "Middle audit",
            status: "completed",
            shellLoaded: false,
          })}
          shells={[]}
          onPeekSubagent={onPeekSubagent}
          parentTitle="Worker"
          onClose={vi.fn()}
        />,
      ),
    );
    const chip = container.querySelector<HTMLButtonElement>(".sws-subagents-chip")!;
    expect(chip).not.toBeNull();
    expect(chip.getAttribute("aria-label")).toContain("1 subagent");
    await act(async () => chip.click());
    const history = document.querySelector<HTMLDetailsElement>("[data-subagent-history]")!;
    expect(history).not.toBeNull();
    expect(history.textContent).toContain("Leaf verification");
    const rowButton = history.querySelector<HTMLButtonElement>("button.sws-subagent-row")!;
    await act(async () => rowButton.click());
    expect(onPeekSubagent).toHaveBeenCalledWith("historical-leaf");
  });
});

it("counts only running execution as working and lists each other state", async () => {
  await act(() =>
    root.render(
      <SubagentsChip
        environmentId="host"
        entries={[
          entry("finished", { status: "completed" }),
          entry("queued", { status: "pending" }),
          entry("dependency", { status: "waiting" }),
          entry("unknown", { status: "unknown" }),
          entry("busy"),
        ]}
        onPeek={vi.fn()}
      />,
    ),
  );
  const button = container.querySelector<HTMLButtonElement>(".sws-subagents-chip")!;
  expect(button.getAttribute("aria-label")).toBe(
    "5 subagents, 1 working · 1 queued · 1 waiting on work · 1 completed · 1 unknown",
  );
  await act(async () => button.click());
  expect(document.querySelector('[aria-label="Subagents"]')?.textContent).not.toContain(
    "finishedDone",
  );
  const history = document.querySelector<HTMLDetailsElement>("[data-subagent-history]")!;
  expect(history.open).toBe(false);
  expect(history.textContent).toContain("finishedDone");
});

it("preserves ancestry around active children and resets history visibility when the thread changes", async () => {
  const onPeek = vi.fn();
  const renderEntries = (entries: SubagentEntry[]) =>
    act(() =>
      root.render(<SubagentsChip environmentId="host" entries={entries} onPeek={onPeek} />),
    );
  await renderEntries([
    entry("old", { status: "completed" }),
    entry("parent", { status: "completed" }),
    entry("child", { depth: 1 }),
  ]);
  await act(async () => container.querySelector<HTMLButtonElement>(".sws-subagents-chip")!.click());
  const rows = [...document.querySelectorAll('[aria-label="Subagents"] li')];
  expect(rows.map((r) => r.textContent)).toEqual([
    expect.stringContaining("parentDone"),
    expect.stringContaining("childWorking"),
  ]);
  expect((rows[1] as HTMLElement).style.paddingInlineStart).toBe("14px");
  await act(async () => rows[1]!.querySelector<HTMLButtonElement>("button")!.click());
  expect(onPeek).toHaveBeenCalledWith("child");
  await renderEntries([entry("new-thread-only")]);
  await act(async () => container.querySelector<HTMLButtonElement>(".sws-subagents-chip")!.click());
  expect(document.body.textContent).toContain("new-thread-only");
  expect(document.body.textContent).not.toContain("parentDone");
  expect(document.querySelector("[data-subagent-history]")).toBeNull();
});
