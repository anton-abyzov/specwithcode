/**
 * Visual capability overview, security boundaries, and 3-gate permission model
 * for Settings > Google account.
 *
 * Keeps Google OAuth scopes separate from app-enforced guardrails so users can
 * immediately see what Google grants vs what SpecWithCode blocks.
 *
 * @module GoogleAccountCapabilitiesOverview
 */
import type { GoogleScopeSet, GoogleService } from "@specweave-studio/contracts";
import { LayersIcon, ShieldCheckIcon } from "lucide-react";

import { useTx } from "../../i18n";
import { Badge } from "../ui/badge";
import {
  GOOGLE_SECURITY_BOUNDARIES,
  GOOGLE_SHARED_SECURITY_NOTE,
  capabilityOf,
  servicesOfScopeSet,
} from "./googleAccountCapabilities";

export interface GoogleAccountCapabilitiesOverviewProps {
  /** Whether at least one Google account is currently connected. */
  readonly connected: boolean;
  /** Capabilities granted by Google on the selected (or primary) connected account. */
  readonly grantedServices: ReadonlyArray<GoogleService>;
  /** `shared` for SpecWithCode's shared client: no mail reading, chosen Drive files, send only. */
  readonly scopeSet?: GoogleScopeSet | undefined;
}

export function GoogleAccountCapabilitiesOverview(props: GoogleAccountCapabilitiesOverviewProps) {
  const tx = useTx();
  const { connected, grantedServices } = props;
  const scopeSet = props.scopeSet ?? "full";
  const capabilities = servicesOfScopeSet(scopeSet).map((service) =>
    capabilityOf(service, scopeSet),
  );

  return (
    <div
      className="flex flex-col gap-3 border-t px-3 py-4 sm:px-4"
      data-testid="google-capabilities-overview"
    >
      <div className="flex flex-col gap-0.5">
        <h3 className="font-medium text-foreground text-sm">
          {tx("What Google lets SpecWithCode do")}
        </h3>
        <p className="text-muted-foreground text-xs">
          {scopeSet === "shared"
            ? tx(
                "SpecWithCode's shared client asks only for these permissions. Reading mail and searching all of Drive need your own OAuth client.",
              )
            : tx(
                "Each capability maps to a separate Google permission. Read mail and Draft replies are separate on purpose.",
              )}
        </p>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {capabilities.map((capability) => {
          const isGranted = connected && grantedServices.includes(capability.id);
          return (
            <div
              key={capability.id}
              className="flex flex-col gap-1.5 rounded-md border border-border/60 bg-muted/20 p-3"
              data-capability={capability.id}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-foreground text-sm">{tx(capability.label)}</span>
                {connected ? (
                  <Badge variant={isGranted ? "success" : "secondary"}>
                    {isGranted ? tx("Granted") : tx("Not granted")}
                  </Badge>
                ) : (
                  <Badge variant="secondary">
                    {capability.accessKind === "read-only"
                      ? tx("Read-only")
                      : tx("Drafts + your Send click")}
                  </Badge>
                )}
              </div>
              <p className="text-muted-foreground text-xs leading-relaxed">
                {tx(capability.summary)}
              </p>
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-2xs text-foreground/80">
                  {capability.scope}
                </code>
                {capability.requires && capability.requires.length > 0 ? (
                  <span className="text-2xs text-muted-foreground">{tx("Requires Read mail")}</span>
                ) : null}
              </div>
              {capability.scopeNote ? (
                <p className="text-2xs text-muted-foreground leading-relaxed">
                  {tx(capability.scopeNote)}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>

      <div
        className="flex flex-col gap-2 rounded-md border border-border/60 bg-muted/30 p-3 text-xs"
        data-testid="google-security-boundaries"
      >
        <div className="flex items-center gap-1.5 font-medium text-foreground">
          <ShieldCheckIcon className="size-3.5 shrink-0" aria-hidden />
          <span>{tx("Security boundaries")}</span>
        </div>
        <ul className="flex flex-col gap-1.5 text-muted-foreground">
          <li>
            <span className="font-medium text-foreground">{tx("Google does not grant:")}</span>{" "}
            {tx(GOOGLE_SECURITY_BOUNDARIES.notGrantedByGoogle)}
          </li>
          <li>
            <span className="font-medium text-foreground">{tx("SpecWithCode blocks:")}</span>{" "}
            {tx(
              scopeSet === "shared"
                ? GOOGLE_SHARED_SECURITY_NOTE
                : GOOGLE_SECURITY_BOUNDARIES.blockedByApp,
            )}
          </li>
          <li>
            <span className="font-medium text-foreground">{tx("Stays on this machine:")}</span>{" "}
            {tx(GOOGLE_SECURITY_BOUNDARIES.staysLocal)}
          </li>
        </ul>
      </div>

      <div
        className="flex flex-col gap-1.5 rounded-md border border-border/50 px-3 py-2.5 text-xs"
        data-testid="google-permission-stack"
      >
        <div className="flex items-center gap-1.5 font-medium text-foreground">
          <LayersIcon className="size-3.5 shrink-0" aria-hidden />
          <span>{tx("How permissions stack")}</span>
        </div>
        <ol className="grid gap-1 text-muted-foreground sm:grid-cols-3 sm:gap-3">
          <li>
            <span className="font-medium text-foreground">1. {tx("Google account grant")}</span> —{" "}
            {tx("what Google allows this machine to request.")}
          </li>
          <li>
            <span className="font-medium text-foreground">2. {tx("Percy or project switch")}</span>{" "}
            — {tx("which workspaces on this machine may use it.")}
          </li>
          <li>
            <span className="font-medium text-foreground">3. {tx("Other machines")}</span> —{" "}
            {tx("which paired machines may ask for it here (off by default).")}
          </li>
        </ol>
        <p className="text-muted-foreground">
          {tx("An agent can use a capability only when every gate above it is on.")}
        </p>
      </div>
    </div>
  );
}
