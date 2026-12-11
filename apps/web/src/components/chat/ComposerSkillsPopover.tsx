import { useTx } from "../../i18n";
import type {
  EnvironmentId,
  ProjectId,
  ProjectSkillsSnapshot,
  ServerProviderSkill,
  ThreadId,
} from "@specweave-studio/contracts";
import { Link } from "@tanstack/react-router";
import { GraduationCapIcon, RefreshCwIcon, SearchIcon, TriangleAlertIcon } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { FeatureSlot, lazyFeature } from "../LazyFeature";
import { SkillsPager } from "../skills/SkillsPager";
import type { ProviderInstanceEntry } from "../../providerInstances";
import type { TimelineEntry } from "../../session-logic";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { projectWorkspace } from "../../studio/projectWorkspace";
import { useSettingsProjectGroups } from "../settings/useSettingsProjectGroups";
import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { composerFloatingLayerProps } from "./composerEventScope";
import {
  buildComposerSkillGroups,
  composerSkillCatalog,
  collectSessionSkillUses,
  COMPOSER_SKILLS_SEARCH_THRESHOLD,
  composerSkillsDiscoveryError,
  composerSkillsFailureReason,
  composerSkillsHeading,
  composerSkillsListScope,
  composerSkillsRescanPlan,
  composerSkillsSourceLine,
  composerSkillsUntrustedNote,
  composerSkillsVersionsNote,
  countSessionSkillsUsed,
  pageComposerSkillGroups,
  type ComposerSkillItem,
  type SessionSkillUse,
  sessionSkillUsesKey,
} from "./ComposerSkillsPopover.logic";

/** Skills a thread's loaded timeline used, kept equal between renders when nothing new was used. */
export function useSessionSkillUses(
  entries: ReadonlyArray<TimelineEntry>,
): ReadonlyArray<SessionSkillUse> {
  const uses = useMemo(() => collectSessionSkillUses(entries), [entries]);
  const last = useRef<{ key: string; uses: ReadonlyArray<SessionSkillUse> } | null>(null);
  const key = sessionSkillUsesKey(uses);
  if (last.current?.key !== key) last.current = { key, uses };
  return last.current.uses;
}

const EMPTY_USES: ReadonlyArray<SessionSkillUse> = [];

export interface ComposerSkillsPopoverProps {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  /** The thread's folder: its worktree, else the project root. */
  readonly cwd: string | null;
  /** The server thread `cwd` belongs to, so the server checks only that thread. */
  readonly threadId?: ThreadId | null | undefined;
  readonly provider: ProviderInstanceEntry | undefined;
  /** The thread's selected model, the default for generating a new skill. */
  readonly model?: string | undefined;
  readonly machineLabel: string;
  readonly skills: ReadonlyArray<ServerProviderSkill>;
  readonly uses?: ReadonlyArray<SessionSkillUse> | undefined;
}

// Writing a new skill is rare; its sheet (and YAML parsing) loads when it opens.
const SkillAuthoringSheet = lazyFeature(() =>
  import("../skills/SkillAuthoringSheet").then((module) => module.SkillAuthoringSheet),
);

