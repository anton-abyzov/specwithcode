import type { ProjectAttention } from "@specweave-studio/client-runtime/state/projectAttention";
import type { ThreadDelegationState } from "@specweave-studio/client-runtime/state/thread-delegation";
import { describe, expect, it } from "vite-plus/test";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import {
  attentionActionWord,
  buildChatGroups,
  buildThreadPaneGroups,
  chatListOptionsAreDefault,
  dateBucket,
  DEFAULT_CHAT_LIST_OPTIONS,
  hiddenWaiting,
  isOrchestratorThreadId,
  modelLabel,
  parseChatListOptions,
  parseThreadSort,
  providerShortLabel,
  shortModelName,
  threadAttentionOpenTarget,
  threadAttentionWord,
  threadRowLead,
  threadsSummary,
  threadStatusWord,
  threadTone,
  waitingCount,
  runFailureReason,
} from "./shellModel";
import { unreachableEnvironmentIds } from "../state/environments";
import { threadBackgroundWait } from "@specweave-studio/client-runtime/state/projectAttention";
import { threadCardStatus } from "./projectThreadCards";
import {
  resolveSidebarThreadStatus,
  resolveThreadAlertStatus,
  resolveThreadStatusPill,
} from "../components/Sidebar.logic";

type ThreadOverrides = Omit<Partial<EnvironmentThreadShell>, "id"> & { id?: string };
function thread(overrides: ThreadOverrides = {}): EnvironmentThreadShell {
  return {
    id: "worker-1",
    environmentId: "host-1",
    projectId: "project-1",
    title: "Worker",
    runtime: null,
    latestRun: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    lineage: { relationshipToParent: null },
    pullRequests: [],
    createdAt: "2026-10-01T00:00:00Z",
    updatedAt: "2026-10-09T00:00:00Z",
    modelSelection: { instanceId: "codex", model: "gpt-6-astra" },
    ...overrides,
  } as EnvironmentThreadShell;
}
const running = { status: "running" } as EnvironmentThreadShell["runtime"];
const failed = { status: "failed", lastErrorClass: null } as EnvironmentThreadShell["runtime"];
// Local noon, so calendar-day buckets do not depend on the runner's time zone.
const now = new Date(2026, 9, 10, 12, 0, 0).getTime();
const at = (daysAgo: number, hour = 9) =>
  new Date(2026, 9, 10 - daysAgo, 0, Math.round(hour * 60), 0).toISOString();
const projectLabel = (t: EnvironmentThreadShell) => String(t.projectId);

describe("model and provider names", () => {
  it("says a model the way people do", () => {
    expect(shortModelName("claude-opus-5-5")).toBe("Opus 5.5");
    expect(shortModelName("claude-opus-5-5[1m]")).toBe("Opus 5.5");
    expect(shortModelName("claude-haiku-4-5-20251001")).toBe("Haiku 4.5");
    expect(shortModelName("claude-3-5-sonnet-latest")).toBe("Sonnet 3.5");
    expect(shortModelName("gpt-6-astra")).toBe("GPT-6 Astra");
    expect(shortModelName("gpt-5.2-codex")).toBe("GPT-5.2 Codex");
    expect(shortModelName("grok-code-fast-2")).toBe("Grok Code Fast 2");
    expect(shortModelName("openrouter/gemini-3-pro-preview")).toBe("Gemini 3 Pro");
    expect(shortModelName("  ")).toBe("Model not set");
  });
  it("names the agent behind a registry instance, never the transport", () => {
    expect(
      providerShortLabel(
        { driverKind: "acpRegistry", displayName: "GitHub Copilot", acpRegistryAgentId: "copilot" },
        "acp-1",
      ),
    ).toBe("Copilot");
    expect(providerShortLabel({ driverKind: "claudeAgent", displayName: "Work" }, "work")).toBe(
      "Claude Code",
    );
    // An open model run through Claude Code is named for its vendor.
    expect(
      providerShortLabel(
        { driverKind: "claudeAgent", displayName: "My route", openModelPreset: "deepseek" },
        "claudeAgent_deepseek",
      ),
    ).toBe("DeepSeek");
    expect(providerShortLabel({ driverKind: "codex", displayName: "Codex 2" }, "codex2")).toBe(
      "Codex",
    );
  });
  it("does not say the provider twice", () => {
    const claude = {
      driverKind: "claudeAgent",
      displayName: "Claude",
      models: [{ slug: "claude-opus-5-5", name: "Claude Opus 5.5" }],
    };
    expect(modelLabel(claude, "claudeAgent", "claude-opus-5-5")).toEqual({
      provider: "Claude Code",
      model: "Opus 5.5",
      full: "Claude Code · Opus 5.5",
    });
    expect(modelLabel(null, "grok", "grok-code-fast-2").model).toBe("Grok Code Fast 2");
    expect(modelLabel(null, "codex", "gpt-6-astra").full).toBe("Codex · GPT-6 Astra");
    // A draft with no provider yet never shows the placeholder id.
    expect(modelLabel(null, "studio_no_provider", "")).toEqual({
      provider: "",
      model: "Choose a model",
      full: "Choose a model",
    });
    // A model named only for its provider keeps its name.
    expect(modelLabel(null, "grok", "grok").model).toBe("Grok");
    expect(modelLabel(null, "grok", "grok-5")).toEqual({
      provider: "Grok Build",
      model: "Grok 5",
      full: "Grok Build · Grok 5",
    });
    // The built-in model, and an older host or CLI that still calls it "Grok Build":
    // never the same words twice (1639 AC-03).
    const grok = (name: string) => ({
      driverKind: "grok",
      displayName: "Grok Build",
      models: [{ slug: "grok-build", name }],
    });
    expect(modelLabel(grok("Default"), "grok", "grok-build")).toEqual({
      provider: "Grok Build",
      model: "Default",
      full: "Grok Build · Default",
    });
    expect(modelLabel(grok("Grok Build"), "grok", "grok-build").full).toBe("Grok Build · Default");
    expect(modelLabel(null, "grok", "grok-build").full).toBe("Grok Build · Default");
    expect(
      modelLabel({ driverKind: "cursor", displayName: "Cursor" }, "cursor", "composer-2.5").full,
    ).toBe("Grok Build · Composer 2.5");
  });
  it("names the harness apart from the model's maker", () => {
    const copilot = {
      driverKind: "acpRegistry",
      displayName: "GitHub Copilot",
      acpRegistryAgentId: "copilot",
      models: [{ slug: "claude-opus-5.5", name: "Claude Opus 5.5" }],
    };
    expect(modelLabel(copilot, "copilot-0889", "claude-opus-5.5")).toEqual({
      provider: "Copilot",
      model: "Claude Opus 5.5",
      full: "Copilot · Claude Opus 5.5",
    });
    // Before the host's catalogue answers, the slug alone still names the maker.
    expect(modelLabel(null, "copilot-0889", "claude-opus-5.5").full).toBe(
      "Copilot · Claude Opus 5.5",
    );
    expect(modelLabel(null, "claudeAgent", "claude-opus-5-5").full).toBe("Claude Code · Opus 5.5");
  });
  it("names Gemini CLI and Antigravity as harnesses, with or without the instance (1761)", () => {
    const gemini = {
      driverKind: "acpRegistry",
      displayName: "Gemini CLI",
      acpRegistryAgentId: "gemini",
      models: [{ slug: "gemini-4-neon", name: "Gemini 4 Neon" }],
    };
    expect(providerShortLabel(gemini, "acpRegistry_gemini_cli")).toBe("Gemini CLI");
    expect(modelLabel(gemini, "acpRegistry_gemini_cli", "gemini-4-neon").provider).toBe(
      "Gemini CLI",
    );
    const antigravity = { driverKind: "antigravity", displayName: "Antigravity" };
    expect(providerShortLabel(antigravity, "antigravity")).toBe("Antigravity");
    // An instance on another machine, or removed, keeps the same name.
    expect(providerShortLabel(null, "antigravity")).toBe("Antigravity");
    expect(providerShortLabel(null, "antigravity_work")).toBe("Antigravity");
    expect(providerShortLabel(null, "acpRegistry_gemini_cli")).toBe("Gemini CLI");
  });
});

