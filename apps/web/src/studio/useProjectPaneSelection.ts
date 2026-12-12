import { scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { toastManager } from "../components/ui/toast";
import {
  readThreadShells,
  useEnvironmentShellLive,
  useThreadProjection,
  useThreadStatus,
} from "../state/entities";
import { buildThreadRouteParams } from "../threadRoutes";
import type { ProjectThreadOpenOptions } from "./projectMessageRouting";
import { isNestedSubagentThread, subagentHostThread } from "./threadSubagents";
import {
  paneSelectionCorrection,
  projectPaneThread,
  type ProjectPaneScope,
} from "./projectPaneThreads";

export interface SelectThreadOptions extends ProjectThreadOpenOptions {
  /** Replace the history entry: for corrections the user did not ask for. */
  readonly replace?: boolean;
  readonly environmentId?: EnvironmentId;
}
export type SelectProjectThread = (
  threadId: ThreadId | null,
  options?: SelectThreadOptions,
) => void;

/**
 * The thread open in a project's right panel: which shell it is, how a link opens
 * one there, and how a `?thread=` the panel cannot show is put right. The
 * project's coordinator never opens there: it is the main conversation, so a
 * link to it clears the panel's thread and shows the main conversation instead.
 */
export function useProjectPaneSelection(input: {
  readonly shells: readonly EnvironmentThreadShell[];
  readonly scope: ProjectPaneScope;
  readonly selected: ThreadId | null;
  readonly selectedEnvironmentId?: string | null;
  readonly restoringThread?: boolean;
  /** The URL also asks for a whiteboard here, which a thread it names never takes away. */
  readonly whiteboardRequested?: boolean;
  readonly setSelected: SelectProjectThread;
  readonly setOverviewOpen: (open: boolean) => void;
  /** Where to hand the keyboard back when the opened thread is left. */
  readonly lastOpened: RefObject<ThreadId | null>;
  /** Every host has answered and archived threads have loaded. */
  readonly threadsLoaded: boolean;
  /** Brings the main coordinator conversation into view, for a link that names it. */
  readonly onShowCoordinator: () => void;
  /**
   * A subagent never opens as a thread: a link to one opens the thread that
   * started it, with the subagent's transcript peeking over it.
   */
  readonly onPeekSubagent?: (hostThreadId: ThreadId, subagentThreadId: ThreadId) => void;
}) {
  const { shells, scope, selected, setSelected, threadsLoaded } = input;
  const navigate = useNavigate();
  // Subagents and forks of this project's threads open here too, whatever their project id.
  const decision = useMemo(
    () =>
      selected === null
        ? null
        : projectPaneThread(
            shells,
            scope,
            selected,
            input.selectedEnvironmentId ?? scope.environmentId,
          ),
    [scope, selected, shells, input.selectedEnvironmentId],
  );
  const coordinatorIds = useMemo(() => paneCoordinatorIds(scope), [scope]);
  const missingTargetEnvironmentId = (input.selectedEnvironmentId ??
    scope.environmentId) as EnvironmentId;
  const isTargetMemberEnvironment =
    missingTargetEnvironmentId === scope.environmentId ||
    (scope.members?.some((member) => member.environmentId === missingTargetEnvironmentId) ?? false);
  const loadedTargetShell = useMemo(
    () =>
      selected === null
        ? null
        : (shells.find(
            (shell) => shell.environmentId === missingTargetEnvironmentId && shell.id === selected,
          ) ?? null),
    [missingTargetEnvironmentId, selected, shells],
  );
  const hasLoadedShellOnTarget = loadedTargetShell !== null;
  const loadedNestedSubagent =
    loadedTargetShell !== null &&
    loadedTargetShell.deletedAt === null &&
    isTargetMemberEnvironment &&
    isNestedSubagentThread(loadedTargetShell, coordinatorIds)
      ? loadedTargetShell
      : null;
  const loadedNestedSubagentHost = useMemo(() => {
    if (loadedNestedSubagent === null) return null;
    const byId = new Map(
      shells
        .filter((shell) => shell.environmentId === loadedNestedSubagent.environmentId)
        .map((shell) => [shell.id as string, shell]),
    );
    const host = subagentHostThread(loadedNestedSubagent, (id) => byId.get(id), coordinatorIds);
    if (host === null) return null;
    return projectPaneThread(shells, scope, host.id, host.environmentId).kind === "pane"
      ? host
      : null;
  }, [coordinatorIds, loadedNestedSubagent, scope, shells]);
  const loadedNestedSubagentHasCompleteChain = useMemo(() => {
    if (loadedNestedSubagent === null) return false;
    const byId = new Map(
      shells
        .filter((shell) => shell.environmentId === loadedNestedSubagent.environmentId)
        .map((shell) => [shell.id as string, shell]),
    );
    return subagentHostThread(loadedNestedSubagent, (id) => byId.get(id), coordinatorIds) !== null;
  }, [coordinatorIds, loadedNestedSubagent, shells]);
  const needsLoadedSubagentAncestors =
    loadedNestedSubagent !== null &&
    !loadedNestedSubagentHasCompleteChain &&
    !input.restoringThread;
  const shouldHydrateMissingTarget =
    selected !== null &&
    !input.restoringThread &&
    !hasLoadedShellOnTarget &&
    (decision?.kind === "unknown" ||
      (decision?.kind === "elsewhere" &&
        decision.environmentId === missingTargetEnvironmentId &&
        isTargetMemberEnvironment));
  // Hydrate an omitted compact-shell target (or missing intermediate ancestors
  // of a loaded nested leaf) as soon as its own environment is live, even if
  // another paired machine is offline and `threadsLoaded` is false.
  const missingTargetEnvironmentLive = useEnvironmentShellLive(
    shouldHydrateMissingTarget || needsLoadedSubagentAncestors ? missingTargetEnvironmentId : null,
  );
  const missingTargetReady = threadsLoaded || missingTargetEnvironmentLive;
  const missingTargetRef = useMemo(
    () =>
      shouldHydrateMissingTarget && missingTargetReady
        ? scopeThreadRef(missingTargetEnvironmentId, selected)
        : null,
    [missingTargetEnvironmentId, missingTargetReady, selected, shouldHydrateMissingTarget],
  );
  const missingTargetProjection = useThreadProjection(missingTargetRef);
  const missingTargetStatus = useThreadStatus(missingTargetRef);
  const missingLoadedThread =
    missingTargetRef !== null && missingTargetProjection?.projection.thread.id === selected
      ? missingTargetProjection.projection.thread
      : null;

  // Multi-level omitted historical subagent chains (`host -> idle middle -> idle leaf`)
  // hydrate omitted intermediate ancestors on demand until a loaded host shell is reached.
  const selectionKey = selected === null ? null : `${missingTargetEnvironmentId}:${selected}`;
  const [ancestorCache, setAncestorCache] = useState<{
    readonly key: string | null;
    readonly loaded: ReadonlyMap<string, HydratedAncestor>;
    readonly dead: ReadonlySet<string>;
  }>({ key: null, loaded: EMPTY_ANCESTORS, dead: EMPTY_DEAD_ANCESTORS });
  const activeLoadedAncestors =
    ancestorCache.key === selectionKey ? ancestorCache.loaded : EMPTY_ANCESTORS;
  const activeDeadAncestors =
    ancestorCache.key === selectionKey ? ancestorCache.dead : EMPTY_DEAD_ANCESTORS;

  const subagentSeed = useMemo(() => {
    if (needsLoadedSubagentAncestors && loadedNestedSubagent !== null) {
      return {
        id: loadedNestedSubagent.id,
        deleted: loadedNestedSubagent.deletedAt !== null,
        purpose: loadedNestedSubagent.source?.purpose,
        lineage: loadedNestedSubagent.lineage,
      };
    }
    if (missingLoadedThread !== null) {
      return {
        id: missingLoadedThread.id,
        deleted: missingLoadedThread.deletedAt !== null,
        purpose: missingLoadedThread.purpose,
        lineage: missingLoadedThread.lineage,
      };
    }
    return null;
  }, [loadedNestedSubagent, missingLoadedThread, needsLoadedSubagentAncestors]);

  const missingSubagentResolution = useMemo(() => {
    if (
      subagentSeed === null ||
      subagentSeed.deleted ||
      !isNestedSubagentThread(
        {
          lineage: subagentSeed.lineage,
          source: { purpose: subagentSeed.purpose } as EnvironmentThreadShell["source"],
        },
        coordinatorIds,
      )
    ) {
      return null;
    }
    const byId = new Map(
      shells
        .filter((shell) => shell.environmentId === missingTargetEnvironmentId)
        .map((shell) => [shell.id as string, shell]),
    );
    const visited = new Set<string>([subagentSeed.id]);
    let currentId: ThreadId | null = subagentSeed.lineage.parentThreadId;
    for (let step = 0; currentId !== null && step < MAX_SUBAGENT_ANCESTOR_STEPS; step += 1) {
      if (visited.has(currentId)) return { kind: "outside" as const };
      visited.add(currentId);
      const shell = byId.get(currentId);
      if (shell) {
        if (!isNestedSubagentThread(shell, coordinatorIds)) {
          const hostDecision = projectPaneThread(shells, scope, shell.id, shell.environmentId);
          return hostDecision.kind === "pane"
            ? { kind: "found" as const, host: shell, subagentId: subagentSeed.id }
            : { kind: "outside" as const };
        }
        currentId = shell.lineage.parentThreadId;
        continue;
      }
      const hydrated = activeLoadedAncestors.get(currentId);
      if (hydrated) {
        if (
          hydrated.deleted ||
          !isNestedSubagentThread(
            {
              lineage: hydrated.lineage,
              source: { purpose: hydrated.purpose } as EnvironmentThreadShell["source"],
            },
            coordinatorIds,
          )
        ) {
          return { kind: "outside" as const };
        }
        currentId = hydrated.lineage.parentThreadId;
        continue;
      }
      if (activeDeadAncestors.has(currentId)) {
        return { kind: "outside" as const };
      }
      return { kind: "need-ancestor" as const, ancestorId: currentId };
    }
    return { kind: "outside" as const };
  }, [
    activeDeadAncestors,
    activeLoadedAncestors,
    coordinatorIds,
    subagentSeed,
    missingTargetEnvironmentId,
    scope,
    shells,
  ]);

  const nextAncestorId =
    missingSubagentResolution?.kind === "need-ancestor"
      ? missingSubagentResolution.ancestorId
      : null;
  const nextAncestorRef = useMemo(
    () =>
      nextAncestorId !== null && missingTargetReady
        ? scopeThreadRef(missingTargetEnvironmentId, nextAncestorId)
        : null,
    [missingTargetEnvironmentId, missingTargetReady, nextAncestorId],
  );
  const nextAncestorProjection = useThreadProjection(nextAncestorRef);
  const nextAncestorStatus = useThreadStatus(nextAncestorRef);
  const nextAncestorLoadedThread =
    nextAncestorRef !== null && nextAncestorProjection?.projection.thread.id === nextAncestorId
      ? nextAncestorProjection.projection.thread
      : null;

  useEffect(() => {
    if (selectionKey === null || nextAncestorId === null) return;
    if (nextAncestorLoadedThread !== null) {
      const entry: HydratedAncestor = {
        id: nextAncestorLoadedThread.id,
        deleted: nextAncestorLoadedThread.deletedAt !== null,
        purpose: nextAncestorLoadedThread.purpose,
        lineage: nextAncestorLoadedThread.lineage,
      };
      setAncestorCache((prev) => {
        const baseLoaded = prev.key === selectionKey ? prev.loaded : EMPTY_ANCESTORS;
        const baseDead = prev.key === selectionKey ? prev.dead : EMPTY_DEAD_ANCESTORS;
        if (baseLoaded.get(nextAncestorId)?.id === entry.id) return prev;
        const loaded = new Map(baseLoaded);
        loaded.set(nextAncestorId, entry);
        return { key: selectionKey, loaded, dead: baseDead };
      });
      return;
    }
    if (
      nextAncestorStatus === "deleted" ||
      (nextAncestorStatus === "live" && nextAncestorLoadedThread === null)
    ) {
      setAncestorCache((prev) => {
        const baseLoaded = prev.key === selectionKey ? prev.loaded : EMPTY_ANCESTORS;
        const baseDead = prev.key === selectionKey ? prev.dead : EMPTY_DEAD_ANCESTORS;
        if (baseDead.has(nextAncestorId)) return prev;
        const dead = new Set(baseDead);
        dead.add(nextAncestorId);
        return { key: selectionKey, loaded: baseLoaded, dead };
      });
    }
  }, [nextAncestorId, nextAncestorLoadedThread, nextAncestorStatus, selectionKey]);

  const missingTargetPending =
    ((shouldHydrateMissingTarget || needsLoadedSubagentAncestors) && !missingTargetReady) ||
    (missingTargetRef !== null &&
      missingLoadedThread === null &&
      (missingTargetStatus === "empty" || missingTargetStatus === "synchronizing")) ||
    nextAncestorId !== null;

  // A `?thread=` naming a subagent shows the thread that started it, including
  // historical nested subagents whose shell or intermediate ancestors were omitted.
  const subagentHost = useMemo(() => {
    if (loadedNestedSubagent !== null && loadedNestedSubagentHost !== null) {
      return {
        subagentId: loadedNestedSubagent.id,
        host: loadedNestedSubagentHost,
      };
    }
    if (missingSubagentResolution?.kind === "found") {
      return {
        subagentId: missingSubagentResolution.subagentId,
        host: missingSubagentResolution.host,
      };
    }
    return null;
  }, [loadedNestedSubagent, loadedNestedSubagentHost, missingSubagentResolution]);
  const selectedThread =
    decision?.kind !== "pane" ? null : subagentHost ? subagentHost.host : decision.thread;

  // A mirror of the latest input: the panel's routing value outlives renders
  // (toasts, awaited forks), and the timeline memoizes on a stable opener.
  const latest = useRef(input);
  useLayoutEffect(() => {
    latest.current = input;
  });
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // Every thread of this project opens in the right panel; only another project's
  // thread (or one this client has not loaded) is left to open full page.
  const openThreadInPane = useCallback(
    (id: ThreadId, environmentId?: EnvironmentId, options?: ProjectThreadOpenOptions) => {
      // Once the project is left, a late caller opens the thread full page instead.
      if (!mounted.current) return false;
      const current = latest.current;
      // The store is read too: a thread started a moment ago may not have rendered here yet.
      const next = projectPaneThread(
        [...current.shells, ...readThreadShells()],
        current.scope,
        id,
        environmentId,
      );
      if (next.kind === "coordinator") {
        if (current.selected !== null) current.setSelected(null);
        current.onShowCoordinator();
        return true;
      }
      if (next.kind !== "pane") return false;
      const ids = paneCoordinatorIds(current.scope);
      if (isNestedSubagentThread(next.thread, ids)) {
        const all = [...current.shells, ...readThreadShells()].filter(
          (shell) => shell.environmentId === next.thread.environmentId,
        );
        const byId = new Map(all.map((shell) => [shell.id as string, shell]));
        const host = subagentHostThread(next.thread, (threadId) => byId.get(threadId), ids);
        if (host === null) return false;
        current.lastOpened.current = host.id;
        if (current.selected !== host.id)
          current.setSelected(host.id, { ...options, environmentId: host.environmentId });
        current.onPeekSubagent?.(host.id, next.thread.id);
        current.setOverviewOpen(true);
        return true;
      }
      current.lastOpened.current = id;
      if (next.thread.environmentId !== current.scope.environmentId || current.scope.members)
        current.setSelected(id, { ...options, environmentId: next.thread.environmentId });
      else if (options === undefined) current.setSelected(id);
      else current.setSelected(id, options);
      current.setOverviewOpen(true);
      return true;
    },
    [],
  );
  const openThread = useCallback(
    (id: ThreadId, environmentId?: EnvironmentId) => {
      if (!openThreadInPane(id, environmentId))
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(
            scopeThreadRef(
              environmentId ?? (latest.current.scope.environmentId as EnvironmentId),
              id,
            ),
          ),
        });
    },
    [navigate, openThreadInPane],
  );

  // A link into this panel that names another project's thread opens it full page;
  // one naming the coordinator shows the main conversation; one naming a deleted or
  // never-loaded thread closes the panel. Both replace the
  // history entry, so Back does not land on the dead link again.
  const subagentHostId = subagentHost?.host?.id ?? null;
  const subagentHostEnvironment = subagentHost?.host?.environmentId ?? null;
  const peekedSubagentId = subagentHost?.subagentId ?? null;
  useEffect(() => {
    if (subagentHostId === null || peekedSubagentId === null) return;
    setSelected(subagentHostId, {
      replace: true,
      ...(subagentHostEnvironment
        ? { environmentId: subagentHostEnvironment as EnvironmentId }
        : {}),
    });
    latest.current.onPeekSubagent?.(subagentHostId, peekedSubagentId);
  }, [peekedSubagentId, setSelected, subagentHostEnvironment, subagentHostId]);
  const correction = input.restoringThread
    ? !threadsLoaded
      ? { kind: "none" as const }
      : decision?.kind === "pane" && !decision.thread.archivedAt
        ? { kind: "none" as const }
        : { kind: "close" as const }
    : missingTargetPending || subagentHostId !== null
      ? { kind: "none" as const }
      : (missingLoadedThread !== null && missingLoadedThread.deletedAt !== null) ||
          (shouldHydrateMissingTarget && missingTargetStatus === "deleted")
        ? { kind: "close" as const }
        : (missingLoadedThread !== null &&
              (threadsLoaded ||
                decision?.kind === "elsewhere" ||
                missingSubagentResolution?.kind === "outside")) ||
            (needsLoadedSubagentAncestors && missingSubagentResolution?.kind === "outside")
          ? { kind: "elsewhere" as const, environmentId: missingTargetEnvironmentId }
          : paneSelectionCorrection(decision, threadsLoaded);
  const correctionEnvironment = correction.kind === "elsewhere" ? correction.environmentId : null;
  // A thread the panel was showing closes quietly when it goes away. One a link
  // just asked for says why the panel stayed shut.
  const shownInPane = useRef<ThreadId | null>(null);
  useEffect(() => {
    if (selected === null) shownInPane.current = null;
    else if (decision?.kind === "pane") shownInPane.current = selected;
  }, [decision?.kind, selected]);
  // A whiteboard opens over this page, and any later change of the page's thread closes it. So a
  // thread that comes with the request and is not on screen yet goes first, the request after.
  const selectionSettled =
    selected === null ||
    (selectedThread?.id === selected &&
      correction.kind === "none" &&
      !(input.restoringThread && selectedThread.archivedAt));
  const dropForWhiteboard =
    input.whiteboardRequested === true && !selectionSettled && subagentHostId === null;
  const closeReason =
    decision?.kind === "deleted" || missingLoadedThread?.deletedAt != null ? "deleted" : "missing";
  const restoring = input.restoringThread === true;
  useEffect(() => {
    if (selected === null) return;
    if (dropForWhiteboard && correction.kind !== "coordinator" && correction.kind !== "close") {
      setSelected(null, { replace: true });
      return;
    }
    if (correction.kind === "none") return;
    if (correction.kind === "coordinator") {
      setSelected(null, { replace: true });
      latest.current.onShowCoordinator();
    } else if (correction.kind === "close") {
      if (!restoring && shownInPane.current !== selected)
        toastManager.add({
          type: "error",
          title: "Could not open this thread",
          description:
            closeReason === "deleted"
              ? "It was deleted."
              : "No connected machine has it. It may have been removed, or its machine is not connected to this device.",
        });
      setSelected(null, { replace: true });
    } else if (correctionEnvironment !== null)
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(
          scopeThreadRef(correctionEnvironment as EnvironmentId, selected),
        ),
        replace: true,
      });
  }, [
    closeReason,
    correction.kind,
    correctionEnvironment,
    dropForWhiteboard,
    navigate,
    restoring,
    selected,
    setSelected,
  ]);

  return { selectedThread, selectionSettled, openThreadInPane, openThread };
}

/** The coordinators a project's panel knows: their workers are threads, not subagents. */
function paneCoordinatorIds(scope: ProjectPaneScope): ReadonlySet<string> {
  const ids = new Set<string>();
  if (scope.coordinatorThreadId) ids.add(scope.coordinatorThreadId);
  for (const member of scope.members ?? [])
    if (member.coordinatorThreadId) ids.add(member.coordinatorThreadId);
  return ids;
}

const MAX_SUBAGENT_ANCESTOR_STEPS = 16;

interface HydratedAncestor {
  readonly id: ThreadId;
  readonly deleted: boolean;
  readonly purpose: string | null | undefined;
  readonly lineage: EnvironmentThreadShell["lineage"];
}

const EMPTY_ANCESTORS: ReadonlyMap<string, HydratedAncestor> = new Map();
const EMPTY_DEAD_ANCESTORS: ReadonlySet<string> = new Set();
