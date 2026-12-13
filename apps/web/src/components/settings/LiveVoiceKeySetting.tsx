import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  type AuthSessionState,
  type EnvironmentId,
  VoiceSetLiveKeyInput,
  type VoiceStatus,
  sessionGrantsScope,
} from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";
import { useContext, useEffect, useRef, useState } from "react";

import { isThisMachineTarget } from "../../connection/desktopLocal";
import { isElectron } from "../../env";
import { useTx } from "../../i18n";
import { usePrimaryEnvironment } from "../../state/environments";
import { environmentSession } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  liveVoiceStatus,
  removeLiveVoiceKey,
  saveLiveVoiceKey,
} from "../../studio/liveVoiceKeyCommands";
import { Button, InlineButton } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { SettingsRow } from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";

const validKey = Schema.is(VoiceSetLiveKeyInput);
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
// A transport or validation error may include its input. Only fixed errors reach the UI.
const quiet = { reportFailure: false, reportDefect: false };

/** The owner gate shared by the voice rows that change this machine's voice settings. */
export function canManageLiveVoice(session: AuthSessionState | null) {
  return (
    session?.machineOwner === true &&
    sessionGrantsScope(session, AuthSettingsWriteScope) &&
    sessionGrantsScope(session, AuthOrchestrationReadScope)
  );
}

/** The primary machine when this desktop window runs on it, else null. */
export function useLocalVoiceMachine() {
  const machine = usePrimaryEnvironment();
  const local =
    isElectron &&
    machine?.entry.target._tag === "PrimaryConnectionTarget" &&
    isThisMachineTarget(machine.entry);
  return local ? machine : null;
}

export function LiveVoiceKeySetting() {
  const tx = useTx();
  const machine = useLocalVoiceMachine();
  return (
    <SettingsRow {...searchableSetting("live-voice-key")}>
      <div className="grid gap-2 pb-2 text-xs leading-relaxed">
        <p>
          {tx(
            "Built-in speech is the default. It has no voice charge and needs no API key. Your agent account handles Persi’s answers.",
          )}
        </p>
        <p className="text-muted-foreground">
          {tx(
            "Optional GPT-Live sends audio to OpenAI. OpenAI bills your API account separately from your ChatGPT or coding agent subscription.",
          )}
        </p>
        {machine?.connection.phase === "connected" ? (
          <OwnerKeySetting key={machine.environmentId} environmentId={machine.environmentId} />
        ) : (
          <p>{tx("Manage the key in the desktop app on the machine that runs Persi.")}</p>
        )}
      </div>
    </SettingsRow>
  );
}

function OwnerKeySetting({ environmentId }: { environmentId: EnvironmentId }) {
  const tx = useTx();
  const atom = environmentSession.sessionStateAtom(environmentId);
  const result = useAtomValue(atom);
  const registry = useContext(RegistryContext);
  if (result._tag !== "Success" || !canManageLiveVoice(result.value)) {
    return <p>{tx("The machine owner can manage the live voice key here.")}</p>;
  }
  return (
    <KeyControls
      environmentId={environmentId}
      stillOwner={() => {
        const current = registry.get(atom);
        return current._tag === "Success" && canManageLiveVoice(current.value);
      }}
    />
  );
}

