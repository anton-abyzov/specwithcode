/**
 * Dedicated Persi access section and cross-machine Persi sharing disclosure
 * inside Settings > Persi > Google account.
 *
 * Explains why Persi starts with access on newly connected accounts, renders
 * Persi's capability switches, and accurately distinguishes what stays local
 * (Google sign-in tokens and switches) from what syncs when "Use my Persi
 * across machines" is turned on.
 *
 * @module GooglePercyAccessSection
 */
import type { GoogleService, ProjectId } from "@specweave-studio/contracts";
import { Link } from "@tanstack/react-router";
import { Share2Icon } from "lucide-react";
import type { ReactNode } from "react";

import { useTx } from "../../i18n";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";

export interface GooglePercyAccessSectionProps {
  readonly percyShared: boolean;
  readonly rows: ReactNode;
  readonly assistantCount: number;
  readonly grantedServices: ReadonlyArray<GoogleService>;
  /** Optional click handler for testing/non-router renders; omitted in live app where Link is used. */
  readonly settingsHref?: string;
}

export function GooglePercyAccessSection(props: GooglePercyAccessSectionProps) {
  const tx = useTx();
  const { percyShared, rows, assistantCount } = props;

  if (assistantCount === 0) return null;

  return (
    <section
      aria-label={tx("Persi")}
      className="flex flex-col border-t"
      data-testid="google-percy-access"
    >
      <div className="flex flex-col gap-0.5 px-3 pt-4 pb-1 sm:px-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-medium text-foreground text-sm">{tx("Persi")}</h3>
          <Badge variant="secondary">{tx("Starts with read-only access")}</Badge>
        </div>
        <p className="text-muted-foreground text-xs">
          {tx(
            "Your personal assistant on this machine. Newly connected Google accounts turn on granted read-only capabilities for Persi; reply drafts stay opt-in, and regular projects start with no access.",
          )}
        </p>
      </div>

      <ul className="flex flex-col py-2">{rows}</ul>

      <div
        className="mx-3 mb-4 flex flex-col gap-2 rounded-md border border-border/60 bg-muted/25 p-3 text-xs sm:mx-4"
        data-testid="google-percy-sharing-note"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Share2Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="font-medium text-foreground">
              {tx("Use my Persi across machines")}
            </span>
            <Badge variant={percyShared ? "info" : "secondary"}>
              {percyShared ? tx("On") : tx("Off")}
            </Badge>
          </div>
          {props.settingsHref !== undefined ? (
            <a
              href={props.settingsHref}
              className="font-medium text-foreground text-xs underline underline-offset-2"
            >
              {tx("Manage Persi sharing")}
            </a>
          ) : (
            <Button
              size="xs"
              variant="outline"
              render={<Link to="/settings/percy" hash="percy-shared" />}
            >
              {tx("Manage Persi sharing")}
            </Button>
          )}
        </div>
        <p className="text-muted-foreground leading-relaxed">
          {percyShared
            ? tx(
                "Persi's memory, instructions, name, attached repos, and chat list sync across your joined machines, so facts Persi saves into memory or chats can appear there unless a memory file is marked Keep on this machine. Your Google sign-in token and these access switches stay on this machine and never sync.",
              )
            : tx(
                "Persi stays only on this machine. Your Google sign-in token, these access switches, and Persi's chats and memory are not synced to other machines.",
              )}
        </p>
      </div>
    </section>
  );
}

/** Shared project row props type exported for reuse by GoogleAccountSettings. */
export interface GoogleProjectAccessRowState {
  readonly projectId: ProjectId;
  readonly title: string;
  readonly services: ReadonlyArray<GoogleService>;
}