describe("chats in the sidebar", () => {
  it("buckets by the viewer's calendar days", () => {
    expect(dateBucket(at(0, 1), now)).toBe("Today");
    expect(dateBucket(at(1, 23), now)).toBe("Yesterday");
    expect(dateBucket(at(7), now)).toBe("Previous 7 days");
    expect(dateBucket(at(8), now)).toBe("Previous 30 days");
    expect(dateBucket(at(31), now)).toBe("Older");
    expect(dateBucket("not a date", now)).toBe("Older");
  });
  it("lists chats under date headings, newest first, without empty headings", () => {
    const groups = buildChatGroups(
      [
        thread({ id: "a", createdAt: at(0, 8) }),
        thread({ id: "b", createdAt: at(0, 10) }),
        thread({ id: "c", createdAt: at(3) }),
        thread({ id: "d", createdAt: at(40) }),
      ],
      DEFAULT_CHAT_LIST_OPTIONS,
      { now, projectLabel },
    );
    expect(groups.map((g) => [g.label, g.threads.map((t) => t.id)])).toEqual([
      ["Today", ["b", "a"]],
      ["Previous 7 days", ["c"]],
      ["Older", ["d"]],
    ]);
  });
  it("never lists an orchestrator, an archived or a deleted session", () => {
    const groups = buildChatGroups(
      [
        thread({ id: "project-coordinator:p1" }),
        thread({ id: "gone", deletedAt: at(0) }),
        thread({ id: "stored", archivedAt: at(0) }),
        thread({ id: "kept" }),
      ],
      { ...DEFAULT_CHAT_LIST_OPTIONS, status: "all", groupBy: "none" },
      { now, projectLabel },
    );
    expect(groups.flatMap((g) => g.threads.map((t) => t.id))).toEqual(["kept"]);
    expect(isOrchestratorThreadId("project-coordinator:p1")).toBe(true);
    expect(isOrchestratorThreadId("worker-1")).toBe(false);
  });
  it("filters by status, recency and title", () => {
    const rows = [
      thread({ id: "ask", hasPendingUserInput: true, createdAt: at(0), title: "Deploy fix" }),
      thread({ id: "done", settledOverride: "settled", createdAt: at(0), title: "Old deploy" }),
      thread({ id: "stale", createdAt: at(20), title: "Deploy notes" }),
    ];
    const ids = (options: Parameters<typeof buildChatGroups>[1], query?: string) =>
      buildChatGroups(
        rows,
        { ...options, groupBy: "none" },
        { now, projectLabel, ...(query === undefined ? {} : { query }) },
      ).flatMap((g) => g.threads.map((t) => t.id));
    expect(ids(DEFAULT_CHAT_LIST_OPTIONS)).toEqual(["ask", "stale"]);
    expect(ids({ ...DEFAULT_CHAT_LIST_OPTIONS, status: "waiting" })).toEqual(["ask"]);
    expect(ids({ ...DEFAULT_CHAT_LIST_OPTIONS, status: "resolved" })).toEqual(["done"]);
    expect(ids({ ...DEFAULT_CHAT_LIST_OPTIONS, status: "all", activity: "7d" })).toEqual([
      "ask",
      "done",
    ]);
    expect(ids({ ...DEFAULT_CHAT_LIST_OPTIONS, status: "all" }, "NOTES")).toEqual(["stale"]);
  });
  it("groups by project in name order and by status in attention order", () => {
    const rows = [
      thread({ id: "z", projectId: "zeta" as never }),
      thread({ id: "a", projectId: "alpha" as never, runtime: running }),
      thread({ id: "w", projectId: "alpha" as never, hasPendingApprovals: true }),
    ];
    expect(
      buildChatGroups(
        rows,
        { ...DEFAULT_CHAT_LIST_OPTIONS, groupBy: "project" },
        {
          now,
          projectLabel,
        },
      ).map((g) => g.label),
    ).toEqual(["alpha", "zeta"]);
    expect(
      buildChatGroups(
        rows,
        { ...DEFAULT_CHAT_LIST_OPTIONS, groupBy: "status" },
        {
          now,
          projectLabel,
        },
      ).map((g) => g.label),
    ).toEqual(["Needs you", "Working", "Planned & paused"]);
  });
  it("sorts by name or creation when asked", () => {
    const rows = [
      thread({ id: "1", title: "beta 10", createdAt: at(5) }),
      thread({ id: "2", title: "Alpha", createdAt: at(1) }),
      thread({ id: "3", title: "beta 2", createdAt: at(9) }),
    ];
    const ids = (sortBy: "title" | "created") =>
      buildChatGroups(
        rows,
        { ...DEFAULT_CHAT_LIST_OPTIONS, groupBy: "none", sortBy },
        {
          now,
          projectLabel,
        },
      )[0]!.threads.map((t) => t.id);
    expect(ids("title")).toEqual(["2", "3", "1"]);
    expect(ids("created")).toEqual(["2", "1", "3"]);
  });
  it("keeps a subagent's own thread out of the chat list", () => {
    const rows = [
      thread({ id: "chat" }),
      thread({
        id: "helper",
        lineage: { relationshipToParent: "subagent" } as EnvironmentThreadShell["lineage"],
      }),
    ];
    const groups = buildChatGroups(
      rows,
      { ...DEFAULT_CHAT_LIST_OPTIONS, groupBy: "none" },
      { now, projectLabel },
    );
    expect(groups.flatMap((group) => group.threads.map((t) => t.id))).toEqual(["chat"]);
  });
  it("leaves a project's own threads to the project unless asked to show them", () => {
    const rows = [
      thread({ id: "chat", createdAt: at(0, 9) }),
      thread({ id: "worker", projectId: "atlas" as never, createdAt: at(0, 10) }),
      thread({ id: "older", createdAt: at(3) }),
    ];
    const isProjectThread = (t: EnvironmentThreadShell) => t.projectId === "atlas";
    const view = (options: Parameters<typeof buildChatGroups>[1]) =>
      buildChatGroups(rows, options, { now, projectLabel, isProjectThread }).map((g) => [
        g.label,
        g.threads.map((t) => t.id),
      ]);
    expect(view(DEFAULT_CHAT_LIST_OPTIONS)).toEqual([
      ["Today", ["chat"]],
      ["Previous 7 days", ["older"]],
    ]);
    expect(view({ ...DEFAULT_CHAT_LIST_OPTIONS, projectThreads: "show" })).toEqual([
      ["Today", ["worker", "chat"]],
      ["Previous 7 days", ["older"]],
    ]);
    // Without a way to tell, every chat is a regular one.
    expect(
      buildChatGroups(rows, DEFAULT_CHAT_LIST_OPTIONS, { now, projectLabel }).flatMap((g) =>
        g.threads.map((t) => t.id),
      ),
    ).toEqual(["worker", "chat", "older"]);
    // A project's own threads hidden leaves no chats, and no empty heading either.
    expect(
      buildChatGroups([rows[1]!], DEFAULT_CHAT_LIST_OPTIONS, {
        now,
        projectLabel,
        isProjectThread,
      }),
    ).toEqual([]);
  });
  it("keeps busy chats in place through streamed items, tool calls and status changes", () => {
    // Three workers started this morning, the way delegated lanes appear.
    let rows = [
      thread({ id: "lane-a", title: "0949 Folder copy", createdAt: at(0, 8) }),
      thread({ id: "lane-b", title: "0948 Link projects", createdAt: at(0, 9) }),
      thread({ id: "lane-c", title: "0951 Machine grants", createdAt: at(0, 10) }),
      thread({ id: "quiet", title: "Current time", createdAt: at(1, 15) }),
    ];
    const view = () =>
      buildChatGroups(rows, DEFAULT_CHAT_LIST_OPTIONS, { now, projectLabel }).map((g) => [
        g.label,
        g.threads.map((t) => t.id),
      ]);
    const before = view();
    expect(before).toEqual([
      ["Today", ["lane-c", "lane-b", "lane-a"]],
      ["Yesterday", ["quiet"]],
    ]);
    // Interleaved server events: each one moves `updatedAt` forward on one row.
    const events: Array<[string, Partial<EnvironmentThreadShell>]> = [
      ["lane-a", { runtime: running, updatedAt: at(0, 11) }],
      ["lane-b", { updatedAt: at(0, 11.1) }],
      ["quiet", { runtime: running, updatedAt: at(0, 11.2) }],
      ["lane-a", { pendingBackgroundTasks: [{}] as never, updatedAt: at(0, 11.3) }],
      ["lane-c", { hasPendingApprovals: true, updatedAt: at(0, 11.4) }],
      ["lane-b", { runtime: failed, updatedAt: at(0, 11.5) }],
      ["lane-c", { hasPendingApprovals: false, runtime: null, updatedAt: at(0, 11.6) }],
    ];
    for (const [id, change] of events) {
      rows = rows.map((t) => (t.id === id ? { ...t, ...change } : t));
      expect(view()).toEqual(before);
    }
    // Nothing is frozen: the rows carry the newest state.
    const shown = buildChatGroups(rows, DEFAULT_CHAT_LIST_OPTIONS, { now, projectLabel })
      .flatMap((g) => g.threads)
      .find((t) => t.id === "lane-b");
    expect(shown?.runtime).toBe(failed);
  });
  it("moves a chat only when it is asked for work, and keeps ties in a fixed order", () => {
    const same = at(0, 9);
    let rows = [
      thread({ id: "b", createdAt: same }),
      thread({ id: "a", createdAt: same }),
      thread({ id: "c", createdAt: at(0, 8) }),
    ];
    const ids = () =>
      buildChatGroups(
        rows,
        { ...DEFAULT_CHAT_LIST_OPTIONS, groupBy: "none" },
        { now, projectLabel },
      )[0]!.threads.map((t) => t.id);
    expect(ids()).toEqual(["a", "b", "c"]);
    // Equal keys keep the id order whichever row the server sent last.
    rows = [rows[1]!, rows[2]!, { ...rows[0]!, updatedAt: at(0, 11) }];
    expect(ids()).toEqual(["a", "b", "c"]);
    // The person sends a message in the oldest chat: it comes to the top.
    rows = rows.map((t) => (t.id === "c" ? { ...t, latestUserMessageAt: at(0, 11.5) } : t));
    expect(ids()).toEqual(["c", "a", "b"]);
    // A coordinator hands "b" a new turn: that is new work, so it moves too.
    rows = rows.map((t) =>
      t.id === "b" ? { ...t, latestRun: { requestedAt: at(0, 11.7) } as never } : t,
    );
    expect(ids()).toEqual(["b", "c", "a"]);
    // A new chat starts on top.
    rows = [...rows, thread({ id: "new", createdAt: at(0, 11.9) })];
    expect(ids()).toEqual(["new", "b", "c", "a"]);
  });
  it("reads saved options defensively", () => {
    expect(parseChatListOptions(null)).toEqual(DEFAULT_CHAT_LIST_OPTIONS);
    expect(parseChatListOptions({ status: "resolved", groupBy: "nonsense", sortBy: 7 })).toEqual({
      ...DEFAULT_CHAT_LIST_OPTIONS,
      status: "resolved",
    });
    // Options saved before the project-thread choice existed keep their other picks.
    expect(
      parseChatListOptions({ status: "all", activity: "7d", groupBy: "none", sortBy: "title" }),
    ).toEqual({
      status: "all",
      activity: "7d",
      projectThreads: "hide",
      groupBy: "none",
      sortBy: "title",
    });
    expect(parseChatListOptions({ projectThreads: "show" }).projectThreads).toBe("show");
    expect(parseChatListOptions({ projectThreads: "maybe" }).projectThreads).toBe("hide");
    expect(chatListOptionsAreDefault(DEFAULT_CHAT_LIST_OPTIONS)).toBe(true);
    expect(
      chatListOptionsAreDefault({ ...DEFAULT_CHAT_LIST_OPTIONS, projectThreads: "show" }),
    ).toBe(false);
    expect(chatListOptionsAreDefault({ ...DEFAULT_CHAT_LIST_OPTIONS, groupBy: "project" })).toBe(
      false,
    );
  });
});

