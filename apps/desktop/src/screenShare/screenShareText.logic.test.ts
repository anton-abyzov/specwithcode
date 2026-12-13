// @effect-diagnostics nodeBuiltinImport:off -- The test reads the helper's source to compare its tables.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  SCREEN_SHARE_LAYOUT_SAMPLE_CODES,
  SCREEN_SHARE_TEXT_MAX,
  isScreenShareText,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  CONTROL_KEY_CODES,
  parseHelperLine,
  parseInputRecord,
  toHelperEvents,
} from "./screenControl.logic.ts";
import {
  controllingStateOf,
  parseHelperInputSource,
  parseTextEvent,
  sameInputSource,
  withoutText,
} from "./screenShareText.logic.ts";

const gateSource = NodeFS.readFileSync(
  NodePath.join(import.meta.dirname, "../../../../native/screen-control/Gate.swift"),
  "utf8",
);
const QWERTY = ["q", "w", "e", "r", "t", "y", "a", "s", "z", "m", ";", "'", "[", ",", ".", "/"];

describe("text typed as characters (1519 text)", () => {
  it("takes 1 to 20 UTF-16 units of text with no control character", () => {
    expect(SCREEN_SHARE_TEXT_MAX).toBe(20);
    for (const text of ["a", "Й", "é", "日本語", "😀".repeat(10), "x".repeat(20)])
      expect(parseTextEvent({ t: "text", text })).toEqual({ t: "text", text });
    for (const text of [
      "",
      "x".repeat(21),
      "😀".repeat(11),
      "a\nb",
      "\t",
      "\r",
      "\u007f",
      "\u0085",
      "\ud800",
      "a\udc00",
      42,
      null,
    ])
      expect(parseTextEvent({ t: "text", text }), JSON.stringify(text)).toBeNull();
    // Nothing more on the event: no key code, no place, no flags.
    expect(parseTextEvent({ t: "text", text: "a", code: "KeyA" })).toBeNull();
    expect(isScreenShareText("Привет")).toBe(true);
  });

  it("reads text in an input record, in order with keys, and refuses the whole record when one is bad", () => {
    const record = {
      displayId: "1",
      events: [
        { t: "key", code: "ShiftLeft", down: true },
        { t: "text", text: "Й" },
        { t: "key", code: "ShiftLeft", down: false },
      ],
    };
    expect(parseInputRecord(record)).toEqual(record);
    expect(toHelperEvents({ x: 0, y: 0, width: 100, height: 100 }, record.events as never)).toEqual(
      record.events,
    );
    expect(
      parseInputRecord({ displayId: "1", events: [{ t: "text", text: "x".repeat(21) }] }),
    ).toBeNull();
    expect(parseInputRecord({ displayId: "1", events: [{ t: "text", text: "\n" }] })).toBeNull();
  });

  it("keeps the helper's input source to a bounded name and a whole set of keys", () => {
    expect(parseHelperInputSource({ name: " ABC ", keys: QWERTY })).toEqual({
      name: "ABC",
      keys: QWERTY,
    });
    expect(parseHelperInputSource({ name: "Russian", keys: QWERTY.slice(1) })).toEqual({
      name: "Russian",
    });
    expect(
      parseHelperInputSource({ name: "Russian", keys: [...QWERTY.slice(1), "toolong"] }),
    ).toEqual({ name: "Russian" });
    expect(parseHelperInputSource({ name: "x".repeat(99) })?.name).toHaveLength(64);
    // Cut by whole characters, never over the limit a viewer checks.
    expect(parseHelperInputSource({ name: "😀".repeat(40) })?.name).toBe("😀".repeat(32));
    expect(parseHelperInputSource({ name: "" })).toBeNull();
    expect(parseHelperInputSource({ keys: QWERTY })).toBeNull();
    expect(
      parseHelperLine(JSON.stringify({ t: "input_source", name: "U.S.", keys: QWERTY })),
    ).toEqual({ t: "input_source", source: { name: "U.S.", keys: QWERTY } });
    expect(parseHelperLine(JSON.stringify({ t: "ready", trusted: true, text: true }))).toEqual({
      t: "ready",
      trusted: true,
      text: true,
    });
    expect(sameInputSource({ name: "ABC", keys: QWERTY }, { name: "ABC", keys: QWERTY })).toBe(
      true,
    );
    expect(sameInputSource({ name: "ABC" }, { name: "ABC", keys: QWERTY })).toBe(false);
  });

  it("puts the input source in every controlling state, with any block", () => {
    expect(controllingStateOf({ blocked: null })).toEqual({ mode: "controlling" });
    expect(controllingStateOf({ blocked: "locked", inputSource: { name: "ABC" } })).toEqual({
      mode: "controlling",
      blocked: "locked",
      inputSource: { name: "ABC" },
    });
  });

  it("drops text events for a helper built before text, and nothing else", () => {
    const events = [
      { t: "key", code: "KeyA", down: true },
      { t: "text", text: "a" },
    ] as const;
    expect(withoutText(events, false)).toEqual([events[0]]);
    expect(withoutText(events, true)).toBe(events);
  });

  it("matches the helper: the same text limit and sampled keys, each a key it knows", () => {
    expect(gateSource).toContain(`let textMaxUnits = ${SCREEN_SHARE_TEXT_MAX}`);
    const table = gateSource.slice(
      gateSource.indexOf("let layoutSampleCodes"),
      gateSource.indexOf("]", gateSource.indexOf("let layoutSampleCodes")),
    );
    expect([...table.matchAll(/"([A-Za-z]+)"/g)].map((match) => match[1])).toEqual([
      ...SCREEN_SHARE_LAYOUT_SAMPLE_CODES,
    ]);
    for (const code of SCREEN_SHARE_LAYOUT_SAMPLE_CODES)
      expect(CONTROL_KEY_CODES.has(code)).toBe(true);
  });
});
