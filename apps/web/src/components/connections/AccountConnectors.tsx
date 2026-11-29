/**
 * The servers Claude Code on one machine gets from its claude.ai account, read
 * only: SpecWithCode repeats what Claude Code reports, with its source and time.
 * They are added and removed at claude.ai, so there is no switch and no Remove.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type McpAccountConnectorsResult,
} from "@specweave-studio/contracts";

import { useTx } from "../../i18n";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { mcpSignIn, useMcpAccountConnectorsSupported } from "../../studio/mcpSignIn";
import { Button } from "../ui/button";
import { connectorSignInCommand, connectorStateLabel } from "./accountConnectors.logic";

type Read =
  /** Nothing asked yet: the read contacts servers, so it waits for the person to ask. */
  | { readonly kind: "idle" }
  | { readonly kind: "checking" }
  | { readonly kind: "failed" }
  | {
      readonly kind: "read";
      /** The machine that answered: its rows are never shown under another machine's title. */
      readonly environmentId: EnvironmentId;
      readonly result: McpAccountConnectorsResult;
    };

export function AccountConnectors({
  environmentId,
  machine,
}: {
  readonly environmentId: EnvironmentId;
  readonly machine: string;
}) {
  const tx = useTx();
  const supported = useMcpAccountConnectorsSupported(environmentId);
  const allowed = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const ask = useAtomCommand(mcpSignIn.accountConnectors, { reportFailure: false });
  const [read, setRead] = useState<Read>({ kind: "idle" });
  const [copied, setCopied] = useState<string | null>(null);
  // Only the newest answer is shown: an older one may belong to another machine.
  const latest = useRef(0);

  // The command is read through a ref, so a new function for it never restarts the read.
  const asking = useRef(ask);
  asking.current = ask;

  const check = useCallback(
    (fresh: boolean) => {
      const mine = ++latest.current;
      setRead({ kind: "checking" });
      void asking.current({ environmentId, input: fresh ? { fresh: true } : {} }).then((done) => {
        if (mine !== latest.current) return;
        setRead(
          done._tag === "Success"
            ? { kind: "read", environmentId, result: done.value }
            : { kind: "failed" },
        );
      });
    },
    [environmentId],
  );
  // Listing makes Claude Code contact every server it has, so nothing is read on
  // page open: the person asks with the button. Another machine starts unasked again.
  useEffect(() => {
    setRead({ kind: "idle" });
    return () => {
      latest.current += 1;
    };
  }, [environmentId, supported, allowed]);

  const copy = (name: string, command: string) =>
    void navigator.clipboard?.writeText(command).then(
      () => setCopied(name),
      () => setCopied(null),
    );

  const result =
    supported && allowed && read.kind === "read" && read.environmentId === environmentId
      ? read.result
      : null;
  const note = !supported
    ? tx("Update SpecWithCode on {machine} to see its claude.ai connectors.", { machine })
    : !allowed
      ? tx("Your sign-in cannot read the tools on {machine}.", { machine })
      : read.kind === "idle"
        ? tx("Checking asks Claude Code on {machine}, which contacts each of its servers.", {
            machine,
          })
        : read.kind === "checking"
          ? tx("Checking {machine}…", { machine })
          : read.kind === "failed" || result?.status === "unavailable"
            ? tx("Claude Code on {machine} did not answer.", { machine })
            : result?.status === "signed_out"
              ? tx("Claude Code on {machine} is not signed in to claude.ai.", { machine })
              : result?.connectors.length === 0
                ? tx("This claude.ai account has no connectors.")
                : null;

  return (
    <section
      className="space-y-2 rounded-lg border border-border px-4 py-3"
      aria-labelledby={`account-connectors-${environmentId}`}
      data-testid="account-connectors"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-64">
          <h3 id={`account-connectors-${environmentId}`} className="text-sm font-medium">
            {tx("From your claude.ai account ({machine})", { machine })}
          </h3>
        </div>
        {supported && allowed ? (
          <Button
            size="sm"
            variant="outline"
            disabled={read.kind === "checking"}
            onClick={() => check(read.kind !== "idle")}
          >
            {read.kind === "idle" ? tx("Check connectors") : tx("Check again")}
          </Button>
        ) : null}
      </div>
      {note ? (
        <p role="status" className="text-sm text-muted-foreground" data-testid="connectors-note">
          {note}
        </p>
      ) : null}
      {result?.status === "read" && result.connectors.length > 0 ? (
        <details data-testid="connectors-list">
          <summary className="cursor-pointer py-1.5 text-sm">
            {tx("Connectors: {count}. Need sign-in: {waiting}.", {
              count: String(result.connectors.length),
              waiting: String(
                result.connectors.filter((connector) => connector.state === "needs_sign_in").length,
              ),
            })}
          </summary>
          <p className="text-xs text-muted-foreground">
            {tx(
              "Claude Code on {machine} gets these from the claude.ai account it is signed in to. Add or remove them at claude.ai > Settings > Connectors. Only Claude Code threads on {machine} use them; another machine can be signed in to another account.",
              { machine },
            )}
          </p>
          <ul className="divide-y divide-border/60">
            {result.connectors.map((connector) => {
              const command =
                connector.state === "needs_sign_in" ? connectorSignInCommand(connector.name) : null;
              return (
                <li
                  key={connector.name}
                  className="space-y-1.5 py-2"
                  data-testid="account-connector"
                  data-state={connector.state}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">
                      {connector.name}
                    </span>
                    <span className="text-xs font-medium">
                      {tx(connectorStateLabel(connector.state))}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    {connector.address}
                  </p>
                  {connector.state === "needs_sign_in" ? (
                    <div
                      className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm"
                      data-testid="connector-sign-in"
                    >
                      <span className="font-medium">{tx("Sign in once")}</span>
                      {command ? (
                        <>
                          <code className="rounded-sm bg-muted px-1.5 py-0.5 text-xs [overflow-wrap:anywhere]">
                            {command}
                          </code>
                          <Button
                            size="sm"
                            variant="outline"
                            aria-label={tx("Copy command: {name}", { name: connector.name })}
                            onClick={() => copy(connector.name, command)}
                          >
                            {copied === connector.name ? tx("Copied") : tx("Copy")}
                          </Button>
                          <span className="text-xs text-muted-foreground">
                            {tx("Run it in a terminal on {machine}", { machine })}
                          </span>
                        </>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          {tx("Sign in from Claude Code on {machine}: /mcp", { machine })}
                        </span>
                      )}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-muted-foreground" data-testid="connectors-source">
            {tx("As reported by Claude Code on {machine}, {time}", {
              machine,
              time: new Date(result.checkedAt).toLocaleString(undefined, {
                dateStyle: "long",
                timeStyle: "short",
              }),
            })}
          </p>
        </details>
      ) : null}
    </section>
  );
}
