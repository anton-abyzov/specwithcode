// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, ProjectId } from "@specweave-studio/contracts";

const t = (input: number, cached: number | null, output: number, cost: number | null = null) => ({
  inputTokens: input,
  outputTokens: output,
  totalTokens: input + output,
  cachedInputTokens: cached,
  cacheCreationTokens: cached === null ? null : 10,
  reasoningTokens: 0,
  equivalentCostUsd: cost,
});
const state = vi.hoisted(() => ({
  ratio: null as number | null | undefined,
  partial: false,
  isFailure: false,
  isPending: false,
  noReport: false,
  refresh: vi.fn(),
  costUnknown: 2,
  folder: null as unknown,
  threads: [] as unknown[],
  daily: [] as unknown[] | undefined,
}));
vi.mock("../../studio/projectWorkspace", () => ({ projectWorkspace: { usage: () => ({}) } }));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({
    refresh: state.refresh,
    isPending: state.isPending,
    isFailure: state.isFailure,
    error: null,
    data: state.noReport
      ? null
      : {
          readAt: new Date().toISOString(),
          cacheReadRatio: state.ratio,
          coverage: {
            threads: 2,
            threadsWithUsage: 2,
            missingThreads: 0,
            partialTurns: state.partial ? 1 : 0,
            missingTurns: 0,
            costUnknownTurns: state.costUnknown,
            completeTurns: 2,
          },
          totals: t(100, 80, 30),
          models: [],
          threads: state.threads,
          daily: state.daily,
          folderSessions: state.folder,
        },
  }),
}));
vi.mock("./shell/ProjectUsageIndicator", () => ({
  SubscriptionUsageSummary: () => <div data-testid="subscription-usage" />,
}));
vi.mock("./shell/HostLimits", () => ({
  HostLimits: (props: { projectEnvironmentId: string }) => (
    <div data-testid="host-limits" data-project-host={props.projectEnvironmentId} />
  ),
}));
import { ProjectUsage } from "./ProjectUsage";

const thread = (
  id: string,
  role: "coordinator" | "worker",
  models: {
    provider: string;
    instance: string;
    model: string | null;
    totals: ReturnType<typeof t>;
  }[],
) => {
  const totalTokens = models.reduce((sum, m) => sum + m.totals.totalTokens, 0);
  return {
    threadId: id,
    title: id,
    role,
    archived: false,
    totals: { ...t(0, 0, 0), totalTokens },
    share: null,
    models: models.map((m) => ({
      provider: m.provider,
      providerInstanceId: m.instance,
      model: m.model,
      totals: m.totals,
    })),
  };
};

let root: Root, container: HTMLDivElement;
beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  state.ratio = null;
  state.partial = false;
  state.isFailure = false;
  state.isPending = false;
  state.noReport = false;
  state.refresh.mockReset();
  state.costUnknown = 2;
  state.folder = null;
  state.daily = [];
  state.threads = [
    thread("Coordinator", "coordinator", [
      {
        provider: "claudeAgent",
        instance: "claudeAgent",
        model: "claude-opus-5.5",
        totals: t(60, 50, 20),
      },
    ]),
    thread("Build", "worker", [
      {
        provider: "claudeAgent",
        instance: "claudeAgent",
        model: "claude-opus-5-5",
        totals: t(40, 30, 10),
      },
    ]),
    thread("Idle", "worker", []),
  ];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  container.remove();
});
async function render() {
  await act(async () =>
    root.render(
      <ProjectUsage
        environmentId={EnvironmentId.make("host")}
        projectId={ProjectId.make("project")}
        onOpenThread={() => {}}
      />,
    ),
  );
}
const summary = (name: string) =>
  [...container.querySelectorAll("dt")].find((e) => e.textContent === name)?.nextElementSibling
    ?.textContent;
const table = (caption: string) =>
  [...container.querySelectorAll("table")].find(
    (element) => element.querySelector("caption")?.textContent === caption,
  );
const rowHeads = (element: Element | undefined) =>
  [...(element?.querySelectorAll("tbody tr > th") ?? [])].map((e) => e.textContent);

