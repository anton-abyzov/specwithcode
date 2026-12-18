/** Window questions are settled on this Mac. No title or model-generated text can select a window. */
import { APP_ALIASES, compactName, spokenName } from "@specweave-studio/shared/liveAgent/appNames";
import {
  namesFrontApp,
  type windowRequest,
} from "@specweave-studio/shared/liveAgent/instantCommands";
import {
  isDeniedApp,
  isDeniedAppName,
  isTerminalApp,
} from "@specweave-studio/shared/liveAgent/safetyRules";
import { isInputCard, type InputCard } from "@specweave-studio/shared/liveAgent/protocol";
import type {
  ObserveFrame,
  WindowAction,
  WindowTarget,
} from "@specweave-studio/shared/liveAgent/protocol";
import type { FollowUpTarget } from "./liveAgentFollowUp.ts";

/** Intersect the CSS card with the owning window after zoom. A fully clipped card
 * cannot identify a display. The bar should still open on the pointer's display. */
export function visibleTutorialCard(
  card: InputCard,
  bounds: { x: number; y: number; width: number; height: number },
  zoom: number,
): InputCard | true {
  const { x, y, width, height } = bounds;
  const left = Math.max(0, Math.floor(card.x * zoom));
  const top = Math.max(0, Math.floor(card.y * zoom));
  const right = Math.min(width, Math.ceil((card.x + card.w) * zoom));
  const bottom = Math.min(height, Math.ceil((card.y + card.h) * zoom));
  const visible = { x: x + left, y: y + top, w: right - left, h: bottom - top };
  return isInputCard(visible) ? visible : true;
}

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
  if (
    reply &&
    (!request.front || best) &&
    (request.action === "bigger" || request.action === "smaller")
  )
    options.push("reply");
  return {
    options,
    ask:
      options[0] === "reply" || options.length > 1 || !!(persi && best?.more && best !== confirmed),
  };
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

/** The native helper forwards explicit adjustments during a question so that
 * selectWindow can restore the answer that preceded the question. */
export function replyResize(text: string): "bigger" | "smaller" | null {
  // The same courtesy and punctuation answerWindow accepts, so a "reply" answer keeps its direction.
  const phrase = text
    .trim()
    .replace(/[.!]+$/, "")
    .replace(/[,.!]? please$/i, "")
    .replace(/[.!]+$/, "");
  const result =
    /^(?:please,? )?make (?:the |my |your )?(?:text )?(?:reply|answer|response)(?: window)? (larger|bigger|smaller)$/i.exec(
      phrase,
    );
  return result ? (result[1]!.toLowerCase() === "smaller" ? "smaller" : "bigger") : null;
}

export function answerWindow(
  text: string,
  options: readonly Pick[],
  expiredName?: (compact: string) => boolean,
): Pick | "bar" | "ambiguous" | "cancel" | null {
  const phrase = text
    .toLowerCase()
    .trim()
    .replace(/[.!]+$/, "")
    .replace(/(?:,? please)$/, "");
  if (/^(no|neither|never mind|cancel|none of (?:them|those))$/.test(phrase)) return "cancel";
  if (isBar(phrase)) return "bar";
  if (replyResize(phrase)) return options.includes("reply") ? "reply" : "ambiguous";
  if (/^(yes|yeah|that one|(?:yes|yeah),? that one)$/.test(phrase))
    return options[0] ?? "ambiguous";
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
  // Match only whole answers. A question or clause that starts as an answer cannot
  // append an action. Conjunctions in an independent new instruction are ordinary text.
  const matches = options.filter((item) => item !== "reply" && namesFrontApp(picked, item.app));
  const mixed = /\b(?:or|and|but|not|instead|both)\b|[?,;]/.test(phrase);
  if (matches.length) return matches.length === 1 && !mixed ? matches[0]! : "ambiguous";
  if (
    /^(?:yes|yeah|no|neither|both|that one|not|i mean|i meant|instead|none|either)\b/.test(
      phrase,
    ) ||
    /^(?:first|second|third|fourth|fifth|last|other|next|one|two|three|four|five|\d+)(?:$|[,?;]| (?:one|option|app|window|or|and|but|instead)\b)/.test(
      picked,
    ) ||
    /^(?:(?:text )?(?:reply|response|answer)|(?:input |command )?bar|cancel)(?:$|[,?;]| (?:or|and|but|instead)\b)/.test(
      picked,
    )
  )
    return "ambiguous";
  const lead = picked.split(/\s+(?:or|and|but|not|instead|then|please)\b|[,?;]/, 1)[0]!;
  if (
    options.some((o) => o !== "reply" && namesFrontApp(lead, o.app)) ||
    expiredName?.(compactName(lead)) ||
    Object.hasOwn(APP_ALIASES, compactName(lead)) ||
    /^the .+ window$/.test(phrase)
  )
    return "ambiguous";
  return null;
}
