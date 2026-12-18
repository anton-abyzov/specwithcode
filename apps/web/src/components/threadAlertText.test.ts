import { describe, expect, it } from "vite-plus/test";

import {
  ALERT_QUESTION_MAX_LENGTH,
  alertQuestion,
  alertSourceLabel,
  alertSourceRelation,
  alertThreadLabel,
  alertThreadName,
} from "./threadAlertText";

describe("alertThreadName", () => {
  it("names a coordinator by its project's current name, not its stored title", () => {
    expect(
      alertThreadName({
        isCoordinator: true,
        title: "Percy coordinator",
        projectTitle: "Persi",
      }),
    ).toBe("Persi");
  });

  it("keeps any other thread's own title", () => {
    expect(
      alertThreadName({ isCoordinator: false, title: " CPU check ", projectTitle: "Persi" }),
    ).toBe("CPU check");
    expect(
      alertThreadName({
        isCoordinator: true,
        title: "Old coordinator",
        projectTitle: null,
      }),
    ).toBe("Old coordinator");
  });
});

describe("alertThreadLabel", () => {
  it("names the project when the person is looking at another one", () => {
    expect(
      alertThreadLabel({ threadName: "CPU check", projectTitle: "Persi", projectOnScreen: false }),
    ).toBe("Persi · CPU check");
  });

  it("leaves the project out on its own page and never repeats it for a coordinator", () => {
    expect(
      alertThreadLabel({ threadName: "CPU check", projectTitle: "Persi", projectOnScreen: true }),
    ).toBe("CPU check");
    expect(
      alertThreadLabel({ threadName: "Persi", projectTitle: "Persi", projectOnScreen: false }),
    ).toBe("Persi");
  });
});

describe("alertSourceLabel (1936)", () => {
  it("marks an alert from a thread that is not on screen", () => {
    expect(
      alertSourceLabel({ threadLabel: "Persi · CPU check", relation: "other", hostTitle: null }),
    ).toBe("Another thread: Persi · CPU check");
  });

  it("names a subagent's host while the host is on screen", () => {
    expect(
      alertSourceLabel({ threadLabel: "Run tests", relation: "subagent", hostTitle: " Ship it " }),
    ).toBe("Subagent of Ship it: Run tests");
    expect(
      alertSourceLabel({ threadLabel: "Run tests", relation: "subagent", hostTitle: "" }),
    ).toBe("Subagent: Run tests");
  });

  it("leaves the label alone when no thread is on screen", () => {
    expect(alertSourceLabel({ threadLabel: "CPU check", relation: "none", hostTitle: null })).toBe(
      "CPU check",
    );
  });
});

describe("alertSourceRelation (1936)", () => {
  const base = { environmentId: "m1", threadId: "child", hostThreadId: "host", peek: null };

  it("is none with no thread on screen, or for the thread or peek on screen", () => {
    expect(alertSourceRelation({ ...base, active: null })).toBe("none");
    expect(
      alertSourceRelation({ ...base, active: { environmentId: "m1", threadId: "child" } }),
    ).toBe("none");
    expect(
      alertSourceRelation({
        ...base,
        active: { environmentId: "m1", threadId: "host" },
        peek: { environmentId: "m1", hostThreadId: "host", subagentThreadId: "child" },
      }),
    ).toBe("none");
  });

  it("is subagent while the alert's host is on screen", () => {
    expect(
      alertSourceRelation({ ...base, active: { environmentId: "m1", threadId: "host" } }),
    ).toBe("subagent");
  });

  it("is other for any other thread on screen, on any machine", () => {
    expect(
      alertSourceRelation({ ...base, active: { environmentId: "m1", threadId: "elsewhere" } }),
    ).toBe("other");
    expect(
      alertSourceRelation({ ...base, active: { environmentId: "m2", threadId: "host" } }),
    ).toBe("other");
    expect(
      alertSourceRelation({
        ...base,
        hostThreadId: "child",
        active: { environmentId: "m1", threadId: "elsewhere" },
      }),
    ).toBe("other");
  });
});

describe("alertQuestion", () => {
  it("quotes the open card's prompt first", () => {
    expect(
      alertQuestion({
        pendingRuntimeRequest: { prompt: "Which process groups should I stop?" },
        reportedBlocker: "Something older",
      }),
    ).toBe("Which process groups should I stop?");
  });

  it("quotes an open report blocker as one plain line", () => {
    expect(
      alertQuestion({
        pendingRuntimeRequest: null,
        reportedBlocker:
          "The question from [CPU check](studio://thread/t1) is open:\n**stop** the `helper`?",
      }),
    ).toBe("The question from CPU check is open: stop the helper?");
  });

  it("quotes nothing for a wait, an empty blocker or a card without a prompt", () => {
    expect(alertQuestion({ pendingRuntimeRequest: null, reportedBlocker: "Waiting for CI." })).toBe(
      null,
    );
    expect(alertQuestion({ pendingRuntimeRequest: null, reportedBlocker: "  " })).toBeNull();
    expect(
      alertQuestion({
        pendingRuntimeRequest: null,
        reportedBlocker: "none requiring Anton’s action.",
      }),
    ).toBeNull();
    expect(
      alertQuestion({
        pendingRuntimeRequest: null,
        reportedBlocker:
          "No user action needed. Merge and live verification remain pending. Continuous camera streaming and independent foreground control remain unsupported.",
      }),
    ).toBeNull();
    expect(
      alertQuestion({ pendingRuntimeRequest: {}, reportedBlocker: "Pick A or B?" }),
    ).toBeNull();
  });

  it("cuts a long question", () => {
    const question = alertQuestion({
      pendingRuntimeRequest: null,
      reportedBlocker: "x ".repeat(200),
    });
    expect(question!.length).toBe(ALERT_QUESTION_MAX_LENGTH);
    expect(question!.endsWith("…")).toBe(true);
  });
});
