import { LIVE_AGENT_NAME } from "./names.ts";

/** Matches MIN_INTERFACE_FONT_SIZE / MAX_INTERFACE_FONT_SIZE / DEFAULT_INTERFACE_FONT_SIZE in contracts/settings. */
export const JARVIS_FONT_SIZE_MIN = 12;
export const JARVIS_FONT_SIZE_MAX = 20;
export const JARVIS_FONT_SIZE_DEFAULT = 16;
export const JARVIS_FONT_SIZE_STEP = 1;

export const APPEARANCE_SETTINGS_PATH = "Settings > App > Appearance > Typography";
export const JARVIS_SETTINGS_PATH = "Settings > Persi Jarvis";

export type JarvisFontDirection = "bigger" | "smaller" | "reset";
export type JarvisZoomDirection = "in" | "out" | "reset";

export type JarvisAssistantIntent =
  | { readonly kind: "window_info" }
  | { readonly kind: "font_how_to"; readonly direction: "bigger" | "smaller" | "general" }
  | {
      readonly kind: "font_change";
      readonly action: JarvisFontDirection;
      /**
       * True for context-dependent bare phrases like "make it bigger" or "make it smaller"
       * that do not explicitly name font/text. Callers require clear Persi context (for
       * example the in-app Persi Jarvis modal, Persi focused/shared, or a prior font question).
       */
      readonly bare: boolean;
    }
  | { readonly kind: "font_set"; readonly size: number }
  | { readonly kind: "zoom_change"; readonly direction: JarvisZoomDirection }
  | { readonly kind: "open_appearance" }
  | { readonly kind: "open_jarvis_settings" };

export interface JarvisWindowContext {
  readonly appVersion?: string | null;
  readonly projectTitle?: string | null;
  readonly machine?: string | null;
  readonly viewLabel?: string | null;
  readonly fontSizeInterface?: number | null;
  readonly jarvisModel?: string | null;
  readonly jarvisSpeed?: string | null;
  readonly jarvisProviderLabel?: string | null;
  readonly isMac?: boolean;
  readonly canRunProjectWork?: boolean;
}

export type JarvisFontTransition =
  | {
      readonly status: "changed";
      readonly previous: number;
      readonly next: number;
      readonly reason: JarvisFontDirection | "set";
    }
  | { readonly status: "at_max"; readonly current: number }
  | { readonly status: "at_min"; readonly current: number }
  | { readonly status: "unchanged"; readonly current: number }
  | {
      readonly status: "out_of_range";
      readonly requested: number;
      readonly current: number;
    };

function isQuotedOrWrapped(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 2) return false;
  const first = trimmed[0];
  const last = trimmed[trimmed.length - 1];
  return (
    (first === '"' && last === '"') ||
    (first === "'" && last === "'") ||
    (first === "`" && last === "`") ||
    (first === "“" && last === "”") ||
    (first === "‘" && last === "’")
  );
}

function normalizeUtterance(raw: string): {
  readonly words: string;
  readonly isQuestion: boolean;
} | null {
  if (typeof raw !== "string" || raw.length > 240 || /[\r\n]/.test(raw)) return null;
  if (isQuotedOrWrapped(raw)) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const isQuestion = /\?\s*$/.test(trimmed);
  const words = trimmed
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, " ")
    .replace(/^(?:hey |hi |ok |okay )?(?:persi )?jarvis[,: ]+/, "")
    .replace(/^(?:hey |hi )?persi[,: ]+/, "")
    .replace(/^please /, "")
    .replace(/[.!?]+$/, "")
    .replace(/,? please$/, "")
    .trim();
  if (!words) return null;
  return { words, isQuestion };
}

/**
 * Classifies a whole final utterance into a grounded local Persi Jarvis intent, or null when
 * the request should be treated as general/project work or external planning.
 *
 * Safety invariants:
 * - Multiline prompts and quoted strings return null.
 * - Questions (trailing "?" or "how do I / can I / could you / should I / would you") never
 *   return a mutating intent (`font_change`, `font_set`, `zoom_change`, `open_*`).
 * - Compound requests mentioning project files or additional tasks return null.
 */
