import type { EnvironmentId, ShareBundleDetail, ShareBundleId } from "@specweave-studio/contracts";
import { useRef, useState } from "react";
import { useTx } from "../../i18n";
import { isLocalEnvironmentDisabled } from "../../localEnvironment";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { shareBundles } from "../../studio/shareBundles";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import { canImport, fingerprint, unwrap } from "./sharingModel";

export function SenderNotice({ detail }: { detail: ShareBundleDetail }) {
  const tx = useTx();
  if (detail.local.origin !== "received") return null;
  return (
    <div className="space-y-1 text-sm">
      {detail.senderKeyChanged && (
        <p role="alert" className="font-medium text-destructive-foreground">
          {tx("The sender’s key changed. This bundle is separate from the previous one.")}
        </p>
      )}
      <p className="font-mono break-all">
        <bdi>{tx("From key {key}", { key: fingerprint(detail.local.signerFingerprint) })}</bdi>
      </p>
      <p className="text-muted-foreground">
        {tx(
          "Compare this key with the sender to identify the sending machine. It does not prove who sent the files.",
        )}
      </p>
    </div>
  );
}

export function ImportBundleDialog({
  environmentId,
  onImported,
  onView,
}: {
  environmentId: EnvironmentId;
  onImported: () => void;
  onView: (id: ShareBundleId) => void;
}) {
  const tx = useTx();
  const primary = usePrimaryEnvironmentId();
  const input = useRef<HTMLInputElement>(null);
  const run = useAtomCommand(shareBundles.importZip, { reportFailure: false });
  const [result, setResult] = useState<ShareBundleDetail | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const available = () => canImport(environmentId, primary, isLocalEnvironmentDisabled());
  if (!available()) return null;
  async function pick(file: File) {
    if (!available() || pending) return;
    setPending(true);
    setFailed(false);
    try {
      const path = window.desktopBridge?.getPathForFile?.(file);
      if (!path || !path.toLowerCase().endsWith(".zip")) throw new Error();
      const detail = unwrap(await run({ environmentId, input: { path } }));
      setResult(detail);
      onImported();
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept=".zip"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (file) void pick(file);
        }}
      />
      <Button disabled={pending} onClick={() => input.current?.click()}>
        {pending ? tx("Checking archive…") : tx("Import zip")}
      </Button>
      {failed && (
        <p role="alert">{tx("Could not import this zip. Choose a signed Persi bundle.")}</p>
      )}
      {result && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setResult(null);
          }}
        >
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>{tx("Bundle imported")}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <h3 className="mb-3 font-medium break-words">
                <bdi>{result.manifest.title}</bdi>
              </h3>
              <SenderNotice detail={result} />
            </DialogPanel>
            <DialogFooter>
              <Button variant="outline" onClick={() => setResult(null)}>
                {tx("Close")}
              </Button>
              <Button onClick={() => onView(result.manifest.id)}>{tx("Open bundle")}</Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      )}
    </>
  );
}
