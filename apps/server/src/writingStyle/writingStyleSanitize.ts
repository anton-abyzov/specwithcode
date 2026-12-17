/**
 * The writing-style learner's sanitizer (1903): the patterns that find email
 * addresses, links, phone numbers, Slack mentions and channels, amounts and
 * long numbers, and the replacements an example gets. `hasEmailOrLink` reads
 * with the same patterns `scrubPersonalData` replaces, so text that went
 * through the scrubber never reads as holding an address or a link.
 *
 * @module writingStyleSanitize
 */

const DOMAIN_LABEL = "[\\p{L}\\p{N}][\\p{L}\\p{N}-]*";
/** A host name: labels joined by dots, with no trailing dot. */
const HOST = `${DOMAIN_LABEL}(?:\\.${DOMAIN_LABEL})*`;
/** A last label in punycode (`xn--p1ai`) or letters only. */
const TOP_LABEL = "(?:xn--[\\p{L}\\p{N}-]+|\\p{L}{2,})";

/** Any dotted domain after an `@`, so an unusual or punycode ending is still an address. */
const EMAIL = new RegExp(`[\\p{L}\\p{N}._%+'-]+@${HOST}\\.${DOMAIN_LABEL}`, "giu");
const SLACK_LINK = /<(?:[a-z][a-z0-9+.-]{1,15}:\/\/|mailto:)[^>\n]+>/giu;

/** Endings a bare host name (no scheme, no path) is read as a link with. */
const BARE_HOST_TLDS = [
  ...["com", "org", "net", "edu", "gov", "mil", "int", "info", "biz", "io", "dev", "ai", "co"],
  ...["app", "me", "ly", "so", "sh", "gg", "xyz", "tech", "cloud", "page", "site", "online"],
  ...["store", "shop", "blog", "news", "live", "team", "tools", "email", "studio", "agency"],
  ...["ru", "su", "рф", "de", "fr", "es", "it", "nl", "be", "ch", "at", "uk", "us", "eu", "ca"],
  ...["pl", "se", "no", "dk", "fi", "ie", "pt", "br", "mx", "ar", "au", "nz", "jp", "cn", "kr"],
  ...["in", "il", "ua", "by", "kz", "tr", "gr", "cz", "sk", "hu", "ro", "bg", "rs", "hr", "lt"],
  ...["lv", "ee", "is", "lu", "sg", "hk", "tw", "za", "ae", "vn", "th", "id", "my", "ph"],
  ...["local", "internal", "corp", "lan", "intranet", "home", "localhost"],
];
/**
 * What a link may run on with: anything but a space, an angle bracket or a
 * quote. Brackets, braces and backticks stay in the link (`?filter[client]=x`);
 * a closing one the link does not open is given back after the match.
 */
const LINK_TAIL = "[^\\s<>\"']";
/**
 * Nothing before a host that would make it part of a longer word or path. A
 * hyphen may come before it ("-evil.com"), since a host can not start with one.
 */
const HOST_START = "(?<![\\p{L}\\p{N}.\\/])";
/** A host ends where no letter, digit or hyphen follows. */
const HOST_END = "(?![\\p{L}\\p{N}-])";
const URL = new RegExp(
  [
    // A scheme or www. An underscore may come before it ("_https://…_" in italics).
    `(?<![\\p{L}\\p{N}])(?:[a-z][a-z0-9+.-]{1,15}:\\/\\/|mailto:|www\\.)${LINK_TAIL}+`,
    // A host with a path, whatever its ending: docs.acme.ca/x, jira.corp.local/X-1, пример.рф/pay.
    `${HOST_START}${HOST}\\.${TOP_LABEL}(?::\\d{2,5})?\\/${LINK_TAIL}*`,
    // A bare host with a known ending, its port, query and fragment: acme.nl, evil.com#login.
    `${HOST_START}${HOST}\\.(?:${BARE_HOST_TLDS.join("|")}|xn--[\\p{L}\\p{N}-]+)${HOST_END}(?::\\d{2,5})?(?:[?#]${LINK_TAIL}*)?`,
  ].join("|"),
  "giu",
);
/** Sentence punctuation and wrapping marks a link match may have taken from the end. */
const LINK_TRAILING = /[.,;:!?)\]}'"`*_]+$/u;
const OPENER_OF: Readonly<Record<string, string>> = { ")": "(", "]": "[", "}": "{" };

/**
 * What a link match gives back from its end: sentence punctuation and wrapping
 * marks, but a closing bracket or brace only when the link does not open it.
 */
function linkTrailing(match: string): string {
  const trailing = match.match(LINK_TRAILING)?.[0] ?? "";
  let keep = 0;
  for (let at = 0; at < trailing.length; at += 1) {
    const opener = OPENER_OF[trailing[at]!];
    if (opener === undefined) continue;
    const body = match.slice(0, match.length - trailing.length + at);
    const count = (char: string) => body.split(char).length - 1;
    // A bracket the link opened and has not closed yet is part of the link.
    if (count(opener) > count(trailing[at]!)) keep = at + 1;
  }
  return trailing.slice(keep);
}

