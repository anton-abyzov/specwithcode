// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { Locale } from "./locale";

const STORAGE_KEY = "specwithcode:locale";

interface Deferred {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
}

function deferred(): Deferred {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * A fresh locale store with a loader the test controls: English is built in,
 * every other language waits on its own deferred until the test settles it.
 */
async function controlledLocale() {
  vi.resetModules();
  const locale = await import("./locale");
  const pending = new Map<Locale, Deferred>();
  const loaded = new Set<Locale>(["en"]);
  locale.registerLocaleCatalogLoader((next) => {
    if (loaded.has(next)) return null;
    let request = pending.get(next);
    if (request === undefined) {
      request = deferred();
      pending.set(next, request);
      request.promise.then(
        () => loaded.add(next),
        () => pending.delete(next),
      );
    }
    return request.promise;
  });
  const settle = async (next: Locale, error?: Error) => {
    const request = pending.get(next);
    if (request === undefined) throw new Error(`no request for ${next}`);
    if (error) request.reject(error);
    else request.resolve();
    // Let the store's own handlers run.
    await request.promise.catch(() => undefined);
    await Promise.resolve();
  };
  return { locale, settle, pending };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  window.localStorage.removeItem(STORAGE_KEY);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("startup language", () => {
  it("stops waiting on a held download, paints English, then switches when it arrives", async () => {
    window.localStorage.setItem(STORAGE_KEY, "fr");
    const { locale, settle } = await controlledLocale();
    expect(locale.getLocale()).toBe("en");
    expect(document.documentElement.lang).toBe("en");

    vi.useFakeTimers();
    let released = false;
    void locale.whenLocaleReady(3_000).then(() => (released = true));
    await vi.advanceTimersByTimeAsync(2_999);
    expect(released).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(released).toBe(true);
    expect(locale.getLocale()).toBe("en");
    vi.useRealTimers();

    const seen: Locale[] = [];
    locale.subscribeLocale(() => seen.push(locale.getLocale()));
    await settle("fr");
    expect(locale.getLocale()).toBe("fr");
    expect(document.documentElement.lang).toBe("fr");
    expect(seen.at(-1)).toBe("fr");
  });

  it("releases the startup wait when another window picks a language meanwhile", async () => {
    window.localStorage.setItem(STORAGE_KEY, "fr");
    const { locale, settle } = await controlledLocale();
    let released = false;
    const ready = locale.whenLocaleReady().then(() => (released = true));
    await Promise.resolve();
    expect(released).toBe(false);

    // Another window switches to English; the French download is still held.
    window.localStorage.setItem(STORAGE_KEY, "en");
    window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY, newValue: "en" }));
    await ready;
    expect(released).toBe(true);
    expect(locale.getLocale()).toBe("en");

    // The obsolete French download finishing later changes nothing.
    await settle("fr");
    expect(locale.getLocale()).toBe("en");
    expect(document.documentElement.lang).toBe("en");
  });

  it("falls back to English when the language on screen fails to load", async () => {
    window.localStorage.setItem(STORAGE_KEY, "de");
    const { locale, settle } = await controlledLocale();
    const ready = locale.whenLocaleReady();
    await settle("de", new Error("offline"));
    await ready;
    expect(locale.getLocale()).toBe("en");
    expect(document.documentElement.lang).toBe("en");
    expect(locale.getLocalePreference()).toBe("de");
  });
});

describe("language switch", () => {
  it("keeps the last usable language when the new one fails", async () => {
    const { locale, settle } = await controlledLocale();
    locale.setLocalePreference("ja");
    await settle("ja");
    expect(locale.getLocale()).toBe("ja");

    locale.setLocalePreference("ko");
    const ready = locale.whenLocaleReady();
    await settle("ko", new Error("offline"));
    await ready;
    expect(locale.getLocale()).toBe("ja");
    expect(document.documentElement.lang).toBe("ja");
  });

  it("applies the newest choice whichever download finishes first", async () => {
    const { locale, settle } = await controlledLocale();
    locale.setLocalePreference("ja");
    locale.setLocalePreference("ko");
    // The newer choice finishes first; the older one landing after it changes nothing.
    await settle("ko");
    expect(locale.getLocale()).toBe("ko");
    await settle("ja");
    expect(locale.getLocale()).toBe("ko");

    locale.setLocalePreference("de");
    locale.setLocalePreference("fr");
    // The older choice finishes first; it never shows, and the newer one still applies.
    await settle("de");
    expect(locale.getLocale()).toBe("ko");
    await settle("fr");
    expect(locale.getLocale()).toBe("fr");
  });
});

describe("catalog chunks", () => {
  it("keeps the current language when only one of a language's two chunks loads", async () => {
    vi.resetModules();
    vi.doMock("./phrases/fr", () => {
      throw new Error("phrase chunk failed");
    });
    try {
      const i18n = await import(".");
      expect(i18n.getLocale()).toBe("en");
      i18n.setLocalePreference("fr");
      await i18n.whenLocaleReady();
      expect(i18n.getLocale()).toBe("en");
      expect(document.documentElement.lang).toBe("en");
      expect(i18n.isLocaleCatalogLoaded("fr")).toBe(false);
      expect(i18n.t("wizard.title")).toBe("Set up SpecWithCode");
    } finally {
      vi.doUnmock("./phrases/fr");
    }
  });
});
