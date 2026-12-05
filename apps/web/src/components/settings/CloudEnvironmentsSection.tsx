import { useAuth } from "@clerk/react";
import {
  AuthSettingsWriteScope,
  type CloudEnvironment,
  type CloudEnvironmentsSnapshot,
  type CloudSlotUse,
  type EnvironmentId,
} from "@specweave-studio/contracts";
import * as Cause from "effect/Cause";
import { useEffect, useRef, useState } from "react";

import { useTx } from "../../i18n";
import { resolveRelayClerkTokenOptions } from "../../cloud/publicConfig";
import {
  HETZNER_TOKEN_GUIDE,
  OWN_ROUTE_HINT,
  cloudCostLines,
  cloudStateText,
  createBlockedReason,
  isCloudStateMoving,
  isSlotLimitReached,
  needsWindowToken,
  routeText,
  sizeOptionLabel,
  slotUseText,
} from "../../cloud/cloudEnvironments.logic";
import { cloudEnvironments } from "../../state/cloudEnvironments";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";

/** How often the window hands the server a fresh Connect token while a VM waits. */
const LINK_STEP_EVERY_MS = 40_000;
const MOVING_REFRESH_MS = 5_000;
const fieldClass =
  "h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground disabled:opacity-50";

type CommandResult = { readonly _tag: "Success" | "Failure"; readonly cause?: unknown };
const failureText = (result: CommandResult): string | null =>
  result._tag === "Failure" ? String(Cause.squash(result.cause as Cause.Cause<unknown>)) : null;

/**
 * Settings > Machines > Cloud environments (1648): Linux VMs this machine
 * creates in the user's own Hetzner account. Only machines whose server answers
 * `cloudEnvironments.*` get a row.
 */
export function CloudEnvironmentsSection() {
  const tx = useTx();
  const { connectedEnvironments } = useSettingsScope();
  const machines = connectedEnvironments.filter(
    (environment) => environment.serverConfig?.environment.capabilities.cloudEnvironments === true,
  );
  if (machines.length === 0) return null;
  return (
    <SettingsSection id="cloud-environments" title={tx("Cloud environments")}>
      {machines.map((environment) => (
        <CloudEnvironmentsMachine
          key={environment.environmentId}
          environmentId={environment.environmentId}
          label={machines.length > 1 ? environment.label : null}
        />
      ))}
    </SettingsSection>
  );
}

export function CloudEnvironmentsMachine({
  environmentId,
  label,
}: {
  environmentId: EnvironmentId;
  label: string | null;
}) {
  const tx = useTx();
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  // A guarded read: without the scope it would ask for it, so nothing loads.
  const list = useEnvironmentQuery(
    canWrite ? cloudEnvironments.list({ environmentId, input: {} }) : null,
  );
  const snapshot = list.data;
  const [slots, setSlots] = useState<CloudSlotUse | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  useWindowLinkDriver(environmentId, snapshot, setSlots, list.refresh);

  const moving = snapshot?.environments.some((entry) => isCloudStateMoving(entry.state)) ?? false;
  const refresh = list.refresh;
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(refresh, MOVING_REFRESH_MS);
    return () => clearInterval(timer);
  }, [moving, refresh]);

  return (
    <SettingsRow
      title={label ?? "Hetzner Cloud"}
      literal={label !== null}
      description="Linux machines in your own Hetzner account that join your fleet. You pay Hetzner directly. Idle ones sleep (snapshot, then delete) and wake when work is sent to them."
      data-cloud-environments={environmentId}
    >
      <div className="space-y-3 pb-3 text-xs">
        {canWrite ? null : (
          <p className="text-muted-foreground" data-cloud-no-scope="">
            {tx("This connection cannot manage cloud environments on this machine.")}
          </p>
        )}
        {list.error !== null && snapshot === null ? (
          <p role="alert" className="text-destructive-foreground">
            {list.error}
          </p>
        ) : null}
        {message !== null ? (
          <p role="alert" className="text-destructive-foreground" data-cloud-message="">
            {message}
          </p>
        ) : null}
        {snapshot === null ? null : (
          <>
            <TokenPanel
              environmentId={environmentId}
              snapshot={snapshot}
              canWrite={canWrite}
              onDone={(text) => {
                setMessage(text);
                refresh();
              }}
            />
            {slotUseText(slots) === null ? null : (
              <p className="text-muted-foreground" data-cloud-slots="">
                {slotUseText(slots)}
              </p>
            )}
            {isSlotLimitReached(slots) ? (
              <p className="text-warning-foreground" data-cloud-own-route="">
                {tx(OWN_ROUTE_HINT)}
              </p>
            ) : null}
            {snapshot.pendingUnlinks > 0 ? (
              <p className="text-muted-foreground">
                {tx(
                  "Slots of slept or destroyed machines are freed once you are signed in to Connect here.",
                )}
              </p>
            ) : null}
            {snapshot.environments.map((environment) => (
              <CloudEnvironmentCard
                key={environment.id}
                environmentId={environmentId}
                environment={environment}
                canWrite={canWrite}
                onDone={(text) => {
                  setMessage(text);
                  refresh();
                }}
              />
            ))}
            {snapshot.tokenStored ? (
              <CreateForm
                environmentId={environmentId}
                snapshot={snapshot}
                slots={slots}
                canWrite={canWrite}
                onDone={(text) => {
                  setMessage(text);
                  refresh();
                }}
              />
            ) : null}
          </>
        )}
      </div>
    </SettingsRow>
  );
}

