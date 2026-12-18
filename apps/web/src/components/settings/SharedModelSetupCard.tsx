import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  MACHINE_SETUP_SECTIONS,
  type MachineSetupSection,
  type MachineSetupSnapshot,
  type ServerProvider,
  type ServerSettingsPatch,
  type SharedModelSetup,
  type SharedSetupSectionState,
  type SharedSetupStamp,
  type SharedSetupTarget,
} from "@specweave-studio/contracts";
import {
  dismissReplacedEdit,
  enableSharing,
  excludeFromSharedSetup,
  followSharedSection,
  inSyncWith,
  isNewerStamp,
  isTargetActive,
  isTargetMember,
  joinSharedSetup,
  keepSectionLocal,
  machineSetupValues,
  makeSharedTarget,
  newestSetupStamp,
  newestStamp,
  restoreReplacedEdit,
  updateSharedTarget,
  valuesPatch,
  winningTargetOf,
} from "@specweave-studio/shared/sharedModelSetup";
import { useState } from "react";

import { updateStoredClientSetting, useClientSettings } from "../../hooks/useSettings";
import { type TranslatePhrase, useTx } from "../../i18n";
import type { SetupEnvironment } from "./sharedSetupLabels";
import { useEnvironmentsWithScope } from "../../state/session";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { unrunnableRows } from "./machineSetupDiff";
import { ShareSetupChoice } from "./ShareSetupChoice";
import { LIST_LABELS, PROBLEMS, SECTION_LABELS } from "./sharedSetupLabels";
import { useNamedEnvironments } from "./useNamedEnvironments";
import { useRunScopedPlan } from "./useScopedSettings";

export { ShareSetupChoice } from "./ShareSetupChoice";
export { SECTION_LABELS } from "./sharedSetupLabels";
export type { SetupEnvironment } from "./sharedSetupLabels";

/** What a machine shows in the list of machines. */
export type MachineShareState =
  | { readonly kind: "this" }
  | { readonly kind: "not-included" }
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
  if (!isTargetMember(shared.target, environment.environmentId)) {
    return { kind: "not-included" };
  }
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

function memberLabelsOf(
  target: SharedSetupTarget | undefined,
  environments: ReadonlyArray<SetupEnvironment>,
): ReadonlyArray<string> {
  if (target === undefined || target.mode === "all") {
    return environments.map((e) => e.label);
  }
  const labelsById = new Map(environments.map((e) => [e.environmentId as string, e.label]));
  const ordered: Array<string> = [];
  const seen = new Set<string>();
  for (const environment of environments) {
    if (target.environmentIds.includes(environment.environmentId)) {
      ordered.push(environment.label);
      seen.add(environment.environmentId);
    }
  }
  for (const id of target.environmentIds) {
    if (!seen.has(id)) ordered.push(labelsById.get(id) ?? id);
  }
  return ordered;
}

function fleetWinningTarget(
  environments: ReadonlyArray<SetupEnvironment>,
): SharedSetupTarget | undefined {
  return winningTargetOf(
    environments.flatMap((candidate) =>
      candidate.connection.phase === "connected" && candidate.serverConfig !== null
        ? [candidate.serverConfig.settings.sharedModelSetup.target]
        : [],
    ),
  );
}

function fleetNewestStamp(
  environments: ReadonlyArray<SetupEnvironment>,
): SharedSetupStamp | undefined {
  return newestStamp(
    environments.flatMap((candidate) =>
      candidate.connection.phase === "connected" && candidate.serverConfig !== null
        ? [newestSetupStamp(candidate.serverConfig.settings.sharedModelSetup)]
        : [],
    ),
  );
}

function fleetNewestSections(
  environments: ReadonlyArray<SetupEnvironment>,
): SharedModelSetup["sections"] {
  const sections: Record<string, SharedSetupSectionState> = {};
  for (const candidate of environments) {
    if (candidate.connection.phase !== "connected" || candidate.serverConfig === null) continue;
    const candidateSections = candidate.serverConfig.settings.sharedModelSetup.sections;
    for (const section of MACHINE_SETUP_SECTIONS) {
      const next = candidateSections[section];
      if (next === undefined) continue;
      const current = sections[section];
      if (current === undefined || isNewerStamp(next.stamp, current.stamp)) {
        sections[section] = next;
      }
    }
  }
  return sections as SharedModelSetup["sections"];
}

