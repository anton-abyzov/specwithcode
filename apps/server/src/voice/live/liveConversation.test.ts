import { describe, expect, it } from "@effect/vitest";

import type { GptLiveServerEvent } from "./gptLivePort.ts";
import {
  initialLiveConversation,
  type LiveConversationCommand,
  type LiveConversationInput,
  type LiveConversationState,
  NEEDS_YOU_LINE,
  NOT_HEARD_LINE,
  NOTICE_GRACE_MS,
  SETTLE_CAP_MS,
  stepLiveConversation,
} from "./liveConversation.ts";

/** Feeds inputs in order and keeps every command, like the bridge's loop. */
const drive = (inputs: ReadonlyArray<LiveConversationInput>, from = initialLiveConversation) => {
  let state: LiveConversationState = from;
  const commands: LiveConversationCommand[] = [];
  for (const input of inputs) {
    const step = stepLiveConversation(state, input);
    state = step.state;
    commands.push(...step.commands);
  }
  return { state, commands };
};

let eventCounter = 0;
const event = (at: number, body: Omit<GptLiveServerEvent, "event_id">, eventId?: string) =>
  ({
    type: "event",
    at,
    event: { ...body, event_id: eventId ?? `evt_${(eventCounter += 1)}` },
  }) as const;
const heard = (at: number, delta: string, eventId?: string) =>
  event(at, { type: "session.input_transcript.delta", delta }, eventId);
const said = (at: number, delta: string) =>
  event(at, { type: "session.output_transcript.delta", delta });
const delegated = (at: number, id: string, eventId?: string) =>
  event(at, { type: "session.delegation.created", delegation: { id } }, eventId);
const settle = (at: number, delegationId: string) =>
  ({ type: "settle", at, delegationId }) as const;
const answer = (at: number, delegationId: string, spoken: string) =>
  ({ type: "percy", at, delegationId, outcome: { kind: "answer", spoken } }) as const;

const asks = (commands: ReadonlyArray<LiveConversationCommand>) =>
  commands.filter((command) => command.type === "ask-percy");
const spoken = (commands: ReadonlyArray<LiveConversationCommand>) =>
  commands.flatMap((command) =>
    command.type === "send" && command.event.type === "session.commentary.append"
      ? [command.event]
      : [],
  );

describe("rebuilding the request from the transcript", () => {
  it("waits for 500 ms without new words, then asks Percy with what was heard", () => {
    const run = drive([
      heard(0, "Is the release "),
      delegated(900, "dlg_1"),
      heard(1_000, "build green?"),
      // 300 ms after the last words: not settled yet.
      settle(1_300, "dlg_1"),
    ]);
    expect(asks(run.commands)).toEqual([]);
    expect(run.commands.at(-1)).toEqual({
      type: "settle-later",
      delegationId: "dlg_1",
      afterMs: 200,
    });
    const settled = drive([settle(1_500, "dlg_1")], run.state);
    expect(asks(settled.commands)).toEqual([
      { type: "ask-percy", delegationId: "dlg_1", text: "Is the release build green?" },
    ]);
    expect(settled.commands).toContainEqual({
      type: "history",
      role: "user",
      text: "Is the release build green?",
    });
  });

  it("sends the request at the 4 s cap even while words keep arriving", () => {
    const inputs: LiveConversationInput[] = [heard(0, "Read "), delegated(100, "dlg_1")];
    for (let at = 200; at < 100 + SETTLE_CAP_MS; at += 200) inputs.push(heard(at, "more "));
    inputs.push(settle(100 + SETTLE_CAP_MS, "dlg_1"));
    const run = drive(inputs);
    expect(asks(run.commands)).toHaveLength(1);
  });

  it("uses the words before the model's reply when the delegation comes after it", () => {
    const run = drive([
      heard(0, "What needs me?"),
      said(400, "Let me check."),
      delegated(800, "dlg_1"),
      settle(1_300, "dlg_1"),
    ]);
    expect(asks(run.commands)).toEqual([
      { type: "ask-percy", delegationId: "dlg_1", text: "What needs me?" },
    ]);
  });

  it("says it did not catch anything instead of asking Percy an empty question", () => {
    const run = drive([delegated(0, "dlg_1"), settle(600, "dlg_1")]);
    expect(asks(run.commands)).toEqual([]);
    expect(spoken(run.commands).map((e) => e.content)).toEqual([NOT_HEARD_LINE]);
  });
});

