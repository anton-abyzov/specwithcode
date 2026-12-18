import { routineTrackTitle } from "./RoutineTrackPicker";
import { renderRich } from "../../i18n/rich";
/** One routine in Settings > Projects > Routines: state, when it runs next, where it lands, its actions. */
import { useTx } from "../../i18n";
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import {
  InboxIcon,
  MoreHorizontalIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  Trash2Icon,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ScheduledTask,
  type ScheduledTaskWebhookDeliverySummary,
} from "@specweave-studio/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@specweave-studio/client-runtime/state/runtime";
import { routineCadenceLabel } from "@specweave-studio/shared/routineBrief";

import { requestConfirmDialog } from "../../confirmDialog";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { teamRulesReachLock } from "../../teamRules/teamRulesView";
import { useTeamRules } from "../../teamRules/useTeamRules";
import { readEnvironmentScope } from "../../state/session";
import {
  routineDestinationLabel,
  routineRunTimeLabel,
  routineState,
  type RoutineTone,
} from "../../studio/routinePresentation";
import {
  DELIVERY_OUTCOME_LABELS,
  deliveryOutcomeVariant,
  relativeLabel,
} from "./scheduledTasksSettings.logic";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Label } from "../ui/label";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SettingsRow, TeamRulesLabel } from "./settingsLayout";

const STATE_BADGE: Record<RoutineTone, "success" | "error" | "info" | "outline"> = {
  active: "success",
  listening: "success",
  running: "info",
  failed: "error",
  paused: "outline",
  finished: "outline",
  manual: "outline",
};

/**
 * The revision the row showed, sent with a change: the routine's runner
 * refuses one made against a copy that went stale. A machine that predates
 * revisions lists none, and none is sent.
 */
export function shownRevision(task: Pick<ScheduledTask, "revision" | "definitionHash">) {
  return {
    ...(task.revision === undefined ? {} : { expectedRevision: task.revision }),
    // On a machine that only keeps a copy: the definition the row showed.
    ...(task.definitionHash === undefined ? {} : { expectedDefinition: task.definitionHash }),
  };
}

/** Asks before a delete; deleting a routine cannot be undone. */
export async function confirmRoutineDelete(message: string): Promise<boolean> {
  return (
    (await requestConfirmDialog(message, { variant: "destructive", confirmLabel: "Delete" })) ??
    // No themed dialog host is mounted; fall back to the native prompt rather than deleting unasked.
    window.confirm(message.replace("\n", " "))
  );
}

