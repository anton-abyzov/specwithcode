import type { ProjectId, ProjectSettingsOverrideChange } from "@specweave-studio/contracts";
import { Rows3Icon, XIcon } from "lucide-react";

import { usePrimarySettings, useUpdatePrimarySettings } from "../../hooks/useSettings";
import { useTx } from "../../i18n";

const LINK =
  "rounded-sm text-xs font-medium text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The one-time 1653 card: projects the migration kept on their pinned model
 * because moving them would have changed what their new threads run on.
 * Accept writes an explicit "tracks" override to each and empties the prompt;
 * dismiss only empties it, and the projects keep the explicit "model" the
 * migration wrote. Renders nothing once the prompt is empty.
 */
export function TracksMigrationPrompt({
  projects,
}: {
  readonly projects: ReadonlyArray<{ readonly name: string; readonly ids: readonly string[] }>;
}) {
  const tx = useTx();
  const prompt = usePrimarySettings((settings) => settings.threadModelModePrompt);
  const updateSettings = useUpdatePrimarySettings();
  if (prompt === undefined || prompt.length === 0) return null;
  const nameOf = (projectId: ProjectId) =>
    projects.find((project) => project.ids.includes(projectId))?.name;
  const names = prompt.map(nameOf).filter((name): name is string => name !== undefined);
  const shown = names.slice(0, 4);
  const listed =
    shown.join(", ") +
    (names.length > shown.length
      ? " " + tx("and {count} more", { count: names.length - shown.length })
      : "");
  const close = () => updateSettings({ threadModelModePrompt: [] });
  return (
    <section
      className="mx-2 mb-2 flex flex-col gap-1.5 rounded-lg border border-border bg-muted/40 p-2.5 text-xs"
      role="status"
      aria-label={tx("Move projects to Tracks")}
      data-tracks-migration-prompt=""
    >
      <div className="flex items-start gap-2">
        <Rows3Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 text-foreground">
          {tx(
            prompt.length === 1
              ? "Tracks is now the recommended way to start new threads. 1 project still starts them on its own pinned model{names}."
              : "Tracks is now the recommended way to start new threads. {count} projects still start them on their own pinned model{names}.",
            {
              count: prompt.length,
              names: listed === "" ? "" : `: ${listed}`,
            },
          )}
        </span>
        <button
          type="button"
          className="sws-icon-button -m-1 shrink-0"
          aria-label={tx("Keep one model")}
          onClick={close}
        >
          <XIcon aria-hidden className="size-3.5" />
        </button>
      </div>
      <div className="ml-5.5 flex gap-3">
        <button
          type="button"
          className={LINK}
          onClick={() =>
            updateSettings({
              threadModelModePrompt: [],
              projectSettingsOverrideChanges: Object.fromEntries(
                prompt.map((projectId) => [
                  projectId,
                  { set: { threadModelMode: "tracks" } } satisfies ProjectSettingsOverrideChange,
                ]),
              ),
            })
          }
        >
          {tx(
            prompt.length === 1
              ? "Move 1 project to Tracks (Recommended)"
              : "Move {count} projects to Tracks (Recommended)",
            { count: prompt.length },
          )}
        </button>
        <button type="button" className={`${LINK} text-muted-foreground`} onClick={close}>
          {tx("Keep one model")}
        </button>
      </div>
    </section>
  );
}
