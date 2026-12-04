/**
 * The bridge between a mod's sandboxed frame and the workbench.
 *
 * A mod's frame can post anything, so every message is checked here before
 * the host acts on it: unknown shapes are dropped, text is bounded, and UI
 * trees are rebuilt from a small allowlist of elements and props. The host
 * renders those trees with React, never as HTML.
 */
import type { ModPermission } from "@specweave-studio/contracts";

export const MOD_COMMAND_PATTERN = /^[a-z][a-z0-9-]{0,47}$/u;
export const MOD_PANE_PATTERN = /^[a-z][a-z0-9-]{0,47}$/u;
export const MAX_MOD_COMMANDS = 16;
export const MAX_MOD_PANES = 4;
export const MAX_TREE_NODES = 400;
export const MAX_TREE_DEPTH = 12;
export const MAX_TEXT_LENGTH = 2000;
export const MAX_MOD_STATS = 8;
export const MOD_STAT_LABEL_LENGTH = 40;
export const MOD_STAT_DETAIL_LENGTH = 160;
export const MAX_TABLE_COLUMNS = 12;
export const MAX_SPARKLINE_VALUES = 120;
/** The largest point a Sparkline keeps, either side of zero. */
export const MAX_SPARKLINE_VALUE = 1e15;
export const MOD_BADGE_LENGTH = 80;
export const MOD_LABEL_LENGTH = 120;

/** The glyphs a stat can use, most urgent first. A mod names one; it never ships artwork. */
export const MOD_STAT_GLYPHS = ["blocked", "verify", "gap", "waiting", "ready"] as const;
export type ModStatGlyphName = (typeof MOD_STAT_GLYPHS)[number];

/** One count a mod reports; zero never reaches the host's state. */
export interface ModStat {
  readonly glyph: ModStatGlyphName;
  readonly count: number;
  readonly label: string;
  readonly detail: string | null;
  readonly handler: number | null;
}

/** A request a mod makes of the host; each needs a declared permission. */
export const MOD_REQUEST_PERMISSIONS = {
  "threads.list": "threads:read",
  "threads.open": "threads:open",
  "specweave.list": "specweave:read",
  "usage.summary": "usage:read",
  "git.summary": "git:read",
  "artifacts.list": "artifacts:read",
} as const satisfies Record<string, ModPermission>;
export type ModRequestMethod = keyof typeof MOD_REQUEST_PERMISSIONS;

const isModRequestMethod = (value: unknown): value is ModRequestMethod =>
  typeof value === "string" && Object.hasOwn(MOD_REQUEST_PERMISSIONS, value);

/** An event the host sends a mod on its own; each needs a declared permission. */
export const MOD_EVENT_PERMISSIONS = {
  "threads.changed": "threads:read",
  "specweave.changed": "specweave:read",
  "usage.changed": "usage:read",
  "git.changed": "git:read",
  "artifacts.changed": "artifacts:read",
} as const satisfies Record<string, ModPermission>;
export type ModDataEvent = keyof typeof MOD_EVENT_PERMISSIONS;

export type ModTone = "default" | "muted" | "strong" | "success" | "warning" | "danger";
export type ModButtonVariant = "default" | "outline" | "ghost";

export interface ModBadgeNode {
  readonly type: "Badge";
  readonly tone: ModTone;
  readonly text: string;
}

/** A table cell is text or a badge, never a tree. */
export type ModTableCell = string | ModBadgeNode;

interface ModTableRow {
  readonly cells: ReadonlyArray<ModTableCell>;
  readonly handler: number | null;
}

export type ModNode =
  | string
  | ModBadgeNode
  | {
      readonly type: "Table";
      readonly columns: ReadonlyArray<string>;
      readonly rows: ReadonlyArray<ModTableRow>;
    }
  | {
      readonly type: "Progress";
      /** 0 to 1. */
      readonly value: number;
      readonly label: string | null;
      readonly tone: ModTone;
    }
  | {
      readonly type: "Sparkline";
      readonly values: ReadonlyArray<number>;
      readonly label: string | null;
      readonly tone: ModTone;
    }
  | {
      readonly type: "Box";
      readonly direction: "row" | "column";
      readonly gap: number;
      readonly children: ReadonlyArray<ModNode>;
    }
  | {
      readonly type: "Text";
      readonly tone: ModTone;
      readonly mono: boolean;
      readonly children: ReadonlyArray<ModNode>;
    }
  | {
      readonly type: "Button";
      readonly variant: ModButtonVariant;
      readonly disabled: boolean;
      readonly handler: number | null;
      readonly children: ReadonlyArray<ModNode>;
    };

