/**
 * The approval card of a mod an agent proposed from chat (`mod_propose`).
 *
 * It shows what approval is for: the mod's description, each permission in
 * words, the SHA-256 of its files and, folded, its source, all read at one
 * moment and shown only while they still match the hash in the card's id.
 * Nothing of the mod runs here. Approve answers the card; the mod's machine
 * approves that hash itself, and only for a person.
 */
import {
  type EnvironmentId,
  MOD_APPROVE_DECLINE,
  MOD_APPROVE_LABEL,
  MOD_APPROVE_QUESTION_ID,
  modPermissionWords,
  parseModApproveRequestId,
} from "@specweave-studio/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@specweave-studio/client-runtime/state/runtime";
import { ChevronDownIcon, PuzzleIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  PersonOnlyTailnetNote,
  usePersonOnlyAcceptBlockFor,
} from "../components/chat/CardAnswerNote";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../components/ui/collapsible";
import { useTx } from "../i18n";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useEnvironmentCardAnswerPresence } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import {
  listedModSha256,
  modApprovalOutcome,
  type ModApprovalOutcome,
  modApprovalReview,
  modFirstAction,
  modLiveState,
  type QuestionItem,
} from "./modApproval";
import { modApproveBlocked } from "./ModApproveAction";
import { revealModPane, useModPanePlacement } from "./ModPaneTab";
import { useModsList, useModsSupport } from "./ModsHost";
import { useModsStore } from "./modsStore";

const OUTCOME_BADGE: Record<
  Exclude<ModApprovalOutcome, "approved">,
  { label: string; variant: "success" | "warning" | "info" | "secondary" }
> = {
  waiting: { label: "Needs your review", variant: "info" },
  stale: { label: "Not approved", variant: "warning" },
  declined: { label: "Declined", variant: "secondary" },
  closed: { label: "Closed", variant: "secondary" },
};

const LIVE_BADGE = {
  running: { label: "Running", variant: "success" },
  changed: { label: "Changed, paused", variant: "warning" },
  off: { label: "Off", variant: "secondary" },
  gone: { label: "Removed", variant: "secondary" },
  unknown: { label: "Approved", variant: "success" },
} as const;

/** The pane or command a just-approved mod offers, one click from the card. */
function ModFirstAction({ mod }: { mod: string }) {
  const placement = useModPanePlacement();
  const panes = useModsStore((state) => state.panes);
  const commands = useModsStore((state) => state.commands);
  const channel = useModsStore((state) => state.channels[mod]);
  const action = modFirstAction(mod, panes, commands);
  if (action === null || channel === undefined) return null;
  return (
    <Button
      size="compact"
      variant="outline"
      onClick={() => {
        if (action.kind === "command") {
          channel.runCommand(action.name);
          return;
        }
        const pane = panes.find((entry) => entry.mod === mod && entry.id === action.paneId);
        if (pane) revealModPane(placement, pane);
      }}
    >
      {action.kind === "pane" ? `Show ${action.label}` : `Open ${action.label}`}
    </Button>
  );
}

