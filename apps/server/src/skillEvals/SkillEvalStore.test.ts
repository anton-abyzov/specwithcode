// @effect-diagnostics-next-line nodeBuiltinImport:off -- fixtures are laid out synchronously in temp folders.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- fixture paths.
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import {
  ProjectId,
  ProviderInstanceId,
  type SkillEvalCase,
  type SkillEvalRun,
  type SkillEvalSkillRef,
} from "@specweave-studio/contracts";
import { createModelSelection } from "@specweave-studio/shared/model";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { afterEach, describe, expect } from "vite-plus/test";

import {
  locateSkill,
  makeSkillEvalStore,
  parseSkillEvalsFile,
  SkillEvalStore,
  type SkillEvalLocation,
  skillFolderSavable,
} from "./SkillEvalStore.ts";

const layer = Layer.merge(NodeServices.layer, NodeCrypto.layer);
const temps: Array<string> = [];
afterEach(() => {
  for (const folder of temps.splice(0)) NodeFS.rmSync(folder, { recursive: true, force: true });
});
const tempFolder = (prefix: string) => {
  const folder = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix)));
  temps.push(folder);
  return folder;
};

const ref: SkillEvalSkillRef = { projectId: ProjectId.make("project-1"), skill: "unit-converter" };

const evalCase = (id: string, overrides: Partial<SkillEvalCase> = {}): SkillEvalCase => ({
  id,
  prompt: `Convert ${id} inches to centimetres.`,
  expected: "2.54",
  grader: "exact",
  checks: [],
  split: null,
  source: "hand-written",
  tags: [],
  verified: true,
  ...overrides,
});

/** A project with a skill folder inside it, and a separate app data folder. */
function setup() {
  const project = tempFolder("evals-project-");
  const skillFolder = NodePath.join(project, ".claude", "skills", "unit-converter");
  NodeFS.mkdirSync(skillFolder, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(skillFolder, "SKILL.md"), "---\nname: unit-converter\n---\n");
  const stateDir = tempFolder("evals-state-");
  const location = (savable: boolean): SkillEvalLocation => ({
    ref,
    skillFolder,
    skillName: "unit-converter",
    cwd: project,
    savable,
    targetPath: savable ? NodePath.join(skillFolder, "evals", "evals.json") : null,
    key: "unit-converter-0123456789abcdef",
  });
  return { project, skillFolder, stateDir, location };
}

describe("skillFolderSavable", () => {
  const relative = NodePath.relative;
  const base = { projectFolder: "/work/app", home: "/home/user", userLevel: false, relative };
  it("allows a skill inside the project folder only", () => {
    expect(skillFolderSavable({ ...base, skillFolder: "/work/app/.claude/skills/a" })).toBe(true);
    expect(skillFolderSavable({ ...base, skillFolder: "/work/other/skills/a" })).toBe(false);
    expect(skillFolderSavable({ ...base, skillFolder: "/work/app" })).toBe(false);
  });
  it("refuses user-level rows, plugins, packages and a project at the home folder", () => {
    const inside = "/work/app/.claude/skills/a";
    expect(skillFolderSavable({ ...base, skillFolder: inside, userLevel: true })).toBe(false);
    expect(
      skillFolderSavable({ ...base, skillFolder: "/work/app/node_modules/pkg/skills/a" }),
    ).toBe(false);
    expect(skillFolderSavable({ ...base, skillFolder: "/work/app/.claude/plugins/x/a" })).toBe(
      false,
    );
    expect(
      skillFolderSavable({
        ...base,
        projectFolder: "/home/user",
        skillFolder: "/home/user/.claude/skills/a",
      }),
    ).toBe(false);
  });
});

