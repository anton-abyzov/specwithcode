/**
 * Workers this project's coordinator started on other machines. They are not
 * threads on this host, so each card names its machine and opens the thread
 * there when this browser is connected to that machine.
 */
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@specweave-studio/contracts";
import type { StudioFleetRemoteWorker } from "@specweave-studio/contracts/studioFleet";
import { ExternalLinkIcon, LaptopIcon } from "lucide-react";
import { useState } from "react";

import { useOpenThread } from "../../hooks/useOpenThread";
import { useAllEnvironmentShellsBootstrapped, useThreadShells } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { dismissStudioRemoteWorker, useProjectRemoteWorkers } from "../../studio/fleet";
import { useMachineStillChecking } from "../../studio/machineChecking";
import { useMachineNicknames } from "../../studio/machineNickname";
import {
  remoteWorkerCardStatus,
  remoteWorkerReachableHere,
  visibleRemoteWorkers,
} from "../../studio/remoteWorkerCards";
import { Tip } from "./shell/Tip";

export function RemoteWorkerCards({
  environmentId,
  projectId,
  representedThreads = [],
  machineFilter = null,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  representedThreads?: readonly { environmentId: string; id: string }[];
  /** The Threads pane's machine filter; only that machine's workers show under it. */
  machineFilter?: string | null;
}) {
  const { workers } = useProjectRemoteWorkers(environmentId, projectId);
  const canDismiss = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const visible = visibleRemoteWorkers(workers, representedThreads, machineFilter);
  const handleDismiss = canDismiss
    ? (workerId: string) =>
        dismissStudioRemoteWorker(environmentId, projectId, workerId).then(() => undefined)
    : undefined;
  return <RemoteWorkerCardList workers={visible} placement="pane" onDismiss={handleDismiss} />;
}

