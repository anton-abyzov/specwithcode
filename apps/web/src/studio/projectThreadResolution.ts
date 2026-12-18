import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import { scopedThreadKey, scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@specweave-studio/client-runtime/state/runtime";
import { useRef, useState } from "react";
import type * as Cause from "effect/Cause";
import type { useThreadActions } from "../hooks/useThreadActions";

function isSettlementUnsupported(result: unknown): boolean {
  if (typeof result !== "object" || result === null) return false;
  const failure = result as { _tag?: unknown; cause?: Cause.Cause<unknown> };
  if (failure._tag !== "Failure" || failure.cause === undefined) return false;
  const error = squashAtomCommandFailure({ ...failure, cause: failure.cause });
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { _tag?: unknown })._tag === "ThreadSettlementUnsupportedError"
  );
}

/** Legacy archived history and explicit settlement have the same project-level reopen action. */
export async function toggleProjectThreadResolution(
  thread: EnvironmentThreadShell,
  actions: Pick<
    ReturnType<typeof useThreadActions>,
    "unarchiveThread" | "unsettleThread" | "settleThread"
  >,
  refresh: () => void,
) {
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  if (thread.archivedAt !== null) {
    const restored = await actions.unarchiveThread(ref, { navigate: false });
    if (restored?._tag !== "Success") return restored;
    const reopened = await actions.unsettleThread(ref);
    refresh();
    // History a server only archived is back once restored: a server that predates
    // Resolve has no settlement to clear, so its refusal is not a failed reopen. The
    // button waits for that server's details, so this is never a version still loading.
    if (thread.settledOverride !== "settled" && isSettlementUnsupported(reopened)) return restored;
    return reopened;
  }
  return thread.settledOverride === "settled"
    ? actions.unsettleThread(ref)
    : actions.settleThread(ref);
}

export type ResolveNotice = { pending: boolean; message: string };
export const resolutionKey = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

/** Both the list and the open thread share the same in-flight request. */
export function useResolutionFeedback() {
  const inFlight = useRef(new Set<string>());
  const [notices, setNotices] = useState<Record<string, ResolveNotice>>({});
  function notice(thread: EnvironmentThreadShell) {
    return notices[resolutionKey(thread)];
  }
  async function run(
    thread: EnvironmentThreadShell,
    send: () => ReturnType<typeof toggleProjectThreadResolution>,
    pending: string,
    failed: string,
  ) {
    const key = resolutionKey(thread);
    if (inFlight.current.has(key)) return false;
    inFlight.current.add(key);
    setNotices((current) => ({ ...current, [key]: { pending: true, message: pending } }));
    let error: string | null = null;
    try {
      const result = await send();
      if (result?._tag === "Success") return true;
      if (result?._tag === "Failure") {
        if (result.cause !== undefined && isAtomCommandInterrupted(result)) return false;
        throw squashAtomCommandFailure(result);
      }
      error = failed;
    } catch (cause) {
      const reason =
        typeof cause === "object" && cause !== null && "message" in cause ? cause.message : cause;
      error = typeof reason === "string" && reason.trim() ? reason : failed;
    } finally {
      inFlight.current.delete(key);
      const message = error;
      setNotices((current) => {
        const next = { ...current };
        if (message === null) delete next[key];
        else next[key] = { pending: false, message };
        return next;
      });
    }
    return false;
  }
  return { notice, run };
}
