import { AudioLinesIcon, CheckIcon, DownloadIcon } from "lucide-react";
import { useTx } from "../../i18n";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";

/**
 * A speech-to-text model the voice step can offer: the Mac's own recognizer, and the local model
 * where this build and this Mac can run it. A downloadable model shows its size, a progress bar
 * while it downloads, Cancel, and Use once it is on this Mac.
 */
export interface SpeechModel {
  readonly id: string;
  readonly name: string;
  readonly detail: string;
  readonly kind: "builtin" | "download" | "cloud";
  /** Download size in bytes; only for `download`. */
  readonly sizeBytes?: number;
  readonly state: "ready" | "available" | "downloading" | "verifying" | "failed";
  /** 0 to 1 while downloading. */
  readonly progress?: number;
  /** Why the last download stopped, in one sentence. */
  readonly error?: string;
  /** One more line under the detail, such as where a stopped download continues from. */
  readonly note?: string;
  /** Why this person cannot download or cancel here; shown in place of the button. */
  readonly blocked?: string;
}

/** The recognizer every Mac has. Speech is turned into text on this Mac; nothing is uploaded. */
export const MAC_SPEECH_MODEL: SpeechModel = {
  id: "apple-on-device",
  name: "On this Mac",
  detail: "Apple speech recognition, on this Mac. Your audio never leaves it.",
  kind: "builtin",
  state: "ready",
};

/** The models every Mac can use. A model that cannot run on this Mac is never listed. */
export const SPEECH_MODELS: readonly SpeechModel[] = [MAC_SPEECH_MODEL];

const bytes = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 0 });
export function speechModelSize(value: number): string {
  return value >= 1e9
    ? `${(value / 1e9).toFixed(1)} GB`
    : `${bytes.format(Math.max(1, Math.round(value / 1e6)))} MB`;
}

export function SpeechModelList({
  models,
  current,
  defaultId = MAC_SPEECH_MODEL.id,
  disabled,
  label,
  onUse,
  onDownload,
  onCancel,
}: {
  models: readonly SpeechModel[];
  current: string;
  defaultId?: string;
  disabled?: boolean;
  label: string;
  onUse?: (id: string) => void;
  onDownload?: (id: string) => void;
  onCancel?: (id: string) => void;
}) {
  const tx = useTx();
  return (
    <ul aria-label={label} className="divide-y divide-border/70 overflow-hidden rounded-lg border">
      {models.map((model) => {
        const inUse = model.id === current;
        const downloading = model.state === "downloading";
        const verifying = model.state === "verifying";
        const progress = Math.min(1, Math.max(0, model.progress ?? 0));
        return (
          <li
            key={model.id}
            data-speech-model={model.id}
            data-state={inUse ? "in-use" : model.state}
            className={cn("flex items-center gap-3 px-3.5 py-2.5", inUse && "bg-gold-surface/60")}
          >
            <span
              aria-hidden
              className={cn(
                "grid size-8 shrink-0 place-items-center rounded-md",
                inUse ? "bg-gold/15 text-gold-strong" : "bg-muted text-muted-foreground",
              )}
            >
              <AudioLinesIcon className="size-4" strokeWidth={1.9} />
            </span>
            <div className="grid min-w-0 flex-1 gap-0.5">
              <span className="flex flex-wrap items-center gap-x-2 text-sm font-medium">
                {tx(model.name)}
                {model.id === defaultId && (
                  <span className="text-xs font-normal text-muted-foreground">{tx("Default")}</span>
                )}
              </span>
              <span
                className={cn(
                  "text-xs",
                  model.state === "failed" && model.error
                    ? "text-error-foreground"
                    : "text-muted-foreground",
                )}
              >
                {model.state === "failed" && model.error
                  ? model.error
                  : verifying
                    ? tx("Checking the download")
                    : model.kind === "download" && model.sizeBytes && model.state === "available"
                      ? tx("{detail} {size} download.", {
                          detail: tx(model.detail),
                          size: speechModelSize(model.sizeBytes),
                        })
                      : model.kind === "download" && model.sizeBytes && model.state === "ready"
                        ? tx("{detail} Uses {size}.", {
                            detail: tx(model.detail),
                            size: speechModelSize(model.sizeBytes),
                          })
                        : tx(model.detail)}
              </span>
              {model.note && <span className="text-xs text-muted-foreground">{model.note}</span>}
              {model.blocked && !inUse && model.state !== "ready" && (
                <span className="text-xs text-muted-foreground">{model.blocked}</span>
              )}
              {downloading && (
                <span className="mt-1 flex items-center gap-2">
                  <span
                    role="progressbar"
                    aria-label={tx("Downloading {name}", { name: tx(model.name) })}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(progress * 100)}
                    className="h-1 flex-1 overflow-hidden rounded-full bg-muted"
                  >
                    <span
                      className="block h-full rounded-full bg-primary motion-safe:transition-[width] motion-safe:duration-300"
                      style={{ width: `${progress * 100}%` }}
                    />
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {percent.format(progress)}
                    {model.sizeBytes ? ` · ${speechModelSize(model.sizeBytes)}` : ""}
                  </span>
                </span>
              )}
            </div>
            {inUse ? (
              <span className="flex shrink-0 items-center gap-1 text-sm font-medium text-gold-strong">
                <CheckIcon aria-hidden className="size-4" />
                {model.kind === "cloud" ? tx("Selected") : tx("In use")}
              </span>
            ) : verifying || (model.blocked && model.state !== "ready") ? null : downloading ? (
              <Button
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => onCancel?.(model.id)}
              >
                {tx("Cancel")}
              </Button>
            ) : model.state === "ready" ? (
              <Button
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => onUse?.(model.id)}
              >
                {tx("Use")}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => onDownload?.(model.id)}
              >
                <DownloadIcon aria-hidden className="size-3.5" />
                {model.state === "failed" ? tx("Try again") : tx("Download")}
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