describe("a project's Threads pane", () => {
  const rows = [
    thread({ id: "idle-old", updatedAt: at(4), title: "b" }),
    thread({ id: "idle-new", updatedAt: at(0), title: "a" }),
    thread({ id: "busy", runtime: running }),
    thread({ id: "ask", hasPendingApprovals: true }),
    thread({ id: "done", settledOverride: "settled" }),
    thread({ id: "stored", archivedAt: at(0) }),
  ];
  it("orders the headings by who has to act", () => {
    expect(
      buildThreadPaneGroups(rows, "activity").map((g) => [g.group, g.threads.map((t) => t.id)]),
    ).toEqual([
      ["Needs you", ["ask"]],
      ["Working", ["busy"]],
      ["Waiting", []],
      ["Failed", []],
      ["Stopped", []],
      ["Planned", ["idle-new", "idle-old"]],
      ["Unknown", []],
      ["Finished", []],
      ["Resolved", ["done", "stored"]],
    ]);
  });
  it("sorts inside a heading by the chosen order and narrows by title", () => {
    const planned = (sort: Parameters<typeof buildThreadPaneGroups>[1], query?: string) =>
      buildThreadPaneGroups(rows, sort, query)
        .find((g) => g.group === "Planned")
        ?.threads.map((t) => t.id);
    expect(planned("title")).toEqual(["idle-new", "idle-old"]);
    expect(planned("activity", "B")).toEqual(["idle-old"]);
    const byModel = buildThreadPaneGroups(
      [
        thread({ id: "g", modelSelection: { instanceId: "grok", model: "grok-5" } as never }),
        thread({ id: "c", modelSelection: { instanceId: "claudeAgent", model: "x" } as never }),
      ],
      "model",
    ).find((g) => g.group === "Planned");
    expect(byModel?.threads.map((t) => t.id)).toEqual(["c", "g"]);
    expect(parseThreadSort("model")).toBe("model");
    expect(parseThreadSort("sideways")).toBe("activity");
  });
  it("reads activity at most once per shell when sorting a large group", () => {
    let reads = 0;
    const rows = Array.from({ length: 500 }, (_, i) => {
      const requested = at((i * 37) % 101);
      return {
        ...thread({ id: String(i), createdAt: at(120) }),
        get latestUserMessageAt() {
          reads++;
          return requested;
        },
      };
    });
    const planned = buildThreadPaneGroups(rows, "activity").find((g) => g.group === "Planned")!;
    expect(planned.threads).toHaveLength(rows.length);
    expect(planned.threads[0]?.id).toBe("0");
    expect(reads).toBeLessThanOrEqual(rows.length);
    const updated = { ...rows[1]!, latestUserMessageAt: at(-1) };
    const next = buildThreadPaneGroups([rows[0]!, updated], "activity");
    expect(next.find((g) => g.group === "Planned")?.threads[0]).toBe(updated);
  });

  it("keeps busy rows still while their turns stream, moving one only when it takes on new work", () => {
    const busy = (
      id: string,
      createdDaysAgo: number,
      askedDaysAgo: number,
      updatedDaysAgo: number,
    ) =>
      thread({
        id,
        runtime: running,
        createdAt: at(createdDaysAgo),
        updatedAt: at(updatedDaysAgo),
        latestRun: { requestedAt: at(askedDaysAgo) } as never,
      });
    const working = (rows: EnvironmentThreadShell[]) =>
      buildThreadPaneGroups(rows, "activity")
        .find((g) => g.group === "Working")
        ?.threads.map((t) => t.id);
    // a's turn started after b's; a streamed item updates b, which must not move it up.
    expect(working([busy("a", 9, 1, 1), busy("b", 9, 5, 0)])).toEqual(["a", "b"]);
    expect(working([busy("a", 9, 1, 1), busy("b", 9, 5, 1)])).toEqual(["a", "b"]);
    // A new turn on b is new work: b moves to the top.
    expect(working([busy("a", 9, 1, 1), busy("b", 9, 0, 0)])).toEqual(["b", "a"]);
  });
  it("counts as working only what the list shows, never the coordinator's own wait", () => {
    const wait = {
      coordinator: false,
      working: false,
      waits: ["Waiting for CI"],
      actions: [],
    } as unknown as ProjectAttention["roots"][number];
    const attention = {
      roots: [wait, { ...wait, coordinator: true }],
      working: 2,
      count: 0,
      complete: true,
      staleCount: 0,
      label: "",
    } as unknown as ProjectAttention;
    expect(threadsSummary([], 0, undefined, undefined, attention)).toBe(
      "Nothing needs you · 2 working · 1 waiting.",
    );
  });
  it("keeps the project's count under a machine filter and says how many are on that machine", () => {
    const ask = {
      coordinator: false,
      working: false,
      actions: [{ reason: "input" }],
    } as unknown as ProjectAttention["roots"][number];
    const attention = {
      roots: [ask, ask, { ...ask, coordinator: true }],
      working: 4,
      count: 3,
      complete: true,
      staleCount: 0,
      label: "3 need you",
    } as unknown as ProjectAttention;
    expect(
      threadsSummary([], 0, undefined, undefined, attention, false, { count: 1, label: "m4" }),
    ).toBe("3 need you (1 coordinator, 2 workers), 1 on m4 · 4 working.");
    // Everything waiting is on the filtered machine, so there is nothing to add.
    expect(
      threadsSummary([], 0, undefined, undefined, attention, false, { count: 3, label: "m4" }),
    ).toBe("3 need you (1 coordinator, 2 workers) · 4 working.");
  });
  it("leads a row with a status word only when the thread wants something", () => {
    expect(threadStatusWord(thread({ hasPendingApprovals: true }))).toBe("Approval requested");
    expect(threadStatusWord(thread({ hasPendingUserInput: true }))).toBe("Answer needed");
    expect(threadStatusWord(thread())).toBeNull();
    expect(threadStatusWord(thread({ settledOverride: "settled" }))).toBeNull();
    // Held messages say so on the row, in their own quiet tone: nobody is asked anything.
    expect(threadStatusWord(thread({ heldQueuedCount: 3 }))).toBe("Queue held");
    expect(threadTone(thread({ heldQueuedCount: 3 }))).toBe("held");
    expect(waitingCount([thread({ heldQueuedCount: 3 })])).toBe(0);
  });
  it("names the subagent that puts a quiet parent under Needs you", () => {
    const parent = thread({ id: "parent" });
    const action = (threadId: string, title: string) => ({
      key: threadId,
      environmentId: "host-1",
      projectId: "project-1",
      threadId,
      reason: "input" as const,
      generation: "g",
      revision: "r",
      title,
      freshness: "live" as const,
    });
    const attention = (actions: ReturnType<typeof action>[]) => ({
      roots: [
        {
          key: "parent",
          thread: parent,
          coordinator: false,
          freshness: "live" as const,
          actions,
          working: false,
          descendantWorking: false,
        },
      ],
      count: actions.length > 0 ? 1 : 0,
      working: 0,
      complete: true,
      staleCount: 0,
      label: "1 needs you",
    });
    expect(threadAttentionWord(parent, attention([action("child", "1048 fresh review")]))).toBe(
      "Answer needed · 1048 fresh review",
    );
    expect(threadAttentionWord(parent, attention([action("a", "One"), action("b", "Two")]))).toBe(
      "2 subagents need your input",
    );
    // The thread's own question is said by its own status word.
    expect(threadAttentionWord(parent, attention([action("parent", "Worker")]))).toBeNull();
    expect(threadAttentionWord(parent, attention([]))).toBeNull();
    expect(threadAttentionWord(parent)).toBeNull();
  });
  it("opens the subagent whose ask alone puts its parent under Needs you", () => {
    const parent = thread({ id: "parent" });
    const action = (threadId: string, environmentId = "host-1") => ({
      key: threadId,
      environmentId,
      projectId: "project-1",
      threadId,
      reason: "approval" as const,
      generation: "g",
      revision: "r",
      title: threadId,
      freshness: "live" as const,
    });
    const attention = (actions: ReturnType<typeof action>[]): ProjectAttention => ({
      roots: [
        {
          key: "parent",
          thread: parent,
          coordinator: false,
          freshness: "live",
          actions,
          working: false,
          descendantWorking: false,
        },
      ],
      count: actions.length > 0 ? 1 : 0,
      working: 0,
      complete: true,
      staleCount: 0,
      label: "1 needs you",
    });
    expect(threadAttentionOpenTarget(parent, attention([action("child")]))).toBe("child");
    // Several subagents ask: the first to ask opens.
    expect(threadAttentionOpenTarget(parent, attention([action("a"), action("b")]))).toBe("a");
    // The thread's own ask is answered on the thread itself.
    expect(
      threadAttentionOpenTarget(parent, attention([action("child"), action("parent")])),
    ).toBeNull();
    // A subagent on another machine is not one the pane can open beside its parent.
    expect(threadAttentionOpenTarget(parent, attention([action("child", "host-2")]))).toBeNull();
    expect(threadAttentionOpenTarget(parent, attention([]))).toBeNull();
    expect(threadAttentionOpenTarget(parent)).toBeNull();
  });
  it("gives each row one status tone", () => {
    expect(threadTone(thread({ hasPendingUserInput: true }))).toBe("waiting");
    expect(threadTone(thread({ runtime: failed }))).toBe("failed");
    expect(threadTone(thread({ runtime: running }))).toBe("working");
    expect(threadTone(thread({ settledOverride: "settled" }))).toBe("resolved");
    expect(threadTone(thread())).toBe("idle");
  });
});

