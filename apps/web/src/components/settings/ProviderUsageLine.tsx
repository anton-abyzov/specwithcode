import type { ProviderUsageReading } from "@specweave-studio/shared/providerUsageReading";
import { ArrowUpRightIcon } from "lucide-react";
import { cloneElement, type MouseEvent, type ReactElement } from "react";

import { useTx } from "../../i18n";
import { cn } from "../../lib/utils";
import { ensureLocalApi } from "../../localApi";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { clock } from "./FallbackOrderList";

/**
 * Opens the vendor's usage page in the system browser; without a local API
 * the anchor opens a new tab by itself, and a refused bridge falls back to one.
 */
function openOutside(event: MouseEvent<HTMLAnchorElement>, url: string) {
  let api: ReturnType<typeof ensureLocalApi>;
  try {
    api = ensureLocalApi();
  } catch {
    return;
  }
  event.preventDefault();
  void api.shell.openExternal(url).catch(() => {
    window.open(url, "_blank", "noopener,noreferrer");
  });
}

/**
 * The full words of a truncated card line, on hover. A `detail` (why a card
 * says what it says) shows under them, opens from the keyboard too (the
 * trigger then takes focus), and is read out after the line.
 */
export function CardHint(props: {
  readonly label: string;
  readonly detail?: string | null | undefined;
  readonly children: ReactElement<{ className?: string; tabIndex?: number }>;
}) {
  const { label, detail } = props;
  const trigger = detail
    ? cloneElement(props.children, {
        tabIndex: 0,
        className: cn(
          props.children.props.className,
          "rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
        ),
      })
    : props.children;
  return (
    <>
      <Tooltip>
        <TooltipTrigger render={trigger} />
        <TooltipPopup side="top">
          {detail ? (
            <>
              <span className="block">{label}</span>
              <span className="block text-muted-foreground">{detail}</span>
            </>
          ) : (
            label
          )}
        </TooltipPopup>
      </Tooltip>
      {detail ? <span className="sr-only">{`, ${detail}`}</span> : null}
    </>
  );
}

/** Only a web page is opened from a card: a reading's link is server data. */
const safeUrl = (url: string) => {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
};

function UsageBar({ usedPercent }: { readonly usedPercent: number }) {
  const tx = useTx();
  const clamped = Math.max(0, Math.min(100, Math.round(usedPercent)));
  return (
    <span
      // Centred on the first line of the text beside it (a 1rem line, a 6px bar).
      className="mt-1.25 flex h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-muted"
      role="img"
      aria-label={tx("{percent}% used", { percent: clamped })}
    >
      <span
        className={cn(
          "block h-full rounded-full",
          clamped >= 90 ? "bg-destructive" : clamped >= 75 ? "bg-warning" : "bg-success",
        )}
        style={{ width: `${clamped}%` }}
      />
    </span>
  );
}

/**
 * One card's usage in a quiet line that wraps to two at most (1804): room with its bar and reset,
 * a spent limit, a balance, or why nothing is reported. Every reading kind has
 * words, so a card never says only "unknown". Only a spent limit or a balance
 * too low to run stands out.
 */
export function ProviderUsageLine(props: {
  readonly reading: ProviderUsageReading;
  /** The card's display name, for "Not reported by <name>". */
  readonly name: string;
  /** The page's minute tick, so a reset's day is worded against it. */
  readonly nowMs: number;
  /**
   * Billed per token, a fact about the provider: marked in every reading kind,
   * since such a source is never picked by itself. A balance always is.
   */
  readonly perToken: boolean;
}) {
  const tx = useTx();
  const { reading, name, nowMs } = props;
  const perToken = props.perToken || reading.kind === "balance";
  const resets = (at: number | null) =>
    at === null ? [] : [tx("resets {time}", { time: clock(at, nowMs) })];
  let parts: string[];
  let title: string | null = null;
  let link: { readonly url: string; readonly label: string } | null = null;
  switch (reading.kind) {
    case "room": {
      const left =
        reading.scope === null
          ? tx("{percent}% left", { percent: reading.leftPercent })
          : tx("{scope}: {percent}% left", { scope: reading.scope, percent: reading.leftPercent });
      parts = [left, ...resets(reading.resetsAt)];
      break;
    }
    case "spent":
      parts = [
        reading.scope === null ? tx("Used up") : tx("{scope}: used up", { scope: reading.scope }),
        ...resets(reading.resetsAt),
        ...(reading.stillRuns ? [tx("included models still run")] : []),
      ];
      break;
    case "balance": {
      const amounts = reading.balances
        .map((balance) => `${balance.total} ${balance.currency}`)
        .join(", ");
      parts = [
        amounts === "" ? tx("Balance not reported") : tx("Balance {amounts}", { amounts }),
        ...(reading.available ? [] : [tx("too low to run")]),
      ];
      break;
    }
    case "not-reported":
      parts =
        reading.why === "per-token"
          ? [tx("no plan limit to show")]
          : [
              tx("Not reported by {name}", { name }),
              ...(reading.why === "sign-in-type" ? [tx("with this sign-in")] : []),
            ];
      title =
        reading.message ??
        (reading.why === "no-reader"
          ? tx("{name} reports no plan usage to Persi", { name })
          : null);
      link = reading.link !== null && safeUrl(reading.link.url) ? reading.link : null;
      break;
    case "check-failed":
      parts = [tx("Could not read usage")];
      title = reading.message;
      break;
    case "not-read":
      parts = [tx("No usage reading yet")];
      break;
  }
  const text = parts.join(" · ");
  const stopped = reading.kind === "spent" || (reading.kind === "balance" && !reading.available);
  return (
    // Wraps, so a narrow card fits the mark beside a bar or a link.
    <span
      className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1"
      data-usage-kind={reading.kind}
    >
      {reading.kind === "room" ? <UsageBar usedPercent={reading.usedPercent} /> : null}
      {perToken ? (
        <CardHint
          label={tx("Per token")}
          detail={tx("Billed per use. Persi never picks this source by itself.")}
        >
          <span
            className="shrink-0 whitespace-nowrap border border-warning/50 px-1 text-[11px] leading-4 text-warning-foreground"
            data-per-token
          >
            {tx("Per token")}
          </span>
        </CardHint>
      ) : null}
      <CardHint label={text} detail={title}>
        <span
          className={cn(
            // Two lines, so a reset and "included models still run" are not cut off.
            "line-clamp-2 min-w-0 flex-1 text-xs",
            stopped ? "text-warning-foreground" : "text-muted-foreground",
          )}
        >
          {text}
        </span>
      </CardHint>
      {link ? (
        <a
          className="inline-flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground hover:underline"
          href={link.url}
          target="_blank"
          rel="noreferrer"
          data-usage-link={link.label}
          onClick={(event) => openOutside(event, link.url)}
        >
          {tx("Open usage page")}
          {/* Every card has this link: the name tells them apart when read out. */}
          <span className="sr-only">{` (${name})`}</span>
          <ArrowUpRightIcon aria-hidden className="size-3" />
        </a>
      ) : null}
    </span>
  );
}
