/**
 * Interface language for this device. The choice is a per-device preference
 * (like the color scheme), kept in local storage. "system" follows the
 * browser's preferred languages and falls back to English.
 */

export const SUPPORTED_LOCALES = [
  "en",
  "ru",
  "es",
  "zh-CN",
  "ja",
  "pt-BR",
  "ko",
  "de",
  "fr",
] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export type LocalePreference = Locale | "system";

export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_STORAGE_KEY = "specwithcode:locale";

/** Each language names itself, so a person can find theirs whatever is showing. */
export const LOCALE_NATIVE_NAMES: Readonly<Record<Locale, string>> = {
  en: "English",
  ru: "Русский",
  es: "Español",
  "zh-CN": "简体中文",
  ja: "日本語",
  "pt-BR": "Português (Brasil)",
  ko: "한국어",
  de: "Deutsch",
  fr: "Français",
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

export function isLocalePreference(value: unknown): value is LocalePreference {
  return value === "system" || isLocale(value);
}

/** Best supported match for a BCP 47 tag such as `ru-RU`, `es-419` or `zh-Hans-CN`. */
export function matchLocale(tag: string): Locale | null {
  const normalized = tag.trim().toLowerCase();
  if (normalized.length === 0) return null;
  const [language] = normalized.split(/[-_]/);
  switch (language) {
    case "en":
      return "en";
    case "ru":
      return "ru";
    case "es":
      return "es";
    case "zh":
      // Traditional script regions are not translated yet; they still read
      // Simplified Chinese better than English.
      return "zh-CN";
    case "ja":
      return "ja";
    case "pt":
      // European Portuguese readers understand the Brazilian translation.
      return "pt-BR";
    case "ko":
      return "ko";
    case "de":
      return "de";
    case "fr":
      return "fr";
    default:
      return null;
  }
}

export function resolveSystemLocale(languages: ReadonlyArray<string> | undefined): Locale {
  for (const tag of languages ?? []) {
    const match = matchLocale(tag);
    if (match !== null) return match;
  }
  return DEFAULT_LOCALE;
}

export function resolveLocale(
  preference: LocalePreference,
  languages: ReadonlyArray<string> | undefined,
): Locale {
  return preference === "system" ? resolveSystemLocale(languages) : preference;
}

// ── Store ────────────────────────────────────────────────────

const listeners = new Set<() => void>();

function readStoredPreference(): LocalePreference {
  try {
    if (typeof window === "undefined") return "system";
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    return isLocalePreference(stored) ? stored : "system";
  } catch {
    return "system";
  }
}

function browserLanguages(): ReadonlyArray<string> {
  if (typeof navigator === "undefined") return [];
  if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
    return navigator.languages;
  }
  return navigator.language ? [navigator.language] : [];
}

let preference: LocalePreference = readStoredPreference();
let current: Locale = resolveLocale(preference, browserLanguages());

function applyDocumentLanguage(locale: Locale) {
  if (typeof document !== "undefined") document.documentElement.lang = locale;
}

function notify() {
  for (const listener of listeners) listener();
}

/** Starts fetching a language's text, or returns null when it is already loaded. */
export type LocaleCatalogLoader = (locale: Locale) => Promise<void> | null;

let loadCatalog: LocaleCatalogLoader = () => null;
let localeRequest = 0;
let localeReady: Promise<void> = Promise.resolve();

function settle(pending: Promise<void>, locale: Locale): Promise<void> {
  return pending.catch((error: unknown) => {
    // A language that cannot load shows English until the next reload.
    console.warn(`Could not load the ${locale} interface text.`, error);
  });
}

function commitLocale(next: Locale) {
  current = next;
  applyDocumentLanguage(current);
  notify();
}

/**
 * Show `next` once its text is loaded. Until then the screen keeps the
 * previous language, so a switch never paints a half-translated page.
 */
function switchLocale(next: Locale) {
  const request = ++localeRequest;
  const pending = loadCatalog(next);
  if (pending === null) {
    localeReady = Promise.resolve();
    commitLocale(next);
    return;
  }
  // The preference itself changed now; listeners of the language see it on commit.
  notify();
  localeReady = settle(pending, next).then(() => {
    if (request === localeRequest) commitLocale(next);
  });
}

/**
 * Called once by the i18n module with the function that loads a language's
 * catalogs. Starts loading the language on screen right away.
 */
export function registerLocaleCatalogLoader(loader: LocaleCatalogLoader) {
  loadCatalog = loader;
  const pending = loader(current);
  if (pending !== null) localeReady = settle(pending, current);
}

/** Resolves when the language on screen, or the one being switched to, has its text. */
export function whenLocaleReady(): Promise<void> {
  return localeReady;
}

export function getLocalePreference(): LocalePreference {
  return preference;
}

export function getLocale(): Locale {
  return current;
}

export function setLocalePreference(next: LocalePreference) {
  preference = next;
  try {
    if (next === "system") window.localStorage.removeItem(LOCALE_STORAGE_KEY);
    else window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
  } catch {
    // Private windows can refuse storage; the choice still applies until reload.
  }
  switchLocale(resolveLocale(next, browserLanguages()));
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

if (typeof window !== "undefined") {
  applyDocumentLanguage(current);
  window.addEventListener("storage", (event) => {
    if (event.key !== LOCALE_STORAGE_KEY) return;
    preference = readStoredPreference();
    switchLocale(resolveLocale(preference, browserLanguages()));
  });
  window.addEventListener("languagechange", () => {
    if (preference !== "system") return;
    switchLocale(resolveLocale(preference, browserLanguages()));
  });
}
