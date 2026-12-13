import type { ProjectAttention } from "@specweave-studio/client-runtime/state/projectAttention";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import type { AttentionReason } from "@specweave-studio/shared/projectAttention";

import { attentionActionWord } from "../../../studio/shellModel";

/** Under a thread's row: what its subagents ask the person, each opening where it is answered. */
export function ThreadRowRequests(props: {
  attention: ProjectAttention | undefined;
  thread: EnvironmentThreadShell;
  onOpen: (id: ThreadId, environmentId: EnvironmentId, reason: AttentionReason) => void;
}) {
  const { thread } = props;
  const root = props.attention?.roots.find(
    (root) => root.thread.id === thread.id && root.thread.environmentId === thread.environmentId,
  );
  const children = root?.actions.filter((action) => action.threadId !== thread.id) ?? [];
  if (!children.length) return null;
  return (
    <details className="w-full px-4 pb-2 text-xs" data-attention-requests>
      <summary className="cursor-pointer">
        {children.length} {children.length === 1 ? "request" : "requests"} from subagents
      </summary>
      <ul>
        {children.map((request) => (
          <li key={request.key}>
            <button
              type="button"
              className="py-1 text-left underline"
              data-request-id={request.requestId}
              onClick={() =>
                props.onOpen(
                  request.threadId as ThreadId,
                  request.environmentId as EnvironmentId,
                  request.reason,
                )
              }
            >
              {attentionActionWord(request.reason)} · {request.title || "Subagent"}. Open{" "}
              {request.reason === "message" ? "message" : "request"}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
