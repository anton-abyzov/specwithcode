import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  AuthAccessWriteScope,
  type BrowserExtensionPeer,
  type EnvironmentId,
} from "@specweave-studio/contracts";
import { ChromeIcon } from "lucide-react";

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
const counts = new Map<EnvironmentId, number>();
const listeners = new Set<() => void>();

export function pendingChromePeers(peers: readonly BrowserExtensionPeer[] | undefined) {
  return peers?.filter((peer) => peer.state === "pending") ?? [];
}

export function chromePeerNotificationText(machine: string, owner: string) {
  return `${machine} wants to use Chrome on ${owner}.`;
}

function setCount(environmentId: EnvironmentId, count: number) {
  if ((counts.get(environmentId) ?? 0) === count) return;
  if (count === 0) counts.delete(environmentId);
  else counts.set(environmentId, count);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot() {
  let total = 0;
  for (const count of counts.values()) total += count;
  return total;
}

export function usePendingChromePeerCount(): number {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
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
  const ownerName = environment?.label ?? "this computer";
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
    setCount(environmentId, pending.length);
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
      const answer = (allow: boolean) => {
        if (!permitted) return;
        void answerPeer({ environmentId, input: { id: peer.id, allow } }).then((result) => {
          if (result._tag !== "Success") return;
          const toastId = toastIds.current.get(peer.id);
          if (toastId !== undefined) toastManager.close(toastId);
          toastIds.current.delete(peer.id);
          browserNotifications.current.get(peer.id)?.close();
          browserNotifications.current.delete(peer.id);
          void query.refresh();
        });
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
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        try {
          const notification = new Notification(title, { body, tag });
          browserNotifications.current.set(peer.id, notification);
          notification.onclick = () => {
            notification.close();
            window.focus();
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
    notificationMode,
    notificationOwner,
    ownerName,
    pending,
    permitted,
    query.refresh,
  ]);

  useEffect(() => () => setCount(environmentId, 0), [environmentId]);

  return null;
}
