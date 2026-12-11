/**
 * The sharing setup choice on the shared model setup card (1711 AC-05, 1808):
 * pick which machine's setup to start from and whether to share it with all
 * paired machines or a chosen subset (one machine, two machines, etc.). Each
 * included machine shows what the chosen setup changes on it as one chip per
 * part; the rows are behind "Show changes" (1732). Nothing changes until it is
 * applied.
 */
import { type EnvironmentId, MACHINE_SETUP_SECTIONS } from "@specweave-studio/contracts";
import { machineSetupValues } from "@specweave-studio/shared/sharedModelSetup";
import { useState } from "react";

import { type TranslatePhrase, useTx } from "../../i18n";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Radio, RadioGroup } from "../ui/radio-group";
import {
  diffSetupValues,
  type BlockedRow,
  type SetupFieldChange,
  type SetupFieldKey,
  type SetupListChange,
  setupDistance,
} from "./machineSetupDiff";
import {
  FIELD_LABELS,
  LIST_LABELS,
  PROBLEMS_THERE,
  type SetupEnvironment,
} from "./sharedSetupLabels";

/** Fields whose value is a model row: named in the detail, not in the chip. */
const ROW_FIELDS: Partial<Record<SetupFieldKey, true>> = { "advisor.model": true };

/** Rows a group shows before "Show all". "Never continue on" runs to dozens, so it shows none. */
const GROUP_ROWS = 6;

type Diff = {
  readonly lists: ReadonlyArray<SetupListChange>;
  readonly fields: ReadonlyArray<SetupFieldChange>;
};

/** Switches and "none" read in the window's language; names and numbers stay as they are. */
const shown = (tx: TranslatePhrase, value: string) =>
  value === "On" ? tx("On") : value === "Off" ? tx("Off") : value === "none" ? tx("none") : value;

/**
 * The other machine whose setup differs least from this machine's, or null
 * when one is already the same, fewer than two differ or the least is shared
 * by two.
 */
export function closestMachine(
  environments: ReadonlyArray<SetupEnvironment>,
  thisId: EnvironmentId,
): EnvironmentId | null {
  const mine = environments.find((e) => e.environmentId === thisId)?.serverConfig;
  if (mine === null || mine === undefined) return null;
  const own = machineSetupValues(mine.settings);
  const distances = environments
    .flatMap((e) =>
      e.environmentId === thisId || e.connection.phase !== "connected" || e.serverConfig === null
        ? []
        : [
            {
              id: e.environmentId,
              distance: setupDistance(
                own,
                machineSetupValues(e.serverConfig.settings),
                MACHINE_SETUP_SECTIONS,
                mine.providers,
              ),
            },
          ],
    )
    .sort((a, b) => a.distance - b.distance);
  const [first, second] = distances;
  if (first?.distance === 0) return null;
  if (first === undefined || second === undefined || first.distance === second.distance)
    return null;
  return first.id;
}

/** "Daily +1 −2 reordered": one part of the setup and how much of it changes. */
function ListChip(props: { readonly change: SetupListChange }) {
  const tx = useTx();
  const { change } = props;
  return (
    <li
      data-chip={change.list}
      className="flex items-center gap-1.5 rounded-md border border-border/70 bg-muted/40 px-1.5 py-0.5"
    >
      <span className="font-medium">{tx(LIST_LABELS[change.list])}</span>
      {change.added.length > 0 ? (
        <span className="text-success-foreground">
          <span className="sr-only">{tx("adds")} </span>+{change.added.length}
        </span>
      ) : null}
      {change.removed.length > 0 ? (
        <span className="text-destructive-foreground">
          <span className="sr-only">{tx("removes")} </span>−{change.removed.length}
        </span>
      ) : null}
      {change.moved.length > 0 ? (
        <span className="text-muted-foreground">{tx("reordered")}</span>
      ) : null}
      {change.updated.length > 0 ? (
        <span className="text-muted-foreground">
          {tx("{count} changed", { count: change.updated.length })}
        </span>
      ) : null}
    </li>
  );
}

