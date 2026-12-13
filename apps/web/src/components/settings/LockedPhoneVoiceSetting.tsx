import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, VoiceStatus } from "@specweave-studio/contracts";
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";

import { useTx } from "../../i18n";
import { environmentSession } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { liveVoiceStatus, updateLiveVoicePreferences } from "../../studio/liveVoiceKeyCommands";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { canManageLiveVoice, useLocalVoiceMachine } from "./LiveVoiceKeySetting";
import { SettingsRow } from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";

// A transport or validation error may include its input. Only fixed errors reach the UI.
const quiet = { reportFailure: false, reportDefect: false };
const DESCRIPTION =
  "Lets your iPhone and paired Watch talk to Persi without unlocking. Anyone who can use Persi from your Lock Screen or Watch can ask about your work and request actions. Your usual approvals still need a tap. Applies to all your Macs.";

/**
 * The Mac switch for locked-phone voice. It writes only `lockedPhoneVoice`:
 * the 1719 sync stamps the cap, the session limit and this switch together, so
 * echoing a stale cap or limit would overwrite a newer one from another Mac.
 */
export function LockedPhoneVoiceSetting() {
  const machine = useLocalVoiceMachine();
  if (machine?.connection.phase === "connected") {
    return (
      <OwnerLockedPhoneVoice key={machine.environmentId} environmentId={machine.environmentId} />
    );
  }
  return <ElsewhereRow />;
}

function Row({ control, status }: { control?: ReactNode; status?: ReactNode }) {
  const tx = useTx();
  return (
    <SettingsRow
      {...searchableSetting("locked-phone-voice")}
      // A node, so the security note stays in view on a compact page.
      description={<>{tx(DESCRIPTION)}</>}
      status={status}
      control={control}
    />
  );
}

function ElsewhereRow() {
  const tx = useTx();
  return <Row status={<span>{tx("Change this in the desktop app on one of your Macs.")}</span>} />;
}

function OwnerLockedPhoneVoice({ environmentId }: { environmentId: EnvironmentId }) {
  const atom = environmentSession.sessionStateAtom(environmentId);
  const result = useAtomValue(atom);
  const registry = useContext(RegistryContext);
  if (result._tag !== "Success" || !canManageLiveVoice(result.value)) return <ElsewhereRow />;
  return (
    <LockedPhoneSwitch
      environmentId={environmentId}
      stillOwner={() => {
        const current = registry.get(atom);
        return current._tag === "Success" && canManageLiveVoice(current.value);
      }}
    />
  );
}

function LockedPhoneSwitch({
  environmentId,
  stillOwner,
}: {
  environmentId: EnvironmentId;
  stillOwner: () => boolean;
}) {
  const tx = useTx();
  const read = useAtomCommand(liveVoiceStatus, quiet);
  const update = useAtomCommand(updateLiveVoicePreferences, quiet);
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const title = searchableSetting("locked-phone-voice").title;

  useEffect(() => {
    let active = true;
    void read({ environmentId, input: {} }).then((result) => {
      if (!active) return;
      if (result._tag === "Success") setStatus(result.value);
      else setError("Could not read live voice settings on this machine.");
    });
    return () => {
      active = false;
    };
  }, [attempt, environmentId, read]);

  async function change(next: boolean) {
    if (!status || writing.current || !stillOwner()) return;
    writing.current = true;
    setBusy(true);
    try {
      const result = await update({ environmentId, input: { lockedPhoneVoice: next } });
      if (result._tag === "Success" && result.value.lockedPhoneVoice === next) {
        setStatus(result.value);
      } else {
        setStatus(null);
        setError("Could not confirm the change.");
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  if (error) {
    return (
      <Row
        status={
          <span role="alert" className="flex items-center gap-2">
            {tx(error)}
            <Button
              variant="outline"
              size="xs"
              onClick={() => {
                setError(null);
                setAttempt((n) => n + 1);
              }}
            >
              {tx("Check again")}
            </Button>
          </span>
        }
      />
    );
  }

  const broken = status?.unavailable === "live-unavailable";
  const line = !status
    ? tx("Reading live voice settings…")
    : broken
      ? tx("This machine cannot read the live voice budget.")
      : busy
        ? tx("Updating…")
        : status.lockedPhoneVoice
          ? tx("Next, turn on Talk while locked in Voice settings on your iPhone.")
          : tx(
              "Off. A locked iPhone or Watch cannot talk to Persi. Turning it off ends any locked session now.",
            );
  return (
    <Row
      status={<span role="status">{line}</span>}
      control={
        <Switch
          checked={status?.lockedPhoneVoice ?? false}
          disabled={!status || busy || broken}
          onCheckedChange={(next) => void change(next)}
          aria-label={tx(title)}
        />
      }
    />
  );
}
