/**
 * The writing-style learner's text work (1903), pure and deterministic: clean
 * a sent message down to the owner's own words, decide whether it is a usable
 * sample, sanitize examples, measure habits and render a short guide.
 *
 * Nothing here calls a model. The guide is built only from counts and from a
 * fixed vocabulary of greeting and sign-off forms, so a sentence planted in a
 * message can never become part of it. Examples are sanitized: addresses,
 * links, phone numbers, mentions, amounts and greeting names are replaced.
 *
 * @module writingStyleText
 */
import {
  WRITING_STYLE_EXAMPLE_MAX_CHARS,
  WRITING_STYLE_GUIDE_MAX_CHARS,
  type WritingStyleExample,
  type WritingStyleRegister,
} from "@specweave-studio/contracts";

/** One cleaned message the owner wrote. */
export interface WritingSample {
  /** The message id, used only to keep the choice of examples stable. */
  readonly id: string;
  readonly text: string;
  /** Who it went to (an address or a channel), so examples spread over recipients. */
  readonly recipient?: string | null | undefined;
  readonly thread?: string | null | undefined;
}

/** What is known about a message besides its text. */
export interface SampleMeta {
  readonly subject?: string | null | undefined;
  readonly to?: string | null | undefined;
}

export interface TextOptions {
  /** The owner's own names (full and first); kept only as `[me]`. */
  readonly ownerNames?: ReadonlyArray<string> | undefined;
}

// --- Cleaning ---------------------------------------------------------------

const QUOTE_VERB =
  /(wrote|schrieb|escribió|a écrit|ha scritto|schreef|escreveu|napisał\(a\)|napisała|napisał|написал\(а\)|написала|написал)\s*:\s*$/iu;
/** Gmail's verbless attribution, such as Russian "чт, 17 дек. 2026 г. в 10:00, Иван <ivan@x.ru>:". */
const QUOTE_ADDRESS_END = /@[^\s<>@]+>\s*:\s*$/u;
const QUOTE_LEAD = /^(On|Am|El|Le|Il|Op|Em|Dnia|W dniu)\s/u;
const ORIGINAL_MESSAGE =
  /^-{2,}\s*(Original Message|Ursprüngliche Nachricht|Mensaje original|Message d'origine|Messaggio originale|Oorspronkelijk bericht|Mensagem original|Oryginalna wiadomość|Исходное сообщение)\s*-{2,}\s*$/iu;
const FORWARDED = /^(-{3,}\s*Forwarded message\s*-{3,}|Begin forwarded message:?)\s*$/iu;
// Outlook's unprefixed header block, in the languages Outlook writes it in.
const HEADER_FROM = /^\*?(From|Von|De|Da|Van|Od|От|差出人|发件人)\s*[:：]\*?\s*\S/u;
const HEADER_REST =
  /^\*?(Sent|Date|Gesendet|Datum|Enviado|Enviada em|Enviado em|Fecha|Data|Envoyé|Inviato|Verzonden|Wysłano|Отправлено|Дата|To|An|Para|À|A|Aan|Do|Кому|Subject|Betreff|Asunto|Objet|Oggetto|Onderwerp|Assunto|Temat|Тема|Cc|Kopie|送信日時|宛先|件名|发送时间|收件人|主题)\s*[:：]/u;
/** Any "Label: value" line, whatever the language; three or more in a row are a header block. */
const HEADER_ANY = /^\*?[\p{L}][\p{L} ]{0,24}\s*[:：]\*?(\s|$)/u;
const SIGNATURE_DELIMITER = /^--\s*$/u;
const DEVICE_LINE =
  /^(Sent from my [\p{L}\d ]{2,30}|Sent from (Outlook|Mail|Yahoo Mail|Gmail)( for [\p{L}]+)?|Get Outlook for (iOS|Android)|Sent via [\p{L}\d ]{2,30}|Отправлено с (iPhone|iPad|Android)|Von meinem [\p{L}]+ gesendet|Enviado desde mi [\p{L}]+|Envoyé de mon [\p{L}]+)\.?\s*$/iu;
const DISCLAIMER =
  /^(CONFIDENTIALITY NOTICE|DISCLAIMER|This (e-?mail|message)( and any (files|attachments)( transmitted with it)?)? (is|are|may be|contains?) (confidential|privileged|intended))/iu;
const TRUNCATION_MARKER = /\n?\[Truncated by Persi at \d+ characters\.\]\s*$/u;

const normalizeNewlines = (text: string) => text.replace(/\r\n?/gu, "\n");

interface QuoteStart {
  /** The first line of the quote header. */
  readonly start: number;
  /** The line after the header. */
  readonly end: number;
  /** An "On ... wrote:" line, after which the owner may answer inline. */
  readonly attribution: boolean;
}

const isQuotedLine = (line: string) => /^\s*(>|&gt;)/u.test(line);
const hasAngleAddress = (line: string) => /<[^\s<>]+@[^\s<>]+>/u.test(line);

/** Where the quoted original starts, or null. */
function quoteStart(lines: ReadonlyArray<string>): QuoteStart | null {
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!.trim();
    if (line === "" || isQuotedLine(line)) continue;
    if (ORIGINAL_MESSAGE.test(line) || FORWARDED.test(line)) {
      return { start: index, end: lines.length, attribution: false };
    }
    if ((QUOTE_VERB.test(line) || QUOTE_ADDRESS_END.test(line)) && line.length <= 300) {
      // A wrapped header: "On Mon, ... AM" / "Dana Smith via Group" / "<dana@x> wrote:".
      let start = index;
      for (let back = 1; back <= 2; back += 1) {
        const previous = lines[index - back]?.trim() ?? "";
        if (previous === "") break;
        if (QUOTE_LEAD.test(previous)) {
          start = index - back;
          break;
        }
      }
      return { start, end: index + 1, attribution: true };
    }
    if (/^_{10,}$/u.test(line)) {
      const next = lines.slice(index + 1).find((candidate) => candidate.trim() !== "");
      if (next !== undefined && HEADER_FROM.test(next.trim())) {
        return { start: index, end: lines.length, attribution: false };
      }
    }
    const following = lines.slice(index + 1, index + 6).map((candidate) => candidate.trim());
    if (
      HEADER_FROM.test(line) &&
      following.filter((candidate) => HEADER_REST.test(candidate)).length >= 2
    ) {
      return { start: index, end: lines.length, attribution: false };
    }
    // A header block in a language not listed: three "Label: value" lines in a row,
    // one with an address in it, or four or more.
    if (HEADER_ANY.test(line)) {
      let run = 1;
      while (run < 8 && HEADER_ANY.test(lines[index + run]?.trim() ?? "")) run += 1;
      const block = lines.slice(index, index + run);
      if (run >= 4 || (run >= 3 && block.some(hasAngleAddress))) {
        return { start: index, end: lines.length, attribution: false };
      }
    }
  }
  return null;
}

