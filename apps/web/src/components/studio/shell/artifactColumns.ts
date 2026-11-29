/**
 * The Artifacts list's resizable columns: Thread, Modified and Size. Name takes what is left and
 * never drops below its minimum; Actions stays fixed. The numbers here are the ones artifacts.css
 * writes into the grid template (a test holds the two together).
 */

export type ArtifactResizableColumn = "thread" | "modified" | "size";

export const ARTIFACT_RESIZABLE_COLUMNS: ReadonlyArray<ArtifactResizableColumn> = [
  "thread",
  "modified",
  "size",
];

export type ArtifactColumnWidths = Readonly<Record<ArtifactResizableColumn, number>>;

interface ArtifactColumnSpec {
  readonly label: string;
  readonly defaultWidth: number;
  /** Fits the header word, the sort arrow and a little room at --text-xs. */
  readonly min: number;
  readonly max: number;
  /** A width past the default is held to this share of the row, so Name is not starved. */
  readonly share: number;
}

export const ARTIFACT_COLUMNS: Readonly<Record<ArtifactResizableColumn, ArtifactColumnSpec>> = {
  thread: { label: "Thread", defaultWidth: 150, min: 96, max: 360, share: 0.3 },
  modified: { label: "Modified", defaultWidth: 96, min: 72, max: 240, share: 0.2 },
  size: { label: "Size", defaultWidth: 64, min: 56, max: 140, share: 0.12 },
};

export const ARTIFACT_COLUMN_STORAGE_KEY = "studio:project-artifacts-columns:v1";
export const ARTIFACT_NAME_MIN_WIDTH = 160;
export const ARTIFACT_ACTIONS_WIDTH = 56;
/** The head and rows: 8px padding each side and an 8px gap between the five tracks. */
export const ARTIFACT_ROW_CHROME = 8 * 2 + 8 * 4;
/** Below this container width the narrow layout shows Name, Modified at 44px and Actions. */
export const ARTIFACT_NARROW_MAX_WIDTH = 560;
export const ARTIFACT_COLUMN_STEP = 8;
export const ARTIFACT_COLUMN_LARGE_STEP = 32;

export const DEFAULT_ARTIFACT_COLUMN_WIDTHS: ArtifactColumnWidths = {
  thread: ARTIFACT_COLUMNS.thread.defaultWidth,
  modified: ARTIFACT_COLUMNS.modified.defaultWidth,
  size: ARTIFACT_COLUMNS.size.defaultWidth,
};

/** The narrowest the wide layout can be with every column at its minimum. */
export const ARTIFACT_WIDE_MIN_WIDTH =
  ARTIFACT_NAME_MIN_WIDTH +
  ARTIFACT_RESIZABLE_COLUMNS.reduce((sum, column) => sum + ARTIFACT_COLUMNS[column].min, 0) +
  ARTIFACT_ACTIONS_WIDTH +
  ARTIFACT_ROW_CHROME;

export function isArtifactResizableColumn(value: unknown): value is ArtifactResizableColumn {
  return value === "thread" || value === "modified" || value === "size";
}

export function artifactColumnVar(column: ArtifactResizableColumn): string {
  return `--sws-artifact-col-${column}`;
}

/** A finite width rounded and held to the column's bounds; anything else is the default. */
export function clampArtifactColumnWidth(column: ArtifactResizableColumn, width: number): number {
  const spec = ARTIFACT_COLUMNS[column];
  if (!Number.isFinite(width)) return spec.defaultWidth;
  return Math.min(spec.max, Math.max(spec.min, Math.round(width)));
}

/**
 * Reads whatever storage holds, one column at a time: a bad or missing column takes its
 * default and the others keep their values. Only plain numbers count; strings are not coerced.
 */
export function parseArtifactColumnWidths(value: unknown): ArtifactColumnWidths {
  const source =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const read = (column: ArtifactResizableColumn) => {
    const width = Object.hasOwn(source, column) ? source[column] : undefined;
    return typeof width === "number" && Number.isFinite(width)
      ? clampArtifactColumnWidth(column, width)
      : ARTIFACT_COLUMNS[column].defaultWidth;
  };
  return { thread: read("thread"), modified: read("modified"), size: read("size") };
}

