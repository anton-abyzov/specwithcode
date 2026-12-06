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
import { useServerConfigs, useThreadShells } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { primaryServerKeybindingsAtom } from "../state/server";
import { useAttentionRaise } from "../studio/attentionRaise";
import {
  currentNeedsYouKey,
  markRaised,
  needsYouThreads,
  nextNeedsYouKey,
} from "../studio/nextNeedsYou";
import { threadsVisibleWithAide } from "../studio/personalAssistant";
import { chooseCoordinatorView, coordinatorMachineKey } from "../studio/projectCoordinatorMachine";
import {
  archivedMemberKeys,
  automatedMemberKeys,
  type ScratchRootLookup,
} from "../studio/projectListVisibility";
import { parseProjectWorkspaceSearch } from "../studio/projectPaneThreads";
import { currentRemoteWorkerLaunchers } from "../studio/remoteWorkerLaunchers";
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

  // The checkout a project page displays, as the page and the sidebar pick it.
  const displayedCheckout = useMemo(() => {
    if (projectKey === null) return null;
    const group = projectGroups.find((candidate) => candidate.projectKey === projectKey);
    if (!group) return null;
    const checkout = (JSON.parse(paneSearch) as [string | null, string | null, string | null])[2];
    const ownSeat = ownSeatOfLinkedAssistant(group.memberProjects, primaryEnvironmentId);
    const { member } = chooseCoordinatorView({
      members: group.memberProjects,
      checkoutKey: checkout,
      lastViewed: ownSeat ? coordinatorMachineKey(ownSeat) : savedMachines?.[group.projectKey],
      primaryEnvironmentId,
      unreachable,
    });
    return member
      ? { environmentId: member.environmentId, coordinatorThreadId: coordinatorOf(member) }
      : null;
  }, [
    coordinatorOf,
    paneSearch,
    primaryEnvironmentId,
    projectGroups,
    projectKey,
    savedMachines,
    unreachable,
  ]);

  const waiting = useMemo(() => {
    const members = projectGroups.flatMap((group) => group.memberProjects);
    const scratchRootFor: ScratchRootLookup = (environmentId) =>
      configs.get(environmentId)?.scratchWorkspaceRoot ?? null;
    return needsYouThreads({
      threads: threadsVisibleWithAide(allThreads, members, aideEnabled),
      // Archived and automated projects carry no waiting count in the sidebar or Overview.
      hiddenMemberKeys: new Set([
        ...archivedMemberKeys(projectGroups, scratchRootFor),
        ...automatedMemberKeys(projectGroups, scratchRootFor),
      ]),
      unreachable,
      coordinators: new Map(
        members.map((member) => [`${member.environmentId}:${member.id}`, coordinatorOf(member)]),
      ),
    });
  }, [aideEnabled, allThreads, configs, coordinatorOf, projectGroups, unreachable]);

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
      const [paneThreadId, paneThreadEnvironment] = JSON.parse(paneSearch) as [
        string | null,
        string | null,
        string | null,
      ];
      const currentKey = currentNeedsYouKey({
        routeThread: routeThreadRef,
        paneThreadId,
        paneThreadEnvironment,
        displayedCheckout,
        waitingKeys: waiting.map((entry) => entry.key),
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
  }, [displayedCheckout, keybindings, openChat, paneSearch, raises, routeThreadRef, tx, waiting]);

  return null;
}
