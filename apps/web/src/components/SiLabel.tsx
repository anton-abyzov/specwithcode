import { SI_MEANING } from "../branding";
import { cn } from "../lib/utils";

/**
 * The label that says what SI stands for: gold "SI", a gold slash leaning like the one in the
 * wordmark, then the two words in small caps. Shown once per surface, under the wordmark.
 */
export function SiLabel({ className }: { readonly className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-baseline gap-1.5 text-[11px] font-semibold tracking-[0.08em] uppercase",
        className,
      )}
      role="img"
      aria-label={`SI, ${SI_MEANING}`}
      data-si-label=""
    >
      <span className="text-[#7A5800] dark:text-[#FFD15C]" aria-hidden>
        SI
      </span>
      <span
        className="inline-block h-[1.1em] w-px translate-y-[0.15em] rotate-[14deg] bg-[#7A5800] dark:bg-[#FFD15C]"
        aria-hidden
      />
      <span className="text-muted-foreground" aria-hidden>
        {SI_MEANING}
      </span>
    </span>
  );
}