describe("resolved historical failures", () => {
  it.each(["usage_limit", "provider_error"])(
    "removes %s attention and status wording",
    (lastErrorClass) => {
      const resolved = thread({
        settledOverride: "settled",
        runtime: { status: "failed", lastErrorClass } as EnvironmentThreadShell["runtime"],
      });
      expect(waitingCount([resolved])).toBe(0);
      expect(threadTone(resolved)).toBe("resolved");
      expect(threadStatusWord(resolved)).toBeNull();
      // Reopened, a limit stop waits on the person again; another failure does not.
      expect(waitingCount([{ ...resolved, settledOverride: "active" }])).toBe(
        lastErrorClass === "usage_limit" ? 1 : 0,
      );
    },
  );
});

// October 26: a Muse check failed on a provider limitation and read a red
// "Needs review" under Idle, a request to the person in a group that is not one.
describe("failed runs", () => {
  const providerLimit = {
    status: "failed",
    lastErrorClass: "provider_error",
  } as EnvironmentThreadShell["runtime"];

  it("say what happened under Idle instead of asking for review", () => {
    for (const runtime of [failed, providerLimit]) {
      const row = thread({ runtime });
      expect(threadStatusWord(row)).toBe("Run failed");
      expect(threadTone(row)).toBe("failed");
      expect(waitingCount([row])).toBe(0);
      expect(
        buildThreadPaneGroups([row], "activity")
          .filter((g) => g.threads.length > 0)
          .map((g) => g.group),
      ).toEqual(["Failed"]);
    }
  });
  it("keep the usage-limit wording and the person's real requests", () => {
    const limited = {
      status: "failed",
      lastErrorClass: "usage_limit",
    } as EnvironmentThreadShell["runtime"];
    expect(threadStatusWord(thread({ runtime: limited }))).toBe("Usage limit reached");
    expect(threadTone(thread({ runtime: limited }))).toBe("limited");
    const asking = thread({ runtime: failed, hasPendingApprovals: true });
    expect(threadStatusWord(asking)).toBe("Approval requested");
    expect(buildThreadPaneGroups([asking], "activity")[0]?.threads).toEqual([asking]);
  });
});

