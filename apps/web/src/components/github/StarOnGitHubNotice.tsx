import {
  orchestrationV2RunStartMessageId,
  type OrchestrationV2ThreadProjection,
} from "@specweave-studio/contracts";
import { isPersonalAssistantProject } from "@specweave-studio/shared/personalAssistant";
import { isUnattendedProject } from "@specweave-studio/shared/projectOrigin";
import { StarIcon } from "lucide-react";
import { useMemo } from "react";

import { useClientSettings, useUpdateClientSettings } from "../../hooks/useSettings";
import { useTx } from "../../i18n";
import { isOrchestratorThreadId } from "../../studio/projectCoordinatorThreads";
import { isCoordinatorNamedThread } from "../../studio/threadTitles";
import type { Project, ThreadShell } from "../../types";
import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { Button } from "../ui/button";
import { openRepository } from "./StarOnGitHub";

interface StarNoticeProjection {
  readonly runs: ReadonlyArray<
    Pick<OrchestrationV2ThreadProjection["runs"][number], "id" | "startMessageId" | "userMessageId">
  >;
  readonly messages: ReadonlyArray<
    Pick<
      OrchestrationV2ThreadProjection["messages"][number],
      "id" | "createdBy" | "scheduledTaskId"
    >
  >;
}

export interface StarNoticeInput {
  readonly settingsReady: boolean;
  /** False in a view that only shows the thread, or while its history still loads. */
  readonly threadOpen: boolean;
  readonly working: boolean;
  /** An approval, a question, a plan to accept or held messages wait for the person. */
  readonly waitingForPerson: boolean;
  readonly latestRun: { readonly runId: string; readonly status: string } | null;
  readonly latestRunSettled: boolean;
  readonly runtime: {
    readonly status: string;
    readonly lastErrorClass?: string | null | undefined;
  } | null;
  readonly projection: StarNoticeProjection | null;
  readonly thread:
    | (Pick<ThreadShell, "id"> &
        Partial<
          Pick<ThreadShell, "createdBy" | "lineage" | "reportedBlocker" | "pendingBackgroundTasks">
        >)
    | null;
  readonly project: Pick<Project, "workspaceRoot" | "workspaceSettings"> | null;
}

/** The person asked for the run themselves: no agent, wake or routine sent its first message. */
function personStartedRun(projection: StarNoticeProjection, runId: string): boolean {
  const run = projection.runs.find((candidate) => candidate.id === runId);
  if (!run) return false;
  const startId = orchestrationV2RunStartMessageId(run);
  const message = projection.messages.find((candidate) => candidate.id === startId);
  return message?.createdBy === "user" && message.scheduledTaskId === undefined;
}

/** Whether the open thread just finished a task its person asked for, with nothing else going on. */
export function starNoticeApplies(input: StarNoticeInput): boolean {
  const { latestRun, projection, project, runtime, thread } = input;
  if (!input.settingsReady || !input.threadOpen) return false;
  if (latestRun === null || projection === null || project === null || thread === null)
    return false;
  if (isPersonalAssistantProject(project) || isUnattendedProject(project)) return false;
  if (project.workspaceSettings?.coordinatorThreadId === thread.id) return false;
  if (isOrchestratorThreadId(thread.id) || isCoordinatorNamedThread(thread)) return false;
  if (input.working || !input.latestRunSettled || latestRun.status !== "completed") return false;
  if (runtime?.status === "failed" || runtime?.lastErrorClass === "usage_limit") return false;
  if (input.waitingForPerson || thread.reportedBlocker) return false;
  if ((thread.pendingBackgroundTasks?.length ?? 0) > 0) return false;
  return personStartedRun(projection, latestRun.runId);
}

/**
 * The composer's notices, with the star notice when nothing else is shown there.
 * Any answer hides it for good, through the same setting as the first-run link.
 */
export function useStarOnGitHubNotice(
  items: ComposerBannerStackItem[],
  input: StarNoticeInput,
): ComposerBannerStackItem[] {
  const tx = useTx();
  const dismissed = useClientSettings((settings) => settings.starOnGitHubDismissed);
  const updateClientSettings = useUpdateClientSettings();
  const show = !dismissed && items.length === 0 && starNoticeApplies(input);
  return useMemo(() => {
    if (!show) return items;
    const hide = () => void updateClientSettings({ starOnGitHubDismissed: true });
    return [
      {
        id: "star-on-github",
        variant: "default",
        priority: "notice",
        icon: <StarIcon />,
        title: tx("Did this help?"),
        description: tx("A GitHub star helps other developers find SpecWithCode."),
        actionsLayout: "wrap-below",
        actions: (
          <>
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                openRepository();
                hide();
              }}
            >
              {tx("Star on GitHub")}
            </Button>
            <Button size="xs" variant="outline" onClick={hide}>
              {tx("Not now")}
            </Button>
          </>
        ),
        dismissLabel: tx("Dismiss notice"),
        onDismiss: hide,
      },
    ];
  }, [items, show, tx, updateClientSettings]);
}
