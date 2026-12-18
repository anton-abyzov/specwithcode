/** Window questions are settled on this Mac. No title or model-generated text can select a window. */
import { compactName, spokenName } from "@specweave-studio/shared/liveAgent/appNames";
import {
  namesFrontApp,
  type windowRequest,
} from "@specweave-studio/shared/liveAgent/instantCommands";
import {
  isDeniedApp,
  isDeniedAppName,
  isTerminalApp,
} from "@specweave-studio/shared/liveAgent/safetyRules";
import type {
  ObserveFrame,
  WindowAction,
  WindowTarget,
} from "@specweave-studio/shared/liveAgent/protocol";
import type { FollowUpTarget } from "./liveAgentFollowUp.ts";

type Resize = NonNullable<ReturnType<typeof windowRequest>>;
type Pick = WindowTarget | "reply";
export interface WindowQuestion {
  readonly ticket: number;
  readonly at: number;
  readonly action: WindowAction;
  readonly options: readonly Pick[];
}

export const WINDOW_CHANGED =
  "The window changed or the question expired. I left the windows as they were.";
export const NO_WINDOW = "I couldn’t find a window to change. Try opening an app by name.";
const isBar = (text: string) =>
  /^(?:the |your )?(?:persi (?:jarvis )?|jarvis )?(?:input |command |typing )?bar[.!]*$/i.test(
    text.trim(),
  );
export const showBar = (text: string) =>
  /^(?:please )?(?:show|open|find|bring back) (?:me )?(?:the |your )?(?:persi (?:jarvis )?|jarvis )?(?:input |command |typing )?bar[.!]*$/i.test(
    text.trim(),
  );

const safe = ({ app, windowId }: WindowTarget) =>
  app.pid > 0 &&
  windowId > 0 &&
  app.bundleId !== "" &&
  !!spokenName(app.name) &&
  !isDeniedAppName(app.name) &&
  !isDeniedApp(app.bundleId) &&
  !isTerminalApp(app.bundleId);

export function sameTarget(target: WindowTarget, look: ObserveFrame): boolean {
  return (
    safe(target) &&
    !look.focusOnOtherDisplay &&
    look.yieldedFrom === undefined &&
    !look.focused?.isSecure &&
    look.app.pid === target.app.pid &&
    look.app.bundleId === target.app.bundleId &&
    look.window?.id === target.windowId
  );
}

/** The front app, or (behind Persi) the newest still-proven window. Offer at most two apps and
 * one visible answer. No reliable application identity means no action, even if a name matches. */
export function proposeWindow(
  request: Resize,
  listing: {
    readonly windows: readonly WindowTarget[];
    readonly persi: boolean;
    readonly reply: boolean;
  },
  recent: FollowUpTarget | null,
): { options: Pick[]; ask: boolean } {
  const { persi, reply, windows } = listing;
  if (
    windows.some((entry) => !safe(entry)) ||
    new Set(windows.map((w) => w.windowId)).size !== windows.length
  )
    return { options: [], ask: false };
  const confirmed = windows.find(
    (entry) =>
      recent &&
      entry.windowId === recent.windowId &&
      entry.app.pid === recent.pid &&
      entry.app.bundleId === recent.bundleId,
  );
  if (request.name) {
    const matching = windows.filter((entry) => namesFrontApp(request.name!, entry.app));
    const match = matching.length === 1 ? matching[0] : undefined;
    return {
      options: match ? [match] : [],
      ask: !!match?.more && match !== confirmed && (persi || match !== windows[0]),
    };
  }
  const first = windows[0];
  if (!persi && (!first || request.front)) return { options: first ? [first] : [], ask: false };
  const best = persi ? (confirmed ?? first) : first;
  const options: Pick[] = best ? [best] : [];
  const alternative = persi ? windows.find((entry) => entry !== best) : confirmed;
  if (alternative && alternative !== best) {
    if (best && compactName(alternative.app.name) === compactName(best.app.name))
      return { options: [], ask: false };
    options.push(alternative);
  }
  if (reply && (request.action === "bigger" || request.action === "smaller")) options.push("reply");
  return { options, ask: options.length > 1 || !!(persi && best?.more && best !== confirmed) };
}

export function askWindow(options: readonly Pick[]): string {
  const names = options.map((item) =>
    item === "reply"
      ? "my text reply"
      : item.more
        ? "the front " + spokenName(item.app.name) + " window"
        : spokenName(item.app.name),
  );
  return (
    "Do you mean " +
    names[0] +
    "? Say yes" +
    (names.length > 1 ? ", or choose " + names.slice(1).join(" or ") : " or cancel") +
    "."
  );
}

export function answerWindow(
  text: string,
  options: readonly Pick[],
): Pick | "bar" | "ambiguous" | "cancel" | null {
  const phrase = text
    .toLowerCase()
    .trim()
    .replace(/[.!]+$/, "")
    .replace(/(?:,? please)$/, "");
  if (/^(no|neither|never mind|cancel|none of (?:them|those))$/.test(phrase)) return "cancel";
  if (isBar(phrase)) return "bar";
  if (/^(yes|yeah|that one|yes,? that one)$/.test(phrase)) return options[0] ?? "ambiguous";
  const picked = phrase
    .replace(/^(?:i (?:mean|meant) )?(?:the |your |my )?(?:front )?/, "")
    .replace(/ (?:one|window)$/, "");
  const number = [
    ["first", "1", "one"],
    ["second", "2", "two"],
    ["third", "3", "three"],
  ].findIndex((set) => set.includes(picked));
  if (number >= 0) return options[number] ?? "ambiguous";
  if (picked === "other") return options.length === 2 ? options[1]! : "ambiguous";
  if (/^(?:(?:jarvis|persi jarvis) )?(?:text(?: reply)?|reply|response|answer)$/.test(picked))
    return options.includes("reply") ? "reply" : "ambiguous";
  if (/\b(?:or|and|but|not|instead|both)\b/.test(phrase) || /[?,;]/.test(phrase))
    return "ambiguous";
  const matches = options.filter((item) => item !== "reply" && namesFrontApp(picked, item.app));
  if (matches.length === 1) return matches[0]!;
  // A different, complete request is handled normally. A fragment, a tie or a mixed answer
  // expires here. Never give a model a candidate list or ask it to resolve a fragment.
  if (
    matches.length ||
    options.some((o) => o !== "reply" && compactName(phrase).includes(compactName(o.app.name)))
  )
    return "ambiguous";
  return /^(?:open|close|go|find|tell|show|write|make|type|press|click|scroll|maximize|full screen|fill|put|switch|start|launch|what|when|where|how|why|who)\b/.test(
    phrase,
  )
    ? null
    : "ambiguous";
}
