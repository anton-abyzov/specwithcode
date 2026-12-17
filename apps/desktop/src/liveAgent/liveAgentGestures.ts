/**
 * Desktop rules for the t83 gestures (contract sections 3, 6.1 and 7): which lines this Mac may
 * be told about, where a drawing request can draw, what a drag or a drawing passes over, and how
 * the `place` lines of one turn become one `place` command with bundle ids this Mac chose. All of
 * it is pure; the loop does the I/O.
 */
import { matchApp, spokenName, type AppEntry } from "@specweave-studio/shared/liveAgent/appNames";
import { formatPlace, type PlaceAsk } from "@specweave-studio/shared/liveAgent/commandLines";
import { LIVE_AGENT_MAX_PLACE } from "@specweave-studio/shared/liveAgent/limits";
import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import {
  LIVE_AGENT_MAX_DRAWING_APPS,
  LIVE_AGENT_TURN_GESTURES,
  type AgentCommand,
  type LiveAgentCapability,
  type LiveAgentTurnGesture,
  type MouseButton,
  type ScreenElement,
} from "@specweave-studio/shared/liveAgent/protocol";
import { strokesBox } from "@specweave-studio/shared/liveAgent/strokes";
import { checkPlacement, type PlaceTarget } from "@specweave-studio/shared/liveAgent/windowSlots";

export type Box = {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
};
type Pt = { readonly x: number; readonly y: number };

/** The t83 lines the planner may be told about: exactly what the helper's hello listed. */
export function turnGestures(can: (capability: LiveAgentCapability) => boolean) {
  return LIVE_AGENT_TURN_GESTURES.filter((gesture) => can(gesture));
}

/** A request to draw, paint, sketch or write by hand. Writing on the overlay is not one. */
const DRAWING_REQUEST =
  /\b(?:draw(?:ing|s)?|paint(?:ing|s)?|sketch(?:es|ing)?|doodle|scribble|handwrite|(?:write|sign) [^.?!]*\bby hand)\b/i;

export function isDrawingRequest(text: string): boolean {
  return DRAWING_REQUEST.test(text);
}

/** Drawing apps by bundle id, in the order the planner should try them. */
const DRAWING_BUNDLE_IDS: readonly string[] = [
  "org.krita",
  "com.pixelmatorteam.pixelmator.x",
  "com.seriflabs.affinitydesigner2",
  "com.seriflabs.affinityphoto2",
  "com.seriflabs.affinitydesigner",
  "com.seriflabs.affinityphoto",
  "com.adobe.Photoshop",
  "com.adobe.illustrator",
  "com.adobe.Fresco",
  "com.tophatch.concepts",
  "com.soggywaffles.paintbrush",
  "org.inkscape.Inkscape",
  "org.gimp.gimp-2.10",
  "com.bohemiancoding.sketch3",
  "com.figma.Desktop",
  "com.autodesk.SketchBook",
];

/** Freeform and Preview are the fallbacks the prompt names itself. */
const FALLBACK_BUNDLE_IDS: ReadonlySet<string> = new Set([
  "com.apple.freeform",
  "com.apple.preview",
]);

const DRAWING_NAME =
  /\b(?:paint|paintbrush|draw|drawing|sketch|sketchbook|krita|pixelmator|inkscape|gimp|photoshop|illustrator|fresco|concepts|procreate)\b/i;

/**
 * Installed drawing apps, running ones first, then the known order, then any other app whose name
 * says it draws. Names only, bounded; the context marks them as untrusted.
 */
export function drawingApps(index: readonly AppEntry[]): string[] {
  const known = (entry: AppEntry) => DRAWING_BUNDLE_IDS.indexOf(entry.bundleId);
  const picked = index.filter(
    (entry) =>
      !FALLBACK_BUNDLE_IDS.has(entry.bundleId.toLowerCase()) &&
      entry.names.length > 0 &&
      (known(entry) !== -1 || entry.names.some((name) => DRAWING_NAME.test(name))),
  );
  picked.sort((a, b) => {
    if (a.running !== b.running) return a.running ? -1 : 1;
    const ka = known(a) === -1 ? DRAWING_BUNDLE_IDS.length : known(a);
    const kb = known(b) === -1 ? DRAWING_BUNDLE_IDS.length : known(b);
    return ka - kb;
  });
  const names: string[] = [];
  for (const entry of picked) {
    const name = spokenName(entry.names[0]!)
      .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
      .trim()
      .slice(0, 80);
    if (name && !names.includes(name)) names.push(name);
    if (names.length >= LIVE_AGENT_MAX_DRAWING_APPS) break;
  }
  return names;
}

// ---------------------------------------------------------------------------------------------
// Geometry

export const within = (p: Pt, box: Box) =>
  p.x >= box.x && p.y >= box.y && p.x < box.x + box.w && p.y < box.y + box.h;

const meets = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Every point a drag passes: its start, its via points and its end. */
export function dragPoints(command: Extract<AgentCommand, { verb: "drag" }>): Pt[] {
  return [{ x: command.x1, y: command.y1 }, ...command.via, { x: command.x2, y: command.y2 }];
}

/** The box a drag or a drawing covers, at least one pixel on each side. */
export function gestureBox(command: Extract<AgentCommand, { verb: "drag" | "draw" }>): Box {
  if (command.verb === "draw") {
    const box = strokesBox(command.strokes);
    return { x: box.x, y: box.y, w: Math.max(1, box.w), h: Math.max(1, box.h) };
  }
  const points = dragPoints(command);
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(1, Math.max(...xs) - x), h: Math.max(1, Math.max(...ys) - y) };
}

