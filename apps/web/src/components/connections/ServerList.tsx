import { ChevronRightIcon, SearchIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { ServerAvailability } from "./ServerAvailability";
import type { EnvironmentId, NativeTool } from "@specweave-studio/contracts";

import { useTx } from "../../i18n";
import { ConnectorOverlap, type AccountCheck } from "./AccountConnectors";
import { signInCommands } from "./addServer.logic";
import { SignInStep } from "./SignInStep";
import type { McpSignInView } from "./McpSignIn";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { toolLabels } from "./ConnectionMatrix";
import {
  collapsedServerGroups,
  filterServerRows,
  filterServerRowsByState,
  SERVER_LIST_SEARCH_ABOVE,
  SERVER_ROW_GROUPS,
  serverRowGroup,
  serverRowSteps,
  type ServerKind,
  type ServerListRow,
  type ServerRowAction,
  type ServerRowGroup,
  type ServerStateFilter,
} from "./serverRows";

const KIND_LABEL: Record<ServerKind, string> = {
  http: "Web address",
  stdio: "Program on this machine",
  sse: "Web address (SSE)",
  unknown: "Unknown kind",
};

const ACTIONS: ReadonlyArray<{ readonly id: ServerRowAction; readonly label: string }> = [
  { id: "disable", label: "Turn off" },
  { id: "enable", label: "Turn on" },
  { id: "remove", label: "Remove" },
];

const GROUP_TITLE: Record<ServerRowGroup, string> = {
  own: "Added by you",
  project: "This project",
  plugin: "From plugins",
  folder: "Only in other folders",
};

const STATE_FILTERS: ReadonlyArray<{ readonly id: ServerStateFilter; readonly label: string }> = [
  { id: "all", label: "All" },
  { id: "added", label: "Added" },
  { id: "off", label: "Off" },
];

/** How many names a collapsed group's header previews. */
const PREVIEW_NAMES = 4;

const toolLabel = (tool: NativeTool) => toolLabels[tool];

/** Where the entries Persi does not edit come from, one line per source. */
function originLines(row: ServerListRow, tx: ReturnType<typeof useTx>): ReadonlyArray<string> {
  const lines = new Set<string>();
  for (const entry of row.entries) {
    if (entry.origin.kind === "plugin")
      lines.add(
        tx("{tool}: from the {plugin} plugin", {
          tool: toolLabel(entry.tool),
          plugin: entry.origin.plugin,
        }),
      );
    else if (entry.origin.kind === "folder")
      lines.add(
        tx("{tool}: only in the folder {folder}", {
          tool: toolLabel(entry.tool),
          folder: entry.origin.folder,
        }),
      );
    else if (entry.origin.kind === "project")
      lines.add(tx("{tool}: from this project's folder", { tool: toolLabel(entry.tool) }));
  }
  return [...lines];
}

/** One server on one or two lines: what it is and the edits that reach every tool at once. */
function ServerRow({
  row,
  machine,
  account,
  signIn,
  busy,
  onAct,
  destination,
}: {
  readonly destination?: { environmentId: EnvironmentId; onChanged: () => void } | undefined;
  readonly row: ServerListRow;
  readonly machine: string;
  readonly account: AccountCheck | undefined;
  readonly signIn?: McpSignInView | undefined;
  readonly busy: boolean;
  readonly onAct?: ((row: ServerListRow, action: ServerRowAction) => void) | undefined;
}) {
  const tx = useTx();
  const manualEnable = row.entries.filter(
    (entry) =>
      entry.editable && entry.state === "disabled" && !entry.canTurnOn && !entry.copilotDisabled,
  );
  const check = signIn?.rowCheck(row.name);
  const commands = signInCommands(
    row.name,
    row.entries
      .filter(
        (entry) =>
          entry.state === "configured" && (entry.transport === "http" || entry.transport === "sse"),
      )
      .map((entry) => entry.tool),
  );
  const actions = onAct
    ? ACTIONS.filter((action) => serverRowSteps(row, action.id).length > 0)
    : [];
  const mixed = row.entries.some((entry) => entry.transport !== row.kind);
  const details = [
    ...(mixed ? [] : [tx(KIND_LABEL[row.kind])]),
    ...originLines(row, tx),
    ...manualEnable.map((entry) => tx("Turn it on in {tool}.", { tool: toolLabel(entry.tool) })),
  ];
  return (
    <li
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2"
      data-testid="server-row"
    >
      <div className="min-w-44 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <span className="font-medium [overflow-wrap:anywhere]">{row.name}</span>
          {row.off ? <Badge variant="outline">{tx("Off")}</Badge> : null}
          {row.thisProject ? <Badge variant="info">{tx("This project")}</Badge> : null}
          <ul
            className="flex flex-wrap items-start gap-x-3 gap-y-1.5"
            aria-label={tx("AI tools that have it")}
          >
            {row.entries.map((entry) => (
              <li key={entry.tool} className="flex min-w-0 flex-col items-start">
                <Badge variant="secondary">
                  {entry.state === "disabled" && !row.off
                    ? tx("{tool}, off", { tool: toolLabel(entry.tool) })
                    : entry.state === "invalid"
                      ? tx("{tool}, broken entry", { tool: toolLabel(entry.tool) })
                      : toolLabel(entry.tool)}
                </Badge>
                {mixed ? (
                  <span className="text-xs text-muted-foreground">
                    {tx(KIND_LABEL[entry.transport])}
                  </span>
                ) : null}
                {entry.state === "configured" ? signIn?.cell(row.name, entry.tool) : null}
              </li>
            ))}
          </ul>
        </div>
        {details.length > 0 ? (
          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {details.map((line, index) => (
              <span key={line}>
                {index > 0 ? <span aria-hidden> · </span> : null}
                {line}
              </span>
            ))}
          </p>
        ) : null}
        {row.entries
          .filter((entry) => entry.copilotDisabled || entry.geminiTrust)
          .map((entry) => (
            <ServerAvailability
              key={entry.id}
              machine={machine}
              copilotDisabled={entry.copilotDisabled}
              geminiTrust={entry.geminiTrust}
              target={
                destination && onAct ? { ...destination, connectionId: entry.id, busy } : undefined
              }
            />
          ))}
        {row.entries.some((entry) => account?.matches(entry.endpointId)) ? (
          <ConnectorOverlap machine={machine} />
        ) : null}
      </div>
      {check || actions.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {check}
          {actions.map((action) => (
            <Button
              key={action.id}
              variant="outline"
              size="sm"
              disabled={busy}
              aria-label={`${tx(action.label)}: ${row.name}`}
              onClick={() => onAct?.(row, action.id)}
            >
              {tx(action.label)}
            </Button>
          ))}
        </div>
      ) : null}
      <SignInStep details machines={[{ id: machine, machine, commands }]} />
    </li>
  );
}

