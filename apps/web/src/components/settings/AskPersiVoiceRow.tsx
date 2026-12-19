import { AudioLinesIcon, MicIcon, MicOffIcon } from "lucide-react";
import { useId } from "react";
import { useTx } from "../../i18n";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Tick } from "./AskPersiAccess";
import type { VoiceRow } from "./askPersiVoiceRows";

const TEXT = {
  microphone: ["Microphone", "Listen once after setup or when you press your shortcut."],
  speech: ["Speech Recognition", "Use Apple speech recognition for local requests and backup."],
} as const;

/**
 * One voice permission on the welcome and sample pages. The row stays once shown. Its right side
 * says what macOS allows; the line under the title says what the microphone is doing now, so
 * "Allowed" is never read as "listening".
 */
export function VoiceAccessRow({
  row,
  host,
  busy,
  paneOpened,
  optional = false,
  onAllow,
}: {
  row: VoiceRow;
  /** The app's name as System Settings lists it. */
  host: string;
  busy: boolean;
  /** System Settings was opened for this row and macOS has not reported a change yet. */
  paneOpened: boolean;
  /** Voice works without this permission on the chosen speech route; it is offered, not needed. */
  optional?: boolean;
  onAllow: () => void;
}) {
  const tx = useTx();
  const titleId = useId();
  // Optional and not allowed is no loss: it is never described as something taken away.
  const revoked = row.revoked && !optional;
  const [title, purpose] = TEXT[row.name];
  const { status } = row;
  const granted = status === "allowed" || status === "listening" || status === "noInput";
  // Something optional that is not allowed is not a problem: it keeps the quiet look.
  const warn =
    status === "noInput" || (!optional && (status === "off" || status === "blocked" || revoked));
  const Icon = row.name === "speech" ? AudioLinesIcon : status === "noInput" ? MicOffIcon : MicIcon;
  const list = tx(title);
  const line =
    status === "listening"
      ? tx("Listening now.")
      : status === "noInput"
        ? tx("Allowed, but no microphone is sending sound.")
        : status === "blocked"
          ? tx("Blocked by this Mac’s administrator. You can type your requests.")
          : status === "off"
            ? paneOpened
              ? tx("Switch on {host} in {list} in System Settings, then come back.", { host, list })
              : revoked
                ? tx(
                    "This was allowed and is off now. Switch on {host} in {list} in System Settings.",
                    {
                      host,
                      list,
                    },
                  )
                : tx("Turned off for {host} in System Settings.", { host })
            : status === "ask" && revoked
              ? tx("This was allowed and is off now. Allow it again to talk.")
              : status === "allowed" && row.name === "microphone"
                ? tx("Off now. It listens only while you try the mic or after your shortcut.")
                : tx(purpose);
  return (
    <div
      data-voice-row={row.name}
      data-status={status}
      data-revoked={revoked || undefined}
      data-optional={(optional && !granted) || undefined}
      className={cn(
        "rounded-xl border bg-background/80 px-3.5 py-3 text-left shadow-xs motion-safe:transition-colors motion-safe:duration-300",
        granted && !warn && "border-success/30 bg-success/5",
        warn && "border-warning/40 bg-warning/8",
      )}
    >
      <div className="flex items-center gap-3 max-sm:flex-wrap">
        <span
          className={cn(
            "grid size-9 shrink-0 place-items-center rounded-lg motion-safe:transition-colors motion-safe:duration-300",
            warn
              ? "bg-warning/12 text-warning-foreground"
              : granted
                ? "bg-success/12 text-success-foreground"
                : "bg-primary/10 text-primary",
          )}
        >
          <Icon aria-hidden className="size-4.5" strokeWidth={1.9} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span id={titleId} className="text-sm font-semibold">
              {tx(title)}
            </span>
            {optional && !granted && (
              <span className="text-xs text-muted-foreground">· {tx("Optional")}</span>
            )}
          </div>
          <p
            className={cn(
              "mt-0.5 text-compact",
              warn ? "text-warning-foreground" : "text-muted-foreground",
            )}
          >
            {line}
          </p>
        </div>
        {granted ? (
          <span className="flex shrink-0 items-center gap-1.5 text-sm font-medium text-success-foreground">
            <Tick />
            {tx("Allowed")}
          </span>
        ) : status === "unknown" ? (
          <span className="shrink-0 text-sm text-muted-foreground">{tx("Not checked")}</span>
        ) : status === "blocked" ? (
          <span
            className={cn(
              "shrink-0 text-sm font-medium",
              optional ? "text-muted-foreground" : "text-warning-foreground",
            )}
          >
            {tx("Not allowed")}
          </span>
        ) : (
          <Button
            size="sm"
            variant={status === "off" ? "outline" : "default"}
            disabled={busy}
            id={titleId + "-action"}
            aria-labelledby={titleId + "-action " + titleId}
            className="max-sm:ml-12"
            onClick={onAllow}
          >
            {status === "off"
              ? tx("Open System Settings")
              : revoked
                ? tx("Allow again")
                : tx("Allow")}
          </Button>
        )}
      </div>
    </div>
  );
}
