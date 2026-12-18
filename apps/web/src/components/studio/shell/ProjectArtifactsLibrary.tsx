/**
 * The project's Artifacts: every artifact once (whiteboards, slides, sheets,
 * docs, forms, installed apps, designs, pages, images, links), pinned first,
 * then newest. A search box, a Recent toggle and one chip per type with its
 * count narrow it; the list's headers sort it, or a grid shows the cards.
 */
import { Menu, MenuTrigger, MenuPopup } from "../../ui/menu";
import { FolderIcon } from "lucide-react";
import { useShareSelection } from "../../shareBundles/ShareDialog";
import { pathRow, type PickRow } from "../../shareBundles/selectionModel";
import { type EnvironmentId, ThreadId, type ProjectId } from "@specweave-studio/contracts";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ClockIcon,
  ExternalLinkIcon,
  LayoutGridIcon,
  ListIcon,
  SearchIcon,
} from "lucide-react";
import * as Schema from "effect/Schema";
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import {
  getLocalStorageItem,
  removeLocalStorageItem,
  useLocalStorage,
} from "../../../hooks/useLocalStorage";
import { useResizeDrag } from "../../../hooks/useResizeDrag";

import {
  artifactAge,
  artifactFilterOf,
  artifactSubfolder,
  artifactTypeLabel,
  ARTIFACT_TYPE_FILTER_LABELS,
  DEFAULT_ARTIFACT_SORT,
  filterProjectArtifacts,
  formatArtifactDate,
  isRecentArtifact,
  nextArtifactSort,
  sortArtifacts,
  type ArtifactSort,
  type ArtifactSortColumn,
  type ArtifactTypeFilter,
  type ProjectArtifact,
} from "../../../studio/projectArtifacts";
import { formatLibrarySize } from "../../../studio/projectPaneModel";
import {
  ArtifactCard,
  ArtifactMenu,
  ArtifactPinButton,
  ArtifactTypeTile,
  canOpenArtifact,
} from "./ProjectArtifactShelf";
import { Tip } from "./Tip";
import {
  ARTIFACT_COLUMNS,
  ARTIFACT_RESIZABLE_COLUMNS,
  ARTIFACT_COLUMN_STORAGE_KEY,
  artifactColumnStyle,
  clampArtifactColumnWidth,
  artifactColumnVar,
  isArtifactResizableColumn,
  nextArtifactColumnWidth,
  parseArtifactColumnWidths,
  serializeArtifactColumnWidths,
  withArtifactColumnWidth,
  type ArtifactColumnLayout,
  type ArtifactColumnWidths,
  type ArtifactResizableColumn,
} from "./artifactColumns";

function SortHeader(props: {
  readonly column: ArtifactSortColumn;
  readonly label: string;
  readonly sort: ArtifactSort;
  readonly onSort: (column: ArtifactSortColumn) => void;
  /** The column's resize handle: a sibling before the button, never inside it. */
  readonly handle?: ReactNode;
}) {
  const active = props.sort.column === props.column;
  const Arrow = props.sort.descending ? ArrowDownIcon : ArrowUpIcon;
  return (
    <span
      role="columnheader"
      // The name stays the header's word, not the word plus its handle's label.
      aria-label={props.label}
      aria-sort={active ? (props.sort.descending ? "descending" : "ascending") : "none"}
      data-artifact-column={props.column}
    >
      {/* First in the DOM, as on screen: the handle is drawn in the gap before the button. */}
      {props.handle}
      <button
        type="button"
        className="sws-artifact-sort"
        data-active={active || undefined}
        onClick={() => props.onSort(props.column)}
      >
        <span className="sws-artifact-sort-label">{props.label}</span>
        {active ? <Arrow aria-hidden /> : null}
      </button>
    </span>
  );
}

const ColumnWidthsSchema = Schema.Unknown;