function KeyControls({
  environmentId,
  stillOwner,
}: {
  environmentId: EnvironmentId;
  stillOwner: () => boolean;
}) {
  const tx = useTx();
  const read = useAtomCommand(liveVoiceStatus, quiet);
  const save = useAtomCommand(saveLiveVoiceKey, quiet);
  const remove = useAtomCommand(removeLiveVoiceKey, quiet);
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [mode, setMode] = useState<"idle" | "edit" | "remove">("idle");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);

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

  function cancel() {
    setDraft("");
    setMode("idle");
  }

  async function submit() {
    if (!status || writing.current || !stillOwner()) return;
    const key = draft.trim();
    if (mode !== "remove" && (mode !== "edit" || !validKey({ key }))) return;
    writing.current = true;
    setBusy(true);
    cancel();
    try {
      const removing = mode === "remove";
      const result = removing
        ? await remove({ environmentId, input: {} })
        : await save({ environmentId, input: { key } });
      if (result._tag === "Success" && result.value.liveKeySaved === !removing) {
        setStatus(result.value);
      } else {
        setStatus(null);
        setError(
          removing ? "Could not confirm key removal." : "Could not confirm the key was saved.",
        );
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  if (error)
    return (
      <div role="alert" className="flex items-center gap-2">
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
      </div>
    );
  if (!status) return <p role="status">{tx("Reading live voice settings…")}</p>;

  return (
    <>
      <p role="status" className="font-medium">
        {busy
          ? tx("Updating key…")
          : status.liveKeySaved
            ? tx("Key saved on this machine")
            : tx("No key saved on this machine")}
      </p>
      {status.unavailable === "live-unavailable" ? (
        <p>{tx("This machine cannot read the live voice budget.")}</p>
      ) : (
        <p className="text-muted-foreground">
          {tx("{spent} of {cap} used this month · {minutes} min per session", {
            spent: usd.format(status.monthlySpentUsd),
            cap: usd.format(status.monthlyCapUsd),
            minutes: String(status.sessionLimitMinutes),
          })}
        </p>
      )}
      {status.monthlySpentUsd >= status.monthlyCapUsd &&
      status.unavailable !== "live-unavailable" ? (
        <p>{tx("Monthly limit reached. Built-in speech is available.")}</p>
      ) : null}
      {status.unavailable === "team-rules" ? (
        <p>{tx("Your team’s rules disable GPT-Live.")}</p>
      ) : null}
      {status.liveKeySaved && status.unavailable?.startsWith("percy-") ? (
        <p>
          {status.percy === "off"
            ? tx("Turn on Persi on this machine to use GPT-Live.")
            : tx("Open Persi on this machine to use GPT-Live.")}
        </p>
      ) : null}
      {status.liveKeySaved &&
      status.liveAvailable &&
      status.monthlySpentUsd < status.monthlyCapUsd ? (
        <p>{tx("To use this key, choose GPT-Live in Voice settings on your iPhone.")}</p>
      ) : null}
      {mode === "edit" ? (
        <form
          className="grid max-w-md gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Label htmlFor="live-voice-api-key">{tx("OpenAI API key")}</Label>
          <Input
            id="live-voice-api-key"
            type="password"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          {draft.trim() && !validKey({ key: draft.trim() }) ? (
            <p>{tx("Paste the complete API key from OpenAI.")}</p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="xs" disabled={!validKey({ key: draft.trim() })}>
              {tx("Save key")}
            </Button>
            <Button type="button" size="xs" variant="outline" onClick={cancel}>
              {tx("Cancel")}
            </Button>
            <InlineButton
              render={
                <a
                  href="https://platform.openai.com/api-keys"
                  target="_blank"
                  rel="noopener noreferrer"
                />
              }
            >
              {tx("Get an OpenAI API key")}
            </InlineButton>
          </div>
        </form>
      ) : mode === "remove" ? (
        <div className="flex flex-wrap items-center gap-2">
          {tx("Remove this machine’s live voice key?")}
          <Button size="xs" variant="destructive" onClick={() => void submit()}>
            {tx("Confirm removal")}
          </Button>
          <Button size="xs" variant="outline" onClick={cancel}>
            {tx("Cancel")}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="xs" variant="outline" disabled={busy} onClick={() => setMode("edit")}>
            {status.liveKeySaved ? tx("Replace key") : tx("Add key")}
          </Button>
          {status.liveKeySaved ? (
            <Button size="xs" variant="outline" disabled={busy} onClick={() => setMode("remove")}>
              {tx("Remove key")}
            </Button>
          ) : null}
        </div>
      )}
    </>
  );
}
