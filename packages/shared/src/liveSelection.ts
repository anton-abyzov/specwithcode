/** A single suggestion. The desktop owns target identities, consent and actions. */
export const LIVE_SELECTION_PATH = "/api/desktop/live-selection";
export const LIVE_SELECTION_MAX_BYTES = 8192;
export const LIVE_SELECTION_TIMEOUT_MS = 2000;
export const LIVE_ENGINES = ["typesafe", "openrouter", "openai", "ollama"] as const;
export type LiveEngine = (typeof LIVE_ENGINES)[number];
export interface LiveSelection {
  readonly engine: LiveEngine;
  readonly request: string;
  readonly controls: readonly { readonly id: string; readonly name: string }[];
}

// Canonical public names only. Never accept arbitrary screen text as an option.
const labels = new Set([
  "0",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "plus",
  "minus",
  "multiply",
  "divide",
  "equals",
  "percent",
  "decimal",
  "change sign",
  "clear",
  "all clear",
  "delete",
  "zoom in",
  "zoom out",
  "actual size",
  "fit to window",
  "rotate left",
  "rotate right",
  "show sidebar",
  "hide sidebar",
  "sidebar",
  "thumbnails",
  "show markup toolbar",
  "hide markup toolbar",
  "highlight",
  "previous page",
  "next page",
  "print",
  "back",
  "forward",
  "reload",
  "home",
  "extensions",
  "chrome menu",
  "next",
  "previous",
  "search",
  "find",
  "today",
  "day",
  "week",
  "month",
  "year",
  "play",
  "pause",
  "mute",
  "unmute",
  "list view",
  "icon view",
  "column view",
  "gallery view",
  "view",
  "help",
]);

export function liveRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function parseLiveSelection(value: unknown): LiveSelection | null {
  if (!liveRecord(value) || Object.keys(value).length !== 3) return null;
  const { engine, request, controls } = value;
  const provider = LIVE_ENGINES.find((x) => x === engine);
  if (
    !provider ||
    typeof request !== "string" ||
    !request.trim() ||
    request !== request.trim() ||
    new TextEncoder().encode(request).length > 256 ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(request) ||
    !Array.isArray(controls) ||
    controls.length === 0 ||
    controls.length > 64
  )
    return null;
  const names = new Set<string>(),
    ids = new Set<string>();
  const options: { id: string; name: string }[] = [];
  for (const item of controls as unknown[]) {
    if (!liveRecord(item) || Object.keys(item).length !== 2) return null;
    const { id, name } = item;
    if (
      typeof id !== "string" ||
      !/^[0-9A-F]{12}$/.test(id) ||
      ids.has(id) ||
      typeof name !== "string" ||
      !labels.has(name) ||
      names.has(name)
    )
      return null;
    ids.add(id);
    names.add(name);
    options.push({ id, name });
  }
  return { engine: provider, request, controls: options };
}

export function offeredID(query: LiveSelection, id: unknown): string | null {
  return typeof id === "string" && query.controls.some((item) => item.id === id) ? id : null;
}

/** A confidence number alone cannot prove an answer belongs to this question. */
export function supportedChoice(
  query: LiveSelection,
  choice: unknown,
  confidence: unknown,
  probabilities: unknown,
): string | null {
  const id = offeredID(query, choice);
  if (
    !id ||
    !liveRecord(probabilities) ||
    typeof confidence !== "number" ||
    !Number.isFinite(confidence) ||
    confidence < 0.8 ||
    confidence > 1 ||
    Object.keys(probabilities).length !== query.controls.length + 1
  )
    return null;
  let total = 0;
  for (const key of ["none", ...query.controls.map((x) => x.id)]) {
    const p = probabilities[key];
    if (
      !Object.hasOwn(probabilities, key) ||
      typeof p !== "number" ||
      !Number.isFinite(p) ||
      p < 0 ||
      p > 1 ||
      (key === id && p < 0.8)
    )
      return null;
    total += p;
  }
  return Math.abs(total - 1) <= 0.001 ? id : null;
}
