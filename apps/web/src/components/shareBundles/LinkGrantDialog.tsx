import { AuthSettingsWriteScope } from "@specweave-studio/contracts";
import { useEnvironment } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { usePrimaryCloudLinkState } from "../../cloud/primaryCloudLinkState";
import { createEnvironmentRpcCommand } from "@specweave-studio/client-runtime/state/runtime";
import {
  WS_METHODS,
  type EnvironmentId,
  type ShareGrantInput,
  type ShareBundleId,
} from "@specweave-studio/contracts";
import { useLayoutEffect, useRef, useState } from "react";
import { connectionAtomRuntime } from "../../connection/runtime";
import { useTx } from "../../i18n";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import { unwrap } from "./sharingModel";
import { errors } from "./sharePreviewModel";

const grant = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "share:grant",
  tag: WS_METHODS.shareBundlesGrant,
});
export type LinkChannel = "private-link" | "public-link";
type Props = {
  environmentId: EnvironmentId;
  channel: LinkChannel;
  title: string;
  enabled: boolean;
  prepare: () => Promise<{ bundleId: ShareBundleId; rootHash: string }>;
  onClose: () => void;
  onCreated: () => void;
};
export function LinkGrantDialog({
  environmentId,
  channel,
  title,
  enabled,
  prepare,
  onClose,
  onCreated,
}: Props) {
  const tx = useTx();
  const [permission, setPermission] = useState<ShareGrantInput["permission"]>("view");
  const [expires, setExpires] = useState(604800);
  const [typed, setTyped] = useState("");
  const [pending, setPending] = useState(false),
    busy = useRef(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ url: string; passcode?: string } | null>(null);
  const [copied, setCopied] = useState("");
  const active = useRef(enabled);
  useLayoutEffect(() => {
    active.current = enabled;
    return () => {
      active.current = false;
    };
  }, [enabled]);
  const run = useAtomCommand(grant, { reportFailure: false, reportDefect: false });
  const isPublic = channel === "public-link";
  // Only the client can require the person to enter the title. The server
  // separately checks that confirmedTitle exactly matches the frozen title.
  const allowed = enabled && (!isPublic || (!!title && typed === title));
  async function create() {
    if (!allowed || busy.current || result) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const target = await prepare();
      if (!active.current) return;
      const value = unwrap(
        await run({
          environmentId,
          input: {
            ...target,
            channel,
            permission,
            expiresInSeconds: expires,
            ...(isPublic ? { confirmedTitle: typed } : {}),
          },
        }),
      );
      if (!value.url || (!isPublic && !value.passcode)) throw new Error();
      setResult({ url: value.url, ...(value.passcode ? { passcode: value.passcode } : {}) });
      onCreated();
    } catch (e) {
      const code = e && typeof e === "object" && "code" in e ? e.code : null;
      setError(
        code === "not-available"
          ? tx("Turn on Web links and connect this machine to Connect.")
          : code === "preview_mismatch"
            ? tx(errors.preview_mismatch)
            : tx(errors.failed),
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      setError("");
    } catch {
      setCopied("");
      setError(tx("Could not copy. Try again."));
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy.current) onClose();
      }}
    >
      <DialogPopup showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>
            {result ? tx("Link created") : isPublic ? tx("Public link") : tx("Private link")}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4 text-sm">
            <bdi className="block font-medium [overflow-wrap:anywhere]">{title}</bdi>
            {result ? (
              <>
                <p>
                  {result.passcode
                    ? tx("Copy the passcode before closing. Send it separately from the link.")
                    : tx("Anyone with the link can open it without a passcode.")}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => void copy(result.url, tx("Link copied"))}>
                    {tx("Copy link")}
                  </Button>
                  {result.passcode && (
                    <Button
                      variant="outline"
                      onClick={() => void copy(result.passcode!, tx("Passcode copied"))}
                    >
                      {tx("Copy passcode")}
                    </Button>
                  )}
                </div>
                <p role="status">{copied}</p>
              </>
            ) : (
              <>
                <p className="rounded-lg border bg-muted/40 p-3">
                  {isPublic
                    ? tx("Anyone with the link can open it without a passcode.")
                    : tx("Only people with the link and passcode can open it.")}
                </p>
                <fieldset disabled={pending} className="space-y-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="font-medium">
                      {tx("Access")}
                      <select
                        className="mt-2 block w-full rounded-md border bg-background p-2"
                        value={permission}
                        onChange={(e) => setPermission(e.target.value === "copy" ? "copy" : "view")}
                      >
                        <option value="view">{tx("View only")}</option>
                        <option value="copy">{tx("Allow copies")}</option>
                      </select>
                    </label>
                    <label className="font-medium">
                      {tx("Expires in")}
                      <select
                        className="mt-2 block w-full rounded-md border bg-background p-2"
                        value={expires}
                        onChange={(e) => setExpires(Number(e.target.value))}
                      >
                        {[
                          [3600, tx("1 hour")],
                          [86400, tx("1 day")],
                          [604800, tx("7 days")],
                          [2592000, tx("30 days")],
                          [7776000, tx("90 days")],
                        ].map(([n, label]) => (
                          <option key={n} value={n}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {permission === "copy" && (
                    <p className="text-muted-foreground">
                      {tx("Recipients can download the zip or open a copy in Persi.")}
                    </p>
                  )}
                  {isPublic && (
                    <label className="block font-medium">
                      {tx("Type the exact title to confirm")}
                      <input
                        autoComplete="off"
                        className="mt-2 block w-full rounded-md border bg-background px-3 py-2"
                        value={typed}
                        onChange={(e) => setTyped(e.target.value)}
                      />
                    </label>
                  )}
                </fieldset>
                {!enabled && (
                  <p role="alert">{tx("Turn on Web links and connect this machine to Connect.")}</p>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="text-destructive-foreground">
                {error}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button disabled={pending} variant="outline" onClick={onClose}>
            {result ? tx("Close") : tx("Cancel")}
          </Button>
          {!result && (
            <Button disabled={!allowed || pending} onClick={() => void create()}>
              {pending ? tx("Loading…") : tx("Create link")}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function LinkActions({
  environmentId,
  title,
  prepare,
  onCreated,
  disabled = false,
}: Pick<Props, "environmentId" | "title" | "prepare" | "onCreated"> & { disabled?: boolean }) {
  const tx = useTx();
  const [channel, setChannel] = useState<LinkChannel | null>(null);
  const environment = useEnvironment(environmentId);
  const cloud = usePrimaryCloudLinkState();
  const canGrant = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const linked =
    cloud.target?.environmentId === environmentId
      ? cloud.data?.linked && cloud.data.managedTunnelActive !== false
      : environment?.relayManaged;
  const setting = environment?.serverConfig?.settings.shareWebLinks === true;
  const enabled = !!(
    setting &&
    linked &&
    canGrant &&
    !disabled &&
    environment?.connection.phase === "connected"
  );
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={!enabled}
        onClick={() => setChannel("private-link")}
      >
        {tx("Private link")}
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={!enabled}
        onClick={() => setChannel("public-link")}
      >
        {tx("Public link")}
      </Button>
      {channel && (
        <LinkGrantDialog
          {...{ environmentId, title, channel, prepare, enabled, onCreated }}
          onClose={() => setChannel(null)}
        />
      )}
    </>
  );
}
