import { describe, expect, it } from "vite-plus/test";

import {
  APPEARANCE_SETTINGS_PATH,
  JARVIS_FONT_SIZE_DEFAULT,
  JARVIS_FONT_SIZE_MAX,
  JARVIS_FONT_SIZE_MIN,
  computeFontSizeTransition,
  formatFontChangeConfirmation,
  formatFontHowToReply,
  formatWindowContextReply,
  isMutatingAssistantIntent,
  isNavigationAssistantIntent,
  parseJarvisAssistantIntent,
} from "./jarvisAssistant.ts";

describe("parseJarvisAssistantIntent", () => {
  it("recognizes grounded window and version questions", () => {
    expect(parseJarvisAssistantIntent("what is this window?")).toEqual({ kind: "window_info" });
    expect(parseJarvisAssistantIntent("Hey Persi Jarvis, what window is this?")).toEqual({
      kind: "window_info",
    });
    expect(parseJarvisAssistantIntent("Where am I?")).toEqual({ kind: "window_info" });
    expect(parseJarvisAssistantIntent("What version of Persi is this?")).toEqual({
      kind: "window_info",
    });
  });

  it("recognizes read-only font how-to questions without mutating", () => {
    const intent = parseJarvisAssistantIntent("how do I make the font bigger?");
    expect(intent).toEqual({ kind: "font_how_to", direction: "bigger" });
    expect(isMutatingAssistantIntent(intent!)).toBe(false);
    expect(parseJarvisAssistantIntent("How can I make the text smaller?")).toEqual({
      kind: "font_how_to",
      direction: "smaller",
    });
    expect(parseJarvisAssistantIntent("Where do I change the font size?")).toEqual({
      kind: "font_how_to",
      direction: "general",
    });
    expect(parseJarvisAssistantIntent("how do I change interface font size?")).toEqual({
      kind: "font_how_to",
      direction: "general",
    });
    expect(parseJarvisAssistantIntent("Can I make the font bigger?")).toEqual({
      kind: "font_how_to",
      direction: "bigger",
    });
  });

  it("recognizes explicit font, zoom, and settings commands", () => {
    expect(parseJarvisAssistantIntent("make it bigger")).toEqual({
      kind: "font_change",
      action: "bigger",
      bare: true,
    });
    expect(parseJarvisAssistantIntent("make the font bigger")).toEqual({
      kind: "font_change",
      action: "bigger",
      bare: false,
    });
    expect(parseJarvisAssistantIntent("make it smaller")).toEqual({
      kind: "font_change",
      action: "smaller",
      bare: true,
    });
    expect(parseJarvisAssistantIntent("reset font size")).toEqual({
      kind: "font_change",
      action: "reset",
      bare: false,
    });
    expect(parseJarvisAssistantIntent("set font size to 18px")).toEqual({
      kind: "font_set",
      size: 18,
    });
    expect(parseJarvisAssistantIntent("zoom in")).toEqual({
      kind: "zoom_change",
      direction: "in",
    });
    expect(parseJarvisAssistantIntent("open appearance settings")).toEqual({
      kind: "open_appearance",
    });
    expect(parseJarvisAssistantIntent("open persi jarvis settings")).toEqual({
      kind: "open_jarvis_settings",
    });
    expect(isNavigationAssistantIntent({ kind: "open_appearance" })).toBe(true);
    expect(isMutatingAssistantIntent({ kind: "open_appearance" })).toBe(false);
  });

  it("never mutates on questions, quoted commands, multiline prompts, or project work", () => {
    for (const nonLocal of [
      "make it bigger?",
      "can you make it bigger?",
      "could you set font size to 18?",
      '"make it bigger"',
      "'make the font bigger'",
      "`make it bigger`",
      "make it bigger\nand fix the tests",
      "make the font bigger in App.css",
      "make it bigger and inspect package.json",
      "Inspect package.json and add a unit test for login",
      "Fix the failing test in ProjectAgent.test.tsx",
    ]) {
      const intent = parseJarvisAssistantIntent(nonLocal);
      expect(intent && isMutatingAssistantIntent(intent), nonLocal).toBeFalsy();
      expect(intent, nonLocal).toBeNull();
    }
  });
});

