import type { ProviderOptionDescriptor, UnavailableModelSpeed } from "@specweave-studio/contracts";
import { supportsCodexUltrafast } from "@specweave-studio/shared/codexSpeed";
import { useTx } from "../../i18n";
import { MenuGroup, MenuRadioGroup, MenuRadioItem, MenuSeparator } from "../ui/menu";

/** A short note under a Speed section whose model does not list Ultrafast. */
export function CodexSpeedAvailability({
  descriptors,
  className,
}: {
  descriptors?: ReadonlyArray<ProviderOptionDescriptor> | undefined;
  className?: string | undefined;
}) {
  const tx = useTx();
  if (supportsCodexUltrafast(descriptors)) return null;
  return (
    <div className={className}>{tx("Ultrafast is unavailable for this model or sign-in.")}</div>
  );
}

/**
 * The Speed tiers a model's catalog lists that this sign-in cannot use, shown
 * disabled with the reason and the fix (1570). The rows never select: the
 * current speed is Standard and nothing here is saved or sent.
 */
export function CodexUnavailableSpeedSection({
  speed,
  separated,
}: {
  speed: UnavailableModelSpeed;
  separated: boolean;
}) {
  const tx = useTx();
  return (
    <div data-codex-speed-unavailable="">
      {separated ? <MenuSeparator /> : null}
      <MenuGroup>
        <div className="px-2 pt-1.5 pb-1 font-medium text-muted-foreground text-xs">
          {tx("Speed")}
        </div>
        <MenuRadioGroup value="default">
          {speed.options.map((option) => (
            <MenuRadioItem
              key={option.id}
              value={option.id}
              hideIndicator
              disabled
              className="opacity-60 data-disabled:opacity-60"
            >
              <span className="flex w-full min-w-0 flex-col">
                <span className="min-w-0 truncate">
                  {option.label}
                  {option.id === "default" ? ` · ${tx("Current")}` : ""}
                </span>
                {option.description ? (
                  <span className="text-muted-foreground text-xs">{option.description}</span>
                ) : null}
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        <div className="px-2 pt-1 pb-1.5 text-muted-foreground text-xs">
          <p>{tx(speed.reason)}</p>
          <p className="mt-1">{withInlineCode(tx(speed.fix))}</p>
        </div>
      </MenuGroup>
    </div>
  );
}

/** `text` with each `code` span set in a monospace face. */
function withInlineCode(text: string) {
  return text.split("`").map((part, index) =>
    index % 2 === 1 ? (
      <code key={index} className="rounded bg-muted px-1 font-mono text-[0.95em]">
        {part}
      </code>
    ) : (
      part
    ),
  );
}
