/**
 * Questions this Mac answers at once, with no screenshot and no model: whether it hears you, the
 * time, the date, plain arithmetic, a few unit conversions and the name of the app in front. Only a whole question in
 * one of these forms matches; anything that asks to act, or that needs the screen, returns null
 * and goes on as before. The arithmetic is a small parser over numbers and operator words, never
 * `eval`.
 */

export type QuickKind = "hearing" | "clock" | "date" | "math" | "convert" | "frontApp";

export interface QuickAnswer {
  readonly kind: QuickKind;
  /** One short sentence for the panel and the voice. Empty for `frontApp`: see `frontAppAnswer`. */
  readonly text: string;
}

const COURTESY =
  /^(?:(?:hey|ok(?:ay)?|so|um+|uh+)[, ]+)*(?:persi[, ]+)?(?:(?:please|can you|could you|would you)\s+)?(?:(?:tell me|let me know)\s+)?/i;
const TRAILING = /(?:[, ]+(?:please|persi|right now|now))*[\s.!?]*$/i;

function plain(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .replace(COURTESY, "")
    .replace(TRAILING, "")
    .trim();
}

// "Can you" is courtesy and "now" is trailing, so `plain` leaves "hear me" of "can you hear me
// now?". Whole phrases only: "hear me out on this email" is a request, not a mic check.
const HEARING =
  /^(?:(?:do you )?hear me|is the (?:mic|microphone) (?:working|on)|are you (?:there|listening))$/i;
/** The mic check's answer for speech: the wording the setup voice check uses. */
export const HEARING_TEXT = "Yes, I can hear you.";
/** The same question typed: typed words say nothing about the microphone. */
export const HEARING_TYPED_TEXT = "Yes, I'm here.";
/** A typed question about the microphone has no answer here: nothing was heard. */
export const asksAboutMic = (text: string) => /\bmic(?:rophone)?\b/i.test(text);
const CLOCK =
  /^(?:what(?:'s| is) the (?:current )?time|what time is it|what(?:'s| is) the time now|the time|current time|time|what time do we have|do you know what time it is|do you have the time)$/i;