describe("parseSkillEvalsFile", () => {
  it("maps vskill entries, keeps our fields and reports a substring grader", () => {
    const parsed = parseSkillEvalsFile(
      JSON.stringify({
        skill_name: "unit-converter",
        evals: [
          { id: 1, prompt: "One inch?", expected_output: "2.54", assertions: [] },
          {
            id: "two",
            prompt: "Two inches?",
            expected_output: "5.08",
            split: "holdout",
            source: "production-derived",
            group: "seed-1",
            tags: ["length"],
            verified: true,
          },
          { id: 3, prompt: "Three?", expected_output: "7.62", grader: "contains" },
        ],
      }),
    );
    expect(parsed.cases.map((c) => c.id)).toEqual(["1", "two", "3"]);
    expect(parsed.cases[0]).toMatchObject({ verified: false, source: "hand-written", split: null });
    expect(parsed.cases[1]).toMatchObject({
      split: "holdout",
      source: "production-derived",
      group: "seed-1",
      tags: ["length"],
      verified: true,
    });
    expect([...parsed.explicitSplits]).toEqual(["two"]);
    expect(parsed.problems).toEqual([
      expect.objectContaining({ caseId: "3", kind: "substring_grader" }),
    ]);
  });
});

describe("SkillEvalStore", () => {
  it.effect("previews a skill-folder save with a diff and writes only on confirm", () =>
    Effect.gen(function* () {
      const { skillFolder, stateDir, location } = setup();
      const target = NodePath.join(skillFolder, "evals", "evals.json");
      NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
      NodeFS.writeFileSync(
        target,
        JSON.stringify({
          skill_name: "unit-converter",
          evals: [
            {
              id: 1,
              prompt: "One inch?",
              expected_output: "2.54",
              assertions: [{ id: 1, text: "says 2.54", type: "contains" }],
            },
          ],
        }),
      );
      const store = yield* makeSkillEvalStore(stateDir);
      const before = yield* store.loadCases(location(true));
      expect(before.caseSet.storage).toBe("skill-folder");
      expect(before.caseSet.targetPath).toBe(target);

      const cases = [
        { ...(before.caseSet.cases[0] as SkillEvalCase), verified: true },
        evalCase("real-1", { source: "production-derived", prompt: "A redacted request." }),
      ];
      const preview = yield* store.saveCases(location(true), cases, { confirm: false });
      expect(preview.saved).toBe(false);
      expect(preview.targetPath).toBe(target);
      expect(preview.diff).toContain('+      "verified": true');
      expect(preview.diff).toContain("1 production-derived case stays in app data");
      expect(NodeFS.readFileSync(target, "utf8")).not.toContain("verified");

      const saved = yield* store.saveCases(location(true), cases, {
        confirm: true,
        expectedDigest: before.caseSet.digest,
      });
      expect(saved.saved).toBe(true);
      const written = NodeFS.readFileSync(target, "utf8");
      expect(written).toContain('"assertions"');
      expect(written).not.toContain("A redacted request.");
      expect(JSON.parse(written).evals[0].id).toBe(1);
      expect(saved.caseSet.cases.map((c) => c.id)).toEqual(["1", "real-1"]);
      const appData = NodeFS.readdirSync(NodePath.join(stateDir, "skill-evals", "cases"));
      expect(appData).toHaveLength(1);
      expect(
        NodeFS.readFileSync(
          NodePath.join(stateDir, "skill-evals", "cases", appData[0] as string),
          "utf8",
        ),
      ).toContain("A redacted request.");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps cases of any other skill in app data and refuses a stale write", () =>
    Effect.gen(function* () {
      const { skillFolder, stateDir, location } = setup();
      const store = yield* makeSkillEvalStore(stateDir);
      const preview = yield* store.saveCases(location(false), [evalCase("a")], { confirm: false });
      expect(preview).toMatchObject({ saved: false, targetPath: null });
      expect(preview.diff).toContain("Convert a inches");
      const saved = yield* store.saveCases(location(false), [evalCase("a")], { confirm: true });
      expect(saved.caseSet).toMatchObject({
        storage: "app-data",
        savable: false,
        targetPath: null,
      });
      expect(NodeFS.existsSync(NodePath.join(skillFolder, "evals"))).toBe(false);

      const stale = yield* store
        .saveCases(location(false), [evalCase("b")], { confirm: true, expectedDigest: "v1-old" })
        .pipe(Effect.flip);
      expect(stale.reason).toBe("stale");
      const duplicate = yield* store
        .saveCases(location(false), [evalCase("a"), evalCase("a")], { confirm: true })
        .pipe(Effect.flip);
      expect(duplicate.reason).toBe("invalid");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("freezes a drawn split by digest", () =>
    Effect.gen(function* () {
      const { stateDir, location } = setup();
      const store = yield* makeSkillEvalStore(stateDir);
      const cases = Array.from({ length: 15 }, (_, index) => evalCase(`c${index}`));
      yield* store.saveCases(location(false), cases, { confirm: true });
      const split = cases.map((c, index) => ({
        ...c,
        split: index < 9 ? ("dev" as const) : ("holdout" as const),
      }));
      const digest = yield* store.freezeSplit(location(false), split);
      const loaded = yield* store.loadCases(location(false));
      expect(loaded.caseSet.digest).toBe(digest);
      expect(loaded.caseSet.frozenSplit).toBe(true);
      expect(loaded.caseSet.cases.filter((c) => c.split === "holdout")).toHaveLength(6);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("counts holdout looks per digest and finds the latest dev floor", () =>
    Effect.gen(function* () {
      const { stateDir } = setup();
      const store = yield* makeSkillEvalStore(stateDir);
      expect(yield* store.holdoutLooks("v1-a")).toBe(0);
      expect(yield* store.addHoldoutLook("v1-a")).toBe(1);
      expect(yield* store.addHoldoutLook("v1-a")).toBe(2);
      expect(yield* store.holdoutLooks("v1-b")).toBe(0);

      const run = (
        runId: string,
        startedAt: string,
        floor: number,
        skill = ref.skill,
      ): SkillEvalRun => ({
        runId,
        skill: { ...ref, skill },
        config: {
          repeats: 3,
          minGainPoints: 10,
          modelSelection: createModelSelection(ProviderInstanceId.make("claude"), "haiku"),
          stage: "dev",
          acknowledgedCases: true,
        },
        caseSetDigest: "v1-a",
        status: "completed",
        refusal: null,
        budget: { planned: 9, used: 9, cap: 9 },
        cells: [],
        summary: {
          passRate: { with: 1, without: 0, control: 0 },
          delta: 100,
          intervalLow: null,
          intervalHigh: null,
          groups: 1,
          measuredFloor: floor,
          controlDelta: 0,
          verdict: null,
          directional: true,
          syntheticOnly: false,
          reasons: [],
          engagedRate: 1,
          excludedRate: 0,
          holdoutLooks: 0,
          tradeOffs: null,
          cases: [],
        },
        startedAt,
        finishedAt: startedAt,
      });
      yield* store.writeRun(run("run-old", "2026-12-17T10:00:00.000Z", 4));
      yield* store.writeRun(run("run-new", "2026-12-17T11:00:00.000Z", 7));
      yield* store.writeRun(run("run-other", "2026-12-17T12:00:00.000Z", 9, "other-skill"));
      const runs = yield* store.listRuns(ref);
      expect(runs.map((r) => r.runId)).toEqual(["run-new", "run-old"]);
      expect(yield* store.devFloor(ref, "v1-a")).toBe(7);
      expect(yield* store.devFloor(ref, "v1-b")).toBeNull();
    }).pipe(Effect.provide(layer)),
  );

  it.effect("locates a linked skill folder outside the project as not savable", () =>
    Effect.gen(function* () {
      const { project, skillFolder, stateDir } = setup();
      const elsewhere = tempFolder("evals-elsewhere-");
      const linked = NodePath.join(project, ".claude", "skills", "linked");
      NodeFS.symlinkSync(elsewhere, linked);
      NodeFS.writeFileSync(NodePath.join(elsewhere, "SKILL.md"), "---\nname: linked\n---\n");
      const store = yield* makeSkillEvalStore(stateDir);
      const home = tempFolder("evals-home-");
      const locate = (skillMdPath: string) =>
        locateSkill({ ref, skillMdPath, cwd: project, home }).pipe(
          Effect.provideService(SkillEvalStore, store),
        );
      const inside = yield* locate(NodePath.join(skillFolder, "SKILL.md"));
      expect(inside).toMatchObject({
        savable: true,
        skillName: "unit-converter",
        targetPath: NodePath.join(skillFolder, "evals", "evals.json"),
      });
      const outside = yield* locate(NodePath.join(linked, "SKILL.md"));
      expect(outside).toMatchObject({ savable: false, targetPath: null });
    }).pipe(Effect.provide(layer)),
  );
});