describe("blocked threads", () => {
  const blocked = thread({ reportedBlocker: "Ship 1.0.20 today, or wait for the signer?" });

  // November 18, 2026: "Blocked" read as broken work; the row says what to decide.
  it("asks a quiet thread's report blocker as a reply, needing you", () => {
    expect(threadStatusWord(blocked)).toBe(
      "Reply needed · Ship 1.0.20 today, or wait for the signer?",
    );
    expect(threadTone(blocked)).toBe("waiting");
  });

  it("leaves a provider-native subagent's report to its parent agent", () => {
    const subagent = {
      ...blocked,
      lineage: { parentThreadId: "worker-1", relationshipToParent: "subagent" },
      source: { creationSource: "provider" },
    } as unknown as EnvironmentThreadShell;
    expect(threadStatusWord(subagent)).toBeNull();
    expect(threadTone(subagent)).toBe("idle");
  });

  it("leaves a worker's delegated child report to the worker, not a coordinator worker's", () => {
    const child = (parentThreadId: string) =>
      ({
        ...blocked,
        lineage: { parentThreadId, relationshipToParent: "subagent" },
        source: { creationSource: "mcp" },
      }) as unknown as EnvironmentThreadShell;
    expect(threadStatusWord(child("worker-1"))).toBeNull();
    expect(threadStatusWord(child("project-coordinator:project-1"))).toBe(
      "Reply needed · Ship 1.0.20 today, or wait for the signer?",
    );
    expect(threadTone(child("project-coordinator:project-1"))).toBe("waiting");
  });

  it("names an open question card by its prompt, or alone from an older server", () => {
    const asking = (prompt?: string) =>
      thread({
        hasPendingUserInput: true,
        source: {
          pendingRuntimeRequest: {
            id: "ask-user:t:q1",
            kind: "user_input",
            createdAt: null,
            ...(prompt === undefined ? {} : { prompt }),
          },
        },
      } as unknown as Partial<EnvironmentThreadShell>);
    expect(threadStatusWord(asking("Release: Ship now or Wait for review"))).toBe(
      "Answer needed · Release: Ship now or Wait for review",
    );
    expect(threadStatusWord(asking())).toBe("Answer needed");
  });

  it("drops the blocker while the thread runs again or once it is resolved", () => {
    expect(threadStatusWord({ ...blocked, runtime: running })).toBe("Working");
    expect(threadTone({ ...blocked, settledOverride: "settled" })).toBe("resolved");
    expect(threadStatusWord(thread({ reportedBlocker: null }))).toBeNull();
  });
});

describe("threads on this machine while its server catches up", () => {
  it("are never Host offline and still wait on the person", () => {
    const blocked = thread({ reportedBlocker: "Commit these changes, or discard them?" });
    const unreachable = new Set<string>(
      unreachableEnvironmentIds(
        [
          {
            environmentId: blocked.environmentId,
            entry: {
              target: { _tag: "PrimaryConnectionTarget", httpBaseUrl: "http://127.0.0.1:8319" },
            },
            connection: { phase: "reconnecting", lostAt: 0, lastConnectedAt: 0 },
          },
          {
            environmentId: "m1",
            entry: { target: { _tag: "RelayConnectionTarget" } },
            connection: { phase: "reconnecting", lostAt: 0, lastConnectedAt: 0 },
          },
        ] as never,
        // Past the reconnect grace: the remote host is down, this machine is busy.
        90_000,
      ),
    );
    expect([...unreachable]).toEqual(["m1"]);
    const hostOffline = unreachable.has(blocked.environmentId);
    expect(threadStatusWord(blocked, hostOffline)).toBe(
      "Reply needed · Commit these changes, or discard them?",
    );
    expect(threadTone(blocked, hostOffline)).toBe("waiting");
    expect(waitingCount([blocked], unreachable)).toBe(1);
  });
});

describe("threads on an unreachable host", () => {
  const blocked = thread({ reportedBlocker: "Commit these changes, or discard them?" });
  const offline = new Set([blocked.environmentId as string]);

  it("says the host is offline instead of Blocked and does not wait on the person", () => {
    expect(threadStatusWord(blocked, true)).toBe("Host offline");
    expect(threadStatusWord(blocked, true, "offline")).toBe("Host offline");
    // A busy machine is not called offline: its rows say it is not answering.
    expect(threadStatusWord(blocked, true, "not-answering")).toBe("Not answering");
    expect(threadStatusWord(blocked, true, "no-network")).toBe("No network");
    expect(threadTone(blocked, true)).toBe("unknown");
    expect(waitingCount([blocked], offline)).toBe(0);
    expect(threadsSummary([blocked], 0, offline)).toBe("Some machines can't be reached.");
  });

  it("lists it as idle rather than working from a stale runtime", () => {
    const groups = buildThreadPaneGroups(
      [
        blocked,
        thread({
          id: "worker-2",
          reportedBlocker: "Commit these changes, or discard them?",
          runtime: running,
        }),
      ],
      "activity",
      "",
      undefined,
      offline,
    );
    expect(groups.find((g) => g.group === "Unknown")?.threads).toHaveLength(2);
    expect(groups.find((g) => g.group === "Needs you")?.threads).toHaveLength(0);
  });

  it("keeps a thread in its group while its machine reconnects or catches up", () => {
    const working = thread({ id: "worker-3", runtime: running });
    const groupsFor = (freshness: "synchronizing" | "cached" | "empty" | "offline") =>
      buildThreadPaneGroups([blocked, working], "activity", "", undefined, new Set(), {
        roots: [blocked, working].map((root) => ({
          key: root.id,
          thread: root,
          coordinator: false,
          freshness,
          actions: [],
          working: false,
          descendantWorking: false,
        })),
        count: 0,
        working: 0,
        complete: false,
        staleCount: 0,
        label: "Catching up with your machines",
      });
    for (const freshness of ["synchronizing", "cached", "empty"] as const) {
      const groups = groupsFor(freshness);
      expect(groups.find((g) => g.group === "Unknown")?.threads ?? []).toHaveLength(0);
      expect(groups.find((g) => g.group === "Needs you")?.threads).toEqual([blocked]);
      expect(groups.find((g) => g.group === "Working")?.threads).toEqual([working]);
    }
    expect(groupsFor("offline").find((g) => g.group === "Unknown")?.threads).toHaveLength(2);
  });

  it("keeps a resolved thread resolved and is unchanged once the host is back", () => {
    expect(threadTone({ ...blocked, settledOverride: "settled" }, true)).toBe("resolved");
    expect(threadStatusWord({ ...blocked, settledOverride: "settled" }, true)).toBeNull();
    expect(threadStatusWord(blocked, false)).toBe(
      "Reply needed · Commit these changes, or discard them?",
    );
    expect(waitingCount([blocked], new Set())).toBe(1);
  });
});

