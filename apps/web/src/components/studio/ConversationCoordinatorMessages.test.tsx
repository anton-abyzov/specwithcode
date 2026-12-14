import type { CoordinatorMessageView } from "@specweave-studio/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../studio/useCoordinatorMessages", () => ({ useCoordinatorMessages: () => ({}) }));

import { usePeerMessagePlacement } from "./ConversationCoordinatorMessages";
import { CoordinatorOutgoingMessages } from "./CoordinatorMessageCard";

const id = (letter: string) => `cm-${letter.repeat(40)}`;

function message(letter: string, over: Partial<CoordinatorMessageView> = {}) {
  return {
    id: id(letter),
    externalId: `ext-${letter}`,
    direction: "incoming",
    peerEnvironmentId: "env-m5",
    kind: "finding",
    subject: letter,
    text: "",
    refs: [],
    count: 1,
    state: "delivered",
    receivedAt: letter.charCodeAt(0),
    updatedAt: 1,
    ...over,
  } as CoordinatorMessageView;
}

function place(
  all: CoordinatorMessageView[],
  rows: { message: { id: string; runId?: string | null; createdAt?: string } }[],
  firstShown: number,
  moreHistory = false,
  ready = true,
) {
  let result: ReturnType<typeof usePeerMessagePlacement> | undefined;
  function Probe() {
    result = usePeerMessagePlacement(
      { byId: new Map(all.map((each) => [each.id, each])), card: { all } },
      rows,
      firstShown,
      moreHistory,
      ready,
    );
    return null;
  }
  renderToStaticMarkup(<Probe />);
  return result!;
}

describe("usePeerMessagePlacement (1427 AC-18)", () => {
  it("keeps incoming messages no row stands for, and none a hidden row already stands for", () => {
    const posted = message("a");
    const above = message("b");
    const quiet = message("c", { state: "quiet" });
    const sent = message("d", { direction: "outgoing" });
    const rows = [
      { message: { id: `coordinator-message:${above.id}:1` } },
      { message: { id: `coordinator-message:${posted.id}:1` } },
    ];
    const { cards, incomingRest } = place([posted, above, quiet, sent], rows, 1);
    expect([...cards.keys()]).toEqual([`coordinator-message:${posted.id}:1`]);
    expect(incomingRest.map((each) => each.id)).toEqual([quiet.id]);
  });

  it("keeps a message sent by a hidden turn out of the end, and older ones while history loads", () => {
    const hidden = message("a", { direction: "outgoing", sourceRunId: "run-1" });
    const unplaced = message("b", { direction: "outgoing", receivedAt: 50 });
    const late = message("c", { direction: "outgoing", receivedAt: 5_000 });
    const rows = [
      { message: { id: "row-1", runId: "run-1", createdAt: new Date(10).toISOString() } },
      { message: { id: "row-2", runId: "run-2", createdAt: new Date(1_000).toISOString() } },
    ];
    const { outgoing } = place([hidden, unplaced, late], rows, 1);
    expect([...outgoing.byRow.keys()]).toEqual([]);
    expect(outgoing.rest.map((each) => each.id)).toEqual([late.id]);
    const loading = place([unplaced, late], rows.slice(1), 0, true);
    expect(loading.outgoing.rest.map((each) => each.id)).toEqual([late.id]);
  });

  it("nests a quiet answer under the message it answers, once", () => {
    const sent = message("a", { direction: "outgoing", sourceRunId: "run-1" });
    const answer = message("b", { kind: "reply", replyTo: sent.externalId, state: "quiet" });
    const rows = [{ message: { id: "row-1", runId: "run-1" } }];
    const { outgoing, incomingRest, card } = place([sent, answer], rows, 0);
    expect(outgoing.byRow.get("row-1")?.map((each) => each.id)).toEqual([sent.id]);
    expect(incomingRest).toEqual([]);
    const html = renderToStaticMarkup(<CoordinatorOutgoingMessages {...card} messages={[sent]} />);
    expect(html.match(/data-direction="incoming"/g)).toHaveLength(1);
  });
});

describe("usePeerMessagePlacement hydration guard", () => {
  it("withholds unplaced peer rows until thread hydration finishes", () => {
    const incoming = message("e");
    const outgoing = message("f", { direction: "outgoing" });
    const loading = place([incoming, outgoing], [], 0, false, false);
    expect(loading.cards.size).toBe(0);
    expect(loading.outgoing.rest).toEqual([]);
    expect(loading.incomingRest).toEqual([]);

    const hydrated = place([incoming, outgoing], [], 0, false, true);
    expect(hydrated.outgoing.rest.map((each) => each.id)).toEqual([outgoing.id]);
    expect(hydrated.incomingRest.map((each) => each.id)).toEqual([incoming.id]);
  });
});
