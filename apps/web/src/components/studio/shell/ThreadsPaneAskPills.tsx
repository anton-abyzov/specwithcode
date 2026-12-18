import type { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import type {
  AttentionRoot,
  RemoteAsk,
} from "@specweave-studio/client-runtime/state/projectAttention";
import type { AttentionReason, ProjectAction } from "@specweave-studio/shared/projectAttention";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import { attentionActionWord } from "../../../studio/shellModel";
import { shortAskTitle, WORKER_ASK_LIMIT, type PaneAsks } from "../../../studio/threadsPaneAsks";
import { Tip } from "./Tip";

/**
 * The pane header's pills for what needs the person (increment 1863): one press opens the
 * thread that holds the ask, the coordinator for its own and a worker for a worker's. A worker on another machine whose thread is not
 * loaded here has no row, so its pill is the way to it.
 */
/** The asks the pane header leads to (see paneAsks). */
export type HeaderAsks = PaneAsks<
  AttentionRoot,
  { action: ProjectAction; machine: string | null; machineId: string },
  RemoteAsk
>;
type Open = (id: ThreadId, environmentId?: EnvironmentId) => void;
type OpenAction = (id: ThreadId, environmentId: EnvironmentId, reason: AttentionReason) => void;

/**
 * Opens the thread that holds a worker root's ask. The worker opens beside the
 * coordinator, as its row does. An ask held by a subagent folded into it opens that
 * subagent, where the card is.
 */
function openWorkerAsk(root: AttentionRoot, onOpen: Open, onOpenAction: OpenAction) {
  const { thread } = root;
  const action = root.actions[0]!;
  if (action.threadId === thread.id && action.environmentId === thread.environmentId)
    onOpen(thread.id, thread.environmentId);
  else
    onOpenAction(action.threadId as ThreadId, action.environmentId as EnvironmentId, action.reason);
}

/** One opener per thread that needs the person, in the order the pills show them. */
export function needsYouOpeners(
  input: HeaderAsks,
  onOpen: Open,
  onOpenAction: OpenAction,
): (() => void)[] {
  return [
    ...input.coordinators.map(
      ({ action }) =>
        () =>
          onOpenAction(
            action.threadId as ThreadId,
            action.environmentId as EnvironmentId,
            action.reason,
          ),
    ),
    ...input.workers.map((root) => () => openWorkerAsk(root, onOpen, onOpenAction)),
    ...input.remote.map(
      (ask) => () =>
        onOpenAction(ask.threadId as ThreadId, ask.environmentId as EnvironmentId, "approval"),
    ),
  ];
}

export function ThreadsPaneAskPills(props: {
  /** The coordinator's own asks, one per machine that holds one. */
  coordinators: readonly { action: ProjectAction; machine: string | null }[];
  personal?: boolean | undefined;
  asks: HeaderAsks;
  say: (text: string) => string;
  /** The machine to name on a pill, or null when the thread runs on this pane's machine. */
  machineOf: (thread: EnvironmentThreadShell) => string | null;
  onOpen: Open;
  onOpenAction: OpenAction;
  /** Jumps to the Needs you group in the list view (switching out of timeline mode if needed). */
  onShowMoreNeedsYou?: () => void;
}) {
  const { say } = props;
  const shown = props.asks.workers.slice(0, WORKER_ASK_LIMIT);
  const more = props.asks.workers.length - shown.length;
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
      {shown.map((root) => {
        const { thread } = root;
        const action = root.actions[0]!;
        const machine = props.machineOf(thread);
        const title = thread.title.trim() || say("Untitled thread");
        const word = attentionActionWord(action.reason);
        return (
          <Tip key={root.key} label={title}>
            <button
              type="button"
              className="sws-threads-ask"
              data-worker-ask
              data-worker-machine={machine ?? undefined}
              aria-label={`${title} · ${word}${machine ? ` · ${machine}` : ""}`}
              onClick={() => openWorkerAsk(root, props.onOpen, props.onOpenAction)}
            >
              <span className="sws-dot" data-tone="waiting" aria-hidden />
              {shortAskTitle(title)} · {word}
              {machine ? ` · ${machine}` : ""}
            </button>
          </Tip>
        );
      })}
      {props.asks.remote.map((ask) => {
        const title = ask.title || say("Untitled thread");
        const where = ask.machineLabel ? ` · ${ask.machineLabel}` : "";
        return (
          <Tip key={`${ask.environmentId}:${ask.threadId}`} label={title}>
            <button
              type="button"
              className="sws-threads-ask"
              data-remote-ask
              data-worker-machine={ask.machineLabel ?? undefined}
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
          </Tip>
        );
      })}
      {more > 0 ? (
        <button
          type="button"
          className="sws-threads-ask"
          data-worker-ask-more={more}
          aria-label={say(`${more} more threads need you. Show them`)}
          onClick={() => {
            // The rows are the full list; the pills only lead to it.
            if (props.onShowMoreNeedsYou) {
              props.onShowMoreNeedsYou();
              return;
            }
            document.getElementById("sws-threads-needs-you")?.scrollIntoView({ block: "nearest" });
          }}
        >
          +{more} more
        </button>
      ) : null}
    </>
  );
}
