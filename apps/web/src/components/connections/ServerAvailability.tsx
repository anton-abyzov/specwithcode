import { useState } from "react";
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthTerminalOperateScope,
  type EnvironmentId,
  type NativeConnectionChange,
} from "@specweave-studio/contracts";
import { useTx } from "../../i18n";
import { useEnvironment } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { projectWorkspace } from "../../studio/projectWorkspace";
import { Button } from "../ui/button";

export interface Availability {
  readonly copilotDisabled?: boolean | undefined;
  readonly geminiTrust?: "untrusted" | "conditional" | undefined;
}

export function ServerAvailability({
  machine,
  copilotDisabled,
  geminiTrust,
  target,
}: Availability & {
  readonly machine: string;
  readonly target?:
    | {
        readonly environmentId: EnvironmentId;
        readonly connectionId: string;
        readonly onChanged: () => void;
        readonly busy: boolean;
      }
    | undefined;
}) {
  const tx = useTx();
  return (
    <>
      {copilotDisabled ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-warning-foreground">
          {tx("Copilot CLI has disabled this server on {machine}.", { machine })}
          {target ? (
            <EnableCopilot key={target.environmentId + target.connectionId} {...target} />
          ) : null}
        </div>
      ) : null}
      {geminiTrust ? (
        <p className="text-xs text-muted-foreground">
          {geminiTrust === "untrusted"
            ? tx("Gemini CLI hides MCP servers in this untrusted folder on {machine}.", { machine })
            : tx("Gemini CLI hides MCP servers in untrusted folders on {machine}.", { machine })}
        </p>
      ) : null}
    </>
  );
}

function EnableCopilot({
  environmentId,
  connectionId,
  onChanged,
  busy,
}: {
  readonly environmentId: EnvironmentId;
  readonly connectionId: string;
  readonly onChanged: () => void;
  readonly busy: boolean;
}) {
  const tx = useTx();
  const read = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const write = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const operate = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const connected = useEnvironment(environmentId)?.connection.phase === "connected";
  const apply = useAtomCommand(projectWorkspace.nativeConnectionApply);
  const [preview, setPreview] = useState<NativeConnectionChange | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!read || !write || !operate || !connected) return null;
  async function enable() {
    if (busy || pending) return;
    setPending(true);
    setFailed(false);
    try {
      const result = await apply({
        environmentId,
        input: {
          action: "enable",
          connectionId,
          ...(preview?.review ? { review: preview.review } : { preview: true }),
        },
      });
      if (result._tag === "Success") {
        const change = result.value.change;
        if (change?.preview && change.review) {
          setPreview(change);
          return;
        }
        if (preview && change?.preview === false) {
          setPreview(null);
          onChanged();
          return;
        }
      }
      setPreview(null);
      setFailed(true);
    } catch {
      setPreview(null);
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      {failed ? (
        <span role="alert">{tx("Could not enable this server in Copilot CLI.")}</span>
      ) : null}
      {preview ? <code className="break-all">{preview.files[0]?.lines[0]}</code> : null}
      <Button size="xs" variant="outline" disabled={busy || pending} onClick={() => void enable()}>
        {preview ? tx("Save") : tx("Enable")}
      </Button>
      {preview ? (
        <Button size="xs" variant="ghost" disabled={pending} onClick={() => setPreview(null)}>
          {tx("Cancel")}
        </Button>
      ) : null}
    </>
  );
}
