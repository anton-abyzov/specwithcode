/**
 * The servers Claude Code on one machine gets from its claude.ai account, read
 * only: Persi repeats what Claude Code reports, with its source and time.
 * They are added and removed at claude.ai, so there is no switch and no Remove.
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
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

/** One explicit check, shared by the group, configured servers and add review. */
export function useAccountConnectors(environmentId: EnvironmentId, connected = true) {
  const supported = useMcpAccountConnectorsSupported(environmentId);
  const allowed = useEnvironmentScope(environmentId, AuthSettingsWriteScope) && connected;
  const ask = useAtomCommand(mcpSignIn.accountConnectors, { reportFailure: false });
  // A change of machine or access invalidates even a late answer when the person
  // switches back. Listing contacts servers, so only a button starts a new read.
  const scope = useMemo(
    () => ({ environmentId, supported, allowed }),
    [environmentId, supported, allowed],
  );
  const [read, setRead] = useState<{
    readonly scope: typeof scope;
    readonly kind: "checking" | "read" | "failed";
    readonly result?: McpAccountConnectorsResult;
  }>();
  const asking = useRef(ask);
  useLayoutEffect(() => {
    asking.current = ask;
  }, [ask]);
  const check = useCallback(
    (fresh: boolean) => {
      if (!scope.supported || !scope.allowed) return;
      const pending = { scope, kind: "checking" } as const;
      setRead(pending);
      void asking
        .current({ environmentId: scope.environmentId, input: fresh ? { fresh: true } : {} })
        .then((done) => {
          setRead((latest) =>
            latest !== pending
              ? latest
              : done._tag === "Success"
                ? { scope, kind: "read", result: done.value }
                : { scope, kind: "failed" },
          );
        });
    },
    [scope],
  );
  const current = read?.scope === scope ? read : undefined;
  const result = current?.result ?? null;
  const kind = current?.kind ?? "idle";
  return useMemo(
    () => ({
      environmentId,
      supported,
      allowed,
      check,
      result,
      kind,
      matches: (endpointId: string | undefined) =>
        Boolean(
          endpointId &&
          result?.status === "read" &&
          result.connectors.some((entry) => entry.endpointId === endpointId),
        ),
    }),
    [environmentId, supported, allowed, check, result, kind],
  );
}

export type AccountCheck = ReturnType<typeof useAccountConnectors>;

export function ConnectorOverlap({ machine }: { readonly machine: string }) {
  const tx = useTx();
  return (
    <p
      role="status"
      className="text-sm text-info-foreground [overflow-wrap:anywhere]"
      data-testid="connector-overlap"
    >
      {tx("Claude Code on {machine} also has this from your claude.ai account.", { machine })}
    </p>
  );
}

export function AccountConnectors({
  account,
  machine,
  review = false,
  pending = false,
}: {
  readonly account: AccountCheck;
  readonly machine: string;
  readonly review?: boolean;
  readonly pending?: boolean;
}) {
  const tx = useTx();
  const { environmentId, supported, allowed, check, result, kind } = account;
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (name: string, command: string) =>
    void navigator.clipboard?.writeText(command).then(
      () => setCopied(name),
      () => setCopied(null),
    );

  const note = !supported
    ? tx("Update Persi on {machine} to see its claude.ai connectors.", { machine })
    : !allowed
      ? tx("Your sign-in cannot read the tools on {machine}.", { machine })
      : kind === "idle"
        ? tx("Checking asks Claude Code on {machine}, which contacts each of its servers.", {
            machine,
          })
        : kind === "checking"
          ? tx("Checking {machine}…", { machine })
          : kind === "failed" || result?.status === "unavailable"
            ? tx("Claude Code on {machine} did not answer.", { machine })
            : result?.status === "signed_out"
              ? tx("Claude Code on {machine} is not signed in to claude.ai.", { machine })
              : result?.connectors.length === 0
                ? tx("This claude.ai account has no connectors.")
                : null;

  const controls =
    supported && allowed ? (
      <Button
        size="sm"
        variant="outline"
        disabled={pending || kind === "checking"}
        onClick={() => check(kind !== "idle")}
      >
        {kind === "idle" ? tx("Check connectors") : tx("Check again")}
      </Button>
    ) : null;
  const notice = note ? (
    <p role="status" className="text-sm text-muted-foreground" data-testid="connectors-note">
      {note}
    </p>
  ) : null;
  if (review)
    return controls && result?.status !== "read" ? (
      <div className="flex flex-wrap items-center gap-2">
        {notice}
        {controls}
      </div>
    ) : null;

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
        {controls}
      </div>
      {notice}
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
              "Claude Code on {machine} gets these from the claude.ai account it is signed in to. Add or remove them in Claude's Settings > Connectors on claude.ai. Only Claude Code threads on {machine} use them; another machine can be signed in to another account.",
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
