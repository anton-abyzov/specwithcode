import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  MACHINE_SETUP_SECTIONS,
  type MachineSetupSection,
  type MachineSetupSnapshot,
  type ServerProvider,
  type ServerSettings,
  type ServerSettingsPatch,
  type SharedModelSetup,
} from "@specweave-studio/contracts";
import {
  dismissReplacedEdit,
  enableSharing,
  followSharedSection,
  inSyncWith,
  keepSectionLocal,
  machineSetupValues,
  restoreReplacedEdit,
  valuesPatch,
} from "@specweave-studio/shared/sharedModelSetup";
import { useState } from "react";

import { updateStoredClientSetting, useClientSettings } from "../../hooks/useSettings";
import { type TranslatePhrase, useTx } from "../../i18n";
import { useEnvironmentsWithScope } from "../../state/session";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Radio, RadioGroup } from "../ui/radio-group";
import {
  diffSetupValues,
  type RowProblem,
  type SetupFieldKey,
  type SetupListChange,
  type SetupListKey,
  unrunnableRows,
} from "./machineSetupDiff";
import { useNamedEnvironments } from "./useNamedEnvironments";
import { useRunScopedPlan } from "./useScopedSettings";

/** A machine as the card reads it: its own settings and catalog, when connected. */
export interface SetupEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connection: { readonly phase: string };
  readonly serverConfig: {
    readonly settings: ServerSettings;
    readonly providers: ReadonlyArray<ServerProvider>;
  } | null;
}

export const SECTION_LABELS: Readonly<Record<MachineSetupSection, string>> = {
  tracks: "Tracks and Sources order",
  review: "Review",
  advisor: "Advisor",
  fallback: "Fallback order and exclusions",
};

const LIST_LABELS: Readonly<Record<SetupListKey, string>> = {
  daily: "Daily",
  complex: "Complex",
  sources: "Sources order",
  review: "Review",
  fallback: "Fallback order",
  excluded: "Never continue on",
};

const FIELD_LABELS: Readonly<Record<SetupFieldKey, string>> = {
  "review.tier": "Review tier",
  "review.autoOnFeatureComplete": "Review finished work automatically",
  "advisor.enabled": "Advisor",
  "advisor.model": "Advisor model",
  "advisor.claudeBuiltIn": "Claude's own advisor",
  "advisor.builtInContextLimit": "Advisor context limit",
  "advisor.maxConsultsPerRun": "Advisor consults per run",
  "advisor.briefTokenBudget": "Advisor brief budget",
};

const PROBLEMS: Readonly<Record<RowProblem, string>> = {
  "no-source": "its source is not set up here",
  "not-listed": "its source here does not list this model",
  "per-token": "billed per token here",
  "unknown-billing": "its billing is unknown here",
  "signed-out": "signed out here",
  "not-installed": "not installed here",
  "no-ultracode": "runs without Ultracode here",
};

/** What a machine shows in the list of machines. */
export type MachineShareState =
  | { readonly kind: "this" }
  | { readonly kind: "offline" }
  | { readonly kind: "not-sharing" }
  | { readonly kind: "in-sync"; readonly own: ReadonlyArray<MachineSetupSection> }
  | { readonly kind: "behind"; readonly own: ReadonlyArray<MachineSetupSection> };

export function machineShareState(
  environment: SetupEnvironment,
  thisId: EnvironmentId,
  shared: SharedModelSetup,
): MachineShareState {
  if (environment.environmentId === thisId) return { kind: "this" };
  const settings = environment.serverConfig?.settings;
  if (environment.connection.phase !== "connected" || settings === undefined)
    return { kind: "offline" };
  const theirs = settings.sharedModelSetup;
  if (!theirs.enabled) return { kind: "not-sharing" };
  return {
    kind: inSyncWith(shared, theirs) ? "in-sync" : "behind",
    own: theirs.localOnly,
  };
}