describe("replays after attaching again", () => {
  it("ignores an event id it already saw, so the request is not doubled", () => {
    const run = drive([
      heard(0, "Check CI", "evt_a"),
      delegated(300, "dlg_1", "evt_b"),
      // The reattach replays the last seconds.
      heard(400, "Check CI", "evt_a"),
      delegated(400, "dlg_1", "evt_b"),
      settle(900, "dlg_1"),
    ]);
    expect(asks(run.commands)).toEqual([
      { type: "ask-percy", delegationId: "dlg_1", text: "Check CI" },
    ]);
  });

  it("never asks Percy twice for one delegation, even under a new event id", () => {
    const run = drive([
      heard(0, "Check CI"),
      delegated(300, "dlg_1"),
      settle(800, "dlg_1"),
      delegated(900, "dlg_1"),
      settle(1_500, "dlg_1"),
    ]);
    expect(asks(run.commands)).toHaveLength(1);
  });

  it("does not let an old delegation replayed after a reattach supersede the newer one", () => {
    const run = drive([
      heard(0, "Check CI"),
      delegated(300, "dlg_1"),
      settle(800, "dlg_1"),
      heard(1_000, "No, the watch build"),
      delegated(1_300, "dlg_2"),
      settle(1_800, "dlg_2"),
      delegated(2_000, "dlg_1"),
      answer(5_000, "dlg_2", "The watch build passed."),
    ]);
    expect(spoken(run.commands).map((e) => e.delegation_id)).toEqual(["dlg_2"]);
  });
});

describe("a correction (AC-03)", () => {
  it("drops the result of the request it replaced and speaks only the new one", () => {
    const run = drive([
      heard(0, "Is CI green?"),
      delegated(300, "dlg_1"),
      settle(800, "dlg_1"),
      said(900, "Checking."),
      heard(1_500, "Actually, the watch build."),
      delegated(1_800, "dlg_2"),
      settle(2_300, "dlg_2"),
      answer(3_000, "dlg_1", "CI is green."),
      answer(4_000, "dlg_2", "The watch build passed."),
    ]);
    expect(run.commands).toContainEqual({ type: "stop-waiting", delegationId: "dlg_1" });
    expect(run.commands).toContainEqual({
      type: "dropped",
      delegationId: "dlg_1",
      why: "superseded",
    });
    expect(spoken(run.commands)).toEqual([
      {
        type: "session.commentary.append",
        event_id: "say_1",
        delegation_id: "dlg_2",
        content: "The watch build passed.",
      },
    ]);
    // Percy hears what the correction replaced.
    expect(asks(run.commands).at(-1)).toEqual({
      type: "ask-percy",
      delegationId: "dlg_2",
      text: 'Actually, the watch build.\n\n(This corrects an earlier voice request: "Is CI green?")',
    });
  });

  it("drops a stale result that arrives while the correction is still gathering words", () => {
    const run = drive([
      heard(0, "Is CI green?"),
      delegated(300, "dlg_1"),
      settle(800, "dlg_1"),
      said(900, "Checking."),
      heard(1_500, "Wait, "),
      delegated(1_600, "dlg_2"),
      // Percy answers the old question before the new one is sent.
      answer(1_700, "dlg_1", "CI is green."),
      heard(1_800, "the watch build."),
      settle(2_400, "dlg_2"),
    ]);
    expect(spoken(run.commands)).toEqual([]);
    expect(asks(run.commands).at(-1)?.text).toContain("Wait, the watch build.");
  });

  it("speaks a current result exactly once, tied to its delegation", () => {
    const run = drive([
      heard(0, "What needs me?"),
      delegated(300, "dlg_1"),
      settle(800, "dlg_1"),
      answer(2_000, "dlg_1", "One approval waits."),
      answer(2_100, "dlg_1", "One approval waits."),
    ]);
    expect(spoken(run.commands)).toEqual([
      {
        type: "session.commentary.append",
        event_id: "say_1",
        delegation_id: "dlg_1",
        content: "One approval waits.",
      },
    ]);
    expect(run.commands).toContainEqual({
      type: "history",
      role: "assistant",
      text: "One approval waits.",
    });
  });
});

