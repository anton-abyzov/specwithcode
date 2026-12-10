/**
 * "Sign in to Claude Code" on a running cloud environment (1724). The VM has no
 * screen, so this window opens it through Persi Connect and runs Claude Code's
 * sign-in there: the page opens on this machine and the code is pasted back.
 * When the VM asks for this device's code, "Approve from" approves it from here.
 */
import { useAtomValue } from "@effect/atom-react";
import {
  RelayConnectionRegistration,
  RelayConnectionTarget,
} from "@specweave-studio/client-runtime/connection";
import { isAtomCommandInterrupted } from "@specweave-studio/client-runtime/state/runtime";
import { AuthProvidersManageScope, type EnvironmentId } from "@specweave-studio/contracts";
import { useState } from "react";

import { environmentCatalog } from "../../connection/catalog";
import { useTx } from "../../i18n";
import { useEnvironment } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { InlineDeviceApprovalCode } from "../devices/inlineApprovalCode";
import { Button } from "../ui/button";
import { ClaudeSignIn } from "./ClaudeSignIn";

export function CloudMachineSignIn({
  environmentId,
  label,
}: {
  /** The VM's own Persi Connect environment. */
  environmentId: EnvironmentId;
  label: string;
}) {
  const tx = useTx();
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const register = useAtomCommand(environmentCatalog.register, { reportFailure: false });
  const retry = useAtomCommand(environmentCatalog.retryNow, { reportFailure: false });
  const saved = useEnvironment(environmentId);

  const start = async () => {
    setOpen(true);
    setError(null);
    // A machine this app already opened keeps its own connection; ask it again now.
    if (saved !== null) {
      if (saved.connection.phase !== "connected") void retry(environmentId);
      return;
    }
    setOpening(true);
    const result = await register(
      new RelayConnectionRegistration({
        target: new RelayConnectionTarget({ environmentId, label }),
      }),
    );
    setOpening(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result))
      setError(
        tx("Could not open {label} through Persi Connect. Check that it is running, then retry.", {
          label,
        }),
      );
  };

  if (!open)
    return (
      <Button size="xs" variant="outline" data-cloud-claude-sign-in="" onClick={() => void start()}>
        {tx("Sign in to Claude Code")}
      </Button>
    );

  const code = saved?.connection.deviceApprovalCode;
  return (
    <div className="space-y-2 rounded-md border border-border p-2.5" data-cloud-claude-panel="">
      <div className="flex items-center justify-between gap-3">
        <p className="font-medium text-foreground">
          {tx("Sign in to Claude Code on {label}", { label })}
        </p>
        <Button size="xs" variant="outline" onClick={() => setOpen(false)}>
          {tx("Close")}
        </Button>
      </div>
      {error !== null ? (
        <div className="flex items-center gap-2">
          <p role="alert" className="text-destructive-foreground">
            {error}
          </p>
          <Button size="xs" variant="outline" onClick={() => void start()}>
            {tx("Retry")}
          </Button>
        </div>
      ) : code !== undefined ? (
        <InlineDeviceApprovalCode environmentId={environmentId} machine={label} code={code} />
      ) : !opening &&
        saved !== null &&
        (saved.connection.phase === "error" || saved.connection.phase === "unsupported") ? (
        // A connection that stopped for good says why, instead of "Opening…" forever.
        <div className="flex items-center gap-2" data-cloud-claude-failed="">
          <p role="alert" className="text-destructive-foreground">
            {saved.connection.error ?? tx(
                "Could not open {label} through Persi Connect. Check that it is online, then choose it again.",
                { label },
              )}
          </p>
          <Button size="xs" variant="outline" onClick={() => void start()}>
            {tx("Retry")}
          </Button>
        </div>
      ) : opening || saved === null || saved.connection.phase !== "connected" ? (
        <p role="status" className="text-muted-foreground">
          {tx("Opening {label} through Persi Connect…", { label })}
        </p>
      ) : (
        <ConnectedClaudeSignIn
          environmentId={environmentId}
          label={label}
          os={saved.serverConfig?.environment.platform.os}
        />
      )}
    </div>
  );
}

function ConnectedClaudeSignIn({
  environmentId,
  label,
  os,
}: {
  environmentId: EnvironmentId;
  label: string;
  os: Parameters<typeof ClaudeSignIn>[0]["os"];
}) {
  const tx = useTx();
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const claudes = (providers ?? []).filter((provider) => provider.driver === "claudeAgent");
  // The default instance signs in ~/.claude; another account keeps its own folder.
  const provider =
    claudes.find((candidate) => String(candidate.instanceId) === "claudeAgent") ?? claudes[0];
  // Without it the sign-in would only show its state, with nothing to press.
  if (!canManage)
    return (
      <p className="text-muted-foreground" data-cloud-claude-no-scope="">
        {tx("This connection cannot sign agents in on {label}.", { label })}
      </p>
    );
  if (provider === undefined)
    return (
      <p className="text-muted-foreground" data-cloud-claude-missing="">
        {providers === null || providers === undefined
          ? tx("Reading the agents on {label}…", { label })
          : tx("Claude Code is not set up on {label} yet.", { label })}
      </p>
    );
  return (
    <ClaudeSignIn
      environmentId={environmentId}
      environmentLabel={label}
      instanceId={provider.instanceId}
      provider={provider}
      os={os}
      command="claude auth login"
    />
  );
}
