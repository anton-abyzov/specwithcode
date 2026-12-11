import { presentPendingBackgroundWork } from "@specweave-studio/client-runtime/state/thread-execution";
import type { OrchestrationV2PendingBackgroundTask, ThreadId } from "@specweave-studio/contracts";

import {
  BackgroundWorkIcon,
  BackgroundWorkLabel,
  BackgroundWorkStopButton,
} from "./BackgroundWorkStrip";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

/**
 * The open thread's background-work strip: the provider's own work plus the
 * child threads it waits on (waitedOnBackgroundTasks). Each subagent row opens
 * its thread. Stop ends the provider's work only, so it is offered only when
 * the provider has some; the child threads waited on are not part of it.
 */
export function backgroundWorkBannerItem(input: {
  readonly threadId: string;
  readonly providerTasks: readonly OrchestrationV2PendingBackgroundTask[];
  readonly waitedOn: readonly OrchestrationV2PendingBackgroundTask[];
  readonly onOpenRelatedThread: (threadId: ThreadId) => void;
  readonly stop: {
    readonly stopping: boolean;
    readonly disabled: boolean;
    readonly onStop: () => void;
  };
}): ComposerBannerStackItem | null {
  const presentation = presentPendingBackgroundWork([...input.providerTasks, ...input.waitedOn]);
  if (presentation === null) return null;
  return {
    id: `background-work:${input.threadId}`,
    variant: "default",
    priority: "activity",
    // A dev server can run for hours after the agent is done, so only work that
    // will wake the agent pulses.
    icon: <BackgroundWorkIcon kind={presentation.kind} running={presentation.waiting} />,
    title: (
      <BackgroundWorkLabel
        presentation={presentation}
        onOpenRelatedThread={input.onOpenRelatedThread}
      />
    ),
    actions:
      input.providerTasks.length === 0 ? undefined : (
        <BackgroundWorkStopButton
          stopping={input.stop.stopping}
          disabled={input.stop.disabled}
          onStop={input.stop.onStop}
        />
      ),
  };
}