/**
 * The server holds no Connect sign-in of its own on most desktops: while a VM
 * waits to link or slots wait to be freed, the window hands it a fresh token
 * every 40 seconds. Every visit also reads the slot count.
 */
function useWindowLinkDriver(
  environmentId: EnvironmentId,
  snapshot: CloudEnvironmentsSnapshot | null,
  setSlots: (slots: CloudSlotUse | null) => void,
  refresh: () => void,
) {
  const { getToken, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const linkStep = useAtomCommand(cloudEnvironments.linkStep, { reportFailure: false });
  // Clerk replaces getToken as the session refreshes; the loop reads the latest.
  const getTokenRef = useRef(getToken);
  useEffect(() => {
    getTokenRef.current = getToken;
  }, [getToken]);
  const waiting = snapshot !== null && needsWindowToken(snapshot);
  const waitingId =
    snapshot?.environments.find(
      (entry) =>
        entry.state === "linking" || entry.state === "creating" || entry.state === "waking",
    )?.id ?? null;
  const ready = snapshot !== null && snapshot.tokenStored;
  useEffect(() => {
    if (!ready || isSignedIn !== true) return;
    let cancelled = false;
    const step = async () => {
      const clerkToken = await getTokenRef
        .current(resolveRelayClerkTokenOptions())
        .catch(() => null);
      if (cancelled || !clerkToken) return;
      const result = await linkStep({
        environmentId,
        input: waitingId === null ? { clerkToken } : { id: waitingId, clerkToken },
      });
      if (cancelled || result._tag === "Failure") return;
      setSlots(result.value.slots ?? null);
      if (result.value.outcome === "linked") refresh();
    };
    void step();
    if (!waiting) return () => void (cancelled = true);
    const timer = setInterval(() => void step(), LINK_STEP_EVERY_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [environmentId, ready, isSignedIn, waiting, waitingId, linkStep, setSlots, refresh]);
}

function TokenPanel({
  environmentId,
  snapshot,
  canWrite,
  onDone,
}: {
  environmentId: EnvironmentId;
  snapshot: CloudEnvironmentsSnapshot;
  canWrite: boolean;
  onDone: (message: string | null) => void;
}) {
  const tx = useTx();
  const setToken = useAtomCommand(cloudEnvironments.setToken, { reportFailure: false });
  const clearToken = useAtomCommand(cloudEnvironments.clearToken, { reportFailure: false });
  const [token, setTokenText] = useState("");
  const [busy, setBusy] = useState(false);
  if (snapshot.tokenStored) {
    return (
      <div className="flex items-center justify-between gap-3">
        <p className="text-muted-foreground">{tx("Hetzner token saved on this machine.")}</p>
        <Button
          size="xs"
          variant="outline"
          disabled={!canWrite || busy}
          data-cloud-clear-token=""
          onClick={async () => {
            setBusy(true);
            const result = await clearToken({ environmentId, input: {} });
            setBusy(false);
            onDone(failureText(result));
          }}
        >
          {tx("Remove token")}
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-2" data-cloud-token-form="">
      <p className="text-muted-foreground">{tx(HETZNER_TOKEN_GUIDE)}</p>
      <div className="flex gap-2">
        <input
          type="password"
          autoComplete="off"
          aria-label={tx("Hetzner API token")}
          placeholder={tx("Paste the Read & Write token")}
          className={`${fieldClass} min-w-0 flex-1`}
          value={token}
          disabled={!canWrite || busy}
          onChange={(event) => setTokenText(event.target.value)}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!canWrite || busy || token.trim() === ""}
          data-cloud-save-token=""
          onClick={async () => {
            setBusy(true);
            const result = await setToken({ environmentId, input: { token: token.trim() } });
            setBusy(false);
            if (result._tag === "Success") setTokenText("");
            onDone(failureText(result));
          }}
        >
          {busy ? tx("Checking…") : tx("Save token")}
        </Button>
      </div>
    </div>
  );
}

function CreateForm({
  environmentId,
  snapshot,
  slots,
  canWrite,
  onDone,
}: {
  environmentId: EnvironmentId;
  snapshot: CloudEnvironmentsSnapshot;
  slots: CloudSlotUse | null;
  canWrite: boolean;
  onDone: (message: string | null) => void;
}) {
  const tx = useTx();
  const catalog = useEnvironmentQuery(cloudEnvironments.catalog({ environmentId, input: {} })).data;
  const create = useAtomCommand(cloudEnvironments.create, { reportFailure: false });
  const [label, setLabel] = useState("");
  const [location, setLocation] = useState("");
  const [sizeId, setSizeId] = useState("");
  const [busy, setBusy] = useState(false);
  const chosenLocation = location || catalog?.locations[0]?.id || "";
  const offered = (catalog?.sizes ?? []).filter((size) =>
    size.prices.some((price) => price.location === chosenLocation),
  );
  const chosenSize = sizeId || offered[0]?.id || "";
  const blocked = createBlockedReason({
    canWrite,
    snapshot,
    slots,
    label,
    sizeId: chosenSize,
    location: chosenLocation,
  });
  return (
    <div className="space-y-2 rounded-md border border-border p-2.5" data-cloud-create="">
      <p className="font-medium text-foreground">{tx("New cloud environment")}</p>
      <div className="flex flex-wrap gap-2">
        <input
          aria-label={tx("Name")}
          placeholder={tx("Name, for example build-box")}
          className={`${fieldClass} w-44`}
          value={label}
          maxLength={80}
          onChange={(event) => setLabel(event.target.value)}
        />
        <select
          aria-label={tx("Location")}
          className={fieldClass}
          value={chosenLocation}
          onChange={(event) => setLocation(event.target.value)}
        >
          {(catalog?.locations ?? []).map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.description}
            </option>
          ))}
        </select>
        <select
          aria-label={tx("Size")}
          className={`${fieldClass} min-w-0 flex-1`}
          value={chosenSize}
          onChange={(event) => setSizeId(event.target.value)}
        >
          {offered.map((size) => (
            <option key={size.id} value={size.id}>
              {sizeOptionLabel(size, chosenLocation, catalog?.pricing.currency ?? "EUR")}
            </option>
          ))}
        </select>
        <Button
          size="sm"
          disabled={blocked !== null || busy}
          data-cloud-create-button=""
          onClick={async () => {
            setBusy(true);
            const result = await create({
              environmentId,
              input: { label: label.trim(), sizeId: chosenSize, location: chosenLocation },
            });
            setBusy(false);
            if (result._tag === "Success") setLabel("");
            onDone(failureText(result));
          }}
        >
          {busy ? tx("Creating…") : tx("Create")}
        </Button>
      </div>
      {blocked !== null && label.trim() !== "" ? (
        <p className="text-muted-foreground" data-cloud-create-blocked="">
          {tx(blocked)}
        </p>
      ) : null}
    </div>
  );
}