/** Only the columns that differ from their default, so a later default still reaches the rest. */
export function serializeArtifactColumnWidths(
  widths: ArtifactColumnWidths,
): Partial<Record<ArtifactResizableColumn, number>> | null {
  const out: Partial<Record<ArtifactResizableColumn, number>> = {};
  for (const column of ARTIFACT_RESIZABLE_COLUMNS) {
    const width = clampArtifactColumnWidth(column, widths[column]);
    if (width !== ARTIFACT_COLUMNS[column].defaultWidth) out[column] = width;
  }
  return Object.keys(out).length === 0 ? null : out;
}

/** One column changed; `null` restores its default. */
export function withArtifactColumnWidth(
  widths: ArtifactColumnWidths,
  column: ArtifactResizableColumn,
  width: number | null,
): ArtifactColumnWidths {
  return {
    ...widths,
    [column]:
      width === null
        ? ARTIFACT_COLUMNS[column].defaultWidth
        : clampArtifactColumnWidth(column, width),
  };
}

/** The custom properties the table carries; rows inherit them, the grid view never reads them. */
export function artifactColumnStyle(widths: ArtifactColumnWidths): Record<string, string> {
  const style: Record<string, string> = {};
  for (const column of ARTIFACT_RESIZABLE_COLUMNS) {
    style[artifactColumnVar(column)] = `${clampArtifactColumnWidth(column, widths[column])}px`;
  }
  return style;
}

/** The wide layout's grid template, exactly as artifacts.css writes it. */
export function artifactColumnTemplate(): string {
  const tracks = ARTIFACT_RESIZABLE_COLUMNS.map((column) => {
    const spec = ARTIFACT_COLUMNS[column];
    const fallback = `${spec.defaultWidth}px`;
    return `minmax(${spec.min}px, min(var(${artifactColumnVar(column)}, ${fallback}), max(${fallback}, ${Math.round(spec.share * 100)}%)))`;
  });
  return [
    `minmax(${ARTIFACT_NAME_MIN_WIDTH}px, 1fr)`,
    ...tracks,
    `${ARTIFACT_ACTIONS_WIDTH}px`,
  ].join(" ");
}

/**
 * The handle sits on the column's inline-start edge, so the arrow that points away from the
 * column widens it: ArrowLeft in left-to-right, ArrowRight in right-to-left. Shift takes a larger
 * step. Any other key is not ours (`null`).
 */
export function nextArtifactColumnWidth(
  key: string,
  shiftKey: boolean,
  direction: "ltr" | "rtl",
  width: number,
): number | null {
  if (key !== "ArrowLeft" && key !== "ArrowRight") return null;
  const step = shiftKey ? ARTIFACT_COLUMN_LARGE_STEP : ARTIFACT_COLUMN_STEP;
  const widens = (key === "ArrowLeft") === (direction === "ltr");
  return width + (widens ? step : -step);
}

export interface ArtifactColumnLayout {
  /** The column's width on screen, when it could be measured. */
  readonly renderedWidth: number | null;
  /** Name's width on screen; what it has over its minimum is all a column can take. */
  readonly nameWidth: number | null;
  /** The row's content width, which the CSS share cap is a percentage of. */
  readonly rowWidth: number | null;
}

/** The widest the column can actually be drawn right now, never below its minimum. */
export function artifactColumnUpperBound(
  column: ArtifactResizableColumn,
  layout: ArtifactColumnLayout,
): number {
  const spec = ARTIFACT_COLUMNS[column];
  let upper = spec.max;
  if (layout.renderedWidth !== null && layout.nameWidth !== null) {
    upper = Math.min(
      upper,
      layout.renderedWidth + Math.max(0, layout.nameWidth - ARTIFACT_NAME_MIN_WIDTH),
    );
  }
  if (layout.rowWidth !== null) {
    upper = Math.min(upper, Math.max(spec.defaultWidth, spec.share * layout.rowWidth));
  }
  return Math.max(spec.min, Math.floor(upper));
}

/** Rounds and holds a requested width between the column's minimum and what fits. */
export function boundArtifactColumnWidth(
  column: ArtifactResizableColumn,
  width: number,
  upper: number,
): number {
  const min = ARTIFACT_COLUMNS[column].min;
  return Math.min(Math.max(min, upper), Math.max(min, Math.round(width)));
}
