import { useCallback, useSyncExternalStore } from "react";

import {
  DEFAULT_LOCALE,
  getLocale,
  getLocalePreference,
  registerLocaleCatalogLoader,
  setLocalePreference,
  subscribeLocale,
  type Locale,
  type LocalePreference,
} from "./locale";
import { en, type MessageKey, type Messages, type PluralMessage } from "./messages/en";
import { hasPhraseCatalog, loadPhraseCatalog, translatePhrase } from "./phrases";

export * from "./locale";
export type { MessageKey } from "./messages/en";

type TranslatedLocale = Exclude<Locale, "en">;

// English ships with the app. Every other language loads as its own chunk the
// first time it is needed: at startup for the language on screen, and before a
// language switch takes effect, so no screen shows half-translated text.
const MESSAGE_LOADERS: Readonly<Record<TranslatedLocale, () => Promise<Messages>>> = {
  ru: () => import("./messages/ru").then((module) => module.ru),
  es: () => import("./messages/es").then((module) => module.es),
  "zh-CN": () => import("./messages/zh").then((module) => module.zh),
  ja: () => import("./messages/ja").then((module) => module.ja),
  "pt-BR": () => import("./messages/pt").then((module) => module.pt),
  ko: () => import("./messages/ko").then((module) => module.ko),
  de: () => import("./messages/de").then((module) => module.de),
  fr: () => import("./messages/fr").then((module) => module.fr),
};

const CATALOGS: Partial<Record<Locale, Messages>> = { en };
const pendingMessages = new Map<Locale, Promise<void>>();

function loadMessageCatalog(locale: Locale): Promise<void> {
  if (CATALOGS[locale] !== undefined || locale === "en") return Promise.resolve();
  let pending = pendingMessages.get(locale);
  if (pending === undefined) {
    pending = MESSAGE_LOADERS[locale]().then(
      (catalog) => {
        CATALOGS[locale] = catalog;
      },
      (error: unknown) => {
        pendingMessages.delete(locale);
        throw error;
      },
    );
    pendingMessages.set(locale, pending);
  }
  return pending;
}

/** True once `locale`'s messages and phrases are in memory. English always is. */
export function isLocaleCatalogLoaded(locale: Locale): boolean {
  return CATALOGS[locale] !== undefined && hasPhraseCatalog(locale);
}

/** Fetch `locale`'s messages and phrases. Resolves at once when they are loaded. */
export function loadLocaleCatalogs(locale: Locale): Promise<void> {
  return Promise.all([loadMessageCatalog(locale), loadPhraseCatalog(locale)]).then(() => undefined);
}

registerLocaleCatalogLoader((locale) =>
  isLocaleCatalogLoaded(locale) ? null : loadLocaleCatalogs(locale),
);

export type MessageValues = Readonly<Record<string, string | number>>;

const pluralRulesCache = new Map<Locale, Intl.PluralRules>();
function pluralRules(locale: Locale) {
  let rules = pluralRulesCache.get(locale);
  if (rules === undefined) {
    rules = new Intl.PluralRules(locale);
    pluralRulesCache.set(locale, rules);
  }
  return rules;
}

function interpolate(template: string, values: MessageValues | undefined, locale: Locale) {
  if (values === undefined) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = values[name];
    if (value === undefined) return match;
    return typeof value === "number" ? value.toLocaleString(locale) : value;
  });
}

function pickPlural(message: PluralMessage, count: number, locale: Locale): string {
  const category = pluralRules(locale).select(count);
  return message[category] ?? message.other;
}

/**
 * Translate `key` for `locale`. Plural messages pick their form from
 * `values.count`. A key missing from a catalog falls back to English, so a
 * partly translated language never shows raw keys.
 */
export function translate(locale: Locale, key: MessageKey, values?: MessageValues): string {
  const localized = CATALOGS[locale]?.[key];
  const message = localized ?? en[key];
  const effectiveLocale = localized === undefined ? DEFAULT_LOCALE : locale;
  if (typeof message === "string") return interpolate(message, values, effectiveLocale);
  const count = typeof values?.count === "number" ? values.count : 0;
  return interpolate(pickPlural(message, count, effectiveLocale), values, effectiveLocale);
}

/** Translate with the current interface language, outside React. */
export function t(key: MessageKey, values?: MessageValues): string {
  return translate(getLocale(), key, values);
}

export type Translate = (key: MessageKey, values?: MessageValues) => string;

export function useLocale(): Locale {
  return useSyncExternalStore(subscribeLocale, getLocale, () => DEFAULT_LOCALE);
}

export function useLocalePreference(): readonly [
  LocalePreference,
  (next: LocalePreference) => void,
] {
  const value = useSyncExternalStore(subscribeLocale, getLocalePreference, () => "system" as const);
  return [value, setLocalePreference] as const;
}

/** `t` bound to the current language; the component re-renders when it changes. */
export function useT(): Translate {
  const locale = useLocale();
  return useCallback((key, values) => translate(locale, key, values), [locale]);
}

/**
 * Translate an English UI phrase by its own text, for the many settings rows
 * and labels that are not worth a named key. Unknown phrases stay English.
 * A phrase with `{name}` slots is looked up as written, then filled from `values`.
 */
export type TranslatePhrase = (english: string, values?: MessageValues) => string;

/** A `TranslatePhrase` that keeps English and only fills `{name}` slots. */
export const englishPhrase: TranslatePhrase = (english, values) =>
  interpolate(english, values, DEFAULT_LOCALE);

/** Translate a phrase with the current interface language, outside React (toasts, prompts). */
export const txNow: TranslatePhrase = (english, values) => {
  const locale = getLocale();
  return interpolate(translatePhrase(locale, english), values, locale);
};

const phraseTranslators = new Map<Locale, TranslatePhrase>();

/** One stable `TranslatePhrase` per locale, so callers can list it as a dependency. */
export function useTx(): TranslatePhrase {
  const locale = useLocale();
  let translator = phraseTranslators.get(locale);
  if (translator === undefined) {
    translator = (english, values) => interpolate(translatePhrase(locale, english), values, locale);
    phraseTranslators.set(locale, translator);
  }
  return translator;
}
