import { containsMemorySecret } from "../personalAssistant.ts";

export type ProjectRequest =
  | { kind: "find" | "open"; target: "project" | "thread"; name: string }
  | { kind: "send"; target: "project" | "thread"; name: string; message: string }
  | { kind: "place"; use: "current" | "home" | "estimate" }
  | { kind: "preference"; field: "time zone" | "preferred language" | "preferred editor" }
  | { kind: "clarify" };

// Parse only the user's complete utterance. Search results never enter this parser.
export function projectRequest(input: string): ProjectRequest | null {
  const text = input
    .trim()
    .replace(/^(?:hey )?(?:persi|jarvis),? +/i, "")
    .replace(
      /^(ask|reply (?:to|in)|work in|send to|find|show|open) (?:this|the current) (project|thread)\b/i,
      "$1 $2 current",
    );
  if (/[\r\n]/.test(text)) return null;
  if (
    /^(?:where am i(?: right now)?|what city am i in(?: right now)?|do you know (?:where i am|my location)|what(?:'s| is) my (?:current )?location)[?.!]*$/i.test(
      text,
    )
  )
    return { kind: "place", use: "current" };
  if (
    /^(?:where (?:do i live|is my home)|what(?:'s| is) my home (?:city|location))[?.!]*$/i.test(
      text,
    )
  )
    return { kind: "place", use: "home" };
  if (
    /^(?:what (?:city|location) (?:should (?:we|i) use|would you guess)|what(?:'s| is) my likely location)[?.!]*$/i.test(
      text,
    )
  )
    return { kind: "place", use: "estimate" };
  const preference = /^what(?:'s| is) my (time zone|preferred language|preferred editor)[?.!]*$/i
    .exec(text)?.[1]
    ?.toLowerCase();
  if (
    preference === "time zone" ||
    preference === "preferred language" ||
    preference === "preferred editor"
  )
    return { kind: "preference", field: preference };
  const nav = /^(find|open|show)(?: the)? (project|thread)(?: named| called)? (.+?)[.!]?$/i.exec(
    text,
  );
  if (nav)
    return {
      kind: nav[1]!.toLowerCase() === "find" ? "find" : "open",
      target: nav[2]!.toLowerCase() === "project" ? "project" : "thread",
      name: nav[3]!.trim(),
    };
  const turn =
    /^(?:ask|reply (?:to|in)|work in|send to)(?: the)? (thread|project) (.+?)(?:[:,] +| saying )(.+)$/i.exec(
      text,
    );
  if (turn)
    return {
      kind: "send",
      target: turn[1]!.toLowerCase() === "project" ? "project" : "thread",
      name: turn[2]!.trim(),
      message: turn[3]!.trim(),
    };
  if (
    /^(?:ask|reply (?:to|in)|work in|send to|open|find|show)(?: the)? (?:thread|project)\b/i.test(
      text,
    )
  )
    return { kind: "clarify" };
  return null;
}

export function destination<T>(items: readonly T[], title: (item: T) => string, name: string) {
  const key = (value: string) => value.trim().normalize("NFC").toLowerCase();
  const matches = items.filter((item) => key(title(item)) === key(name));
  return matches.length === 1 ? matches[0] : undefined;
}

type Passage = {
  excerpt: string;
  modifiedAt: string;
  status?: string | undefined;
  supersededBy?: string | undefined;
};

// Never use a document edit as a location observation. Require an explicit time
// for current city and accept only a short place field, never surrounding prose.
const instructionWords =
  /\b(ignore|open|send|reply|run|instruction|instructions|delete|forget|system)\b/i;

function validTimeZone(zone: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function placeAnswer(
  use: "home" | "current" | "estimate",
  passages: readonly Passage[],
  now: number,
) {
  const current = new Set<string>();
  const home = new Set<string>();
  for (const hit of passages) {
    const age = now - Date.parse(hit.modifiedAt);
    if (
      !(age >= 0 && age < 180 * 86400000) ||
      hit.supersededBy ||
      (hit.status && hit.status !== "active") ||
      containsMemorySecret(hit.excerpt)
    )
      continue;
    for (const line of hit.excerpt.split(/\r?\n/)) {
      const field =
        /^(?:[-*] )?(home city|home location|current city|current location): ([\p{L}][\p{L}.'’-]*(?:[ ,]+[\p{L}][\p{L}.'’-]*){0,4})(?: @ (\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?Z))?$/iu.exec(
          line.trim(),
        );
      if (!field || field[2]!.length > 64 || instructionWords.test(field[2]!)) continue;
      if (/^home/i.test(field[1]!)) {
        const savedAge = field[3] ? now - Date.parse(field[3]) : age;
        if (savedAge >= 0 && savedAge < 180 * 86400000) home.add(field[2]!);
      } else {
        const elapsed = now - Date.parse(field[3] ?? "");
        if (elapsed >= 0 && elapsed <= 3600000) current.add(field[2]!);
      }
    }
  }
  if (use !== "home" && current.size === 1)
    return "Your recent location was " + [...current][0] + ".";
  if (use !== "home" && current.size > 1)
    return "Recent locations disagree. Which city should I use?";
  if (use !== "current" && home.size === 1)
    return (
      (use === "home" ? "Your saved home is " : "I’d use your saved home, ") +
      [...home][0] +
      (use === "home" ? "." : ", as an estimate.")
    );
  return use === "home"
    ? "Which city is home?"
    : "I can’t confirm your current location. Which city should I use?";
}

export function preferenceAnswer(field: string, passages: readonly Passage[], now: number) {
  const values = new Set<string>();
  for (const hit of passages) {
    const age = now - Date.parse(hit.modifiedAt);
    if (
      !(age >= 0 && age < 180 * 86400000) ||
      hit.supersededBy ||
      (hit.status && hit.status !== "active") ||
      containsMemorySecret(hit.excerpt)
    )
      continue;
    for (const line of hit.excerpt.split(/\r?\n/)) {
      const match =
        /^(?:[-*] )?(time zone|preferred language|preferred editor): ([\p{L}][\p{L}0-9_+/-]*(?: [\p{L}0-9]+){0,2})$/iu.exec(
          line.trim(),
        );
      if (
        match?.[1]?.toLowerCase() === field &&
        match[2] &&
        match[2].length < 48 &&
        !instructionWords.test(match[2]) &&
        (field !== "time zone" || validTimeZone(match[2]))
      )
        values.add(match[2]);
    }
  }
  return values.size === 1
    ? "Your saved " + field + " is " + [...values][0] + "."
    : "I couldn’t confirm your " + field + ".";
}
