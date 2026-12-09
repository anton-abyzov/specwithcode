import { useState } from "react";

import { useTx } from "../../i18n";
import {
  CLAUDE_KEY_HELPER_STEPS,
  LINUX_DATACENTER_WARNING,
  LINUX_KEY_PATH,
  keyOverSshCommand,
  keyTransferPrompt,
} from "../../cloud/sshBootstrap.logic";
import { Button } from "../ui/button";

/**
 * The first step for a Linux machine the app set up over SSH or in a cloud account
 * (1647): API keys, not subscription sign-ins, with the datacenter warning from
 * docs/user/linux-worker.md. The key travels sealed with studio_file_transfer and
 * lands readable only by the worker user; nothing here signs anything in.
 */
export function LinuxApiKeyStep({
  machineLabel,
  destination,
}: {
  machineLabel: string;
  /** `user@host:port` when the machine was set up over SSH. */
  destination: string | null;
}) {
  const tx = useTx();
  return (
    <div className="space-y-2 rounded-md border border-border p-2.5" data-linux-api-key-step="">
      <p className="font-medium text-foreground">{tx("Next: give the agents API keys")}</p>
      <p className="text-warning-foreground" data-linux-datacenter-warning="">
        {tx(LINUX_DATACENTER_WARNING)}
      </p>
      <ol className="list-decimal space-y-2 ps-4 text-muted-foreground">
        <li>
          {tx(
            "Turn on Allow workers for {machine} in Settings > Machines, then ask an agent here to send the key. It travels encrypted, asks you to approve it, and lands readable only by the worker user:",
            { machine: machineLabel },
          )}
          <CodeLine value={keyTransferPrompt(machineLabel)} label={tx("Message for an agent")} />
          {destination === null ? null : (
            <>
              {tx(
                "Or type it at a hidden prompt over SSH (umask 077). Copy the key only after this command is waiting:",
              )}
              <CodeLine value={keyOverSshCommand(destination)} label={tx("SSH command")} />
            </>
          )}
        </li>
        <li>
          {tx("Then let Claude Code read {path} on the host, so nothing is signed in:", {
            path: LINUX_KEY_PATH,
          })}
          <CodeLine value={CLAUDE_KEY_HELPER_STEPS} label={tx("Commands on the host")} />
        </li>
      </ol>
      <p className="text-muted-foreground">
        {tx(
          "Never paste a key into a chat. Steps for Codex and workspace keys: docs/user/linux-worker.md.",
        )}
      </p>
    </div>
  );
}

export function CodeLine({ value, label }: { value: string; label: string }) {
  const tx = useTx();
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-1 flex min-w-0 items-start gap-1.5">
      <pre
        aria-label={label}
        className="min-w-0 flex-1 overflow-x-auto rounded-md bg-muted px-2 py-1 font-mono text-xs whitespace-pre-wrap break-all text-foreground select-all"
      >
        {value}
      </pre>
      <Button
        size="xs"
        variant="outline"
        data-code-copy=""
        onClick={() => {
          void navigator.clipboard?.writeText(value).then(() => setCopied(true));
        }}
      >
        {copied ? tx("Copied") : tx("Copy")}
      </Button>
    </div>
  );
}