export function parseJarvisAssistantIntent(text: string): JarvisAssistantIntent | null {
  const normalized = normalizeUtterance(text);
  if (!normalized) return null;
  const { words, isQuestion } = normalized;

  // 1. Window / screen / app version questions (read-only)
  if (
    /^(?:what(?: is|'s) (?:this|the) (?:window|screen|view|page|tab|panel|app)|what (?:window|screen|view|page|app) is this|where am i|what am i looking at|what(?: is|'s) (?:open|shown|showing)(?: here| right now)?|what(?: is|'s) (?:persi(?:'s)?|the app(?:'s)?|this app(?:'s)?) version|what version(?: of persi)? is this|which version(?: of persi)? is (?:this|running))$/.test(
      words,
    )
  ) {
    return { kind: "window_info" };
  }

  // 2. Manual how-to questions about font size or zoom (strictly read-only; never mutate)
  const howToFontBigger =
    /^(?:how (?:do|can) (?:i|you)|where (?:do|can) (?:i|you)|can i|could i|what(?:'s| is) the way to) (?:make (?:the )?(?:font|text|interface|ui|letters?)(?: size)? (?:bigger|larger)|increase (?:the )?(?:font|text|interface)(?: size)?|enlarge (?:the )?(?:font|text)|zoom in)(?: in persi| here)?$/.test(
      words,
    );
  if (howToFontBigger) {
    return { kind: "font_how_to", direction: "bigger" };
  }
  const howToFontSmaller =
    /^(?:how (?:do|can) (?:i|you)|where (?:do|can) (?:i|you)|can i|could i|what(?:'s| is) the way to) (?:make (?:the )?(?:font|text|interface|ui|letters?)(?: size)? smaller|decrease (?:the )?(?:font|text|interface)(?: size)?|shrink (?:the )?(?:font|text)|zoom out)(?: in persi| here)?$/.test(
      words,
    );
  if (howToFontSmaller) {
    return { kind: "font_how_to", direction: "smaller" };
  }
  const howToFontGeneral =
    /^(?:(?:how (?:do|can) (?:i|you)|where (?:do|can) (?:i|you)|can i) (?:change|adjust|resize|reset|set) (?:the )?(?:(?:interface|ui|app) )?(?:font|text|interface)(?: size)?|(?:what(?: is|'s)|where(?: is|'s)) (?:the )?(?:(?:interface|ui|app) )?(?:font|text) size(?: setting)?)(?: in persi| here)?$/.test(
      words,
    );
  if (howToFontGeneral) {
    return { kind: "font_how_to", direction: "general" };
  }

  // Questions never mutate settings or trigger navigation commands.
  if (
    isQuestion ||
    /^(?:can|could|would|should|do|does|did|is|are|will|may|might|how|what|where|why|when)\b/.test(
      words,
    )
  ) {
    return null;
  }

  // 3. Explicit settings navigation commands
  if (
    /^(?:open|show)(?: me)? (?:persi(?:'s)? )?(?:appearance|typography|font|fonts|text size)(?: settings| preferences)?(?: in persi)?$/.test(
      words,
    )
  ) {
    return { kind: "open_appearance" };
  }
  if (
    /^(?:open|show)(?: me)? (?:your|(?:persi )?jarvis(?:'s)?) (?:settings|preferences)(?: in persi)?$/.test(
      words,
    )
  ) {
    return { kind: "open_jarvis_settings" };
  }

  // 4. Explicit set interface font size to a number (e.g., "set font size to 18px")
  const explicitSet =
    /^(?:set|change)(?: the| persi(?:'s)?)? (?:interface )?(?:font|text) size to (\d{1,3})(?:\s*px)?(?: in persi| here)?$/.exec(
      words,
    );
  if (explicitSet) {
    const size = Number(explicitSet[1]);
    if (Number.isInteger(size)) {
      return { kind: "font_set", size };
    }
  }

  // 5. Explicit font size bigger / smaller / reset commands
  if (
    /^(?:(?:make|turn)(?: the| persi(?:'s)?)? (?:interface )?(?:font|text)(?: size)? (?:bigger|larger|a bit bigger|a little bigger|up)|(?:increase|bump(?: up)?|raise|enlarge)(?: the| persi(?:'s)?)? (?:interface )?(?:font|text)(?: size)?|(?:bigger|larger) (?:font|text)(?: size)?|(?:font|text)(?: size)? (?:bigger|larger|up))(?: in persi| here)?$/.test(
      words,
    )
  ) {
    return { kind: "font_change", action: "bigger", bare: false };
  }
  if (
    /^(?:(?:make|turn)(?: the| persi(?:'s)?)? (?:interface )?(?:font|text)(?: size)? (?:smaller|a bit smaller|a little smaller|down)|(?:decrease|reduce|lower|shrink)(?: the| persi(?:'s)?)? (?:interface )?(?:font|text)(?: size)?|smaller (?:font|text)(?: size)?|(?:font|text)(?: size)? (?:smaller|down))(?: in persi| here)?$/.test(
      words,
    )
  ) {
    return { kind: "font_change", action: "smaller", bare: false };
  }
  if (
    /^(?:reset(?: the| persi(?:'s)?)? (?:interface )?(?:font|text)(?: size)?(?: to default)?|(?:restore|use) (?:the )?default (?:interface )?(?:font|text)(?: size)?)(?: in persi| here)?$/.test(
      words,
    )
  ) {
    return { kind: "font_change", action: "reset", bare: false };
  }

  // 6. Bare context-dependent size commands ("make it bigger" / "make it smaller")
  if (
    /^(?:make it (?:bigger|larger|a bit bigger|a little bigger)|(?:a bit |a little )?(?:bigger|larger))(?: here| in persi)?$/.test(
      words,
    )
  ) {
    return { kind: "font_change", action: "bigger", bare: true };
  }
  if (
    /^(?:make it (?:smaller|a bit smaller|a little smaller)|(?:a bit |a little )?smaller)(?: here| in persi)?$/.test(
      words,
    )
  ) {
    return { kind: "font_change", action: "smaller", bare: true };
  }

  // 7. Explicit window zoom commands
  if (/^zoom in(?: on persi| here)?$/.test(words)) {
    return { kind: "zoom_change", direction: "in" };
  }
  if (/^zoom out(?: on persi| here)?$/.test(words)) {
    return { kind: "zoom_change", direction: "out" };
  }
  if (/^(?:reset zoom|actual size|zoom (?:reset|to 100%?))(?: in persi| here)?$/.test(words)) {
    return { kind: "zoom_change", direction: "reset" };
  }

  return null;
}

export function isMutatingAssistantIntent(intent: JarvisAssistantIntent): boolean {
  return (
    intent.kind === "font_change" || intent.kind === "font_set" || intent.kind === "zoom_change"
  );
}

export function isNavigationAssistantIntent(intent: JarvisAssistantIntent): boolean {
  return intent.kind === "open_appearance" || intent.kind === "open_jarvis_settings";
}

export function computeFontSizeTransition(
  current: number,
  intent:
    | {
        readonly kind: "font_change";
        readonly action: JarvisFontDirection;
        readonly bare?: boolean;
      }
    | { readonly kind: "font_set"; readonly size: number },
): JarvisFontTransition {
  const safeCurrent = Number.isInteger(current)
    ? Math.min(JARVIS_FONT_SIZE_MAX, Math.max(JARVIS_FONT_SIZE_MIN, current))
    : JARVIS_FONT_SIZE_DEFAULT;

  if (intent.kind === "font_set") {
    if (
      !Number.isInteger(intent.size) ||
      intent.size < JARVIS_FONT_SIZE_MIN ||
      intent.size > JARVIS_FONT_SIZE_MAX
    ) {
      return { status: "out_of_range", requested: intent.size, current: safeCurrent };
    }
    if (intent.size === safeCurrent) {
      return { status: "unchanged", current: safeCurrent };
    }
    return { status: "changed", previous: safeCurrent, next: intent.size, reason: "set" };
  }

  if (intent.action === "reset") {
    if (safeCurrent === JARVIS_FONT_SIZE_DEFAULT) {
      return { status: "unchanged", current: safeCurrent };
    }
    return {
      status: "changed",
      previous: safeCurrent,
      next: JARVIS_FONT_SIZE_DEFAULT,
      reason: "reset",
    };
  }

  if (intent.action === "bigger") {
    if (safeCurrent >= JARVIS_FONT_SIZE_MAX) {
      return { status: "at_max", current: safeCurrent };
    }
    return {
      status: "changed",
      previous: safeCurrent,
      next: Math.min(JARVIS_FONT_SIZE_MAX, safeCurrent + JARVIS_FONT_SIZE_STEP),
      reason: "bigger",
    };
  }

  if (safeCurrent <= JARVIS_FONT_SIZE_MIN) {
    return { status: "at_min", current: safeCurrent };
  }
  return {
    status: "changed",
    previous: safeCurrent,
    next: Math.max(JARVIS_FONT_SIZE_MIN, safeCurrent - JARVIS_FONT_SIZE_STEP),
    reason: "smaller",
  };
}

function zoomShortcutSet(isMac: boolean): {
  readonly zoomIn: string;
  readonly zoomOut: string;
  readonly actualSize: string;
} {
  const mod = isMac ? "Cmd" : "Ctrl";
  return {
    zoomIn: `${mod}+=`,
    zoomOut: `${mod}+-`,
    actualSize: `${mod}+0`,
  };
}

export function formatWindowContextReply(context: JarvisWindowContext): string {
  const version =
    context.appVersion && context.appVersion !== "0.0.0" ? ` v${context.appVersion}` : "";
  const parts: string[] = [];

  const locationBits: string[] = [];
  if (context.projectTitle?.trim()) {
    locationBits.push(`project ${context.projectTitle.trim()}`);
  }
  if (context.machine?.trim()) {
    locationBits.push(`on ${context.machine.trim()}`);
  }
  const view = context.viewLabel?.trim();
  if (locationBits.length > 0 && view) {
    parts.push(`This is Persi${version}, showing ${locationBits.join(" ")} (${view}).`);
  } else if (locationBits.length > 0) {
    parts.push(`This is Persi${version}, showing ${locationBits.join(" ")}.`);
  } else if (view) {
    parts.push(`This is Persi${version} (${view}).`);
  } else {
    parts.push(`This is Persi${version}.`);
  }

  const settingBits: string[] = [];
  if (typeof context.fontSizeInterface === "number") {
    settingBits.push(`Interface font size is ${context.fontSizeInterface}px`);
  }
  if (context.jarvisModel?.trim()) {
    const modelBits = [context.jarvisModel.trim()];
    if (context.jarvisSpeed?.trim()) modelBits.push(`at ${context.jarvisSpeed.trim()}`);
    if (context.jarvisProviderLabel?.trim())
      modelBits.push(`on ${context.jarvisProviderLabel.trim()}`);
    settingBits.push(`${LIVE_AGENT_NAME} uses ${modelBits.join(" ")}`);
  }
  if (settingBits.length > 0) {
    parts.push(`${settingBits.join(". ")}.`);
  }

  if (context.canRunProjectWork === false) {
    parts.push(
      `Here in ${LIVE_AGENT_NAME}, you can ask about this window, read how-to steps, or change Persi settings like interface font size without opening a project thread.`,
    );
  } else {
    parts.push(
      `Here in ${LIVE_AGENT_NAME}, I answer questions about this window and change Persi settings right away without opening a project thread. Ask for code or project work when you want an approval-required project thread.`,
    );
  }

  return parts.join(" ");
}

export function formatFontHowToReply(context: {
  readonly fontSizeInterface?: number | null;
  readonly isMac?: boolean;
  readonly direction?: "bigger" | "smaller" | "general";
}): string {
  const keys = zoomShortcutSet(context.isMac ?? true);
  const currentNote =
    typeof context.fontSizeInterface === "number"
      ? ` (currently ${context.fontSizeInterface}px; range ${JARVIS_FONT_SIZE_MIN}-${JARVIS_FONT_SIZE_MAX}px, default ${JARVIS_FONT_SIZE_DEFAULT}px)`
      : ` (range ${JARVIS_FONT_SIZE_MIN}-${JARVIS_FONT_SIZE_MAX}px, default ${JARVIS_FONT_SIZE_DEFAULT}px)`;
  const actionVerb =
    context.direction === "smaller"
      ? "decrease"
      : context.direction === "bigger"
        ? "increase"
        : "adjust";
  const followUp =
    context.direction === "smaller"
      ? 'Say "make it smaller" if you want me to change it now.'
      : 'Say "make it bigger" if you want me to change it now.';

  return [
    `Open ${APPEARANCE_SETTINGS_PATH} and ${actionVerb} Interface font size${currentNote}. Prompt, Code, and Terminal font sizes are in the same section.`,
    `To zoom the whole window instead, use View > Zoom In (${keys.zoomIn}), View > Zoom Out (${keys.zoomOut}), or View > Actual Size (${keys.actualSize}).`,
    followUp,
  ].join(" ");
}

export function formatFontChangeConfirmation(input: {
  readonly transition: JarvisFontTransition;
  readonly effectiveSize?: number | null;
  readonly isMac?: boolean;
}): { readonly text: string; readonly changed: boolean; readonly failed: boolean } {
  const keys = zoomShortcutSet(input.isMac ?? true);
  const { transition } = input;
  if (transition.status === "out_of_range") {
    return {
      text: `Interface font size supports ${JARVIS_FONT_SIZE_MIN}px to ${JARVIS_FONT_SIZE_MAX}px (currently ${transition.current}px). I left it unchanged.`,
      changed: false,
      failed: true,
    };
  }
  if (transition.status === "at_max") {
    return {
      text: `Interface font size is already at its maximum (${transition.current}px in ${APPEARANCE_SETTINGS_PATH}). You can still zoom the window with View > Zoom In (${keys.zoomIn}).`,
      changed: false,
      failed: false,
    };
  }
  if (transition.status === "at_min") {
    return {
      text: `Interface font size is already at its minimum (${transition.current}px in ${APPEARANCE_SETTINGS_PATH}). You can still zoom out with View > Zoom Out (${keys.zoomOut}).`,
      changed: false,
      failed: false,
    };
  }
  if (transition.status === "unchanged") {
    return {
      text: `Interface font size is already ${transition.current}px (${APPEARANCE_SETTINGS_PATH}).`,
      changed: false,
      failed: false,
    };
  }
  if (input.effectiveSize === null) {
    return {
      text: `I couldn't confirm the font size change after saving. Check ${APPEARANCE_SETTINGS_PATH}.`,
      changed: false,
      failed: true,
    };
  }
  const effective = input.effectiveSize ?? transition.next;
  if (effective !== transition.next) {
    return {
      text: `I couldn't confirm the font size change (effective value is ${effective}px). Check ${APPEARANCE_SETTINGS_PATH}.`,
      changed: false,
      failed: true,
    };
  }
  const verb =
    transition.reason === "reset"
      ? "Reset"
      : transition.reason === "set"
        ? "Set"
        : effective > transition.previous
          ? "Increased"
          : "Decreased";
  return {
    text: `${verb} Persi's interface font size from ${transition.previous}px to ${effective}px (${APPEARANCE_SETTINGS_PATH}).`,
    changed: true,
    failed: false,
  };
}

export function formatZoomHowToReply(isMac = true): string {
  const keys = zoomShortcutSet(isMac);
  return `Use View > Zoom In (${keys.zoomIn}), View > Zoom Out (${keys.zoomOut}), or View > Actual Size (${keys.actualSize}). To change Persi's saved text size instead, say "make the font bigger" or "make the font smaller".`;
}

/** Screen guidance stays in the conversation. Local commands take precedence. */
export function parseJarvisGuideRequest(raw: string): "explicit" | "context" | "next" | null {
  const line = normalizeUtterance(raw);
  if (!line || parseJarvisAssistantIntent(raw)) return null;
  const words = line.words
    .replace(/^(?:can|could|would) you (?:please )?/, "")
    .replace(/^open and show me /, "show me ");
  if (/^(?:next|(?:show me )?(?:the )?next step|show me the next one)$/.test(words)) return "next";
  if (
    /^(?:(?:where(?: exactly)?(?:,? and what to enter)?|what (?:do i|to) enter)[?!. ]+)?(?:just )?(?:show me(?: how| where| that| it)?|walk me through it|open (?:it|that) and (?:show me|demonstrate(?: it)?)|point (?:it|that) out)$/.test(
      words,
    )
  )
    return "context";
  // Whole requests only. In particular, "show me the diff" remains ordinary project work.
  if (
    /\b(?:not|never|don't|without|instead|then|and|submit|pay|buy|example|test|diff|code|password|passcode|secret|token|card|payment|checkout)\b|["“”`]/.test(
      words,
    )
  )
    return null;
  return /^(?:show me (?:where (?:to |i (?:can |should )?)?(?:click|tap|type|enter|paste|find)|what to enter)|(?:show me|highlight|point (?:at|to)) (?:[\w .-]{1,60} )?(?:button|field|control|tab|on (?:my |the )?screen)|guide me on screen)(?: [\w .-]{1,100})?$/.test(
    words,
  )
    ? "explicit"
    : null;
}