export type FrameMessage =
  | { readonly type: "loaded" }
  | { readonly type: "started" }
  | { readonly type: "error"; readonly message: string }
  | { readonly type: "command.register"; readonly name: string; readonly description: string }
  | { readonly type: "ui.toast"; readonly text: string }
  | {
      readonly type: "ui.status";
      readonly text: string | null;
      readonly stats: ReadonlyArray<ModStat> | null;
    }
  | { readonly type: "ui.open"; readonly id: string; readonly title: string }
  | { readonly type: "ui.close"; readonly id: string }
  | { readonly type: "ui.tree"; readonly id: string; readonly tree: ModNode | null }
  | {
      readonly type: "request";
      readonly requestId: number;
      readonly method: ModRequestMethod;
      readonly threadId: string | null;
    };

const TONES: ReadonlySet<string> = new Set([
  "default",
  "muted",
  "strong",
  "success",
  "warning",
  "danger",
]);
const VARIANTS: ReadonlySet<string> = new Set(["default", "outline", "ghost"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Trims and bounds text a mod shows; non-strings become null. */
export function boundedText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/gu, " ").trim();
  if (text.length === 0) return null;
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

const toneOf = (value: unknown): ModTone =>
  typeof value === "string" && TONES.has(value) ? (value as ModTone) : "default";

const handlerOf = (value: unknown): number | null =>
  typeof value === "number" && Number.isSafeInteger(value) ? value : null;

const isText = (value: unknown): value is string | number =>
  typeof value === "string" || typeof value === "number";

/** Rebuilds a mod's UI tree from the allowlist, or null if it is unusable. */
export function parseModTree(value: unknown): ModNode | null {
  let nodes = 0;
  let textLength = 0;
  /** Text toward the tree's budget, cut to `maxLength`; null once the budget is spent. */
  const text = (raw: string | number, maxLength = MAX_TEXT_LENGTH): string | null => {
    const value = String(raw);
    textLength += value.length;
    return textLength > MAX_TEXT_LENGTH * 4 ? null : value.slice(0, maxLength);
  };
  /** A short label from a prop; `false` once the budget is spent. */
  const label = (raw: unknown): string | null | false => {
    if (!isText(raw)) return null;
    const value = text(raw, MOD_LABEL_LENGTH);
    return value === null ? false : value;
  };
  /**
   * A badge from its element shape. Its text is its string children, joined.
   * Each child is counted as a node, as it would be under any other element,
   * and the joining stops at the badge's length, so a long list of children
   * costs the mod its budget and never builds a long string here.
   */
  const badge = (raw: Record<string, unknown>): ModBadgeNode | null => {
    const props = isRecord(raw.props) ? raw.props : {};
    let joined = "";
    for (const child of Array.isArray(raw.children) ? raw.children : []) {
      if (++nodes > MAX_TREE_NODES) return null;
      if (!isText(child) || joined.length >= MOD_BADGE_LENGTH) continue;
      joined += String(child).slice(0, MOD_BADGE_LENGTH - joined.length);
    }
    const value = text(joined, MOD_BADGE_LENGTH);
    return value === null ? null : { type: "Badge", tone: toneOf(props.tone), text: value };
  };
  /** Columns and rows live in props, so each row and cell is counted as a node here. */
  const table = (props: Record<string, unknown>, depth: number): ModNode | null => {
    if (depth + 2 > MAX_TREE_DEPTH) return null;
    const columns: string[] = [];
    for (const raw of (Array.isArray(props.columns) ? props.columns : []).slice(
      0,
      MAX_TABLE_COLUMNS,
    )) {
      const value = isText(raw) ? text(raw, MOD_LABEL_LENGTH) : "";
      if (value === null || ++nodes > MAX_TREE_NODES) return null;
      columns.push(value);
    }
    const rows: ModTableRow[] = [];
    for (const raw of Array.isArray(props.rows) ? props.rows : []) {
      // Counted before it is looked at, so a long list of junk rows ends here too.
      if (++nodes > MAX_TREE_NODES) return null;
      const rawCells = Array.isArray(raw) ? raw : isRecord(raw) ? raw.cells : null;
      if (!Array.isArray(rawCells)) continue;
      const cells: ModTableCell[] = [];
      for (const rawCell of rawCells.slice(0, MAX_TABLE_COLUMNS)) {
        if (++nodes > MAX_TREE_NODES) return null;
        const cell = isText(rawCell)
          ? text(rawCell)
          : isRecord(rawCell) && rawCell.type === "Badge"
            ? badge(rawCell)
            : "";
        if (cell === null) return null;
        cells.push(cell);
      }
      rows.push({ cells, handler: isRecord(raw) ? handlerOf(raw.onPress) : null });
    }
    return { type: "Table", columns, rows };
  };
  /** Elements whose content is in their props; whatever children they carry are ignored. */
  const leaf = (raw: Record<string, unknown>, depth: number): ModNode | null | undefined => {
    const props = isRecord(raw.props) ? raw.props : {};
    switch (raw.type) {
      case "Badge":
        return badge(raw);
      case "Table":
        return table(props, depth);
      case "Progress": {
        const caption = label(props.label);
        if (caption === false) return null;
        return {
          type: "Progress",
          value:
            typeof props.value === "number" && Number.isFinite(props.value)
              ? Math.min(1, Math.max(0, props.value))
              : 0,
          label: caption,
          tone: toneOf(props.tone),
        };
      }
      case "Sparkline": {
        const caption = label(props.label);
        if (caption === false) return null;
        return {
          type: "Sparkline",
          // The newest points are the ones a trend is read from. Cut first, so
          // a huge list is never walked.
          values: (Array.isArray(props.values) ? props.values : [])
            .slice(-MAX_SPARKLINE_VALUES)
            .filter((point): point is number => typeof point === "number" && Number.isFinite(point))
            // Kept where the distance between any two points is still a number.
            .map((point) => Math.min(MAX_SPARKLINE_VALUE, Math.max(-MAX_SPARKLINE_VALUE, point))),
          label: caption,
          tone: toneOf(props.tone),
        };
      }
      default:
        return undefined;
    }
  };
  const visit = (raw: unknown, depth: number): ModNode | null => {
    if (++nodes > MAX_TREE_NODES || depth > MAX_TREE_DEPTH) return null;
    if (typeof raw === "string" || typeof raw === "number") return text(raw);
    if (!isRecord(raw)) return null;
    const drawn = leaf(raw, depth);
    if (drawn !== undefined) return drawn;
    const props = isRecord(raw.props) ? raw.props : {};
    const rawChildren = Array.isArray(raw.children) ? raw.children : [];
    const children: ModNode[] = [];
    for (const child of rawChildren) {
      const parsed = visit(child, depth + 1);
      if (parsed === null) return null;
      children.push(parsed);
    }
    switch (raw.type) {
      case "Box":
        return {
          type: "Box",
          direction: props.direction === "row" ? "row" : "column",
          gap:
            typeof props.gap === "number" && Number.isFinite(props.gap)
              ? Math.min(6, Math.max(0, Math.round(props.gap)))
              : 1,
          children,
        };
      case "Text":
        return {
          type: "Text",
          tone: toneOf(props.tone),
          mono: props.mono === true,
          children,
        };
      case "Button":
        return {
          type: "Button",
          variant:
            typeof props.variant === "string" && VARIANTS.has(props.variant)
              ? (props.variant as ModButtonVariant)
              : "outline",
          disabled: props.disabled === true,
          handler: handlerOf(props.onPress),
          children,
        };
      default:
        return null;
    }
  };
  return visit(value, 0);
}

/** Rebuilds a mod's stats, dropping any it cannot show; null when none remain. */
export function parseModStats(value: unknown): ReadonlyArray<ModStat> | null {
  if (!Array.isArray(value)) return null;
  const stats: ModStat[] = [];
  for (const raw of value.slice(0, MAX_MOD_STATS)) {
    if (!isRecord(raw)) continue;
    const glyph = MOD_STAT_GLYPHS.find((name) => name === raw.glyph);
    const label = boundedText(raw.label, MOD_STAT_LABEL_LENGTH);
    if (
      glyph === undefined ||
      label === null ||
      typeof raw.count !== "number" ||
      !Number.isSafeInteger(raw.count) ||
      raw.count <= 0
    ) {
      continue;
    }
    stats.push({
      glyph,
      count: raw.count,
      label,
      detail: boundedText(raw.detail, MOD_STAT_DETAIL_LENGTH),
      handler:
        typeof raw.onPress === "number" && Number.isSafeInteger(raw.onPress) ? raw.onPress : null,
    });
  }
  return stats.length === 0 ? null : stats;
}

/** Checks one message from a mod's frame; anything unexpected is null. */
export function parseFrameMessage(data: unknown): FrameMessage | null {
  if (!isRecord(data) || typeof data.type !== "string") return null;
  switch (data.type) {
    case "loaded":
    case "started":
      return { type: data.type };
    case "error":
      return { type: "error", message: boundedText(data.message, 300) ?? "The mod failed." };
    case "command.register": {
      if (typeof data.name !== "string" || !MOD_COMMAND_PATTERN.test(data.name)) return null;
      return {
        type: "command.register",
        name: data.name,
        description: boundedText(data.description, 120) ?? data.name,
      };
    }
    case "ui.toast": {
      const text = boundedText(data.text, 200);
      return text === null ? null : { type: "ui.toast", text };
    }
    case "ui.status":
      return {
        type: "ui.status",
        text: boundedText(data.text, 40),
        stats: parseModStats(data.stats),
      };
    case "ui.open": {
      if (typeof data.id !== "string" || !MOD_PANE_PATTERN.test(data.id)) return null;
      return { type: "ui.open", id: data.id, title: boundedText(data.title, 80) ?? data.id };
    }
    case "ui.close":
      return typeof data.id === "string" && MOD_PANE_PATTERN.test(data.id)
        ? { type: "ui.close", id: data.id }
        : null;
    case "ui.tree": {
      if (typeof data.id !== "string" || !MOD_PANE_PATTERN.test(data.id)) return null;
      return {
        type: "ui.tree",
        id: data.id,
        tree: data.tree === null || data.tree === undefined ? null : parseModTree(data.tree),
      };
    }
    case "request": {
      if (typeof data.requestId !== "number" || !Number.isSafeInteger(data.requestId)) return null;
      if (!isModRequestMethod(data.method)) return null;
      const threadId =
        typeof data.threadId === "string" && data.threadId.length > 0 && data.threadId.length <= 200
          ? data.threadId
          : null;
      if (data.method === "threads.open" && threadId === null) return null;
      return { type: "request", requestId: data.requestId, method: data.method, threadId };
    }
    default:
      return null;
  }
}

/** A mod may only open threads shortly after the user acted on it. */
export const USER_ACTION_WINDOW_MS = 5_000;

export interface ModRequestDecision {
  readonly allowed: boolean;
  readonly reason?: string;
}

export function decideModRequest(input: {
  readonly method: ModRequestMethod;
  readonly permissions: ReadonlyArray<ModPermission>;
  readonly lastUserActionAt: number | null;
  readonly now: number;
}): ModRequestDecision {
  const permission = MOD_REQUEST_PERMISSIONS[input.method];
  if (!input.permissions.includes(permission)) {
    return { allowed: false, reason: `This mod was not approved for ${permission}.` };
  }
  if (
    input.method === "threads.open" &&
    (input.lastUserActionAt === null || input.now - input.lastUserActionAt > USER_ACTION_WINDOW_MS)
  ) {
    return { allowed: false, reason: "A mod can open a thread only right after you use it." };
  }
  return { allowed: true };
}

/** Keeps a chatty mod from flooding the workbench with toasts. */
export class ToastBudget {
  private readonly sent: number[] = [];
  constructor(
    private readonly limit = 3,
    private readonly windowMs = 10_000,
  ) {}
  take(now: number): boolean {
    while (this.sent.length > 0 && now - this.sent[0]! > this.windowMs) this.sent.shift();
    if (this.sent.length >= this.limit) return false;
    this.sent.push(now);
    return true;
  }
}
