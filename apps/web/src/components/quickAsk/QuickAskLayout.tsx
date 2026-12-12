import { scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import type {
  DesktopQuickAskState,
  EnvironmentId,
  QuickAskTarget,
  ThreadId,
} from "@specweave-studio/contracts";
import { isPersonalAssistantProject } from "@specweave-studio/shared/personalAssistant";
import { useLocation, useNavigate, useParams } from "@tanstack/react-router";
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  MessageCircleIcon,
  MonitorIcon,
  PlusIcon,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { useAideEnabled } from "~/hooks/useSettings";
import { useTx } from "~/i18n";
import { useProjects, useThreadShell } from "~/state/entities";
import { resolveThreadRouteTarget } from "~/threadRoutes";
import { PersiGlyph } from "~/components/PersiGlyph";

import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../ui/menu";
import { isQuickAskPath, quickAskMachineChoices } from "./quickAsk.logic";
import { useQuickAskFellBack, useQuickAskStarter } from "./useQuickAsk";

function useQuickAskDesktopState(): DesktopQuickAskState | null {
  const [state, setState] = useState<DesktopQuickAskState | null>(null);
  useEffect(() => {
    const bridge = window.desktopBridge;
    let alive = true;
    void bridge
      ?.getQuickAskState?.()
      .then((next) => {
        if (alive) setState(next);
      })
      .catch(() => undefined);
    const stop = bridge?.onQuickAskStateChanged?.((next) => setState(next));
    return () => {
      alive = false;
      stop?.();
    };
  }, []);
  return state;
}

/** The composer's text field, wherever the conversation view put it. */
function focusComposer() {
  const field = document.querySelector<HTMLElement>(
    '[data-chat-composer-surface="true"] [contenteditable="true"], [data-chat-composer-surface="true"] textarea',
  );
  field?.focus();
}

/**
 * A file dialog takes the keyboard from the pop-up, which would hide it and lose the
 * attachment. The pop-up is held open from the moment a file field is asked to open
 * until the keyboard comes back.
 */
function useHoldWhileChoosingFiles() {
  useEffect(() => {
    const bridge = window.desktopBridge;
    if (typeof bridge?.setQuickAskHeld !== "function") return;
    const hold = () => void bridge.setQuickAskHeld?.(true).catch(() => undefined);
    const prototype = HTMLInputElement.prototype;
    const click = prototype.click;
    const showPicker = prototype.showPicker;
    prototype.click = function heldClick(this: HTMLInputElement) {
      if (this.type === "file") hold();
      click.call(this);
    };
    prototype.showPicker = function heldShowPicker(this: HTMLInputElement) {
      if (this.type === "file") hold();
      showPicker.call(this);
    };
    const onClick = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof HTMLInputElement && target.type === "file") hold();
    };
    document.addEventListener("click", onClick, true);
    return () => {
      prototype.click = click;
      prototype.showPicker = showPicker;
      document.removeEventListener("click", onClick, true);
    };
  }, []);
}

/**
 * The quick pop-up's frame (1678): a slim bar that says where the message goes, and
 * the conversation under it. The bar is the window's drag handle.
 */
