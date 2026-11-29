/**
 * The project's Artifacts: every artifact once (whiteboards, slides, sheets,
 * docs, forms, installed apps, designs, pages, images, links), pinned first,
 * then newest. A search box, a Recent toggle and one chip per type with its
 * count narrow it; the list's headers sort it, or a grid shows the cards.
 */
import type { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ClockIcon,
  ExternalLinkIcon,
  LayoutGridIcon,
  ListIcon,
  SearchIcon,
} from "lucide-react";
import { type CSSProperties, type ReactNode, type RefObject, useState } from "react";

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

function SortHeader(props: {
  readonly column: ArtifactSortColumn;
  readonly label: string;
  readonly sort: ArtifactSort;
  readonly onSort: (column: ArtifactSortColumn) => void;
}) {
  const active = props.sort.column === props.column;
  const Arrow = props.sort.descending ? ArrowDownIcon : ArrowUpIcon;
  return (
    <span
      role="columnheader"
      aria-sort={active ? (props.sort.descending ? "descending" : "ascending") : "none"}
    >
      <button
        type="button"
        className="sws-artifact-sort"
        data-active={active || undefined}
        onClick={() => props.onSort(props.column)}
      >
        {props.label}
        {active ? <Arrow aria-hidden /> : null}
      </button>
    </span>
  );
}

export function ProjectArtifactsLibrary(props: {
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
  const { open } = props;
  const [sort, setSort] = useState(DEFAULT_ARTIFACT_SORT);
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
            placeholder="Search by name, folder or thread"
            value={props.query}
            onChange={(event) => props.onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || props.query === "") return;
              event.stopPropagation();
              props.onQueryChange("");
            }}
          />
        </label>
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
      </div>
      {visible.length === 0 ? (
        <p className="sws-empty" role="status">
          {!props.loaded
            ? "Loading artifacts…"
            : props.query.trim() !== "" || props.type !== "all" || props.recent
              ? "Nothing matches. Clear the search or pick All."
              : "No artifacts yet. Reports, screenshots, pages and designs the threads produce show here."}
        </p>
      ) : props.view === "grid" ? (
        <ul className="sws-artifact-grid" aria-label="Artifacts">
          {visible.map((artifact) => (
            <ArtifactCard
              key={artifact.id}
              artifact={artifact}
              environmentId={props.environmentId}
              workspaceRoot={props.workspaceRoot}
              now={now}
              onOpen={() => open(artifact, visible)}
              onPin={(on) => props.onPin(artifact.id, on)}
              onOpenThread={props.onOpenThread}
              extraItems={props.extraItems?.(artifact)}
              windowed
            />
          ))}
        </ul>
      ) : (
        <div className="sws-library-table sws-artifact-table" role="grid" aria-label="Artifacts">
          <div className="sws-library-head" role="row">
            <SortHeader column="name" label="Name" sort={sort} onSort={onSort} />
            <SortHeader column="thread" label="Thread" sort={sort} onSort={onSort} />
            <SortHeader column="modified" label="Modified" sort={sort} onSort={onSort} />
            <SortHeader column="size" label="Size" sort={sort} onSort={onSort} />
            <span role="columnheader" className="sr-only">
              Actions
            </span>
          </div>
          {visible.map((artifact, index) => (
            <div
              key={artifact.id}
              role="row"
              className="sws-library-row"
              data-pinned={artifact.pinned || undefined}
              data-missing={artifact.missing || undefined}
              style={{ "--sws-row-index": Math.min(index, 14) } as CSSProperties}
            >
              <span role="gridcell" className="sws-library-name">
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
                  extraItems={props.extraItems?.(artifact)}
                />
              </span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
