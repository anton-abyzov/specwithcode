/**
 * "Use my Persi on <machine>" (1448 D-12, AC-22): the owner's switch for the
 * window's own machine, the account's machines with each one's state, and
 * "Undo the merge". Persi belongs to the SpecWithCode Connect account; each
 * machine joins once its own switch is on, and the servers link themselves.
 *
 * The switch is saved by `personalLink.setShared` on the machine it changes,
 * never through the general settings update, and needs settings write there.
 *
 * @module PercySharedSetting
 */
import { squashAtomCommandFailure } from "@specweave-studio/client-runtime/state/runtime";
import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  type EnvironmentId,
  type PersonalShareStatus,
  projectDisplayTitle,
} from "@specweave-studio/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { usePrimarySettings } from "~/hooks/useSettings";

import { useTx } from "../../i18n";
import { useProjects } from "../../state/entities";
import {
  useEnvironments,
  usePrimaryEnvironmentId,
  useRelayEnvironmentDiscovery,
} from "../../state/environments";
import { requestConfirmDialog } from "../../confirmDialog";
import { isElectron } from "../../env";
import {
  readEnvironmentScope,
  useEnvironmentScopeAccess,
  useEnvironmentsScopeAccess,
} from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  allowIncomingStudioFleetWorkers,
  allowStudioFleetWorkers,
  joinAccountMachineForWorkers,
  readStudioFleetMachines,
} from "../../studio/fleet";
import { useMachineNicknames } from "../../studio/machineNickname";
import {
  findMachineAssistant,
  personalRoutineRunnerOf,
  USE_MY_PERCY_PHRASE,
} from "../../studio/personalAssistant";
import {
  confirmedMachinesOf,
  PERCY_SHARED_DESCRIPTION,
  shareAccessBlockedText,
  shareConfirmCalls,
  shareMachineRows,
  shareMachineStateText,
  shareRefusalText,
  shareRestoreAction,
  type ShareSeat,
  withConfirmedMachines,
} from "../../studio/personalShare";
import {
  personalLinkPreviewCommand,
  personalShareStatusCommand,
  setPersonalSharedCommand,
  undoPersonalShareCommand,
} from "../../studio/personalShareCommands";
import {
  allowShareMachine,
  SHARE_ALLOW_TIMEOUT_MS,
  type ShareAllowStep,
} from "../../studio/personalShareAllow";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import {
  PercySharedConfirmDialog,
  type ShareCandidate,
  type ShareConfirmChoice,
} from "./PercySharedConfirmDialog";
import { connectOffHereFailure } from "./IncomingWorkerSetup";
import { SettingsRow } from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";

const failureText = (failure: unknown): string =>
  failure instanceof Error
    ? failure.message
    : typeof failure === "object" && failure !== null && "message" in failure
      ? String((failure as { readonly message: unknown }).message)
      : String(failure);

const longDate = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString(undefined, { dateStyle: "long" });
};

/**
 * The machines the relay lists under this window's signed-in Connect account.
 * The list is empty while it is read again, so the last settled one is kept;
 * signing in to another account clears it.
 */
function useConnectAccountMachineIds(): ReadonlySet<string> {
  const discovery = useRelayEnvironmentDiscovery();
  const settled = useRef(discovery.environments);
  if (!discovery.refreshing) settled.current = discovery.environments;
  const environments = settled.current;
  return useMemo(() => new Set(environments.keys()), [environments]);
}

