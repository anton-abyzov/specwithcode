import { useEffect, useRef, useState } from "react";
import {
  AuthAccessWriteScope,
  type BrowserExtensionPeer,
  type EnvironmentId,
} from "@specweave-studio/contracts";
import { ChromeIcon } from "lucide-react";

import { useNavigate } from "@tanstack/react-router";
import { setPendingChromePeerCount } from "./chromePeerCount";
import { isThisMachineTarget } from "../connection/desktopLocal";
import { useClientSettings } from "../hooks/useSettings";
import { useEnvironment, usePrimaryEnvironmentId } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { projectWorkspace } from "../studio/projectWorkspace";
import { useMachineIdentities } from "../studio/machineIdentity";
import { notificationsConnected } from "../notificationConnection";
import { hasDesktopNotifications, isNotificationOwner } from "../threadNotifications";
import { toastManager } from "./ui/toast";

const POLL_MS = 3_000;

export function pendingChromePeers(peers: readonly BrowserExtensionPeer[] | undefined) {
  return peers?.filter((peer) => peer.state === "pending") ?? [];
}

export function chromePeerNotificationText(machine: string, owner: string) {
  return `${machine} wants to use Chrome on ${owner}.`;
}

export function ChromePeerNotifications() {
  const environmentId = usePrimaryEnvironmentId();
  // A cached pending request can arrive before the parent toast provider subscribes.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted && environmentId ? (
    <ChromePeerNotificationsEnvironment key={environmentId} environmentId={environmentId} />
  ) : null;
}

function ChromePeerNotificationsEnvironment({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const environment = useEnvironment(environmentId);
  const connected = environment?.connection.phase === "connected";
  const permitted = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const canQuery = permitted && connected && isThisMachineTarget(environment?.entry);
  const query = useEnvironmentQuery(
    canQuery ? projectWorkspace.browserExtensionStatus({ environmentId, input: {} }) : null,
  );
  const answerPeer = useAtomCommand(projectWorkspace.browserExtensionPeer);
  const identityOf = useMachineIdentities();
  const ownerName = identityOf(environmentId, environment?.label ?? "this computer").name;
  const navigate = useNavigate();
  const pending = pendingChromePeers(query.data?.peers);
  const raised = useRef(new Set<string>());
  const toastIds = useRef(new Map<string, ReturnType<typeof toastManager.add>>());
  const browserNotifications = useRef(new Map<string, Notification>());
  const [notificationOwner, setNotificationOwner] = useState(isNotificationOwner());
  const inputNeededAlertsEnabled = useClientSettings(
    (settings) => settings.inputNeededAlertsEnabled === true,
  );
  const notificationMode = useClientSettings((settings) => settings.notificationMode);
  const inAppNotificationsEnabled = useClientSettings(
    (settings) => settings.inAppNotificationsEnabled,
  );

  useEffect(() => {
    const bridge = window.desktopBridge;
    if (!bridge?.onNotificationOwnerChange) return;
    return bridge.onNotificationOwnerChange(setNotificationOwner);
  }, []);

  useEffect(() => {
    if (!notificationOwner) return;
    return () => {
      for (const id of raised.current) {
        void window.desktopBridge
          ?.closeThreadNotification?.(`chrome-peer:${environmentId}:${id}`)
          .catch(() => undefined);
      }
      for (const toastId of toastIds.current.values()) toastManager.close(toastId);
      toastIds.current.clear();
      for (const notification of browserNotifications.current.values()) notification.close();
      browserNotifications.current.clear();
      raised.current.clear();
    };
  }, [environmentId, notificationOwner]);

  useEffect(() => {
    setPendingChromePeerCount(environmentId, pending.length);
  }, [environmentId, pending.length]);

  useEffect(() => {
    if (!canQuery) return;
    const timer = setInterval(() => query.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [canQuery, query.refresh]);

  useEffect(() => {
    const active = new Set(pending.map((peer) => peer.id));
    for (const id of raised.current) {
      if (active.has(id)) continue;
      const toastId = toastIds.current.get(id);
      if (toastId !== undefined) toastManager.close(toastId);
      toastIds.current.delete(id);
      raised.current.delete(id);
      browserNotifications.current.get(id)?.close();
      browserNotifications.current.delete(id);
      void window.desktopBridge?.closeThreadNotification?.(`chrome-peer:${environmentId}:${id}`);
    }
  }, [environmentId, pending]);

  useEffect(() => {
    if (!notificationOwner) return;
    const raiseToast = inAppNotificationsEnabled || inputNeededAlertsEnabled;
    const raiseSystem = inputNeededAlertsEnabled || hasDesktopNotifications(notificationMode);
    if (!raiseToast && !raiseSystem) return;
    for (const peer of pending) {
      if (raised.current.has(peer.id)) continue;
      raised.current.add(peer.id);
      const machine = peer.environmentId
        ? identityOf(peer.environmentId, peer.machine).name
        : peer.machine;
      const title = "Input needed for Chrome access";
      const body = chromePeerNotificationText(machine, ownerName);
      let submitting = false;
      const answer = async (allow: boolean) => {
        const toastId = toastIds.current.get(peer.id);
        if (!permitted || submitting || toastId === undefined) return;
        submitting = true;
        try {
          const result = await answerPeer({ environmentId, input: { id: peer.id, allow } });
          if (result._tag !== "Success") throw new Error("Answer was not saved");
          toastManager.close(toastId);
          if (toastIds.current.get(peer.id) === toastId) toastIds.current.delete(peer.id);
          query.refresh();
        } catch {
          submitting = false;
          toastManager.update(toastId, {
            description: body + " Could not save your answer. Try again.",
          });
        }
      };
      if (raiseToast) {
        const toastId = toastManager.add({
          type: "warning",
          title,
          description: body,
          timeout: 0,
          actionProps: {
            children: "Allow",
            disabled: !permitted,
            onClick: () => answer(true),
          },
          data: {
            hideCopyButton: true,
            requiresAnswer: true,
            leadingIcon: <ChromeIcon aria-hidden className="size-4 text-warning-foreground" />,
            additionalActions: [
              {
                id: "decline",
                props: {
                  children: "Decline",
                  disabled: !permitted,
                  onClick: () => answer(false),
                },
              },
            ],
          },
        });
        toastIds.current.set(peer.id, toastId);
      }
      if (!raiseSystem || !notificationsConnected()) continue;
      const tag = `chrome-peer:${environmentId}:${peer.id}`;
      if (window.desktopBridge?.showThreadNotification) {
        void window.desktopBridge
          .showThreadNotification({
            tag,
            title,
            body,
            target: { environmentId: "chrome-peer-settings", threadId: "chrome-peer-settings" },
          })
          .catch(() => false);
        continue;
      }
      if (raiseToast && document.visibilityState === "visible" && document.hasFocus()) continue;
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        try {
          const notification = new Notification(title, { body, tag });
          browserNotifications.current.set(peer.id, notification);
          notification.onclick = () => {
            notification.close();
            window.focus();
            void navigate({ to: "/settings/chrome" });
          };
        } catch {}
      }
    }
  }, [
    answerPeer,
    environmentId,
    identityOf,
    inAppNotificationsEnabled,
    inputNeededAlertsEnabled,
    navigate,
    notificationMode,
    notificationOwner,
    ownerName,
    pending,
    permitted,
    query.refresh,
  ]);

  useEffect(() => () => setPendingChromePeerCount(environmentId, 0), [environmentId]);

  return null;
}
