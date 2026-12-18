import { describe, expect, it } from "vite-plus/test";

import {
  ALERT_QUESTION_MAX_LENGTH,
  alertQuestion,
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