export function PercySharedSetting() {
  const tx = useTx();
  const ownId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const nickname = useMachineNicknames();
  const projects = useProjects();
  const saved = usePrimarySettings((settings) => settings.personalAssistantShared);
  const aideEnabled = usePrimarySettings((settings) => settings.aideEnabled);
  const ownAccess = useEnvironmentScopeAccess(ownId, AuthSettingsWriteScope);
  // Allowing work between machines is access management here, as in Settings > Machines.
  const canAllow = useEnvironmentScopeAccess(ownId, AuthAccessWriteScope) === "granted";
  const otherIds = useMemo(
    () =>
      environments
        .map((environment) => environment.environmentId)
        .filter((environmentId) => environmentId !== ownId),
    [environments, ownId],
  );
  const otherAccess = useEnvironmentsScopeAccess(otherIds, AuthSettingsWriteScope);
  const accountIds = useConnectAccountMachineIds();
  const readStatus = useAtomCommand(personalShareStatusCommand, { reportFailure: false });
  const setShared = useAtomCommand(setPersonalSharedCommand, { reportFailure: false });
  const undoShare = useAtomCommand(undoPersonalShareCommand, { reportFailure: false });
  const readPreview = useAtomCommand(personalLinkPreviewCommand, { reportFailure: false });

  const [status, setStatus] = useState<PersonalShareStatus | null>(null);
  // A change that failed, kept until the next change; a failed read is said apart from it.
  const [error, setError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The row whose Allow is running and the route it is on, then what it ended with.
  const [allowing, setAllowing] = useState<{
    readonly environmentId: string;
    readonly step: ShareAllowStep;
  } | null>(null);
  const [allowOutcome, setAllowOutcome] = useState<{
    readonly environmentId: string;
    readonly ok: boolean;
    readonly text: string;
  } | null>(null);
  const [dialog, setDialog] = useState<"confirm" | "undo" | null>(null);
  const [counts, setCounts] = useState<Readonly<Record<string, number | null>> | null>(null);

  const labelOf = useCallback(
    (environmentId: string, fallback: string | null = null) => {
      const label = environments.find((e) => e.environmentId === environmentId)?.label ?? fallback;
      const name = nickname(environmentId, label);
      return label || name !== environmentId ? name : (fallback ?? environmentId);
    },
    [environments, nickname],
  );
  const ownLabel =
    ownId === null ? tx("this machine") : labelOf(ownId, status?.machineLabel ?? null);
  const access = ownId === null ? "no-machine" : ownAccess;
  const canChange = access === "granted";
  // A machine the window reaches with settings write: its switch can be changed from here.
  const writable = useMemo(
    () =>
      new Set<string>(
        environments
          .filter(
            (environment) =>
              environment.environmentId !== ownId &&
              environment.connection.phase === "connected" &&
              otherAccess.get(environment.environmentId) === "granted",
          )
          .map((environment) => environment.environmentId),
      ),
    [environments, otherAccess, ownId],
  );

  const refresh = useCallback(async () => {
    if (ownId === null || !canChange) return;
    const result = await readStatus({ environmentId: ownId, input: {} });
    if (result._tag === "Success") {
      setStatus(result.value);
      setReadError(null);
    } else setReadError(failureText(squashAtomCommandFailure(result)));
  }, [canChange, ownId, readStatus]);
  // Read again when the saved switch changes: the command line and another window change it too.
  const savedKey = `${saved?.enabled === true} ${(saved?.machines ?? []).join(" ")}`;
  useEffect(() => {
    void refresh();
  }, [refresh, savedKey]);

  const checked = status?.enabled ?? saved?.enabled === true;
  const refusal = status?.refusal ?? (aideEnabled === false ? "assistant_off" : null);
  const blocked = shareAccessBlockedText(access, ownLabel);
  const refused = shareRefusalText(refusal, ownLabel);

  // Each machine's own assistant: the earliest live personal project there.
  const liveAssistants = useMemo(
    () =>
      projects.filter(
        (project) =>
          project.workspaceSettings?.kind === "personal" &&
          project.workspaceSettings.archived !== true,
      ),
    [projects],
  );
  const seatOf = (environmentId: string) => findMachineAssistant(liveAssistants, environmentId);
  const candidates = useMemo((): ShareCandidate[] => {
    const byId = new Map<string, ShareCandidate>();
    for (const environmentId of otherIds) {
      byId.set(environmentId, {
        environmentId,
        label: labelOf(environmentId),
        writable: writable.has(environmentId),
        blocked: null,
        account: accountIds.has(environmentId),
      });
    }
    // Machines this machine's server knows from its own grants, saved in this window or not.
    for (const machine of status?.machines ?? []) {
      if (machine.environmentId === ownId) continue;
      const label = labelOf(machine.environmentId, machine.label);
      byId.set(machine.environmentId, {
        environmentId: machine.environmentId,
        label,
        writable: writable.has(machine.environmentId),
        blocked:
          machine.state === "other_account" ? shareMachineStateText(machine.state, label) : null,
        account:
          machine.state !== "other_account" &&
          (machine.state === "joined" || accountIds.has(machine.environmentId)),
      });
    }
    return [...byId.values()];
  }, [accountIds, labelOf, otherIds, ownId, status?.machines, writable]);
  const seats = useMemo((): ShareSeat[] => {
    if (ownId === null) return [];
    return [ownId, ...candidates.map((machine) => machine.environmentId)].flatMap(
      (environmentId) => {
        const seat = findMachineAssistant(liveAssistants, environmentId);
        return seat
          ? [
              {
                environmentId,
                title: projectDisplayTitle(seat),
                linked: (seat.workspaceSettings?.logicalProject?.members.length ?? 0) > 1,
                memoryFileCount: counts?.[environmentId] ?? null,
              },
            ]
          : [];
      },
    );
  }, [candidates, counts, liveAssistants, ownId]);

  const openConfirm = () => {
    setDialogError(null);
    setCounts(null);
    setDialog("confirm");
    if (ownId === null) return;
    // The "Start from" default is the assistant with the most memory files.
    const toRead = [ownId, ...candidates.map((machine) => machine.environmentId)].flatMap(
      (environmentId) => {
        const seat = seatOf(environmentId);
        return seat ? [{ environmentId, projectId: seat.id }] : [];
      },
    );
    void Promise.all(
      toRead.map(async ({ environmentId, projectId }) => {
        const result = await readPreview({ environmentId, input: { projectId } });
        return [
          environmentId,
          result._tag === "Success" ? result.value.memoryFileCount : null,
        ] as const;
      }),
    ).then((entries) => setCounts(Object.fromEntries(entries)));
  };

  // Another machine's confirmed machines, read from it: what is sent there keeps them.
  const readConfirmedMachines = async (environmentId: EnvironmentId) => {
    const result = await readStatus({ environmentId, input: {} });
    return result._tag === "Success"
      ? ({ ok: true, machines: confirmedMachinesOf(result.value) } as const)
      : ({ ok: false, message: failureText(squashAtomCommandFailure(result)) } as const);
  };

  const confirm = async (choice: ShareConfirmChoice) => {
    if (ownId === null) return;
    setBusy(true);
    setDialogError(null);
    const failed: string[] = [];
    const remotes = [...new Set(choice.ticked)].filter(
      (environmentId) => environmentId !== ownId && writable.has(environmentId),
    );
    const remoteMachines = new Map<string, readonly EnvironmentId[]>();
    for (const [environmentId, read] of await Promise.all(
      remotes.map(
        async (environmentId) =>
          [environmentId, await readConfirmedMachines(environmentId)] as const,
      ),
    )) {
      if (read.ok) remoteMachines.set(environmentId, read.machines);
      else failed.push(`${labelOf(environmentId)}: ${read.message}`);
    }
    const { calls } = shareConfirmCalls({
      ownEnvironmentId: ownId,
      ticked: choice.ticked,
      writable,
      remoteMachines,
      startEnvironmentId: choice.startEnvironmentId,
      name: choice.name,
    });
    for (const call of calls) {
      const result = await setShared({ environmentId: call.environmentId, input: call.input });
      if (result._tag === "Success") {
        if (call.environmentId === ownId) setStatus(result.value);
        continue;
      }
      const message = failureText(squashAtomCommandFailure(result));
      if (call.environmentId === ownId) {
        // Nothing else is turned on while this machine refused.
        setBusy(false);
        setDialogError(message);
        return;
      }
      failed.push(`${labelOf(call.environmentId)}: ${message}`);
    }
    setBusy(false);
    setDialog(null);
    setError(
      failed.length > 0
        ? tx("It is on here. These machines did not take it: {machines}", {
            machines: failed.join("; "),
          })
        : null,
    );
    await refresh();
  };

  const turnOff = async () => {
    if (ownId === null) return;
    setBusy(true);
    const result = await setShared({ environmentId: ownId, input: { enabled: false } });
    setBusy(false);
    if (result._tag === "Success") {
      setStatus(result.value);
      setError(null);
    } else setError(failureText(squashAtomCommandFailure(result)));
  };

  // Another machine's switch, through that machine's own session (1448 AC-22).
  const turnOnMachine = async (environmentId: EnvironmentId) => {
    if (ownId === null) return;
    const confirmed = (saved?.machines ?? []).filter((id) => id !== environmentId);
    setBusy(true);
    // That machine keeps the machines it confirmed and adds this one, nothing more.
    const read = await readConfirmedMachines(environmentId);
    if (!read.ok) {
      setBusy(false);
      setError(`${labelOf(environmentId)}: ${read.message}`);
      return;
    }
    const there = await setShared({
      environmentId,
      input: {
        enabled: true,
        machines: withConfirmedMachines(environmentId, read.machines, [ownId]),
      },
    });
    if (there._tag !== "Success") {
      setBusy(false);
      setError(`${labelOf(environmentId)}: ${failureText(squashAtomCommandFailure(there))}`);
      return;
    }
    // This machine lists it too, with its own switch left as it is.
    const here = await setShared({
      environmentId: ownId,
      input: { enabled: checked, machines: [...confirmed, environmentId] },
    });
    setBusy(false);
    if (here._tag === "Success") {
      setStatus(here.value);
      setError(null);
    } else setError(failureText(squashAtomCommandFailure(here)));
    await refresh();
  };

  // What a running Allow waits for, with the time each route gets.
  const allowStepText = (step: ShareAllowStep, here: string, machine: string): string => {
    const seconds = Math.round(SHARE_ALLOW_TIMEOUT_MS / 1000);
    switch (step) {
      case "list":
        return tx("Reading {here}'s list of machines…", { here });
      case "there":
        return tx("Asking {machine} to give {here} access (up to {seconds} s)…", {
          here,
          machine,
          seconds,
        });
      case "here":
        return tx("Asking {machine} to take access to {here} (up to {seconds} s)…", {
          here,
          machine,
          seconds,
        });
      case "account":
        return tx(
          "Handing {machine} access to {here} through SpecWithCode Connect (up to {seconds} s)…",
          { here, machine, seconds },
        );
    }
  };

  // The grant Settings > Machines makes, from this card; the machine is kept on this list.
  const allowMachine = async (environmentId: EnvironmentId) => {
    if (ownId === null) return;
    const label = labelOf(environmentId);
    // Every route hands one machine a key to the other: ask first, as Settings > Machines does.
    setAllowOutcome(null);
    const asked = requestConfirmDialog(
      `${tx("Allow work between {here} and {machine}?", { here: ownLabel, machine: label })}\n${tx(
        "One of the two machines receives a key to the other for a year: terminals, files, settings and sign-ins, plus access, updates and skills, at Full access. Project limits stay in force. Change or stop it in Settings > Machines.",
      )}`,
    );
    // No dialog host: say so, never a press that does nothing.
    if (asked === undefined) {
      setAllowOutcome({
        environmentId,
        ok: false,
        text: tx("The question could not be shown. Reload the window, then press Allow again."),
      });
      return;
    }
    if ((await asked) !== true) return;
    setBusy(true);
    setError(null);
    setAllowing({ environmentId, step: "list" });
    // The Connect route needs the installed app's own sign-in there, with operate access.
    const accountRoute =
      isElectron &&
      readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) &&
      environments.find((environment) => environment.environmentId === environmentId)?.serverConfig
        ?.environment.capabilities.fleetAccountJoinWorkers === true;
    const result = await allowShareMachine(
      {
        machines: () => readStudioFleetMachines(ownId),
        allowThere: async (id, access) =>
          (await allowStudioFleetWorkers(ownId, { id, access })).workers,
        allowHere: async (id, access) =>
          (await allowIncomingStudioFleetWorkers(ownId, id, access)).workers,
        // Without a working saved key, the line goes over this app's Connect
        // sign-in there, as Settings > Machines does for the account's machines.
        throughAccount: accountRoute
          ? async (access) =>
              (
                await joinAccountMachineForWorkers({
                  here: ownId,
                  coordinator: environmentId,
                  coordinatorLabel: label,
                  access,
                }).catch((failure: unknown) => {
                  throw connectOffHereFailure(failure, ownLabel, label);
                })
              ).workers
          : undefined,
        onStep: (step) => setAllowing({ environmentId, step }),
      },
      environmentId,
      label,
    ).catch(
      (failure: unknown) =>
        ({
          ok: false,
          reason: "refused",
          message: failure instanceof Error ? failure.message : String(failure),
        }) as const,
    );
    if (!result.ok) {
      setAllowing(null);
      setBusy(false);
      // Under the row the owner pressed, quoted as each route answered.
      setAllowOutcome({ environmentId, ok: false, text: result.message });
      return;
    }
    const confirmed = saved?.machines ?? [];
    if (!confirmed.includes(environmentId)) {
      const here = await setShared({
        environmentId: ownId,
        input: { enabled: checked, machines: [...confirmed, environmentId] },
      });
      if (here._tag === "Failure") setError(failureText(squashAtomCommandFailure(here)));
    }
    setAllowing(null);
    setBusy(false);
    setAllowOutcome({
      environmentId,
      ok: true,
      text:
        result.direction === "there"
          ? tx(
              "Allowed: {here} holds access on {machine}. The row turns On after their next Persi check.",
              { here: ownLabel, machine: label },
            )
          : tx(
              "Allowed: {machine} holds access on {here}. The row turns On after their next Persi check.",
              { here: ownLabel, machine: label },
            ),
    });
    await refresh();
  };

  // Adds a machine to this machine's list only; it links once its own switch is on there.
  const addMachine = async (environmentId: EnvironmentId) => {
    if (ownId === null) return;
    const confirmed = (saved?.machines ?? []).filter((id) => id !== environmentId);
    setBusy(true);
    const here = await setShared({
      environmentId: ownId,
      input: { enabled: checked, machines: [...confirmed, environmentId] },
    });
    setBusy(false);
    if (here._tag === "Success") {
      setStatus(here.value);
      setError(null);
    } else setError(failureText(squashAtomCommandFailure(here)));
    await refresh();
  };

  const restore = shareRestoreAction(status);
  const undo = async () => {
    if (ownId === null || restore === null) return;
    setBusy(true);
    setDialogError(null);
    // Always the copy the dialog names, never the server's own pick.
    const result = await undoShare({
      environmentId: ownId,
      input: { restorePointId: restore.point.id },
    });
    setBusy(false);
    if (result._tag !== "Success") {
      setDialogError(failureText(squashAtomCommandFailure(result)));
      return;
    }
    setStatus(result.value);
    setError(null);
    setDialog(null);
  };

  const linkedSeats = liveAssistants.filter(
    (project) => (project.workspaceSettings?.logicalProject?.members.length ?? 0) > 1,
  );
  const rows = status
    ? shareMachineRows({
        status,
        labelOf,
        runnerEnvironmentId: personalRoutineRunnerOf(linkedSeats)?.environmentId ?? null,
        canTurnOn: (environmentId) => writable.has(environmentId),
        canAllow,
        // Only the Connect account's machines: adding one shares Persi's memory with it.
        accountMachines: [...accountIds]
          .filter((environmentId) => environmentId !== ownId)
          .map((environmentId) => ({ environmentId, label: labelOf(environmentId) })),
      })
    : [];
  const anchor = searchableSetting("percy-shared");
  const title = tx(USE_MY_PERCY_PHRASE, { machine: ownLabel });
  const note = blocked ?? (checked ? null : refused);

  return (
    <>
      <SettingsRow
        id={anchor.id}
        title={title}
        literal
        // A node, so the full text stays in view on a compact page.
        description={<>{tx(PERCY_SHARED_DESCRIPTION, { machine: ownLabel })}</>}
        status={
          note || error || readError ? (
            <span className="grid gap-0.5">
              {note ? (
                <span role="status" data-percy-shared-note>
                  {tx(note.text, note.values)}
                </span>
              ) : null}
              {(error ?? readError) ? (
                <span role="alert" className="text-error-foreground" data-percy-shared-error>
                  {error ?? readError}
                </span>
              ) : null}
            </span>
          ) : null
        }
        control={
          <Switch
            checked={checked}
            disabled={!canChange || busy || (!checked && refused !== null)}
            onCheckedChange={(next) => (next ? openConfirm() : void turnOff())}
            aria-label={title}
          />
        }
      >
        {status ? (
          <div className="mt-3 grid gap-3 pb-2" data-percy-shared-machines>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tx("Machine")}</TableHead>
                  <TableHead>{tx("Persi")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.environmentId} data-share-machine={row.environmentId}>
                    <TableCell className="align-top whitespace-normal">
                      {row.label}
                      {row.own ? (
                        <span className="text-muted-foreground"> {tx("(this machine)")}</span>
                      ) : null}
                    </TableCell>
                    <TableCell className="align-top whitespace-normal">
                      <span className="grid gap-0.5">
                        <span
                          className={row.on ? "text-success-foreground" : undefined}
                          data-share-state
                        >
                          {tx(row.state.text, row.state.values)}
                        </span>
                        {row.detail ? (
                          <span className="text-muted-foreground">{row.detail}</span>
                        ) : null}
                        {row.runsRoutines ? (
                          <span className="text-muted-foreground" data-share-runner>
                            {tx("Runs the shared routines")}
                          </span>
                        ) : null}
                        {row.lastSyncedAt ? (
                          // The share exchange's time; it never says memory matches.
                          <span className="text-muted-foreground" data-share-synced>
                            {row.own
                              ? tx("Last checked with your other machines {when}", {
                                  when: formatRelativeTimeLabel(row.lastSyncedAt),
                                })
                              : tx("Last checked with {machine} {when}", {
                                  machine: row.label,
                                  when: formatRelativeTimeLabel(row.lastSyncedAt),
                                })}
                          </span>
                        ) : null}
                        {row.action === "turn-on" ? (
                          <span>
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={!canChange || busy}
                              data-share-turn-on
                              onClick={() => void turnOnMachine(row.environmentId as EnvironmentId)}
                            >
                              {tx("Turn on")}
                            </Button>
                          </span>
                        ) : row.action === "allow" ? (
                          <span className="grid justify-items-start gap-0.5">
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={!canChange || busy}
                              aria-busy={allowing?.environmentId === row.environmentId}
                              data-share-allow
                              onClick={() => void allowMachine(row.environmentId as EnvironmentId)}
                            >
                              {allowing?.environmentId === row.environmentId ? (
                                <>
                                  <Spinner />
                                  {tx("Allowing…")}
                                </>
                              ) : allowOutcome?.environmentId === row.environmentId &&
                                !allowOutcome.ok ? (
                                tx("Retry")
                              ) : (
                                tx("Allow")
                              )}
                            </Button>
                            {allowing?.environmentId === row.environmentId ? (
                              <span role="status" data-share-allow-step={allowing.step}>
                                {allowStepText(allowing.step, ownLabel, row.label)}
                              </span>
                            ) : allowOutcome?.environmentId === row.environmentId ? (
                              <span
                                role={allowOutcome.ok ? "status" : "alert"}
                                className={
                                  allowOutcome.ok
                                    ? "text-success-foreground"
                                    : "text-error-foreground"
                                }
                                data-share-allow-result={allowOutcome.ok ? "ok" : "failed"}
                              >
                                {allowOutcome.text}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">
                                {tx(
                                  "Allows work between {here} and {machine}, as Settings > Machines does",
                                  {
                                    here: ownLabel,
                                    machine: row.label,
                                  },
                                )}
                              </span>
                            )}
                          </span>
                        ) : row.action === "add" ? (
                          <span className="grid justify-items-start gap-0.5">
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={!canChange || busy}
                              data-share-add
                              onClick={() => void addMachine(row.environmentId as EnvironmentId)}
                            >
                              {tx("Add")}
                            </Button>
                            <span className="text-muted-foreground">
                              {tx("Then turn Persi on in Settings on {machine}", {
                                machine: row.label,
                              })}
                            </span>
                          </span>
                        ) : row.action === "manual" ? (
                          <span className="text-muted-foreground" data-share-manual>
                            {tx("Turn it on in Settings on {machine}", { machine: row.label })}
                          </span>
                        ) : null}
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="max-w-xl text-muted-foreground text-xs">
              {tx(
                "A machine joins only when its own switch is on, it is signed in to the same Connect account, and your machines already let each other run work. Another person's machine, a team grant or an agent can never turn it on.",
              )}
            </p>
            {restore ? (
              <div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canChange || busy}
                  data-percy-shared-undo={restore.kind}
                  onClick={() => {
                    setDialogError(null);
                    setDialog("undo");
                  }}
                >
                  {restore.kind === "undo-merge"
                    ? tx("Undo the merge on {machine}…", { machine: ownLabel })
                    : tx("Put back what was there before the undo…")}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </SettingsRow>
      {dialog === "confirm" && ownId !== null ? (
        <PercySharedConfirmDialog
          ownEnvironmentId={ownId}
          ownLabel={ownLabel}
          candidates={candidates}
          seats={seats}
          reading={counts === null}
          busy={busy}
          error={dialogError}
          onConfirm={(choice) => void confirm(choice)}
          onCancel={() => setDialog(null)}
        />
      ) : null}
      {dialog === "undo" && restore ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setDialog(null);
          }}
        >
          <DialogPopup showCloseButton={!busy} data-percy-shared-undo-dialog>
            <DialogHeader>
              <DialogTitle>
                {restore.kind === "undo-merge"
                  ? tx("Undo the merge on {machine}?", { machine: ownLabel })
                  : tx("Put back what was there before the undo on {machine}?", {
                      machine: ownLabel,
                    })}
              </DialogTitle>
              <DialogDescription>
                {restore.kind === "undo-merge"
                  ? tx(
                      "This puts Persi's memory and settings on {machine} back as they were on {date}, before the merge, and turns the switch off. A copy of the current state is kept: Settings then offers to put it back. No chat is touched, and your other machines keep their own Persi.",
                      { machine: ownLabel, date: longDate(restore.point.savedAt) },
                    )
                  : tx(
                      "This puts Persi's memory and settings on {machine} back as they were just before the undo on {date}. The switch stays off: turn it on to join your other machines again. A copy of the current state is kept: Settings then offers to put it back. No chat is touched, and your other machines keep their own Persi.",
                      { machine: ownLabel, date: longDate(restore.point.savedAt) },
                    )}
              </DialogDescription>
              {dialogError ? (
                <p role="alert" className="text-error-foreground text-xs">
                  {dialogError}
                </p>
              ) : null}
            </DialogHeader>
            <DialogFooter variant="bare">
              <Button variant="outline" disabled={busy} onClick={() => setDialog(null)}>
                {tx("Cancel")}
              </Button>
              <Button
                variant="destructive"
                disabled={busy}
                data-percy-shared-undo-confirm
                onClick={() => void undo()}
              >
                {busy
                  ? tx("Putting it back…")
                  : restore.kind === "undo-merge"
                    ? tx("Undo the merge")
                    : tx("Put it back")}
              </Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      ) : null}
    </>
  );
}
