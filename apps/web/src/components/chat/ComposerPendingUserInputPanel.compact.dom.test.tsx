// @vitest-environment jsdom

import { blockedPreviewQuestion, RuntimeRequestId } from "@specweave-studio/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";
import {
  nextCollapsedThreads,
  QUESTION_CARD_COLLAPSED_LIMIT,
  QUESTION_CARD_COLLAPSED_STORAGE_KEY,
} from "./questionCardCollapse";
import type { PendingUserInput } from "../../session-logic";

const prompt: PendingUserInput = {
  requestId: RuntimeRequestId.make("request-compact"),
  responseCapability: "live",
  createdAt: "2026-11-18T00:00:00.000Z",
  dismissible: true,
  questions: [
    {
      id: "q1",
      header: "First feature",
      question: "Which first-feature step should a new user see?",
      multiSelect: false,
      options: [
        {
          label: "Guided first feature",
          description: "Open a short guide that writes one small feature in a sample project.",
          recommended: true,
        },
        { label: "Machine list first", description: "Keep today's order." },
        { label: "Skip both", description: "Land in the coordinator." },
      ],
    },
  ],
};

let root: Root;
let container: HTMLDivElement;
let picked: string[];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  picked = [];
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const render = (collapseKey?: string) =>
  act(async () =>
    root.render(
      <ComposerPendingUserInputPanel
        pendingUserInputs={[prompt]}
        respondingRequestIds={[]}
        answers={{}}
        questionIndex={0}
        onToggleOption={(_, value) => picked.push(value)}
        onAdvance={() => {}}
        onDismiss={() => {}}
        collapseKey={collapseKey}
      />,
    ),
  );

const option = (letter: string) =>
  container.querySelector<HTMLElement>(`[data-question-option="${letter}"]`)!;
const toggle = () =>
  container.querySelector<HTMLButtonElement>("[data-pending-user-input-toggle]")!;

describe("compact question options", () => {
  it("still picks an option when its row is clicked", async () => {
    await render();
    await act(async () => option("C").click());
    expect(picked).toEqual(["Skip both"]);
  });
});

describe("folding the question card", () => {
  it("remembers the fold for the thread and not for others", async () => {
    await render("env:thread-1");
    await act(async () => toggle().click());
    expect(JSON.parse(localStorage.getItem(QUESTION_CARD_COLLAPSED_STORAGE_KEY)!)).toEqual([
      "env:thread-1",
    ]);

    await act(async () => root.unmount());
    root = createRoot(container);
    await render("env:thread-1");
    expect(toggle().dataset.pendingUserInputToggle).toBe("collapsed");

    await render("env:thread-2");
    expect(toggle().dataset.pendingUserInputToggle).toBe("expanded");

    await render("env:thread-1");
    await act(async () => toggle().click());
    expect(toggle().dataset.pendingUserInputToggle).toBe("expanded");
    expect(JSON.parse(localStorage.getItem(QUESTION_CARD_COLLAPSED_STORAGE_KEY)!)).toEqual([]);
  });
});

describe("nextCollapsedThreads", () => {
  it("adds once, removes, and drops the oldest past the limit", () => {
    expect(nextCollapsedThreads(["a"], "a", true)).toEqual(["a"]);
    expect(nextCollapsedThreads(["a", "b"], "a", false)).toEqual(["b"]);
    const full = Array.from({ length: QUESTION_CARD_COLLAPSED_LIMIT }, (_, index) => `t${index}`);
    const next = nextCollapsedThreads(full, "new", true);
    expect(next).toHaveLength(QUESTION_CARD_COLLAPSED_LIMIT);
    expect(next[0]).toBe("t1");
    expect(next.at(-1)).toBe("new");
  });
});

describe("blocked Preview actions", () => {
  const blocked = (id: string, action: string): PendingUserInput => ({
    ...prompt,
    responseCapability: "message",
    requestId: RuntimeRequestId.make("payment:v1:" + id.repeat(64) + ":1"),
    questions: [
      {
        id: "allow",
        header: "Page unavailable",
        question:
          "Persi could not read this page.\n\nSite: Unknown\nAmount: Unknown\nPayee: Unknown\n\nRequested action: " +
          action +
          ". Only enter card details yourself, directly on the site.\n\nThe agent will not perform this step. Continue on the page yourself or stop here.",
        multiSelect: false,
        allowCustomAnswer: false,
        options: [
          { label: "Stop payment", description: "Stop this action." },
          { label: "I'll take over", description: "Leave this step to me." },
        ],
      },
    ],
  });

  it("shows an older unreadable Chrome card without payment wording, outside the Preview group", async () => {
    await act(async () =>
      root.render(
        <ComposerPendingUserInputPanel
          pendingUserInputs={[blocked("e", "chrome_evaluate")]}
          respondingRequestIds={[]}
          answers={{}}
          questionIndex={0}
          onToggleOption={vi.fn()}
          onAdvance={vi.fn()}
          onDismiss={vi.fn()}
        />,
      ),
    );
    expect(option("A").textContent).toContain("Stop this action");
    expect(container.textContent).not.toMatch(/Stop payment|card details|Amount/);
    expect(container.querySelector("[data-dismiss-blocked-preview]")).toBeNull();
  });

  it("cancels only blocked Preview requests, including a reopened one, without sending a pending choice", async () => {
    vi.useFakeTimers();
    const first = blocked("a", "preview_evaluate");
    const second = blocked("b", "preview_click");
    const reopened = {
      ...second,
      questions: [blockedPreviewQuestion("preview_click")],
      requestId: RuntimeRequestId.make("update-reopen:" + second.requestId),
    };
    const other = blocked("c", "chrome_evaluate");
    const checkout = blocked("d", "preview_evaluate");
    const pending = [
      first,
      prompt,
      other,
      { ...first, requestId: RuntimeRequestId.make("ask-user:unrelated") },
      { ...checkout, questions: [{ ...checkout.questions[0]!, header: "Payment review" }] },
      reopened,
      reopened,
    ];
    const dismiss = vi.fn(),
      advance = vi.fn();
    const show = (busy: PendingUserInput[] = []) =>
      act(async () =>
        root.render(
          <ComposerPendingUserInputPanel
            pendingUserInputs={pending}
            respondingRequestIds={busy.map((p) => p.requestId)}
            answers={{}}
            questionIndex={0}
            onToggleOption={vi.fn()}
            onAdvance={advance}
            onDismiss={dismiss}
          />,
        ),
      );
    const recovery = () =>
      container.querySelector<HTMLButtonElement>("[data-dismiss-blocked-preview]")!;
    try {
      await show([reopened]);
      expect(recovery().disabled).toBe(true);
      await show();
      await act(async () => option("B").click());
      await act(async () => recovery().click());
      await act(async () => vi.advanceTimersByTimeAsync(300));
      expect(dismiss.mock.calls).toEqual([[first.requestId], [reopened.requestId]]);
      expect(advance).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