/** One kind of change to a list: its rows one per line, the long ones behind a button. */
function RowGroup(props: {
  readonly kind: "added" | "removed" | "moved" | "updated";
  readonly label: string;
  readonly rows: ReadonlyArray<string>;
  readonly limit: number;
  /** Blocked rows by their place in the list of added rows. */
  readonly problems: ReadonlyMap<number, BlockedRow>;
  readonly machine: string;
}) {
  const tx = useTx();
  const [all, setAll] = useState(false);
  if (props.rows.length === 0) return null;
  const rows =
    all || props.rows.length <= props.limit ? props.rows : props.rows.slice(0, props.limit);
  const sign = props.kind === "added" ? "+" : props.kind === "removed" ? "−" : "·";
  const tone =
    props.kind === "added"
      ? "text-success-foreground"
      : props.kind === "removed"
        ? "text-destructive-foreground"
        : "text-muted-foreground";
  return (
    <div data-group={props.kind} className="flex flex-col gap-0.5">
      <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
        <span>
          {props.label} · {props.rows.length}
        </span>
        {rows.length < props.rows.length ? (
          <Button size="xs" variant="outline" onClick={() => setAll(true)}>
            {props.limit === 0
              ? tx("Show models")
              : tx("Show all {count}", { count: props.rows.length })}
          </Button>
        ) : null}
      </div>
      {rows.length > 0 ? (
        <ul className="flex flex-col gap-0.5">
          {rows.map((row, index) => {
            const problem = props.kind === "added" ? props.problems.get(index) : undefined;
            return (
              // Two rows can share a name, and the list never reorders: the index is the key.
              // oxlint-disable-next-line react/no-array-index-key
              <li key={index} className="flex gap-1.5">
                <span aria-hidden className={`w-3 shrink-0 text-center ${tone}`}>
                  {sign}
                </span>
                <span className="min-w-0 break-words">
                  {row}
                  {problem !== undefined ? (
                    <span className="block text-warning-foreground">
                      {tx("Skipped on {machine}: {reason}", {
                        machine: props.machine,
                        reason: problem.otherId
                          ? tx("this source has another id there")
                          : tx(PROBLEMS_THERE[problem.problem]),
                      })}
                    </span>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

/** Every changed row of one machine, part by part. */
function ChangeDetail(props: { readonly diff: Diff; readonly machine: string }) {
  const tx = useTx();
  return (
    <div className="mt-2 flex flex-col divide-y divide-border/60 border-t border-border/60 text-xs">
      {props.diff.lists.map((change) => {
        const limit = change.list === "excluded" ? 0 : GROUP_ROWS;
        const problems = new Map(change.blocked.map((entry) => [entry.index, entry]));
        const group = { limit, problems, machine: props.machine };
        return (
          <div
            key={change.list}
            data-list={change.list}
            className="grid gap-x-3 gap-y-1 py-2 sm:grid-cols-[9rem_minmax(0,1fr)]"
          >
            <span className="font-medium">{tx(LIST_LABELS[change.list])}</span>
            <div className="flex min-w-0 flex-col gap-1.5">
              <RowGroup kind="added" label={tx("Adds")} rows={change.added} {...group} />
              <RowGroup kind="removed" label={tx("Removes")} rows={change.removed} {...group} />
              <RowGroup kind="moved" label={tx("New order")} rows={change.moved} {...group} />
              <RowGroup
                kind="updated"
                label={tx("Changes effort or Ultracode")}
                rows={change.updated}
                {...group}
              />
            </div>
          </div>
        );
      })}
      {props.diff.fields
        .filter((field) => field.field in ROW_FIELDS)
        .map((field) => (
          <div
            key={field.field}
            data-field={field.field}
            className="grid gap-x-3 gap-y-1 py-2 sm:grid-cols-[9rem_minmax(0,1fr)]"
          >
            <span className="font-medium">{tx(FIELD_LABELS[field.field])}</span>
            <span className="min-w-0 break-words">
              {`${shown(tx, field.from)} → ${shown(tx, field.to)}`}
              {field.problem !== undefined ? (
                <span className="block text-warning-foreground">
                  {tx("Skipped on {machine}: {reason}", {
                    machine: props.machine,
                    reason: tx(PROBLEMS_THERE[field.problem]),
                  })}
                </span>
              ) : null}
            </span>
          </div>
        ))}
    </div>
  );
}

function applyLabel(
  tx: TranslatePhrase,
  chosenLabel: string,
  scope: "all" | "selected",
  recipients: ReadonlyArray<SetupEnvironment>,
): string {
  if (scope === "all") {
    return tx("Share {machine}'s setup with all machines", { machine: chosenLabel });
  }
  if (recipients.length === 0) {
    return tx("Pick at least one machine");
  }
  if (recipients.length === 1) {
    return tx("Share {machine}'s setup with {target}", {
      machine: chosenLabel,
      target: recipients[0]!.label,
    });
  }
  if (recipients.length === 2) {
    return tx("Share {machine}'s setup with {first} and {second}", {
      machine: chosenLabel,
      first: recipients[0]!.label,
      second: recipients[1]!.label,
    });
  }
  return tx("Share {machine}'s setup with {count} machines", {
    machine: chosenLabel,
    count: recipients.length,
  });
}

export function ShareSetupChoice(props: {
  readonly environments: ReadonlyArray<SetupEnvironment>;
  readonly thisId: EnvironmentId;
  readonly writable: ReadonlySet<EnvironmentId>;
  readonly busy?: boolean;
  readonly initialTarget?: "all" | ReadonlyArray<EnvironmentId>;
  readonly onCancel?: () => void;
  readonly onApply: (
    chosen: SetupEnvironment,
    target: "all" | ReadonlyArray<EnvironmentId>,
  ) => void;
}) {
  const tx = useTx();
  const readable = props.environments.filter(
    (e) => e.connection.phase === "connected" && e.serverConfig !== null,
  );
  const [chosenId, setChosenId] = useState<string>(props.thisId);
  const [scope, setScope] = useState<"all" | "selected">(
    props.initialTarget === undefined || props.initialTarget === "all" ? "all" : "selected",
  );
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<EnvironmentId>>(
    () =>
      new Set(
        Array.isArray(props.initialTarget)
          ? props.initialTarget.filter((id) => id !== props.thisId)
          : [],
      ),
  );
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const chosen = readable.find((e) => e.environmentId === chosenId) ?? readable[0];
  if (chosen === undefined || chosen.serverConfig === null) return null;
  const chosenConfig = chosen.serverConfig;
  const values = machineSetupValues(chosenConfig.settings);
  const closest = closestMachine(props.environments, props.thisId);
  const otherEnvironments = props.environments.filter(
    (e) => e.environmentId !== chosen.environmentId,
  );
  const recipients =
    scope === "all"
      ? otherEnvironments
      : otherEnvironments.filter((e) => selectedIds.has(e.environmentId));
  const canApply = props.busy !== true && recipients.length > 0;

  const toggleRecipient = (environmentId: EnvironmentId, checked: boolean) => {
    if (scope === "all") {
      if (checked) return;
      // Unchecking one machine while on "All machines" narrows cleanly to the remaining machines.
      setScope("selected");
      setSelectedIds(
        new Set(
          otherEnvironments
            .filter((e) => e.environmentId !== environmentId)
            .map((e) => e.environmentId),
        ),
      );
      return;
    }
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(environmentId);
      else next.delete(environmentId);
      return next;
    });
  };

  return (
    <section
      id="shared-model-setup"
      aria-label={tx("Share one model setup")}
      className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4"
    >
      <div>
        <h3 className="text-sm font-semibold">{tx("Share a model setup across machines")}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {tx(
            "Tracks, the Sources order, Review, the advisor and fallback stay the same on the machines you choose, and an edit on any of them reaches the rest. Each machine can still keep a section as its own.",
          )}
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">{tx("Start from")}</span>
        <RadioGroup
          aria-label={tx("Start from")}
          value={chosen.environmentId}
          onValueChange={(value) => {
            const nextChosen = String(value) as EnvironmentId;
            // Another setup means other differences: start from the short view again.
            setChosenId(nextChosen);
            setSelectedIds((current) => {
              if (!current.has(nextChosen)) return current;
              const next = new Set(current);
              next.delete(nextChosen);
              return next;
            });
            setOpen(new Set());
          }}
        >
          <ul className="flex flex-wrap gap-2">
            {props.environments.map((environment) => {
              const connected =
                environment.connection.phase === "connected" && environment.serverConfig !== null;
              const isChosen = environment.environmentId === chosen.environmentId;
              return (
                <li key={environment.environmentId} data-source-machine={environment.label}>
                  <label
                    className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm ${
                      isChosen
                        ? "border-primary/60 bg-primary/5"
                        : "border-border/70 bg-background/40"
                    } ${connected ? "" : "cursor-not-allowed opacity-60"}`}
                  >
                    <Radio value={environment.environmentId} disabled={!connected} />
                    <span className="font-medium">{environment.label}</span>
                    {environment.environmentId === props.thisId ? (
                      <Badge variant="outline" size="sm">
                        {tx("This machine")}
                      </Badge>
                    ) : null}
                    {isChosen ? (
                      <Badge variant="info" size="sm">
                        {tx("Shared setup")}
                      </Badge>
                    ) : !connected ? (
                      <Badge variant="warning" size="sm">
                        {tx("Offline")}
                      </Badge>
                    ) : null}
                  </label>
                </li>
              );
            })}
          </ul>
        </RadioGroup>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">{tx("Share with")}</span>
          <div className="flex items-center gap-1.5" role="group" aria-label={tx("Share scope")}>
            <Button
              size="xs"
              variant={scope === "all" ? "secondary" : "outline"}
              aria-pressed={scope === "all"}
              onClick={() => setScope("all")}
            >
              {tx("All machines")}
            </Button>
            <Button
              size="xs"
              variant={scope === "selected" ? "secondary" : "outline"}
              aria-pressed={scope === "selected"}
              onClick={() => {
                if (scope === "selected") return;
                setScope("selected");
                // With 2+ other machines, start blank so picking one or two machines takes 1-2 clicks.
                setSelectedIds(
                  otherEnvironments.length === 1
                    ? new Set([otherEnvironments[0]!.environmentId])
                    : new Set(),
                );
              }}
            >
              {tx("Choose machines")}
            </Button>
          </div>
        </div>

        <ul className="flex flex-col gap-2">
          {otherEnvironments.map((environment) => {
            const config = environment.serverConfig;
            const connected = environment.connection.phase === "connected" && config !== null;
            const included = scope === "all" || selectedIds.has(environment.environmentId);
            const diff =
              included && connected
                ? diffSetupValues(
                    machineSetupValues(config.settings),
                    values,
                    MACHINE_SETUP_SECTIONS,
                    config.providers,
                    // The chosen machine knows its own rows best; then any other machine.
                    [
                      chosenConfig.providers,
                      ...readable.flatMap((e) =>
                        e === chosen || e === environment || e.serverConfig === null
                          ? []
                          : [e.serverConfig.providers],
                      ),
                    ],
                  )
                : null;
            const same = diff !== null && diff.lists.length + diff.fields.length === 0;
            const differs = diff !== null && !same;
            // A switch or a number is whole in its chip; only rows have more to show.
            const hasDetail =
              differs &&
              (diff.lists.length > 0 || diff.fields.some((field) => field.field in ROW_FIELDS));
            const blocked =
              diff === null
                ? 0
                : diff.lists.reduce((sum, change) => sum + change.blocked.length, 0) +
                  diff.fields.filter((field) => field.problem !== undefined).length;
            const isOpen = open.has(environment.environmentId);
            return (
              <li
                key={environment.environmentId}
                data-machine={environment.label}
                className={`rounded-md border border-border/70 px-3 py-2 text-sm ${
                  included ? "" : "opacity-70"
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex cursor-pointer items-center gap-2">
                    <Checkbox
                      checked={included}
                      aria-label={tx("Share with {machine}", { machine: environment.label })}
                      onCheckedChange={(checked) =>
                        toggleRecipient(environment.environmentId, checked === true)
                      }
                    />
                    <span className="font-medium">{environment.label}</span>
                  </label>
                  {environment.environmentId === props.thisId ? (
                    <Badge variant="outline" size="sm">
                      {tx("This machine")}
                    </Badge>
                  ) : null}
                  {!included ? (
                    <Badge variant="outline" size="sm">
                      {tx("Keeps its own setup")}
                    </Badge>
                  ) : !connected ? (
                    <Badge variant="warning" size="sm">
                      {tx("Offline")}
                    </Badge>
                  ) : same ? (
                    <Badge variant="outline" size="sm">
                      {tx("Already the same")}
                    </Badge>
                  ) : null}
                  {environment.environmentId === closest ? (
                    <Badge variant="success" size="sm">
                      {tx("Closest to this machine")}
                    </Badge>
                  ) : null}
                  <span className="flex-1" />
                  {included && hasDetail ? (
                    <Button
                      size="xs"
                      variant="outline"
                      aria-expanded={isOpen}
                      onClick={() =>
                        setOpen((current) => {
                          const next = new Set(current);
                          if (!next.delete(environment.environmentId))
                            next.add(environment.environmentId);
                          return next;
                        })
                      }
                    >
                      {isOpen ? tx("Hide changes") : tx("Show changes")}
                    </Button>
                  ) : null}
                </div>
                {included && !connected ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {tx(
                      "Takes the shared setup from a paired machine when it is back online (no backup saved here while offline).",
                    )}
                  </p>
                ) : included && !props.writable.has(environment.environmentId) ? (
                  <p className="mt-1 text-xs text-warning-foreground">
                    {tx(
                      "This window cannot change settings on {machine}. It takes the shared setup from a paired machine that may; allow it on {machine} in Settings > Machines > Who can run work here.",
                      { machine: environment.label },
                    )}
                  </p>
                ) : null}
                {differs ? (
                  <div className="mt-1.5 flex flex-col gap-1.5 text-xs">
                    <span className="text-muted-foreground">
                      {tx("What {chosen}'s setup changes on {machine}:", {
                        chosen: chosen.label,
                        machine: environment.label,
                      })}
                    </span>
                    <ul className="flex flex-wrap gap-1.5">
                      {diff.lists.map((change) => (
                        <ListChip key={change.list} change={change} />
                      ))}
                      {diff.fields.map((field) => (
                        <li
                          key={field.field}
                          data-chip={field.field}
                          className="flex max-w-full min-w-0 flex-wrap items-center gap-x-1.5 rounded-md border border-border/70 bg-muted/40 px-1.5 py-0.5"
                        >
                          <span className="font-medium">{tx(FIELD_LABELS[field.field])}</span>
                          <span className="min-w-0 break-words text-muted-foreground">
                            {field.field in ROW_FIELDS
                              ? tx("changed")
                              : `${shown(tx, field.from)} → ${shown(tx, field.to)}`}
                          </span>
                        </li>
                      ))}
                    </ul>
                    {blocked > 0 ? (
                      <span className="text-warning-foreground">
                        {tx("Added rows that cannot run on {machine}: {count}", {
                          machine: environment.label,
                          count: blocked,
                        })}
                      </span>
                    ) : null}
                  </div>
                ) : null}
                {included && hasDetail && isOpen ? (
                  <ChangeDetail
                    key={chosen.environmentId}
                    diff={diff}
                    machine={environment.label}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={!canApply}
          onClick={() =>
            props.onApply(
              chosen,
              scope === "all" ? "all" : recipients.map((environment) => environment.environmentId),
            )
          }
        >
          {applyLabel(tx, chosen.label, scope, recipients)}
        </Button>
        {props.onCancel !== undefined ? (
          <Button
            size="sm"
            variant="outline"
            disabled={props.busy === true}
            onClick={props.onCancel}
          >
            {tx("Cancel")}
          </Button>
        ) : null}
        <span className="text-xs text-muted-foreground">
          {tx(
            "Each connected machine's current setup is kept on this device, so it can be put back.",
          )}
        </span>
      </div>
    </section>
  );
}
