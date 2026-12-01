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
  TYPE_TEXT_ANSWER_MS,
  TYPE_TEXT_MAX,
  TYPE_TEXT_RECORD_MS,
  TypeTextRun,
  readKeysMode,
  layoutNameOf,
  readLayoutKeys,
  screenViewerLayoutHint,
  screenViewerLayoutHintText,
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
    ).toEqual({
      kind: "differs",
      name: "ABC",
      ownName: "Russian",
      theirs: "qwerty",
      ours: "йцукен",
    });
    // German QWERTZ against ABC: only Y and Z, and the keys that moved.
    const german = [...QWERTY];
    german[5] = "z";
    german[8] = "y";
    german[10] = "ö";
    expect(
      screenViewerLayoutHint({ source: { name: "ABC", keys: QWERTY }, own: german, mode: "keys" }),
    ).toMatchObject({ kind: "differs", ownName: null, theirs: "yz;", ours: "zyö" });
  });

  it("names both sides (AC-46), and falls back to the keys or to saying this side is unknown", () => {
    const tx = (text: string, values: Record<string, string>) =>
      text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? `{${key}}`);
    // m1 types Russian, this device uses U.S.
    const named = screenViewerLayoutHint({
      source: { name: "Russian", keys: RUSSIAN },
      own: QWERTY,
      mode: "keys",
    })!;
    expect(screenViewerLayoutHintText(named, "m1", tx)).toBe(
      "m1 types with Russian, this device uses U.S.: these keys type йцукен there and qwerty here.",
    );
    // A layout this device cannot name: its side is shown by what its keys type.
    const unnamed = screenViewerLayoutHint({
      source: { name: "Russian", keys: RUSSIAN },
      own: QWERTY.map((key, index) => (index === 10 ? "ñ" : key)),
      mode: "keys",
    })!;
    expect(screenViewerLayoutHintText(unnamed, "m1", tx)).toBe(
      "m1 types with Russian, this device with another layout: these keys type йцукен there and qwerty here.",
    );
    // No getLayoutMap here: the Mac's source, and that this device's layout is unknown.
    const unread = screenViewerLayoutHint({
      source: { name: "Русская", keys: RUSSIAN },
      own: null,
      mode: "keys",
    })!;
    expect(screenViewerLayoutHintText(unread, "m1", tx)).toBe(
      "m1 types with Русская; this device's layout cannot be read.",
    );
    // The Mac sent no keys, but this device's layout was read: it is named, never "cannot be read".
    const noKeys = screenViewerLayoutHint({
      source: { name: "Russian" },
      own: QWERTY,
      mode: "keys",
    })!;
    expect(screenViewerLayoutHintText(noKeys, "m1", tx)).toBe(
      "m1 types with Russian, this device uses U.S.",
    );
    const noKeysUnnamed = screenViewerLayoutHint({
      source: { name: "Russian" },
      own: QWERTY.map((key, index) => (index === 10 ? "ñ" : key)),
      mode: "keys",
    })!;
    expect(screenViewerLayoutHintText(noKeysUnnamed, "m1", tx)).toBe("m1 types with Russian.");
  });

  it("names well-known layouts from what their keys type, and nothing else", () => {
    expect(layoutNameOf(QWERTY)).toBe("U.S.");
    expect(layoutNameOf(QWERTY.map((key) => key.toUpperCase()))).toBe("U.S.");
    expect(layoutNameOf(RUSSIAN)).toBe("Russian");
    // Russian – PC and Mac Russian move only punctuation: still Russian.
    expect(layoutNameOf([...RUSSIAN.slice(0, 12), "х", "б", "ю", "/"])).toBe("Russian");
    expect(
      layoutNameOf(RUSSIAN.map((key, index) => (index === 7 ? "і" : index === 11 ? "є" : key))),
    ).toBe("Ukrainian");
    const german = ["q", "w", "e", "r", "t", "z", "a", "s", "y", "m", "ö", "ä", "ü", ",", ".", "-"];
    expect(layoutNameOf(german)).toBe("German");
    const french = ["a", "z", "e", "r", "t", "y", "q", "s", "w", ",", "m", "ù", "^", ";", ":", "="];
    expect(layoutNameOf(french)).toBe("French");
    expect(layoutNameOf(null)).toBeNull();
    expect(layoutNameOf(QWERTY.slice(0, 5))).toBeNull();
    expect(layoutNameOf(QWERTY.map((key, index) => (index === 10 ? "ñ" : key)))).toBeNull();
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
    ).toEqual({ kind: "name", name: "Русская", ownRead: false, ownName: null });
    expect(screenViewerLayoutHint({ source: { name: "ABC" }, own: RUSSIAN, mode: "keys" })).toEqual(
      { kind: "name", name: "ABC", ownRead: true, ownName: "Russian" },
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

  it("sends one record at a time, paced, and counts only what the machine confirmed", () => {
    const run = new TypeTextRun(typeTextRecords("x".repeat(200)), 1);
    expect(run.total).toBe(200);
    const first = run.take(0);
    expect(first?.seq).toBe(0);
    // Not confirmed yet: nothing counts, and the next record waits however long it takes.
    expect(run.typed).toBe(0);
    expect(run.take(1_000)).toBeNull();
    run.settle(0, "typed");
    expect(run.typed).toBe(80);
    expect(run.take(1_000)?.seq).toBe(1);
    run.settle(1, "typed");
    // Confirmed at once, but sooner than the pace after the last one went: still waits.
    expect(run.take(1_000 + TYPE_TEXT_RECORD_MS - 1)).toBeNull();
    expect(run.take(2_000)?.seq).toBe(2);
    // Done only once the last record is confirmed.
    expect(run.state).toBe("typing");
    run.settle(2, "typed");
    expect([run.state, run.typed]).toEqual(["done", 200]);
  });

  it("stops for good on a refusal, a record not sent, or no answer, without counting it", () => {
    for (const outcome of ["refused", "unsent"] as const) {
      const run = new TypeTextRun(typeTextRecords("x".repeat(200)), 1);
      run.take(0);
      run.settle(0, "typed");
      run.take(100);
      run.settle(1, outcome, outcome === "refused" ? 0 : undefined);
      expect([run.state, run.reason, run.typed]).toEqual(["stopped", outcome, 80]);
      expect(run.take(10_000)).toBeNull();
    }
    const silent = new TypeTextRun(typeTextRecords("x".repeat(200)), 1);
    silent.take(0);
    silent.expire(TYPE_TEXT_ANSWER_MS);
    expect(silent.state).toBe("typing");
    silent.expire(TYPE_TEXT_ANSWER_MS + 1);
    expect([silent.state, silent.reason, silent.typed]).toEqual(["stopped", "no_answer", 0]);
    // An answer after that is not counted: whether it was typed was already reported unknown.
    silent.settle(0, "typed");
    expect(silent.typed).toBe(0);
  });

  it("counts what the machine posted of a record it refused, and says when it did not say", () => {
    // "ab" + Return + "cd": four events; characters done after each are 2, 3, 3, 5.
    const records = typeTextRecords("ab\ncd");
    expect(records).toHaveLength(1);
    expect(records[0]!.upTo).toEqual([2, 3, 3, 5]);
    for (const [posted, typed] of [
      [0, 0],
      [1, 2],
      [2, 3],
      [3, 3],
      [4, 5],
    ] as const) {
      const run = new TypeTextRun(records, 1);
      run.take(0);
      run.settle(0, "refused", posted);
      expect([run.state, run.reason, run.typed], String(posted)).toEqual([
        "stopped",
        "refused",
        typed,
      ]);
    }
    // No count from the machine: only what it confirmed counts, and the last may be partly typed.
    const unsure = new TypeTextRun(records, 1);
    unsure.take(0);
    unsure.settle(0, "refused");
    expect([unsure.reason, unsure.typed]).toEqual(["refused_partly", 0]);
    // A character split over events counts with its last part.
    const long = typeTextRecords("👨‍👩‍👧‍👦".repeat(1) + "x".repeat(19));
    expect(long[0]!.upTo.at(-1)).toBe(long[0]!.characters);
  });

  it("Stop sends nothing more, and counts a record already on its way once it is confirmed", () => {
    const run = new TypeTextRun(typeTextRecords("x".repeat(200)), 1);
    run.take(0);
    run.stop();
    expect([run.state, run.reason]).toEqual(["stopped", "stopped"]);
    expect(run.take(1_000)).toBeNull();
    run.settle(0, "typed");
    expect([run.state, run.typed]).toEqual(["stopped", 80]);
    expect(new TypeTextRun([], 1).state).toBe("done");
  });
});
