import type { ModelSelection, ProjectId, ServerSettings } from "@specweave-studio/contracts";
import { isModelSelectionProviderEnabled } from "@specweave-studio/shared/serverSettings";

/** What the migration reads of each live project: its kind and its saved model. */
export interface ThreadModelModeProjectRow {
  readonly projectId: ProjectId;
  readonly kind: string | null;
  readonly defaultModelSelection: ModelSelection | null;
}

/**
 * The one-time 1653 migration: Tracks became the decoding default of
 * `threadModelMode`, so every project from before the flip gets an explicit
 * override and keeps behaving as it did. A project with no saved mode and no
 * pinned model moves to "tracks" (it ran on the machine default, which the
 * flip moves too). One with a pinned model — a Project settings override or a
 * deliberate saved model on an enabled provider (migration 044 cleared the
 * automatic ones) — stays on "model" and joins `threadModelModePrompt`, the
 * one-time "Move to Tracks (Recommended)" card. The personal assistant always
 * runs one model and never joins the card. Runs once per machine; the flag
 * makes a second run a no-op.
 */
export function migrateThreadModelMode(
  settings: ServerSettings,
  projects: ReadonlyArray<ThreadModelModeProjectRow>,
): ServerSettings {
  if (settings.threadModelModeMigrated) return settings;
  const overrides = { ...settings.projectSettingsOverrides };
  const prompt: ProjectId[] = [];
  let changed = false;
  for (const project of projects) {
    const entry = overrides[project.projectId] ?? {};
    if (entry.threadModelMode !== undefined) continue;
    const pinned =
      entry.defaultModelSelection != null ||
      (project.defaultModelSelection !== null &&
        isModelSelectionProviderEnabled(settings, project.defaultModelSelection));
    const personal = project.kind === "personal";
    overrides[project.projectId] = {
      ...entry,
      threadModelMode: personal || pinned ? "model" : "tracks",
    };
    changed = true;
    if (pinned && !personal) prompt.push(project.projectId);
  }
  return {
    ...settings,
    ...(changed ? { projectSettingsOverrides: overrides } : {}),
    threadModelModeMigrated: true,
    ...(prompt.length > 0 ? { threadModelModePrompt: prompt } : {}),
  };
}
