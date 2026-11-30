import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  MODEL_TRACK_LABELS,
  type ModelSelection,
  type PendingModelReplacement,
  type ServerProvider,
  type ServerSettings,
} from "@specweave-studio/contracts";
import { describeModel, isSameModel } from "@specweave-studio/shared/modelIdentity";
import {
  newerReleaseOffers,
  type ReplaceListOwner,
  type ReplaceModel,
  type ReplaceSkipReason,
} from "@specweave-studio/shared/modelReplace";
import { AsyncResult } from "effect/reactivity";
import { useMemo, useState } from "react";

import {
  updateStoredClientSetting,
  useClientSettings,
  withDeviceLock,
} from "../../hooks/useSettings";
import { type TranslatePhrase, useTx } from "../../i18n";
import { useProjects } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Radio, RadioGroup } from "../ui/radio-group";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import {
  combineWrites,
  type MachineReplacement,
  MODEL_REPLACE_LOCK,
  planMachineReplacements,
  type ReadLiveConfig,
  type ReplaceEnvironment,
  undoFeedback,
  undoReplacements,
  withLiveConfig,
} from "./modelReplaceWrites";
import { useNamedEnvironments } from "./useNamedEnvironments";
import { useRunScopedPlan } from "./useScopedSettings";

const SKIP_REASONS: Readonly<Record<ReplaceSkipReason, string>> = {
  "no-source": "its source is not set up on this machine",
  "not-listed": "its source here does not list the new model",
  "per-token": "the new model is billed per token there",
  "unknown-billing": "the new model's billing is unknown there",
  "free-in-hard-track": "a free model does not go on this track",
  "free-not-last": "a free model has to stay last on Daily",
  "open-model-review": "Review never runs an open-model route",
};

type Model = Required<ReplaceModel>;

function lists(settings: ServerSettings): ReadonlyArray<ReadonlyArray<ModelSelection>> {
  return [
    settings.modelLanes.routine,
    settings.modelLanes.complex,
    settings.adversarialReview.reviewers,
    ...Object.values(settings.projectSettingsOverrides ?? {}).flatMap((overrides) => [
      overrides.modelLanes?.routine ?? [],
      overrides.modelLanes?.complex ?? [],
      overrides.adversarialReview?.reviewers ?? [],
    ]),
  ];
}

function addModel(out: Model[], model: Model) {
  if (!out.some((known) => known.slug === model.slug || isSameModel(known, model))) out.push(model);
}

/** Models saved on any track row of the connected machines, and the models their sources list. */
export function replaceChoices(environments: ReadonlyArray<ReplaceEnvironment>): {
  readonly saved: ReadonlyArray<Model>;
  readonly listed: ReadonlyArray<Model>;
} {
  const saved: Model[] = [];
  const listed: Model[] = [];
  for (const environment of environments) {
    const config = environment.serverConfig;
    if (config === null) continue;
    for (const list of lists(config.settings))
      for (const entry of list) {
        const provider = config.providers.find((p) => p.instanceId === entry.instanceId);
        addModel(saved, {
          slug: entry.model,
          name: describeModel(provider, entry.model).name ?? entry.model,
        });
      }
    for (const provider of config.providers)
      for (const model of provider.models)
        // A model the person added is a target too; the planner holds it without billing evidence.
        addModel(listed, { slug: model.slug, name: model.name });
  }
  const byName = (a: Model, b: Model) => a.name.localeCompare(b.name);
  return { saved: [...saved].sort(byName), listed: [...listed].sort(byName) };
}