describe("Project usage presentation", () => {
  it.each([null, undefined])("keeps unreported cache ratios unknown (%s)", async (ratio) => {
    state.ratio = ratio;
    state.partial = true;
    await render();
    expect(summary("Cache read ratio")).toBe("—");
    expect(container.textContent).toContain("Not reported by every turn");
    expect(container.textContent).toContain("Some usage was not reported");
    expect(container.textContent).toContain("1 turn reported only part of their usage");
  });

  it.each([
    [0, "0.0%"],
    [0.8, "80.0%"],
  ])("renders the server's input-weighted ratio %s without recomputing", async (ratio, text) => {
    state.ratio = ratio as number;
    await render();
    expect(summary("Cache read ratio")).toBe(text);
    expect(summary("Tokens")).toBe("130");
    expect(
      [...(table("Tokens by model")?.querySelectorAll("tfoot td") ?? [])].map((e) => e.textContent),
    ).toEqual(["130", "", "100", "30", "80"]);
    expect(container.textContent).toContain("Input includes cache reads and writes");
    expect(container.textContent).toContain("2 turns have no cost estimate");
    expect(container.querySelector(".project-usage-gaps.project-notice")).toBeNull();
  });

  it("can retry a failed first read and recover to an empty report without inventing totals", async () => {
    vi.useFakeTimers();
    state.noReport = true;
    state.isPending = true;
    await render();
    const refresh = () => container.querySelector<HTMLButtonElement>("button")!;
    const status = () => container.querySelector('[role="status"]')?.textContent;
    const loading = status();
    expect(loading).toBeTruthy();
    expect(refresh().disabled).toBe(true);
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(status()).toBeTruthy();
    expect(status()).not.toBe(loading);

    state.isPending = false;
    state.isFailure = true;
    await render();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(status()).toBeUndefined();
    refresh().click();
    expect(state.refresh).toHaveBeenCalledOnce();

    // A retry can still carry the preceding failure until the new read resolves.
    state.isPending = true;
    await render();
    refresh().click();
    expect(state.refresh).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    state.isPending = false;
    state.isFailure = false;
    state.noReport = false;
    state.threads = [];
    state.costUnknown = 0;
    await render();
    expect(refresh().disabled).toBe(false);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(status()).toMatch(/no usage/i);
    expect(summary("Tokens")).toBeUndefined();
  });

  it("marks a retained report stale when the transport fails without an error message", async () => {
    await render();
    expect(summary("Tokens")).toBe("130");
    state.isPending = true;
    await render();
    expect(summary("Tokens")).toBe("130");
    expect(container.querySelector('[role="status"]')).not.toBeNull();
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    state.isPending = false;
    state.isFailure = true;
    await render();
    expect(summary("Tokens")).toBe("130");
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/previous|last/i);
    state.isFailure = false;
    await render();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("merges model spellings into one named row and hides threads without usage", async () => {
    await render();
    expect(rowHeads(table("Tokens by model"))).toEqual(["Claude Opus 5.5Claude"]);
    const threads = () => [...container.querySelectorAll("table")].at(-1);
    expect(rowHeads(threads())).toEqual(["CoordinatorCoordinator", "BuildThread"]);
    const toggle = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Show 1 thread without usage",
    );
    await act(async () => toggle?.click());
    expect(rowHeads(threads())).toContain("IdleThread");
  });

  it("drops the cache column when no model reports cache reads", async () => {
    state.threads = [
      thread("Build", "worker", [
        {
          provider: "acpRegistry",
          instance: "acpRegistry",
          model: "auto",
          totals: t(40, null, 10),
        },
      ]),
    ];
    await render();
    const models = table("Tokens by model");
    expect([...(models?.querySelectorAll("thead th") ?? [])].map((e) => e.textContent)).toEqual([
      "Model",
      "Tokens",
      "Share",
      "Input",
      "Output",
    ]);
    expect(rowHeads(models)).toEqual(["Chosen by the agentACP agent"]);
    expect(container.textContent).not.toContain("acpRegistry");
  });

  it("keeps an older host's missing split and daily data unknown, not zero", async () => {
    state.daily = undefined;
    state.threads = (state.threads as { models?: unknown }[]).map(
      ({ models: _m, ...rest }) => rest,
    );
    await render();
    expect(summary("Last 7 days")).toBe("—");
    expect(container.textContent).toContain("This host does not report daily usage");
    expect(container.querySelector(".project-usage-trend")).toBeNull();
  });

  it("ends the trend on the host's day when it runs ahead of this browser", async () => {
    const ahead = new Date(Date.now() + 86_400_000);
    const day = `${ahead.getFullYear()}-${String(ahead.getMonth() + 1).padStart(2, "0")}-${String(ahead.getDate()).padStart(2, "0")}`;
    state.daily = [
      {
        day,
        role: "worker",
        provider: "claudeAgent",
        providerInstanceId: "claudeAgent",
        model: "claude-opus-5-5",
        totalTokens: 70,
      },
    ];
    await render();
    expect(summary("Last 7 days")).toBe("70");
  });

  it("counts CLI sessions run in the project folder beside Studio threads", async () => {
    state.folder = {
      hostLabel: "m4",
      windowDays: 90,
      roots: ["/work/app"],
      sessions: 4,
      studioOwnedSessions: 1,
      totals: t(1000, 900, 100, 1.5),
      providers: [],
      models: [
        { provider: "claude", model: "claude-opus-5", totals: t(900, 850, 90) },
        { provider: "codex", model: "gpt-5.5", totals: t(100, 50, 10) },
      ],
    };
    await render();
    expect(summary("Tokens")).toBe("1.23K");
    expect(container.textContent).toContain("2 threads · 4 CLI sessions");
    expect(rowHeads(table("Tokens by harness"))).toEqual([
      "ClaudeCLI sessions · Coordinator · Threads",
      "CodexCLI sessions",
    ]);
    expect(rowHeads(table("Tokens by model"))).toEqual([
      "Claude Opus",
      "Claude Opus 5Claude",
      "Claude Opus 5.5Claude",
      "GPT-5.5Codex",
    ]);
  });
});
