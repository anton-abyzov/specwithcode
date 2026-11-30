/**
 * Banked full resets that expire soon, on the Usage page: one row per reset
 * with its exact time and zone and a countdown, what Use reset does, a
 * suggested plan, and a confirmation that names the reset it spends. Only
 * the earliest reset has a button, so the banner cannot read as "use both".
 */
import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type ProviderConsumeResetCreditInput,
} from "@specweave-studio/contracts";
import { useEffect, useState } from "react";

import { readEnvironmentScope } from "../../../state/session";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../ui/alert-dialog";
import { Button } from "../../ui/button";
import { useResetCredit } from "../UsageLimits";
import type { ResetBannerModel } from "./resetBanner.logic";

export function ResetExpiryBannerView({
  label,
  model,
  confirmModel = model,
  busy = false,
  status = null,
  canUse = true,
  confirming,
  onConfirmingChange,
  onUse,
}: {
  readonly label: string;
  readonly model: ResetBannerModel;
  /** What the open confirmation names: frozen when it opened, so a minute tick cannot change it. */
  readonly confirmModel?: ResetBannerModel;
  readonly busy?: boolean;
  readonly status?: string | null;
  readonly canUse?: boolean;
  readonly confirming: boolean;
  readonly onConfirmingChange: (open: boolean) => void;
  readonly onUse: () => void;
}) {
  return (
    <section
      role="status"
      data-testid="reset-expiry-banner"
      className="mb-4 flex flex-col gap-3 rounded-lg border border-warning/40 bg-warning/8 p-4 text-sm"
    >
      <div className="flex flex-col gap-1">
        <p className="font-medium">
          {model.title} <span className="font-normal text-muted-foreground">· {label}</span>
        </p>
        <p className="text-muted-foreground">{model.explain}</p>
      </div>
      <ol className="flex flex-col divide-y divide-warning/20 rounded-md border border-warning/30 bg-background/60">
        {model.rows.map((row) => (
          <li
            key={row.creditId}
            data-testid="reset-expiry-row"
            className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
          >
            <span className="font-medium">Reset {row.ordinal}</span>
            <span className="tabular-nums">expires {row.when}</span>
            <span className="tabular-nums text-muted-foreground">{row.countdown}</span>
            <span className="ms-auto">
              {row.next ? (
                <Button
                  size="xs"
                  variant="outline"
                  data-testid="reset-expiry-use"
                  disabled={busy || !canUse}
                  onClick={() => onConfirmingChange(true)}
                >
                  {busy ? "Using…" : `Use reset ${row.ordinal}`}
                </Button>
              ) : (
                <span className="text-xs text-muted-foreground">Stays banked</span>
              )}
            </span>
          </li>
        ))}
      </ol>
      {model.laterNote ? <p className="text-muted-foreground">{model.laterNote}</p> : null}
      <p data-testid="reset-expiry-plan">{model.plan}</p>
      <p className="text-xs text-muted-foreground">
        Use reset always asks first. A reset is used without asking only if a limit rule is set to
        redeem resets.
      </p>
      {status ? <p className="text-foreground">{status}</p> : null}
      <AlertDialog open={confirming} onOpenChange={onConfirmingChange}>
        <AlertDialogPopup data-testid="reset-expiry-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmModel.confirm.title}</AlertDialogTitle>
            <AlertDialogDescription render={<div />} className="flex flex-col gap-2">
              <span>{confirmModel.confirm.spends}</span>
              <span>{confirmModel.confirm.limit}</span>
              <span>{confirmModel.confirm.banked}</span>
              <span>This cannot be undone.</span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>Cancel</AlertDialogClose>
            <Button disabled={!canUse} onClick={onUse} data-testid="reset-expiry-confirm-use">
              Use 1 reset
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </section>
  );
}

/** Re-reads the clock once a minute so the countdowns stay true. */
function useMinuteClock(start: number): number {
  const [now, setNow] = useState(() => Math.max(start, Date.now()));
  useEffect(() => {
    setNow(Math.max(start, Date.now()));
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [start]);
  return now;
}

export function ResetExpiryBanner({
  environmentId,
  input,
  label,
  now,
  model,
}: {
  readonly environmentId: EnvironmentId;
  /** Pinned to the earliest reset, the one row with a button. */
  readonly input: ProviderConsumeResetCreditInput;
  readonly label: string;
  readonly now: number;
  readonly model: (now: number) => ResetBannerModel | null;
}) {
  const clock = useMinuteClock(now);
  const current = model(clock);
  // The confirmation names one reset and spends exactly that one: it is frozen
  // when the dialog opens, and the dialog closes if that reset expires first.
  const [frozen, setFrozen] = useState<ResetBannerModel | null>(null);
  const target = (frozen ?? current)?.rows[0];
  const pinned = target && "creditId" in input ? { ...input, creditId: target.creditId } : input;
  const { canManageProviders, confirming, setConfirming, busy, status, redeem } = useResetCredit(
    environmentId,
    pinned,
  );
  const frozenExpired =
    confirming && frozen !== null && target !== undefined && target.expiresAt <= clock;
  useEffect(() => {
    if (!frozenExpired) return;
    setConfirming(false);
    setFrozen(null);
  }, [frozenExpired, setConfirming]);
  if (current === null && status === null && !busy) return null;
  if (current === null) return status ? <p className="mb-4 text-sm">{status}</p> : null;
  return (
    <ResetExpiryBannerView
      label={label}
      model={current}
      busy={busy}
      status={status}
      canUse={canManageProviders}
      confirming={confirming}
      confirmModel={frozen ?? current}
      onConfirmingChange={(open) => {
        const allowed = open && readEnvironmentScope(environmentId, AuthProvidersManageScope);
        setFrozen(allowed ? current : null);
        setConfirming(allowed);
      }}
      onUse={() => {
        setFrozen(null);
        // Between minute ticks the named reset may have just expired: send nothing then.
        if (target !== undefined && target.expiresAt <= Date.now()) {
          setConfirming(false);
          return;
        }
        // This render's input is pinned to the frozen reset.
        void redeem();
      }}
    />
  );
}