describe("font transitions and grounded formatting", () => {
  it("steps cleanly within 12-20px, resets to 16px, and reports bounds and out-of-range honestly", () => {
    const up = computeFontSizeTransition(16, { kind: "font_change", action: "bigger" });
    expect(up).toEqual({ status: "changed", previous: 16, next: 17, reason: "bigger" });
    expect(formatFontChangeConfirmation({ transition: up, effectiveSize: 17 })).toEqual({
      text: `Increased Persi's interface font size from 16px to 17px (${APPEARANCE_SETTINGS_PATH}).`,
      changed: true,
      failed: false,
    });

    const atMax = computeFontSizeTransition(JARVIS_FONT_SIZE_MAX, {
      kind: "font_change",
      action: "bigger",
    });
    expect(atMax).toEqual({ status: "at_max", current: 20 });
    expect(formatFontChangeConfirmation({ transition: atMax }).text).toContain("maximum (20px");

    const atMin = computeFontSizeTransition(JARVIS_FONT_SIZE_MIN, {
      kind: "font_change",
      action: "smaller",
    });
    expect(atMin).toEqual({ status: "at_min", current: 12 });
    expect(formatFontChangeConfirmation({ transition: atMin }).text).toContain("minimum (12px");

    const reset = computeFontSizeTransition(18, { kind: "font_change", action: "reset" });
    expect(reset).toEqual({
      status: "changed",
      previous: 18,
      next: JARVIS_FONT_SIZE_DEFAULT,
      reason: "reset",
    });
    expect(formatFontChangeConfirmation({ transition: reset, effectiveSize: 16 }).text).toContain(
      "Reset Persi's interface font size from 18px to 16px",
    );

    const oob = computeFontSizeTransition(16, { kind: "font_set", size: 28 });
    expect(oob).toEqual({ status: "out_of_range", requested: 28, current: 16 });
    expect(formatFontChangeConfirmation({ transition: oob }).failed).toBe(true);

    const mismatch = formatFontChangeConfirmation({ transition: up, effectiveSize: 16 });
    expect(mismatch.failed).toBe(true);
    expect(mismatch.changed).toBe(false);
  });

  it("grounds window info and how-to copy in real app version, settings, and Persi Jarvis model", () => {
    const info = formatWindowContextReply({
      appVersion: "1.3.10",
      projectTitle: "SpecWeave",
      machine: "M5",
      viewLabel: "Coordinator",
      fontSizeInterface: 16,
      jarvisModel: "GPT-6.2",
      jarvisSpeed: "Ultrafast",
      jarvisProviderLabel: "ChatGPT plan",
      canRunProjectWork: true,
    });
    expect(info).toContain("Persi v1.3.10");
    expect(info).toContain("project SpecWeave on M5 (Coordinator)");
    expect(info).toContain("Interface font size is 16px");
    expect(info).toContain("Persi Jarvis uses GPT-6.2 at Ultrafast on ChatGPT plan");
    expect(info).toContain("without opening a project thread");

    const howTo = formatFontHowToReply({ fontSizeInterface: 16, isMac: true, direction: "bigger" });
    expect(howTo).toContain(APPEARANCE_SETTINGS_PATH);
    expect(howTo).toContain("currently 16px");
    expect(howTo).toContain("View > Zoom In (Cmd+=)");
    expect(howTo).toContain('Say "make it bigger"');
  });

  it("treats missing post-write readback (effectiveSize: null) as an unverified failure", () => {
    const transition = computeFontSizeTransition(16, {
      kind: "font_change",
      action: "bigger",
      bare: false,
    });
    const reply = formatFontChangeConfirmation({ transition, effectiveSize: null, isMac: true });
    expect(reply.failed).toBe(true);
    expect(reply.changed).toBe(false);
    expect(reply.text).toContain("couldn't confirm");
  });
});
