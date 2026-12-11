import { useTx } from "../../i18n";
import { findErrorTraceId } from "@specweave-studio/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@specweave-studio/client-runtime/state/runtime";
import type { RelayPhoneRecord } from "@specweave-studio/contracts/relay";
import { useEffect, useState } from "react";

import { removeManagedRelayPhoneCommand, useManagedRelayPhones } from "~/cloud/managedRelayState";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";
import { teamRulesReachLock } from "~/teamRules/teamRulesView";
import { useTeamRules } from "~/teamRules/useTeamRules";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import {
  groupDetail,
  groupPhones,
  groupTitle,
  installDetail,
  installLabel,
  phoneDetail,
  phoneTitle,
  removedPhoneToast,
  removePhoneDialogCopy,
  visiblePhones,
  type PhoneGroup,
} from "./PhoneDevices.logic";
import { SettingsRow, TeamRulesLabel } from "./settingsLayout";

/**
 * The phones signed in to this Persi Connect account, each removable.
 * A removed phone is signed out and stays cut off until it signs in again.
 * Rows inside "Your phone", shown only while this window is signed in to Connect.
 * With no phone yet it draws nothing: the card's steps already say how to add one.
 * Installs on one phone (Persi and Persi Dev, or an earlier install) share one row,
 * with a line per install that removes only that install.
 */
export function PhoneDevicesSettings() {
  const tx = useTx();
  const phonesState = useManagedRelayPhones();
  const { summary: teamRules } = useTeamRules(usePrimaryEnvironmentId());
  const teamRulesLock = teamRulesReachLock(teamRules, "phones");
  const removePhone = useAtomCommand(removeManagedRelayPhoneCommand, { reportFailure: false });
  const [confirming, setConfirming] = useState<{
    readonly phone: RelayPhoneRecord;
    readonly group: PhoneGroup;
  } | null>(null);
  const [removingDeviceId, setRemovingDeviceId] = useState<string | null>(null);
  const [removed, setRemoved] = useState<{
    readonly accountId: string | null;
    readonly deviceIds: ReadonlySet<string>;
  }>({ accountId: null, deviceIds: new Set() });
  // "Last seen" labels move on while the page stays open.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  if (!phonesState.accountId) return null;
  const accountId = phonesState.accountId;
  const removedDeviceIds = removed.accountId === accountId ? removed.deviceIds : new Set<string>();
  const groups = groupPhones(visiblePhones(phonesState.data ?? [], removedDeviceIds));

  const handleRemove = async (phone: RelayPhoneRecord, group: PhoneGroup) => {
    if (removingDeviceId !== null) return;
    setRemovingDeviceId(phone.deviceId);
    const result = await removePhone({ accountId, deviceId: phone.deviceId });
    setRemovingDeviceId(null);

    if (result._tag === "Success") {
      setConfirming(null);
      setRemoved((current) => ({
        accountId,
        deviceIds: new Set([
          ...(current.accountId === accountId ? current.deviceIds : []),
          phone.deviceId,
        ]),
      }));
      phonesState.refresh();
      toastManager.add({ type: "success", ...removedPhoneToast(phone, result.value, group) });
      return;
    }
    if (isAtomCommandInterrupted(result)) return;

    const cause = squashAtomCommandFailure(result);
    const message = cause instanceof Error ? cause.message : "Could not remove the phone.";
    const traceId = findErrorTraceId(cause);
    console.error("[studio-connect] Could not remove phone", {
      deviceId: phone.deviceId,
      message,
      traceId,
    });
    toastManager.add({
      type: "error",
      title: "Could not remove phone",
      description: message,
      data: traceId
        ? {
            secondaryActionProps: {
              children: "Copy trace ID",
              onClick: () => void navigator.clipboard?.writeText(traceId),
            },
          }
        : undefined,
    });
  };

  const rows = (() => {
    if (phonesState.data === null) {
      return phonesState.error ? (
        <SettingsRow
          title="Could not load your phones"
          description="Try again in a moment."
          status={phonesState.error}
          control={
            <Button size="sm" variant="outline" onClick={phonesState.refresh}>
              {tx("Try again")}
            </Button>
          }
        />
      ) : null;
    }
    if (groups.length === 0) return null;
    const teamRulesStatus = teamRulesLock ? (
      // Remove only takes access away, so the rule leaves it available.
      <TeamRulesLabel>{teamRulesLock.setBy}</TeamRulesLabel>
    ) : undefined;
    const titleWithBadge = (title: string, current: boolean) => (
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate">{title}</span>
        {current ? (
          <Badge variant="secondary" size="sm">
            {tx("This phone")}
          </Badge>
        ) : null}
      </span>
    );
    return groups.map((group) => {
      const [only] = group.phones;
      if (group.phones.length === 1 && only) {
        return (
          <SettingsRow
            key={group.key}
            title={titleWithBadge(phoneTitle(only), only.current)}
            description={phoneDetail(only, nowMs)}
            status={teamRulesStatus}
            control={
              <Button
                size="sm"
                variant="outline"
                disabled={removingDeviceId !== null}
                onClick={() => setConfirming({ phone: only, group })}
              >
                {tx("Remove")}
              </Button>
            }
          />
        );
      }
      const title = groupTitle(group);
      return (
        <SettingsRow
          key={group.key}
          title={titleWithBadge(title, group.current)}
          description={groupDetail(group)}
          status={teamRulesStatus}
        >
          <ul
            data-phone-installs
            aria-label={tx("Apps on {phone}", { phone: title })}
            className="mt-2 mb-2 space-y-1 border-l border-border/60 pl-3"
          >
            {group.phones.map((phone) => (
              <li
                key={phone.deviceId}
                className="flex min-w-0 flex-wrap items-center justify-between gap-2"
              >
                <span className="min-w-0 text-xs text-muted-foreground">
                  {installDetail(phone, group, nowMs)}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={removingDeviceId !== null}
                  aria-label={tx("Remove {app} from {phone}", {
                    app: installLabel(phone, group),
                    phone: title,
                  })}
                  onClick={() => setConfirming({ phone, group })}
                >
                  {tx("Remove")}
                </Button>
              </li>
            ))}
          </ul>
        </SettingsRow>
      );
    });
  })();

  const dialogCopy = confirming ? removePhoneDialogCopy(confirming.phone, confirming.group) : null;
  const confirmLabel =
    dialogCopy?.confirm === "Remove app"
      ? tx("Remove app")
      : dialogCopy?.confirm === "Remove install"
        ? tx("Remove install")
        : tx("Remove phone");
  const pending = confirming !== null && removingDeviceId === confirming.phone.deviceId;

  return (
    <>
      {rows ? (
        <div
          data-phone-list
          className="border-t border-border/60 first:border-t-0 [&>*+*]:border-t [&>*+*]:border-border/50"
        >
          {rows}
        </div>
      ) : null}
      <AlertDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open && !pending) setConfirming(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{dialogCopy?.title}</AlertDialogTitle>
            <AlertDialogDescription>{dialogCopy?.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose disabled={pending} render={<Button variant="outline" />}>
              {tx("Cancel")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              disabled={pending}
              onClick={() => {
                if (confirming) void handleRemove(confirming.phone, confirming.group);
              }}
            >
              {pending ? <Spinner size="sm" /> : null}
              {pending ? tx("Removing…") : confirmLabel}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
