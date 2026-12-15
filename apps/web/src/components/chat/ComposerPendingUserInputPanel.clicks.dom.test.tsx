// @vitest-environment jsdom

import { RuntimeRequestId } from "@specweave-studio/contracts";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";
import { QUESTION_STEP_GUARD_MS, resetQuestionCardUse } from "./questionCard.logic";
import {
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "../../pendingUserInput";
import type { PendingUserInput } from "../../session-logic";

type Drafts = Record<string, PendingUserInputDraftAnswer>;

const request = (id: string, questions: PendingUserInput["questions"]): PendingUserInput => ({
  requestId: RuntimeRequestId.make(id),
  responseCapability: "live",
  createdAt: "2026-12-15T00:00:00.000Z",
  dismissible: true,
  questions,
});

// The card from the report: a multi-select whose first two options are both
// recommended.
const nudges = request("request-nudges", [
  {
    id: "nudges",
    header: "Nudges",
    question: "Which nudges should go out?",
    multiSelect: true,
    options: [
      { label: "Akhilesh and Dario", description: "Post the Datadog draft", recommended: true },
      { label: "Fabijan", description: "Post the Core Ops Daily draft", recommended: true },
      { label: "Add 29444", description: "To the Datadog nudge" },
      { label: "Send nothing", description: "No messages today" },
    ],
  },
]);

const single = (id: string) => ({
  id,
  header: id,
  question: `Pick one for ${id}?`,
  multiSelect: false,
  options: [
    { label: `${id} first`, description: "The first option." },
    { label: `${id} second`, description: "The second option." },
  ],
});
const twoSteps = request("request-two", [single("q1"), single("q2")]);
const queued = request("request-queued", [single("q9")]);

let root: Root;
let container: HTMLDivElement;
let advances: number;
let setHostIndex: (index: number) => void;

/**
 * Holds drafts the way the chat view does: the stored draft wrapped with
 * attachment state for display, and toggles applied to what was shown.
 */
function Host(props: { requests: PendingUserInput[]; advance?: "index" | "next-request" }) {
  const [requests, setRequests] = useState(props.requests);
  const [stored, setStored] = useState<Drafts>({});
  const [index, setIndex] = useState(0);
  setHostIndex = setIndex;
  const active = requests[0];
  const answers: Drafts = Object.fromEntries(
    (active?.questions ?? []).map((question) => [
      question.id,
      { ...stored[question.id], attachmentCount: 0, attachmentsBlocked: false },
    ]),
  );
  return (
    <ComposerPendingUserInputPanel
      pendingUserInputs={requests}
      respondingRequestIds={[]}
      answers={answers}
      questionIndex={index}
      onToggleOption={(questionId, value) => {
        const question = active?.questions.find((entry) => entry.id === questionId);
        if (!question) return;
        setStored((current) => ({
          ...current,
          [questionId]: togglePendingUserInputOptionSelection(question, current[questionId], value),
        }));
      }}
      onAdvance={() => {
        advances += 1;
        if (props.advance === "next-request") {
          setRequests((current) => current.slice(1));
          setIndex(0);
        } else {
          setIndex((current) => current + 1);
        }
      }}
      onPrevious={() => setIndex((current) => Math.max(0, current - 1))}
      onDismiss={() => {}}
    />
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"],
  });
  resetQuestionCardUse();
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  advances = 0;
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const option = (letter: string) =>
  container.querySelector<HTMLElement>(`[data-question-option="${letter}"]`)!;
const checked = () =>
  [...container.querySelectorAll<HTMLElement>("[data-question-option]")]
    .filter((row) => row.getAttribute("aria-checked") === "true")
    .map((row) => row.dataset.questionOption);
const press = (element: HTMLElement) =>
  act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  });
const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms));
const header = () => container.querySelector("[data-question-card]")!.textContent ?? "";

describe("a click picks the option under it", () => {
  it("opens the reported card with nothing ticked and ticks A when A is clicked", async () => {
    await act(async () => root.render(<Host requests={[nudges]} />));
    expect(checked()).toEqual([]);
    expect(container.querySelector("[data-question-step-selection]")!.textContent).toBe(
      "None selected yet",
    );

    await press(option("A"));
    expect(checked()).toEqual(["A"]);
    expect(container.querySelector("[data-question-step-selection]")!.textContent).toBe(
      "1 selected",
    );
  });

  it("changes only the clicked row, for every row, ticking and unticking", async () => {
    await act(async () => root.render(<Host requests={[nudges]} />));
    const expected = new Set<string>();
    for (const letter of ["B", "D", "A", "C", "A", "D", "B", "C"]) {
      await press(option(letter));
      if (expected.has(letter)) expected.delete(letter);
      else expected.add(letter);
      expect(checked().toSorted()).toEqual([...expected].toSorted());
    }
  });
});

