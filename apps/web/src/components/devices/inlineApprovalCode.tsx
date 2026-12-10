/**
 * The code a waiting device shows inside a join or first-run card (1327).
 * Light on imports, so the cards and their tests do not load the hosts. The
 * one exception is the "Approve from" button for a fleet machine (1724).
 */
import type { EnvironmentId } from "@specweave-studio/contracts";
import { CheckIcon, CopyIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { useTx } from "../../i18n";
import { Button } from "../ui/button";
import { ApproveFromFleetMachine } from "./ApproveFromFleetMachine";
import { useOwnDeviceShortId } from "./ownDeviceId";

/** Copies one code; says so for a moment. */
export function CopyCodeButton({ code }: { code: string }) {
  const tx = useTx();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <Button size="sm" variant="outline" onClick={() => void copy()}>
      {copied ? <CheckIcon /> : <CopyIcon />}
      {copied ? tx("Copied") : tx("Copy")}
    </Button>
  );
}

/**
 * Which device this is, by the four characters the machine shows beside it
 * (1406), so the owner picks the right row among devices of one name.
 */
export function OwnDeviceIdLine({ deviceId }: { deviceId: string | null | undefined }) {
  const tx = useTx();
  if (!deviceId) return null;
  return (
    <p className="mt-2 text-xs text-muted-foreground" data-own-device-id={deviceId}>
      {tx("This device's ID is {id}. The machine shows the same ID next to it.", { id: deviceId })}
    </p>
  );
}

/**
 * Where to go and the code to type, large and copyable: in the floating card,
 * and inline where a join or first run is waiting on that machine (1327).
 */
export function DeviceApprovalCode({
  machine,
  code,
  deviceId = null,
  approve = null,
}: {
  machine: string;
  code: string;
  /** This device's own short ID, when it is known. */
  deviceId?: string | null;
  /** Approves the code from this machine, when that machine is in its fleet (1724). */
  approve?: ReactNode;
}) {
  const tx = useTx();
  return (
    <div data-device-approval-code={machine}>
      <p className="text-sm font-medium" data-device-waiting-line>
        {tx("Open Persi on {machine} and type this code:", { machine })}
      </p>
      <div className="mt-3 flex items-center gap-3">
        <output
          className="select-all font-mono text-3xl font-semibold tracking-widest"
          data-device-waiting-code
        >
          {code}
        </output>
        <CopyCodeButton code={code} />
      </div>
      {approve}
      <OwnDeviceIdLine deviceId={deviceId} />
      {/* 1517 D-01: away from {machine}, a phone or computer it already allows can type it. */}
      <p className="mt-2 text-xs text-muted-foreground" data-device-waiting-elsewhere="">
        {tx(
          "Away from {machine}? Type the code in Persi on a phone or computer {machine} already allows.",
          { machine },
        )}
      </p>
      <p className="mt-2 text-xs text-muted-foreground">
        {tx("This device connects on its own once {machine} allows it.", { machine })}
      </p>
    </div>
  );
}

/**
 * The floating card's layer: above dialogs and their backdrop (z-50) and media
 * (z-[60]), below toasts, so the code stays readable while a dialog is open (1416).
 * It sits below the top bar, so the project header and its settings stay in reach.
 */
export const FLOATING_CODE_LAYER_CLASS =
  "pointer-events-none fixed inset-x-0 top-[calc(var(--workspace-controls-top,0px)+var(--workspace-topbar-height,2.5rem)+0.5rem)] z-[70] flex flex-col items-center gap-2";

/** Machines whose code a join or first-run card already shows, so the floating card stays away. */
const inlineCodes = new Map<string, number>();
const inlineListeners = new Set<() => void>();
let inlineVersion = 0;
export const inlineCodesVersion = () => inlineVersion;
export const inlineCodeShown = (environmentId: string) => inlineCodes.has(environmentId);
export const subscribeInlineCodes = (listener: () => void) => {
  inlineListeners.add(listener);
  return () => inlineListeners.delete(listener);
};
const changeInline = (environmentId: string, by: 1 | -1) => {
  const next = (inlineCodes.get(environmentId) ?? 0) + by;
  if (next > 0) inlineCodes.set(environmentId, next);
  else inlineCodes.delete(environmentId);
  inlineVersion++;
  for (const listener of inlineListeners) listener();
};

/**
 * True when the middle of the code is the topmost thing there, so a dialog's
 * backdrop or sheet over the row counts as covering it. Where the browser
 * cannot say (tests without layout), the code counts as on top.
 */
function codeOnTop(code: Element): boolean {
  const view = code.ownerDocument;
  if (typeof view.elementFromPoint !== "function") return true;
  const box = code.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return false;
  const top = view.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return top !== null && (top === code || code.contains(top));
}

/**
 * Whether this code can be read: in view and not covered. Only then does it
 * stand in for the floating card (1416). A collapsed panel that keeps its rows
 * mounted, a row scrolled out of view, and a dialog opened over the row all
 * leave the floating card up, which is drawn above dialogs. Dialogs and sheets
 * mount in portals on the page body, so a change there checks again. Counts as
 * readable until the browser says otherwise, and always where there is no
 * IntersectionObserver.
 */
function useCodeOnScreen(ref: { readonly current: HTMLElement | null }) {
  const [onScreen, setOnScreen] = useState(true);
  useEffect(() => {
    const code = ref.current?.querySelector("[data-device-waiting-code]") ?? ref.current;
    if (!code || typeof IntersectionObserver === "undefined") return;
    let inView = true;
    const check = () => setOnScreen(inView && codeOnTop(code));
    const intersection = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (entry) inView = entry.isIntersecting && entry.intersectionRatio > 0.9;
        check();
      },
      { threshold: [0, 0.9, 1] },
    );
    intersection.observe(code);
    const overlays =
      typeof MutationObserver === "undefined" ? null : new MutationObserver(() => check());
    overlays?.observe(code.ownerDocument.body, { childList: true });
    return () => {
      intersection.disconnect();
      overlays?.disconnect();
    };
  }, [ref]);
  return onScreen;
}

/**
 * The code to type on a machine, inside a card that is waiting on it (1327):
 * the join card and first run. The floating card hides that machine while
 * this code is on screen.
 */
export function InlineDeviceApprovalCode({
  environmentId,
  machine,
  code,
}: {
  environmentId: EnvironmentId;
  machine: string;
  code: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onScreen = useCodeOnScreen(ref);
  useEffect(() => {
    if (!onScreen) return;
    changeInline(environmentId, 1);
    return () => changeInline(environmentId, -1);
  }, [environmentId, onScreen]);
  const deviceId = useOwnDeviceShortId();
  return (
    <div
      ref={ref}
      role="status"
      className="rounded-lg border border-border bg-muted/40 p-3"
      data-inline-device-approval={environmentId}
    >
      <DeviceApprovalCode
        machine={machine}
        code={code}
        deviceId={deviceId}
        approve={
          <ApproveFromFleetMachine environmentId={environmentId} machine={machine} code={code} />
        }
      />
    </div>
  );
}