function CloudEnvironmentCard({
  environmentId,
  environment,
  canWrite,
  onDone,
}: {
  environmentId: EnvironmentId;
  environment: CloudEnvironment;
  canWrite: boolean;
  onDone: (message: string | null) => void;
}) {
  const tx = useTx();
  const sleep = useAtomCommand(cloudEnvironments.sleep, { reportFailure: false });
  const wake = useAtomCommand(cloudEnvironments.wake, { reportFailure: false });
  const destroy = useAtomCommand(cloudEnvironments.destroy, { reportFailure: false });
  const update = useAtomCommand(cloudEnvironments.update, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const [force, setForce] = useState(false);
  const run = async (action: () => Promise<CommandResult>) => {
    setBusy(true);
    const result = await action();
    setBusy(false);
    onDone(failureText(result));
  };
  const id = environment.id;
  const canSleep = environment.state === "running";
  const canWake =
    environment.state === "sleeping" ||
    (environment.state === "failed" &&
      environment.serverId === null &&
      environment.snapshotId !== null);
  const disabled = !canWrite || busy || environment.state === "destroying";
  return (
    <div
      className="space-y-1.5 rounded-md border border-border p-2.5"
      data-cloud-environment={id}
      data-cloud-state={environment.state}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 truncate font-medium text-foreground">
          {environment.label}{" "}
          <span className="text-muted-foreground">
            · {environment.sizeId.toUpperCase()} · {environment.location} ·{" "}
            {tx(cloudStateText(environment.state))}
          </span>
        </p>
        <div className="flex shrink-0 gap-1.5">
          {canSleep ? (
            <Button
              size="xs"
              variant="outline"
              disabled={disabled}
              data-cloud-sleep=""
              onClick={() => void run(() => sleep({ environmentId, input: { id } }))}
            >
              {tx("Sleep")}
            </Button>
          ) : null}
          {canWake ? (
            <Button
              size="xs"
              variant="outline"
              disabled={disabled}
              data-cloud-wake=""
              onClick={() => void run(() => wake({ environmentId, input: { id } }))}
            >
              {tx("Wake")}
            </Button>
          ) : null}
          <Button
            size="xs"
            variant="outline"
            disabled={disabled}
            data-cloud-destroy=""
            onClick={() => setConfirming((open) => !open)}
          >
            {tx("Destroy")}
          </Button>
        </div>
      </div>
      {environment.detail === null ? null : (
        <p className="text-muted-foreground">{environment.detail}</p>
      )}
      <p className="text-muted-foreground" data-cloud-route="">
        {tx(routeText(environment))}
      </p>
      {cloudCostLines(environment).map((line) => (
        <p key={line} className="text-muted-foreground" data-cloud-cost="">
          {line}
        </p>
      ))}
      <label className="flex items-center gap-2 text-muted-foreground">
        <input
          type="checkbox"
          checked={environment.autoSleep}
          disabled={disabled}
          onChange={(event) =>
            void run(() =>
              update({ environmentId, input: { id, autoSleep: event.target.checked } }),
            )
          }
        />
        {tx("Sleep after")}
        <input
          type="number"
          min={5}
          max={1440}
          aria-label={tx("Idle minutes before sleep")}
          className={`${fieldClass} h-6 w-16`}
          defaultValue={environment.idleSleepMinutes}
          disabled={disabled || !environment.autoSleep}
          onBlur={(event) => {
            const minutes = Math.round(Number(event.target.value));
            if (minutes >= 5 && minutes <= 1440 && minutes !== environment.idleSleepMinutes)
              void run(() => update({ environmentId, input: { id, idleSleepMinutes: minutes } }));
          }}
        />
        {tx("idle minutes, when no threads, routines or transfers run")}
      </label>
      {confirming ? (
        <div
          className="space-y-1.5 rounded-md border border-destructive/40 p-2"
          data-cloud-destroy-confirm=""
        >
          <p className="text-foreground">
            {tx(
              "Destroy deletes the server, its snapshots and IPs in Hetzner, and removes it from your fleet. Type its name to confirm.",
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              aria-label={tx("Type the name to confirm")}
              className={`${fieldClass} w-44`}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
            <label className="flex items-center gap-1.5 text-muted-foreground">
              <input
                type="checkbox"
                checked={force}
                onChange={(event) => setForce(event.target.checked)}
              />
              {tx("Even if threads run there")}
            </label>
            <Button
              size="xs"
              variant="destructive"
              disabled={disabled || typed !== environment.label}
              data-cloud-destroy-go=""
              onClick={() =>
                void run(() =>
                  destroy({
                    environmentId,
                    input: force
                      ? { id, confirmLabel: typed, force: true }
                      : { id, confirmLabel: typed },
                  }),
                )
              }
            >
              {tx("Destroy everything")}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