function when(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleString(undefined, {
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function writeOf(environment: SetupEnvironment, patch: ServerSettingsPatch) {
  return {
    clientPatch: {},
    hasClientWrite: false,
    serverWrites: [{ environmentId: environment.environmentId, label: environment.label, patch }],
    unavailableReason: null,
  };
}

function ChangeLines(props: {
  readonly lists: ReadonlyArray<SetupListChange>;
  readonly fields: ReadonlyArray<{ field: SetupFieldKey; from: string; to: string }>;
}) {
  const tx = useTx();
  // Switches and "none" read in the window's language; names and numbers stay as they are.
  const shown = (value: string) =>
    value === "On" ? tx("On") : value === "Off" ? tx("Off") : value === "none" ? tx("none") : value;
  return (
    <ul className="mt-1 flex flex-col gap-0.5 text-xs">
      {props.lists.map((change) => (
        <li key={change.list}>
          <span className="font-medium">{tx(LIST_LABELS[change.list])}: </span>
          {[
            change.added.length > 0 ? `${tx("adds")} ${change.added.join(", ")}` : null,
            change.removed.length > 0 ? `${tx("removes")} ${change.removed.join(", ")}` : null,
            change.moved.length > 0 ? `${tx("reorders")} ${change.moved.join(", ")}` : null,
            change.updated.length > 0
              ? `${tx("changes effort or Ultracode of")} ${change.updated.join(", ")}`
              : null,
          ]
            .filter((part) => part !== null)
            .join("; ")}
        </li>
      ))}
      {props.fields.map((field) => (
        <li key={field.field}>
          <span className="font-medium">{tx(FIELD_LABELS[field.field])}: </span>
          {`${shown(field.from)} → ${shown(field.to)}`}
        </li>
      ))}
    </ul>
  );
}

/**
 * The one-time choice (1711 AC-05): which machine's setup every machine
 * shares. Nothing changes until it is applied.
 */
export function ShareSetupChoice(props: {
  readonly environments: ReadonlyArray<SetupEnvironment>;
  readonly thisId: EnvironmentId;
  readonly writable: ReadonlySet<EnvironmentId>;
  readonly busy?: boolean;
  readonly onApply: (chosen: SetupEnvironment) => void;
}) {
  const tx = useTx();
  const readable = props.environments.filter(
    (e) => e.connection.phase === "connected" && e.serverConfig !== null,
  );
  const [chosenId, setChosenId] = useState<string>(props.thisId);
  const chosen = readable.find((e) => e.environmentId === chosenId) ?? readable[0];
  if (chosen === undefined || chosen.serverConfig === null) return null;
  const values = machineSetupValues(chosen.serverConfig.settings);
  return (
    <section
      aria-label={tx("Share one model setup")}
      className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4"
    >
      <div>
        <h3 className="text-sm font-semibold">{tx("Use one model setup on all your machines")}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {tx(
            "Tracks, the Sources order, Review, the advisor and fallback are then the same on every paired machine, and an edit on any of them reaches the rest. Each machine can still keep a section as its own. Pick the setup to start from:",
          )}
        </p>
      </div>
      <RadioGroup
        aria-label={tx("Start from")}
        value={chosen.environmentId}
        onValueChange={(value) => setChosenId(String(value))}
      >
        <ul className="flex flex-col gap-2">
          {props.environments.map((environment) => {
            const config = environment.serverConfig;
            const connected = environment.connection.phase === "connected" && config !== null;
            const isChosen = environment.environmentId === chosen.environmentId;
            const diff =
              connected && !isChosen
                ? diffSetupValues(
                    machineSetupValues(config.settings),
                    values,
                    MACHINE_SETUP_SECTIONS,
                    config.providers,
                  )
                : null;
            const same = diff !== null && diff.lists.length + diff.fields.length === 0;
            return (
              <li
                key={environment.environmentId}
                data-machine={environment.label}
                className="rounded-md border border-border/70 px-3 py-2 text-sm"
              >
                <label className="flex items-center gap-2">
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
                  ) : same ? (
                    <Badge variant="outline" size="sm">
                      {tx("Already the same")}
                    </Badge>
                  ) : null}
                </label>
                {!connected ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {tx("Takes the shared setup from a paired machine when it is back online.")}
                  </p>
                ) : !isChosen && !props.writable.has(environment.environmentId) ? (
                  <p className="mt-1 text-xs text-warning-foreground">
                    {tx(
                      "This window cannot change settings on {machine}. It takes the shared setup from a paired machine that may; allow it on {machine} in Settings > Machines > Who can run work here.",
                      { machine: environment.label },
                    )}
                  </p>
                ) : null}
                {diff !== null && !same ? (
                  <ChangeLines lists={diff.lists} fields={diff.fields} />
                ) : null}
              </li>
            );
          })}
        </ul>
      </RadioGroup>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={props.busy === true} onClick={() => props.onApply(chosen)}>
          {tx("Share {machine}'s setup with every machine", { machine: chosen.label })}
        </Button>
        <span className="text-xs text-muted-foreground">
          {tx("Each machine's current setup is kept on this device, so it can be put back.")}
        </span>
      </div>
    </section>
  );
}

