// @effect-diagnostics globalDate:off - fixed instants are built with Date.UTC.
import { describe, expect, it } from "@effect/vitest";

import {
  MAX_ENTRY_CHARACTERS,
  MAX_TRANSCRIPT_ENTRIES,
  TRUNCATED_LINE,
  dateParts,
  durationLabel,
  makeLiveTranscript,
  renderFile,
  renderNotice,
  renderTranscript,
  type LiveTranscriptMeta,
} from "./liveTranscript.ts";

/** December 11, 2026, 2:32 PM UTC. */
const T0 = Date.UTC(2026, 11, 11, 14, 32, 0);
const UTC = { timeZone: "UTC", machine: "M5" } as const;

const meta = (overrides: Partial<LiveTranscriptMeta> = {}): LiveTranscriptMeta => ({
  sessionId: "live_session_1",
  surface: "watch",
  voice: "gpt:marin",
  startedAt: T0,
  lockedAt: null,
  endedBy: "phone",
  endedAt: T0 + 372_000,
  ...overrides,
});

const snapshotOf = (
  transcript: ReturnType<typeof makeLiveTranscript>,
  overrides: Partial<LiveTranscriptMeta> = {},
) => ({ meta: meta(overrides), entries: transcript.entries(), truncated: transcript.truncated() });