function findActiveSharingPeer(
  environments: ReadonlyArray<SetupEnvironment>,
  winningTarget: SharedSetupTarget | undefined,
): SetupEnvironment | undefined {
  if (winningTarget !== undefined && !isTargetActive(winningTarget, true)) {
    return undefined;
  }
  let best: SetupEnvironment | undefined;
  for (const candidate of environments) {
    const setup = candidate.serverConfig?.settings.sharedModelSetup;
    if (candidate.connection.phase !== "connected" || setup === undefined || !setup.enabled) {
      continue;
    }
    if (winningTarget !== undefined && !isTargetMember(winningTarget, candidate.environmentId)) {
      continue;
    }
    if (best === undefined) {
      best = candidate;
      continue;
    }
    const bestSetup = best.serverConfig!.settings.sharedModelSetup;
    if (setup.target !== undefined) {
      if (
        bestSetup.target === undefined ||
        isNewerStamp(setup.target.stamp, bestSetup.target.stamp)
      ) {
        best = candidate;
      }
    } else if (
      bestSetup.target === undefined &&
      (setup.enabledAt ?? "") > (bestSetup.enabledAt ?? "")
    ) {
      best = candidate;
    }
  }
  return best;
}

function SectionRow(props: {
  readonly section: MachineSetupSection;
  readonly shared: SharedModelSetup;
  readonly providers: ReadonlyArray<ServerProvider>;
  /** The other machines' catalogs, which name rows this machine's cannot. */
  readonly others: ReadonlyArray<ReadonlyArray<ServerProvider>>;
  readonly canWrite: boolean;
  readonly onPatch: (patch: ServerSettingsPatch) => void;
  readonly onPutBack: () => void;
  readonly tx: TranslatePhrase;
}) {
  const { section, shared, tx } = props;
  const state = shared.sections[section];
  const own = shared.localOnly.includes(section);
  const problems =
    state === undefined ? [] : unrunnableRows(section, state.values, props.providers, props.others);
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
              variant="outline"
              onClick={() => props.onPatch(keepSectionLocal(section))}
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
              {own ? null : (
                <Button size="xs" variant="outline" onClick={props.onPutBack}>
                  {tx("Put back my edit")}
                </Button>
              )}
              <Button
                size="xs"
                variant="outline"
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

/** Sharing is on: each section's state here and each machine's (1711 AC-03, AC-04, AC-06, 1808 AC-02). */
export function SharedSetupStatus(props: {
  readonly environment: SetupEnvironment;
  readonly environments: ReadonlyArray<SetupEnvironment>;
  readonly canWrite: boolean;
  readonly busy?: boolean;
  readonly snapshots: ReadonlyArray<MachineSetupSnapshot>;
  readonly writable: ReadonlySet<EnvironmentId>;
  readonly onWrite: (
    environment: SetupEnvironment,
    patch: ServerSettingsPatch,
    title: string,
  ) => void;
  readonly onChangeTarget?: (next: "all" | ReadonlyArray<string>) => void;
}) {
  const tx = useTx();
  const config = props.environment.serverConfig;
  if (config === null) return null;
  const shared = config.settings.sharedModelSetup;
  const isAll = shared.target === undefined || shared.target.mode === "all";
  const memberLabels = memberLabelsOf(shared.target, props.environments);
  const heading = isAll
    ? tx("One model setup on all your machines")
    : memberLabels.length === 2
      ? tx("Shared model setup: {first} and {second}", {
          first: memberLabels[0]!,
          second: memberLabels[1]!,
        })
      : tx("Shared model setup across {count} machines", {
          count: Math.max(memberLabels.length, 2),
        });
  const subtitle = isAll
    ? tx(
        "An edit here reaches every paired machine within a minute; one that is offline catches up when it is back.",
      )
    : tx(
        "An edit here reaches the selected machines within a minute; other machines keep their own setup.",
      );
  const machine = {
    environmentId: props.environment.environmentId,
    label: props.environment.label,
  };
  const others = props.environments.flatMap((e) =>
    e.environmentId !== props.environment.environmentId && e.serverConfig !== null
      ? [e.serverConfig.providers]
      : [],
  );
  const currentSelectedIds = (): Set<string> =>
    shared.target?.mode === "selected"
      ? new Set(shared.target.environmentIds)
      : new Set(props.environments.map((e) => e.environmentId));
  const toggleMachine = (targetId: EnvironmentId, checked: boolean) => {
    if (props.onChangeTarget === undefined) return;
    const next = currentSelectedIds();
    if (checked) {
      next.add(props.environment.environmentId);
      next.add(targetId);
    } else {
      next.delete(targetId);
    }
    props.onChangeTarget([...next]);
  };
  const leaveSharedSetup = () => {
    if (props.onChangeTarget === undefined) return;
    const next = currentSelectedIds();
    next.delete(props.environment.environmentId);
    props.onChangeTarget([...next]);
  };

  return (
    <section
      id="shared-model-setup"
      aria-label={tx("Shared model setup")}
      className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4"
    >
      <div>
        <h3 className="text-sm font-semibold">{heading}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{subtitle}</p>
      </div>
      <ul className="flex flex-col divide-y divide-border/60">
        {MACHINE_SETUP_SECTIONS.map((section) => (
          <SectionRow
            key={section}
            section={section}
            shared={shared}
            providers={config.providers}
            others={others}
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
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">{tx("Machines")}</span>
          {props.canWrite && props.onChangeTarget !== undefined ? (
            <div className="flex items-center gap-1.5" role="group" aria-label={tx("Share scope")}>
              <Button
                size="xs"
                variant={isAll ? "secondary" : "outline"}
                aria-pressed={isAll}
                disabled={props.busy === true}
                onClick={() => {
                  if (!isAll) props.onChangeTarget!("all");
                }}
              >
                {tx("All machines")}
              </Button>
              <Button
                size="xs"
                variant={!isAll ? "secondary" : "outline"}
                aria-pressed={!isAll}
                disabled={props.busy === true}
                onClick={() => {
                  if (isAll) props.onChangeTarget!(props.environments.map((e) => e.environmentId));
                }}
              >
                {tx("Selected machines")}
              </Button>
            </div>
          ) : null}
        </div>
        <ul aria-label={tx("Machines")} className="flex flex-col gap-1.5">
          {props.environments.map((environment) => {
            const state = machineShareState(environment, props.environment.environmentId, shared);
            const included = state.kind !== "not-included";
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
                {props.canWrite && props.onChangeTarget !== undefined && state.kind !== "this" ? (
                  <label className="flex cursor-pointer items-center gap-2">
                    <Checkbox
                      checked={included}
                      disabled={props.busy === true}
                      aria-label={tx("Include {machine} in shared setup", {
                        machine: environment.label,
                      })}
                      onCheckedChange={(checked) =>
                        toggleMachine(environment.environmentId, checked === true)
                      }
                    />
                    <span className="font-medium">{environment.label}</span>
                  </label>
                ) : (
                  <span className="font-medium">{environment.label}</span>
                )}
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
                    : state.kind === "not-included"
                      ? tx("Not included")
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
                {state.kind === "this" && props.canWrite && props.onChangeTarget !== undefined ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={props.busy === true}
                    onClick={leaveSharedSetup}
                  >
                    {tx("Leave shared setup")}
                  </Button>
                ) : null}
                {snapshot !== undefined &&
                writable &&
                state.kind !== "offline" &&
                state.kind !== "not-included" ? (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      props.onWrite(
                        environment,
                        {
                          ...valuesPatch(snapshot.values),
                          sharedModelSetup: { addLocalOnly: [...MACHINE_SETUP_SECTIONS] },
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

/** The shared model setup card on Settings > Models > Tracks (1711, 1808). */
export function SharedModelSetupCard(props: { readonly environmentId: EnvironmentId }) {
  const tx = useTx();
  const { environments: named } = useNamedEnvironments();
  const environments = named as unknown as ReadonlyArray<SetupEnvironment>;
  const writable = useEnvironmentsWithScope(named, AuthSettingsWriteScope);
  const snapshots = useClientSettings((settings) => settings.machineSetupSnapshots);
  const run = useRunScopedPlan();
  const [busy, setBusy] = useState(false);
  const [reSharing, setReSharing] = useState(false);
  const environment = environments.find((e) => e.environmentId === props.environmentId);
  if (environment === undefined || environment.serverConfig === null) return null;
  const sharing = environment.serverConfig.settings.sharedModelSetup.enabled;
  const winningTarget = fleetWinningTarget(environments);
  const activePeer = findActiveSharingPeer(environments, winningTarget);
  const anySharing = activePeer !== undefined;

  const write = (target: SetupEnvironment, patch: ServerSettingsPatch, title: string) =>
    void run(writeOf(target, patch), { title });

  const saveSnapshots = async (targets: ReadonlyArray<SetupEnvironment>, now: Date) => {
    if (targets.length === 0) return;
    await updateStoredClientSetting("machineSetupSnapshots", (stored) => [
      ...stored.filter((s) => !targets.some((t) => t.environmentId === s.environmentId)),
      ...targets.map((target) => ({
        environmentId: target.environmentId,
        label: target.label,
        createdAt: now.toISOString(),
        values: machineSetupValues(target.serverConfig!.settings),
      })),
    ]);
  };

  const apply = async (
    chosen: SetupEnvironment,
    targetSpec: "all" | ReadonlyArray<EnvironmentId>,
  ) => {
    if (chosen.serverConfig === null) return;
    setBusy(true);
    try {
      const now = new Date();
      const afterTarget = fleetNewestStamp(environments);
      const afterSections = fleetNewestSections(environments);
      const patch = enableSharing(
        machineSetupValues(chosen.serverConfig.settings),
        { environmentId: chosen.environmentId, label: chosen.label },
        now,
        {
          target: targetSpec,
          ...(afterTarget === undefined ? {} : { afterTarget }),
          afterSections,
        },
      );
      const nextTarget = patch.sharedModelSetup?.target;
      const connectedWritable = environments.filter(
        (e) =>
          e.connection.phase === "connected" &&
          e.serverConfig !== null &&
          writable.has(e.environmentId),
      );
      const targets = connectedWritable.filter((e) => isTargetMember(nextTarget, e.environmentId));
      if (targets.length === 0) return;
      const excludedPrior =
        nextTarget === undefined
          ? []
          : connectedWritable.filter(
              (e) =>
                e.serverConfig!.settings.sharedModelSetup.enabled &&
                !isTargetMember(nextTarget, e.environmentId),
            );
      await saveSnapshots(targets, now);
      const serverWrites = [
        ...targets.map((target) => ({
          environmentId: target.environmentId,
          label: target.label,
          patch,
        })),
        ...(nextTarget === undefined
          ? []
          : excludedPrior.map((target) => ({
              environmentId: target.environmentId,
              label: target.label,
              patch: excludeFromSharedSetup(nextTarget),
            }))),
      ];
      await run(
        {
          clientPatch: {},
          hasClientWrite: false,
          serverWrites,
          unavailableReason: null,
        },
        {
          title: tx("{machine}'s model setup is shared", { machine: chosen.label }),
          description: tx("Included machines that were offline take it when they are back."),
        },
      );
      setReSharing(false);
    } finally {
      setBusy(false);
    }
  };

  const changeTarget = async (nextSpec: "all" | ReadonlyArray<string>) => {
    if (environment.serverConfig === null) return;
    setBusy(true);
    try {
      const now = new Date();
      const currentShared = environment.serverConfig.settings.sharedModelSetup;
      const nextTarget = makeSharedTarget(
        nextSpec,
        { environmentId: environment.environmentId, label: environment.label },
        now,
        fleetNewestStamp(environments),
      );
      const active = isTargetActive(nextTarget, true);
      const connectedWritable = environments.filter(
        (e) =>
          e.connection.phase === "connected" &&
          e.serverConfig !== null &&
          writable.has(e.environmentId),
      );
      const newlyJoining = active
        ? connectedWritable.filter((e) => {
            const wasMember = isTargetMember(currentShared.target, e.environmentId);
            const alreadyEnabled = e.serverConfig!.settings.sharedModelSetup.enabled;
            return isTargetMember(nextTarget, e.environmentId) && (!wasMember || !alreadyEnabled);
          })
        : [];
      await saveSnapshots(newlyJoining, now);
      const serverWrites: Array<{
        readonly environmentId: EnvironmentId;
        readonly label: string;
        readonly patch: ServerSettingsPatch;
      }> = [];
      for (const candidate of connectedWritable) {
        const wasMember = isTargetMember(currentShared.target, candidate.environmentId);
        const alreadyEnabled = candidate.serverConfig!.settings.sharedModelSetup.enabled;
        const memberNow = active && isTargetMember(nextTarget, candidate.environmentId);
        if (memberNow && (!wasMember || !alreadyEnabled)) {
          serverWrites.push({
            environmentId: candidate.environmentId,
            label: candidate.label,
            patch: joinSharedSetup(
              currentShared,
              nextTarget,
              candidate.serverConfig!.settings.modelLanes,
            ),
          });
        } else if (memberNow && wasMember && alreadyEnabled) {
          serverWrites.push({
            environmentId: candidate.environmentId,
            label: candidate.label,
            patch: updateSharedTarget(nextTarget),
          });
        } else if (!memberNow && (wasMember || alreadyEnabled)) {
          serverWrites.push({
            environmentId: candidate.environmentId,
            label: candidate.label,
            patch: excludeFromSharedSetup(nextTarget),
          });
        }
      }
      if (serverWrites.length === 0) return;
      await run(
        {
          clientPatch: {},
          hasClientWrite: false,
          serverWrites,
          unavailableReason: null,
        },
        {
          title: active ? tx("Shared machines updated") : tx("Model setup sharing turned off"),
        },
      );
    } finally {
      setBusy(false);
    }
  };

  const joinExisting = async (peer: SetupEnvironment) => {
    if (peer.serverConfig === null || environment.serverConfig === null) return;
    setBusy(true);
    try {
      const now = new Date();
      const activeShared = peer.serverConfig.settings.sharedModelSetup;
      const effectiveTarget = winningTarget ?? activeShared.target;
      const nextSpec: "all" | ReadonlyArray<string> =
        effectiveTarget === undefined || effectiveTarget.mode === "all"
          ? "all"
          : [...effectiveTarget.environmentIds, environment.environmentId];
      const nextTarget = makeSharedTarget(
        nextSpec,
        { environmentId: environment.environmentId, label: environment.label },
        now,
        fleetNewestStamp(environments),
      );
      const otherConnectedMembers = environments.filter(
        (e) =>
          e.environmentId !== environment.environmentId &&
          e.connection.phase === "connected" &&
          e.serverConfig !== null &&
          writable.has(e.environmentId) &&
          isTargetMember(effectiveTarget, e.environmentId),
      );
      const enabledMembers = otherConnectedMembers.filter(
        (e) => e.serverConfig!.settings.sharedModelSetup.enabled,
      );
      const unsyncedMembers = otherConnectedMembers.filter(
        (e) => !e.serverConfig!.settings.sharedModelSetup.enabled,
      );
      await saveSnapshots([environment, ...unsyncedMembers], now);
      await run(
        {
          clientPatch: {},
          hasClientWrite: false,
          serverWrites: [
            {
              environmentId: environment.environmentId,
              label: environment.label,
              patch: joinSharedSetup(
                activeShared,
                nextTarget,
                environment.serverConfig.settings.modelLanes,
              ),
            },
            ...unsyncedMembers.map((member) => ({
              environmentId: member.environmentId,
              label: member.label,
              patch: joinSharedSetup(
                activeShared,
                nextTarget,
                member.serverConfig!.settings.modelLanes,
              ),
            })),
            ...enabledMembers.map((member) => ({
              environmentId: member.environmentId,
              label: member.label,
              patch: updateSharedTarget(nextTarget),
            })),
          ],
          unavailableReason: null,
        },
        {
          title: tx("{machine} joined the shared model setup", { machine: environment.label }),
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
        onApply={(chosen, targetSpec) => void apply(chosen, targetSpec)}
      />
    ) : null;

  if (!sharing && activePeer !== undefined) {
    const activeShared = activePeer.serverConfig!.settings.sharedModelSetup;
    const effectiveTarget = winningTarget ?? activeShared.target;
    const includedInActive = isTargetMember(effectiveTarget, environment.environmentId);
    if (includedInActive) {
      return (
        <p
          id="shared-model-setup"
          role="status"
          className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm"
        >
          {tx(
            "Your other machines share one model setup. {machine} takes it within a minute of reaching one of them.",
            {
              machine: environment.label,
            },
          )}
        </p>
      );
    }
    if (reSharing && writable.has(environment.environmentId)) {
      return (
        <ShareSetupChoice
          environments={environments}
          thisId={environment.environmentId}
          writable={writable}
          busy={busy}
          onCancel={() => setReSharing(false)}
          onApply={(chosen, targetSpec) => void apply(chosen, targetSpec)}
        />
      );
    }
    const members = memberLabelsOf(effectiveTarget, environments);
    const memberSummary =
      members.length === 2
        ? tx("{first} and {second}", { first: members[0]!, second: members[1]! })
        : members.join(", ");
    return (
      <section
        id="shared-model-setup"
        aria-label={tx("Shared model setup")}
        className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-4"
      >
        <div>
          <h3 className="text-sm font-semibold">{tx("This machine keeps its own model setup")}</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {tx("{machines} share one model setup. {machine} is not included.", {
              machines: memberSummary,
              machine: environment.label,
            })}
          </p>
        </div>
        {writable.has(environment.environmentId) ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={busy} onClick={() => void joinExisting(activePeer)}>
              {tx("Join shared setup")}
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setReSharing(true)}>
              {tx("Share {machine}'s setup instead", { machine: environment.label })}
            </Button>
          </div>
        ) : null}
      </section>
    );
  }

  return (
    <SharedSetupStatus
      environment={environment}
      environments={environments}
      canWrite={writable.has(environment.environmentId)}
      busy={busy}
      snapshots={snapshots}
      writable={writable}
      onWrite={write}
      onChangeTarget={(next) => void changeTarget(next)}
    />
  );
}