const PHONE_CANDIDATE = /\+?\(?\d[\d ().-]{5,}\d/gu;
/** An amount ends on a digit, so the sentence's full stop stays. */
const AMOUNT = "\\d(?:(?:[\\d,.]|[ \\u00A0](?=\\d))*\\d)?";
const CURRENCY_CODES = "USD|EUR|GBP|RUB|CHF|JPY|CNY|CAD|AUD|INR|UAH|PLN|SEK|NOK|DKK|BRL|MXN";
const MONEY = new RegExp(
  [
    `[$€£¥₽₹₴₩₺₪]\\s?${AMOUNT}(?:\\s?(?:k|m|b|bn|mm)(?![\\p{L}]))?`,
    `(?<![\\p{L}])(?:${CURRENCY_CODES})\\s?${AMOUNT}(?:\\s?(?:k|m|b|bn|mm)(?![\\p{L}]))?`,
    `${AMOUNT}\\s?(?:k|m|bn|mm)?\\s?(?:${CURRENCY_CODES}|руб|рублей|долларов|евро|dollars|euros|bucks|₽|€|\\$)(?![\\p{L}])`,
  ].join("|"),
  "giu",
);
const NUMBER_RUN = /\d(?:[\d,.]*\d)?/gu;
/** Words a broadcast mention is written with; they name nobody. */
const BROADCAST = "here|channel|everyone";
// Slack search shows a mention as "@Display Name": a capitalized word after it is the surname.
const MENTION = new RegExp(
  `(^|[^\\p{L}\\p{N}_\\]@.])@(?!(?:${BROADCAST})(?![\\p{L}\\p{N}._-]))[\\p{L}\\p{N}][\\p{L}\\p{N}._-]*(?:[ \\u00A0]\\p{Lu}[\\p{Ll}'’-]+(?=$|[\\s,.;:!?)]))?`,
  "gu",
);
/** `<!here|here>`, `<!channel>`, `<!everyone>`: kept as the word typed. */
const SLACK_BROADCAST = new RegExp(`<!(${BROADCAST})(?:\\|[^>\\n]*)?>`, "giu");
/** Any other `<!...>` form: a user group (`<!subteam^S1|@eng>`), a date and the like. */
const SLACK_SPECIAL = /<![^>\n]*>/gu;
const SLACK_USER = /<@[A-Z0-9]+(?:\|[^>\n]*)?>/giu;
const SLACK_CHANNEL = /<#[A-Z0-9]+(?:\|[^>\n]*)?>/giu;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$|^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/u;

/** Whether text holds an email address or a link; such text never goes into a guide. */
export function hasEmailOrLink(text: string): boolean {
  EMAIL.lastIndex = 0;
  URL.lastIndex = 0;
  const found = EMAIL.test(text) || URL.test(text);
  EMAIL.lastIndex = 0;
  URL.lastIndex = 0;
  return found;
}

/** Addresses and links only, for text that must hold neither (a rendered guide). */
export function scrubLinks(text: string): string {
  return text
    .replace(SLACK_LINK, "[link]")
    .replace(EMAIL, "[email]")
    .replace(URL, (match) => `[link]${linkTrailing(match)}`);
}

function replacePhones(text: string): string {
  return text.replace(PHONE_CANDIDATE, (match) => {
    const digits = match.replace(/\D/gu, "").length;
    if (digits < 7 || digits > 15 || ISO_DATE.test(match.trim())) return match;
    // A span of years, such as 2023-2024.
    if (/^\d{4}\s*[-–]\s*\d{4}$/u.test(match.trim())) return match;
    // A run without any separator is a plain number, handled below.
    if (/^\d+$/u.test(match)) return match;
    return "[phone]";
  });
}

/**
 * Personal data replaced by placeholders: Slack mentions, user groups and
 * channels, email addresses, links, phone numbers, amounts, numbers of 4 or
 * more digits and @mentions. Broadcasts (`@here`) stay as typed.
 */
export function scrubPersonalData(text: string): string {
  const out = text
    .replace(SLACK_BROADCAST, (_whole, word: string) => `@${word.toLowerCase()}`)
    .replace(SLACK_SPECIAL, "[name]")
    .replace(SLACK_USER, "[name]")
    .replace(SLACK_CHANNEL, "[channel]");
  return replacePhones(scrubLinks(out))
    .replace(MONEY, "[number]")
    .replace(NUMBER_RUN, (match) => (match.replace(/\D/gu, "").length >= 4 ? "[number]" : match))
    .replace(MENTION, (_whole, before: string) => `${before}[name]`);
}

/** Cuts at most `max` characters on a sentence end, without splitting a surrogate pair. */
export function capOnSentence(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = max;
  const code = text.charCodeAt(end);
  if (code >= 0xdc00 && code <= 0xdfff) end -= 1;
  const head = text.slice(0, end);
  let best = -1;
  for (const match of head.matchAll(/[.!?…](?=\s|$)|\n/gu)) {
    const at = (match.index ?? 0) + match[0].length;
    if (at <= end - 1) best = at;
  }
  if (best >= Math.floor(max / 3)) return head.slice(0, best).trim();
  const space = head.lastIndexOf(" ");
  // One character is left for the ellipsis; never leave half a surrogate pair before it.
  let hard = end - 1;
  const last = head.charCodeAt(hard - 1);
  if (last >= 0xd800 && last <= 0xdbff) hard -= 1;
  return `${(space > max / 3 ? head.slice(0, space) : head.slice(0, hard)).trim()}…`;
}