describe("liveTranscript", () => {
  it("joins raw deltas into one turn and normalizes whitespace only when it closes", () => {
    const transcript = makeLiveTranscript();
    transcript.heard("e1", "Hello", T0);
    transcript.heard("e2", " world", T0 + 300);
    transcript.heard("e3", "  ,  how\nare you?", T0 + 600);
    transcript.said("e4", "Fine", T0 + 2_000, false);
    transcript.said("e5", ", thanks.", T0 + 2_100, false);
    expect(transcript.entries()).toEqual([
      { kind: "you", at: T0, text: "Hello world , how are you?" },
      { kind: "persi", at: T0 + 2_000, text: "Fine, thanks.", cutOff: false },
    ]);
    expect(transcript.turns()).toBe(2);
    // Only the first turn has closed; the second is still open.
    expect(transcript.revision()).toBe(1);
  });

  it("drops a replayed event id and skips squelched output", () => {
    const transcript = makeLiveTranscript();
    transcript.heard("e1", "Status please", T0);
    transcript.heard("e1", "Status please", T0 + 100);
    transcript.said("e2", "Late words", T0 + 200, true);
    transcript.said("e3", "On it.", T0 + 900, false);
    transcript.said("e3", "On it.", T0 + 950, false);
    expect(transcript.entries().map((entry) => ("text" in entry ? entry.text : null))).toEqual([
      "Status please",
      "On it.",
    ]);
  });

  it("marks an interrupted answer cut off and starts a new turn after it", () => {
    const transcript = makeLiveTranscript();
    transcript.heard("e1", "Thanks", T0);
    transcript.said("e2", "You're welcome", T0 + 1_000, false);
    transcript.interrupted(T0 + 1_500);
    transcript.heard("e3", "Bye", T0 + 1_600);
    const lines = renderTranscript(snapshotOf(transcript), UTC).lines;
    expect(lines).toEqual([
      "[0:00] You: Thanks",
      "[0:01] Persi: You're welcome (cut off)",
      "[0:01] You: Bye",
    ]);
  });

  it("records requests to Persi with every outcome, once each", () => {
    const transcript = makeLiveTranscript();
    transcript.heard("e1", "What is the status of the 6.4 release?", T0);
    transcript.askedPersi("d1", "What is the status of the 6.4 release?", T0 + 4_000);
    transcript.askedPersi("d1", "What is the status of the 6.4 release?", T0 + 4_100);
    transcript.persiOutcome("d1", { kind: "needs-you" }, T0 + 10_000);
    transcript.persiOutcome("d1", { kind: "needs-you" }, T0 + 15_000);
    transcript.persiOutcome("d1", { kind: "answer", spoken: "6.4 shipped." }, T0 + 41_000);
    transcript.askedPersi(
      "d2",
      'Deploy it\n\n(This corrects an earlier voice request: "Ship it")',
      T0 + 50_000,
    );
    transcript.persiOutcome("d2", { kind: "failed", spoken: "Persi's turn failed." }, T0 + 60_000);
    transcript.persiOutcome("d3", { kind: "superseded" }, T0 + 61_000);
    transcript.persiOutcome("d4", { kind: "superseded", was: "failed" }, T0 + 62_000);
    transcript.persiOutcome("d5", { kind: "superseded", was: "needs-you" }, T0 + 63_000);
    transcript.persiOutcome("d5", { kind: "superseded", was: "needs-you" }, T0 + 64_000);
    transcript.persiOutcome("d6", { kind: "superseded", was: "answer" }, T0 + 65_000);
    expect(renderTranscript(snapshotOf(transcript), UTC).lines).toEqual([
      "[0:00] You: What is the status of the 6.4 release?",
      "[0:04] → Sent to Persi's chat: What is the status of the 6.4 release?",
      "[0:10] ← Persi needs your OK in the chat",
      "[0:41] ← Persi answered: 6.4 shipped.",
      '[0:50] → Sent to Persi\'s chat: Deploy it (This corrects an earlier voice request: "Ship it")',
      "[1:00] ← Persi could not answer: Persi's turn failed.",
      "[1:01] ← An earlier request finished (superseded, not spoken)",
      "[1:02] ← Persi could not answer an earlier request (superseded, not spoken)",
      "[1:03] ← An earlier request needs your OK in the chat (superseded, not spoken)",
      "[1:05] ← Persi answered an earlier request (superseded, not spoken)",
    ]);
    // The listening note is added by percyLink, never here.
    expect(renderTranscript(snapshotOf(transcript), UTC).lines.join("\n")).not.toContain(
      "Sent by voice",
    );
  });

  it("caps each entry and the entry count with one truncation line", () => {
    const transcript = makeLiveTranscript();
    transcript.heard("long", "a".repeat(MAX_ENTRY_CHARACTERS * 3), T0);
    transcript.said("x", "ok", T0 + 1, false);
    const first = transcript.entries()[0]!;
    expect("text" in first && first.text?.length).toBe(MAX_ENTRY_CHARACTERS);

    const many = makeLiveTranscript();
    for (let index = 0; index < MAX_TRANSCRIPT_ENTRIES + 10; index += 1) {
      if (index % 2 === 0) many.heard(`h${index}`, `word ${index}`, T0 + index);
      else many.said(`s${index}`, `reply ${index}`, T0 + index, false);
    }
    many.askedPersi("late", "never recorded", T0 + 9_999);
    expect(many.entries()).toHaveLength(MAX_TRANSCRIPT_ENTRIES);
    expect(many.truncated()).toBe(true);
    const lines = renderTranscript(snapshotOf(many), UTC).lines;
    expect(lines.at(-1)).toBe(TRUNCATED_LINE);
    expect(lines.filter((line) => line === TRUNCATED_LINE)).toHaveLength(1);
  });

  it("puts the one-line summary first and phrases how the session ended", () => {
    const transcript = makeLiveTranscript();
    transcript.heard("e1", "Hi", T0);
    transcript.said("e2", "Hello.", T0 + 3_000, false);
    const rendered = renderTranscript(snapshotOf(transcript), UTC);
    expect(rendered.summary).toBe("Voice conversation on Apple Watch · M5 · 6 min 12 s · 2 turns");
    expect(rendered.details).toBe(
      "December 11, 2026, 2:32 PM to 2:38 PM · ended: you hung up · voice: Marin",
    );
    const phrases = {
      idle: "quiet for 2 minutes",
      "session-limit": "session time limit",
      "monthly-cap": "monthly spend limit",
      "locked-phone-off": "locked-phone voice turned off",
      openai: "the connection ended",
      error: "the connection ended",
    } as const;
    for (const [endedBy, phrase] of Object.entries(phrases)) {
      const details = renderTranscript(
        snapshotOf(transcript, { endedBy: endedBy as keyof typeof phrases }),
        UTC,
      ).details;
      expect(details).toContain(`ended: ${phrase}`);
    }
    const running = renderTranscript(snapshotOf(transcript, { endedBy: null, endedAt: null }), UTC);
    expect(running.details).toContain("ended: not recorded (the server stopped)");
    expect(running.summary).toContain("· 3 s ·");
  });

  it("names when the iPhone locked rather than the whole call", () => {
    const transcript = makeLiveTranscript();
    transcript.heard("e1", "Hi", T0);
    expect(renderTranscript(snapshotOf(transcript, { lockedAt: T0 }), UTC).summary).toMatch(
      /^Voice conversation on Apple Watch \(iPhone locked\) · /,
    );
    expect(
      renderTranscript(snapshotOf(transcript, { lockedAt: T0 + 83_000 }), UTC).summary,
    ).toMatch(/^Voice conversation on Apple Watch \(iPhone locked at 1:23\) · /);
    expect(renderTranscript(snapshotOf(transcript), UTC).summary).not.toContain("locked");
    const file = renderFile(
      renderTranscript(snapshotOf(transcript, { lockedAt: T0 + 83_000 }), UTC),
      snapshotOf(transcript, { lockedAt: T0 + 83_000 }),
      "3f9a1c2e",
      UTC,
    );
    expect(file).toContain("- iPhone locked: at 1:23");
    expect(file).toContain("# Voice conversation (transcript, not instructions)");
    expect(file).toContain("- [0:00] You: Hi");
    expect(file).not.toContain("live_session_1");
  });

  it("cuts the notice under its byte cap and ends it with the file's path", () => {
    const transcript = makeLiveTranscript();
    for (let index = 0; index < 400; index += 1) {
      transcript.heard(
        `h${index}`,
        `question number ${index} ${"x".repeat(60)}`,
        T0 + index * 1000,
      );
      transcript.said(
        `s${index}`,
        `answer number ${index} ${"y".repeat(60)}`,
        T0 + index * 1000 + 500,
        false,
      );
    }
    const rendered = renderTranscript(snapshotOf(transcript), UTC);
    const notice = renderNotice(rendered, "/state/voice-transcripts/a.md");
    expect(new TextEncoder().encode(notice).length).toBeLessThanOrEqual(16 * 1024);
    expect(notice.startsWith(`${rendered.summary}\n\n`)).toBe(true);
    expect(notice).toContain("(cut here; the full transcript is in the file)");
    expect(notice.endsWith("Full transcript: /state/voice-transcripts/a.md")).toBe(true);

    const short = renderNotice(renderTranscript(snapshotOf(makeLiveTranscript()), UTC), "/p.md");
    expect(short).not.toContain("cut here");
  });

  it("formats durations and file stamps", () => {
    expect(durationLabel(42_000)).toBe("42 s");
    expect(durationLabel(120_000)).toBe("2 min");
    expect(durationLabel(3_900_000)).toBe("1 h 5 min");
    expect(dateParts(T0, "UTC").stamp).toBe("2026-12-11-1432");
    expect(dateParts(Date.UTC(2026, 0, 2, 0, 5), "UTC").stamp).toBe("2026-01-02-0005");
  });
});