const DATE =
  /^(?:what(?:'s| is) (?:the date|today's date|the date today|today)|what date is (?:it|today)|what day is (?:it|today)|which day is (?:it|today)|what(?:'s| is) the day today|what day of the week is it|today's date|the date)(?: today)?$/i;
const FRONT_APP =
  /^(?:(?:what|which) (?:app|application|program) (?:is (?:this|that|it|open|in front|in the front|on top|active|focused|frontmost)|am i (?:in|using|on)|is in front|is on screen|is on the screen)|what(?:'s| is) the (?:front|frontmost|active|current) (?:app|application))$/i;

/** The time or date in words, on this Mac's clock and in its time zone. */
function clockText(now: Date): string {
  const time = now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return `It's ${time}.`;
}
function dateText(now: Date): string {
  const day = now.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  return `Today is ${day}.`;
}

// Arithmetic ----------------------------------------------------------------------------------

const MATH_LEAD =
  /^(?:what(?:'s| is)|whats|calculate|compute|how much is|what does|what do|work out|solve)\s+/i;
const WORDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bmultiplied by\b|\btimes\b|\bx\b|×/gi, " * "],
  [/\bdivided by\b|\bover\b|÷/gi, " / "],
  [/\bplus\b|\badded to\b/gi, " + "],
  [/\bminus\b|\bless\b/gi, " - "],
  [/\bto the power of\b|\bto the\b|\braised to\b/gi, " ^ "],
  [/\bsquared\b/gi, " ^ 2 "],
  [/\bcubed\b/gi, " ^ 3 "],
  [/\bpercent of\b|% of\b/gi, " %of "],
  [/\bsquare root of\b|\bthe square root of\b|√/gi, " sqrt "],
];

type Tok = { t: "n"; v: number } | { t: "op"; v: string };

function tokens(expr: string): Tok[] | null {
  let s = ` ${expr.toLowerCase()} `;
  for (const [re, sym] of WORDS) s = s.replace(re, sym);
  s = s.replace(/\b(?:equal|equals|make|makes|be)\b/g, " ").replace(/\bthe\b/g, " ");
  const out: Tok[] = [];
  const re = /\s*(?:(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)|(%of|sqrt|[-+*/^()%]))/y;
  let at = 0;
  while (at < s.length) {
    if (/^\s*$/.test(s.slice(at))) break;
    re.lastIndex = at;
    const m = re.exec(s);
    if (!m) return null;
    at = re.lastIndex;
    if (m[1] !== undefined) out.push({ t: "n", v: Number(m[1].replace(/,/g, "")) });
    else out.push({ t: "op", v: m[2]! });
  }
  return out.length > 0 ? out : null;
}

/** expr := term (('+'|'-') term)*; term := unary (('*'|'/') unary)*; unary := '-' unary | power. */
function evaluate(toks: Tok[]): number | null {
  let i = 0;
  const peek = () => toks[i];
  const op = (v: string) => {
    const k = toks[i];
    if (k && k.t === "op" && k.v === v) {
      i++;
      return true;
    }
    return false;
  };
  function primary(): number | null {
    const k = peek();
    if (!k) return null;
    if (k.t === "n") {
      i++;
      // "15% of 80" and "15 %of 80"; a lone "15%" is 0.15.
      if (op("%of")) {
        const of = unary();
        return of === null ? null : (k.v / 100) * of;
      }
      if (op("%")) {
        if (op("%of")) return null;
        return k.v / 100;
      }
      return k.v;
    }
    if (op("sqrt")) {
      const v = unary();
      return v === null || v < 0 ? null : Math.sqrt(v);
    }
    if (op("(")) {
      const v = expr();
      return v !== null && op(")") ? v : null;
    }
    return null;
  }
  function power(): number | null {
    const base = primary();
    if (base === null) return null;
    if (op("^")) {
      const exp = unary();
      return exp === null || Math.abs(exp) > 64 ? null : base ** exp;
    }
    return base;
  }
  function unary(): number | null {
    if (op("-")) {
      const v = unary();
      return v === null ? null : -v;
    }
    if (op("+")) return unary();
    return power();
  }
  function term(): number | null {
    let v = unary();
    while (v !== null) {
      if (op("*")) {
        const r = unary();
        v = r === null ? null : v * r;
      } else if (op("/")) {
        const r = unary();
        v = r === null || r === 0 ? null : v / r;
      } else break;
    }
    return v;
  }
  function expr(): number | null {
    let v = term();
    while (v !== null) {
      if (op("+")) {
        const r = term();
        v = r === null ? null : v + r;
      } else if (op("-")) {
        const r = term();
        v = r === null ? null : v - r;
      } else break;
    }
    return v;
  }
  const v = expr();
  return v !== null && i === toks.length && Number.isFinite(v) ? v : null;
}

/** A number as a person says it: grouped thousands, at most 4 decimals, no trailing zeros. */
export function spokenNumber(v: number): string {
  const rounded = Math.round(v * 10_000) / 10_000;
  return rounded.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

function math(s: string): string | null {
  const lead = MATH_LEAD.exec(s);
  const body = lead ? s.slice(lead[0].length) : s;
  // Without a question word, only a bare expression with an operator counts ("12 * 7").
  if (!lead && !/^[\d.,\s()+\-*/^%×÷]+$/.test(body)) return null;
  const toks = tokens(body);
  if (!toks || !toks.some((k) => k.t === "op") || toks.filter((k) => k.t === "n").length === 0)
    return null;
  const v = evaluate(toks);
  if (v === null) return null;
  const said = body.replace(/\s+/g, " ").trim();
  return `${said} is ${spokenNumber(v)}.`;
}

// Units ---------------------------------------------------------------------------------------

interface Unit {
  readonly names: readonly string[];
  readonly shown: string;
  readonly kind: "length" | "mass" | "temp";
  /** Factor to the base unit (meters, kilograms); temperatures convert by formula. */
  readonly factor: number;
}
const UNITS: readonly Unit[] = [
  { names: ["mile", "miles", "mi"], shown: "miles", kind: "length", factor: 1609.344 },
  {
    names: ["kilometer", "kilometers", "kilometre", "kilometres", "km", "kms"],
    shown: "kilometers",
    kind: "length",
    factor: 1000,
  },
  {
    names: ["meter", "meters", "metre", "metres", "m"],
    shown: "meters",
    kind: "length",
    factor: 1,
  },
  { names: ["foot", "feet", "ft"], shown: "feet", kind: "length", factor: 0.3048 },
  { names: ["inch", "inches", "in"], shown: "inches", kind: "length", factor: 0.0254 },
  {
    names: ["centimeter", "centimeters", "centimetre", "centimetres", "cm"],
    shown: "centimeters",
    kind: "length",
    factor: 0.01,
  },
  { names: ["yard", "yards", "yd"], shown: "yards", kind: "length", factor: 0.9144 },
  { names: ["pound", "pounds", "lb", "lbs"], shown: "pounds", kind: "mass", factor: 0.45359237 },
  {
    names: ["kilogram", "kilograms", "kg", "kgs", "kilo", "kilos"],
    shown: "kilograms",
    kind: "mass",
    factor: 1,
  },
  { names: ["ounce", "ounces", "oz"], shown: "ounces", kind: "mass", factor: 0.028349523125 },
  { names: ["gram", "grams", "g"], shown: "grams", kind: "mass", factor: 0.001 },
  {
    names: ["fahrenheit", "f", "degrees fahrenheit"],
    shown: "degrees Fahrenheit",
    kind: "temp",
    factor: 0,
  },
  {
    names: ["celsius", "c", "degrees celsius", "centigrade"],
    shown: "degrees Celsius",
    kind: "temp",
    factor: 0,
  },
];
const unitOf = (name: string): Unit | null => {
  const n = name
    .toLowerCase()
    .replace(/^degrees? /, "")
    .trim();
  return UNITS.find((u) => u.names.includes(n)) ?? null;
};

function convert(s: string): string | null {
  const m =
    /^(?:convert |what(?:'s| is) |how much is |how many \S+(?: \S+)? (?:is|are|in) )?(-?\d+(?:\.\d+)?) ((?:degrees )?[a-z]+)(?: (?:to|in|into) ((?:degrees )?[a-z]+))?$/i.exec(
      s,
    ) ?? null;
  const many =
    /^how many ((?:degrees )?[a-z]+) (?:is|are|in) (-?\d+(?:\.\d+)?) ((?:degrees )?[a-z]+)$/i.exec(
      s,
    );
  let value: number, from: Unit | null, to: Unit | null;
  if (many) {
    value = Number(many[2]);
    from = unitOf(many[3]!);
    to = unitOf(many[1]!);
  } else if (m && m[3]) {
    value = Number(m[1]);
    from = unitOf(m[2]!);
    to = unitOf(m[3]);
  } else return null;
  if (!from || !to || from === to || from.kind !== to.kind) return null;
  let out: number;
  if (from.kind === "temp")
    out = from.shown.includes("Fahrenheit") ? ((value - 32) * 5) / 9 : (value * 9) / 5 + 32;
  else out = (value * from.factor) / to.factor;
  const shown = Math.abs(out) >= 100 ? Math.round(out * 10) / 10 : Math.round(out * 100) / 100;
  return `${spokenNumber(value)} ${value === 1 && from.shown.endsWith("s") ? from.shown.slice(0, -1) : from.shown} is about ${spokenNumber(shown)} ${to.shown}.`;
}

// Entry points --------------------------------------------------------------------------------

/**
 * The answer for a question this Mac can answer alone, or null. `frontApp` asks for the app's
 * name, which the caller reads from a look without elements and fills in with `frontAppAnswer`.
 */
export function quickAnswer(text: string, now: Date): QuickAnswer | null {
  if (typeof text !== "string" || text.length > 200 || /[\r\n]/.test(text)) return null;
  const s = plain(text);
  if (!s) return null;
  if (HEARING.test(s)) return { kind: "hearing", text: HEARING_TEXT };
  if (CLOCK.test(s)) return { kind: "clock", text: clockText(now) };
  if (DATE.test(s)) return { kind: "date", text: dateText(now) };
  if (FRONT_APP.test(s)) return { kind: "frontApp", text: "" };
  const units = convert(s);
  if (units) return { kind: "convert", text: units };
  const sum = math(s);
  if (sum) return { kind: "math", text: sum };
  return null;
}

/** The sentence for the app in front, from its name as the helper read it. */
export function frontAppAnswer(name: string): string {
  const shown = name.replace(/\s+/g, " ").trim().slice(0, 60);
  return shown ? `${shown} is in front.` : "I can't tell which app is in front right now.";
}