export function ScheduledTaskRow({
  environmentId,
  task,
  projectLabel = null,
  machineLabel = null,
  providerLabel = null,
  compact = false,
  onEdit,
}: {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask;
  /** The routine's project, named when the list spans several projects. */
  readonly projectLabel?: string | null;
  /** The machine it runs on, named when the list is not grouped by machine. */
  readonly machineLabel?: string | null;
  /** The provider it is pinned to or starts on, named when not grouped by provider. */
  readonly providerLabel?: string | null;
  /** One line for paused and finished routines: no prompt, no last error. */
  readonly compact?: boolean;
  readonly onEdit: () => void;
}) {
  const tx = useTx();
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const [busy, setBusy] = useState(false);
  const [deliveriesOpen, setDeliveriesOpen] = useState(false);
  const isWebhook = task.schedule.type === "webhook";
  const webhooksLock = teamRulesReachLock(useTeamRules(environmentId).summary, "webhooks");
  const toggle = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "scheduled task enabled",
  });
  const run = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "scheduled task run now",
  });
  const remove = useAtomCommand(serverEnvironment.deleteScheduledTask, {
    label: "scheduled task delete",
  });
  const act = async (action: "toggle" | "run" | "delete") => {
    if (busy || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    if (
      action === "delete" &&
      !(await confirmRoutineDelete(
        `Delete the routine "${task.title}"?\nIt stops running and cannot be restored.`,
      ))
    ) {
      return;
    }
    setBusy(true);
    const result =
      action === "toggle"
        ? await toggle({
            environmentId,
            input: { id: task.id, enabled: !task.enabled, ...shownRevision(task) },
          })
        : action === "run"
          ? await run({ environmentId, input: { id: task.id } })
          : await remove({ environmentId, input: { id: task.id, ...shownRevision(task) } });
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Could not update routine",
          description: String(squashAtomCommandFailure(result)),
        }),
      );
    }
  };
  const state = routineState(task);
  const next = task.nextRunAt && state.tone !== "paused" && !isWebhook ? task.nextRunAt : null;
  const destination = routineDestinationLabel(task);
  const meta: ReadonlyArray<ReactNode> = [
    routineCadenceLabel(task.schedule),
    next ? `Next ${routineRunTimeLabel(next)} (${relativeLabel(next)})` : null,
    task.lastRunAt && !next ? `Last ran ${routineRunTimeLabel(task.lastRunAt)}` : null,
    projectLabel,
    machineLabel,
    task.modelPinned
      ? `Pinned to ${providerLabel ?? task.modelSelection.model}`
      : tx(routineTrackTitle(task.modelTrack)),
    task.threadId ? (
      <Link
        key="thread"
        to="/$environmentId/$threadId"
        params={{ environmentId, threadId: task.threadId }}
        className="underline underline-offset-2 hover:text-foreground"
        data-routine-thread={task.threadId}
      >
        {destination}
      </Link>
    ) : (
      destination
    ),
  ].filter((part) => Boolean(part));
  return (
    <SettingsRow
      data-routine-row={task.id}
      data-routine-compact={compact ? "" : undefined}
      title={
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {canOperate ? (
            <button
              type="button"
              className="min-w-0 cursor-pointer text-left underline-offset-2 [overflow-wrap:anywhere] hover:underline focus-visible:underline focus-visible:outline-none"
              onClick={onEdit}
            >
              {task.title}
            </button>
          ) : (
            <span className="min-w-0 [overflow-wrap:anywhere]">{task.title}</span>
          )}
          <Badge size="sm" variant={STATE_BADGE[state.tone]}>
            {state.label}
          </Badge>
        </span>
      }
      description={
        <span className="flex flex-wrap gap-x-1.5" data-routine-meta>
          {meta.map((part, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- a fixed, ordered list; texts may repeat
            <span key={index} className="whitespace-nowrap">
              {index > 0 ? <span aria-hidden>· </span> : null}
              {part}
            </span>
          ))}
        </span>
      }
      status={
        compact ? undefined : (
          <span className="grid gap-0.5">
            <span className="line-clamp-1 [overflow-wrap:anywhere]">{task.prompt}</span>
            {task.lastRunError ? (
              <span className="text-destructive-foreground [overflow-wrap:anywhere]">
                {task.lastRunError}
              </span>
            ) : null}
          </span>
        )
      }
      control={
        <div className="flex items-center gap-1.5">
          {isWebhook && webhooksLock ? <TeamRulesLabel>{webhooksLock.setBy}</TeamRulesLabel> : null}
          <Switch
            checked={task.enabled}
            // Pausing stays available; the rules refuse only turning a webhook routine back on.
            disabled={busy || !canOperate || (isWebhook && webhooksLock !== null && !task.enabled)}
            aria-label={`Enable ${task.title}`}
            onCheckedChange={() => void act("toggle")}
          />
          {isWebhook ? null : (
            <Button
              size="xs"
              variant="outline"
              disabled={busy || !canOperate}
              aria-label={`Run ${task.title} now`}
              onClick={() => void act("run")}
            >
              <PlayIcon className="size-3" />
              {tx("Run")}
            </Button>
          )}
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={busy || !canOperate}
                  aria-label={`Actions for ${task.title}`}
                />
              }
            >
              <MoreHorizontalIcon className="size-4" />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={onEdit}>
                <PencilIcon />
                {tx("Edit")}
              </MenuItem>
              {task.schedule.type === "manual" ? null : (
                <MenuItem onClick={() => void act("toggle")}>
                  {task.enabled ? <PauseIcon /> : <PlayIcon />}
                  {task.enabled ? tx("Pause") : tx("Resume")}
                </MenuItem>
              )}
              {isWebhook ? (
                <MenuItem onClick={() => setDeliveriesOpen(true)}>
                  <InboxIcon />
                  {tx("Deliveries")}
                </MenuItem>
              ) : null}
              <MenuSeparator />
              <MenuItem onClick={() => void act("delete")}>
                <Trash2Icon />
                {tx("Delete")}
              </MenuItem>
            </MenuPopup>
          </Menu>
          {deliveriesOpen ? (
            <WebhookDeliveriesDialog
              environmentId={environmentId}
              task={task}
              onClose={() => setDeliveriesOpen(false)}
            />
          ) : null}
        </div>
      }
    />
  );
}