function readRawColumnWidths(): string | null {
  try {
    return typeof window === "undefined"
      ? null
      : window.localStorage.getItem(ARTIFACT_COLUMN_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Another window's change; this window's own writes re-render through useLocalStorage. */
function subscribeToColumnWidths(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === ARTIFACT_COLUMN_STORAGE_KEY || event.key === null) onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

/**
 * The resizable columns' widths: what storage holds, parsed one column at a time. A write storage
 * refused still holds for the session as an overlay, tied to the storage revision it was made on:
 * any later change to the stored text (another window's resize or reset, a corrupt value, a
 * removal) drops it, even when the text comes back to what it was.
 */
function useArtifactColumnWidths() {
  const [stored, setStored] = useLocalStorage<unknown, unknown>(
    ARTIFACT_COLUMN_STORAGE_KEY,
    null,
    ColumnWidthsSchema,
  );
  const storedWidths = useMemo(() => parseArtifactColumnWidths(stored), [stored]);
  // The stored text, read again on every render (useLocalStorage re-renders on each change to the
  // key). Each change bumps the revision; decoded values cannot be compared, because empty and
  // corrupt storage are both the same `null`.
  const raw = useSyncExternalStore(subscribeToColumnWidths, readRawColumnWidths, () => null);
  const [tracked, setTracked] = useState({ raw, revision: 0 });
  let revision = tracked.revision;
  if (tracked.raw !== raw) {
    revision += 1;
    setTracked({ raw, revision });
  }
  const [local, setLocal] = useState<{
    readonly revision: number;
    readonly widths: ArtifactColumnWidths;
  } | null>(null);
  const widths = local !== null && local.revision === revision ? local.widths : storedWidths;

  const commit = useCallback(
    (column: ArtifactResizableColumn, width: number | null) => {
      const next = withArtifactColumnWidth(widths, column, width);
      // The shared hook cannot update a value it cannot read; clear a corrupt one first.
      try {
        getLocalStorageItem(ARTIFACT_COLUMN_STORAGE_KEY, ColumnWidthsSchema);
      } catch {
        try {
          removeLocalStorageItem(ARTIFACT_COLUMN_STORAGE_KEY);
        } catch {
          // Storage is unavailable; the session value above still holds.
        }
      }
      // Read, change one column, write: another window's change to a different column survives.
      setStored((current: unknown) =>
        serializeArtifactColumnWidths(
          withArtifactColumnWidth(parseArtifactColumnWidths(current), column, width),
        ),
      );
      // Once the write lands, storage is the truth; only a refused write keeps the overlay.
      let landed = false;
      try {
        landed =
          parseArtifactColumnWidths(
            getLocalStorageItem(ARTIFACT_COLUMN_STORAGE_KEY, ColumnWidthsSchema),
          )[column] === next[column];
      } catch {
        landed = false;
      }
      // The next render counts one revision if the text moved (a corrupt value cleared above).
      const settled = readRawColumnWidths() === raw ? revision : revision + 1;
      // An earlier refused write still holds its own columns, even when this one lands.
      const pending = local !== null && local.revision === revision;
      setLocal(landed && !pending ? null : { revision: settled, widths: next });
    },
    [local, raw, revision, setStored, widths],
  );

  return { widths, commit };
}

/** Chromium defers lostpointercapture until the pointer next moves; this ends a drag at once. */
function lostPointerCaptureEvent(pointerId: number): Event {
  if (typeof PointerEvent === "function") {
    return new PointerEvent("lostpointercapture", { pointerId, bubbles: true });
  }
  const event = new Event("lostpointercapture", { bubbles: true });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  return event;
}

/** A tap's click can come after the drag ends, at the lift point; this long it is swallowed. */
const DRAG_CLICK_GUARD_MS = 500;

function measureColumn(
  head: HTMLElement | null,
  header: HTMLElement | null,
): ArtifactColumnLayout & { readonly direction: "ltr" | "rtl" } {
  const positive = (value: number | undefined) => (value !== undefined && value > 0 ? value : null);
  const name = head?.querySelector<HTMLElement>('[data-artifact-column="name"]') ?? null;
  let rowWidth: number | null = null;
  let direction: "ltr" | "rtl" = "ltr";
  if (head) {
    const style = getComputedStyle(head);
    direction = style.direction === "rtl" ? "rtl" : "ltr";
    rowWidth = positive(
      head.clientWidth -
        (Number.parseFloat(style.paddingInlineStart) || 0) -
        (Number.parseFloat(style.paddingInlineEnd) || 0),
    );
  }
  return {
    direction,
    renderedWidth: positive(header?.getBoundingClientRect().width),
    nameWidth: positive(name?.getBoundingClientRect().width),
    rowWidth,
  };
}

type DrawnColumns = Readonly<
  Record<ArtifactResizableColumn, { readonly width: number; readonly max: number }>
>;

/**
 * Every resizable column's drawn width, and the widest the grid draws it when asked for its
 * maximum, with the other columns as they are: the separator's range. The maximum is measured, not
 * predicted, by setting the column's variable to its limit and putting it back before paint.
 * Null when the head has no layout (the narrow layout, or tests).
 */
function measureDrawn(head: HTMLElement): DrawnColumns | null {
  const table = head.closest<HTMLElement>(".sws-artifact-table");
  const out: Partial<Record<ArtifactResizableColumn, { width: number; max: number }>> = {};
  for (const column of ARTIFACT_RESIZABLE_COLUMNS) {
    const header = head.querySelector<HTMLElement>(`[data-artifact-column="${column}"]`);
    const width = measureColumn(head, header).renderedWidth;
    if (width === null) return null;
    let max = width;
    if (table !== null && header !== null) {
      const name = artifactColumnVar(column);
      const previous = table.style.getPropertyValue(name);
      table.style.setProperty(name, `${ARTIFACT_COLUMNS[column].max}px`);
      max = header.getBoundingClientRect().width;
      if (previous === "") table.style.removeProperty(name);
      else table.style.setProperty(name, previous);
    }
    out[column] = { width: Math.round(width), max: Math.max(Math.round(max), Math.round(width)) };
  }
  return out as DrawnColumns;
}

function sameDrawn(current: DrawnColumns | null, next: DrawnColumns | null): DrawnColumns | null {
  if (current === null || next === null) return next;
  return ARTIFACT_RESIZABLE_COLUMNS.every(
    (column) =>
      current[column].width === next[column].width && current[column].max === next[column].max,
  )
    ? current
    : next;
}

/**
 * The header row. Thread, Modified and Size each carry a handle on their inline-start edge, in
 * the gap before them: the columns after Name are anchored to the row's end, so that is the
 * edge that moves. One drag lifecycle serves all three, so only one column resizes at a time.
 */
function ArtifactTableHead(props: {
  readonly sort: ArtifactSort;
  readonly onSort: (column: ArtifactSortColumn) => void;
  readonly widths: ArtifactColumnWidths;
  readonly tableRef: RefObject<HTMLDivElement | null>;
  readonly onCommit: (column: ArtifactResizableColumn, width: number | null) => void;
}) {
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  /** Until when a pointer click on the head is a drag's leftover, not a sort. */
  const suppressClickUntil = useRef(0);
  /**
   * Arrow keys' width not stored yet: the width asked of the table, what the grid drew for it,
   * and the drawn width the presses started from.
   */
  const pendingKey = useRef<{
    column: ArtifactResizableColumn;
    width: number;
    drawn: number | null;
    from: number;
  } | null>(null);
  /** The width a drag or an arrow key has drawn but not yet stored, for aria-valuenow. */
  const [keyWidth, setKeyWidth] = useState<{
    readonly column: ArtifactResizableColumn;
    readonly width: number;
  } | null>(null);
  const headRef = useRef<HTMLDivElement>(null);
  /** Each column as drawn, and the widest the grid draws it: what the separator reports. */
  const [drawn, setDrawn] = useState<DrawnColumns | null>(null);
  useLayoutEffect(() => {
    const head = headRef.current;
    if (head === null || typeof ResizeObserver === "undefined") return;
    const measure = () => setDrawn((current) => sameDrawn(current, measureDrawn(head)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(head);
    for (const child of head.children) observer.observe(child);
    return () => observer.disconnect();
  }, []);

  const setVar = (column: ArtifactResizableColumn, width: number) =>
    latest.current.tableRef.current?.style.setProperty(artifactColumnVar(column), `${width}px`);

  /**
   * Stores what a gesture left on screen, if the person can see that it changed. The grid, not a
   * prediction, decides how wide a column can be (caps, a neighbour taking freed space, a pane
   * that changed under the gesture), so a gesture sets the width it asks for and the grid's
   * drawing of it is what counts: `endDrawn` is the column as drawn at the end (null when the
   * page has no layout, as in tests, and then the asked-for `endWidth` stands in). The stored
   * width goes back on the table and is measured the same way. Nothing is stored when the two
   * draw within a pixel of each other, or when the end would run against the gesture's direction.
   */
  const settleColumn = (
    column: ArtifactResizableColumn,
    endWidth: number,
    endDrawn: number | null,
    direction: number,
    head: HTMLElement | null,
    header: HTMLElement | null,
  ) => {
    const storedWidth = latest.current.widths[column];
    setVar(column, storedWidth);
    const storedDrawn = measureColumn(head, header).renderedWidth ?? storedWidth;
    const final = clampArtifactColumnWidth(column, endDrawn ?? endWidth);
    if (Math.abs(final - storedDrawn) < 1 || (final - storedDrawn) * direction < 0) return;
    setVar(column, final);
    latest.current.onCommit(column, final);
  };

  const commitPendingKey = () => {
    const pending = pendingKey.current;
    pendingKey.current = null;
    setKeyWidth(null);
    if (!pending) return;
    const head = headRef.current;
    const header =
      head?.querySelector<HTMLElement>(`[data-artifact-column="${pending.column}"]`) ?? null;
    // Measured again now: the pane may have changed while the key was held.
    const endDrawn = measureColumn(head, header).renderedWidth ?? pending.drawn;
    settleColumn(
      pending.column,
      pending.width,
      endDrawn,
      (endDrawn ?? pending.width) - pending.from,
      head,
      header,
    );
  };

  /** Back to the default: the table's variable now, storage through onCommit. */
  const resetColumn = (column: ArtifactResizableColumn) => {
    pendingKey.current = null;
    setKeyWidth(null);
    setVar(column, ARTIFACT_COLUMNS[column].defaultWidth);
    latest.current.onCommit(column, null);
  };

  const drag = useResizeDrag<HTMLSpanElement>((event) => {
    const handle = event.currentTarget;
    const column = handle.dataset.column;
    if (!isArtifactResizableColumn(column)) return null;
    // The narrow layout hides the handles; a hidden one never starts a drag.
    if (getComputedStyle(handle).display === "none") return null;
    // An arrow key still held stores first, so the drag starts from it.
    commitPendingKey();
    const head = handle.closest<HTMLElement>(".sws-library-head");
    const header = handle.parentElement;
    const layout = measureColumn(head, header);
    // Start where the edge is on screen, not at a stored width the pane cannot show. The drawn
    // width can be fractional (a 30% cap of 702px is 210.6px); `drawnStart` keeps it exact.
    const drawnStart = layout.renderedWidth ?? latest.current.widths[column];
    const start = Math.round(drawnStart);
    const pointerId = event.pointerId;
    let cancelled = false;
    /** The column as the grid drew it after the last move, and at release. */
    let endDrawn: number | null = null;
    const onKey = (key: KeyboardEvent) => {
      if (key.key !== "Escape") return;
      key.preventDefault();
      key.stopPropagation();
      cancelled = true;
      setVar(column, start);
      try {
        handle.releasePointerCapture(pointerId);
      } catch {
        // Already released.
      }
      // End the session now, without committing: the browser's own lostpointercapture may wait
      // for the next pointer event, and until then the cursor, highlight and this listener stay.
      // That later event finds no drag and does nothing.
      handle.dispatchEvent(lostPointerCaptureEvent(pointerId));
    };
    window.addEventListener("keydown", onKey, true);
    handle.focus({ preventScroll: true });
    handle.dataset.dragging = "";
    return {
      width: start,
      edge: layout.direction === "rtl" ? "right" : "left",
      resize: (width) => {
        // Only the column's own limits here; the grid draws what fits, and that is what shows.
        const next = cancelled ? start : clampArtifactColumnWidth(column, width);
        setVar(column, next);
        endDrawn = measureColumn(head, header).renderedWidth;
        setKeyWidth({ column, width: Math.round(endDrawn ?? next) });
        return next;
      },
      cleanup: () => {
        // As drawn at release: the pane may have changed since the last move.
        if (!cancelled) endDrawn = measureColumn(head, header).renderedWidth ?? endDrawn;
        setKeyWidth(null);
        window.removeEventListener("keydown", onKey, true);
        delete handle.dataset.dragging;
        // Back to the committed width; finish writes the new one when there is one.
        setVar(column, latest.current.widths[column]);
      },
      finish: (width, moved) => {
        // A tap or a double-click's clicks sort nothing and store nothing.
        if (!moved) return;
        // A moved drag, even one Escape cancelled, never sorts: its click may arrive later.
        suppressClickUntil.current = performance.now() + DRAG_CLICK_GUARD_MS;
        if (cancelled) return;
        settleColumn(column, width, endDrawn, (endDrawn ?? width) - drawnStart, head, header);
      },
    };
  });

  const onKeyDown = (event: ReactKeyboardEvent<HTMLSpanElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const column = event.currentTarget.dataset.column;
    if (!isArtifactResizableColumn(column)) return;
    if (event.key === "Home") {
      event.preventDefault();
      resetColumn(column);
      return;
    }
    const layout = measureColumn(
      event.currentTarget.closest<HTMLElement>(".sws-library-head"),
      event.currentTarget.parentElement,
    );
    const held = pendingKey.current?.column === column ? pendingKey.current : null;
    // Exact, as drawn: a fractional cap must not read as room to move.
    const current = layout.renderedWidth ?? held?.width ?? props.widths[column];
    const next = nextArtifactColumnWidth(event.key, event.shiftKey, layout.direction, current);
    if (next === null) return;
    event.preventDefault();
    const target = clampArtifactColumnWidth(column, next);
    // At the column's own limit a press changes nothing, not even the stored preference.
    if (Math.abs(target - current) < 1 || (target - current) * (next - current) < 0) return;
    // Live on the table per press, like a drag, so a held key re-renders only this row; storage
    // once the key comes up. The grid decides what fits: a press it cannot draw is undone.
    const previous = held?.width ?? props.widths[column];
    setVar(column, target);
    const drawnNow = measureColumn(
      event.currentTarget.closest<HTMLElement>(".sws-library-head"),
      event.currentTarget.parentElement,
    ).renderedWidth;
    if (drawnNow !== null && layout.renderedWidth !== null && Math.abs(drawnNow - current) < 1) {
      setVar(column, previous);
      return;
    }
    pendingKey.current = { column, width: target, drawn: drawnNow, from: held?.from ?? current };
    setKeyWidth({ column, width: Math.round(drawnNow ?? target) });
  };

  const handleFor = (column: ArtifactResizableColumn) => {
    const spec = ARTIFACT_COLUMNS[column];
    // What the column measures on screen wins; a drag's or key's live width stands in until the
    // pane has been measured (and the pane can change under a pointer held still).
    const value =
      drawn?.[column].width ??
      (keyWidth?.column === column ? keyWidth.width : props.widths[column]);
    return (
      <span
        role="separator"
        aria-orientation="vertical"
        aria-label={`Resize ${spec.label} column`}
        aria-description="Arrow keys resize, Shift for larger steps, Home resets"
        aria-valuemin={spec.min}
        aria-valuemax={Math.max(drawn?.[column].max ?? spec.max, value)}
        aria-valuenow={value}
        aria-valuetext={`${value} pixels`}
        tabIndex={0}
        className="sws-artifact-col-handle"
        data-column={column}
        onPointerDown={(event: ReactPointerEvent<HTMLSpanElement>) => drag.onPointerDown(event)}
        onPointerMove={drag.onPointerMove}
        onPointerUp={drag.onPointerUp}
        onPointerCancel={drag.onPointerCancel}
        onLostPointerCapture={drag.onLostPointerCapture}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => {
          event.stopPropagation();
          resetColumn(column);
        }}
        onKeyDown={onKeyDown}
        onKeyUp={(event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") commitPendingKey();
        }}
        onBlur={commitPendingKey}
      />
    );
  };

  return (
    <div
      ref={headRef}
      className="sws-library-head"
      role="row"
      onPointerDownCapture={() => {
        // A new press is a new gesture; its click is the person's own.
        suppressClickUntil.current = 0;
      }}
      onClickCapture={(event) => {
        // A drag released over a sort button never sorts it. Keyboard clicks (detail 0) are
        // always the person's own.
        if (event.detail === 0 || performance.now() >= suppressClickUntil.current) return;
        suppressClickUntil.current = 0;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <SortHeader column="name" label="Name" sort={props.sort} onSort={props.onSort} />
      <SortHeader
        column="thread"
        label="Thread"
        sort={props.sort}
        onSort={props.onSort}
        handle={handleFor("thread")}
      />
      <SortHeader
        column="modified"
        label="Modified"
        sort={props.sort}
        onSort={props.onSort}
        handle={handleFor("modified")}
      />
      <SortHeader
        column="size"
        label="Size"
        sort={props.sort}
        onSort={props.onSort}
        handle={handleFor("size")}
      />
      <span role="columnheader" className="sr-only">
        Actions
      </span>
    </div>
  );
}

export function ProjectArtifactsLibrary(props: {
  readonly folders?: readonly { path: string; label: string }[] | undefined;
  readonly projectId?: ProjectId | undefined;
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot: string;
  readonly artifacts: ReadonlyArray<ProjectArtifact>;
  readonly loaded: boolean;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly findRef?: RefObject<HTMLInputElement | null> | undefined;
  readonly type: ArtifactTypeFilter;
  readonly onTypeChange: (type: ArtifactTypeFilter) => void;
  readonly recent: boolean;
  readonly onRecentChange: (recent: boolean) => void;
  /** Files only other projects' threads worked on; on, they replace this project's list. */
  readonly otherProjects?:
    | {
        readonly count: number;
        readonly on: boolean;
        readonly onChange: (on: boolean) => void;
      }
    | undefined;
  readonly view: "list" | "grid";
  readonly onViewChange: (view: "list" | "grid") => void;
  readonly onPin: (id: string, on: boolean) => void;
  readonly open: (artifact: ProjectArtifact, siblings: ReadonlyArray<ProjectArtifact>) => void;
  readonly onOpenThread?: ((threadId: ThreadId, environmentId: EnvironmentId) => void) | undefined;
  /** The New menu, beside the search box. */
  readonly newMenu?: ReactNode;
  /** Menu items only some artifacts have, such as a design's Copy to Playground. */
  readonly extraItems?: ((artifact: ProjectArtifact) => ReactNode) | undefined;
}) {
  const { open, otherProjects } = props;
  const [sort, setSort] = useState(DEFAULT_ARTIFACT_SORT);
  const columns = useArtifactColumnWidths();
  const tableRef = useRef<HTMLDivElement>(null);
  const onSort = (column: ArtifactSortColumn) =>
    setSort((current) => nextArtifactSort(current, column));
  const now = Date.now();
  const { visible: filtered, chips } = filterProjectArtifacts({
    artifacts: props.artifacts,
    query: props.query,
    type: props.type,
    recent: props.recent,
    now,
  });
  const visible = sortArtifacts(filtered, sort);
  const rows = visible.flatMap((a): PickRow[] => {
    if (a.missing || a.otherProject || (a.root && a.root !== props.workspaceRoot)) return [];
    if (a.report && a.report.environmentId === props.environmentId)
      return [
        {
          id: a.id,
          name: a.title,
          item: {
            kind: "html-render",
            threadId: a.report.threadId,
            attachmentId: a.report.attachmentId,
          },
        },
      ];
    if (a.app && !a.app.source && a.app.environmentId === props.environmentId) {
      return [
        {
          id: a.id,
          name: a.title,
          item: {
            kind: "html-render",
            threadId: ThreadId.make(a.app.threadId),
            attachmentId: a.app.attachmentId,
          },
        },
      ];
    }
    return pathRow(a.id, a.title, a.path ?? a.design?.ref.path ?? null);
  });
  const folders =
    props.type === "all" && !props.recent
      ? (props.folders ?? [])
          .filter((f) =>
            (f.label + " " + f.path).toLowerCase().includes(props.query.trim().toLowerCase()),
          )
          .flatMap((f) => pathRow("folder:" + f.path, f.label, f.path))
      : [];
  const share = useShareSelection(
    {
      environmentId: props.environmentId,
      projectId: props.projectId,
      workspaceRoot: props.workspaceRoot,
    },
    [...folders, ...rows],
  );
  const recentCount = props.artifacts.filter((artifact) => isRecentArtifact(artifact, now)).length;

  return (
    <>
      <div className="sws-library-toolbar sws-artifacts-tools">
        <label className="sws-find sws-artifacts-find">
          <SearchIcon aria-hidden />
          <input
            ref={props.findRef}
            type="search"
            aria-label="Search artifacts"
            placeholder="Search by name, folder, thread or project"
            value={props.query}
            onChange={(event) => props.onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || props.query === "") return;
              event.stopPropagation();
              props.onQueryChange("");
            }}
          />
        </label>
        {share.header}
        {props.newMenu}
        <div className="sws-library-views" role="group" aria-label="View">
          <Tip label="List">
            <button
              type="button"
              className="sws-icon-button"
              aria-label="List view"
              aria-pressed={props.view === "list"}
              onClick={() => props.onViewChange("list")}
            >
              <ListIcon aria-hidden />
            </button>
          </Tip>
          <Tip label="Grid">
            <button
              type="button"
              className="sws-icon-button"
              aria-label="Grid view"
              aria-pressed={props.view === "grid"}
              onClick={() => props.onViewChange("grid")}
            >
              <LayoutGridIcon aria-hidden />
            </button>
          </Tip>
        </div>
      </div>
      <div className="sws-artifacts-chips" role="group" aria-label="Show">
        <button
          type="button"
          className="sws-artifacts-chip"
          aria-pressed={props.recent}
          onClick={() => props.onRecentChange(!props.recent)}
        >
          <ClockIcon aria-hidden />
          Recent
          <span className="sws-artifacts-chip-count">{recentCount}</span>
        </button>
        <span className="sws-artifacts-chips-rule" aria-hidden />
        {chips.map(({ filter, count }) => (
          <button
            key={filter}
            type="button"
            className="sws-artifacts-chip"
            aria-pressed={props.type === filter}
            data-artifact-tone={filter === "all" ? undefined : filter}
            onClick={() => props.onTypeChange(props.type === filter ? "all" : filter)}
          >
            {filter === "all" ? null : <span className="sws-artifacts-chip-dot" aria-hidden />}
            {ARTIFACT_TYPE_FILTER_LABELS[filter]}
            <span className="sws-artifacts-chip-count">{count}</span>
          </button>
        ))}
        {otherProjects && otherProjects.count > 0 ? (
          <>
            <span className="sws-artifacts-chips-rule" aria-hidden />
            <Tip label="Files in this folder that only other projects' threads worked on">
              <button
                type="button"
                className="sws-artifacts-chip"
                aria-pressed={otherProjects.on}
                data-artifacts-others
                onClick={() => otherProjects.onChange(!otherProjects.on)}
              >
                Other projects
                <span className="sws-artifacts-chip-count">{otherProjects.count}</span>
              </button>
            </Tip>
          </>
        ) : null}
      </div>
      {folders.map(
        (folder) =>
          share.checkbox(folder.id) && (
            <div key={folder.id} className="flex items-center gap-2 border-b px-2 py-2 text-sm">
              {share.checkbox(folder.id)}
              <FolderIcon aria-hidden className="size-4" />
              <span className="flex-1 truncate">{folder.name}</span>
              <Menu>
                <MenuTrigger aria-label={folder.name}>⋯</MenuTrigger>
                <MenuPopup>{share.menu(folder.id)}</MenuPopup>
              </Menu>
            </div>
          ),
      )}
      {visible.length === 0 && folders.length > 0 ? null : visible.length === 0 ? (
        <p className="sws-empty" role="status">
          {!props.loaded
            ? "Loading artifacts…"
            : props.query.trim() !== "" || props.type !== "all" || props.recent || otherProjects?.on
              ? "Nothing matches. Clear the search or pick All."
              : "No artifacts yet. Reports, screenshots, pages and designs the threads produce show here."}
        </p>
      ) : props.view === "grid" ? (
        <ul className="sws-artifact-grid" aria-label="Artifacts">
          {visible.map((artifact) => (
            <li key={artifact.id} className="relative min-w-0">
              <span className="absolute top-2 left-2 z-10">{share.checkbox(artifact.id)}</span>
              <ul>
                <ArtifactCard
                  artifact={artifact}
                  environmentId={props.environmentId}
                  workspaceRoot={props.workspaceRoot}
                  now={now}
                  onOpen={() => open(artifact, visible)}
                  onPin={(on) => props.onPin(artifact.id, on)}
                  onOpenThread={props.onOpenThread}
                  extraItems={
                    <>
                      {share.menu(artifact.id)}
                      {props.extraItems?.(artifact)}
                    </>
                  }
                  windowed
                />
              </ul>
            </li>
          ))}
        </ul>
      ) : (
        <div
          ref={tableRef}
          className="sws-library-table sws-artifact-table"
          role="grid"
          aria-label="Artifacts"
          style={artifactColumnStyle(columns.widths) as CSSProperties}
        >
          <ArtifactTableHead
            sort={sort}
            onSort={onSort}
            widths={columns.widths}
            tableRef={tableRef}
            onCommit={columns.commit}
          />
          {visible.map((artifact, index) => (
            <div
              key={artifact.id}
              role="row"
              className="sws-library-row"
              data-pinned={artifact.pinned || undefined}
              data-missing={artifact.missing || undefined}
              style={{ "--sws-row-index": Math.min(index, 14) } as CSSProperties}
            >
              <span role="gridcell" className="sws-library-name flex items-center gap-2">
                {share.checkbox(artifact.id)}
                <button
                  type="button"
                  disabled={!canOpenArtifact(artifact)}
                  onClick={() => open(artifact, visible)}
                  aria-description={artifact.path ?? artifact.url ?? undefined}
                >
                  <ArtifactTypeTile artifact={artifact} />
                  <span className="sws-artifact-row-text">
                    <span className="sws-artifact-row-title">
                      <span className="sws-library-label">{artifact.title}</span>
                      {artifact.missing ? (
                        <span className="sws-artifact-missing-tag">Missing</span>
                      ) : null}
                      {artifact.path === null && artifact.url !== null ? (
                        <ExternalLinkIcon aria-hidden className="sws-library-external" />
                      ) : null}
                    </span>
                    <span className="sws-artifact-row-meta">
                      <span data-artifact-tone={artifactFilterOf(artifact)}>
                        {artifactTypeLabel(artifact)}
                      </span>
                      {artifactSubfolder(artifact) !== null ? (
                        <span>{artifactSubfolder(artifact)}</span>
                      ) : null}
                      {artifact.thread ? (
                        <span className="sws-artifact-row-thread">{artifact.thread.title}</span>
                      ) : artifact.otherProject ? (
                        <span className="sws-artifact-row-thread">
                          {artifact.otherProject.title}
                        </span>
                      ) : null}
                    </span>
                  </span>
                </button>
              </span>
              <span role="gridcell" className="sws-artifact-thread-cell">
                {artifact.thread ? (
                  props.onOpenThread ? (
                    <button
                      type="button"
                      onClick={() =>
                        props.onOpenThread!(
                          artifact.thread!.threadId,
                          artifact.thread!.environmentId,
                        )
                      }
                    >
                      {artifact.thread.title}
                    </button>
                  ) : (
                    artifact.thread.title
                  )
                ) : artifact.otherProject ? (
                  // Another project's file: its project, not a thread to open from here.
                  <span className="sws-artifact-project" data-artifact-project>
                    {artifact.otherProject.title}
                  </span>
                ) : artifact.increment ? (
                  artifact.increment
                ) : (
                  "--"
                )}
              </span>
              <span
                role="gridcell"
                className="sws-artifact-row-age"
                title={formatArtifactDate(artifact.updatedAt)}
              >
                {artifact.missing ? "Missing" : artifactAge(artifact.updatedAt, now)}
              </span>
              <span role="gridcell">
                {artifact.byteLength === null ? "--" : formatLibrarySize(artifact.byteLength)}
              </span>
              <span role="gridcell" className="sws-artifact-row-actions">
                <ArtifactPinButton
                  artifact={artifact}
                  onPin={(on) => props.onPin(artifact.id, on)}
                />
                <ArtifactMenu
                  artifact={artifact}
                  className="sws-artifact-more"
                  onOpen={() => open(artifact, visible)}
                  onPin={(on) => props.onPin(artifact.id, on)}
                  onOpenThread={props.onOpenThread}
                  extraItems={
                    <>
                      {share.menu(artifact.id)}
                      {props.extraItems?.(artifact)}
                    </>
                  }
                />
              </span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
