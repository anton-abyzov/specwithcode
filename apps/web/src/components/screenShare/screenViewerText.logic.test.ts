import {
  SCREEN_SHARE_LAYOUT_SAMPLE_CODES,
  SCREEN_SHARE_TEXT_MAX,
  isScreenShareText,
  type ScreenShareInputEvent,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  KEYS_MODE_STORAGE_KEY,
  TYPE_TEXT_EVENTS_PER_RECORD,
  TYPE_TEXT_MAX,
  TypeTextRun,
  readKeysMode,
  readLayoutKeys,
  screenViewerLayoutHint,
  typeTextRecords,
  writeKeysMode,
} from "./screenViewerText.logic";

const QWERTY = ["q", "w", "e", "r", "t", "y", "a", "s", "z", "m", ";", "'", "[", ",", ".", "/"];
const RUSSIAN = ["й", "ц", "у", "к", "е", "н", "ф", "ы", "я", "ь", "ж", "э", "х", "б", "ю", "."];
const layoutOf = (keys: ReadonlyArray<string>) => ({
  getLayoutMap: () =>
    Promise.resolve(
      new Map(SCREEN_SHARE_LAYOUT_SAMPLE_CODES.map((code, index) => [code, keys[index]!])),
    ),
});
const texts = (events: ReadonlyArray<ScreenShareInputEvent>) =>
  events.map((event) =>
    event.t === "text" ? event.text : event.t === "key" ? `${event.code}:${event.down}` : event.t,
  );

describe("the keys setting (1519 text)", () => {
  it("is remembered per viewer, keys by default", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    };
    expect(readKeysMode(storage)).toBe("keys");
    writeKeysMode(storage, "characters");
    expect(store.get(KEYS_MODE_STORAGE_KEY)).toBe("characters");
    expect(readKeysMode(storage)).toBe("characters");
    store.set(KEYS_MODE_STORAGE_KEY, "nonsense");
    expect(readKeysMode(storage)).toBe("keys");
    expect(readKeysMode(undefined)).toBe("keys");
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readKeysMode(broken)).toBe("keys");
  });
});

describe("the layout hint (1519 text)", () => {
  it("reads this device's layout only where the browser can say", async () => {
    expect(await readLayoutKeys(layoutOf(RUSSIAN))).toEqual(RUSSIAN);
    expect(await readLayoutKeys(undefined)).toBeNull();
    expect(await readLayoutKeys({})).toBeNull();
    expect(
      await readLayoutKeys({ getLayoutMap: () => Promise.reject(new Error("not allowed")) }),
    ).toBeNull();
    expect(await readLayoutKeys({ getLayoutMap: () => Promise.resolve(new Map()) })).toBeNull();
  });

  it("says when the same keys type other characters, and shows which", () => {
    expect(
      screenViewerLayoutHint({ source: { name: "ABC", keys: QWERTY }, own: RUSSIAN, mode: "keys" }),
    ).toEqual({ kind: "differs", name: "ABC", theirs: "qwerty", ours: "йцукен" });
    // German QWERTZ against ABC: only Y and Z, and the keys that moved.
    const german = [...QWERTY];
    german[5] = "z";
    german[8] = "y";
    german[10] = "ö";
    expect(
      screenViewerLayoutHint({ source: { name: "ABC", keys: QWERTY }, own: german, mode: "keys" }),
    ).toMatchObject({ kind: "differs", theirs: "yz;", ours: "zyö" });
  });

  it("claims no difference it cannot see", () => {
    // ABC and U.S. type the same: nothing to say, whatever the names.
    expect(
      screenViewerLayoutHint({ source: { name: "U.S.", keys: QWERTY }, own: QWERTY, mode: "keys" }),
    ).toBeNull();
    expect(
      screenViewerLayoutHint({
        source: { name: "ABC", keys: QWERTY.map((key) => key.toUpperCase()) },
        own: QWERTY,
        mode: "keys",
      }),
    ).toBeNull();
    // This device's layout cannot be read, or the Mac sent no keys: the Mac's name only.
    expect(
      screenViewerLayoutHint({
        source: { name: "Русская", keys: RUSSIAN },
        own: null,
        mode: "keys",
      }),
    ).toEqual({ kind: "name", name: "Русская" });
    expect(screenViewerLayoutHint({ source: { name: "ABC" }, own: RUSSIAN, mode: "keys" })).toEqual(
      { kind: "name", name: "ABC" },
    );
    // Nothing from the Mac, or already typing as characters: no hint.
    expect(screenViewerLayoutHint({ source: undefined, own: RUSSIAN, mode: "keys" })).toBeNull();
    expect(
      screenViewerLayoutHint({
        source: { name: "ABC", keys: QWERTY },
        own: RUSSIAN,
        mode: "characters",
      }),
    ).toBeNull();
  });
});

