import { useAtomValue } from "@effect/atom-react";
import { useParams, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo } from "react";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import { isElectron } from "../env";
import { useOpenChat } from "../hooks/useOpenChat";
import { useAideEnabled, useClientSettings } from "../hooks/useSettings";
import { useTx } from "../i18n";
import { resolveShortcutCommand } from "../keybindings";
import { isEditableFocused } from "../lib/editableFocus";
import { isTerminalFocused } from "../lib/terminalFocus";
import { isModelPickerOpen } from "../modelPickerVisibility";
import {
  useEnvironmentShellLive,
  useProjects,
  useServerConfigs,
  useThreadShells,
} from "../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../state/environments";
import { primaryServerKeybindingsAtom } from "../state/server";
import { useAttentionRaise } from "../studio/attentionRaise";
import {
  currentNeedsYouKey,
  markRaised,
  needsYouThreads,
  nextNeedsYouKey,
} from "../studio/nextNeedsYou";
import { threadsVisibleWithAide } from "../studio/personalAssistant";
import { findProjectGroup } from "../studio/findProjectGroup";
import {
  checkoutKeyEnvironmentId,
  resolveProjectPageCheckout,
} from "../studio/projectCoordinatorMachine";
import {
  archivedMemberKeys,
  automatedMemberKeys,
  type ScratchRootLookup,
} from "../studio/projectListVisibility";
import { parseProjectWorkspaceSearch } from "../studio/projectPaneThreads";
import {
  currentRemoteWorkerLaunchers,
  usePublishRemoteWorkerLaunchers,
} from "../studio/remoteWorkerLaunchers";
import { useAttentionMembers } from "../studio/useProjectAttention";
import { useUnreachableHosts } from "../studio/unreachableHosts";
import { resolveThreadRouteRef } from "../threadRoutes";
import { useSettingsProjectGroups } from "./settings/useSettingsProjectGroups";
import { ownSeatOfLinkedAssistant } from "./studio/assistantEntries";
import { toastManager } from "./ui/toast";
import { stackedThreadToast } from "./ui/toastHelpers";

/**
 * `thread.nextNeedsYou`: opens the next thread, across every project in this
 * window, that sits under Needs you. Lives beside the sidebar so it works with
 * every sidebar layout.
 */
