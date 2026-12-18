import { RegistryContext } from "@effect/atom-react";
import {
  runAtomCommand,
  isAtomCommandInterrupted,
  createEnvironmentRpcCommand,
} from "@specweave-studio/client-runtime/state/runtime";
import {
  AuthFilesystemWriteScope,
  WS_METHODS,
  type EnvironmentId,
  type ShareBundleId,
  type ShareBundleDetail,
} from "@specweave-studio/contracts";
import { useContext, useState, useRef, useEffect, useEffectEvent } from "react";
import { connectionAtomRuntime } from "../../connection/runtime";
import { useTx } from "../../i18n";

import { useEnvironmentScope } from "../../state/session";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import { SenderNotice } from "./ImportBundleDialog";
import { unwrap, isPasscodeRefusal, receiveFailure } from "./sharingModel";

const receive = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "share:receiveLink",
  tag: WS_METHODS.shareBundlesReceiveLink,
});
export function ReceiveLinkDialog({
  environmentId,
  initialLink,
  onClose,
  refreshList,
  onView,
}: {
  environmentId: EnvironmentId;
  initialLink?: string;
  onClose: () => void;
  refreshList: () => void;
  onView: (id: ShareBundleId) => void;
}) {
  const tx = useTx();
  const write = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const registry = useContext(RegistryContext);
  const pendingCall = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pendingCall.current?.abort();
      pendingCall.current = null;
    },
    [],
  );
  function close() {
    if (pendingCall.current) {
      pendingCall.current.abort();
      setCancelling(true);
      return;
    }
    link.current = "";
    if (code.current) code.current.value = "";
    onClose();
  }
  const [cancelling, setCancelling] = useState(false);
  const [host, setHost] = useState("");
  const [detail, setDetail] = useState<ShareBundleDetail | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const busy = useRef(false),
    started = useRef(false);
  const link = useRef(initialLink ?? ""),
    field = useRef<HTMLInputElement>(null),
    code = useRef<HTMLInputElement>(null);
  async function submit(step: "look" | "fetch") {
    if (!write || busy.current || detail || (step === "fetch" && !host)) return;
    if (step === "look" && field.current && (!initialLink || field.current.value))
      link.current = field.current.value.trim();
    const passcode = code.current?.value ?? "";
    const controller = new AbortController();
    if (step === "fetch") pendingCall.current = controller;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const response = await runAtomCommand(
        registry,
        receive,
        {
          environmentId,
          input:
            step === "look"
              ? { step, link: link.current }
              : {
                  step,
                  link: link.current,
                  confirmedHost: host,
                  ...(passcode ? { passcode } : {}),
                },
        },
        { signal: controller.signal, reportFailure: false, reportDefect: false },
      );
      if (controller.signal.aborted && isAtomCommandInterrupted(response)) {
        setError(tx("Download stopped. If it had already finished, the bundle is in your list."));
        return;
      }
      const result = unwrap(response);
      if (step === "look" && "host" in result) setHost(result.host);
      else if (step === "fetch" && "manifest" in result) {
        link.current = "";
        if (code.current) code.current.value = "";
        setDetail(result);
      } else throw new Error();
    } catch (e) {
      // Keep retryable input only in the masked field, never in component state.
      if (code.current && isPasscodeRefusal(e)) code.current.value = "";
      setError(receiveFailure(e, tx));
    } finally {
      // A cancelled request may have committed before the interrupt arrived.
      if (step === "fetch") refreshList();
      pendingCall.current = null;
      busy.current = false;
      setCancelling(false);
      setPending(false);
    }
  }
  const look = useEffectEvent(() => void submit("look"));
  useEffect(() => {
    if (initialLink && write && !started.current) {
      started.current = true;
      look();
    }
  }, [initialLink, write]);
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{detail ? tx("Bundle imported") : tx("Receive from a link")}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4 text-sm">
            {detail ? (
              <>
                <bdi className="font-medium break-all">{detail.manifest.title}</bdi>
                <SenderNotice detail={detail} />
              </>
            ) : !write ? (
              <p>{tx("File access is required.")}</p>
            ) : host ? (
              <>
                <div className="rounded-lg border bg-muted/40 p-4">
                  <p className="text-muted-foreground">{tx("Download from")}</p>
                  <bdi dir="ltr" className="text-base font-semibold break-all">
                    {host}
                  </bdi>
                </div>
                <p>{tx("Only continue if you trust this host.")}</p>
                <label className="block font-medium">
                  {tx("Passcode for private links")}
                  <input
                    type="password"
                    autoComplete="off"
                    ref={code}
                    disabled={pending}
                    maxLength={512}
                    className="mt-2 block w-full rounded-md border bg-background px-3 py-2"
                  />
                </label>
              </>
            ) : (
              <>
                <p>{tx("Check the host before downloading anything.")}</p>
                <label className="block font-medium">
                  {tx("Paste a link that allows copies")}
                  <input
                    ref={field}
                    type="password"
                    autoComplete="off"
                    disabled={pending}
                    className="mt-2 block w-full rounded-md border bg-background px-3 py-2"
                  />
                </label>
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
          <Button variant="outline" disabled={cancelling} onClick={close}>
            {detail ? tx("Close") : tx("Cancel")}
          </Button>
          {detail ? (
            <Button
              onClick={() => {
                onClose();
                onView(detail.manifest.id);
              }}
            >
              {tx("Open bundle")}
            </Button>
          ) : (
            <Button
              disabled={!write || pending}
              onClick={() => void submit(host ? "fetch" : "look")}
            >
              {pending ? tx("Loading…") : host ? tx("Download bundle") : tx("Check host")}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
