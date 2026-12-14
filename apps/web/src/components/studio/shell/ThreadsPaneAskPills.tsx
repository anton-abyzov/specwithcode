import type { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import type {
  AttentionRoot,
  RemoteAsk,
} from "@specweave-studio/client-runtime/state/projectAttention";
import type { AttentionReason, ProjectAction } from "@specweave-studio/shared/projectAttention";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import { attentionActionWord } from "../../../studio/shellModel";
import { shortAskTitle } from "../../../studio/threadsPaneAsks";

/**
 * The pane header's pills for what needs the person (increment 1863): one press opens the
 * thread that holds the ask, the coordinator for its own and a worker for a worker's. A worker on another machine whose thread is not
 * loaded here has no row, so its pill is the way to it.
 */
export function ThreadsPaneAskPills(props: {
  /** The coordinator's own asks, one per machine that holds one. */
  coordinators: readonly { action: ProjectAction; machine: string | null }[];
  personal?: boolean | undefined;
  workers: { shown: readonly AttentionRoot[]; more: number };
  remote: readonly RemoteAsk[];
  say: (text: string) => string;
  /** The machine to name on a pill, or null when the thread runs on this pane's machine. */
  machineOf: (thread: EnvironmentThreadShell) => string | null;
  onOpen: (id: ThreadId, environmentId?: EnvironmentId) => void;
  onOpenAction: (id: ThreadId, environmentId: EnvironmentId, reason: AttentionReason) => void;
}) {
  const { say } = props;
  return (
    <>
      {props.coordinators.map(({ action, machine }) => (
        <button
          key={`${action.environmentId}:${action.threadId}`}
          type="button"
          className="sws-threads-ask"
          data-coordinator-ask
          data-coordinator-machine={machine ?? undefined}
          onClick={() =>
            props.onOpenAction(
              action.threadId as ThreadId,
              action.environmentId as EnvironmentId,
              action.reason,
            )
          }
        >
          <span className="sws-dot" data-tone="waiting" aria-hidden />
          {props.personal ? "Persi" : machine ? `${machine} coordinator` : "Coordinator"} ·{" "}
          {attentionActionWord(action.reason)}
        </button>
      ))}
      {props.workers.shown.map((root) => {
        const { thread } = root;
        const action = root.actions[0]!;
        const machine = props.machineOf(thread);
        const title = thread.title.trim() || say("Untitled thread");
        const word = attentionActionWord(action.reason);
        return (
          <button
            key={root.key}
            type="button"
            className="sws-threads-ask"
            data-worker-ask
            data-worker-machine={machine ?? undefined}
            title={title}
            aria-label={`${title} · ${word}${machine ? ` · ${machine}` : ""}`}
            onClick={() =>
              // The worker opens beside the coordinator, as its row does. An ask held by
              // a subagent folded into it opens that subagent, where the card is.
              action.threadId === thread.id && action.environmentId === thread.environmentId
                ? props.onOpen(thread.id, thread.environmentId)
                : props.onOpenAction(
                    action.threadId as ThreadId,
                    action.environmentId as EnvironmentId,
                    action.reason,
                  )
            }
          >
            <span className="sws-dot" data-tone="waiting" aria-hidden />
            {shortAskTitle(title)} · {word}
            {machine ? ` · ${machine}` : ""}
          </button>
        );
      })}
      {props.remote.map((ask) => {
        const title = ask.title || say("Untitled thread");
        const where = ask.machineLabel ? ` · ${ask.machineLabel}` : "";
        return (
          <button
            key={`${ask.environmentId}:${ask.threadId}`}
            type="button"
            className="sws-threads-ask"
            data-remote-ask
            data-worker-machine={ask.machineLabel ?? undefined}
            title={title}
            aria-label={`${title} · Needs you${where}`}
            onClick={() =>
              // Not loaded in this pane, so it opens as its own page on its machine.
              props.onOpenAction(
                ask.threadId as ThreadId,
                ask.environmentId as EnvironmentId,
                "approval",
              )
            }
          >
            <span className="sws-dot" data-tone="waiting" aria-hidden />
            {shortAskTitle(title)} · Needs you{where}
          </button>
        );
      })}
      {props.workers.more > 0 ? (
        <button
          type="button"
          className="sws-threads-ask"
          data-worker-ask-more={props.workers.more}
          aria-label={say(`${props.workers.more} more threads need you. Show them`)}
          onClick={() =>
            // The rows are the full list; the pills only lead to it.
            document.getElementById("sws-threads-needs-you")?.scrollIntoView({ block: "nearest" })
          }
        >
          +{props.workers.more} more
        </button>
      ) : null}
    </>
  );
}