describe("dependency waiting", () => {
  it.each(["Waiting for CI"])(
    "keeps %s separate from user attention and active working",
    (reason) => {
      const row = thread({ reportedBlocker: reason });
      expect(
        buildThreadPaneGroups([row], "activity").find((g) => g.group === "Waiting")?.threads,
      ).toEqual([row]);
      expect(
        buildThreadPaneGroups([row], "activity").find((g) => g.group === "Working")?.threads,
      ).toEqual([]);
      expect(waitingCount([row])).toBe(0);
      expect(threadStatusWord(row)).toBe(reason);
      expect(threadTone(row)).toBe("background");
    },
  );
  it("a real pending permission outranks a dependency", () => {
    const row = thread({ reportedWait: "Waiting for CI", hasPendingApprovals: true });
    expect(buildThreadPaneGroups([row], "activity")[0]?.threads).toEqual([row]);
    expect(threadStatusWord(row)).toBe("Approval requested");
  });
  it("an answered request's authoritative null suppresses stale legacy row flags", () => {
    const row = thread({
      hasPendingUserInput: true,
      source: { pendingRuntimeRequest: null },
      reportedWait: "Waiting for CI",
    } as unknown as ThreadOverrides);
    expect(waitingCount([row])).toBe(0);
    expect(threadStatusWord(row)).toBe("Waiting for CI");
  });
});

describe("a turn that ended with live background work", () => {
  const worker = (overrides: ThreadOverrides = {}) =>
    thread({
      lineage: {
        relationshipToParent: "subagent",
        parentThreadId: "project-coordinator:p",
      },
      latestRun: { status: "completed" },
      runtime: { ...running, status: "completed", activeRunId: null },
      pendingBackgroundTasks: [
        { taskId: "bfqtwav7c", description: "Wait for console build", kind: "command" },
      ],
      ...overrides,
    } as unknown as ThreadOverrides);

  it("never reads Idle or Done on any surface", () => {
    const row = worker();
    expect(
      buildThreadPaneGroups([row], "activity").find((g) => g.group === "Waiting")?.threads,
    ).toEqual([row]);
    expect(
      buildThreadPaneGroups([row], "activity").find((g) => g.group === "Finished")?.threads,
    ).toEqual([]);
    expect(threadTone(row)).toBe("background");
    expect(threadStatusWord(row)).toBe("Background command running");
    expect(threadCardStatus(row)).toEqual({
      tone: "background",
      label: "Background command running",
    });
    expect(resolveSidebarThreadStatus(row)).toBe("waiting");
    expect(resolveThreadStatusPill({ thread: row })).toMatchObject({ label: "Waiting" });
    expect(waitingCount([row])).toBe(0);
  });

  it("reads Idle again once the roster clears", () => {
    const row = worker({ pendingBackgroundTasks: [] });
    expect(threadTone(row)).toBe("idle");
    expect(threadCardStatus(row).label).toBe("Done");
    expect(resolveSidebarThreadStatus(row)).toBe("ready");
  });

  it.each([
    [
      "a real blocker",
      { reportedBlocker: "Which channel should this go to?" },
      "Needs you",
      "ready",
    ],
    // December 1, 2026: a held queue names itself, but no longer asks the person.
    ["a held queue", { heldQueuedCount: 1 }, "Stopped", "stopped"],
    ["a settled mark", { settledOverride: "settled" }, "Resolved", "ready"],
  ] as const)("lets %s outrank the wait", (_name, overrides, group, expectedSidebarStatus) => {
    const row = worker(overrides as unknown as ThreadOverrides);
    expect(
      buildThreadPaneGroups([row], "activity").find((g) => g.group === group)?.threads,
    ).toEqual([row]);
    expect(threadStatusWord(row)).not.toBe("Background command running");
    expect(resolveSidebarThreadStatus(row)).toBe(expectedSidebarStatus);
    expect(resolveThreadStatusPill({ thread: row })?.label).not.toBe("Waiting");
  });

  it("lets a ready plan outrank the wait on the row and the pill", () => {
    const row = worker({ hasActionableProposedPlan: true });
    expect(threadTone(row)).toBe("waiting");
    expect(resolveSidebarThreadStatus(row)).toBe("ready");
    expect(threadBackgroundWait(row)).toBeNull();
  });

  it("classifies a turn waiting on another thread as Waiting (background tone), not actively working", () => {
    const row = thread({
      runtime: { ...running, status: "waiting" },
      source: { activeWork: { waitThreadId: "child" } },
    } as unknown as ThreadOverrides);
    expect(threadTone(row)).toBe("background");
    expect(
      buildThreadPaneGroups([row], "activity").find((g) => g.group === "Waiting")?.threads,
    ).toEqual([row]);
  });

  it("keeps a failed run failed", () => {
    const row = worker({
      runtime: { ...running, status: "failed", activeRunId: null },
    } as unknown as ThreadOverrides);
    expect(threadTone(row)).toBe("failed");
    expect(threadStatusWord(row)).toBe("Run failed");
  });

  it("does not let a left-running command hold back the completion alert", () => {
    const row = worker();
    expect(resolveThreadAlertStatus(row)).toBe("ready");
  });
});

it("a working parent's child dependency cannot replace its own working status", () => {
  const parent = thread({ runtime: running });
  const attention = {
    roots: [
      {
        thread: parent,
        freshness: "live",
        actions: [],
        working: true,
        waits: ["Waiting for review"],
      },
    ],
    count: 0,
    working: 1,
    complete: true,
    staleCount: 0,
    label: "0 need you",
  } as never;
  expect(threadAttentionWord(parent, attention)).toBeNull();
  expect(threadTone(parent)).toBe("working");
});

it("keeps resolved parents resolved despite stale own runtime or live child counts", () => {
  const resolved = thread({ settledOverride: "settled", runtime: running });
  const children = new Map([["host-1:worker-1", 1]]);
  const attention = {
    roots: [{ thread: resolved, freshness: "live", actions: [], working: true, waits: [] }],
  } as never;
  for (const hosts of [undefined, new Set(["host-1"])]) {
    expect(
      buildThreadPaneGroups([resolved], "activity", "", children, hosts, attention).find(
        (group) => group.group === "Resolved",
      )?.threads,
    ).toEqual([resolved]);
  }
  expect(threadTone(resolved)).toBe("resolved");
  expect(threadStatusWord(resolved)).toBeNull();
  expect(threadsSummary([resolved], 0, undefined, children)).not.toContain("working");
});

