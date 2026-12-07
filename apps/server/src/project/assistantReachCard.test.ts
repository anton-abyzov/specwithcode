import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_PROJECT_WORKSPACE_SETTINGS, ProjectId } from "@specweave-studio/contracts";
import {
  REACH_PROJECTS_QUESTION_ID,
  reachAnswerSwitchChanges,
  reachCardProjects,
  reachProjectsQuestion,
  reachSelectedIds,
} from "./assistantReachCard.ts";

const project = (id: string, title: string, settings: object = {}) => ({
  id: ProjectId.make(id),
  title,
  deletedAt: null as string | null,
  workspaceSettings: { ...DEFAULT_PROJECT_WORKSPACE_SETTINGS, ...settings },
});

describe("reachCardProjects", () => {
  it("offers every other project sorted by title, never itself, deleted or personal ones", () => {
    const offered = reachCardProjects({
      assistantId: "aide",
      projects: [
        project("b", "Beta"),
        project("a", "Alpha"),
        project("aide", "Persi", { kind: "personal" }),
        project("other-aide", "Other assistant", { kind: "personal" }),
        { ...project("gone", "Gone"), deletedAt: "2026-12-01" },
      ],
      grantListedProjectIds: new Set(),
    });
    expect(offered.map((entry) => entry.id)).toEqual(["a", "b"]);
  });

  it("pre-unticks shared-or-work, switched-off and team-grant-listed projects (D-07)", () => {
    const offered = reachCardProjects({
      assistantId: "aide",
      projects: [
        project("plain", "Plain"),
        project("work", "Work", { sharedOrWork: true }),
        project("off", "Off", { assistantAccess: false }),
        project("granted", "Granted"),
      ],
      grantListedProjectIds: new Set(["granted"]),
    });
    expect(Object.fromEntries(offered.map((entry) => [entry.id, entry.ticked]))).toEqual({
      plain: true,
      work: false,
      off: false,
      granted: false,
    });
  });
});

describe("reachProjectsQuestion", () => {
  it("is an optional multi-select whose recommended options are the ticks", () => {
    const question = reachProjectsQuestion([
      { id: "a", title: "Alpha", ticked: true },
      { id: "b", title: "Beta", ticked: false },
    ]);
    expect(question.id).toBe(REACH_PROJECTS_QUESTION_ID);
    expect(question.multiSelect).toBe(true);
    expect(question.allowCustomAnswer).toBe(false);
    expect(question.required).toBe(false);
    expect(question.options.map((option) => option.recommended === true)).toEqual([true, false]);
    expect(question.options.map((option) => option.value)).toEqual(["a", "b"]);
  });
});

describe("reachAnswerSwitchChanges", () => {
  it("writes only the switches whose tick differs from today, skipping unknown projects", () => {
    const listed = [
      { id: "on-kept", title: "A", ticked: true },
      { id: "on-dropped", title: "B", ticked: true },
      { id: "off-turned-on", title: "C", ticked: false },
      { id: "gone", title: "D", ticked: true },
    ];
    const access: Record<string, boolean> = {
      "on-kept": true,
      "on-dropped": true,
      "off-turned-on": false,
    };
    const changes = reachAnswerSwitchChanges({
      listed,
      selectedIds: new Set(["on-kept", "off-turned-on"]),
      accessOf: (id) => access[id],
    });
    expect(changes).toEqual([
      { projectId: "on-dropped", assistantAccess: false },
      { projectId: "off-turned-on", assistantAccess: true },
    ]);
  });

  it("keeps a project off that was switched off after the card opened it ticked", () => {
    // Marked shared or work while the card was open: accepting the card's
    // default tick does not turn it back on (1687 AC-04, AC-07).
    const changes = reachAnswerSwitchChanges({
      listed: [{ id: "shared-since", title: "A", ticked: true }],
      selectedIds: new Set(["shared-since"]),
      accessOf: () => false,
    });
    expect(changes).toEqual([]);
  });
});

describe("reachSelectedIds", () => {
  it("keeps only offered ids and treats any non-array answer as none selected", () => {
    const listed = [
      { id: "a", title: "A", ticked: true },
      { id: "b", title: "B", ticked: false },
    ];
    expect([...reachSelectedIds(listed, ["a", "b", "forged", 7])].toSorted()).toEqual(["a", "b"]);
    expect(reachSelectedIds(listed, "a").size).toBe(0);
    expect(reachSelectedIds(listed, undefined).size).toBe(0);
  });
});