export function QuickAskLayout({ children }: { readonly children: ReactNode }) {
  const tx = useTx();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const routeTarget = useParams({
    strict: false,
    select: (params) => resolveThreadRouteTarget(params),
  });
  const desktop = useQuickAskDesktopState();
  const assistantEnabled = useAideEnabled();
  const projects = useProjects();
  const { machines, resolve, start } = useQuickAskStarter();
  useHoldWhileChoosingFiles();

  const draftSession = useComposerDraftStore((store) =>
    routeTarget?.kind === "draft" ? store.getDraftSession(routeTarget.draftId) : null,
  );
  const serverThreadRef =
    routeTarget?.kind === "server"
      ? routeTarget.threadRef
      : draftSession?.promotedTo
        ? draftSession.promotedTo
        : draftSession
          ? scopeThreadRef(draftSession.environmentId, draftSession.threadId)
          : null;
  const serverThread = useThreadShell(serverThreadRef);
  const environmentId = serverThread?.environmentId ?? draftSession?.environmentId ?? null;
  const projectId = serverThread?.projectId ?? draftSession?.projectId ?? null;
  const project = useMemo(
    () =>
      projects.find(
        (candidate) => candidate.environmentId === environmentId && candidate.id === projectId,
      ) ?? null,
    [environmentId, projectId, projects],
  );
  const target: QuickAskTarget = isPersonalAssistantProject(project) ? "assistant" : "chat";
  const conversationStarted = serverThread !== null;
  const machineChoices = quickAskMachineChoices(target, machines);
  const assistantSomewhere = machines.some((machine) => machine.assistantProjectId !== null);
  // Persi was asked for and is not here, so this is a plain chat: the bar says so.
  const fellBack = useQuickAskFellBack() && target === "chat";
  const unavailableText = {
    offline: tx("Not connected"),
    "no-assistant": tx("No Persi on this machine"),
    "no-chat": tx("Cannot start a chat here now"),
  } as const;
  const machineLabel =
    machines.find((machine) => machine.environmentId === environmentId)?.label ?? null;

  // Anything that would leave the conversation (a deleted thread's way home, a link)
  // comes back to the start page instead of drawing the app inside the pop-up.
  useEffect(() => {
    if (!isQuickAskPath(pathname)) void navigate({ to: "/quick", replace: true });
  }, [navigate, pathname]);

  useEffect(() => {
    void window.desktopBridge?.setQuickAskExpanded?.(conversationStarted).catch(() => undefined);
  }, [conversationStarted]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.quickAsk = "true";
    root.dataset.quickAskGlass = desktop?.glass === true ? "true" : "false";
    return () => {
      delete root.dataset.quickAsk;
      delete root.dataset.quickAskGlass;
    };
  }, [desktop?.glass]);

  useEffect(() => {
    const stop = window.desktopBridge?.onQuickAskShown?.(() => {
      window.requestAnimationFrame(focusComposer);
    });
    return () => stop?.();
  }, []);

  useEffect(() => {
    // Bubble phase: a menu, a picker or the dictation bar that used Escape keeps it.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      void window.desktopBridge?.hideQuickAsk?.().catch(() => undefined);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const startFresh = useCallback(
    (nextTarget: QuickAskTarget, machine: string | null) => {
      void start(resolve(nextTarget, machine)).then(() =>
        window.requestAnimationFrame(focusComposer),
      );
    },
    [resolve, start],
  );

  const openInApp = useCallback(() => {
    if (serverThread === null) return;
    void window.desktopBridge
      ?.openQuickAskInApp?.({
        environmentId: serverThread.environmentId as EnvironmentId,
        threadId: serverThread.id as ThreadId,
      })
      .catch(() => undefined);
  }, [serverThread]);

  const targetLabel = target === "assistant" ? "Persi" : tx("Plain chat");
  const chip =
    "inline-flex h-7 items-center gap-1.5 rounded-full border border-border/60 bg-background/40 px-2.5 text-xs font-medium text-foreground/90 transition-colors hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-ring";
  const quiet =
    "inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-40";

  return (
    <div className="quick-ask-shell flex h-dvh min-h-0 w-full min-w-0 flex-col overflow-hidden">
      <div
        className="quick-ask-bar flex h-11 shrink-0 items-center gap-1.5 px-3"
        data-quick-ask-bar="true"
      >
        <Menu>
          <MenuTrigger className={chip} aria-label={tx("Send to")} data-quick-ask-target={target}>
            {target === "assistant" ? (
              <PersiGlyph tone="mono" className="size-3.5" />
            ) : (
              <MessageCircleIcon className="size-3.5" aria-hidden="true" />
            )}
            <span>{targetLabel}</span>
            <ChevronDownIcon className="size-3 opacity-50" aria-hidden="true" />
          </MenuTrigger>
          <MenuPopup align="start" side="bottom" width="md">
            <MenuGroup>
              <MenuGroupLabel>{tx("Send to")}</MenuGroupLabel>
              <MenuRadioGroup
                value={target}
                onValueChange={(value) => {
                  const here = machines.find((machine) => machine.environmentId === environmentId);
                  // Persi chosen on a machine without one: go to a machine that has it.
                  const withAssistant =
                    value === "assistant" && !here?.assistantProjectId
                      ? machines.find((machine) => machine.assistantProjectId !== null)
                      : undefined;
                  startFresh(
                    value as QuickAskTarget,
                    withAssistant?.environmentId ?? environmentId,
                  );
                }}
              >
                {assistantEnabled ? (
                  <MenuRadioItem value="assistant" closeOnClick disabled={!assistantSomewhere}>
                    <span className="flex min-w-0 flex-col">
                      <span>Persi</span>
                      <span className="text-muted-foreground text-xs">
                        {assistantSomewhere
                          ? tx("Remembers you and your work")
                          : tx("Not set up on a machine this window can reach")}
                      </span>
                    </span>
                  </MenuRadioItem>
                ) : null}
                <MenuRadioItem value="chat" closeOnClick>
                  <span className="flex min-w-0 flex-col">
                    <span>{tx("Plain chat")}</span>
                    <span className="text-muted-foreground text-xs">
                      {tx("No memory, nothing carried over")}
                    </span>
                  </span>
                </MenuRadioItem>
              </MenuRadioGroup>
            </MenuGroup>
          </MenuPopup>
        </Menu>
        {fellBack ? (
          <span
            className="min-w-0 truncate text-muted-foreground text-xs"
            data-quick-ask-fallback="true"
          >
            {tx("Persi is not on this machine")}
          </span>
        ) : null}
        {machineLabel !== null && machineChoices.length > 1 ? (
          <Menu>
            <MenuTrigger
              className={chip}
              aria-label={tx("Machine")}
              data-quick-ask-machine={machineLabel}
            >
              <MonitorIcon className="size-3.5" aria-hidden="true" />
              <span className="max-w-36 truncate">{machineLabel}</span>
              <ChevronDownIcon className="size-3 opacity-50" aria-hidden="true" />
            </MenuTrigger>
            <MenuPopup align="start" side="bottom" width="md">
              <MenuGroup>
                <MenuGroupLabel>{tx("Run on")}</MenuGroupLabel>
                <MenuRadioGroup
                  value={environmentId ?? ""}
                  onValueChange={(value) => startFresh(target, value)}
                >
                  {machineChoices.map(({ machine, unavailable }) => (
                    <MenuRadioItem
                      key={machine.environmentId}
                      value={machine.environmentId}
                      closeOnClick
                      disabled={unavailable !== null}
                    >
                      <span className="flex min-w-0 flex-col">
                        <span className="min-w-0 truncate">{machine.label}</span>
                        {unavailable !== null ? (
                          <span className="text-muted-foreground text-xs">
                            {unavailableText[unavailable]}
                          </span>
                        ) : null}
                      </span>
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuGroup>
            </MenuPopup>
          </Menu>
        ) : machineLabel !== null ? (
          <span
            className="inline-flex h-7 items-center gap-1.5 px-1.5 text-muted-foreground text-xs"
            data-quick-ask-machine={machineLabel}
          >
            <MonitorIcon className="size-3.5" aria-hidden="true" />
            <span className="max-w-36 truncate">{machineLabel}</span>
          </span>
        ) : null}
        <div className="min-w-0 flex-1" />
        {conversationStarted ? (
          <button
            type="button"
            className={quiet}
            onClick={() => startFresh(target, environmentId)}
            data-quick-ask-new="true"
          >
            <PlusIcon className="size-3.5" aria-hidden="true" />
            <span>{tx("New")}</span>
          </button>
        ) : null}
        <button
          type="button"
          className={quiet}
          disabled={!conversationStarted}
          onClick={openInApp}
          data-quick-ask-open="true"
        >
          <span>{tx("Open in Persi")}</span>
          <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
        </button>
      </div>
      <div className="quick-ask-body flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
