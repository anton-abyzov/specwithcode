import { scopeProjectRef } from "@specweave-studio/client-runtime/environment";
import { availableScratchWorkspaceRoot } from "@specweave-studio/client-runtime/operations/projects";
import type { EnvironmentId, ProjectId, QuickAskTarget } from "@specweave-studio/contracts";
import { useCallback, useMemo, useSyncExternalStore } from "react";

import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useScratchProject } from "~/hooks/useScratchProject";
import { useAideEnabled } from "~/hooks/useSettings";
import { useProjects } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { machineNickname } from "~/studio/machineNickname";
import { findMachineAssistant } from "~/studio/personalAssistant";

import { type QuickAskMachine, type QuickAskStart, resolveQuickAskStart } from "./quickAsk.logic";

// Whether the conversation on screen is a plain chat opened because Persi was asked for
// and is not on the machine. One pop-up, one conversation: a module value is enough.
let fellBack = false;
const fellBackListeners = new Set<() => void>();
function setFellBack(next: boolean) {
  if (fellBack === next) return;
  fellBack = next;
  for (const listener of fellBackListeners) listener();
}
export function useQuickAskFellBack(): boolean {
  return useSyncExternalStore(
    (listener) => {
      fellBackListeners.add(listener);
      return () => fellBackListeners.delete(listener);
    },
    () => fellBack,
  );
}

/** The machines a pop-up message can go to, and what each offers. */
export function useQuickAskMachines(): ReadonlyArray<QuickAskMachine> {
  const { environments } = useEnvironments();
  const projects = useProjects();
  return useMemo(
    () =>
      environments.map((environment) => ({
        environmentId: environment.environmentId,
        label: machineNickname(environment.environmentId, environment.label),
        connected: environment.connection.phase === "connected",
        // A seat on a machine this window cannot reach now is a seat it cannot open.
        assistantProjectId:
          environment.connection.phase === "connected"
            ? (findMachineAssistant(projects, environment.environmentId)?.id ?? null)
            : null,
        // Permission is not read here: it is loaded on demand, and starting the chat waits
        // for it and says so when it is refused.
        chatAvailable:
          availableScratchWorkspaceRoot(environment.connection.phase, environment.serverConfig) !==
          null,
      })),
    [environments, projects],
  );
}

/**
 * Starts the pop-up's next conversation as a draft and shows it. Nothing is sent and
 * nothing is created on a machine until the person presses Enter.
 */
export function useQuickAskStarter() {
  const machines = useQuickAskMachines();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const assistantEnabled = useAideEnabled();
  const handleNewThread = useNewThreadHandler();
  const { startNewChat } = useScratchProject();

  const resolve = useCallback(
    (target: QuickAskTarget, machine: string | null): QuickAskStart =>
      resolveQuickAskStart({ target, machine, primaryEnvironmentId, assistantEnabled, machines }),
    [assistantEnabled, machines, primaryEnvironmentId],
  );

  const start = useCallback(
    async (decision: QuickAskStart): Promise<boolean> => {
      if (decision.kind === "none") return false;
      const environmentId = decision.environmentId as EnvironmentId;
      const opened =
        decision.kind === "assistant"
          ? await handleNewThread(scopeProjectRef(environmentId, decision.projectId as ProjectId), {
              envMode: "local",
              replace: true,
            })
          : await startNewChat(environmentId);
      if (opened !== null) setFellBack(decision.kind === "chat" && decision.insteadOfAssistant);
      return opened !== null;
    },
    [handleNewThread, startNewChat],
  );

  return { machines, resolve, start };
}