describe("Type text… (1519 text)", () => {
  it("types lines with Return, tabs with Tab, and drops other control characters", () => {
    const events = typeTextRecords("ab\r\ncd\te\rf\u0007g\n").flatMap((record) => record.events);
    expect(texts(events)).toEqual([
      "ab",
      "Enter:true",
      "Enter:false",
      "cd",
      "Tab:true",
      "Tab:false",
      "e",
      "Enter:true",
      "Enter:false",
      "fg",
      "Enter:true",
      "Enter:false",
    ]);
  });

  it("keeps each event under the cap without splitting a character, and records small", () => {
    const text = `${"Привет, мир! ".repeat(20)}👍🏽👨‍👩‍👧‍👦 done`;
    const records = typeTextRecords(text);
    const events = records.flatMap((record) => record.events);
    for (const record of records)
      expect(record.events.length).toBeLessThanOrEqual(TYPE_TEXT_EVENTS_PER_RECORD);
    for (const event of events) {
      expect(event.t).toBe("text");
      if (event.t === "text") {
        expect(event.text.length).toBeLessThanOrEqual(SCREEN_SHARE_TEXT_MAX);
        expect(isScreenShareText(event.text)).toBe(true);
      }
    }
    expect(texts(events).join("")).toBe(text);
    // The family emoji (11 UTF-16 units) is never cut between two events.
    expect(texts(events).some((part) => part.includes("👨‍👩‍👧‍👦"))).toBe(true);
    // Progress counts characters as a person sees them.
    expect(records.reduce((sum, record) => sum + record.characters, 0)).toBe(
      [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].length,
    );
  });

  it("splits one character longer than an event holds by its code points", () => {
    const long = "👨‍👩‍👧‍👦".repeat(1) + "‍👦".repeat(5);
    const events = typeTextRecords(long).flatMap((record) => record.events);
    expect(texts(events).join("")).toBe(long);
    for (const event of events)
      if (event.t === "text") expect(isScreenShareText(event.text)).toBe(true);
  });

  it("keeps a key's press and release in one record, and cuts text past the limit", () => {
    const records = typeTextRecords("a\nb\nc\nd");
    for (const record of records) {
      const downs = record.events.filter((event) => event.t === "key" && event.down).length;
      const ups = record.events.filter((event) => event.t === "key" && !event.down).length;
      expect(downs).toBe(ups);
    }
    const huge = typeTextRecords("x".repeat(TYPE_TEXT_MAX + 500));
    expect(huge.reduce((sum, record) => sum + record.characters, 0)).toBe(TYPE_TEXT_MAX);
  });

  it("runs a record a step, and stops for good on the first record not sent", () => {
    const run = new TypeTextRun(typeTextRecords("x".repeat(200)));
    expect(run.total).toBe(200);
    const sent: Array<() => void> = [];
    run.step((_events, dropped) => sent.push(dropped));
    run.step((_events, dropped) => sent.push(dropped));
    expect(run.typed).toBe(160);
    expect(run.state).toBe("typing");
    // The second record was dropped (control ended): it is not counted, and nothing more goes.
    sent[1]!();
    expect(run.state).toBe("stopped");
    expect(run.typed).toBe(80);
    run.step(() => sent.push(() => {}));
    expect(sent).toHaveLength(2);
  });

  it("finishes, and Stop sends nothing more", () => {
    const done = new TypeTextRun(typeTextRecords("hello"));
    done.step(() => {});
    expect(done.state).toBe("done");
    expect(done.typed).toBe(5);
    const stopped = new TypeTextRun(typeTextRecords("x".repeat(200)));
    stopped.step(() => {});
    stopped.stop();
    let more = 0;
    stopped.step(() => (more += 1));
    expect([stopped.state, more]).toEqual(["stopped", 0]);
    expect(new TypeTextRun([]).state).toBe("done");
  });
});
