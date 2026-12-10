import { describe, expect, it } from "@effect/vitest";
import { HANDOFF_NOTE_MAX_WORDS } from "@specweave-studio/contracts";

import { capHandoffNote } from "./handoffNote.ts";

const countWords = (note: { done: string; next: string; openQuestions: string }) =>
  `${note.done} ${note.next} ${note.openQuestions}`.split(/\s+/).filter(Boolean).length;

describe("capHandoffNote", () => {
  it("trims Done first and keeps Next", () => {
    const long = Array.from({ length: 200 }, (_, index) => `w${index}`).join(" ");
    const capped = capHandoffNote({
      done: long,
      next: "Open the pull request.",
      openQuestions: "",
    });
    expect(countWords(capped)).toBe(HANDOFF_NOTE_MAX_WORDS);
    expect(capped.next).toBe("Open the pull request.");
  });

  it("trims Next only when the other fields are gone", () => {
    const long = Array.from({ length: 200 }, () => "n").join(" ");
    const capped = capHandoffNote({ done: "a b", next: long, openQuestions: "c" }, 10);
    expect(capped).toEqual({ done: "", next: "n n n n n n n n n n", openQuestions: "" });
  });
});