describe("a click made for one question never answers the next", () => {
  it("ignores the second click of a double click once the next question is under the pointer", async () => {
    await act(async () => root.render(<Host requests={[twoSteps]} />));
    await press(option("A"));
    await wait(200);
    expect(advances).toBe(1);
    expect(header()).toContain("Pick one for q2?");

    // The tail of the same double click, now over question two's first row.
    await wait(60);
    await press(option("A"));
    await wait(250);
    expect(checked()).toEqual([]);
    expect(advances).toBe(1);

    // A deliberate click, once the question has been on screen a moment.
    await wait(QUESTION_STEP_GUARD_MS);
    await press(option("A"));
    expect(checked()).toEqual(["A"]);
    await wait(200);
    expect(advances).toBe(2);
  });

  it("ignores it on the next waiting card too", async () => {
    await act(async () =>
      root.render(
        <Host requests={[request("request-one", [single("q1")]), queued]} advance="next-request" />,
      ),
    );
    await press(option("B"));
    await wait(200);
    expect(advances).toBe(1);
    expect(header()).toContain("Pick one for q9?");

    await wait(60);
    await press(option("B"));
    await wait(250);
    expect(checked()).toEqual([]);
    expect(advances).toBe(1);
  });

  it("guards a question that arrived by a reply in chat, and the step button and shortcut too", async () => {
    const optional = request("request-optional", [
      { ...nudges.questions[0]!, id: "q1", required: false },
      { ...nudges.questions[0]!, id: "q2", required: false },
    ]);
    await act(async () => root.render(<Host requests={[optional]} />));
    // The host moves the card on, as a reply typed in chat does.
    await act(async () => setHostIndex(1));
    const next = container.querySelector<HTMLElement>("[data-question-step-next]")!;
    await wait(60);
    await press(option("A"));
    await press(next);
    await act(async () => {
      next.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true }),
      );
    });
    // An optional multi-select: its opening ticks are untouched and unsent.
    expect(checked()).toEqual(["A", "B"]);
    expect(advances).toBe(0);

    await wait(QUESTION_STEP_GUARD_MS);
    await press(option("A"));
    expect(checked()).toEqual(["B"]);
    await press(container.querySelector<HTMLElement>("[data-question-step-next]")!);
    expect(advances).toBe(1);
  });

  it("does not silence another card on screen when one card moves on", async () => {
    await act(async () =>
      root.render(
        <>
          <Host requests={[twoSteps]} />
          <Host requests={[nudges]} />
        </>,
      ),
    );
    const cards = container.querySelectorAll<HTMLElement>("[data-question-card-root]");
    await press(cards[0]!.querySelector<HTMLElement>('[data-question-option="A"]')!);
    await wait(260);
    const other = cards[1]!.querySelector<HTMLElement>('[data-question-option="C"]')!;
    await press(other);
    expect(other.getAttribute("aria-checked")).toBe("true");
  });

  it("drops a pending auto-advance when the question changed by another route", async () => {
    await act(async () => root.render(<Host requests={[twoSteps]} />));
    await press(option("A"));
    // Before the 200 ms wait ends, a reply in chat moves the card on.
    await wait(50);
    await act(async () => setHostIndex(1));
    expect(header()).toContain("Pick one for q2?");
    await wait(500);
    expect(advances).toBe(0);
  });
});

describe("a letter key goes to the card being answered", () => {
  const second = request("request-second", [{ ...nudges.questions[0]!, id: "second" }]);
  const rows = (card: number, letter: string) =>
    container
      .querySelectorAll<HTMLElement>("[data-question-card-root]")
      [card]!.querySelector<HTMLElement>(`[data-question-option="${letter}"]`)!;
  const tickedIn = (card: number) =>
    [
      ...container
        .querySelectorAll<HTMLElement>("[data-question-card-root]")
        [card]!.querySelectorAll<HTMLElement>("[data-question-option]"),
    ]
      .filter((row) => row.getAttribute("aria-checked") === "true")
      .map((row) => row.dataset.questionOption);
  const key = (target: EventTarget, letter: string) =>
    act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: letter, bubbles: true }));
    });

  it("picks on neither card until one was used, then on the one used or focused", async () => {
    await act(async () =>
      root.render(
        <>
          <Host requests={[nudges]} />
          <Host requests={[second]} />
        </>,
      ),
    );
    await key(document.body, "b");
    expect([tickedIn(0), tickedIn(1)]).toEqual([[], []]);

    // A press in the second card makes it the one a key from elsewhere means.
    await act(async () => {
      rows(1, "A").dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    });
    await key(document.body, "b");
    expect([tickedIn(0), tickedIn(1)]).toEqual([[], ["B"]]);

    // A key pressed inside a card belongs to that card, whichever was used last.
    await key(rows(0, "A"), "c");
    expect([tickedIn(0), tickedIn(1)]).toEqual([["C"], ["B"]]);
  });
});
