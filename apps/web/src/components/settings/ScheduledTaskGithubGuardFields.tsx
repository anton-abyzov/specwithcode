import { WEBHOOK_GITHUB_GUARD_DEFAULT_COOLDOWN_MINUTES } from "@specweave-studio/contracts";
import type { Dispatch, SetStateAction } from "react";

import { useTx } from "../../i18n";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import type { DraftState } from "./scheduledTasksSettings.logic";

/**
 * The GitHub guard of a webhook routine: only signed pull request deliveries
 * from allowed repositories and authors wake it, checked by the server before
 * any model runs.
 */
export function ScheduledTaskGithubGuardFields({
  draft,
  setDraft,
}: {
  readonly draft: DraftState;
  readonly setDraft: Dispatch<SetStateAction<DraftState>>;
}) {
  const tx = useTx();
  const enabled = draft.githubGuardEnabled === true;
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <Label htmlFor="scheduled-task-github-guard">{tx("Only my GitHub pull requests")}</Label>
          <p className="text-sm text-muted-foreground">
            {tx(
              "Run only for opened or updated pull requests on these repositories by these authors. Drafts, forks, pings and everyone else are skipped before any model runs.",
            )}
          </p>
        </div>
        <Switch
          id="scheduled-task-github-guard"
          checked={enabled}
          onCheckedChange={(githubGuardEnabled) =>
            setDraft((current) => ({
              ...current,
              githubGuardEnabled,
              // The guard trusts only signed payloads.
              ...(githubGuardEnabled ? { signatureEnabled: true } : {}),
            }))
          }
        />
      </div>
      {enabled ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="scheduled-task-github-repositories">{tx("Repositories")}</Label>
            <Textarea
              id="scheduled-task-github-repositories"
              rows={2}
              placeholder="owner/name"
              value={draft.githubRepositories ?? ""}
              onChange={(event) =>
                setDraft((current) => ({ ...current, githubRepositories: event.target.value }))
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="scheduled-task-github-authors">{tx("Authors")}</Label>
            <Textarea
              id="scheduled-task-github-authors"
              rows={2}
              placeholder={tx("GitHub logins")}
              value={draft.githubAuthors ?? ""}
              onChange={(event) =>
                setDraft((current) => ({ ...current, githubAuthors: event.target.value }))
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="scheduled-task-github-cooldown">
              {tx("Wait between reviews of one pull request")}
            </Label>
            <Input
              id="scheduled-task-github-cooldown"
              type="number"
              nativeInput
              min={0}
              max={24 * 60}
              placeholder={`${WEBHOOK_GITHUB_GUARD_DEFAULT_COOLDOWN_MINUTES} ${tx("minutes")}`}
              value={draft.githubCooldownMinutes ?? ""}
              onChange={(event) =>
                setDraft((current) => ({ ...current, githubCooldownMinutes: event.target.value }))
              }
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
