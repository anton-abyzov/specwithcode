import type {
  EnvironmentId,
  HandOffResult,
  HandoffPreflightResult,
  ModelSelection,
  ScopedThreadRef,
  ThreadId,
} from "@specweave-studio/contracts";
import { scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";

import { readThreadShell, useThreadShell } from "../../state/entities";
import { handoffMode, runHandoffMode } from "../../studio/handoffMode";
import { useMachineNicknames } from "../../studio/machineNickname";
import { buildThreadRouteParams } from "../../threadRoutes";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  destinationNeedsUpdate,
  destinationsNeedingUpdate,
  destinationUpdateRows,
  pickDestination,
  type PreflightView,
} from "./HandoffResults";
import { bringBackWaitReason, pinnedDestination } from "./bringBack.logic";
import { HandoffDestinationUpdate } from "./HandoffDestinationUpdate";
import { HandoffModelPicker, useHandoffModelSummary } from "./HandoffModelPicker";
import { useHandoffDestinations } from "./useHandoffDestinations";
import {
  closeHandOffThreadDialog,
  HandOffThreadDialogView,
  noticeIsWarning,
  type HandOffThreadDialogMode,
} from "./HandOffThreadDialog";

export function HandOffThreadDialog({
  threadRef,
  mode,
  initialDestinationId,
  pinnedDestinationId = null,
  initialModel = null,
}: {
  threadRef: ScopedThreadRef;
  mode: HandOffThreadDialogMode;
  initialDestinationId: EnvironmentId | null;
  /** Bring back's source: the only machine offered, with no fallback. */
  pinnedDestinationId?: EnvironmentId | null;
  /** A model already checked for the chosen machine; else the thread's own. */
  initialModel?: ModelSelection | null;
}) {
  const router = useRouter();
  const name = useMachineNicknames();
  const [thread] = useState(() => readThreadShell(threadRef));
  const paired = useHandoffDestinations(threadRef.environmentId, mode === "switch-model");
  // Machines a check found without transfer records: shown as "Needs update", never a target.
  const [needsUpdate, setNeedsUpdate] = useState<
    ReadonlyMap<EnvironmentId, readonly HandoffPreflightResult[]>
  >(new Map());
  const destinations = useMemo(
    () => destinationsNeedingUpdate(paired, new Set(needsUpdate.keys())),
    [needsUpdate, paired],
  );
  const [destinationId, setDestinationId] = useState<EnvironmentId | null>(initialDestinationId);
  const [model, setModel] = useState<ModelSelection | null>(
    () => initialModel ?? thread?.modelSelection ?? null,
  );
  // A thread with no model opens on the picker, so it is never a dead end.
  const [moreOptionsOpen, setMoreOptionsOpen] = useState(
    () => !(initialModel ?? thread?.modelSelection),
  );
  const [preflight, setPreflight] = useState<PreflightView>({ state: "idle" });
  const [check, setCheck] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ value: HandOffResult; machine: string } | null>(null);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  // Bring back offers only its source and refuses rather than pick another.
  const pin =
    mode === "move" && pinnedDestinationId !== null
      ? pinnedDestination(destinations, pinnedDestinationId, name)
      : null;
  // A question, approval or sign-in arriving while the dialog is open stops it too.
  const liveThread = useThreadShell(pin ? threadRef : null);
  const blockedReason = pin ? (pin.refused ?? bringBackWaitReason(liveThread)) : null;
  // Moving defaults to the first reachable other machine; switching stays on this one.
  const destination =
    mode === "switch-model"
      ? threadRef.environmentId
      : pin
        ? pin.destination
        : // A machine found to need an update is never it, picked by hand or not.
          pickDestination(destinations, destinationId);
  const destinationLabel =
    destinations.find((item) => item.environmentId === destination)?.label ??
    (destination ? name(destination) : "");
  const modelSummary = useHandoffModelSummary(threadRef.environmentId, destination, model);

  useEffect(() => {
    if (destination === null || model === null) return;
    let live = true;
    setPreflight({ state: "checking" });
    void runHandoffMode(handoffMode.preflight, {
      environmentId: threadRef.environmentId,
      input: {
        destinationEnvironmentId: destination,
        threadIds: [threadRef.threadId],
        modelSelection: model,
      },
    }).then((next) => {
      if (!live) return;
      if (next.ok && destinationNeedsUpdate(next.value)) {
        // Its row turns into "Needs update" with its own update action; the next machine is checked.
        setNeedsUpdate((current) => new Map(current).set(destination, next.value));
        return;
      }
      setPreflight(
        next.ok ? { state: "done", results: next.value } : { state: "error", message: next.error },
      );
    });
    return () => {
      live = false;
    };
  }, [check, destination, model, threadRef.environmentId, threadRef.threadId]);

  // Nothing to check without a machine and a model; an earlier verdict no longer applies.
  const shownPreflight: PreflightView =
    destination === null || model === null ? { state: "idle" } : preflight;

  if (thread === null) return null;

  const openThread = (threadId: ThreadId, environmentId: EnvironmentId) => {
    closeHandOffThreadDialog();
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
    });
  };

  const submit = async () => {
    if (destination === null) return;
    // Bring back reads the thread again at confirm: it never interrupts a wait.
    if (pin) {
      const refused = pin.refused ?? bringBackWaitReason(readThreadShell(threadRef));
      if (refused !== null) {
        setError(refused);
        return;
      }
    }
    setSubmitting(true);
    setError(null);
    const next = await runHandoffMode(handoffMode.handOff, {
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        destinationEnvironmentId: destination,
        ...(model ? { modelSelection: model } : {}),
      },
    });
    if (mounted.current) setSubmitting(false);
    if (!next.ok) {
      if (mounted.current) setError(next.error);
      return;
    }
    const machine = name(next.value.environmentId, next.value.machineLabel);
    // The open dialog shows the result itself; a toast only when it is gone.
    if (mounted.current) {
      setResult({ value: next.value, machine });
      return;
    }
    const notice = next.value.notice;
    toastManager.add(
      stackedThreadToast({
        type: notice && noticeIsWarning(notice) ? "warning" : "success",
        title: mode === "move" ? `Handed off to ${machine}` : "Model switched",
        ...(notice ? { description: notice } : {}),
      }),
    );
  };

  const recheck = () => {
    setError(null);
    setCheck((value) => value + 1);
  };

  return (
    <HandOffThreadDialogView
      mode={mode}
      title={thread.title || "Untitled thread"}
      destinations={pin ? pin.destinations : destinations}
      blockedReason={blockedReason}
      destinationId={destination}
      onDestination={(environmentId) => {
        setDestinationId(environmentId);
        setError(null);
      }}
      modelSummary={modelSummary}
      modelPicker={
        <HandoffModelPicker
          sourceEnvironmentId={threadRef.environmentId}
          destinationEnvironmentId={destination}
          value={model}
          disabled={submitting}
          ariaLabel={mode === "move" && destinationLabel ? `Model on ${destinationLabel}` : "Model"}
          onChange={(selection) => {
            setModel(selection);
            setError(null);
          }}
        />
      }
      moreOptionsOpen={moreOptionsOpen}
      onMoreOptionsChange={setMoreOptionsOpen}
      preflight={shownPreflight}
      destinationUpdate={
        <>
          {destinationUpdateRows(
            needsUpdate,
            shownPreflight.state === "done" ? destination : null,
            shownPreflight.state === "done" ? shownPreflight.results : [],
            (id) => destinations.find((item) => item.environmentId === id)?.label ?? name(id),
          ).map((row) => (
            <HandoffDestinationUpdate
              key={row.environmentId}
              environmentId={row.environmentId}
              label={row.label}
              results={row.results}
              onUpdated={() => {
                setNeedsUpdate((current) => {
                  const next = new Map(current);
                  next.delete(row.environmentId);
                  return next;
                });
                recheck();
              }}
            />
          ))}
        </>
      }
      onRecheck={recheck}
      submitting={submitting}
      error={error}
      result={result}
      onSubmit={() => void submit()}
      onCancel={closeHandOffThreadDialog}
      onOpenContinuation={() => {
        if (result) openThread(result.value.threadId, result.value.environmentId);
      }}
    />
  );
}