/** Listed elements a drawing's box meets. */
export function elementsMeeting(elements: readonly ScreenElement[], box: Box): ScreenElement[] {
  return elements.filter((element) => meets(element, box));
}

/** Listed elements under any of the points. */
export function elementsAlong(elements: readonly ScreenElement[], points: readonly Pt[]) {
  return elements.filter((element) => points.some((p) => within(p, element)));
}

/** The mouse button a gesture holds down while it runs, or null. */
export function gestureButton(command: AgentCommand): MouseButton | null {
  if (command.verb === "drag") return command.button;
  if (command.verb === "draw") return "left";
  return null;
}

/**
 * The notice when the helper went away or could not let go during a drag or a drawing (t83, 5.2):
 * it names the mouse button, so the person knows one click lets go of it. Null for no button.
 */
export function heldButtonsText(buttons: readonly MouseButton[]): string | null {
  if (buttons.length === 0) return null;
  if (buttons.length === 1)
    return `${LIVE_AGENT_NAME} stopped, but the ${buttons[0]!} mouse button it pressed may still be held. Click it once to let go.`;
  const names = `${buttons.slice(0, -1).join(", ")} and ${buttons.at(-1)!}`;
  return `${LIVE_AGENT_NAME} stopped, but the ${names} mouse buttons it pressed may still be held. Click each once to let go.`;
}

/** File managers: a drag there moves files, so the drop is read with `hitTest` too. */
export const FILE_MANAGERS: ReadonlySet<string> = new Set([
  "com.apple.finder",
  "com.cocoatech.pathfinder",
  "com.binarynights.forklift",
  "com.binarynights.forklift-site",
]);

// ---------------------------------------------------------------------------------------------
// Window places

export type PlaceResolution =
  | {
      readonly kind: "run";
      readonly command: Extract<AgentCommand, { verb: "place" }>;
      /** The place lines as written, one per window, for the history. */
      readonly canonical: string;
    }
  | {
      readonly kind: "refuse";
      /** A machine code for the log and the history. */
      readonly reason: "layout_not_running" | "layout_ambiguous" | "layout_overlap" | "not_place";
      /** One plain sentence: said to the person for a spoken place, fed back to the planner. */
      readonly text: string;
      /**
       * For a tie: the asks with the apps found so far pinned, the ask that tied and the open
       * apps it fits, so a spoken answer ("the second one") can finish the same places.
       */
      readonly choice?: {
        readonly place: readonly PlaceAsk[];
        readonly step: number;
        readonly entries: readonly AppEntry[];
      };
    };

/**
 * The `place` lines of one turn as one command (contract 3.6): each app name is found among the
 * running apps only, by `matchApp`'s tiers, and the set is checked whole. A tie or an app that is
 * not running moves nothing. `index` is null when this Mac has no app index.
 */
export function resolvePlace(
  asks: readonly PlaceAsk[],
  index: readonly AppEntry[] | null,
  front: { readonly name: string; readonly bundleId: string },
): PlaceResolution {
  if (asks.length === 0 || asks.length > LIVE_AGENT_MAX_PLACE)
    return {
      kind: "refuse",
      reason: "layout_overlap",
      text: `I can place at most ${LIVE_AGENT_MAX_PLACE} windows at once.`,
    };
  const running = index?.filter((entry) => entry.running) ?? null;
  const targets: PlaceTarget[] = [];
  for (const [step, ask] of asks.entries()) {
    const said = ask.app.trim();
    const name = spokenName(said);
    let bundleId: string | null = null;
    if (ask.chosen !== undefined) {
      // Picked by the person after a question: still one of the open apps, or nothing moves.
      if (ask.chosen === front.bundleId || running?.some((entry) => entry.bundleId === ask.chosen))
        bundleId = ask.chosen;
      else
        return {
          kind: "refuse",
          reason: "layout_not_running",
          text: `${name} is not running. Open it first.`,
        };
    } else if (said.toLowerCase() === front.name.trim().toLowerCase()) bundleId = front.bundleId;
    else if (running === null)
      return {
        kind: "refuse",
        reason: "not_place",
        text: "This Mac cannot find windows by app name yet.",
      };
    else {
      const match = matchApp(said, running);
      if (match.kind === "choose")
        return {
          kind: "refuse",
          reason: "layout_ambiguous",
          text: `More than one open app fits ${name}: ${match.entries
            .map((entry) => spokenName(entry.names[0] ?? entry.bundleId))
            .join(" and ")}. Say which one.`,
          choice: {
            place: asks.map((item, i) =>
              i < step ? { ...item, chosen: targets[i]!.bundleId } : item,
            ),
            step,
            entries: match.entries,
          },
        };
      if (match.kind === "none")
        return {
          kind: "refuse",
          reason: "layout_not_running",
          text: `${name} is not running. Open it first.`,
        };
      bundleId = match.entry.bundleId;
    }
    targets.push({ bundleId, title: ask.title, slot: ask.slot, display: ask.display });
  }
  const why = checkPlacement(targets);
  if (why !== null)
    return { kind: "refuse", reason: "layout_overlap", text: `Those places do not fit: ${why}.` };
  return {
    kind: "run",
    command: { verb: "place", targets },
    canonical: asks.map(formatPlace).join("; "),
  };
}
