import { PRACTICE_PHASES } from "@specweave-studio/shared/liveAgent/protocol";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it } from "vite-plus/test";

import {
  HearingCheckWords,
  hearingCheckCopy,
  hearingOutcome,
  type HearingPhase,
} from "./AskPersiHearingCheck";

const tx = (text: string, values: Record<string, string | number> = {}) =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ""));
const copy = (phase: HearingPhase, more: Partial<Parameters<typeof hearingCheckCopy>[0]> = {}) =>
  hearingCheckCopy(
    {
      phase,
      page: "welcome",
      playing: false,
      needsAccess: false,
      keys: "Control + Option + H",
      enabled: false,
      phrase: "Can you hear me?",
      ...more,
    },
    tx as never,
  );
const ENDINGS = [
  "heard",
  "missed",
  "silence",
  "noPermission",
  "noRecognizer",
  "noMicrophone",
  "unavailable",
] as const;

describe("the welcome voice check", () => {
  it("gives every helper phase an outcome or none, and scene words count as words", () => {
    expect(ENDINGS.map(hearingOutcome)).toEqual([
      "words",
      "noWords",
      "silence",
      "noPermission",
      "noRecognizer",
      "noMicrophone",
      "unavailable",
    ]);
    for (const scene of ["day", "sunset", "night"] as const)
      expect(hearingOutcome(scene)).toBe("words");
    for (const phase of [
      null,
      "preparing",
      "stopping",
      "listening",
      "recognizing",
      "playbackFailed",
    ] as const)
      expect(hearingOutcome(phase)).toBeNull();
    // A phase added to the wire without a decision here would silently read as "still running".
    const decided = new Set<string>([...ENDINGS, "day", "sunset", "night"]);
    const running = PRACTICE_PHASES.filter((phase) => !decided.has(phase));
    expect(running).toEqual(["listening", "recognizing", "playbackFailed"]);
  });

  it("says something different for words, sound without words, silence and each failure", () => {
    const shown = ENDINGS.map((phase) => copy(phase));
    expect(new Set(shown.map((c) => c.title)).size).toBe(ENDINGS.length);
    expect(new Set(shown.map((c) => c.hint)).size).toBe(ENDINGS.length);
    expect(copy("missed").title).toContain("heard sound, but no words");
    expect(copy("silence").title).toBe("No sound came through");
    // Every ending without words says how to try again.
    for (const phase of ENDINGS.slice(1)) expect(copy(phase).hint).toContain("try again");
    // Recognition is on this Mac: a missing recognizer is never blamed on a network or a plan,
    // and only promises local recognition for this local check.
    expect(copy("noRecognizer").hint).toContain("This voice check recognizes speech on this Mac");
    expect(copy("noRecognizer").hint).toContain("with no internet, key or plan");
    // Active states name the Cancel voice check button rather than "select the square".
    expect(copy("preparing").hint).toContain("Cancel voice check");
    expect(copy("listening").hint).toContain("Cancel voice check");
    expect(copy("listening").hint).not.toContain("square");
  });

  it("says the microphone is off only for a result the helper reports after releasing it", () => {
    for (const phase of ["heard", "missed", "silence"] as const)
      expect(copy(phase).hint).toContain("off again");
    for (const phase of [null, "preparing", "stopping", "listening", "recognizing"] as const)
      expect(copy(phase).hint).not.toContain("off again");
    // While cancelling, never claim the microphone is already off.
    expect(copy("stopping").title).toBe("Cancelling voice check…");
    expect(copy("stopping").hint).not.toContain("stays off");
    expect(copy("stopping").hint).not.toContain("off again");
  });

  it("explains before the check what turning the feature on adds, and names the shortcut", () => {
    const rest = copy(null).hint;
    expect(rest).toContain("Adds Control + Option + H");
    expect(rest).toContain("click and type in any app");
    expect(rest).toContain("The mic stays off until you press it.");
    expect(copy(null, { keys: "" }).hint).toContain("Turn it on to click and type in any app");
    expect(copy(null, { keys: "" }).hint).not.toContain("Adds ");
    // Once it is on, nothing is left to turn on.
    expect(copy(null, { enabled: true }).hint).toContain("Press Control + Option + H");
    expect(copy(null, { enabled: true }).hint).not.toContain("Adds ");
    expect(copy("heard").hint).toContain(
      "The microphone is off again. Later, press Control + Option + H in any app to talk or type.",
    );
    expect(copy("heard", { enabled: true }).hint).toContain(
      "After setup, press Control + Option + H in any app to talk or type.",
    );
    expect(copy("heard").hint).toContain("nothing was run");
  });

  it("keeps the permission prompt and the sample page's own text", () => {
    expect(copy(null, { needsAccess: true }).hint).toContain("Allow voice on this Mac");
    expect(copy(null, { page: "sample" }).title).toBe("Hear a sample reply");
    expect(copy("heard", { page: "sample", playing: true }).hint).toContain("End playback");
    expect(copy("heard", { page: "sample" }).hint).toContain("try another voice");
  });

  it("explains that only the mic check needs Speech Recognition on the OpenAI speech route", () => {
    const backup = copy("noPermission", { speechBackupOnly: true });
    expect(backup.title).toBe("This mic check needs Speech Recognition");
    expect(backup.hint).toBe(
      "The check listens with Apple speech on this Mac. Persi Jarvis works without it on OpenAI speech, and uses it only as a backup.",
    );
  });

  it("shows the recognized words under their own label, and only with words", () => {
    const text = (phase: HearingPhase, said: string) => {
      let tree!: ReactTestRenderer;
      act(() => {
        tree = create(<HearingCheckWords phase={phase} said={said} />);
      });
      return JSON.stringify(tree.toJSON());
    };
    expect(text("heard", "open Safari")).toContain("You said");
    expect(text("heard", "open Safari")).toContain("“open Safari”");
    expect(text("recognizing", "open")).toContain("“open…");
    for (const phase of [
      null,
      "preparing",
      "stopping",
      "missed",
      "silence",
      "unavailable",
    ] as const)
      expect(text(phase, "open Safari")).toBe("null");
    expect(text("heard", "")).toBe("null");
  });
});
