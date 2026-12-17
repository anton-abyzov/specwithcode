import {
  AuthEnvironmentMaintainScope,
  type EnvironmentId,
  type MachineResourceActionInput,
  type MachineResourceActionResult,
  type MachineResourceOwner,
  type MachineResourceProcess,
} from "@specweave-studio/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@specweave-studio/client-runtime/state/runtime";
import { type ReactNode, useCallback, useRef, useState } from "react";

import { useOpenChat } from "../../hooks/useOpenChat";
import { ensureLocalApi } from "../../localApi";
import { serverEnvironment } from "../../state/server";
import {
  readEnvironmentScope,
  useEnvironmentCardAnswerPresence,
  useEnvironmentScope,
} from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  type OwnerActionItem,
  ownerActionItems,
  ownerThreadToOpen,
} from "./machineResources.logic";

/**
 * The buttons inside an expanded leaderboard row (1904 AC-12, AC-15). They act
 * only on work Persi started for a thread, only through the actions the server
 * listed for that owner, and each one that stops or pauses something asks first.
 */
export interface OwnerActionsViewProps {
  readonly owner: MachineResourceOwner;
  readonly processes: ReadonlyArray<MachineResourceProcess>;
  /** The session may change this machine: maintain scope and a person, not an agent's key. */
  readonly canAct: boolean;
  readonly onOpenThread: (owner: MachineResourceOwner) => void;
  readonly confirm: (message: string, confirmLabel: string) => Promise<boolean>;
  readonly run: (input: MachineResourceActionInput) => Promise<MachineResourceActionResult>;
}

export function OwnerActionsView(props: OwnerActionsViewProps): ReactNode {
  const { owner } = props;
  const items = ownerActionItems(owner, props.processes, props.canAct);
  const [busy, setBusy] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const busyRef = useRef<string | null>(null);
  if (items.length === 0) return null;

  const press = async (item: OwnerActionItem) => {
    if (item.action === "open-thread") {
      props.onOpenThread(owner);
      return;
    }
    if (busyRef.current !== null) return;
    busyRef.current = item.key;
    setBusy(item.key);
    try {
      if (item.confirm !== null && !(await props.confirm(item.confirm, item.confirmLabel))) {
        return;
      }
      const result = await props.run({
        ownerId: owner.id,
        action: item.action,
        ...(owner.actionRevision ? { actionRevision: owner.actionRevision } : {}),
        ...(item.terminalId === undefined ? {} : { terminalId: item.terminalId }),
        ...(item.previewTabId === undefined ? {} : { previewTabId: item.previewTabId }),
      });
      setRefusal(result.ok ? null : (result.message ?? "Persi could not do that."));
    } catch (error) {
      setRefusal(
        error instanceof Error && error.message ? error.message : "Persi could not do that.",
      );
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  };

  return (
    <div>
      <div className="mr-actions-row" role="group" aria-label={`Actions for ${owner.label}`}>
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            className="mr-act"
            data-primary={item.primary ? "" : undefined}
            aria-busy={busy === item.key ? true : undefined}
            onClick={(event) => {
              event.stopPropagation();
              void press(item);
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
      {refusal === null ? null : (
        <p className="mr-refusal" role="alert">
          {refusal}
        </p>
      )}
    </div>
  );
}

/** Whether this window may stop or pause work on a machine, as the server will check it. */
export function useCanActOnMachine(environmentId: EnvironmentId | null): boolean {
  const canMaintain = useEnvironmentScope(environmentId, AuthEnvironmentMaintainScope);
  // The server refuses these actions to a coordinator's key (OWNER_ONLY_RPC_METHODS); the
  // session says so as its card presence. An older server does not say, and decides itself.
  const presence = useEnvironmentCardAnswerPresence(environmentId);
  return canMaintain && (presence === null || presence === "person");
}

export function OwnerActions(props: {
  readonly environmentId: EnvironmentId;
  readonly owner: MachineResourceOwner;
  readonly processes: ReadonlyArray<MachineResourceProcess>;
}): ReactNode {
  const { environmentId } = props;
  const canAct = useCanActOnMachine(environmentId);
  const openChat = useOpenChat();
  const runCommand = useAtomCommand(serverEnvironment.runMachineResourceAction, {
    reportFailure: false,
  });
  const onOpenThread = useCallback(
    (owner: MachineResourceOwner) => {
      const threadId = ownerThreadToOpen(owner);
      if (threadId === undefined) return;
      void openChat({
        environmentId,
        threadId,
        ...(owner.projectId === undefined ? {} : { projectId: owner.projectId }),
      });
    },
    [environmentId, openChat],
  );
  const confirm = useCallback(
    (message: string, confirmLabel: string) =>
      ensureLocalApi().dialogs.confirm(message, { variant: "destructive", confirmLabel }),
    [],
  );
  const run = useCallback(
    async (input: MachineResourceActionInput): Promise<MachineResourceActionResult> => {
      // The grant can change while the confirmation is open.
      if (!readEnvironmentScope(environmentId, AuthEnvironmentMaintainScope)) {
        return { ok: false, message: "This window may no longer change this machine." };
      }
      const result = await runCommand({ environmentId, input });
      if (result._tag === "Failure") {
        if (isAtomCommandInterrupted(result)) return { ok: true };
        throw squashAtomCommandFailure(result);
      }
      return result.value;
    },
    [environmentId, runCommand],
  );
  return (
    <OwnerActionsView
      owner={props.owner}
      processes={props.processes}
      canAct={canAct}
      onOpenThread={onOpenThread}
      confirm={confirm}
      run={run}
    />
  );
}
