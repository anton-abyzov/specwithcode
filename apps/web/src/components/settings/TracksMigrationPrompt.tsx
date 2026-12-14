import type { ModelSelection, ProjectSettingsOverrideChange } from "@specweave-studio/contracts";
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
  readonly projects: ReadonlyArray<{
    readonly name: string;
    readonly ids: readonly string[];
    readonly modelSelection?: ModelSelection | null;
  }>;
}) {
  const tx = useTx();
  const prompt = usePrimarySettings((settings) => settings.threadModelModePrompt);
  const overrides = usePrimarySettings((settings) => settings.projectSettingsOverrides);
  const updateSettings = useUpdatePrimarySettings();
  if (prompt === undefined || prompt.length === 0) return null;
  // Only projects that still exist: a deleted one is neither counted, listed
  // nor written an orphan override on accept.
  const live = prompt.flatMap((projectId) => {
    const project = projects.find((candidate) => candidate.ids.includes(projectId));
    if (project === undefined) return [];
    const model =
      overrides?.[projectId]?.defaultModelSelection?.model ?? project.modelSelection?.model;
    return [
      { projectId, label: model === undefined ? project.name : `${project.name} (${model})` },
    ];
  });
  if (live.length === 0) return null;
  const shown = live.slice(0, 4).map((entry) => entry.label);
  const listed =
    shown.join(", ") +
    (live.length > shown.length
      ? " " + tx("and {count} more", { count: live.length - shown.length })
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
            live.length === 1
              ? "Tracks is now the recommended way to start new threads. 1 project still starts them on its own pinned model{names}."
              : "Tracks is now the recommended way to start new threads. {count} projects still start them on their own pinned model{names}.",
            {
              count: live.length,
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
                live.map(({ projectId }) => [
                  projectId,
                  { set: { threadModelMode: "tracks" } } satisfies ProjectSettingsOverrideChange,
                ]),
              ),
            })
          }
        >
          {tx(
            live.length === 1
              ? "Move 1 project to Tracks (Recommended)"
              : "Move {count} projects to Tracks (Recommended)",
            { count: live.length },
          )}
        </button>
        <button type="button" className={`${LINK} text-muted-foreground`} onClick={close}>
          {tx("Keep one model")}
        </button>
      </div>
    </section>
  );
}
