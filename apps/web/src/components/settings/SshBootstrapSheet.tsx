import type {
  CloudEnvironmentsSnapshot,
  EnvironmentId,
  SshBootstrapInput,
  SshBootstrapPlan,
  SshHost,
} from "@specweave-studio/contracts";
import * as Cause from "effect/Cause";
import { useState } from "react";

import { useTx } from "../../i18n";
import { isSshHostMoving, sshHostStateText } from "../../cloud/sshBootstrap.logic";
import { cloudEnvironments } from "../../state/cloudEnvironments";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { CodeLine, LinuxApiKeyStep } from "./LinuxApiKeyStep";

const fieldClass =
  "h-8 min-w-0 rounded-md border border-input bg-background px-2 text-sm text-foreground disabled:opacity-50";

type CommandResult = { readonly _tag: "Success" | "Failure"; readonly cause?: unknown };
const failureText = (result: CommandResult): string | null =>
  result._tag === "Failure" ? String(Cause.squash(result.cause as Cause.Cause<unknown>)) : null;

/** A port the server takes: empty (left to `~/.ssh/config`) or a whole number 1-65535. */
export const sshPortValid = (text: string): boolean => {
  const trimmed = text.trim();
  if (trimmed === "") return true;
  const port = Number(trimmed);
  return /^\d+$/.test(trimmed) && port >= 1 && port <= 65535;
};

/** The form as the server reads it; an empty user or port is left to `~/.ssh/config`. */
export const sshInputOf = (form: {
  host: string;
  user: string;
  port: string;
  label: string;
}): SshBootstrapInput => {
  const port = Number(form.port.trim());
  return {
    host: form.host.trim(),
    label: form.label.trim() || form.host.trim(),
    ...(form.user.trim() === "" ? {} : { user: form.user.trim() }),
    ...(form.port.trim() === "" || !Number.isInteger(port) ? {} : { port }),
  };
};

/**
 * Add a machine > Connect via SSH (1647). The person reads the plan (the ssh command,
 * each step and the whole script) before anything runs; Run then sets the host up over
 * their own SSH key in the background. No password is asked for or kept, and Allow
 * workers stays off until they turn it on in Settings > Machines.
 */
export function SshBootstrapSheet({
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
  const sshPlan = useAtomCommand(cloudEnvironments.sshPlan, { reportFailure: false });
  const sshRun = useAtomCommand(cloudEnvironments.sshRun, { reportFailure: false });
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ host: "", user: "root", port: "", label: "" });
  const [plan, setPlan] = useState<{ key: string; plan: SshBootstrapPlan } | null>(null);
  const [busy, setBusy] = useState(false);
  const input = sshInputOf(form);
  const portValid = sshPortValid(form.port);
  // The typed port is part of the key, so a port the server would not take hides the plan.
  const key = JSON.stringify({ input, port: form.port.trim() });
  // A plan is for the exact host it was made for: any edit hides it and Run with it.
  const shown = plan !== null && plan.key === key ? plan.plan : null;
  const hosts = snapshot.sshHosts ?? [];
  const edit = (field: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [field]: event.target.value }));

  return (
    <div className="space-y-2" data-ssh-bootstrap="">
      <div className={`flex items-center gap-3 ${open ? "justify-between" : "justify-end"}`}>
        {/* The row above says this already; the closed sheet is only its button (1710). */}
        {open ? (
          <p className="text-muted-foreground">
            {tx(
              "A Linux server you reach over SSH: the app installs SpecWithCode there with your own key and adds it to your fleet.",
            )}
          </p>
        ) : null}
        <Button
          size="xs"
          variant="outline"
          disabled={!canWrite}
          data-ssh-open=""
          onClick={() => setOpen((value) => !value)}
        >
          {tx("Connect via SSH")}
        </Button>
      </div>
      {hosts.map((host) => (
        <SshHostCard
          key={host.id}
          environmentId={environmentId}
          host={host}
          canWrite={canWrite}
          onDone={onDone}
        />
      ))}
      {open ? (
        <div className="space-y-2 rounded-md border border-border p-2.5" data-ssh-form="">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <input
              aria-label={tx("Host")}
              placeholder={tx("Host, address or ~/.ssh/config alias")}
              className={`${fieldClass} col-span-2`}
              autoComplete="off"
              spellCheck={false}
              value={form.host}
              disabled={busy}
              onChange={edit("host")}
            />
            <input
              aria-label={tx("User")}
              placeholder={tx("User")}
              className={fieldClass}
              autoComplete="off"
              spellCheck={false}
              value={form.user}
              disabled={busy}
              onChange={edit("user")}
            />
            <input
              aria-label={tx("Port")}
              placeholder="22"
              inputMode="numeric"
              className={fieldClass}
              value={form.port}
              disabled={busy}
              onChange={edit("port")}
            />
            <input
              aria-label={tx("Machine name")}
              placeholder={tx("Machine name")}
              className={`${fieldClass} col-span-2 sm:col-span-4`}
              value={form.label}
              disabled={busy}
              onChange={edit("label")}
            />
          </div>
          {portValid ? null : (
            <p role="alert" className="text-destructive-foreground" data-ssh-port-invalid="">
              {tx("Give a port between 1 and 65535, or leave it empty.")}
            </p>
          )}
          <p className="text-muted-foreground">
            {tx(
              "There is no password field: your SSH key, agent or ~/.ssh/config signs in. Connect once in Terminal first if the host's key is new to this machine.",
            )}
          </p>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!canWrite || busy || input.host === "" || !portValid}
              data-ssh-preview=""
              onClick={async () => {
                setBusy(true);
                const result = await sshPlan({ environmentId, input });
                setBusy(false);
                if (result._tag === "Success")
                  setPlan({ key, plan: result.value as SshBootstrapPlan });
                onDone(failureText(result));
              }}
            >
              {tx("Preview plan")}
            </Button>
            <Button
              size="sm"
              disabled={!canWrite || busy || shown === null || !portValid}
              data-ssh-run=""
              onClick={async () => {
                setBusy(true);
                const result = await sshRun({ environmentId, input });
                setBusy(false);
                if (result._tag === "Success") {
                  setPlan(null);
                  setOpen(false);
                  setForm({ host: "", user: "root", port: "", label: "" });
                }
                onDone(failureText(result));
              }}
            >
              {busy ? tx("Starting…") : tx("Run")}
            </Button>
          </div>
          {shown === null ? null : <SshPlanView plan={shown} />}
        </div>
      ) : null}
    </div>
  );
}