/**
 * Whether the owner answered inline under an "On ... wrote:" line: the quote is
 * `>`-prefixed, and the owner's own lines stand between quoted ones.
 */
function answersInline(after: ReadonlyArray<string>): boolean {
  const filled = after.filter((line) => line.trim() !== "");
  if (filled.length === 0 || !isQuotedLine(filled[0]!)) return false;
  let ownAfterQuote = false;
  for (const line of filled) {
    if (!isQuotedLine(line)) ownAfterQuote = true;
    else if (ownAfterQuote) return true;
  }
  return false;
}

/**
 * The owner's own text of a sent mail: no quoted reply, forwarded block,
 * Outlook header block, signature after `-- `, device line, disclaimer or
 * Persi's truncation marker. Lines quoted with `>` are dropped, so the
 * owner's inline answers between them stay.
 */
export function cleanEmailBody(body: string): string {
  let text = normalizeNewlines(body).replace(TRUNCATION_MARKER, "");
  let rest = text.split("\n");
  let lines: Array<string> = [];
  for (;;) {
    const quoted = quoteStart(rest);
    if (quoted === null) {
      lines.push(...rest);
      break;
    }
    lines.push(...rest.slice(0, quoted.start));
    const after = rest.slice(quoted.end);
    // Inline answers: drop only the header here; the `>` lines go below.
    if (!quoted.attribution || !answersInline(after)) break;
    rest = after;
  }
  const cut = lines.findIndex((line) => {
    const trimmed = line.trim();
    return (
      SIGNATURE_DELIMITER.test(line.trimEnd()) ||
      DEVICE_LINE.test(trimmed) ||
      DISCLAIMER.test(trimmed)
    );
  });
  if (cut !== -1) lines = lines.slice(0, cut);
  text = lines
    .filter((line) => !isQuotedLine(line))
    .join("\n")
    .replace(/[ \t]+$/gmu, "")
    .replace(/\n{3,}/gu, "\n\n");
  return text.trim();
}

/** A Slack message as the owner typed it: entities decoded, quoted lines dropped. */
export function cleanChatText(text: string): string {
  return normalizeNewlines(text)
    .split("\n")
    .filter((line) => !/^\s*(>|&gt;)/u.test(line))
    .join("\n")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&amp;/gu, "&")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

const normalizeLine = (line: string) => line.trim().replace(/\s+/gu, " ");

/**
 * Drops a trailing block that repeats across the owner's messages (a
 * signature without a `-- ` delimiter: title, phone, company), at corpus
 * level. The sign-off and the name above it stay, since they are habits.
 */