export function NextNeedsYouShortcut() {
  const tx = useTx();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const allThreads = useThreadShells();
  const projectGroups = useSettingsProjectGroups();
  const aideEnabled = useAideEnabled();
  const raises = useAttentionRaise();
  const openChat = useOpenChat();
  const routeThreadRef = useParams({
    strict: false,
    select: (params) => resolveThreadRouteRef(params),
  });
  const projectKey = useParams({
    strict: false,
    select: (params) => (params as { projectKey?: string }).projectKey ?? null,
  });
  // One string, so a search change that leaves these alone does not re-render.
  const paneSearch = useSearch({
    strict: false,
    select: (search) => {
      const parsed = parseProjectWorkspaceSearch(search as Record<string, unknown>);
      return JSON.stringify([
        parsed.thread ?? null,
        parsed.threadEnvironment ?? null,
        parsed.checkout ?? null,
      ]);
    },
  });
  const unreachable = useUnreachableHosts();
  const configs = useServerConfigs();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const savedMachines = useClientSettings((settings) => settings.projectCoordinatorMachines);

  const coordinatorOf = useCallback(
    (project: {
      readonly id: string;
      readonly workspaceSettings?:
        | { readonly coordinatorThreadId?: string | null | undefined }
        | null
        | undefined;
    }) => project.workspaceSettings?.coordinatorThreadId ?? `project-coordinator:${project.id}`,
    [],
  );

  // Threads of archived and automated projects carry no waiting count in the sidebar
  // or Overview, and their remote workers are not read.
  const activeMembers = useMemo(() => {
    const scratchRootFor: ScratchRootLookup = (environmentId) =>
      configs.get(environmentId)?.scratchWorkspaceRoot ?? null;
    const hidden = new Set([
      ...archivedMemberKeys(projectGroups, scratchRootFor),
      ...automatedMemberKeys(projectGroups, scratchRootFor),
    ]);
    const members = projectGroups.flatMap((group) => group.memberProjects);
    return {
      hidden,
      all: members,
      active: members.filter((member) => !hidden.has(`${member.environmentId}:${member.id}`)),
    };
  }, [configs, projectGroups]);

  // This component is mounted beside every sidebar layout, on every route, so it is
  // the one always-present reader of who launched each remote worker. It reads every
  // active checkout's remote workers; the poll per checkout is one shared atom, so a
  // checkout the sidebar or Overview also reads is polled once.
  const attentionMembers = useAttentionMembers(activeMembers.active);
  usePublishRemoteWorkerLaunchers("app", attentionMembers);

  // The checkout a project page displays, by the rules ProjectWorkspace renders by.
  const [paneThread, paneThreadEnvironment, routeCheckoutKey] = JSON.parse(paneSearch) as [
    string | null,
    string | null,
    string | null,
  ];
  const projects = useProjects();
  const { environments } = useEnvironments();
  const pageGroup = projectKey === null ? undefined : findProjectGroup(projectGroups, projectKey);
  const savedChoice: string | undefined = pageGroup
    ? savedMachines?.[pageGroup.projectKey]
    : undefined;
  const checkoutProjectsLive = useEnvironmentShellLive(
    routeCheckoutKey ? checkoutKeyEnvironmentId(routeCheckoutKey) : null,
  );
  const savedProjectsLive = useEnvironmentShellLive(
    savedChoice ? checkoutKeyEnvironmentId(savedChoice) : null,
  );
  const displayedCheckout = useMemo(() => {
    if (!pageGroup) return null;
    const members = pageGroup.memberProjects;
    const { view, unknownRef } = resolveProjectPageCheckout({
      projectKey: pageGroup.projectKey,
      members,
      checkoutKey: routeCheckoutKey,
      savedChoice,
      projects,
      environments,
      unreachable,
      checkoutProjectsLive,
      savedProjectsLive,
      primaryEnvironmentId,
      ownSeat: ownSeatOfLinkedAssistant(members, primaryEnvironmentId),
    });
    // A page that shows an error instead of a coordinator shows no thread.
    if (unknownRef || !view.member) return null;
    return {
      environmentId: view.member.environmentId,
      coordinatorThreadId: coordinatorOf(view.member),
    };
  }, [
    checkoutProjectsLive,
    coordinatorOf,
    environments,
    pageGroup,
    primaryEnvironmentId,
    projects,
    routeCheckoutKey,
    savedChoice,
    savedProjectsLive,
    unreachable,
  ]);

  const waiting = useMemo(
    () =>
      needsYouThreads({
        threads: threadsVisibleWithAide(allThreads, activeMembers.all, aideEnabled),
        hiddenMemberKeys: activeMembers.hidden,
        unreachable,
        coordinators: new Map(
          activeMembers.all.map((member) => [
            `${member.environmentId}:${member.id}`,
            coordinatorOf(member),
          ]),
        ),
      }),
    [activeMembers, aideEnabled, allThreads, coordinatorOf, unreachable],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || isCommandPaletteOpen() || isModelPickerOpen())
        return;
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("[data-keybinding-capture]")
      ) {
        return;
      }
      const command = resolveShortcutCommand(event, keybindings, {
        platform: navigator.platform,
        context: {
          terminalFocus: isTerminalFocused(),
          editableFocus: isEditableFocused(event.target),
          modelPickerOpen: false,
          isWeb: !isElectron,
          isDesktop: isElectron,
        },
      });
      if (command !== "thread.nextNeedsYou") return;
      event.preventDefault();
      event.stopPropagation();
      const currentKey = currentNeedsYouKey({
        routeThread: routeThreadRef,
        paneThreadId: paneThread,
        paneThreadEnvironment,
        displayedCheckout,
        waitingKeys: waiting.flatMap((entry) => entry.aliases),
      });
      // Match the Needs you count: an item another machine's app raises is not this
      // window's. Workers another machine's coordinator launched belong to it; the
      // launchers are read now, as the sidebar and Overview last published them.
      const candidates = markRaised(waiting, raises, currentRemoteWorkerLaunchers());
      const targetKey = nextNeedsYouKey(candidates, currentKey);
      const target = waiting.find((entry) => entry.key === targetKey)?.thread;
      if (!target) {
        toastManager.add(
          stackedThreadToast({ type: "info", title: tx("Nothing else needs you right now") }),
        );
        return;
      }
      void openChat({
        environmentId: target.environmentId,
        threadId: target.id,
        projectId: target.projectId,
      });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    displayedCheckout,
    keybindings,
    openChat,
    paneThread,
    paneThreadEnvironment,
    raises,
    routeThreadRef,
    tx,
    waiting,
  ]);

  return null;
}