function SshPlanView({ plan }: { plan: SshBootstrapPlan }) {
  const tx = useTx();
  return (
    <div className="space-y-2" data-ssh-plan="">
      <p className="text-foreground">
        {tx("This machine runs, with SpecWithCode {version}:", { version: plan.version })}
      </p>
      <CodeLine value={plan.sshCommand.join(" ")} label={tx("SSH command")} />
      <ol className="list-decimal space-y-1 ps-4 text-muted-foreground">
        {plan.steps.map((step) => (
          <li key={step.title} data-ssh-step="">
            <span className="text-foreground">{step.title}</span>
            <code className="block font-mono text-xs break-all">{step.command}</code>
          </li>
        ))}
      </ol>
      <ul className="list-disc space-y-1 ps-4 text-muted-foreground">
        {plan.notes.map((note) => (
          <li key={note} data-ssh-note="">
            {note}
          </li>
        ))}
      </ul>
      <details>
        <summary className="cursor-pointer text-muted-foreground">
          {tx("The whole script (sent over standard input; the code is made when you run it)")}
        </summary>
        <pre
          className="mt-1 max-h-64 overflow-auto rounded-md bg-muted p-2 font-mono text-xs text-foreground"
          data-ssh-script=""
        >
          {plan.script}
        </pre>
      </details>
    </div>
  );
}

function SshHostCard({
  environmentId,
  host,
  canWrite,
  onDone,
}: {
  environmentId: EnvironmentId;
  host: SshHost;
  canWrite: boolean;
  onDone: (message: string | null) => void;
}) {
  const tx = useTx();
  const sshRemove = useAtomCommand(cloudEnvironments.sshRemove, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  return (
    <div
      className="space-y-1.5 rounded-md border border-border p-2.5"
      data-ssh-host={host.id}
      data-ssh-state={host.state}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 truncate font-medium text-foreground">
          {host.label}{" "}
          <span className="text-muted-foreground">
            · {host.destination} · {tx(sshHostStateText(host.state))}
            {isSshHostMoving(host.state) ? "…" : ""}
          </span>
        </p>
        <Button
          size="xs"
          variant="outline"
          disabled={!canWrite || busy}
          data-ssh-remove=""
          onClick={async () => {
            setBusy(true);
            const result = await sshRemove({ environmentId, input: { id: host.id } });
            setBusy(false);
            onDone(failureText(result));
          }}
        >
          {tx("Remove")}
        </Button>
      </div>
      {host.detail === null ? null : <p className="text-muted-foreground">{host.detail}</p>}
      {host.logTail === undefined || host.logTail === "" ? null : (
        <details>
          <summary className="cursor-pointer text-muted-foreground">{tx("Output")}</summary>
          <pre
            className="mt-1 max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-xs text-foreground"
            data-ssh-log=""
          >
            {host.logTail}
          </pre>
        </details>
      )}
      {host.state === "running" ? (
        <LinuxApiKeyStep machineLabel={host.label} destination={host.destination} />
      ) : null}
    </div>
  );
}