/** These workers' cards, each opening its thread when this browser reaches that machine. */
export function RemoteWorkerCardList({
  workers,
  onOpenThread,
  onDismiss,
  placement = "conversation",
}: {
  workers: ReadonlyArray<StudioFleetRemoteWorker>;
  /** In the Threads pane every card spans the list as one row; in a conversation it fits its words. */
  placement?: "pane" | "conversation";
  /** Opens the thread beside the coordinator; without one it opens full page. */
  onOpenThread?: (threadId: ThreadId, environmentId: EnvironmentId) => void;
  /** Stops following a paused_auth remote worker; omitted when the session lacks operate scope. */
  onDismiss?: ((workerId: string) => Promise<void> | void) | undefined;
}) {
  const threads = useThreadShells();
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  const { openThread } = useOpenThread();
  const stillChecking = useMachineStillChecking();
  const nickname = useMachineNicknames();
  const named = workers.map((worker) => {
    const machineLabel = nickname(worker.environmentId, worker.machineLabel);
    return machineLabel === worker.machineLabel ? worker : { ...worker, machineLabel };
  });
  if (named.length === 0) return null;
  return (
    <ul
      className="sws-thread-cards"
      data-placement={placement}
      aria-label="Workers on other machines"
    >
      {named.map((worker) => {
        const reachableHere = remoteWorkerReachableHere(worker, threads);
        return (
          <li key={worker.id}>
            <RemoteWorkerCard
              worker={worker}
              // A connected machine whose threads have not loaded yet is still being checked too.
              checking={!reachableHere && (!bootstrapped || stillChecking(worker.environmentId))}
              onOpen={
                reachableHere
                  ? () =>
                      onOpenThread
                        ? onOpenThread(worker.remoteThreadId!, worker.environmentId)
                        : void openThread({
                            environmentId: worker.environmentId,
                            threadId: worker.remoteThreadId!,
                          })
                  : null
              }
              onDismiss={
                onDismiss && worker.state === "paused_auth" ? () => onDismiss(worker.id) : null
              }
            />
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The one line a card says: its state, and what to do when this browser cannot open the
 * thread. A start never confirmed has no thread there yet, so it gets no "open it" step.
 */
export function remoteWorkerCardMessage(
  worker: StudioFleetRemoteWorker,
  canOpen: boolean,
  checking: boolean,
): string {
  const { label } = remoteWorkerCardStatus(worker);
  if (canOpen || worker.remoteThreadId === null) return label;
  if (checking) return `${label}. Checking ${worker.machineLabel}…`;
  return `${label}. Connect ${worker.machineLabel} in Settings > Machines to open it here.`;
}

export function RemoteWorkerCard({
  worker,
  onOpen,
  onDismiss = null,
  checking = false,
}: {
  worker: StudioFleetRemoteWorker;
  /** Null when this browser has no connection to that machine's thread. */
  onOpen: (() => void) | null;
  /** Stops following a paused_auth worker; null when unavailable or not allowed. */
  onDismiss?: (() => Promise<void> | void) | null;
  /** The app is still finding out whether it reaches that machine. */
  checking?: boolean;
}) {
  const [confirmingKey, setConfirmingKey] = useState<string | null>(null);
  const [dismissing, setDismissing] = useState(false);
  const [dismissError, setDismissError] = useState<string | null>(null);
  const status = remoteWorkerCardStatus(worker);
  const message = remoteWorkerCardMessage(worker, onOpen !== null, checking);
  const title = worker.title.trim() || "Untitled thread";
  const showDismiss = worker.state === "paused_auth" && onDismiss !== null;
  const dismissKey = worker.id + ":" + worker.updatedAt;
  const isConfirming = showDismiss && confirmingKey === dismissKey;

  const handleConfirmDismiss = () => {
    if (!onDismiss || dismissing) return;
    setDismissing(true);
    setDismissError(null);
    void Promise.resolve(onDismiss())
      .then(() => {
        setConfirmingKey(null);
      })
      .catch((error: unknown) => {
        setDismissError(
          error instanceof Error ? error.message : "Could not stop following this worker.",
        );
      })
      .finally(() => {
        setDismissing(false);
      });
  };

  return (
    <div
      className="sws-thread-card"
      role="group"
      aria-label={`Thread ${title} on ${worker.machineLabel}, ${message}`}
      data-remote-worker={worker.id}
    >
      <span className="sws-thread-card-head">
        <span className="sws-dot" data-tone={status.tone} aria-hidden />
        <Tip label={title} side="top">
          <span className="sws-thread-card-title">{title}</span>
        </Tip>
        <span className="sws-machine-chip" data-machine={worker.machineId}>
          <LaptopIcon aria-hidden />
          <span className="min-w-0 truncate">{worker.machineLabel}</span>
        </span>
        {/* One message, clipped to the row; the whole of it shows on hover. */}
        <Tip label={message} side="top">
          <span className="sws-thread-card-status" role={checking ? "status" : undefined}>
            {message}
          </span>
        </Tip>
      </span>
      {onOpen || showDismiss ? (
        <span className="sws-thread-card-actions">
          {showDismiss ? (
            isConfirming ? (
              <>
                <span className="sws-thread-card-confirm-note">Won&apos;t notify coordinator</span>
                <button
                  type="button"
                  className="sws-thread-card-action"
                  data-action="confirm-dismiss-remote-worker"
                  aria-label={`Confirm stop following ${title} on ${worker.machineLabel}`}
                  disabled={dismissing}
                  onClick={handleConfirmDismiss}
                >
                  {dismissing ? "Stopping…" : "Stop"}
                </button>
                <button
                  type="button"
                  className="sws-thread-card-action"
                  data-action="cancel-dismiss-remote-worker"
                  disabled={dismissing}
                  onClick={() => {
                    setConfirmingKey(null);
                    setDismissError(null);
                  }}
                >
                  Cancel
                </button>
                {dismissError ? (
                  <span className="sws-thread-card-confirm-note" data-tone="error" role="alert">
                    {dismissError}
                  </span>
                ) : null}
              </>
            ) : (
              <Tip label="Stop following this worker without waiting for it to report back">
                <button
                  type="button"
                  className="sws-thread-card-action"
                  data-action="dismiss-remote-worker"
                  aria-label={`Stop following ${title} on ${worker.machineLabel}`}
                  onClick={() => {
                    setDismissError(null);
                    setConfirmingKey(dismissKey);
                  }}
                >
                  Stop following
                </button>
              </Tip>
            )
          ) : null}
          {onOpen ? (
            <Tip label={`Open this thread on ${worker.machineLabel}`}>
              <button
                type="button"
                className="sws-thread-card-action"
                aria-label={`Open ${title} on ${worker.machineLabel}`}
                onClick={onOpen}
              >
                <ExternalLinkIcon aria-hidden />
                <span className="min-w-0 truncate">Open on {worker.machineLabel}</span>
              </button>
            </Tip>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}