export const ComposerSkillsPopover = memo(function ComposerSkillsPopover(
  props: ComposerSkillsPopoverProps,
) {
  const tx = useTx();
  const [open, setOpen] = useState(false);
  const [authoringOpen, setAuthoringOpen] = useState(false);
  // The sheet mounts on its first open and stays, so closing it still animates.
  const [authoringMounted, setAuthoringMounted] = useState(false);
  const context = `${props.environmentId}:${props.projectId}:${props.cwd}:${props.provider?.instanceId}`;
  const [resolved, setResolved] = useState<{
    context: string;
    snapshot: ProjectSkillsSnapshot;
  } | null>(null);
  const setSnapshot = useCallback(
    (snapshot: ProjectSkillsSnapshot) => setResolved({ context, snapshot }),
    [context],
  );
  const catalog = composerSkillCatalog(
    props.skills,
    props.provider?.instanceId ?? null,
    resolved?.context === context ? resolved.snapshot : null,
  );
  const count = catalog.length;
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        {/* An icon on the composer's line: the machine and the model need the room more.
            The count is in the tooltip, the accessible name and the panel's header. */}
        <Tooltip>
          <TooltipTrigger
            render={
              <PopoverTrigger
                render={
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost-muted"
                    className="shrink-0"
                    data-testid="composer-skills-trigger"
                    aria-label={`Skills: ${count} total`}
                  />
                }
              />
            }
          >
            <GraduationCapIcon aria-hidden="true" />
          </TooltipTrigger>
          <TooltipPopup side="top">{`${tx("Skills")}: ${count}`}</TooltipPopup>
        </Tooltip>
        <PopoverPopup
          {...composerFloatingLayerProps}
          side="top"
          align="end"
          padding="none"
          width="md"
          className="text-left whitespace-normal"
        >
          {open ? (
            <ComposerSkillsPanel
              key={`${props.environmentId}:${props.projectId}:${props.cwd}:${props.provider?.instanceId}`}
              {...props}
              onCreate={() => {
                setOpen(false);
                setAuthoringMounted(true);
                setAuthoringOpen(true);
              }}
              onSnapshot={setSnapshot}
            />
          ) : null}
        </PopoverPopup>
      </Popover>
      {props.projectId && authoringMounted ? (
        <FeatureSlot
          feature={SkillAuthoringSheet}
          placement="overlay"
          onDismiss={() => setAuthoringOpen(false)}
        >
          <SkillAuthoringSheet
            environmentId={props.environmentId}
            projectId={props.projectId}
            cwd={props.cwd ?? undefined}
            threadId={props.threadId ?? undefined}
            machineLabel={props.machineLabel}
            initialInstanceId={props.provider?.instanceId}
            initialModel={props.model}
            open={authoringOpen}
            onOpenChange={setAuthoringOpen}
          />
        </FeatureSlot>
      ) : null}
    </>
  );
});

const retainedSkillSearch = new Map<string, string>();

