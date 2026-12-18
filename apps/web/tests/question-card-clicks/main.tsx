// The question card under real pointer and key input (increment 1883), on
// synthetic questions. The host keeps drafts the way the chat view does: the
// stored draft wrapped with attachment state for display. Query:
//   ?scene=report|steps|two|waiting&theme=light|dark
// verify.mjs clicks and types with a real browser and screenshots each scene.
import { RuntimeRequestId } from "@specweave-studio/contracts";
import { useState } from "react";
import { createRoot } from "react-dom/client";

import { ComposerBanner } from "../../src/components/chat/ComposerBanner";
import { ThreadBlockerNote } from "../../src/components/chat/ThreadBlockerNote";
import { ComposerPendingUserInputPanel } from "../../src/components/chat/ComposerPendingUserInputPanel";
import {
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "../../src/pendingUserInput";
import type { PendingUserInput } from "../../src/session-logic";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
const scene = params.get("scene") ?? "report";

type Drafts = Record<string, PendingUserInputDraftAnswer>;
type Questions = PendingUserInput["questions"];

const request = (id: string, questions: Questions): PendingUserInput => ({
  requestId: RuntimeRequestId.make(id),
  responseCapability: "live",
  createdAt: "2026-12-15T00:00:00.000Z",
  dismissible: true,
  questions,
});

// The reported card: a multi-select whose first two options are recommended.
const nudges = (id: string): Questions[number] => ({
  id,
  header: "Nudges",
  question: "Which nudges should go out today?",
  multiSelect: true,
  options: [
    { label: "Akhilesh and Dario", description: "Post the Datadog draft", recommended: true },
    { label: "Fabijan", description: "Post the Core Ops Daily draft", recommended: true },
    { label: "Add 29444 to the Datadog nudge", description: "Include the conflict" },
    { label: "Send nothing", description: "No messages today" },
  ],
});
const single = (id: string, title: string): Questions[number] => ({
  id,
  header: title,
  question: `${title}: which one?`,
  multiSelect: false,
  options: [
    { label: `${title} first`, description: "The first option." },
    { label: `${title} second`, description: "The second option." },
    { label: `${title} third`, description: "The third option." },
  ],
});

declare global {
  interface Window {
    /** Every answer a card sent, for verify.mjs. */
    fixtureSubmitted: Array<{ card: string; answers: Record<string, ReadonlyArray<string>> }>;
  }
}
window.fixtureSubmitted = [];

function Card(props: { name: string; requests: PendingUserInput[] }) {
  const [requests, setRequests] = useState(props.requests);
  const [stored, setStored] = useState<Record<string, Drafts>>({});
  const [index, setIndex] = useState(0);
  const active = requests[0];
  if (!active) {
    return (
      <p data-card-done={props.name} className="p-3 text-sm text-muted-foreground">
        Nothing left to answer.
      </p>
    );
  }
  const drafts = stored[active.requestId] ?? {};
  const answers: Drafts = Object.fromEntries(
    active.questions.map((question) => [
      question.id,
      { ...drafts[question.id], attachmentCount: 0, attachmentsBlocked: false },
    ]),
  );
  return (
    <div data-card={props.name} className="w-[30rem] rounded-xl border border-border bg-card">
      <ComposerPendingUserInputPanel
        pendingUserInputs={requests}
        respondingRequestIds={[]}
        answers={answers}
        questionIndex={index}
        onToggleOption={(questionId, value) => {
          const question = active.questions.find((entry) => entry.id === questionId);
          if (!question) return;
          setStored((current) => ({
            ...current,
            [active.requestId]: {
              ...current[active.requestId],
              [questionId]: togglePendingUserInputOptionSelection(
                question,
                current[active.requestId]?.[questionId],
                value,
              ),
            },
          }));
        }}
        onAdvance={() => {
          if (index + 1 < active.questions.length) {
            setIndex(index + 1);
            return;
          }
          window.fixtureSubmitted.push({
            card: props.name,
            answers: Object.fromEntries(
              active.questions.map((question) => [
                question.id,
                drafts[question.id]?.selectedOptionValues ?? [],
              ]),
            ),
          });
          setRequests((current) => current.slice(1));
          setIndex(0);
        }}
        onPrevious={() => setIndex((current) => Math.max(0, current - 1))}
        onDismiss={() => {}}
      />
    </div>
  );
}

// Match the coordinator's sibling notice and form, including the display:contents
// wrapper. A short panel forces ordinary descriptions into compact rows.
function Waiting() {
  const [dismissed, setDismissed] = useState(false);
  const compact = params.has("compact");
  const question = {
    ...single("room", "Workshop schedule"),
    question:
      "Which schedule gives the volunteers time to prepare both rooms and leaves a break between the morning and afternoon workshops?",
    options: compact
      ? [
          {
            label: "Morning",
            description: "Book the large room for the first session and allow time for setup.",
            recommended: true,
          },
          { label: "Afternoon", description: "Give both groups more time to prepare." },
          {
            label: "Both sessions",
            description: "Reserve the same room twice with a break for lunch.",
          },
          { label: "Postpone", description: "Ask the volunteers for another date." },
        ]
      : [
          {
            label:
              "Start the first session at nine, keep the larger room for both groups and leave an hour for the volunteers to move the tables and check the projector.",
            description: "",
          },
        ],
  };
  return (
    <section
      className="project-coordinator sws-coordinator"
      style={{ ["--chat-panel-height" as string]: compact ? "440px" : "900px" }}
    >
      <div className="contents">
        <div className="project-conversation">
          <p>Both rooms are available on Friday.</p>
        </div>
        {!dismissed && (
          <ThreadBlockerNote
            decision
            blocker="Choose a workshop schedule before we reserve the rooms. The volunteers need the final start time and a break between sessions to prepare the equipment."
            onDismiss={() => setDismissed(true)}
          />
        )}
        <form className="project-composer sws-composer">
          <ComposerBanner.Root
            placement="floating"
            variant="info"
            className="mb-2"
            data-coordinator-question="room"
          >
            <ComposerPendingUserInputPanel
              pendingUserInputs={[request("room", [question])]}
              respondingRequestIds={[]}
              answers={{}}
              questionIndex={0}
              askedBy="Coordinator"
              onToggleOption={() => {}}
              onAdvance={() => {}}
              onDismiss={() => {}}
            />
          </ComposerBanner.Root>
          <div className="sws-composer-card">
            <textarea aria-label="Reply" placeholder="Ask Persi anything" />
          </div>
        </form>
      </div>
    </section>
  );
}

const scenes: Record<string, React.ReactNode> = {
  report: <Card name="report" requests={[request("r-report", [nudges("nudges")])]} />,
  steps: (
    <Card
      name="steps"
      requests={[
        request("r-steps", [single("q1", "Region"), single("q2", "Plan")]),
        request("r-queued", [single("q3", "Billing")]),
      ]}
    />
  ),
  two: (
    <div className="flex gap-4">
      <Card name="left" requests={[request("r-left", [nudges("left")])]} />
      <Card name="right" requests={[request("r-right", [nudges("right")])]} />
    </div>
  ),
};

createRoot(document.getElementById("root")!).render(
  scene === "waiting" ? (
    <Waiting />
  ) : (
    <div className="p-6" style={{ ["--chat-panel-height" as string]: "900px" }}>
      {scenes[scene] ?? scenes.report}
    </div>
  ),
);
