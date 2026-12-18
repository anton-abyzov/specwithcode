import { type CSSProperties, memo } from "react";

import { providerInstanceInitials } from "@specweave-studio/client-runtime/state/provider-instance-display";

import { ProviderDriverKind } from "@specweave-studio/contracts";
import {
  ProviderLogo,
  openModelBrandFor,
  providerBrandFor,
  providerBrandForName,
} from "../ProviderLogo";

import { cn } from "~/lib/utils";
import {
  AcpRegistryAgentIcon,
  officialAcpRegistryIconUrlForAgentId,
  resolveOfficialAcpRegistryIconUrl,
} from "../settings/AcpRegistryIcon";

const PROVIDER_TEXT_COLOR_BY_PROVIDER: Partial<Record<ProviderDriverKind, string>> = {
  [ProviderDriverKind.make("codex")]: "text-black dark:text-white",
  [ProviderDriverKind.make("claudeAgent")]: "text-[#d97757]",
  [ProviderDriverKind.make("cursor")]: "text-[#26251E] dark:text-[#EDECEC]",
  [ProviderDriverKind.make("grok")]: "text-[#0F0F0F] dark:text-[#F5F5F5]",
  [ProviderDriverKind.make("pi")]: "text-[#0F0F0F] dark:text-[#F5F5F5]",
  [ProviderDriverKind.make("opencode")]: "text-[#211E1E] dark:text-[#F1ECEC]",
  [ProviderDriverKind.make("antigravity")]: "text-[#5b87bf]",
};

/** A provider's name tint; an open model on Claude Code keeps the plain text colour, never Claude's. */
export function providerTextColorClassName(
  driverKind: ProviderDriverKind,
  openModelPreset?: string | null,
): string | undefined {
  if (openModelBrandFor(driverKind, openModelPreset)) return undefined;
  return PROVIDER_TEXT_COLOR_BY_PROVIDER[driverKind];
}

export function resolveProviderInstanceAcpRegistryIconUrl(input: {
  readonly driverKind: ProviderDriverKind;
  readonly agentId?: string | undefined;
  readonly iconUrl?: string | undefined;
}): string | null {
  if (input.driverKind !== "acpRegistry") return null;
  return (
    resolveOfficialAcpRegistryIconUrl(input.iconUrl ?? null) ??
    officialAcpRegistryIconUrlForAgentId(input.agentId?.trim() || null)
  );
}

export const ProviderInstanceIcon = memo(function ProviderInstanceIcon(props: {
  driverKind: ProviderDriverKind;
  displayName: string;
  accentColor?: string | undefined;
  acpRegistryAgentId?: string | undefined;
  acpRegistryIconUrl?: string | undefined;
  /**
   * The open-model preset a Claude Code instance was made from: the
   * snapshot's `openModelPreset`, or `openModelPresetOfEnvironment(environment)?.id`.
   * Draws the vendor's mark instead of Claude's.
   */
  openModelPreset: string | null | undefined;
  showBadge?: boolean;
  /**
   * What the badge means, as a native hover title. Only for hosts without a
   * tooltip of their own; inside a tooltip trigger it would show a second one (1798).
   */
  label?: string | undefined;
  badgeContent?: "initials" | "none";
  className?: string;
  iconClassName?: string;
  badgeClassName?: string;
  statusDotClassName?: string;
  indicatorBackground?: string;
}) {
  const isAcpRegistry = props.driverKind === "acpRegistry";
  const brand =
    providerBrandFor({
      driverKind: props.driverKind,
      acpRegistryAgentId: props.acpRegistryAgentId,
      acpRegistryIconUrl: props.acpRegistryIconUrl,
      openModelPreset: props.openModelPreset,
    }) ??
    (isAcpRegistry ? providerBrandForName(props.acpRegistryAgentId, props.displayName) : null);
  const indicatorBackground = props.indicatorBackground ?? "var(--card)";
  const accentStyle = props.accentColor
    ? ({ "--provider-accent": props.accentColor } as CSSProperties)
    : undefined;
  const badgeContent = props.badgeContent ?? "initials";
  const acpRegistryIconUrl = resolveProviderInstanceAcpRegistryIconUrl({
    driverKind: props.driverKind,
    agentId: props.acpRegistryAgentId,
    iconUrl: props.acpRegistryIconUrl,
  });

  return (
    <span
      className={cn(
        "relative isolate z-30 inline-flex shrink-0 items-center justify-center overflow-visible",
        props.className,
      )}
      style={accentStyle}
      title={props.label}
      data-provider-accent-color={props.accentColor}
    >
      {brand ? (
        <ProviderLogo brand={brand} className={cn("size-5", props.iconClassName)} />
      ) : isAcpRegistry && acpRegistryIconUrl !== null ? (
        <AcpRegistryAgentIcon
          {...(props.acpRegistryAgentId ? { agentId: props.acpRegistryAgentId } : {})}
          // The search-tile radius would crop most of the glyph at these
          // inline sizes.
          className={cn("size-5 rounded-none bg-transparent", props.iconClassName)}
          fallbackClassName="size-full"
          icon={acpRegistryIconUrl}
        />
      ) : (
        <span className={cn("text-3xs font-semibold leading-none", props.iconClassName)}>
          {providerInstanceInitials(props.displayName)}
        </span>
      )}
      {props.statusDotClassName ? (
        <span
          className={cn(
            "pointer-events-none absolute -left-0.5 -top-0.5 z-10 size-2 rounded-full",
            props.statusDotClassName,
          )}
          style={{ boxShadow: `0 0 0 2px ${indicatorBackground}` }}
          aria-hidden
        />
      ) : null}
      {props.showBadge ? (
        <span
          className={cn(
            "pointer-events-none absolute right-0 bottom-0 z-10 flex h-3.5 min-w-3.5 items-center justify-center rounded-full border px-0.5 text-4xs font-semibold leading-none shadow-sm",
            props.accentColor
              ? "bg-(--provider-accent) text-white"
              : "bg-card text-muted-foreground",
            props.badgeClassName,
          )}
          style={{ borderColor: indicatorBackground }}
          aria-hidden
        >
          {badgeContent === "initials" ? providerInstanceInitials(props.displayName) : null}
        </span>
      ) : null}
    </span>
  );
});