function ComposerSkillsPanel(
  props: ComposerSkillsPopoverProps & {
    onCreate: () => void;
    onSnapshot: (snapshot: ProjectSkillsSnapshot) => void;
  },
) {
  const tx = useTx();
  const [rescan, setRescan] = useState(false);
  const searchKey = `${props.environmentId}:${props.projectId}:${props.threadId ?? ""}:${props.cwd ?? ""}:${props.provider?.instanceId ?? ""}`;
  const [search, setSearch] = useState(() => retainedSkillSearch.get(searchKey) ?? "");
  const [pageNumber, setPageNumber] = useState(1);
  const rememberSearch = (value: string) => {
    setSearch(value);
    // A new query starts on its first page.
    setPageNumber(1);
    retainedSkillSearch.delete(searchKey);
    retainedSkillSearch.set(searchKey, value);
    if (retainedSkillSearch.size > 32)
      retainedSkillSearch.delete(retainedSkillSearch.keys().next().value!);
  };
  const query = useEnvironmentQuery(
    props.projectId
      ? projectWorkspace.skills({
          environmentId: props.environmentId,
          input: {
            projectId: props.projectId,
            ...(props.cwd ? { cwd: props.cwd } : {}),
            ...(props.cwd && props.threadId ? { threadId: props.threadId } : {}),
            ...(rescan ? { refresh: true } : {}),
          },
        })
      : null,
  );
  // The first Rescan switches the query key; keep the last answer while it scans.
  const lastSnapshot = useRef(query.data);
  if (query.data) lastSnapshot.current = query.data;
  const snapshot = query.data ?? lastSnapshot.current;
  useEffect(() => {
    if (snapshot) props.onSnapshot(snapshot);
  }, [snapshot, props.onSnapshot]);
  const catalog = useMemo(
    () => composerSkillCatalog(props.skills, props.provider?.instanceId ?? null, snapshot ?? null),
    [props.skills, props.provider?.instanceId, snapshot],
  );
  const projectGroups = useSettingsProjectGroups();
  const projectGroup = projectGroups.find((group) =>
    group.memberProjects.some(
      (member) => member.environmentId === props.environmentId && member.id === props.projectId,
    ),
  );
  const projectMember = projectGroup?.memberProjects.find(
    (member) => member.environmentId === props.environmentId && member.id === props.projectId,
  );
  const settingsSearch = {
    machine: props.environmentId,
    ...(props.projectId ? { skillContext: `${props.environmentId}:${props.projectId}` } : {}),
    ...(projectGroup ? { project: projectGroup.projectKey } : {}),
    ...(projectMember ? { checkout: projectMember.physicalProjectKey } : {}),
    ...(props.provider ? { agent: props.provider.instanceId } : {}),
    ...(props.cwd && props.threadId
      ? {
          skillCwd: props.cwd,
          skillThread: props.threadId,
        }
      : {}),
  };
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [refreshing, setRefreshing] = useState(false);
  // A repeat Rescan revalidates a key that already has data, which the query
  // may not report as pending; stay busy until an answer newer than the click.
  const [awaitingSince, setAwaitingSince] = useState<number | null>(null);
  const awaitingServer =
    awaitingSince !== null && query.error === null && query.dataUpdatedAt < awaitingSince;
  const failureReason = composerSkillsFailureReason(query.failure);

  const instanceId = props.provider?.instanceId ?? null;
  const agent = props.provider?.displayName ?? "Agent";
  const uses = props.uses ?? EMPTY_USES;
  // No project, or a failed read: the inventory will not answer, so nothing is "checking".
  const snapshotPending = props.projectId !== null && query.error === null;
  // Search every skill first; the page is cut from what matched.
  const allGroups = useMemo(
    () =>
      buildComposerSkillGroups({
        skills: catalog,
        instanceId,
        snapshot: snapshot ?? null,
        snapshotPending,
        uses,
        query: search,
      }),
    [instanceId, catalog, search, snapshot, snapshotPending, uses],
  );
  const paged = useMemo(
    () => pageComposerSkillGroups(allGroups, pageNumber),
    [allGroups, pageNumber],
  );
  const groups = paged.groups;
  const discoveryError = composerSkillsDiscoveryError({
    providerStatus: props.provider?.snapshot.status ?? null,
    providerMessage: props.provider?.snapshot.message ?? null,
    instanceId,
    snapshot: snapshot ?? null,
  });
  const busy = query.isPending || refreshing || awaitingServer;
  const plan = composerSkillsRescanPlan({
    projectId: props.projectId,
    failureReason,
    hasSnapshot: snapshot != null,
    instanceId,
    cwd: props.cwd,
  });
  const onRescan = () => {
    if (plan.server) {
      // The server's Rescan asks every agent for a fresh folder scan, which
      // also refreshes the composer's own list.
      if (rescan) {
        setAwaitingSince(Date.now());
        query.refresh();
      } else setRescan(true);
    } else if (props.projectId) {
      // The folder may be recorded by now; asking again is one thread lookup.
      query.refresh();
    }
    if (plan.providers && instanceId && props.cwd) {
      setRefreshing(true);
      void refreshProviders({
        environmentId: props.environmentId,
        input: { instanceId, cwd: props.cwd, fresh: true },
      }).finally(() => setRefreshing(false));
    }
  };
  const usedCount = countSessionSkillsUsed(catalog, uses);
  const heading = composerSkillsHeading({
    agent,
    machine: props.machineLabel.trim() || null,
    cwd: props.cwd,
  });
  const showSearch = props.skills.length > COMPOSER_SKILLS_SEARCH_THRESHOLD;
  const empty = groups.length === 0;
  const total = catalog.length;
  const enabled = catalog.filter((skill) => skill.enabled).length;
  // Counted over every match, not over the page shown.
  const matching = allGroups.reduce(
    (sum, group) => sum + group.items.filter((item) => !item.missing).length,
    0,
  );
  const workspaceSnapshot = props.provider?.snapshot.workspaceSnapshots?.find(
    (entry) => entry.cwd === props.cwd,
  );
  const sourceLine = composerSkillsSourceLine({
    agent,
    machine: props.machineLabel.trim() || null,
    listScope: composerSkillsListScope({
      skills: props.skills,
      workspaceDiscovery: workspaceSnapshot?.skillsDiscovery,
    }),
  });
  const untrustedNote = composerSkillsUntrustedNote({
    agent,
    workspace: workspaceSnapshot,
    provider: props.provider?.snapshot,
  });

  return (
    <div className="flex max-h-[min(28rem,70vh)] flex-col" data-testid="composer-skills-popover">
      <div className="flex flex-col gap-0.5 border-b px-3 pt-2.5 pb-2">
        <div className="truncate font-medium text-xs">{heading}</div>
        <div className="text-2xs text-muted-foreground tabular-nums">
          {search.trim()
            ? `${matching} of ${total} skills`
            : `${total} skill${total === 1 ? "" : "s"}`}
          {` · ${enabled} enabled${total > enabled ? ` · ${total - enabled} off` : ""}`}
          {usedCount > 0 ? ` · ${usedCount} used` : ""}
        </div>
        {total > 0 ? (
          <div
            className="text-2xs text-muted-foreground text-pretty"
            data-testid="composer-skills-source"
          >
            {sourceLine}
          </div>
        ) : null}
        {untrustedNote ? (
          <div
            className="text-2xs text-warning-foreground text-pretty"
            data-testid="composer-skills-untrusted"
          >
            {untrustedNote}
          </div>
        ) : null}
      </div>
      {showSearch ? (
        <div className="relative border-b px-2 py-1.5">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-4 z-10 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            size="sm"
            value={search}
            onChange={(event) => rememberSearch(event.currentTarget.value)}
            placeholder={tx("Search skills")}
            aria-label={tx("Search skills")}
            className="w-full"
            style={{ paddingLeft: "1.75rem" }}
          />
        </div>
      ) : null}
      {discoveryError ? (
        <div
          role="alert"
          className="flex items-start gap-1.5 border-b bg-destructive/6 px-3 py-2 text-2xs text-destructive-foreground"
        >
          <TriangleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 text-pretty">
            {props.skills.length === 0
              ? `Skills could not be listed. ${discoveryError}`
              : `The list may be out of date. ${discoveryError}`}
          </span>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {empty && !(discoveryError && props.skills.length === 0) ? (
          <p className="px-3 py-3 text-xs text-muted-foreground">
            {search.trim() ? tx("No skills match.") : `The list read from ${agent} has no skills.`}
          </p>
        ) : null}
        {groups.map((group) => (
          <section key={group.id} aria-label={group.label} className="py-1">
            <h3 className="px-3 pb-0.5 font-medium text-2xs text-muted-foreground uppercase tracking-wide">
              {group.label}
              <span className="ms-1 tabular-nums">{group.total ?? group.items.length}</span>
            </h3>
            {group.id === "system" ? (
              <p className="px-3 pb-1 text-2xs text-muted-foreground">
                {tx("Built into the agent, such as Codex skills in ~/.codex/skills/.system.")}
              </p>
            ) : null}
            <ul>
              {group.items.map((item) => (
                <ComposerSkillRow
                  key={`${group.id}:${item.name}:${item.path ?? ""}`}
                  item={item}
                  settingsSearch={settingsSearch}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
      <SkillsPager
        page={paged.page}
        onPage={setPageNumber}
        label={tx("skills")}
        className="border-t px-3 py-1.5"
      />
      {query.error && !snapshot ? (
        <div className="border-t px-3 py-1.5 text-2xs text-muted-foreground">
          {composerSkillsVersionsNote({ reason: failureReason, error: query.error })}
        </div>
      ) : null}
      <div className="flex items-center justify-between gap-2 border-t px-2 py-1.5">
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={busy || (!plan.server && !plan.providers)}
          onClick={onRescan}
        >
          {busy ? <Spinner className="size-3.5" /> : <RefreshCwIcon aria-hidden="true" />}
          {tx("Rescan")}
        </Button>
        {props.projectId ? (
          <Button type="button" size="xs" variant="outline" onClick={props.onCreate}>
            New skill
          </Button>
        ) : null}
        <Link
          to="/settings/skills"
          search={settingsSearch}
          className="rounded-sm px-1.5 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          {tx("Open Skills settings")}
        </Link>
      </div>
    </div>
  );
}

function ComposerSkillRow({
  item,
  settingsSearch,
}: {
  item: ComposerSkillItem;
  settingsSearch: Record<string, string>;
}) {
  const tx = useTx();
  const label = (
    <>
      <span
        className={cn("block truncate", !item.enabled && "opacity-50")}
        data-testid="composer-skill-label"
      >
        <span className={cn("font-medium", !item.enabled && "line-through decoration-1")}>
          {item.displayName}
        </span>
      </span>
      {item.detail ? (
        <span
          className="line-clamp-2 text-2xs text-muted-foreground text-pretty"
          data-testid="composer-skill-detail"
          data-version-source={item.version?.source ?? "none"}
          data-location={item.location.kind}
        >
          {item.detail}
        </span>
      ) : null}
    </>
  );
  return (
    <li
      className="flex min-w-0 items-center gap-2 px-3 py-1 text-xs"
      data-skill-name={item.name}
      data-skill-enabled={item.enabled ? "true" : "false"}
      data-skill-level={item.level}
    >
      {item.inSettings ? (
        <Link
          to="/settings/skills"
          search={{ ...settingsSearch, skill: item.settingsName ?? item.name }}
          className="min-w-0 flex-1 rounded-sm py-0.5 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          aria-label={`Open ${item.displayName} in Skills settings`}
        >
          {label}
        </Link>
      ) : (
        // No file was found for it, so Settings has no row to open.
        <span className="min-w-0 flex-1 py-0.5">{label}</span>
      )}
      {item.version?.note === "copies differ" ? (
        <Link
          to="/settings/skills"
          search={{
            ...settingsSearch,
            skill: item.settingsName ?? item.name,
            skillView: "compare",
          }}
          aria-label={`Compare copies of ${item.displayName}`}
          className="shrink-0 rounded-sm text-2xs text-warning-foreground underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
        >
          copies differ
        </Link>
      ) : null}
      {!item.enabled ? (
        <>
          <span className="shrink-0 text-2xs text-muted-foreground">{tx("off")}</span>
          {item.inSettings ? (
            <Link
              to="/settings/skills"
              search={{ ...settingsSearch, skill: item.settingsName ?? item.name }}
              className="shrink-0 rounded-sm text-2xs text-muted-foreground underline underline-offset-2 outline-none hover:text-foreground focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`Manage ${item.displayName} in Skills settings`}
              data-testid="composer-skill-manage"
            >
              {tx("Manage")}
            </Link>
          ) : null}
        </>
      ) : null}
      <Badge
        variant={item.missing || item.level === "several" ? "warning" : "outline"}
        className={cn(
          "shrink-0",
          (item.level === "unknown" || item.level === "pending" || item.level === "unread") &&
            "text-muted-foreground",
        )}
        data-testid="composer-skill-level"
      >
        {item.levelLabel}
      </Badge>
    </li>
  );
}