export function stripRepeatedTrailer(bodies: ReadonlyArray<string>): ReadonlyArray<string> {
  let current = [...bodies];
  // Twice, for a person with two signatures (two accounts or roles).
  for (let pass = 0; pass < 2; pass += 1) {
    const linesOf = current.map((body) =>
      body
        .split("\n")
        .map(normalizeLine)
        .filter((line) => line !== ""),
    );
    const threshold = Math.max(3, Math.ceil(current.length * 0.3));
    let best: { key: string; size: number } | null = null;
    for (let size = 8; size >= 2 && best === null; size -= 1) {
      const counts = new Map<string, number>();
      for (const lines of linesOf) {
        if (lines.length <= size) continue;
        const key = lines.slice(-size).join("\n");
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      const found = [...counts.entries()]
        .filter(([, count]) => count >= threshold)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      if (found !== undefined) best = { key: found[0], size };
    }
    if (best === null) return current;
    const block = best.key.split("\n");
    const strip = block.length - keptOfTrailer(block);
    if (strip <= 0) return current;
    current = current.map((body, index) => {
      const lines = linesOf[index]!;
      if (lines.length <= best.size || lines.slice(-best.size).join("\n") !== best.key) return body;
      return stripLastLines(body, strip);
    });
  }
  return current;
}

/**
 * How many lines of a repeated trailing block are habits, not signature: up to
 * the last sign-off and the name right below it, or with no sign-off up to the
 * first name line (a name alone). Body lines above them stay too. Title and
 * company lines after the name go, Title Case or not.
 */
function keptOfTrailer(block: ReadonlyArray<string>): number {
  let lastSignOff = -1;
  block.forEach((line, index) => {
    if (isSignOffLine(line)) lastSignOff = index;
  });
  if (lastSignOff !== -1) {
    const named = parseSignOffLine(block[lastSignOff]!)?.named ?? false;
    const below = block[lastSignOff + 1];
    return lastSignOff + 1 + (!named && below !== undefined && isNameLine(below) ? 1 : 0);
  }
  const name = block.findIndex(isNameLine);
  return name === -1 ? 0 : name + 1;
}

/** Removes the last `count` non-empty lines of `body`. */
function stripLastLines(body: string, count: number): string {
  const lines = body.split("\n");
  let removed = 0;
  let end = lines.length;
  while (end > 0 && removed < count) {
    end -= 1;
    if (lines[end]!.trim() !== "") removed += 1;
  }
  return lines.slice(0, end).join("\n").trim();
}

// --- Sample filter ----------------------------------------------------------

const FORWARD_SUBJECT = /^\s*(fwd?|fw|wg|tr|rv|пересл)\s*:/iu;
const AUTOMATIC_SUBJECT =
  /^\s*(invitation|updated invitation|accepted|declined|tentatively accepted|tentative|canceled event|cancelled event|new event|event updated)\s*(:|-)/iu;
const OUT_OF_OFFICE =
  /(out of (the )?office|automatic reply|auto-?reply|autoreply|abwesenheitsnotiz|réponse automatique|respuesta automática|автоответ)/iu;
const NO_REPLY =
  /(no-?reply|do-?not-?reply|donotreply|mailer-daemon|notifications?@|calendar-notification)/iu;
const LOG_LINE =
  /^\s*(\d{4}-\d{2}-\d{2}[ T]\d|\d{2}:\d{2}:\d{2}|\[(ERROR|WARN|WARNING|INFO|DEBUG|TRACE)\]|(ERROR|WARN|INFO|DEBUG|TRACE)\b|at \S+ \(|\$ \S|[{}[\]][,;]?$|"[\w-]+"\s*:|Traceback|\w+Error:|npm (ERR|WARN))/u;

/** Words: runs that hold a letter or a digit. */
export function countWords(text: string): number {
  return text.split(/\s+/u).filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
}

/**
 * Whether a cleaned message says something about how the owner writes:
 * not a forward, not automatic mail, at least 4 words, no `Name <address>`
 * left from a quote, and not mostly a pasted block (code, a table or log lines).
 */
export function isUsableSample(meta: SampleMeta, text: string): boolean {
  const subject = meta.subject ?? "";
  if (FORWARD_SUBJECT.test(subject) || AUTOMATIC_SUBJECT.test(subject)) return false;
  if (OUT_OF_OFFICE.test(subject) || OUT_OF_OFFICE.test(text.slice(0, 200))) return false;
  if (meta.to !== undefined && meta.to !== null && NO_REPLY.test(meta.to)) return false;
  if (countWords(text) < 4) return false;
  if (text.includes("```")) return false;
  // "Name <address>" is how mail clients quote someone; owners rarely type it. A
  // quote header cleaning missed must not bring another person's words along.
  if (hasAngleAddress(text)) return false;
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  if (lines.length === 0) return false;
  const tableLines = lines.filter(
    (line) => (line.match(/\|/gu) ?? []).length >= 2 || (line.match(/\t/gu) ?? []).length >= 2,
  ).length;
  if (tableLines >= 4) return false;
  const logLines = lines.filter((line) => LOG_LINE.test(line)).length;
  return (logLines + tableLines) / lines.length <= 0.6;
}

// --- Greetings and sign-offs -------------------------------------------------

const GREETING_WORDS = [
  "good morning",
  "good afternoon",
  "good evening",
  "hi there",
  "hello there",
  "hey there",
  "hi",
  "hello",
  "hey",
  "dear",
  "morning",
  "hiya",
  "yo",
  "greetings",
  "добрый день",
  "добрый вечер",
  "доброе утро",
  "здравствуйте",
  "привет",
  "guten morgen",
  "guten tag",
  "hallo",
  "liebe",
  "lieber",
  "buenos días",
  "buenas tardes",
  "hola",
  "estimado",
  "estimada",
  "bonjour",
  "bonsoir",
  "salut",
  "chère",
  "cher",
  "ciao",
];
const COLLECTIVE = new Set([
  "all",
  "team",
  "everyone",
  "everybody",
  "guys",
  "folks",
  "both",
  "y'all",
  "all of you",
  "коллеги",
  "всем",
  "все",
  "друзья",
  "zusammen",
  "todos",
  "tous",
]);
const NAME_WORD = "[\\p{Lu}][\\p{L}'’.-]*";
const NAME_RUN = new RegExp(
  `^(${NAME_WORD}(?:\\s+${NAME_WORD}){0,2}(?:\\s+(?:and|&|и|und|y|et)\\s+${NAME_WORD}(?:\\s+${NAME_WORD}){0,1})?)`,
  "u",
);
const BOUNDARY = /^($|[\s,!.:;—–-])/u;

export interface Greeting {
  /** The greeting word as written, such as "Hi" or "hey"; null for a name alone. */
  readonly word: string | null;
  /** ", " or " " between the word and a name or group word. */
  readonly separator: string;
  readonly named: boolean;
  /** A group word such as "team", as written. */
  readonly collective: string | null;
  /** The punctuation after it: "," "!" "" ... */
  readonly punctuation: string;
  /** Where the name stands in the first line, when `named`. */
  readonly nameStart: number;
  readonly nameEnd: number;
}

const GREETINGS_LONGEST_FIRST = [...GREETING_WORDS].sort((a, b) => b.length - a.length);

/** Reads the greeting at the start of a message, if any. */
function parseGreeting(text: string): Greeting | null {
  const line = text.trimStart().split("\n")[0] ?? "";
  const lower = line.toLowerCase();
  const word = GREETINGS_LONGEST_FIRST.find(
    (candidate) => lower.startsWith(candidate) && BOUNDARY.test(line.slice(candidate.length)),
  );
  const punctuationAt = (at: number) =>
    (line.slice(at).match(/^\s*([,!.:]+|—|–|-)?/u)?.[1] ?? "").slice(0, 3);
  if (word === undefined) {
    // "Dana," on its own line.
    const name = line.match(NAME_RUN)?.[1];
    if (name === undefined || !/^\s*,\s*$/u.test(line.slice(name.length))) return null;
    return {
      word: null,
      separator: "",
      named: true,
      collective: null,
      punctuation: ",",
      nameStart: 0,
      nameEnd: name.length,
    };
  }
  const written = line.slice(0, word.length);
  const separator = line.slice(word.length).match(/^(\s*,\s*|\s+)/u)?.[0] ?? "";
  const start = word.length + separator.length;
  const after = line.slice(start);
  const plain: Greeting = {
    word: written,
    separator: "",
    named: false,
    collective: null,
    punctuation: punctuationAt(word.length),
    nameStart: 0,
    nameEnd: 0,
  };
  if (separator === "") return plain;
  const shown = separator.includes(",") ? ", " : " ";
  const group = [...COLLECTIVE].find(
    (candidate) =>
      after.toLowerCase().startsWith(candidate) && BOUNDARY.test(after.slice(candidate.length)),
  );
  if (group !== undefined) {
    return {
      ...plain,
      separator: shown,
      collective: after.slice(0, group.length),
      punctuation: punctuationAt(start + group.length),
    };
  }
  const name =
    after.match(/^@[\p{L}\p{N}][\p{L}\p{N}._-]*/u)?.[0] ??
    (after.startsWith("[name]") ? "[name]" : after.match(NAME_RUN)?.[1]);
  if (name === undefined) return plain;
  // After a comma the name must end the clause: "Привет, Иван!", never "Hi, Thanks for...".
  if (separator.includes(",") && !/^\s*([,!.:]|—|–|$)/u.test(after.slice(name.length))) {
    return plain;
  }
  return {
    ...plain,
    separator: shown,
    named: true,
    punctuation: punctuationAt(start + name.length),
    nameStart: start,
    nameEnd: start + name.length,
  };
}

/** The greeting's form with names as `[name]`, such as `Hi [name],`. */
function greetingForm(greeting: Greeting | null): string {
  if (greeting === null) return "nothing";
  const who = greeting.named ? "[name]" : greeting.collective;
  if (greeting.word === null) return `[name]${greeting.punctuation}`;
  return `${greeting.word}${who === null ? "" : `${greeting.separator}${who}`}${greeting.punctuation}`;
}

const SIGN_OFFS = [
  "all the best",
  "best regards",
  "best wishes",
  "kind regards",
  "warm regards",
  "warmest regards",
  "many thanks",
  "thanks again",
  "thanks so much",
  "thank you",
  "talk soon",
  "speak soon",
  "take care",
  "see you",
  "regards",
  "cheers",
  "thanks",
  "thank you very much",
  "thx",
  "ty",
  "best",
  "br",
  "sincerely",
  "yours",
  "love",
  "с уважением",
  "всего доброго",
  "всего хорошего",
  "спасибо",
  "до связи",
  "viele grüße",
  "beste grüße",
  "liebe grüße",
  "mit freundlichen grüßen",
  "danke",
  "lg",
  "vg",
  "saludos",
  "un saludo",
  "gracias",
  "cordialement",
  "bien à vous",
  "merci",
  "bises",
].sort((a, b) => b.length - a.length);

const isNameLine = (line: string) =>
  /^[-–—~]?\s*[\p{Lu}][\p{L}'’.-]*(\s+[\p{Lu}][\p{L}'’.-]*){0,2}\.?$/u.test(line.trim()) ||
  /^[-–—~]\s*[\p{L}]{1,3}\.?$/u.test(line.trim()) ||
  line.trim() === "[me]";

const isSignOffLine = (line: string) => parseSignOffLine(line) !== null;

function parseSignOffLine(
  line: string,
): { readonly phrase: string; readonly punctuation: string; readonly named: boolean } | null {
  const trimmed = line.trim();
  const lower = trimmed.toLowerCase();
  const phrase = SIGN_OFFS.find(
    (candidate) => lower.startsWith(candidate) && BOUNDARY.test(trimmed.slice(candidate.length)),
  );
  if (phrase === undefined) return null;
  const rest = trimmed.slice(phrase.length);
  const match = rest.match(/^\s*([,!.]{0,3})\s*(.*)$/u);
  if (match === null) return null;
  const tail = match[2] ?? "";
  if (tail !== "" && !isNameLine(tail)) return null;
  return {
    phrase: trimmed.slice(0, phrase.length),
    punctuation: match[1] ?? "",
    named: tail !== "",
  };
}

export interface SignOff {
  readonly phrase: string | null;
  readonly punctuation: string;
  /** Where the owner's name stands: after the phrase, on the line below, or nowhere. */
  readonly name: "same-line" | "next-line" | "alone" | "none";
}

const isOwnerName = (line: string, ownerNames: ReadonlyArray<string>) => {
  const bare = line
    .trim()
    .replace(/^[-–—~]\s*/u, "")
    .replace(/\.$/u, "")
    .toLowerCase();
  if (bare === "[me]") return true;
  return ownerNames.some((name) => {
    const lower = name.trim().toLowerCase();
    return lower.length > 0 && (bare === lower || bare === lower.charAt(0));
  });
};

/**
 * Reads the sign-off at the end of a message, if any. A name alone counts
 * as a sign-off only when it is the owner's (or `-A`-style initials).
 */
function parseSignOff(text: string, options: TextOptions = {}): SignOff | null {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (lines.length < 2) return null;
  const last = lines.at(-1)!;
  const beforeLast = lines.at(-2)!;
  const lastSignOff = parseSignOffLine(last);
  if (lastSignOff !== null) {
    return {
      phrase: lastSignOff.phrase,
      punctuation: lastSignOff.punctuation,
      name: lastSignOff.named ? "same-line" : "none",
    };
  }
  if (isNameLine(last) && countWords(last) <= 3) {
    const above = parseSignOffLine(beforeLast);
    if (above !== null && !above.named) {
      return { phrase: above.phrase, punctuation: above.punctuation, name: "next-line" };
    }
  }
  if (isOwnerName(last, options.ownerNames ?? []) || /^[-–—~]\s*\p{Lu}{1,2}\.?$/u.test(last)) {
    return { phrase: null, punctuation: "", name: "alone" };
  }
  return null;
}

function signOffForm(signOff: SignOff | null): string {
  if (signOff === null) return "nothing";
  if (signOff.phrase === null) return "[me]";
  const phrase = `${signOff.phrase}${signOff.punctuation}`;
  return signOff.name === "same-line"
    ? `${phrase} [me]`
    : signOff.name === "next-line"
      ? `${phrase} / [me]`
      : phrase;
}

// --- Sanitizing ---------------------------------------------------------------

const EMAIL = /[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu;
const SLACK_LINK = /<(?:https?:\/\/|mailto:)[^>\n]+>/gu;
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
const HOST = "[\\p{L}\\p{N}-]+(?:\\.[\\p{L}\\p{N}-]+)*";
const URL = new RegExp(
  [
    // A scheme or www.
    `\\b(?:https?:\\/\\/|ftp:\\/\\/|mailto:|www\\.)[^\\s<>()"']+`,
    // A host with a path, whatever its ending: docs.acme.ca/x, jira.corp.local/X-1, пример.рф/pay.
    `(?<![\\p{L}\\p{N}.\\/-])${HOST}\\.(?:\\p{L}{2,}|xn--[a-z0-9-]+)\\/[^\\s<>()"']*`,
    // A bare host with a known ending: acme.nl, portal.acme.internal.
    `(?<![\\p{L}\\p{N}.\\/-])${HOST}\\.(?:${BARE_HOST_TLDS.join("|")}|xn--[a-z0-9-]+)(?=$|[\\s,.;:!?)'"])`,
  ].join("|"),
  "giu",
);
const PHONE_CANDIDATE = /\+?\(?\d[\d ().-]{5,}\d/gu;
const AMOUNT = "\\d(?:[\\d,.]|[ \\u00A0](?=\\d))*";
const MONEY = new RegExp(
  `[$€£¥₽₹]\\s?${AMOUNT}(?:\\s?(?:k|m|bn|mm|K|M|B)(?![\\p{L}]))?|${AMOUNT}\\s?(?:USD|EUR|GBP|RUB|CHF|руб\\.?|рублей|долларов|евро|dollars|euros|bucks|₽|€|\\$)(?![\\p{L}])`,
  "gu",
);
const NUMBER_RUN = /\d(?:[\d,.]*\d)?/gu;
// Slack search shows a mention as "@Display Name": a capitalized word after it is the surname.
const MENTION =
  /(^|[^\p{L}\p{N}_\]@.])@[\p{L}\p{N}][\p{L}\p{N}._-]*(?:[ \u00A0]\p{Lu}[\p{Ll}'’-]+(?=$|[\s,.;:!?)]))?/gu;
const SLACK_MENTION = /<[@!][A-Z0-9]+(\|[^>]*)?>/gu;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$|^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/u;

/** Text past this never reaches an example; four times the example limit leaves room for placeholders. */
const SANITIZE_INPUT_MAX_CHARS = WRITING_STYLE_EXAMPLE_MAX_CHARS * 4;

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** Whether text holds an email address or a link; such text never goes into a guide. */
export function hasEmailOrLink(text: string): boolean {
  EMAIL.lastIndex = 0;
  URL.lastIndex = 0;
  const found = EMAIL.test(text) || URL.test(text);
  EMAIL.lastIndex = 0;
  URL.lastIndex = 0;
  return found;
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

/**
 * An example as agents see it: email addresses, links, phone numbers,
 * mentions, amounts and long numbers replaced; the greeting's name as
 * `[name]`; the owner's own name as `[me]`. At most
 * `WRITING_STYLE_EXAMPLE_MAX_CHARS`, cut on a sentence end.
 */
export function sanitizeExample(text: string, options: TextOptions = {}): string {
  // Only the head can reach the example; a cap here also keeps the patterns below fast.
  let head = normalizeNewlines(text);
  if (head.length > SANITIZE_INPUT_MAX_CHARS) {
    head = head.slice(0, SANITIZE_INPUT_MAX_CHARS);
    const last = head.charCodeAt(head.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) head = head.slice(0, -1);
  }
  let out = head
    .replace(SLACK_MENTION, "[name]")
    .replace(SLACK_LINK, "[link]")
    .replace(EMAIL, "[email]")
    .replace(URL, (match) => `[link]${match.match(/[.,;:!?)\]'"]+$/u)?.[0] ?? ""}`);
  out = replacePhones(out)
    .replace(MONEY, "[number]")
    .replace(NUMBER_RUN, (match) => (match.replace(/\D/gu, "").length >= 4 ? "[number]" : match))
    .replace(MENTION, (_whole, before: string) => `${before}[name]`);
  out = replaceOwnerNames(out, options.ownerNames ?? []);
  out = replaceGreetingName(out);
  return capOnSentence(out.trim(), WRITING_STYLE_EXAMPLE_MAX_CHARS);
}

/**
 * The owner's own name as `[me]`. A full name is replaced wherever it stands,
 * matching case. A one-word name ("Will", "Mark") is also an ordinary word, so
 * it is replaced only where it signs: alone on a line or after a sign-off.
 */
function replaceOwnerNames(text: string, ownerNames: ReadonlyArray<string>): string {
  const names = [...new Set(ownerNames)]
    .map((name) => name.trim())
    .filter((name) => name.length >= 2)
    .sort((a, b) => b.length - a.length);
  let out = text;
  for (const name of names.filter((candidate) => /\s/u.test(candidate))) {
    out = out.replace(
      new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(name)}(?=$|[^\\p{L}\\p{N}])`, "gu"),
      (_whole, before: string) => `${before}[me]`,
    );
  }
  const single = names.filter((candidate) => !/\s/u.test(candidate));
  if (single.length === 0) return out;
  const pattern = new RegExp(`^(${single.map(escapeRegExp).join("|")})(?=$|[^\\p{L}\\p{N}])`, "u");
  return out
    .split("\n")
    .map((line) => {
      const lead = line.match(/^\s*(?:[-–—~]\s*)?/u)?.[0] ?? "";
      const rest = line.slice(lead.length);
      if (pattern.test(rest) && /^\p{L}+\.?\s*$/u.test(rest)) {
        return `${lead}${rest.replace(pattern, "[me]")}`;
      }
      const signOff = parseSignOffLine(line);
      if (signOff === null || !signOff.named) return line;
      const at = line.lastIndexOf(line.trim()) + signOff.phrase.length;
      const tail = line.slice(at);
      const name = tail.match(/^[\s,!.]*/u)?.[0] ?? "";
      const named = tail.slice(name.length);
      return pattern.test(named) && /^\p{L}+\.?\s*$/u.test(named)
        ? `${line.slice(0, at)}${name}${named.replace(pattern, "[me]")}`
        : line;
    })
    .join("\n");
}

function replaceGreetingName(text: string): string {
  const lead = text.match(/^\s*/u)?.[0] ?? "";
  const body = text.slice(lead.length);
  const greeting = parseGreeting(body);
  if (greeting === null || !greeting.named) return text;
  return `${lead}${body.slice(0, greeting.nameStart)}[name]${body.slice(greeting.nameEnd)}`;
}

// --- Measuring ----------------------------------------------------------------

export interface FormShare {
  readonly form: string;
  readonly count: number;
}

/** The habits of one register, counted in code. */
export interface WritingStyleStats {
  readonly register: WritingStyleRegister;
  readonly count: number;
  readonly wordsMedian: number;
  readonly wordsP90: number;
  readonly sentenceWordsMedian: number;
  readonly greetings: ReadonlyArray<FormShare>;
  readonly signOffs: ReadonlyArray<FormShare>;
  /** Shares of messages, 0 to 1. */
  readonly lowercaseStartShare: number;
  readonly exclamationShare: number;
  readonly questionShare: number;
  readonly exclamationsPerMessage: number;
  readonly questionsPerMessage: number;
  readonly emDashShare: number;
  readonly enDashShare: number;
  readonly ellipsisShare: number;
  readonly semicolonShare: number;
  readonly emojiPerMessage: number;
  readonly emojiShare: number;
  readonly topEmoji: ReadonlyArray<string>;
  /** Contractions out of the places one could stand; null when none could. */
  readonly contractionRate: number | null;
  readonly bulletShare: number;
  readonly oneLineShare: number;
  readonly scripts: { readonly latin: number; readonly cyrillic: number; readonly other: number };
}

const EMOJI =
  /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*|:[a-z][a-z0-9_+-]{1,29}:|:[+-]1:/gu;

const CONTRACTION_PAIRS: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [/\bdon['’]t\b/giu, /\bdo not\b/giu],
  [/\bdoesn['’]t\b/giu, /\bdoes not\b/giu],
  [/\bdidn['’]t\b/giu, /\bdid not\b/giu],
  [/\bisn['’]t\b/giu, /\bis not\b/giu],
  [/\baren['’]t\b/giu, /\bare not\b/giu],
  [/\bwasn['’]t\b/giu, /\bwas not\b/giu],
  [/\bcan['’]t\b/giu, /\bcan ?not\b/giu],
  [/\bwon['’]t\b/giu, /\bwill not\b/giu],
  [/\bwouldn['’]t\b/giu, /\bwould not\b/giu],
  [/\bshouldn['’]t\b/giu, /\bshould not\b/giu],
  [/\bhaven['’]t\b/giu, /\bhave not\b/giu],
  [/\bI['’]m\b/gu, /\bI am\b/gu],
  [/\bI['’]ve\b/gu, /\bI have\b/gu],
  [/\bI['’]ll\b/gu, /\bI will\b/gu],
  [/\bI['’]d\b/gu, /\bI would\b/gu],
  [/\b(you|we|they)['’]re\b/giu, /\b(you|we|they) are\b/giu],
  [/\b(you|we|they)['’]ll\b/giu, /\b(you|we|they) will\b/giu],
  [/\b(it|that|there|what)['’]s\b/giu, /\b(it|that|there|what) is\b/giu],
  [/\blet['’]s\b/giu, /\blet us\b/giu],
];

const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;

function median(values: ReadonlyArray<number>): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
}

function percentile(values: ReadonlyArray<number>, share: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(share * sorted.length) - 1))]!;
}

function shares(forms: ReadonlyArray<string>): ReadonlyArray<FormShare> {
  const counts = new Map<string, number>();
  for (const form of forms) counts.set(form, (counts.get(form) ?? 0) + 1);
  return [...counts.entries()]
    .map(([form, n]) => ({ form, count: n }))
    .sort((a, b) => b.count - a.count || a.form.localeCompare(b.form));
}

const round = (value: number) => Math.round(value * 1000) / 1000;

function scriptOf(text: string): "latin" | "cyrillic" | "other" | null {
  const latin = count(text, /\p{Script=Latin}/gu);
  const cyrillic = count(text, /\p{Script=Cyrillic}/gu);
  const letters = count(text, /\p{L}/gu);
  if (letters === 0) return null;
  const other = letters - latin - cyrillic;
  if (latin >= cyrillic && latin >= other) return "latin";
  return cyrillic >= other ? "cyrillic" : "other";
}

/** The message without its greeting and sign-off, for sentence lengths. */
function bodyOf(text: string, options: TextOptions): string {
  let lines = text.trim().split("\n");
  const greeting = parseGreeting(text);
  if (greeting !== null) {
    const first = lines[0] ?? "";
    const end = greeting.named ? greeting.nameEnd : (greeting.word?.length ?? 0);
    let rest = first.slice(end);
    if (greeting.collective !== null) {
      rest = rest.replace(/^\s*,?\s*/u, "").slice(greeting.collective.length);
    }
    rest = rest.replace(/^\s*([,!.:]+|—|–|-)?\s*/u, "");
    lines = rest === "" ? lines.slice(1) : [rest, ...lines.slice(1)];
  }
  const signOff = parseSignOff(text, options);
  if (signOff !== null) {
    const drop = signOff.name === "next-line" ? 2 : 1;
    let removed = 0;
    while (lines.length > 0 && removed < drop) {
      if (lines.pop()!.trim() !== "") removed += 1;
    }
  }
  return lines.join("\n");
}

/** Counts the habits of one register's samples. Same input, same result. */
export function measure(
  samples: ReadonlyArray<Pick<WritingSample, "text">>,
  register: WritingStyleRegister,
  options: TextOptions = {},
): WritingStyleStats {
  const texts = samples.map((sample) => sample.text);
  const n = texts.length;
  const share = (predicate: (text: string) => boolean) =>
    n === 0 ? 0 : round(texts.filter(predicate).length / n);
  const perMessage = (pattern: RegExp) =>
    n === 0 ? 0 : round(texts.reduce((sum, text) => sum + count(text, pattern), 0) / n);
  const sentenceWords = texts.flatMap((text) =>
    bodyOf(text, options)
      .split(/[.!?…]+(?=\s|$)|\n+/u)
      .map(countWords)
      .filter((words) => words > 0),
  );
  const emoji = new Map<string, number>();
  for (const text of texts) {
    for (const found of text.match(EMOJI) ?? []) emoji.set(found, (emoji.get(found) ?? 0) + 1);
  }
  let contracted = 0;
  let expanded = 0;
  for (const text of texts) {
    for (const [short, long] of CONTRACTION_PAIRS) {
      contracted += count(text, short);
      expanded += count(text, long);
    }
  }
  const scriptCounts = { latin: 0, cyrillic: 0, other: 0 };
  let scripted = 0;
  for (const text of texts) {
    const script = scriptOf(text);
    if (script === null) continue;
    scriptCounts[script] += 1;
    scripted += 1;
  }
  const scriptShare = (value: number) => (scripted === 0 ? 0 : round(value / scripted));
  return {
    register,
    count: n,
    wordsMedian: median(texts.map(countWords)),
    wordsP90: percentile(texts.map(countWords), 0.9),
    sentenceWordsMedian: median(sentenceWords),
    greetings: shares(texts.map((text) => greetingForm(parseGreeting(text)))),
    signOffs: shares(texts.map((text) => signOffForm(parseSignOff(text, options)))),
    lowercaseStartShare: share((text) => /^\P{L}*\p{Ll}/u.test(text)),
    exclamationShare: share((text) => text.includes("!")),
    questionShare: share((text) => text.includes("?")),
    exclamationsPerMessage: perMessage(/!/gu),
    questionsPerMessage: perMessage(/\?/gu),
    emDashShare: share((text) => text.includes("—")),
    enDashShare: share((text) => text.includes("–")),
    ellipsisShare: share((text) => /…|\.\.\./u.test(text)),
    semicolonShare: share((text) => text.includes(";")),
    emojiPerMessage: perMessage(EMOJI),
    emojiShare: share((text) => count(text, EMOJI) > 0),
    topEmoji: [...emoji.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 3)
      .map(([found]) => found),
    contractionRate:
      contracted + expanded === 0 ? null : round(contracted / (contracted + expanded)),
    bulletShare: share((text) => /^\s*([-*•‣◦]|\d{1,2}[.)])\s+\S/mu.test(text)),
    oneLineShare: share(
      (text) => text.split("\n").filter((line) => line.trim() !== "").length === 1,
    ),
    scripts: {
      latin: scriptShare(scriptCounts.latin),
      cyrillic: scriptShare(scriptCounts.cyrillic),
      other: scriptShare(scriptCounts.other),
    },
  };
}

// --- Rendering -----------------------------------------------------------------

/** A share in words a drafting agent can apply: "never", "about 1 in 4 messages". */
function rateWords(value: number, noun = "messages"): string {
  if (value <= 0) return "never";
  if (value >= 0.95) return `almost every ${noun === "messages" ? "message" : noun}`;
  if (value >= 0.45) return `about ${Math.round(value * 10)} in 10 ${noun}`;
  return `about 1 in ${Math.max(2, Math.round(1 / value))} ${noun}`;
}

const formList = (forms: ReadonlyArray<FormShare>, total: number) =>
  forms
    .slice(0, 3)
    .map((entry) =>
      entry.form === "nothing"
        ? `nothing (${entry.count} of ${total})`
        : `"${entry.form}" (${entry.count} of ${total})`,
    )
    .join(", ");

/**
 * The guide for one register: a few short lines of measured habits, at most
 * `WRITING_STYLE_GUIDE_MAX_CHARS`. It holds no words from the messages
 * beyond greeting and sign-off forms and emoji.
 */
export function renderGuide(stats: WritingStyleStats, register: WritingStyleRegister): string {
  const kind = register === "email" ? "email" : "chat message";
  const n = stats.count;
  const lines: Array<string> = [];
  lines.push(
    n < 5
      ? `Based on only ${n} ${register === "email" ? "sent emails" : "chat messages"}, so treat it as a rough guide.`
      : `Learned from ${n} ${register === "email" ? "sent emails" : "chat messages"}.`,
  );
  lines.push(
    `Length: usually about ${stats.wordsMedian} words, rarely over ${stats.wordsP90}.` +
      (stats.oneLineShare >= 0.3 ? ` One line only in ${rateWords(stats.oneLineShare)}.` : ""),
  );
  if (stats.sentenceWordsMedian > 0) {
    lines.push(`Sentences: usually about ${stats.sentenceWordsMedian} words.`);
  }
  lines.push(`Opens with: ${formList(stats.greetings, n)}.`);
  lines.push(
    `Closes with: ${formList(stats.signOffs, n)}.` +
      (stats.signOffs.some((entry) => entry.form.includes(" / "))
        ? ' "/" marks a line break.'
        : ""),
  );
  lines.push(
    stats.lowercaseStartShare > 0
      ? `Starts with a lowercase letter in ${rateWords(stats.lowercaseStartShare)}.`
      : "Starts with a capital letter.",
  );
  lines.push(
    stats.exclamationShare > 0
      ? `Exclamation marks: in ${rateWords(stats.exclamationShare)}.`
      : "No exclamation marks.",
  );
  lines.push(
    stats.questionShare > 0 ? `Questions: in ${rateWords(stats.questionShare)}.` : "No questions.",
  );
  const punctuation = [
    ["em dashes", stats.emDashShare],
    ["en dashes", stats.enDashShare],
    ["ellipses", stats.ellipsisShare],
    ["semicolons", stats.semicolonShare],
  ] as const;
  const unused = punctuation.filter(([, value]) => value === 0).map(([name]) => name);
  const used = punctuation
    .filter(([, value]) => value > 0)
    .map(([name, value]) => `${name} in ${rateWords(value)}`);
  lines.push(
    `Punctuation: ${[...(unused.length > 0 ? [`no ${unused.join(", no ")}`] : []), ...used].join("; ")}.`,
  );
  lines.push(
    stats.emojiShare > 0
      ? `Emoji: in ${rateWords(stats.emojiShare)}, most often ${stats.topEmoji.join(" ")}.`
      : "No emoji.",
  );
  if (stats.contractionRate !== null) {
    lines.push(
      `Contractions (don't, I'm): ${
        stats.contractionRate >= 0.9
          ? "almost always"
          : stats.contractionRate >= 0.6
            ? "usually"
            : stats.contractionRate >= 0.4
              ? "about half the time"
              : stats.contractionRate > 0
                ? "rarely"
                : "never"
      }.`,
    );
  }
  lines.push(
    stats.bulletShare > 0
      ? `Bullet lists: in ${rateWords(stats.bulletShare)}.`
      : "No bullet lists.",
  );
  const scripts = [
    ["Latin", stats.scripts.latin],
    ["Cyrillic", stats.scripts.cyrillic],
    ["other", stats.scripts.other],
  ] as const;
  const written = scripts.filter(([, value]) => value > 0);
  if (written.length > 1) {
    lines.push(
      `Script: ${written.map(([name, value]) => `${name} in ${rateWords(value)}`).join(", ")}; answer in the language of the request.`,
    );
  } else if (written.length === 1 && written[0]![0] !== "Latin") {
    lines.push(`Script: ${written[0]![0]}.`);
  }
  lines.push(`Write each ${kind} plainer rather than stronger than these habits.`);
  // Belt and braces: nothing that looks like an address or a link ever leaves here.
  const safe = lines.map((line) =>
    line.replace(EMAIL, "[email]").replace(URL, "[link]").replace(/\s+/gu, " ").trim(),
  );
  while (safe.join("\n").length > WRITING_STYLE_GUIDE_MAX_CHARS && safe.length > 1) {
    safe.splice(safe.length - 2, 1);
  }
  return safe.join("\n").slice(0, WRITING_STYLE_GUIDE_MAX_CHARS);
}

// --- Examples -------------------------------------------------------------------

/** A short stable id for an example's text (FNV-1a, two seeds). */
export function exampleId(text: string): string {
  const hash = (seed: number) => {
    let value = seed >>> 0;
    for (let index = 0; index < text.length; index += 1) {
      value ^= text.charCodeAt(index);
      value = Math.imul(value, 0x01000193) >>> 0;
    }
    return value.toString(16).padStart(8, "0");
  };
  return `ex-${hash(0x811c9dc5)}${hash(0x01234567)}`;
}

const tokensOf = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}[\]]+/u)
      .filter((token) => token.length > 0),
  );

function nearDuplicate(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size === 0 || b.size === 0) return a.size === b.size;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return shared / (a.size + b.size - shared) >= 0.8;
}

const bucketOf = (words: number) => (words <= 25 ? 0 : words <= 80 ? 1 : 2);

/**
 * Up to `max` sanitized examples chosen for variety: one per length bucket
 * first, then new greeting forms, then new recipients or threads, skipping
 * near-duplicates. The most typical comes last.
 */
export function pickExamples(
  samples: ReadonlyArray<WritingSample>,
  max: number,
  options: TextOptions = {},
): ReadonlyArray<WritingStyleExample> {
  const wordsMedian = median(samples.map((sample) => countWords(sample.text)));
  const greetings = shares(samples.map((sample) => greetingForm(parseGreeting(sample.text))));
  const greetingShare = new Map(
    greetings.map((entry) => [entry.form, entry.count / Math.max(1, samples.length)]),
  );
  const candidates = samples
    .map((sample) => {
      const text = sanitizeExample(sample.text, options);
      const words = countWords(sample.text);
      const greeting = greetingForm(parseGreeting(sample.text));
      const typicality =
        Math.abs(Math.log((words + 1) / (wordsMedian + 1))) +
        (1 - (greetingShare.get(greeting) ?? 0));
      return {
        id: exampleId(text),
        text,
        words,
        bucket: bucketOf(words),
        greeting,
        place: sample.thread ?? sample.recipient ?? null,
        tokens: tokensOf(text),
        typicality,
        order: sample.id,
      };
    })
    .filter((candidate) => countWords(candidate.text) >= 4)
    .sort((a, b) => a.typicality - b.typicality || a.order.localeCompare(b.order));

  type Candidate = (typeof candidates)[number];
  const chosen: Array<Candidate> = [];
  const take = (candidate: Candidate) => {
    if (chosen.length >= max) return;
    if (
      chosen.some(
        (other) => other.id === candidate.id || nearDuplicate(other.tokens, candidate.tokens),
      )
    ) {
      return;
    }
    chosen.push(candidate);
  };
  const usedPlace = (candidate: Candidate) =>
    candidate.place !== null && chosen.some((other) => other.place === candidate.place);
  for (const bucket of [0, 1, 2]) {
    const first = candidates.find((candidate) => candidate.bucket === bucket);
    if (first !== undefined) take(first);
  }
  for (const candidate of candidates) {
    if (!chosen.some((other) => other.greeting === candidate.greeting) && !usedPlace(candidate)) {
      take(candidate);
    }
  }
  for (const candidate of candidates) if (!usedPlace(candidate)) take(candidate);
  for (const candidate of candidates) take(candidate);
  return chosen
    .sort((a, b) => b.typicality - a.typicality || b.order.localeCompare(a.order))
    .map((candidate) => ({ id: candidate.id, text: candidate.text }));
}