function SectionRow(props: {
  readonly section: MachineSetupSection;
  readonly shared: SharedModelSetup;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly canWrite: boolean;
  readonly onPatch: (patch: ServerSettingsPatch) => void;
  readonly onPutBack: () => void;
  readonly tx: TranslatePhrase;
}) {
  const { section, shared, tx } = props;
  const state = shared.sections[section];
  const own = shared.localOnly.includes(section);
  const problems =
    state === undefined ? [] : unrunnableRows(section, state.values, props.providers);
  return (
    <li className="flex flex-col gap-1 py-2" data-section={section}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{tx(SECTION_LABELS[section])}</span>
        <Badge variant={own ? "warning" : "info"} size="sm">
          {own ? tx("This machine only") : tx("Shared")}
        </Badge>
        {state !== undefined ? (
          <span className="text-xs text-muted-foreground">
            {tx("Last changed on {machine}, {time}", {
              machine: state.stamp.label,
              time: when(state.stamp.updatedAt),
            })}
          </span>
        ) : null}
        <span className="flex-1" />
        {props.canWrite ? (
          own ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => props.onPatch(followSharedSection(shared, section))}
            >
              {tx("Use the shared setup")}
            </Button>
          ) : (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => props.onPatch(keepSectionLocal(shared, section))}
            >
              {tx("Keep for this machine only")}
            </Button>
          )
        ) : null}
      </div>
      {!own && problems.length > 0 ? (
        <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
          {problems.map((problem) => (
            <li key={`${problem.list}-${problem.row}`}>
              {tx(
                "{list}: {row} is skipped on this machine, {reason}. It stays in the shared setup.",
                {
                  list: tx(LIST_LABELS[problem.list]),
                  row: problem.row,
                  reason: tx(PROBLEMS[problem.problem]),
                },
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {state?.replaced !== undefined ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-md bg-muted/50 px-2 py-1 text-xs"
        >
          <span className="min-w-0 flex-1">
            {tx("Your edit from {time} was replaced by a newer one from {machine}.", {
              time: when(state.replaced.stamp.updatedAt),
              machine: state.stamp.label,
            })}
          </span>
          {props.canWrite ? (
            <>
              <Button size="xs" variant="outline" onClick={props.onPutBack}>
                {tx("Put back my edit")}
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => props.onPatch(dismissReplacedEdit(shared, section))}
              >
                {tx("Dismiss")}
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** Sharing is on: each section's state here and each machine's (1711 AC-03, AC-04, AC-06). */
export function SharedSetupStatus(props: {
  readonly environment: SetupEnvironment;
  readonly environments: ReadonlyArray<SetupEnvironment>;
  readonly canWrite: boolean;
  readonly snapshots: ReadonlyArray<MachineSetupSnapshot>;
  readonly writable: ReadonlySet<EnvironmentId>;
  readonly onWrite: (
    environment: SetupEnvironment,
    patch: ServerSettingsPatch,
    title: string,
  ) => void;
}) {
  const tx = useTx();
  const config = props.environment.serverConfig;
  if (config === null) return null;
  const shared = config.settings.sharedModelSetup;
  const machine = {
    environmentId: props.environment.environmentId,
    label: props.environment.label,
  };
  return (
    <section
      aria-label={tx("Shared model setup")}
      className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4"
    >
      <div>
        <h3 className="text-sm font-semibold">{tx("One model setup on all your machines")}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {tx(
            "An edit here reaches every paired machine within a minute; one that is offline catches up when it is back.",
          )}
        </p>
      </div>
      <ul className="flex flex-col divide-y divide-border/60">
        {MACHINE_SETUP_SECTIONS.map((section) => (
          <SectionRow
            key={section}
            section={section}
            shared={shared}
            providers={config.providers}
            canWrite={props.canWrite}
            tx={tx}
            onPatch={(patch) => props.onWrite(props.environment, patch, tx("Model setup saved"))}
            onPutBack={() =>
              props.onWrite(
                props.environment,
                restoreReplacedEdit(shared, section, machine, new Date()),
                tx("Your edit is the shared setup again"),
              )
            }
          />
        ))}
      </ul>
      <div className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">{tx("Machines")}</span>
        <ul aria-label={tx("Machines")} className="flex flex-col gap-1">
          {props.environments.map((environment) => {
            const state = machineShareState(environment, props.environment.environmentId, shared);
            const snapshot = props.snapshots.find(
              (s) => s.environmentId === environment.environmentId,
            );
            const writable = props.writable.has(environment.environmentId);
            return (
              <li
                key={environment.environmentId}
                data-machine={environment.label}
                className="flex flex-wrap items-center gap-2 text-sm"
              >
                <span className="font-medium">{environment.label}</span>
                <Badge
                  size="sm"
                  variant={
                    state.kind === "in-sync" || state.kind === "this"
                      ? "success"
                      : state.kind === "behind"
                        ? "warning"
                        : "outline"
                  }
                >
                  {state.kind === "this"
                    ? tx("This machine")
                    : state.kind === "offline"
                      ? tx("Offline, catches up when back")
                      : state.kind === "not-sharing"
                        ? tx("Joining")
                        : state.kind === "in-sync"
                          ? tx("In sync")
                          : tx("Behind")}
                </Badge>
                {(state.kind === "in-sync" || state.kind === "behind") && state.own.length > 0 ? (
                  <span className="text-xs text-muted-foreground">
                    {tx("Own setup for {sections}", {
                      sections: state.own.map((s) => tx(SECTION_LABELS[s])).join(", "),
                    })}
                  </span>
                ) : null}
                {state.kind === "behind" && !writable ? (
                  <span className="text-xs text-warning-foreground">
                    {tx(
                      "It may not take settings from this window; allow it on {machine} in Settings > Machines.",
                      {
                        machine: environment.label,
                      },
                    )}
                  </span>
                ) : null}
                <span className="flex-1" />
                {snapshot !== undefined && writable && state.kind !== "offline" ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      const theirs = environment.serverConfig?.settings.sharedModelSetup;
                      if (theirs === undefined) return;
                      props.onWrite(
                        environment,
                        {
                          ...valuesPatch(snapshot.values),
                          sharedModelSetup: { ...theirs, localOnly: [...MACHINE_SETUP_SECTIONS] },
                        },
                        tx("{machine} uses its old setup again, for itself only", {
                          machine: environment.label,
                        }),
                      );
                    }}
                  >
                    {tx("Use its old setup there only")}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

/** The shared model setup card on Settings > Models > Tracks (1711). */
export function SharedModelSetupCard(props: { readonly environmentId: EnvironmentId }) {
  const tx = useTx();
  const { environments: named } = useNamedEnvironments();
  const environments = named as unknown as ReadonlyArray<SetupEnvironment>;
  const writable = useEnvironmentsWithScope(named, AuthSettingsWriteScope);
  const snapshots = useClientSettings((settings) => settings.machineSetupSnapshots);
  const run = useRunScopedPlan();
  const [busy, setBusy] = useState(false);
  const environment = environments.find((e) => e.environmentId === props.environmentId);
  if (environment === undefined || environment.serverConfig === null) return null;
  const sharing = environment.serverConfig.settings.sharedModelSetup.enabled;
  const anySharing = environments.some((e) => e.serverConfig?.settings.sharedModelSetup.enabled);

  const write = (target: SetupEnvironment, patch: ServerSettingsPatch, title: string) =>
    void run(writeOf(target, patch), { title });

  const apply = async (chosen: SetupEnvironment) => {
    if (chosen.serverConfig === null) return;
    setBusy(true);
    try {
      const now = new Date();
      const patch = enableSharing(
        machineSetupValues(chosen.serverConfig.settings),
        { environmentId: chosen.environmentId, label: chosen.label },
        now,
      );
      const targets = environments.filter(
        (e) =>
          e.connection.phase === "connected" &&
          e.serverConfig !== null &&
          writable.has(e.environmentId),
      );
      await updateStoredClientSetting("machineSetupSnapshots", (stored) => [
        ...stored.filter((s) => !targets.some((t) => t.environmentId === s.environmentId)),
        ...targets.map((target) => ({
          environmentId: target.environmentId,
          label: target.label,
          createdAt: now.toISOString(),
          values: machineSetupValues(target.serverConfig!.settings),
        })),
      ]);
      await run(
        {
          clientPatch: {},
          hasClientWrite: false,
          serverWrites: targets.map((target) => ({
            environmentId: target.environmentId,
            label: target.label,
            patch,
          })),
          unavailableReason: null,
        },
        {
          title: tx("{machine}'s model setup is shared", { machine: chosen.label }),
          description: tx("Machines that were offline take it when they are back."),
        },
      );
    } finally {
      setBusy(false);
    }
  };

  if (!sharing && !anySharing)
    return writable.has(environment.environmentId) ? (
      <ShareSetupChoice
        environments={environments}
        thisId={environment.environmentId}
        writable={writable}
        busy={busy}
        onApply={(chosen) => void apply(chosen)}
      />
    ) : null;
  if (!sharing)
    return (
      <p role="status" className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
        {tx(
          "Your other machines share one model setup. {machine} takes it within a minute of reaching one of them.",
          {
            machine: environment.label,
          },
        )}
      </p>
    );
  return (
    <SharedSetupStatus
      environment={environment}
      environments={environments}
      canWrite={writable.has(environment.environmentId)}
      snapshots={snapshots}
      writable={writable}
      onWrite={write}
    />
  );
}