function WebhookDeliveriesDialog({
  environmentId,
  task,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask;
  readonly onClose: () => void;
}) {
  const tx = useTx();
  const deliveriesQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTaskWebhookDeliveries({ environmentId, input: { id: task.id } }),
  );
  const [selectedId, setSelectedId] = useState<ScheduledTaskWebhookDeliverySummary["id"] | null>(
    null,
  );
  const selectedQuery = useEnvironmentQuery(
    selectedId === null
      ? null
      : serverEnvironment.scheduledTaskWebhookDelivery({
          environmentId,
          input: { id: task.id, deliveryId: selectedId },
        }),
  );
  const deliveries = deliveriesQuery.data?.deliveries ?? null;
  const selected = selectedQuery.data?.delivery ?? null;
  const error = selectedId === null ? deliveriesQuery.error : selectedQuery.error;

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{renderRich(tx("Deliveries · {title}"), { title: task.title })}</DialogTitle>
          <DialogDescription>
            {tx("Recent requests to this routine's webhook URL.")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {error ? <p className="text-sm text-destructive-foreground">{error}</p> : null}
          {selectedId !== null && selected === null && selectedQuery.error === null ? (
            <p className="text-sm text-muted-foreground" role="status">
              {tx("Loading delivery…")}
            </p>
          ) : selected ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant={deliveryOutcomeVariant(selected.outcome)}>
                  {DELIVERY_OUTCOME_LABELS[selected.outcome]}
                </Badge>
                <span>
                  {selected.method} · {relativeLabel(selected.receivedAt)}
                </span>
                {selected.signatureVerified ? (
                  <span className="text-muted-foreground">{tx("Signature verified")}</span>
                ) : null}
              </div>
              {selected.error ? (
                <p className="text-sm text-destructive-foreground">{selected.error}</p>
              ) : null}
              <DeliveryBlock title={tx("Prompt sent to the agent")}>
                {selected.renderedPrompt ?? tx("No run was started for this request.")}
              </DeliveryBlock>
              {selected.missingFields.length > 0 ? (
                <p className="text-sm text-muted-foreground">
                  {renderRich(tx("Empty placeholders: {value}"), {
                    value: selected.missingFields.join(", "),
                  })}
                </p>
              ) : null}
              <DeliveryBlock title={tx("Headers")}>
                {Object.entries(selected.headers)
                  .map(([name, value]) => `${name}: ${value}`)
                  .join("\n")}
              </DeliveryBlock>
              {selected.query ? (
                <DeliveryBlock title={tx("Query")}>{selected.query}</DeliveryBlock>
              ) : null}
              <DeliveryBlock title={selected.bodyTruncated ? tx("Body (truncated)") : tx("Body")}>
                {selected.body || "(empty)"}
              </DeliveryBlock>
            </div>
          ) : selectedId !== null ? null : deliveries === null ? (
            <p className="text-sm text-muted-foreground" role="status">
              {tx("Loading deliveries…")}
            </p>
          ) : deliveries.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tx("No requests yet.")}</p>
          ) : (
            <ul className="divide-y divide-border">
              {deliveries.map((delivery) => (
                <li key={delivery.id}>
                  <button
                    type="button"
                    className="flex w-full flex-wrap items-center gap-2 py-2 text-left text-sm hover:bg-accent/40"
                    onClick={() => setSelectedId(delivery.id)}
                  >
                    <Badge variant={deliveryOutcomeVariant(delivery.outcome)}>
                      {DELIVERY_OUTCOME_LABELS[delivery.outcome]}
                    </Badge>
                    <span>{delivery.method}</span>
                    <span className="text-muted-foreground">
                      {relativeLabel(delivery.receivedAt)}
                    </span>
                    {delivery.missingFields.length > 0 ? (
                      <span className="text-muted-foreground">
                        {tx(
                          delivery.missingFields.length === 1
                            ? "{length} empty placeholder"
                            : "{length} empty placeholders",
                          { length: delivery.missingFields.length },
                        )}
                      </span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </DialogPanel>
        <DialogFooter buttonOrder="source">
          {selectedId !== null ? (
            <Button variant="outline" size="sm" onClick={() => setSelectedId(null)}>
              {tx("Back")}
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={deliveriesQuery.isPending}
              onClick={deliveriesQuery.refresh}
            >
              {tx("Refresh")}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function DeliveryBlock({ title, children }: { title: string; children: ReactNode }) {
  const tx = useTx();
  return (
    <div className="space-y-1">
      <Label>{tx(title)}</Label>
      <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 text-xs whitespace-pre-wrap break-all">
        {children}
      </pre>
    </div>
  );
}
