import { useAtomValue } from "@effect/atom-react";
import { useParams } from "@tanstack/react-router";
import { attentionOwnerMachine } from "@specweave-studio/client-runtime/state/projectAttention";
import { useEffect, useMemo } from "react";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import { isElectron } from "../env";
import { useOpenChat } from "../hooks/useOpenChat";
import { useAideEnabled } from "../hooks/useSettings";
import { useTx } from "../i18n";
import { resolveShortcutCommand } from "../keybindings";
import { isEditableFocused } from "../lib/editableFocus";
import { isTerminalFocused } from "../lib/terminalFocus";
import { isModelPickerOpen } from "../modelPickerVisibility";
import { useThreadShells } from "../state/entities";
import { primaryServerKeybindingsAtom } from "../state/server";
import { useAttentionRaise } from "../studio/attentionRaise";
import { needsYouWaitingSince, nextNeedsYouKey } from "../studio/nextNeedsYou";
import { threadsVisibleWithAide } from "../studio/personalAssistant";
import { compareByActivity } from "../studio/shellModel";
import { useProjectPaneThreadParam } from "../studio/useProjectPaneThreadParam";
import { resolveThreadRouteRef } from "../threadRoutes";
import { useSettingsProjectGroups } from "./settings/useSettingsProjectGroups";
import { toastManager } from "./ui/toast";
import { stackedThreadToast } from "./ui/toastHelpers";

const threadKey = (thread: { environmentId: string; id: string }) =>
  `${thread.environmentId}:${thread.id}`;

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
  const paneThreadId = useProjectPaneThreadParam();

  const waiting = useMemo(() => {
    const visible = threadsVisibleWithAide(
      allThreads,
      projectGroups.flatMap((group) => group.memberProjects),
      aideEnabled,
    );
    // The sidebar's default order (last activity) breaks ties and orders untimed items.
    return visible.toSorted(compareByActivity).flatMap((thread) => {
      const { waiting: needsYou, since } = needsYouWaitingSince(thread);
      if (!needsYou) return [];
      // Match the Needs you count: an item another machine's app raises is not this window's.
      const raised = raises(thread, attentionOwnerMachine(thread));
      return [{ key: threadKey(thread), since, raised, thread }];
    });
  }, [aideEnabled, allThreads, projectGroups, raises]);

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
      // A project page names its open thread by id only, in its right panel.
      const currentKey = routeThreadRef
        ? `${routeThreadRef.environmentId}:${routeThreadRef.threadId}`
        : paneThreadId
          ? (waiting.find((entry) => entry.thread.id === paneThreadId)?.key ?? null)
          : null;
      const targetKey = nextNeedsYouKey(waiting, currentKey);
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
  }, [keybindings, openChat, paneThreadId, routeThreadRef, tx, waiting]);

  return null;
}