describe("chat list by machine", () => {
  it("groups chats under one heading per machine, sorted by name", () => {
    const threads = [
      thread({ id: "a" as EnvironmentThreadShell["id"], title: "A", updatedAt: at(0, 10) }),
      thread({ id: "b" as EnvironmentThreadShell["id"], title: "B", updatedAt: at(0, 9) }),
      thread({ id: "c" as EnvironmentThreadShell["id"], title: "C", updatedAt: at(0, 8) }),
      thread({ id: "d" as EnvironmentThreadShell["id"], title: "D", updatedAt: at(0, 7) }),
    ];
    const machines: Record<string, string> = { a: "ministorm", b: "m1", c: "ministorm", d: "m1" };
    const groups = buildChatGroups(
      threads,
      { ...DEFAULT_CHAT_LIST_OPTIONS, groupBy: "machine" },
      {
        now,
        projectLabel,
        // Two machines can share a name; "d" runs on the second "m1".
        machine: (row) => ({
          id: row.id === "d" ? "other-m1" : machines[row.id]!,
          label: machines[row.id]!,
        }),
      },
    );
    expect(groups.map((group) => [group.label, group.threads.map((row) => row.id)])).toEqual([
      ["m1", ["b"]],
      ["m1", ["d"]],
      ["ministorm", ["a", "c"]],
    ]);
    expect(new Set(groups.map((group) => group.key)).size).toBe(3);
    expect(groups.every((group) => group.key.startsWith("machine:"))).toBe(true);
  });
});

describe("runFailureReason", () => {
  it("says an expired sign-in in words and what to do", () => {
    expect(
      runFailureReason(
        "Provider error after 5/5 retries: unexpected status 401 Unauthorized: Provided authentication token is expired. auth error code: token_expired",
      ),
    ).toBe("The provider's sign-in expired. Sign in again on that machine.");
  });

  it("keeps another error's text, short", () => {
    expect(runFailureReason("Provider error after 5/5 retries: model not found")).toBe(
      "model not found",
    );
    expect(runFailureReason("  ")).toBeNull();
    expect(runFailureReason(undefined)).toBeNull();
  });
});

// November 30, 2026: "Usage limit reached" sat under Idle, and the owner asked for
// it under Needs you, with its own look, unless it already moved on by itself.
describe("usage-limit stops", () => {
  const limited = (props: Partial<EnvironmentThreadShell["runtime"] & object> = {}) =>
    ({
      status: "failed",
      lastErrorClass: "usage_limit",
      lastErrorAt: "2026-11-30T19:00:00.000Z",
      ...props,
    }) as EnvironmentThreadShell["runtime"];
  const groupsOf = (rows: EnvironmentThreadShell[]) =>
    buildThreadPaneGroups(rows, "activity")
      .filter((g) => g.threads.length > 0)
      .map((g) => g.group);

  it("are listed and counted under Needs you with a limit tone", () => {
    const row = thread({ runtime: limited() });
    expect(groupsOf([row])).toEqual(["Needs you"]);
    expect(waitingCount([row])).toBe(1);
    expect(threadTone(row)).toBe("limited");
    expect(threadStatusWord(row)).toBe("Usage limit reached");
    expect(attentionActionWord("limit")).toBe("Usage limit reached");
  });
  it("leave Needs you once a fallback, resume or message starts a run", () => {
    const moved = thread({
      runtime: limited({ status: "running" } as never),
    });
    expect(groupsOf([moved])).toEqual(["Working"]);
    expect(waitingCount([moved])).toBe(0);
  });
  it("stay out when the thread runs on another machine now", () => {
    const handedOff = thread({
      runtime: limited(),
      executionMachineId: "other-machine" as never,
    });
    expect(waitingCount([handedOff])).toBe(0);
    expect(threadTone(handedOff)).toBe("idle");
    expect(threadStatusWord(handedOff)).toBe("Usage limit reached");
  });
  it("leave a resolved thread resolved unless the limit stopped it after", () => {
    const resolved = thread({
      runtime: limited(),
      settledOverride: "settled",
      settledAt: "2026-11-30T20:00:00.000Z",
    });
    expect(groupsOf([resolved])).toEqual(["Resolved"]);
    expect(groupsOf([{ ...resolved, settledAt: "2026-11-30T18:00:00.000Z" }])).toEqual([
      "Needs you",
    ]);
  });
});

describe("hiddenWaiting", () => {
  const label = (id: string) => (id === "m4-id" ? "m4" : id === "lm-id" ? "linux-mini" : id);
  it("names the one machine the filter hides waiting threads on", () => {
    expect(
      hiddenWaiting({
        total: 11,
        shown: 1,
        byMachine: new Map([["m4-id", 10]]),
        machineLabel: label,
        machineOnly: true,
      }),
    ).toEqual({ count: 10, text: "10 more on m4" });
  });
  it("says other machines when they are on several", () => {
    expect(
      hiddenWaiting({
        total: 11,
        shown: 1,
        byMachine: new Map([
          ["m4-id", 7],
          ["lm-id", 3],
        ]),
        machineLabel: label,
        machineOnly: true,
      })?.text,
    ).toBe("10 more on other machines");
  });
  it("names a remainder it cannot place instead of guessing a machine", () => {
    expect(
      hiddenWaiting({
        total: 11,
        shown: 1,
        byMachine: new Map([["m4-id", 4]]),
        machineLabel: label,
        machineOnly: true,
      })?.text,
    ).toBe("10 more not in this list");
  });
  it("is null when the list shows everything that waits", () => {
    expect(
      hiddenWaiting({
        total: 1,
        shown: 1,
        byMachine: new Map(),
        machineLabel: label,
        machineOnly: true,
      }),
    ).toBeNull();
  });
});