describe("needs you, limits and closing", () => {
  it("says once that Percy needs a tap on the phone", () => {
    const needsYou = (at: number) =>
      ({ type: "percy", at, delegationId: "dlg_1", outcome: { kind: "needs-you" } }) as const;
    const run = drive([
      heard(0, "Ship the release"),
      delegated(300, "dlg_1"),
      settle(800, "dlg_1"),
      needsYou(3_000),
      needsYou(8_000),
    ]);
    expect(spoken(run.commands).map((e) => e.content)).toEqual([NEEDS_YOU_LINE]);
  });

  it("says nothing after the session closed and stops waiting for Percy", () => {
    const run = drive([
      heard(0, "What needs me?"),
      delegated(300, "dlg_1"),
      settle(800, "dlg_1"),
      event(1_000, {
        type: "session.closed",
        reason: "remote_hangup",
        usage: { active_seconds: 30, paused_seconds: 5 },
      }),
      answer(2_000, "dlg_1", "One approval waits."),
    ]);
    expect(spoken(run.commands)).toEqual([]);
    expect(run.commands).toContainEqual({ type: "stop-waiting", delegationId: "dlg_1" });
    expect(run.commands).toContainEqual({
      type: "closed",
      reason: "remote_hangup",
      usage: { active_seconds: 30, paused_seconds: 5 },
    });
    expect(run.commands).toContainEqual({ type: "dropped", delegationId: "dlg_1", why: "closed" });
  });

  it("says the limit notice, and closes only once its words stop", () => {
    const run = drive([{ type: "limit", at: 0, notice: "Time is up." }]);
    expect(spoken(run.commands).map((e) => e.content)).toEqual(["Time is up."]);
    expect(run.commands).toContainEqual({ type: "close-later", afterMs: NOTICE_GRACE_MS });
    // As in the December 6 test: the confirmation comes with the first word.
    const speaking = drive(
      [
        said(590, " Time"),
        event(600, { type: "session.commentary.appended", client_event_id: "say_1" }),
        said(800, " is"),
        said(1_600, " up."),
        // The first look finds words 0.49 s ago: look again when 1.5 s have passed.
        { type: "notice-check", at: 2_090 },
      ],
      run.state,
    );
    expect(speaking.commands).toEqual([
      { type: "notice-check-later", afterMs: 1_490 },
      { type: "notice-check-later", afterMs: 1_010 },
    ]);
    // 1.5 s after the last word: said, so close.
    const quiet = drive([{ type: "notice-check", at: 3_100 }], speaking.state);
    expect(quiet.commands).toEqual([
      { type: "send", event: { type: "session.close", event_id: "close_2" } },
    ]);
    // A second confirmation, a late check or the grace close sends nothing more.
    const after = drive(
      [
        event(3_200, { type: "session.commentary.appended", client_event_id: "say_1" }),
        { type: "notice-check", at: 4_000 },
        { type: "close", at: NOTICE_GRACE_MS },
      ],
      quiet.state,
    );
    expect(after.commands).toEqual([]);
  });

  it("closes a confirmed notice the model never voices after 3 s", () => {
    const run = drive([
      { type: "limit", at: 0, notice: "Time is up." },
      event(600, { type: "session.commentary.appended", client_event_id: "say_1" }),
    ]);
    expect(run.commands.at(-1)).toEqual({ type: "notice-check-later", afterMs: 3_000 });
    const closed = drive([{ type: "notice-check", at: 3_600 }], run.state);
    expect(closed.commands).toEqual([
      { type: "send", event: { type: "session.close", event_id: "close_2" } },
    ]);
  });

  it("closes at the grace limit when the words never stop or never come", () => {
    const run = drive([
      { type: "limit", at: 0, notice: "Time is up." },
      said(500, " Time"),
      { type: "close", at: NOTICE_GRACE_MS },
    ]);
    expect(run.commands.at(-1)).toEqual({
      type: "send",
      event: { type: "session.close", event_id: "close_2" },
    });
  });

  it("drops results that arrive after the limit notice", () => {
    const run = drive([
      heard(0, "What needs me?"),
      delegated(300, "dlg_1"),
      settle(800, "dlg_1"),
      { type: "limit", at: 900, notice: "Time is up." },
      answer(1_000, "dlg_1", "One approval waits."),
    ]);
    expect(spoken(run.commands).map((e) => e.content)).toEqual(["Time is up."]);
  });

  it("passes usage on without adding it up", () => {
    const run = drive([
      event(0, { type: "session.usage.updated", usage: { active_seconds: 10 } }),
      event(1, { type: "session.usage.updated", usage: { active_seconds: 12 } }),
    ]);
    expect(run.commands).toEqual([
      { type: "usage", usage: { active_seconds: 10 } },
      { type: "usage", usage: { active_seconds: 12 } },
    ]);
  });
});
