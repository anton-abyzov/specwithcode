import type { LiveAgentPermissionName } from "@specweave-studio/shared/liveAgent/protocol";
import { CircleAlertIcon, LoaderCircleIcon } from "lucide-react";
import { useTx } from "../../i18n";
import { Button } from "../ui/button";
import type { MissingAccess, SetupReadiness } from "./askPersiReadiness";

/**
 * The line under the last page's summary. Nothing when a start needs nothing more or only
 * agreement; otherwise the one reason Start is off, with the action that fixes it.
 */
export function ReadinessNote({
  readiness,
  screenBlocker,
  host,
  busy,
  canRelaunch,
  onCheck,
  onOpen,
  onRelaunch,
}: {
  readiness: SetupReadiness;
  screenBlocker: string | undefined;
  /** The app's name as System Settings lists it. */
  host: string;
  busy: boolean;
  canRelaunch: boolean;
  onCheck: () => void;
  /** Opens the System Settings list for this permission. */
  onOpen: (name: LiveAgentPermissionName) => void;
  onRelaunch: () => void;
}) {
  const tx = useTx();
  if (readiness.kind === "checking")
    return (
      <p
        role="alert"
        data-readiness="checking"
        className="mt-3 flex items-center gap-2 text-sm text-muted-foreground"
      >
        <LoaderCircleIcon aria-hidden className="size-4 motion-safe:animate-spin" />
        {tx("Checking access on this Mac…")}
      </p>
    );
  if (readiness.kind === "unknown")
    return (
      <div
        role="alert"
        data-readiness="unknown"
        className="mt-3 flex flex-wrap items-center gap-2 text-sm"
      >
        <CircleAlertIcon aria-hidden className="size-4 text-error-foreground" />
        <span className="text-error-foreground">
          {screenBlocker ?? tx("Couldn’t check access on this Mac.")}
        </span>
        <Button size="sm" variant="outline" disabled={busy} onClick={onCheck}>
          {tx("Check again")}
        </Button>
      </div>
    );
  if (readiness.kind !== "access") return null;
  const line = (item: MissingAccess) =>
    item.action === "relaunch"
      ? tx("Quit and reopen {host} to use {title} ({list}).", {
          title: tx(item.title),
          list: tx(item.macName),
          host,
        })
      : item.action === "none"
        ? tx("This Mac’s administrator blocked {list} ({title}).", {
            title: tx(item.title),
            list: tx(item.macName),
          })
        : tx("For {title}, turn on {host} in {list}.", {
            title: tx(item.title),
            host,
            list: tx(item.macName),
          });
  return (
    <div role="alert" data-readiness="access" className="mt-3 grid gap-2 text-sm">
      {readiness.items.map((item) => (
        <div key={item.id} data-missing={item.id} className="flex flex-wrap items-center gap-2">
          <CircleAlertIcon aria-hidden className="size-4 text-error-foreground" />
          <span className="flex-1 text-error-foreground">{line(item)}</span>
          {item.action === "settings" ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onOpen(item.name)}>
              {tx("Open System Settings")}
            </Button>
          ) : item.action === "relaunch" && canRelaunch ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={onRelaunch}>
              {tx("Quit and reopen")}
            </Button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
