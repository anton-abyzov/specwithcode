/**
 * Coordinator messages inside a project's conversation (1427 AC-18): the kept
 * messages with what their cards need, and the "Messages between coordinators"
 * filter that lists only them.
 */
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/models";
import type { EnvironmentProject } from "@specweave-studio/client-runtime/state/shell";
import type { CoordinatorMessageView, EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import type { TimestampFormat } from "@specweave-studio/contracts/settings";
import { useCallback, useMemo } from "react";

import { useMachineNicknames } from "../../studio/machineNickname";
import { coordinatorActionText } from "../../studio/projectCoordinatorMessageDisplay";
import { useTx } from "../../i18n";
import {
  coordinatorMessageRoots,
  coordinatorMessageRow,
  placeOutgoingMessages,
  repliesTo,
  rowMessages,
} from "../../studio/coordinatorMessages";
import { useCoordinatorMessages } from "../../studio/useCoordinatorMessages";
import { formatShortTimestamp } from "../../timestampFormat";
import { viewerIso } from "../../viewerDate";
import ChatMarkdown from "../ChatMarkdown";
import { threadRelationshipStatusLabel } from "../chat/ThreadRelationshipIcon";
import { Button } from "../ui/button";
import {
  CoordinatorMessageCard,
  type CoordinatorMessageCardProps,
  CoordinatorOutgoingMessages,
} from "./CoordinatorMessageCard";

export function useConversationCoordinatorMessages(
  project: EnvironmentProject,
  onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void,
  timestampFormat: TimestampFormat,
  threads: readonly EnvironmentThreadShell[] = [],
): {
  readonly linked: boolean;
  readonly byId: ReadonlyMap<string, CoordinatorMessageView>;
  readonly card: CoordinatorMessageCardProps;
} {
  const members = project.workspaceSettings?.logicalProject?.members;
  const { list } = useCoordinatorMessages({
    environmentId: project.environmentId,
    projectId: project.id,
    enabled: members !== undefined,
  });
  const byId = useMemo(() => new Map(list.map((message) => [message.id, message])), [list]);
  const peerCoordinator = useCallback(
    (environmentId: string) =>
      members?.find((member) => member.environmentId === environmentId)?.coordinatorThreadId ??
      null,
    [members],
  );
  const renderText = useCallback(
    (text: string, sourceEnvironmentId?: EnvironmentId) => (
      <ChatMarkdown
        text={text}
        cwd={project.workspaceRoot ?? undefined}
        environmentId={project.environmentId}
        systemSettingsEnvironmentId={sourceEnvironmentId ?? project.environmentId}
        isStreaming={false}
      />
    ),
    [project.workspaceRoot, project.environmentId],
  );
  const formatTime = useCallback(
    (epochMs: number) => formatShortTimestamp(new Date(epochMs).toISOString(), timestampFormat),
    [timestampFormat],
  );
  // Collect only threads actually referenced by coordinator message chips so large
  // projects never serialize thousands of unrelated thread statuses on every render.
  const referencedThreadKeys = useMemo(() => {
    if (list.length === 0) return null;
    const keys = new Set<string>();
    for (const message of list) {
      for (const ref of message.refs) {
        if (ref.kind === "thread") {
          keys.add(`${ref.environmentId}:${ref.threadId}`);
        }
      }
    }
    return keys.size > 0 ? keys : null;
  }, [list]);
  const statusKey =
    referencedThreadKeys === null
      ? ""
      : (() => {
          const lines: string[] = [];
          for (const thread of threads) {
            const key = `${thread.environmentId}:${thread.id}`;
            if (referencedThreadKeys.has(key)) {
              lines.push(`${key}=${thread.runtime?.status ?? ""}`);
            }
          }
          return lines.join("\n");
        })();
  const threadStatus = useMemo(() => {
    if (statusKey === "") {
      return () => null;
    }
    const statuses = new Map(
      statusKey.split("\n").map((line) => {
        const at = line.lastIndexOf("=");
        return [line.slice(0, at), line.slice(at + 1)] as const;
      }),
    );
    return (threadId: string, environmentId: string) => {
      const status = statuses.get(`${environmentId}:${threadId}`);
      return status ? threadRelationshipStatusLabel(status) : null;
    };
  }, [statusKey]);
  const card = useMemo<CoordinatorMessageCardProps>(
    // Every posted message has its own row in the conversation; placement nests the others.
    () => ({
      all: list,
      onOpenThread,
      peerCoordinator,
      renderText,
      formatTime,
      threadStatus,
      nestReplies: false,
    }),
    [list, onOpenThread, peerCoordinator, renderText, formatTime, threadStatus],
  );
  return { linked: members !== undefined, byId, card };
}

/**
 * Where the shown rows put messages: a posted message's card replaces its row
 * (one whose record is gone keeps its plain row), and each message this machine
 * sent sits under the reply of the turn that sent it, with the answers no row shows
 * (quiet, held or arriving) under it. A message no row stands for
 * shows at the end, unless it is older than the first shown row while earlier
 * rows are hidden: it shows once they are.
 */
export function usePeerMessagePlacement(
  peer: {
    readonly byId: ReadonlyMap<string, CoordinatorMessageView>;
    readonly card: CoordinatorMessageCardProps;
  },
  rows: readonly {
    readonly message: {
      readonly id: string;
      readonly runId?: string | null | undefined;
      readonly createdAt?: Parameters<typeof viewerIso>[0];
    };
  }[],
  firstShown: number,
  moreHistory = false,
  ready = true,
) {
  const { byId } = peer;
  const { all } = peer.card;
  return useMemo(() => {
    // Wait until the thread's own rows have hydrated before dumping unplaced
    // peer messages into the fallback tail; otherwise initial open flashes a
    // dense stack of To/From coordinator rows that pops apart 1-2s later.
    if (!ready) {
      return {
        cards: new Map<string, CoordinatorMessageView[]>(),
        outgoing: {
          byRow: new Map<string, CoordinatorMessageView[]>(),
          rest: [] as CoordinatorMessageView[],
        },
        incomingRest: [] as CoordinatorMessageView[],
        card: peer.card,
      };
    }
    const shown = rows.slice(firstShown).map(({ message }) => message);
    const cards = new Map<string, CoordinatorMessageView[]>();
    for (const message of shown) {
      const at = coordinatorMessageRow(message.id);
      const found = at === null ? [] : rowMessages(at, byId, all);
      if (found.length > 0) cards.set(message.id, found);
    }
    // Every loaded row, so a message sent by a turn above the window stays with that turn.
    const placed = placeOutgoingMessages(
      all,
      rows.map(({ message }) => ({ id: message.id, runId: message.runId ?? null })),
    );
    const firstAt = Date.parse(viewerIso(shown[0]?.createdAt) ?? "");
    const earlier =
      (firstShown > 0 || moreHistory) && Number.isFinite(firstAt)
        ? (message: CoordinatorMessageView) => message.receivedAt < firstAt
        : () => Boolean(moreHistory && shown.length === 0);
    const shownIds = new Set(shown.map((message) => message.id));
    const outgoing = {
      byRow: new Map([...placed.byRow].filter(([rowId]) => shownIds.has(rowId))),
      rest: placed.rest.filter((message) => !earlier(message)),
    };
    // Incoming messages no row stands for, shown or above the window (quiet, held or not
    // yet posted), so none is lost from the conversation.
    const carded = new Set(
      rows.flatMap(({ message }) => {
        const at = coordinatorMessageRow(message.id);
        return at === null ? [] : rowMessages(at, byId, all).map((each) => each.id);
      }),
    );
    const nests = (reply: CoordinatorMessageView) =>
      reply.direction === "incoming" && !carded.has(reply.id);
    // Answers nest under the message they answer, wherever it sits, so each shows once.
    const nested = new Set(
      [...[...placed.byRow.values()].flat(), ...placed.rest].flatMap((sent) =>
        repliesTo(sent, all)
          .filter(nests)
          .map((reply) => reply.id),
      ),
    );
    const incomingRest = all
      .filter(
        (message) =>
          message.direction === "incoming" &&
          !carded.has(message.id) &&
          !nested.has(message.id) &&
          !earlier(message),
      )
      .toSorted((a, b) => a.receivedAt - b.receivedAt);
    // Incoming messages never nest our replies here: those sit under the turn that sent them.
    const card = { ...peer.card, nestReplies: nests };
    return { cards, outgoing, incomingRest, card };
  }, [ready, rows, firstShown, moreHistory, byId, all, peer.card]);
}

/** The filter's switch, shown once a message was sent or received here. */
export function CoordinatorMessagesFilterSwitch(props: {
  readonly card: CoordinatorMessageCardProps;
  readonly on: boolean;
  readonly onChange: (on: boolean) => void;
}) {
  const tx = useTx();
  if (props.card.all.length === 0 && !props.on) return null;
  return (
    <div data-coordinator-messages-filter="">
      <Button
        variant={props.on ? "secondary" : "outline"}
        size="sm"
        aria-pressed={props.on}
        onClick={() => props.onChange(!props.on)}
      >
        {props.on ? tx("Show the whole conversation") : tx("Messages between coordinators")}
      </Button>
    </div>
  );
}

/** Every message between coordinators, oldest first, each reply under its message. */
export function CoordinatorMessagesOnly(props: { readonly card: CoordinatorMessageCardProps }) {
  const tx = useTx();
  const roots = useMemo(() => coordinatorMessageRoots(props.card.all), [props.card.all]);
  const card = { ...props.card, nestReplies: true };
  if (roots.length === 0)
    return (
      <p className="project-muted" role="status">
        {tx("No messages between coordinators yet.")}
      </p>
    );
  return (
    <>
      {roots.map((message) =>
        message.direction === "incoming" ? (
          <CoordinatorMessageCard key={message.id} {...card} messages={[message]} />
        ) : (
          <CoordinatorOutgoingMessages key={message.id} {...card} messages={[message]} />
        ),
      )}
    </>
  );
}

/** The sender's actionable step, without delivery state, refs or replies. */
export function CoordinatorActions({ messages }: { messages: readonly CoordinatorMessageView[] }) {
  const machine = useMachineNicknames();
  const tx = useTx();
  return messages.map(({ id, userStep, subject }) => (
    <div className="project-inline-notice" role="status" key={id} data-follow-anchor={id}>
      {userStep
        ? tx("On {machine}: {step}", {
            machine: machine(userStep.environmentId),
            step: coordinatorActionText(userStep.text),
          })
        : coordinatorActionText(subject)}
    </div>
  ));
}
