import { describe, expect, it } from "vite-plus/test";

import { systemLocaleRead } from "./systemLocaleRead.ts";

describe("systemLocaleRead", () => {
  it("reads the locale once until the window regains focus", () => {
    let reads = 0;
    let locale: unknown = "en-GB";
    const target = new EventTarget();
    const shared = systemLocaleRead({
      read: () => {
        reads += 1;
        return locale;
      },
      focusTarget: target,
    });
    for (let index = 0; index < 100; index += 1) expect(shared.get()).toBe("en-GB");
    expect(reads).toBe(1);

    locale = "de-DE";
    target.dispatchEvent(new Event("focus"));
    expect(shared.get()).toBe("de-DE");
    locale = 42;
    target.dispatchEvent(new Event("focus"));
    expect(shared.get()).toBeNull();
    expect(reads).toBe(3);
    // A missed read is asked again, without waiting for focus.
    locale = "fr-FR";
    expect(shared.get()).toBe("fr-FR");
    expect(shared.get()).toBe("fr-FR");
    expect(reads).toBe(4);
  });
});
