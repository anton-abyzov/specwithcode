import type { Locale } from "./locale";

/** English phrase to its translation. A phrase a catalog lacks shows in English. */
export type PhraseCatalog = Readonly<Record<string, string>>;

type TranslatedLocale = Exclude<Locale, "en">;

// Each language's phrases load as their own chunk, so startup only fetches the
// language on screen. `loadPhraseCatalog` must finish before that language shows.
const PHRASE_LOADERS: Readonly<Record<TranslatedLocale, () => Promise<PhraseCatalog>>> = {
  ru: () => import("./phrases/ru").then((module) => module.ru),
  es: () => import("./phrases/es").then((module) => module.es),
  "zh-CN": () => import("./phrases/zh").then((module) => module.zh),
  ja: () => import("./phrases/ja").then((module) => module.ja),
  "pt-BR": () => import("./phrases/pt").then((module) => module.pt),
  ko: () => import("./phrases/ko").then((module) => module.ko),
  de: () => import("./phrases/de").then((module) => module.de),
  fr: () => import("./phrases/fr").then((module) => module.fr),
};

const PHRASES: Partial<Record<Locale, PhraseCatalog>> = {};
const pendingPhrases = new Map<Locale, Promise<void>>();

export function hasPhraseCatalog(locale: Locale): boolean {
  return locale === "en" || PHRASES[locale] !== undefined;
}

/** Fetch `locale`'s phrases once; later calls share the same request. */
export function loadPhraseCatalog(locale: Locale): Promise<void> {
  if (locale === "en" || PHRASES[locale] !== undefined) return Promise.resolve();
  let pending = pendingPhrases.get(locale);
  if (pending === undefined) {
    pending = PHRASE_LOADERS[locale]().then(
      (catalog) => {
        PHRASES[locale] = catalog;
      },
      (error: unknown) => {
        // Let a later call try again, for instance after a dropped connection.
        pendingPhrases.delete(locale);
        throw error;
      },
    );
    pendingPhrases.set(locale, pending);
  }
  return pending;
}

export function translatePhrase(locale: Locale, english: string): string {
  const catalog = PHRASES[locale];
  return catalog !== undefined && Object.hasOwn(catalog, english) ? catalog[english]! : english;
}