function ModelSelect(props: {
  readonly label: string;
  readonly value: Model | null;
  readonly models: ReadonlyArray<Model>;
  readonly onChange: (model: Model) => void;
}) {
  const tx = useTx();
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground">
      {props.label}
      <Select
        value={props.value?.slug ?? ""}
        onValueChange={(slug) => {
          const model = props.models.find((candidate) => candidate.slug === slug);
          if (model !== undefined) props.onChange(model);
        }}
      >
        <SelectTrigger aria-label={props.label}>
          <SelectValue>{props.value?.name ?? tx("Choose a model")}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {props.models.map((model) => (
            <SelectItem key={model.slug} value={model.slug}>
              {model.name}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </label>
  );
}

function ownerLabel(
  owner: ReplaceListOwner,
  environmentId: EnvironmentId,
  projectTitle: (environmentId: EnvironmentId, projectId: string) => string,
  tx: TranslatePhrase,
): string {
  return owner.kind === "machine"
    ? tx("machine list")
    : tx("project {name}", { name: projectTitle(environmentId, owner.projectId) });
}

function MachinePreview(props: {
  readonly machine: MachineReplacement;
  readonly projectTitle: (environmentId: EnvironmentId, projectId: string) => string;
}) {
  const tx = useTx();
  const { machine } = props;
  const label = machine.environment.label;
  const id = machine.environment.environmentId;
  if (machine.kind === "waiting")
    return (
      <li className="rounded-md border border-border/70 px-3 py-2 text-sm" data-machine={label}>
        <div className="flex items-center gap-2">
          <span className="font-medium">{label}</span>
          <Badge variant="warning" size="sm">
            {machine.reason === "offline"
              ? tx("Offline")
              : machine.reason === "needs-grant"
                ? tx("Needs permission")
                : tx("Cannot change settings")}
          </Badge>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {machine.reason === "offline"
            ? tx("Waits. Applies when {machine} next connects to this app.", { machine: label })
            : machine.reason === "needs-grant"
              ? tx(
                  "Waits. The settings write {machine} takes would also save project scripts, which this window may not change there.",
                  { machine: label },
                )
              : tx(
                  "Waits. This window cannot change settings on {machine}; it applies once it can.",
                  {
                    machine: label,
                  },
                )}
        </p>
      </li>
    );
  const { plan } = machine;
  const changedCount = plan.rows.filter((row) => row.after !== null).length;
  const providers = machine.environment.serverConfig?.providers ?? [];
  const modelName = (entry: ModelSelection) =>
    describeModel(
      providers.find((provider) => provider.instanceId === entry.instanceId),
      entry.model,
    ).name ?? entry.model;
  const nothing = plan.rows.length === 0 && plan.skipped.length === 0;
  return (
    <li className="rounded-md border border-border/70 px-3 py-2 text-sm" data-machine={label}>
      <div className="flex items-center gap-2">
        <span className="font-medium">{label}</span>
        <Badge variant={machine.write === null ? "outline" : "info"} size="sm">
          {machine.write === null
            ? tx("No change")
            : changedCount === 1
              ? tx("1 row changes")
              : tx("{count} rows change", { count: changedCount })}
        </Badge>
      </div>
      <ul className="mt-1 flex flex-col gap-0.5 text-xs">
        {plan.rows.map((row) => (
          <li key={`${JSON.stringify(row.owner)}-${row.track}-${row.position}`}>
            {`${tx(MODEL_TRACK_LABELS[row.track])}, ${ownerLabel(row.owner, id, props.projectTitle, tx)}, #${row.position}: `}
            {row.after === null
              ? row.note === "merged"
                ? tx("removed, the new model is already higher on this list")
                : tx("removed, it would be on this list twice")
              : `${modelName(row.before)} → ${modelName(row.after)}`}
            {row.note === "newer-release" ? (
              <span className="text-muted-foreground">
                {` (${tx("newer release of the saved model")})`}
              </span>
            ) : null}
          </li>
        ))}
        {plan.skipped.map((row) => (
          <li
            key={`skip-${JSON.stringify(row.owner)}-${row.track}-${row.position}`}
            className="text-warning-foreground"
          >
            {`${tx(MODEL_TRACK_LABELS[row.track])}, ${ownerLabel(row.owner, id, props.projectTitle, tx)}, #${row.position}: ${tx("kept, {reason}", { reason: tx(SKIP_REASONS[row.reason]) })}`}
          </li>
        ))}
        {plan.builtIn.map((track) => (
          <li key={`builtin-${track}`} className="text-muted-foreground">
            {`${tx(MODEL_TRACK_LABELS[track])}: ${tx("built-in order, already follows the newest release")}`}
          </li>
        ))}
        {nothing && plan.builtIn.length === 0 ? (
          <li className="text-muted-foreground">{tx("No saved row names this model.")}</li>
        ) : null}
      </ul>
    </li>
  );
}

/** The queue with `waiting` added to the request for the same two models, or a new request. */
export function queueWaiting(
  pending: ReadonlyArray<PendingModelReplacement>,
  from: Model,
  to: Model,
  waiting: PendingModelReplacement["waiting"],
  now: Date,
): ReadonlyArray<PendingModelReplacement> {
  if (waiting.length === 0) return pending;
  const same = pending.find(
    (request) => request.from.slug === from.slug && request.to.slug === to.slug,
  );
  if (same === undefined)
    return [
      ...pending,
      {
        id: `${now.getTime()}-${from.slug}-${to.slug}`,
        from,
        to,
        waiting,
        createdAt: now.toISOString(),
      },
    ];
  const added = waiting.filter(
    (machine) => !same.waiting.some((known) => known.environmentId === machine.environmentId),
  );
  if (added.length === 0) return pending;
  return pending.map((request) =>
    request !== same
      ? request
      : {
          ...request,
          // A machine added now gets the full 30 days.
          createdAt: now.toISOString(),
          waiting: [...request.waiting, ...added],
        },
  );
}

/** The queue without `environmentIds` waiting on the request for these two models. */
export function withdrawWaiting(
  pending: ReadonlyArray<PendingModelReplacement>,
  from: Model,
  to: Model,
  environmentIds: ReadonlySet<string>,
): PendingModelReplacement[] {
  return pending.flatMap((request) => {
    if (request.from.slug !== from.slug || request.to.slug !== to.slug) return [request];
    const waiting = request.waiting.filter((machine) => !environmentIds.has(machine.environmentId));
    return waiting.length === 0 ? [] : [{ ...request, waiting }];
  });
}

/**
 * Replace one model with another on every saved track row of this machine or
 * of every machine, after a preview per machine (1564). Each machine is
 * written through its own settings write; one that cannot take it now waits
 * on this device and gets it when it next connects.
 */
export function ReplaceModelDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The machine the page shows, for "This machine". */
  readonly environmentId: EnvironmentId;
  readonly initial?: { readonly from: Model; readonly to: Model } | undefined;
}) {
  const tx = useTx();
  const { environments } = useNamedEnvironments();
  const writable = useEnvironmentsWithScope(environments, AuthSettingsWriteScope);
  const projects = useProjects();
  const pending = useClientSettings((settings) => settings.pendingModelReplacements);
  const run = useRunScopedPlan();
  const readConfig = useAtomCommand(serverEnvironment.getConfig, { reportFailure: false });
  // What Undo reads each machine's lists from when it is pressed.
  const readLive: ReadLiveConfig = async (environmentId) => {
    const live = await readConfig({ environmentId, input: {} });
    return AsyncResult.isSuccess(live) ? live.value : null;
  };
  const [from, setFrom] = useState<Model | null>(props.initial?.from ?? null);
  const [to, setTo] = useState<Model | null>(props.initial?.to ?? null);
  const [reach, setReach] = useState<"machine" | "every">("every");
  const [busy, setBusy] = useState(false);
  const all = environments as unknown as ReadonlyArray<ReplaceEnvironment>;
  const targets =
    reach === "machine" ? all.filter((e) => e.environmentId === props.environmentId) : all;
  const choices = useMemo(() => replaceChoices(all), [all]);
  const toChoices = choices.listed.filter((model) => from === null || !isSameModel(model, from));
  const machines =
    from === null || to === null
      ? []
      : planMachineReplacements({
          environments: targets,
          writable,
          from,
          to,
          hasScope: readEnvironmentScope,
        });
  const projectTitle = (environmentId: EnvironmentId, projectId: string) =>
    projects.find((p) => p.environmentId === environmentId && p.id === projectId)?.title ??
    projectId;
  const writes = machines.flatMap((machine) =>
    machine.kind === "ready" && machine.write !== null ? [machine] : [],
  );
  const waiting = machines.flatMap((machine) =>
    machine.kind === "waiting"
      ? [{ environmentId: machine.environment.environmentId, label: machine.environment.label }]
      : [],
  );

  const apply = async () => {
    if (from === null || to === null) return;
    setBusy(true);
    try {
      // Machines this request leaves waiting; Undo takes them back off the queue.
      let queuedHere: PendingModelReplacement["waiting"] = [];
      // Undo can be pressed before the queue write lands; it is carried out once it has.
      let undone = false;
      const takeBack = () => {
        const ids = new Set(queuedHere.map((machine) => machine.environmentId));
        if (ids.size === 0) return;
        void updateStoredClientSetting("pendingModelReplacements", (queue) =>
          withdrawWaiting(queue, from, to, ids),
        );
      };
      // The machines Undo takes back, as it names them: only the ones this apply
      // added to the queue, never ones an earlier request for the same change
      // already left waiting. Until the queue write lands, judged from this
      // window's copy of the queue; then from the stored queue it was written to.
      const addedHere = (
        machines: PendingModelReplacement["waiting"],
        queue: ReadonlyArray<PendingModelReplacement>,
      ) =>
        machines.filter(
          (machine) =>
            !queue.some(
              (request) =>
                request.from.slug === from.slug &&
                request.to.slug === to.slug &&
                request.waiting.some((known) => known.environmentId === machine.environmentId),
            ),
        );
      let waitingLabels = addedHere(waiting, pending).map((machine) => machine.label);
      const withdraw = () => {
        undone = true;
        takeBack();
        return waitingLabels.length === 0
          ? undefined
          : tx("{machines} will not take it when they reconnect.", {
              machines: waitingLabels.join(", "),
            });
      };
      // Read, planned and written while no waiting request is carried out on
      // this device, so neither writes lists the other has just changed.
      const { ready, unread, result } = await withDeviceLock(MODEL_REPLACE_LOCK, async () => {
        // Every connected machine in reach is planned again from what it holds
        // right now: a list changed there since the preview is kept, a machine
        // that named the model only since then is included, and one that cannot
        // be read waits.
        const connected = machines.flatMap((machine) =>
          machine.kind === "ready" ? [machine] : [],
        );
        const fresh = await Promise.all(
          connected.map(async (machine) => {
            const live = await readConfig({
              environmentId: machine.environment.environmentId,
              input: {},
            });
            if (!AsyncResult.isSuccess(live)) return { machine, again: null };
            const [again] = planMachineReplacements({
              environments: [withLiveConfig(machine.environment, live.value)],
              writable,
              from,
              to,
              hasScope: readEnvironmentScope,
            });
            return { machine, again: again ?? null };
          }),
        );
        const ready = fresh.flatMap(({ again }) =>
          again?.kind === "ready" && again.write !== null ? [again] : [],
        );
        const unread = fresh.flatMap(({ machine, again }) =>
          again === null || again.kind === "waiting"
            ? [
                {
                  environmentId: machine.environment.environmentId,
                  label: machine.environment.label,
                },
              ]
            : [],
        );
        const saved = ready.map((machine) => ({
          environmentId: machine.environment.environmentId,
          lists: machine.lists,
        }));
        const result =
          ready.length === 0
            ? { savedEnvironmentIds: new Set<EnvironmentId>() }
            : await run(combineWrites(ready.map((machine) => machine.write)), {
                title: tx("{to} replaces {from}", { to: to.name, from: from.name }),
                description:
                  waiting.length + unread.length === 0
                    ? tx("On {machines}.", {
                        machines: ready.map((machine) => machine.environment.label).join(", "),
                      })
                    : tx("Waiting for {machines}.", {
                        machines: [...waiting, ...unread]
                          .map((machine) => machine.label)
                          .join(", "),
                      }),
                undoLater: async () => undoFeedback(await undoReplacements(saved, readLive)),
                undoLock: MODEL_REPLACE_LOCK,
                onUndone: withdraw,
              });
        return { ready, unread, result };
      });
      // A machine whose write failed waits too, and is tried again when it reconnects.
      const failed = ready
        .filter((machine) => !result.savedEnvironmentIds.has(machine.environment.environmentId))
        .map((machine) => ({
          environmentId: machine.environment.environmentId,
          label: machine.environment.label,
        }));
      const toQueue = [...waiting, ...unread, ...failed];
      waitingLabels = addedHere(toQueue, pending).map((machine) => machine.label);
      if (toQueue.length > 0)
        // The queue as stored now: a request settled or cancelled meanwhile stays so.
        await updateStoredClientSetting("pendingModelReplacements", (queue) => {
          // Undo takes back only the machines this apply added, never an earlier request's.
          queuedHere = addedHere(toQueue, queue);
          waitingLabels = queuedHere.map((machine) => machine.label);
          return [...queueWaiting(queue, from, to, toQueue, new Date())];
        });
      if (undone) takeBack();
      if (ready.length === 0 && toQueue.length === 0)
        toastManager.add({
          type: "info",
          title: tx("Nothing to replace"),
          description: tx("No saved row names {from} now.", { from: from.name }),
        });
      props.onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{tx("Replace a model")}</DialogTitle>
          <DialogDescription>
            {tx(
              "Every saved Daily, Complex and Review row that names the first model gets the second, in the same place, on the same source and at the same effort. Project lists are included. Built-in lists are left alone; they follow the newest release by themselves.",
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-3">
              <ModelSelect
                label={tx("Replace")}
                value={from}
                models={choices.saved}
                onChange={setFrom}
              />
              <ModelSelect label={tx("With")} value={to} models={toChoices} onChange={setTo} />
            </div>
            <RadioGroup
              aria-label={tx("Where")}
              value={reach}
              onValueChange={(value) => setReach(value === "machine" ? "machine" : "every")}
            >
              <label className="flex items-center gap-2 text-sm">
                <Radio value="every" />
                {tx("Every machine")}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Radio value="machine" />
                {tx("Only {machine}", {
                  machine:
                    all.find((e) => e.environmentId === props.environmentId)?.label ??
                    tx("this machine"),
                })}
              </label>
            </RadioGroup>
            {machines.length > 0 ? (
              <ul aria-label={tx("Preview")} className="flex flex-col gap-2">
                {machines.map((machine) => (
                  <MachinePreview
                    key={machine.environment.environmentId}
                    machine={machine}
                    projectTitle={projectTitle}
                  />
                ))}
              </ul>
            ) : null}
            <PendingReplacements pending={pending} />
          </div>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            {tx("Cancel")}
          </Button>
          <Button
            onClick={() => void apply()}
            disabled={busy || from === null || to === null || targets.length === 0}
          >
            {waiting.length > 0 && writes.length === 0 ? tx("Queue for later") : tx("Replace")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Requests still waiting for a machine, each with Cancel. */
function PendingReplacements(props: { readonly pending: ReadonlyArray<PendingModelReplacement> }) {
  const tx = useTx();
  if (props.pending.length === 0) return null;
  return (
    <div className="flex flex-col gap-1 text-xs">
      <span className="font-medium text-muted-foreground">{tx("Waiting for a machine")}</span>
      <ul className="flex flex-col gap-1">
        {props.pending.map((request) => (
          <li key={request.id} className="flex items-center gap-2">
            <span className="min-w-0 flex-1">
              {`${request.from.name ?? request.from.slug} → ${request.to.name ?? request.to.slug}: ${request.waiting.map((machine) => machine.label).join(", ")}`}
            </span>
            <Button
              size="xs"
              variant="destructive-outline"
              onClick={() =>
                void updateStoredClientSetting("pendingModelReplacements", (queue) =>
                  queue.filter((other) => other.id !== request.id),
                )
              }
            >
              {tx("Cancel")}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * "Replace a model…" for the Models page, with one line per newer release a
 * saved track row on the shown machine could move to (1564 AC-06).
 */
export function ReplaceModelControls(props: {
  readonly environmentId: EnvironmentId;
  readonly settings: ServerSettings | null;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const tx = useTx();
  const [open, setOpen] = useState<{ from: Model; to: Model } | "blank" | null>(null);
  const offers =
    props.settings === null
      ? []
      : newerReleaseOffers({ settings: props.settings, providers: props.providers });
  return (
    <div className="flex flex-col gap-2">
      {offers.map((offer) => (
        <div
          key={`${offer.from.slug}-${offer.to.slug}`}
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm"
        >
          <span className="min-w-0 flex-1">
            {offer.rows === 1
              ? tx("{to} is out. 1 row still names {from}.", {
                  to: offer.to.name,
                  from: offer.from.name,
                })
              : tx("{to} is out. {count} rows still name {from}.", {
                  to: offer.to.name,
                  count: offer.rows,
                  from: offer.from.name,
                })}
          </span>
          <Button
            size="xs"
            variant="outline"
            onClick={() => setOpen({ from: offer.from, to: offer.to })}
          >
            {tx("Replace…")}
          </Button>
        </div>
      ))}
      <div>
        <Button size="xs" variant="outline" onClick={() => setOpen("blank")}>
          {tx("Replace a model…")}
        </Button>
      </div>
      {open !== null ? (
        <ReplaceModelDialog
          open
          onOpenChange={(next) => (next ? undefined : setOpen(null))}
          environmentId={props.environmentId}
          initial={open === "blank" ? undefined : open}
        />
      ) : null}
    </div>
  );
}