export function ModApprovalCard(props: {
  readonly item: QuestionItem;
  readonly environmentId: EnvironmentId;
}) {
  const { item, environmentId } = props;
  const card = parseModApproveRequestId(item.requestId);
  const outcome = modApprovalOutcome(item);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { support } = useModsSupport(environmentId);
  const { data: list, refresh: refreshList } = useModsList(environmentId);
  // Read only while there is something to decide; an answered card needs no source.
  const review = useEnvironmentQuery(
    card !== null && outcome === "waiting" && support === "supported"
      ? serverEnvironment.modsRead({ environmentId, input: { name: card.name } })
      : null,
  );
  const respond = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  // The list follows every change on the mod's machine: when the mod's hash
  // there moves, the files shown here are read again.
  const listed = list?.mods;
  const listedSha256 = card === null ? null : listedModSha256(listed ?? null, card.name);
  const { refresh } = review;
  const waiting = outcome === "waiting";
  // A card can appear before this window's list heard of the mod.
  useEffect(() => {
    if (waiting) refreshList();
  }, [refreshList, waiting]);
  const readAtRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    // The first value is where the list stands; the read is already under way.
    if (waiting && readAtRef.current !== undefined && readAtRef.current !== listedSha256) {
      refresh();
    }
    readAtRef.current = listedSha256;
  }, [listedSha256, refresh, waiting]);
  const blockedOn = usePersonOnlyAcceptBlockFor(environmentId);
  // Who the mod's machine says this window's session is: only a person's may approve.
  const notAPerson = modApproveBlocked(useEnvironmentCardAnswerPresence(environmentId));
  const tx = useTx();
  const [sending, setSending] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (card === null) return null;

  const read = review.data;
  // Everything below the hash describes exactly these contents, or is not shown.
  const state = modApprovalReview({
    card,
    readSha256: read === null ? undefined : read.sha256,
    listed: listed ?? null,
  });
  const matches = read !== null && state === "matches";
  const changed = state === "changed";
  const live = outcome === "approved" ? modLiveState(list?.mods ?? null, card) : null;
  const badge =
    live !== null ? LIVE_BADGE[live] : OUTCOME_BADGE[outcome as keyof typeof OUTCOME_BADGE];
  const recorded = item.questions[0]?.question ?? "";

  const answer = async (label: string) => {
    setSending(label);
    setProblem(null);
    try {
      const result = await respond({
        environmentId,
        input: {
          threadId: item.threadId,
          requestId: item.requestId,
          answers: { [MOD_APPROVE_QUESTION_ID]: label },
        },
      });
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const failure = squashAtomCommandFailure(result);
        setProblem(
          failure instanceof Error && failure.message.trim().length > 0
            ? failure.message
            : "The answer could not be sent.",
        );
      }
    } finally {
      setSending(null);
    }
  };

  return (
    <section
      data-mod-approval-card={item.requestId}
      aria-label={`Approval for the ${card.name} mod`}
      className="flex flex-col gap-3 rounded-xl border border-border/80 bg-card/40 px-4 py-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <PuzzleIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 truncate font-medium text-sm">{card.name}</span>
        {matches && read.version ? (
          <span className="text-muted-foreground text-xs">{read.version}</span>
        ) : null}
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>

      {matches ? (
        <>
          {read.description ? <p className="text-sm text-foreground">{read.description}</p> : null}
          {read.permissions.length === 0 ? (
            <p className="text-muted-foreground text-xs">
              Asks for no permissions: it can only add its own commands, status, toasts and panes.
            </p>
          ) : (
            <div className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">It asks to:</span>
              <ul className="list-disc pl-5 text-foreground text-xs">
                {read.permissions.map((permission) => (
                  <li key={permission}>{modPermissionWords(permission)}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      ) : outcome === "waiting" && !changed ? (
        // Not read yet, or a service from before this card: the text recorded with the card.
        // Plain text: an agent wrote the description in it.
        <p className="whitespace-pre-wrap text-sm">{recorded}</p>
      ) : null}

      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
        <span className="shrink-0 text-muted-foreground">SHA-256</span>
        <code className="min-w-0 break-all font-mono text-foreground">{card.sha256}</code>
      </div>

      {matches && read.source !== null ? (
        <Collapsible>
          <CollapsibleTrigger className="group flex items-center gap-1 text-muted-foreground text-xs hover:text-foreground">
            <ChevronDownIcon
              className="size-3.5 transition-transform group-data-[panel-open]:rotate-180"
              aria-hidden
            />
            Source ({read.source.split("\n").length} lines)
          </CollapsibleTrigger>
          <CollapsiblePanel>
            {/* Shown as text. The mod's code is never run or rendered before approval. */}
            <pre className="mt-2 max-h-80 overflow-auto rounded-md border border-border/60 bg-muted/40 p-2 font-mono text-xs leading-snug whitespace-pre">
              {read.source}
            </pre>
          </CollapsiblePanel>
        </Collapsible>
      ) : null}

      {outcome === "waiting" && changed ? (
        <p role="status" className="text-warning-foreground text-xs">
          The mod's files changed after this card was shown, so nothing can be approved from it. Ask
          the agent to propose the mod again, or review it in Settings &gt; Mods.
        </p>
      ) : null}
      {outcome === "stale" ? (
        <p role="status" className="text-warning-foreground text-xs">
          Nothing was approved: the mod's contents changed after this card was shown. Ask the agent
          to propose it again, or review it in Settings &gt; Mods.
        </p>
      ) : null}
      {outcome === "declined" ? (
        <p className="text-muted-foreground text-xs">
          The mod stays pending and does not run. You can still approve it in Settings &gt; Mods.
        </p>
      ) : null}
      {live === "changed" ? (
        <p role="status" className="text-warning-foreground text-xs">
          The mod was edited after you approved it and is paused. Review it in Settings &gt; Mods.
        </p>
      ) : null}

      {outcome === "waiting" ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="compact"
              // Offered only for contents this card has read and shown.
              disabled={sending !== null || state !== "matches" || blockedOn !== null || notAPerson}
              onClick={() => void answer(MOD_APPROVE_LABEL)}
            >
              {MOD_APPROVE_LABEL}
            </Button>
            <Button
              size="compact"
              variant="outline"
              disabled={sending !== null}
              onClick={() => void answer(MOD_APPROVE_DECLINE)}
            >
              {MOD_APPROVE_DECLINE}
            </Button>
            <span className="text-muted-foreground text-xs">
              Approve runs exactly these contents, sandboxed, in every window of this machine.
            </span>
          </div>
          {blockedOn !== null ? (
            <PersonOnlyTailnetNote machine={blockedOn} />
          ) : notAPerson ? (
            <span role="note" data-mod-approve-blocked="" className="text-muted-foreground text-xs">
              {tx(
                "Only a person can approve a mod, and this window does not count as one. Approve it in the SpecWithCode desktop app on this machine, or pair this window or a phone with it first.",
              )}
            </span>
          ) : null}
          {problem !== null ? (
            <p role="alert" className="text-destructive-foreground text-xs">
              {problem}
            </p>
          ) : null}
        </div>
      ) : null}

      {live === "running" && environmentId === primaryEnvironmentId ? (
        <div className="flex flex-wrap items-center gap-2">
          <ModFirstAction mod={card.name} />
        </div>
      ) : null}
    </section>
  );
}
