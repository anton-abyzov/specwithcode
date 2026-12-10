// @vitest-environment jsdom
import * as DateTime from "effect/DateTime";
import { act } from "react";
import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_SERVER_SETTINGS } from "@specweave-studio/contracts";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import {
  recreateRoot,
  state,
  root,
  container,
  shell,
  render,
  openFirstThread,
  click,
  prompt,
} from "./ProjectWorkspace.test-fixtures";

describe("project coordinator surface", () => {
  it("keeps failed empty turns explicit without model-only chrome", async () => {
    state.messages = [
      {
        id: "failed-empty",
        role: "assistant",
        createdBy: "agent",
        text: "",
        streaming: false,
        runId: "failed-run",
        attachments: [],
      },
    ];
    state.runs = [
      { id: "failed-run", ordinal: 1, status: "failed", requestedAt: "2026-10-28T16:00:00Z" },
    ];
    await render();
    expect(container.querySelector("[data-metadata-only-activity]")?.textContent).toBe(
      "Turn failed · View activity",
    );
  });
  it("narrows the threads to the machine chosen for this project, and All undoes it", async () => {
    const onMinis = {
      source: {
        ownerMachineId: "host",
        executionMachineId: "minis",
        executionMachineLabel: "Anton's Minis",
        executionState: "running",
      },
    } as never;
    state.shells = [shell("coord"), shell("worker"), shell("linux", onMinis)];
    localStorage.setItem(
      "studio:project-threads-machine:v1",
      JSON.stringify({ "host:project": "minis" }),
    );
    await render();
    const rows = () =>
      [...container.querySelectorAll(".sws-thread-row")].map((row) =>
        row.getAttribute("data-thread-id"),
      );
    expect(rows()).toEqual(["linux"]);
    const choice = (id: string) =>
      container.querySelector<HTMLButtonElement>(`[data-machine-choice='${id}']`)!;
    expect(choice("minis").getAttribute("aria-pressed")).toBe("true");
    expect(choice("all").getAttribute("aria-pressed")).toBe("false");
    await act(async () => choice("all").click());
    expect(rows().toSorted()).toEqual(["linux", "worker"]);
    expect(localStorage.getItem("studio:project-threads-machine:v1")).toBe("{}");
    await act(async () => choice("host").click());
    expect(rows()).toEqual(["worker"]);
    const order = [...container.querySelectorAll("[data-machine-choice]")].map((node) =>
      node.getAttribute("data-machine-choice"),
    );
    expect(order).toEqual(["all", "minis", "host"]);
    expect(choice("host").getAttribute("aria-label")).toBe("Test host, 1 open thread");
  });
  it("lets go of a machine filter once one machine is left, so the list is not stuck narrowed", async () => {
    state.shells = [shell("coord"), shell("worker")];
    localStorage.setItem(
      "studio:project-threads-machine:v1",
      JSON.stringify({ "host:project": "host" }),
    );
    await render();
    expect(
      container.querySelector("[data-group='Working'] .sws-group-count")?.textContent ?? "",
    ).not.toContain("shown");
    expect(localStorage.getItem("studio:project-threads-machine:v1")).toBe("{}");
  });
  it("forgets an agent no thread uses, so a later thread does not narrow the list unasked", async () => {
    state.shells = [shell("coord"), shell("worker")];
    localStorage.setItem(
      "studio:project-threads-filters:v1",
      JSON.stringify({ "host:project": { agent: "Gone", openPullRequest: false } }),
    );
    await render();
    expect(container.querySelector("[data-filter-chip]")).toBeNull();
    expect(localStorage.getItem("studio:project-threads-filters:v1")).toBe("{}");
  });
  it("marks another machine's waiting thread and clears filters from an empty list", async () => {
    const onMinis = {
      source: {
        ownerMachineId: "host",
        executionMachineId: "minis",
        executionMachineLabel: "Anton's Minis",
        executionState: "running",
      },
    } as never;
    state.shells = [shell("coord"), shell("worker"), shell("linux", onMinis)];
    localStorage.setItem(
      "studio:project-threads-machine:v1",
      JSON.stringify({ "host:project": "minis" }),
    );
    localStorage.setItem(
      "studio:project-threads-filters:v1",
      JSON.stringify({ "host:project": { agent: null, openPullRequest: true } }),
    );
    await render();
    expect(container.querySelector(".sws-thread-row")).toBeNull();
    const chip = container.querySelector<HTMLButtonElement>("[data-filter-chip='pull-request']")!;
    expect(chip.getAttribute("aria-label")).toContain("open pull request");
    const empty = container.querySelector("[data-thread-filter-empty]")!;
    expect(empty.textContent).toContain("No thread matches these filters.");
    await act(async () => empty.querySelector("button")!.click());
    expect(container.querySelectorAll(".sws-thread-row").length).toBe(2);
    expect(container.querySelector("[data-filter-chip]")).toBeNull();
    expect(localStorage.getItem("studio:project-threads-filters:v1")).toBe("{}");
  });
  it("lets a machine filter go once every host answered and that machine has no thread", async () => {
    state.shells = [shell("coord"), shell("worker")];
    localStorage.setItem(
      "studio:project-threads-machine:v1",
      JSON.stringify({ "host:project": "gone", "host:other": "minis" }),
    );
    await render();
    expect(container.querySelector("[data-machine-choice]")).toBeNull();
    expect(localStorage.getItem("studio:project-threads-machine:v1")).toBe(
      JSON.stringify({ "host:other": "minis" }),
    );
  });
  it("names where a thread lives and runs once its execution moved", async () => {
    state.shells = [
      shell("coord"),
      shell("worker", {
        source: {
          ownerMachineId: "host",
          executionMachineId: "minis",
          executionMachineLabel: "Anton's Minis",
          executionState: "running",
        },
      } as never),
    ];
    await render();
    const chip = container.querySelector("[data-thread-id='worker'] .sws-thread-machine")!;
    // The column names where it runs; the tooltip and screen readers keep both machines.
    expect(chip.querySelector(".sws-thread-machine-name")?.textContent).toBe("→ Minis");
    expect(chip.closest(".sws-thread-meta")).toBeNull();
    expect(chip.querySelector(".sr-only")?.textContent).toBe(
      "Lives on Test host · runs on Anton's Minis",
    );
    expect(chip.getAttribute("data-moved")).toBe("true");
    expect(container.querySelector("[data-thread-id='coord'] .sws-thread-machine")).toBeNull();
  });
  it("names the model the coordinator is on, then the pick, when the limit rule moved it", async () => {
    const saved = { instanceId: "claudeAgent", model: "claude-opus-5-5" };
    Object.assign(state.project, { workspaceSettings: { coordinatorModelSelection: saved } });
    state.shells = [
      shell("coord", { modelSelection: { instanceId: "codex", model: "gpt-6.1-sol" } } as never),
    ];
    state.hostSettings = DEFAULT_SERVER_SETTINGS;
    const resetsAt = new Date(Date.now() + 39.5 * 3_600_000).toISOString();
    const claude = (weeklyUsed: number) => ({
      instanceId: "claudeAgent",
      driver: "claudeAgent",
      enabled: true,
      installed: true,
      status: "ready",
      auth: { status: "authenticated" },
      models: [{ slug: "claude-opus-5-5", name: "Opus 5.5", isCustom: false }],
      usageLimits: {
        checkedAt: new Date().toISOString(),
        windows: [
          { id: "five_hour", kind: "session", label: "Session", usedPercent: 0, resetsAt },
          { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: weeklyUsed, resetsAt },
        ],
      },
    });
    const codex = {
      instanceId: "codex",
      driver: "codex",
      enabled: true,
      installed: true,
      status: "ready",
      auth: { status: "authenticated" },
      models: [{ slug: "gpt-6.1-sol", name: "GPT-6.1 Sol", isCustom: false }],
    };
    try {
      // Claude reads as having room: the coordinator is still on Codex, so the line
      // names Codex and the pick, and claims no limit it cannot read.
      state.providers = [claude(20), codex];
      await render();
      const room = container.querySelector("p[data-model-fallback]");
      // One line, only because the pick has room again: what to do, not what happened.
      expect(room?.textContent).toContain("Your pick, Claude Code · Opus 5.5, has room again.");
      expect(room?.textContent).not.toContain("limit");
      expect(
        container.querySelector("[data-coordinator-model]")?.getAttribute("data-running-instance"),
      ).toBe("codex");
      expect(
        container.querySelector("[data-coordinator-model]")?.hasAttribute("data-returns-to"),
      ).toBe(false);
      // The saved model runs the next turn once asked; the host decides if it has room.
      state.send.mockClear();
      await click("Switch back to Claude Code");
      expect(state.send).toHaveBeenCalledWith(
        expect.objectContaining({ input: { threadId: "coord", modelSelection: saved } }),
      );
      // The weekly is spent: the session's room cannot be used, so the limit is real. The
      // picker says it once (its suffix and header); no line repeats it.
      state.providers = [claude(100), codex];
      await render();
      expect(container.querySelector("p[data-model-fallback]")).toBeNull();
      const picker = container.querySelector("[data-coordinator-model]");
      expect(picker?.getAttribute("data-running-instance")).toBe("codex");
      expect(picker?.getAttribute("data-returns-to")).toBe("Claude Code");
      expect(picker?.textContent).toBe("gpt-6.1-sol");
      // The project runs on another machine than this one, and its header says so.
      expect(container.querySelector("[data-project-machine]")).not.toBeNull();
    } finally {
      Object.assign(state.project, { workspaceSettings: undefined });
    }
  });
  it("lists no chats of a seat that left the linked Persi, though this seat still names it", async () => {
    // Laptop ran undo: its own Persi has a fresh identity; this seat has not heard yet.
    Object.assign(state.project, {
      workspaceSettings: {
        kind: "personal",
        logicalProject: {
          id: "logical:percy:fixture",
          title: "Persi",
          coordinatorId: "coord",
          members: [
            { environmentId: state.project.environmentId, projectId: state.project.id },
            { environmentId: "laptop", projectId: "percy-laptop" },
          ],
        },
      },
    });
    state.otherCheckouts = [
      {
        id: "percy-laptop",
        environmentId: "laptop",
        workspaceRoot: "/scratch/percy",
        workspaceSettings: {
          kind: "personal",
          logicalProject: {
            id: "logical:fresh",
            title: "Persi",
            coordinatorId: "laptop-coord",
            members: [{ environmentId: "laptop", projectId: "percy-laptop" }],
          },
        },
      } as never,
    ];
    state.pairedHosts = ["laptop"];
    state.operableHosts = ["laptop"];
    state.shells = [
      shell("worker"),
      shell("left", { environmentId: "laptop", projectId: "percy-laptop" } as never),
    ];
    try {
      await render();
      const rows = [...container.querySelectorAll(".sws-thread-row")].map((row) =>
        row.getAttribute("data-thread-id"),
      );
      expect(rows).toContain("worker");
      expect(rows).not.toContain("left");
    } finally {
      Object.assign(state.project, { workspaceSettings: undefined });
    }
  });
  it("shows the retained coordinator model when its override is cleared", async () => {
    state.coordinatorModel = null;
    await render();
    // The picker sits under the composer, where the model is read while writing.
    const picker = container.querySelector(".sws-composer [data-coordinator-model]");
    expect(picker?.textContent).toBe("chosen-model");
  });
  it("shows the host's default model when nobody has chosen one", async () => {
    state.coordinatorModel = null;
    state.coordinatorId = null as never;
    state.shells = [];
    Object.assign(state.project, { defaultModelSelection: null });
    state.providers = [
      {
        instanceId: "claudeAgent",
        driver: "claudeAgent",
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        models: [
          { slug: "claude-sonnet-5-5", name: "Sonnet 5.5", isCustom: false, isDefault: true },
          { slug: "claude-opus-5-5", name: "Opus 5.5", isCustom: false, isDefault: false },
        ],
      },
    ];
    await render();
    expect(container.querySelector("[data-coordinator-model]")?.textContent).toBe(
      "claude-opus-5-5",
    );
  });
  it("names a model for a project from before workspace settings and enables it once read", async () => {
    // Shaped like an old project row: no workspace settings and no worker default.
    delete (state.project as { workspaceSettings?: unknown }).workspaceSettings;
    Object.assign(state.project, { defaultModelSelection: null });
    state.coordinatorModel = null;
    state.coordinatorId = null;
    state.shells = [];
    state.providers = [
      {
        instanceId: "claudeAgent",
        driver: "claudeAgent",
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        models: [{ slug: "claude-opus-5-5", name: "Opus 5.5", isCustom: false, isDefault: true }],
      },
    ];
    state.projectReadPending = true;
    await render();
    const picker = () => container.querySelector("[data-coordinator-model]")!;
    expect(picker().textContent).toBe("claude-opus-5-5");
    expect(picker().getAttribute("data-disabled")).toBe("true");
    state.projectReadPending = false;
    await render();
    expect(picker().textContent).toBe("claude-opus-5-5");
    expect(picker().getAttribute("data-disabled")).toBe("false");
  });
  it("names the coordinator thread's model before the worker default", async () => {
    state.coordinatorModel = null;
    state.shells = [
      shell("coord", {
        modelSelection: { instanceId: "claude-native", model: "thread-model" },
      } as never),
    ];
    await render();
    expect(container.querySelector("[data-coordinator-model]")?.textContent).toBe("thread-model");
  });
  it("waits for a picked coordinator model before a worker reply can dispatch", async () => {
    let finish!: (result: unknown) => void;
    state.send.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await render();
    await openFirstThread();
    await prompt("Keep this draft");
    let sent!: Promise<void>;
    await act(async () => {
      container.querySelector<HTMLButtonElement>("[data-coordinator-model]")!.click();
      sent = state.routing!.send("Continue this worker");
    });
    expect(state.send).toHaveBeenCalledTimes(1);
    expect(container.querySelector<HTMLButtonElement>(".sws-send")!.disabled).toBe(true);
    expect(state.send.mock.calls[0]![0].input.workspaceSettings).toEqual({
      expectedRevision: 1,
      coordinatorModelSelection: { instanceId: "codex-native", model: "picked-model" },
    });
    await act(async () => {
      finish({ _tag: "Success" });
      await sent;
    });
    expect(state.send.mock.calls[1]![0].input).toMatchObject({
      projectId: "project",
      sourceThreadId: "worker",
      prompt: "Continue this worker",
    });
    expect(state.refresh).toHaveBeenCalled();
  });
  it("sends on Enter and keeps Shift+Enter for a new line", async () => {
    await render();
    await prompt("Build the project");
    const input = container.querySelector<HTMLTextAreaElement>("#project-prompt")!;
    const key = (init: KeyboardEventInit) =>
      act(async () => {
        input.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init }),
        );
      });
    await key({ shiftKey: true });
    expect(state.send).not.toHaveBeenCalled();
    await key({});
    expect(state.send).toHaveBeenCalledTimes(1);
    expect(state.send.mock.calls[0]![0].input.prompt).toBe("Build the project");
  });
  it("sends on Enter in a narrow desktop window, never on a phone keyboard", async () => {
    // A desktop window squeezed under the phone width still has a hardware keyboard.
    state.phone = true;
    await render();
    await prompt("Build the project");
    const input = container.querySelector<HTMLTextAreaElement>("#project-prompt")!;
    const enter = () =>
      act(async () => {
        input.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
        );
      });
    await enter();
    expect(state.send).toHaveBeenCalledTimes(1);
    state.send.mockClear();
    // On a phone the Return key is the on-screen keyboard's new line.
    state.coarse = true;
    await render();
    await prompt("Build the project");
    const phoneInput = container.querySelector<HTMLTextAreaElement>("#project-prompt")!;
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => {
      phoneInput.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(false);
    expect(state.send).not.toHaveBeenCalled();
  });
  it("keeps Return for a new line on a landscape phone or tablet keyboard", async () => {
    // Wider than the phone layout, but the keyboard is still on the glass.
    state.coarse = true;
    await render();
    await prompt("Build the project");
    const input = container.querySelector<HTMLTextAreaElement>("#project-prompt")!;
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => {
      input.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(false);
    expect(state.send).not.toHaveBeenCalled();
  });
  it("keeps Enter for the input method while it composes, and sends on Cmd/Ctrl+Enter", async () => {
    await render();
    await prompt("こんにちは");
    const input = container.querySelector<HTMLTextAreaElement>("#project-prompt")!;
    const key = async (init: KeyboardEventInit, keyCode?: number) => {
      const event = new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
        ...init,
      });
      if (keyCode !== undefined) Object.defineProperty(event, "keyCode", { value: keyCode });
      await act(async () => {
        input.dispatchEvent(event);
      });
      return event;
    };
    expect((await key({ isComposing: true })).defaultPrevented).toBe(false);
    expect((await key({}, 229)).defaultPrevented).toBe(false);
    expect(state.send).not.toHaveBeenCalled();
    await key({ metaKey: true });
    expect(state.send).toHaveBeenCalledTimes(1);
    await prompt("again");
    await key({ ctrlKey: true });
    expect(state.send).toHaveBeenCalledTimes(2);
  });
  it("does not send on Enter while the Send button is disabled", async () => {
    state.connected = false;
    await render();
    await prompt("New work");
    const input = container.querySelector<HTMLTextAreaElement>("#project-prompt")!;
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => {
      input.dispatchEvent(event);
    });
    // The key is still the send key, so no stray new line lands in the message.
    expect(event.defaultPrevented).toBe(true);
    expect(state.send).not.toHaveBeenCalled();
  });
  it("waits for the modifier when the person's send shortcut asks for one", async () => {
    state.sendShortcut = "mod-enter";
    await render();
    await prompt("Build the project");
    const input = container.querySelector<HTMLTextAreaElement>("#project-prompt")!;
    const key = (init: KeyboardEventInit) =>
      act(async () => {
        input.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init }),
        );
      });
    await key({});
    expect(state.send).not.toHaveBeenCalled();
    await key({ metaKey: true });
    await key({ ctrlKey: true });
    expect(state.send).toHaveBeenCalledTimes(1);
  });
  it("notes a message typed in a thread only when it went somewhere else", async () => {
    const wrap = (id: string, text: string) =>
      `User follow-up from selected worker ${id}. Review that thread and decide whether to reuse it or route elsewhere.\n\n${text}`;
    const userMessage = (id: string, senderThreadId: string, text: string) => ({
      id,
      role: "user",
      createdBy: "user",
      senderThreadId,
      text: wrap(senderThreadId, text),
      streaming: false,
      attachments: [],
      createdAt: DateTime.makeUnsafe("2026-10-15T15:00:00.000Z"),
    });
    const answer = (id: string, text: string) => ({
      id,
      role: "assistant",
      createdBy: "agent",
      text,
      streaming: false,
      attachments: [],
    });
    state.shells.push(shell("second", { title: "Second worker" }));
    state.messages = [
      userMessage("coordinator-send:project:one", "worker", "Also cover the away fixtures."),
      answer("answer-one", "Sent to [Second worker](studio://thread/second)."),
      userMessage("coordinator-send:project:two", "second", "Belongs to the other thread."),
      userMessage("coordinator-send:project:three", "worker", "Still waiting on this one."),
    ];
    await render();
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[data-thread-id="worker"] .sws-thread-open')!
        .click(),
    );
    expect(container.textContent).not.toContain("Replies pass through the coordinator");
    expect(container.textContent).not.toContain("message you sent from this thread");
    // The worker's timeline gets the person's words where they typed them, with where they went.
    const routed = state.routing!.routedMessages!;
    expect(routed.map((m) => [m.text, m.routedNote])).toEqual([
      ["Also cover the away fixtures.", { kind: "sent", targetThreadId: "second" }],
      ["Still waiting on this one.", { kind: "pending", targetThreadId: null }],
    ]);
    expect(routed.every((m) => m.role === "user" && m.createdBy === "user")).toBe(true);
    // The same message stays on the coordinator conversation, attributed to its thread.
    const conversation = container.querySelector('[aria-label="Coordinator conversation"]')!;
    expect(conversation.textContent).toContain("Also cover the away fixtures.");
    expect(conversation.textContent).toContain("From Thread worker");
  });
  it("shows nothing extra once a message comes back to its own thread", async () => {
    state.messages = [
      {
        id: "coordinator-send:project:one",
        role: "user",
        createdBy: "user",
        senderThreadId: "worker",
        text: "User follow-up from selected worker worker. Review that thread and decide whether to reuse it or route elsewhere.\n\nShip it.",
        streaming: false,
        attachments: [],
      },
      {
        id: "forwarded-one",
        role: "user",
        createdBy: "user",
        senderThreadId: "coord",
        text: "Ship it.",
        streaming: false,
        attachments: [],
      },
    ];
    await render();
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[data-thread-id="worker"] .sws-thread-open')!
        .click(),
    );
    expect(state.routing!.routedMessages).toEqual([]);
  });
  it("shows a worker's long report as a card and folds the coordinator's relay of it", async () => {
    const long = Array.from({ length: 100 }, (_, i) => `- Finding ${i + 1}`).join("\n");
    const message = (id: string, role: string, createdBy: string, extra: object = {}) => ({
      id,
      role,
      createdBy,
      text: long,
      streaming: false,
      attachments: [],
      ...extra,
    });
    state.messages = [
      message("plan", "assistant", "agent"),
      // A delegate_task completion wakes the coordinator; people see the worker's status, not a card.
      message("wake", "user", "system", {
        delegatedCompletion: { taskIds: ["node:delegated-task:a"] },
      }),
      message("relay", "assistant", "agent"),
      message("worker-report", "user", "agent", { senderThreadId: "worker" }),
    ];
    state.threadReports = {
      workspaceRoot: "/repo",
      specweave: true,
      increment: { id: "0973-budget", path: ".specweave/increments/0973-budget" },
      folder: ".specweave/increments/0973-budget/reports",
      reports: [],
    };
    await render();
    const conversation = container.querySelector('[aria-label="Coordinator conversation"]')!;
    expect(conversation.textContent).not.toContain("reported back");
    expect(conversation.querySelector(".project-notice")).toBeNull();
    const articles = [...conversation.querySelectorAll("article")];
    const byAuthor = (author: string) =>
      articles.filter((article) => article.querySelector("h3")?.textContent === author);
    // The coordinator's reply before any worker reported back stays whole.
    expect(articles[0]!.querySelector('[data-report-collapsed="true"]')).toBeNull();
    expect(articles[0]!.querySelector("[data-report-artifact]")).toBeNull();

    // The worker's report is a card naming its increment, not a clamped wall of text.
    const report = byAuthor("Message from a worker")[0]!;
    expect(report.querySelector('[data-report-artifact="true"]')).not.toBeNull();
    expect(report.querySelector("[data-report-increment]")?.textContent).toBe("0973-budget");
    expect(report.textContent).not.toContain("- Finding 20");
    const save = [...report.querySelectorAll("button")].find(
      (b) => b.textContent === "Save to increment",
    )!;
    state.send.mockResolvedValueOnce({ _tag: "Success", value: state.threadReports });
    await act(async () => save.click());
    expect(state.send).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ threadId: "worker", text: long }),
      }),
    );
    expect(state.refresh).toHaveBeenCalled();

    // The coordinator's relay folds inline; expanded it is bounded and folds again.
    const relay = byAuthor("Coordinator").at(-1)!;
    expect(relay.querySelector('[data-report-collapsed="true"]')).not.toBeNull();
    const toggle = [...relay.querySelectorAll("button")].find(
      (b) => b.textContent === "Show full message",
    )!;
    await act(async () => toggle.click());
    expect(relay.querySelector('[data-report-collapsed="true"]')).toBeNull();
    expect(relay.querySelector('[data-report-expanded="true"]')).not.toBeNull();
    expect(toggle.textContent).toBe("Show less");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    await act(async () => toggle.click());
    expect(relay.querySelector('[data-report-collapsed="true"]')).not.toBeNull();
  });
  it("opens a delegated worker whose ID contains %3A from every link the coordinator writes", async () => {
    const id = "thread:delegated-task:command%3Amcp%3Ad859%3Adelegate-task%3Acoord-format-alpha";
    state.shells.push(
      shell(id, {
        title: "Coordinator formatting and Alpha label",
        createdAt: "2026-10-09T00:00:00Z",
      }),
    );
    state.messages = [
      {
        id: "ack",
        role: "assistant",
        createdBy: "agent",
        text: `Raw [Coordinator formatting and Alpha label](studio://thread/${id}), encoded [Formatting](studio://thread/${encodeURIComponent(id)}), and [Gone](studio://thread/not-here).`,
        createdAt: "2026-10-11T05:00:04Z",
        streaming: false,
        attachments: [],
      },
    ];
    await render();
    const conversation = container.querySelector('[aria-label="Coordinator conversation"]')!;
    const chips = conversation.querySelectorAll<HTMLButtonElement>(`[data-thread-chip="${id}"]`);
    expect(chips).toHaveLength(2);
    // The chip shows the live title, whatever label the message gave it.
    expect([...chips].map((chip) => chip.textContent)).toEqual([
      "Coordinator formatting and Alpha label",
      "Coordinator formatting and Alpha label",
    ]);
    expect(chips[1]!.getAttribute("data-markdown-copy")).toBe(
      `[Coordinator formatting and Alpha label](studio://thread/${encodeURIComponent(id)})`,
    );
    // A link to a thread this project does not have goes to the standard chip.
    expect(conversation.querySelector('[data-fallback-thread-link="not-here"]')?.textContent).toBe(
      "Gone",
    );
    await act(async () => chips[1]!.click());
    expect(container.querySelector(`[data-native-thread="${id}"]`)).not.toBeNull();
  });
  it("opens a worker only for its own ID, and reads a coordinator link as its label", async () => {
    state.shells.push(
      shell("retry", { title: "Retry me", createdAt: "2026-10-09T00:00:00Z" }),
      shell("first", { title: "Retry me", deletedAt: "2026-10-10T00:00:00Z" }),
      shell("elsewhere", { title: "Retry me", projectId: "other" as never }),
    );
    state.messages = [
      {
        id: "ack",
        role: "assistant",
        createdBy: "agent",
        text: "Deleted [Retry me](studio://thread/first), other [Retry me](studio://thread/elsewhere), me [Coordinator](studio://thread/coord).",
        createdAt: "2026-10-11T05:00:04Z",
        streaming: false,
        attachments: [],
      },
    ];
    await render();
    const conversation = container.querySelector('[aria-label="Coordinator conversation"]')!;
    expect(conversation.querySelector('[data-thread-chip="retry"]')).toBeNull();
    expect(conversation.querySelector('[data-fallback-thread-link="first"]')).not.toBeNull();
    expect(conversation.querySelector('[data-fallback-thread-link="elsewhere"]')).not.toBeNull();
    expect(conversation.querySelector('[data-fallback-thread-link="coord"]')).toBeNull();
    expect(conversation.textContent).toContain("me Coordinator.");
  });
  it("does not launch on mount and scopes worker cards to this host/project", async () => {
    await render();
    expect(state.send).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Thread worker");
    expect(container.textContent).not.toContain("Thread foreign");
  });
  it("retains the coordinator while a selected worker takes its reply itself", async () => {
    await render();
    await openFirstThread();
    expect(container.querySelector('[aria-label="Project coordinator"]')).not.toBeNull();
    expect(container.querySelector('[data-native-thread="worker"]')).not.toBeNull();
    await click("Reply in selected thread");
    // No coordinator turn: the worker's own composer sends it.
    expect(state.send).not.toHaveBeenCalled();
  });
  it("lets a worker take its reply before the coordinator exists", async () => {
    state.coordinatorId = null;
    state.shells = state.shells.filter((t) => t.id !== "coord");
    await render();
    await openFirstThread();
    await click("Reply in selected thread");
    expect(state.send).not.toHaveBeenCalled();
  });
  it("preserves a rejected draft and retries an uncertain result with the same identity", async () => {
    state.send.mockResolvedValueOnce({
      _tag: "Failure",
      error: new Error("Host disconnected before confirmation"),
    });
    await render();
    await prompt("Build the project");
    await click("Send");
    const id = state.send.mock.calls[0]![0].input.commandId;
    expect(container.querySelector<HTMLTextAreaElement>("#project-prompt")!.value).toBe(
      "Build the project",
    );
    expect(container.textContent).toContain("Host disconnected before confirmation");
    await click("Send");
    expect(state.send.mock.calls[1]![0].input.commandId).toBe(id);
    expect(container.querySelector<HTMLTextAreaElement>("#project-prompt")!.value).toBe("");
  });
  it("reuses an uncertain send identity after the project is reloaded", async () => {
    state.send.mockResolvedValueOnce({ _tag: "Failure", error: new Error("Response lost") });
    await render();
    await prompt("Retry after reload");
    await click("Send");
    const requestId = state.send.mock.calls[0]![0].input.commandId;
    await act(async () => root.unmount());
    recreateRoot();
    await render();
    await prompt("Retry after reload");
    await click("Send");
    expect(state.send.mock.calls[1]![0].input.commandId).toBe(requestId);
  });
  it("continues an existing coordinator when project defaults have been cleared", async () => {
    state.coordinatorModel = null;
    Object.assign(state.project, { defaultModelSelection: null });
    await render();
    await prompt("Continue existing coordinator");
    await click("Send");
    expect(state.send).toHaveBeenCalledOnce();
  });
  it("blocks admission when the selected host is disconnected", async () => {
    state.connected = false;
    await render();
    await prompt("New work");
    expect(container.querySelector<HTMLButtonElement>("button.sws-send")!.disabled).toBe(true);
    expect(state.send).not.toHaveBeenCalled();
  });
  it("lists pull requests from both machines' checkouts, naming each machine", async () => {
    const pr = (number: number) =>
      [
        {
          host: "github.com",
          repository: "acme/atlas",
          number,
          url: `https://github.com/acme/atlas/pull/${number}`,
          source: "created",
          linkedAt: "2026-10-01T00:00:00.000Z",
          snapshot: null,
          stack: null,
        },
      ] as unknown as EnvironmentThreadShell["pullRequests"];
    state.otherCheckouts = [
      { id: "remote-project", environmentId: "laptop", workspaceRoot: "/w/atlas" },
    ];
    state.shells = [
      shell("coord"),
      shell("worker", { pullRequests: pr(21) }),
      shell("laptop-worker", {
        environmentId: "laptop" as never,
        projectId: "remote-project" as never,
        pullRequests: pr(22),
      }),
    ];
    await render();
    const prsTab = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')][3]!;
    await act(async () => prsTab.click());
    const pane = container.querySelector("#sws-pane-prs")!;
    expect(pane.querySelector("[data-prs-across-machines]")?.textContent).toBe(
      "Pull requests from both machines",
    );
    expect(pane.textContent).toContain("acme/atlas #21 · Open · host");
    expect(pane.textContent).toContain("acme/atlas #22 · Open · laptop");
  });
  it("closes the open thread and shows the thread list once Resolve succeeds", async () => {
    await render();
    await openFirstThread();
    state.settle.mockResolvedValueOnce({ _tag: "Success", value: undefined });
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="Resolve thread"]')!.click(),
    );
    expect(state.settle).toHaveBeenCalledWith({ environmentId: "host", threadId: "worker" });
    expect(container.querySelector('[aria-label="Resolve thread"]')).toBeNull();
    const pane = container.querySelector('[data-project-pane="threads"]')!;
    expect(pane.querySelector('[data-thread-id="worker"]')).not.toBeNull();
  });
  it("keeps the thread open when Resolve fails", async () => {
    await render();
    await openFirstThread();
    state.settle.mockResolvedValueOnce({ _tag: "Failure", error: new Error("offline") });
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="Resolve thread"]')!.click(),
    );
    expect(container.querySelector('[aria-label="Resolve thread"]')).not.toBeNull();
  });
  it("resolves through the native thread API without starting a provider", async () => {
    await render();
    await click("Resolve");
    expect(state.settle).toHaveBeenCalledWith({ environmentId: "host", threadId: "worker" });
    expect(state.send).not.toHaveBeenCalled();
  });
});
