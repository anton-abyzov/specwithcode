import { describe, expect, it } from "vite-plus/test";

import {
  LEGACY_LISTENING_NOTES,
  spokenTurnNote,
  withoutLegacyListeningNote,
  withSpokenTurnNote,
} from "./spokenTurnNote.ts";

const PHONE_EN =
  "(Sent by voice from iPhone. Answer first in two or three short sentences that work read aloud; give detail only when asked. To find a thread or project, search for it, then name the best match or ask one clarifying question.)";
const WATCH_RU =
  "(Сказано голосом с Apple Watch. Сначала ответь двумя-тремя короткими фразами, которые удобно слушать; подробности давай, только когда попросят. Если просят найти тред или проект, найди его и назови лучшее совпадение или задай один уточняющий вопрос.)";

describe("spoken turn note", () => {
  it("stays under about 30 tokens on every surface", () => {
    for (const surface of ["phone", "carplay", "siri", "watch"] as const) {
      // About four characters a token in English: 130 characters is about 30 tokens.
      expect(spokenTurnNote(surface).length).toBeLessThanOrEqual(130);
      expect(spokenTurnNote(surface).split(/\s+/).length).toBeLessThanOrEqual(24);
    }
    expect(PHONE_EN.length).toBeGreaterThan(1.8 * spokenTurnNote("phone").length);
  });

  it("adds one instruction to words sent with spoken metadata", () => {
    expect(
      withSpokenTurnNote({ spoken: { surface: "watch", reply: "short" } }, "Is it green?"),
    ).toBe(`Is it green?\n\n${spokenTurnNote("watch")}`);
    // Asked for the full answer: the words alone.
    expect(
      withSpokenTurnNote({ spoken: { surface: "phone", reply: "full" } }, "Is it green?"),
    ).toBe("Is it green?");
    expect(
      withSpokenTurnNote({ spoken: { surface: "phone", reply: "short" } }, "Tell me more"),
    ).toBe("Tell me more");
  });

  it("replaces an older phone's written note, in English and Russian, never doubling it", () => {
    expect(withSpokenTurnNote({}, `What is running?\n\n${PHONE_EN}`)).toBe(
      `What is running?\n\n${spokenTurnNote("phone")}`,
    );
    expect(withSpokenTurnNote({}, `Что нового?\n\n${WATCH_RU}`)).toBe(
      `Что нового?\n\n${spokenTurnNote("watch", true)}`,
    );
    // Metadata and the old note together still give one instruction.
    expect(
      withSpokenTurnNote({ spoken: { surface: "phone", reply: "short" } }, `Hi\n\n${PHONE_EN}`),
    ).toBe(`Hi\n\n${spokenTurnNote("phone")}`);
    expect(withoutLegacyListeningNote(`Is it green?\n\n${PHONE_EN}`)).toEqual({
      words: "Is it green?",
      surface: "phone",
    });
    expect(LEGACY_LISTENING_NOTES.map((entry) => entry.note)).toContain(WATCH_RU);
  });

  it("leaves typed text alone, also text ending in brackets", () => {
    expect(withSpokenTurnNote({}, "Typed (with a note in brackets).")).toBe(
      "Typed (with a note in brackets).",
    );
    // A note that is not the exact legacy text is the person's own words.
    const edited = PHONE_EN.replace("two or three", "two");
    expect(withSpokenTurnNote({}, `Hi\n\n${edited}`)).toBe(`Hi\n\n${edited}`);
    expect(withoutLegacyListeningNote("Hi")).toBeNull();
  });
});