describe("the Threads header splits working from waiting on threads", () => {
  type Root = ProjectAttention["roots"][number];
  const root = (t: EnvironmentThreadShell, extra: Partial<Root> = {}): Root =>
    ({
      thread: t,
      coordinator: false,
      freshness: "live",
      actions: [],
      working: false,
      descendantWorking: false,
      waits: [],
      ...extra,
    }) as Root;
  const attentionOf = (roots: Root[]) =>
    ({
      roots,
      working: roots.filter((r) => r.working).length,
      count: 0,
      complete: true,
      staleCount: 0,
      label: "",
    }) as unknown as ProjectAttention;
  const children = (entries: Record<string, number>) =>
    new Map<string, ThreadDelegationState>(
      Object.entries(entries).map(([id, count]) => [
        `host-1:${id}`,
        {
          working: Array.from({ length: count }, (_, i) => ({
            threadId: `${id}-c${i}`,
            title: "C",
          })),
          stalled: [],
          unread: [],
        },
      ]),
    );
  const ci = thread({ id: "ci", reportedWait: "Waiting for CI" } as ThreadOverrides);
  const asked = thread({ id: "asked" });
  const working = (
    threads: EnvironmentThreadShell[],
    attention?: ProjectAttention,
    delegation?: ReadonlyMap<string, ThreadDelegationState>,
  ) =>
    buildThreadPaneGroups(threads, "activity", "", undefined, undefined, attention, delegation)
      .find((g) => g.group === "Working")!
      .threads.map((t) => t.id)
      .sort();

  const waitingGroup = (
    threads: EnvironmentThreadShell[],
    attention?: ProjectAttention,
    delegation?: ReadonlyMap<string, ThreadDelegationState>,
  ) =>
    buildThreadPaneGroups(threads, "activity", "", undefined, undefined, attention, delegation)
      .find((g) => g.group === "Waiting")!
      .threads.map((t) => t.id)
      .sort();

  it("places dependency-waiting roots in Waiting rather than Working", () => {
    const attention = attentionOf([
      root(ci, { waits: ["Waiting for CI"] }),
      root(asked, { waits: ["Waiting for the lead"] }),
    ]);
    const delegation = children({ ci: 0, asked: 0 });
    expect(working([ci, asked], attention, delegation)).toEqual([]);
    expect(waitingGroup([ci, asked], attention, delegation)).toEqual(["asked", "ci"]);
    expect(
      threadsSummary([ci, asked], 0, undefined, undefined, attention, false, undefined, delegation),
    ).toBe("Nothing needs you · 2 waiting.");
  });

  it("keeps a CI-waiting thread with running children in Waiting and names the children", () => {
    const attention = attentionOf([root(ci, { waits: ["Waiting for CI"] })]);
    const delegation = children({ ci: 1 });
    expect(
      threadsSummary([ci], 0, undefined, undefined, attention, false, undefined, delegation),
    ).toBe("Nothing needs you · 1 waiting.");
    // Without the project's attention the count is the same.
    expect(
      threadsSummary([ci], 0, undefined, undefined, undefined, false, undefined, delegation),
    ).toBe("Nothing needs you · 1 waiting.");
    // The row still names the children it waits on.
    expect(threadRowLead(ci, threadTone(ci), "Waiting", delegation, attention).word).toBe(
      "Waiting on 1 thread",
    );
  });

  it("counts a wait on subagents with children at work as waiting on threads", () => {
    const parent = thread({
      id: "parent",
      reportedWait: "Waiting for subagents",
    } as ThreadOverrides);
    const attention = attentionOf([root(parent, { waits: ["Waiting for subagents"] })]);
    const delegation = children({ parent: 1 });
    expect(
      threadsSummary([parent], 0, undefined, undefined, attention, false, undefined, delegation),
    ).toBe("Nothing needs you · 1 waiting on threads.");
    expect(
      threadsSummary([parent], 0, undefined, undefined, undefined, false, undefined, delegation),
    ).toBe("Nothing needs you · 1 waiting on threads.");
  });

  it("separates actively Working rows from Waiting rows and matches the header counts", () => {
    const busy = thread({ id: "busy", runtime: running });
    const parent = thread({ id: "parent" });
    const attention = attentionOf([
      root(ci, { waits: ["Waiting for CI"] }),
      root(busy, { working: true }),
      root(parent),
      root(asked, { waits: ["Waiting for the lead"] }),
    ]);
    const delegation = children({ ci: 2, busy: 0, parent: 1, asked: 0 });
    const all = [ci, busy, parent, asked];
    expect(working(all, attention, delegation)).toEqual(["busy"]);
    expect(waitingGroup(all, attention, delegation)).toEqual(["asked", "ci", "parent"]);
    expect(
      threadsSummary(all, 0, undefined, undefined, attention, false, undefined, delegation),
    ).toBe("Nothing needs you · 1 working · 3 waiting.");
  });

  it("counts a running thread on a machine still catching up as working", () => {
    // Attention reads only live machines, so the root carries no signal of its own.
    const busy = thread({ id: "busy", runtime: running });
    const attention = attentionOf([root(busy, { freshness: "synchronizing" })]);
    const delegation = children({ busy: 0 });
    expect(working([busy], attention, delegation)).toEqual(["busy"]);
    expect(
      threadsSummary([busy], 0, undefined, undefined, attention, false, undefined, delegation),
    ).toBe("Nothing needs you · 1 working.");
  });

  it("counts the same way without the project's attention", () => {
    const busy = thread({ id: "busy", runtime: running });
    const parent = thread({ id: "parent" });
    const counted = thread({ id: "counted" });
    const delegation = children({ busy: 2, parent: 1, ci: 0 });
    expect(
      threadsSummary(
        [busy, parent, ci],
        0,
        undefined,
        undefined,
        undefined,
        false,
        undefined,
        delegation,
      ),
    ).toBe("Nothing needs you · 1 working · 2 waiting.");
    expect(working([busy, parent, ci], undefined, delegation)).toEqual(["busy"]);
    expect(waitingGroup([busy, parent, ci], undefined, delegation)).toEqual(["ci", "parent"]);
    // With no children read, a running subagent count still keeps an idle thread waiting.
    expect(
      threadsSummary([counted], 0, undefined, new Map([["host-1:counted", 1]]), undefined),
    ).toBe("Nothing needs you · 1 waiting on threads.");
  });

  it("lists a waiting-only parent under Waiting when no children were read", () => {
    const attention = attentionOf([root(asked, { descendantWorking: true })]);
    expect(waitingGroup([asked], attention)).toEqual(["asked"]);
    expect(threadsSummary([asked], 0, undefined, undefined, attention)).toBe(
      "Nothing needs you · 1 waiting on threads.",
    );
    // Read by the list's children instead, a quiet child no longer holds it there.
    expect(waitingGroup([asked], attention, children({ asked: 0 }))).toEqual([]);
  });

  it("counts waiting dependencies in the unattended header when no delegation map is passed", () => {
    const waiting = root(asked, { waits: ["Waiting for CI"] });
    const childOnly = root(thread({ id: "child-only" }), { descendantWorking: true });
    const attention = attentionOf([waiting, childOnly]);
    expect(
      threadsSummary([asked, childOnly.thread], 0, undefined, undefined, attention, true),
    ).toBe("Automated project. Nothing here alerts you. 2 waiting.");
  });

  it("surfaces OOM crashes and stopped runs clearly in Idle", () => {
    const oom = thread({
      id: "oom",
      runtime: {
        ...running,
        status: "failed",
        activeRunId: null,
        lastError: "JavaScript heap out of memory (exit code 137)",
      },
    } as unknown as ThreadOverrides);
    const stopped = thread({
      id: "stopped",
      latestRun: { status: "cancelled" },
      runtime: { ...running, status: "completed", activeRunId: null },
    } as unknown as ThreadOverrides);
    expect(threadStatusWord(oom)).toBe("Out of memory");
    expect(threadTone(oom)).toBe("failed");
    expect(runFailureReason(oom.runtime?.lastError)).toMatch(/Out of memory/i);
    expect(threadStatusWord(stopped)).toBe("Stopped");
    expect(threadTone(stopped)).toBe("idle");
  });

  it("keeps Stalled tooltip and spoken label on an Idle thread whose delegated children stalled", () => {
    const parent = thread({ id: "stalled-parent" });
    const stalledDelegation = {
      working: [],
      stalled: [
        { threadId: "c1", title: "Audit A" },
        { threadId: "c2", title: "Audit B" },
      ],
      unread: [],
    };
    const ownTone = threadTone(parent, false, { delegation: stalledDelegation });
    expect(ownTone).toBe("failed");
    const lead = threadRowLead(
      parent,
      ownTone,
      "Failed",
      new Map([["host-1:stalled-parent", stalledDelegation]]),
    );
    expect(lead.tone).toBe("failed");
    expect(lead.tip).toBe("Stalled: Audit A and Audit B");
    expect(lead.spoken).toBe("2 threads stalled");
  });
});
