import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { ProjectId, ProviderInstanceId, ServerSettings } from "@specweave-studio/contracts";
import { migrateThreadModelMode } from "./threadModelModeMigration.ts";

const decodeSettings = Schema.decodeUnknownSync(ServerSettings);
const plain = ProjectId.make("project:plain");
const pinnedByOverride = ProjectId.make("project:pinned-override");
const pinnedByRow = ProjectId.make("project:pinned-row");
const pinnedDisabled = ProjectId.make("project:pinned-disabled");
const personal = ProjectId.make("project:percy");
const explicit = ProjectId.make("project:explicit");
const claude = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-5-5" };
const row = (projectId: ProjectId, kind: string | null = "code") => ({
  projectId,
  kind,
  defaultModelSelection: null,
});

describe("the 1653 tracks-default migration", () => {
  it("writes each live project's mode explicitly, once", () => {
    const settings = decodeSettings({
      projectSettingsOverrides: {
        [pinnedByOverride]: { defaultModelSelection: claude },
        [explicit]: { threadModelMode: "model" },
      },
    });
    const migrated = migrateThreadModelMode(settings, [
      row(plain),
      row(pinnedByOverride),
      { projectId: pinnedByRow, kind: "code", defaultModelSelection: claude },
      row(personal, "personal"),
      row(explicit),
    ]);
    const overrides = migrated.projectSettingsOverrides;
    // A plain project moves to the recommendation.
    expect(overrides[plain]?.threadModelMode).toBe("tracks");
    // A pinned model stays one model and joins the one-time card.
    expect(overrides[pinnedByOverride]?.threadModelMode).toBe("model");
    expect(overrides[pinnedByOverride]?.defaultModelSelection).toEqual(claude);
    expect(overrides[pinnedByRow]?.threadModelMode).toBe("model");
    expect(migrated.threadModelModePrompt).toEqual([pinnedByOverride, pinnedByRow]);
    // The personal assistant keeps one model and never joins the card.
    expect(overrides[personal]?.threadModelMode).toBe("model");
    // An explicit choice is never rewritten.
    expect(overrides[explicit]?.threadModelMode).toBe("model");
    expect(migrated.threadModelModeMigrated).toBe(true);
    // The flag makes a second run a no-op, even for a new project.
    const again = migrateThreadModelMode(migrated, [row(plain), row(explicit)]);
    expect(again).toBe(migrated);
  });

  it("does not treat a saved model on a disabled provider as a pin", () => {
    const settings = decodeSettings({ providers: { claudeAgent: { enabled: false } } });
    const migrated = migrateThreadModelMode(settings, [
      { projectId: pinnedDisabled, kind: "code", defaultModelSelection: claude },
    ]);
    expect(migrated.projectSettingsOverrides[pinnedDisabled]?.threadModelMode).toBe("tracks");
    expect(migrated.threadModelModePrompt).toEqual([]);
  });

  it("only sets the flag on a machine with no projects", () => {
    const migrated = migrateThreadModelMode(decodeSettings({}), []);
    expect(migrated.threadModelModeMigrated).toBe(true);
    expect(migrated.projectSettingsOverrides).toEqual({});
  });
});