/**
 * The servers on the machine, grouped by where they come from: the owner's own
 * first, then the project's, then plugins and other folders, which start
 * collapsed on a long list because Persi does not edit them.
 */
export function ServerList({
  rows,
  account,
  visible,
  initialQuery = "",
  signIn,
  machine,
  busy,
  canAdd,
  onAct,
  destination,
}: {
  readonly destination?: { environmentId: EnvironmentId; onChanged: () => void } | undefined;
  readonly rows: ReadonlyArray<ServerListRow>;
  readonly account?: AccountCheck;
  readonly visible: boolean;
  readonly initialQuery?: string;
  readonly signIn?: McpSignInView;
  readonly machine: string;
  readonly busy: boolean;
  readonly canAdd: boolean;
  /** Absent when this sign-in may not change the machine's files. */
  readonly onAct?: ((row: ServerListRow, action: ServerRowAction) => void) | undefined;
}) {
  const tx = useTx();
  const [query, setQuery] = useState(initialQuery);
  const [state, setState] = useState<ServerStateFilter>("all");
  // Groups the person opened (true) or closed (false); the rest follow collapsedServerGroups.
  const [chosen, setChosen] = useState<ReadonlyMap<ServerRowGroup, boolean>>(new Map());
  const listRef = useRef<HTMLDivElement>(null);
  // Manage remounts the filtered list. Reveal it without opening the phone keyboard.
  useLayoutEffect(() => {
    if (!initialQuery) return;
    listRef.current?.focus({ preventScroll: true });
    listRef.current?.scrollIntoView?.({ block: "start", inline: "nearest" });
  }, [initialQuery]);
  // Keep the list filters while comparing tools, without rendering duplicate controls.
  if (!visible) return null;
  if (rows.length === 0)
    return (
      <div
        className="rounded-lg border border-dashed border-border px-4 py-5 text-center"
        data-testid="server-list-empty"
      >
        <p className="text-sm font-medium">{tx("No MCP servers on {machine} yet", { machine })}</p>
        {canAdd ? (
          <p className="text-xs text-muted-foreground">
            {tx("Pick one below, or paste what the server's setup page gives you.")}
          </p>
        ) : null}
      </div>
    );
  const searching = query.trim() !== "";
  const narrowed = searching || state !== "all";
  const shown = filterServerRowsByState(filterServerRows(rows, query, toolLabel), state);
  const offCount = rows.filter((row) => row.off).length;
  const counts: Record<ServerStateFilter, number> = {
    all: rows.length,
    added: rows.length - offCount,
    off: offCount,
  };
  const startCollapsed = collapsedServerGroups(rows);
  const groups = SERVER_ROW_GROUPS.map((group) => ({
    group,
    rows: shown.filter((row) => serverRowGroup(row) === group),
  })).filter((entry) => entry.rows.length > 0);
  // Headers only when the full list has more than one source.
  const headed = new Set(rows.map(serverRowGroup)).size > 1;
  // A search or filter shows every match, so headers do not collapse while one is on.
  const isOpen = (group: ServerRowGroup) =>
    !headed || narrowed || (chosen.get(group) ?? !startCollapsed.has(group));
  const toggle = (group: ServerRowGroup) =>
    setChosen((current) => new Map(current).set(group, !isOpen(group)));
  const toolbar = rows.length > SERVER_LIST_SEARCH_ABOVE || query !== "" || state !== "all";
  return (
    <div ref={listRef} tabIndex={-1} className="scroll-mt-4 space-y-2" data-testid="server-list">
      {toolbar ? (
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex h-7.5 min-w-0 flex-[1_1_15rem] items-center gap-1.5 rounded-md border border-input bg-background px-2.5 focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-ring">
            <SearchIcon aria-hidden className="size-3.5 text-muted-foreground" />
            <input
              type="search"
              className="min-w-0 flex-1 border-0 bg-transparent text-compact outline-none"
              value={query}
              placeholder={tx("Search servers")}
              aria-label={tx("Search servers")}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {offCount > 0 || state !== "all" ? (
            <div
              className="flex flex-wrap items-center gap-1"
              role="group"
              aria-label={tx("Show servers")}
            >
              {STATE_FILTERS.map((filter) => (
                <button
                  key={filter.id}
                  type="button"
                  className="inline-flex h-6.5 cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 text-xs whitespace-nowrap text-muted-foreground hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring aria-pressed:border-foreground/35 aria-pressed:bg-foreground/10 aria-pressed:font-medium aria-pressed:text-foreground"
                  aria-pressed={state === filter.id}
                  onClick={() => setState(filter.id)}
                >
                  {tx(filter.label)}
                  <span className="text-muted-foreground tabular-nums">{counts[filter.id]}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      {shown.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          {searching ? tx("No server matches the search.") : tx("No server matches this filter.")}
        </p>
      ) : (
        <div className="divide-y divide-border/60 rounded-lg border border-border/60">
          {groups.map(({ group, rows: groupRows }) => {
            const open = isOpen(group);
            return (
              <section key={group} data-testid="server-group" data-group={group}>
                {headed && narrowed ? (
                  <h4 className="flex min-w-0 items-center gap-2 bg-muted/40 px-3 py-1.5 text-xs font-medium text-muted-foreground">
                    <span className="shrink-0 text-foreground">{tx(GROUP_TITLE[group])}</span>
                    <span className="shrink-0 tabular-nums">{groupRows.length}</span>
                  </h4>
                ) : headed ? (
                  <button
                    type="button"
                    className="flex w-full min-w-0 items-center gap-2 bg-muted/40 px-3 py-1.5 text-left text-xs font-medium text-muted-foreground hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-ring"
                    aria-expanded={open}
                    onClick={() => toggle(group)}
                  >
                    <ChevronRightIcon
                      aria-hidden
                      className={`size-3.5 shrink-0 transition-transform ${open ? "rotate-90" : ""}`}
                    />
                    <span className="shrink-0 text-foreground">{tx(GROUP_TITLE[group])}</span>
                    <span className="shrink-0 tabular-nums">{groupRows.length}</span>
                    {open ? null : (
                      <span className="min-w-0 truncate font-normal">
                        {groupRows
                          .slice(0, PREVIEW_NAMES)
                          .map((row) => row.name)
                          .join(", ")}
                        {groupRows.length > PREVIEW_NAMES ? ", …" : ""}
                      </span>
                    )}
                  </button>
                ) : null}
                {open ? (
                  <ul className="divide-y divide-border/60 border-t border-border/60 first:border-t-0">
                    {groupRows.map((row) => (
                      <ServerRow
                        key={row.name}
                        row={row}
                        account={account}
                        machine={machine}
                        signIn={signIn}
                        busy={busy}
                        destination={destination}
                        onAct={onAct}
                      />
                    ))}
                  </ul>
                ) : null}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
