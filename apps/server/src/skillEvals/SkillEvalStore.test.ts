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
  isInsideRelative,
  locateSkill,
  makeSkillEvalStore,
  parseSkillEvalsFile,
  SkillEvalStore,
  type SkillEvalLocation,
  skillFolderSavable,
} from "./SkillEvalStore.ts";
import { digestCaseSet } from "./skillEvalSplit.ts";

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

describe("isInsideRelative and Windows drives", () => {
  it("treats only a relative path below the folder as inside", () => {
    expect(isInsideRelative("a/b")).toBe(true);
    expect(isInsideRelative("..notes/a")).toBe(true);
    expect(isInsideRelative("")).toBe(false);
    expect(isInsideRelative("..")).toBe(false);
    expect(isInsideRelative("../a")).toBe(false);
    expect(isInsideRelative("..\\a")).toBe(false);
    expect(isInsideRelative("C:\\Users\\alice")).toBe(false);
    expect(isInsideRelative("/home/user")).toBe(false);
  });

  it("allows a project on another drive than the home folder", () => {
    const win = {
      projectFolder: "D:\\repo",
      home: "C:\\Users\\alice",
      userLevel: false,
      relative: NodePath.win32.relative,
    };
    expect(skillFolderSavable({ ...win, skillFolder: "D:\\repo\\.claude\\skills\\a" })).toBe(true);
    expect(skillFolderSavable({ ...win, skillFolder: "E:\\other\\skills\\a" })).toBe(false);
    expect(
      skillFolderSavable({
        ...win,
        projectFolder: "C:\\Users",
        skillFolder: "C:\\Users\\.claude\\skills\\a",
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
      expect(preview.diff).not.toContain(skillFolder);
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
      expect(preview.diff).not.toContain(stateDir);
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
        cells: [
          {
            caseId: "a",
            arm: "with",
            repeat: 0,
            outcome: "pass",
            outputTokens: 0,
            durationMs: 0,
            skillInvoked: true,
          },
        ],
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

      // A newer run with a cell that did not run, or one that stopped early, sets no floor.
      const cell = (outcome: "pass" | "not-run") => ({
        caseId: "a",
        arm: "with" as const,
        repeat: 0,
        outcome,
        outputTokens: 0,
        durationMs: 0,
        skillInvoked: false,
      });
      const partial = run("run-partial", "2026-12-17T13:00:00.000Z", 11);
      yield* store.writeRun({ ...partial, cells: [cell("pass"), cell("not-run")] });
      const stopped = run("run-stopped", "2026-12-17T14:00:00.000Z", 12);
      yield* store.writeRun({ ...stopped, status: "stopped-budget", cells: [cell("pass")] });
      // A run with no cells at all measured nothing.
      const empty = run("run-empty", "2026-12-17T15:00:00.000Z", 13);
      yield* store.writeRun({ ...empty, cells: [] });
      expect(yield* store.devFloor(ref, "v1-a")).toBe(7);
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

  it.effect("refuses an evals.json that links outside and never shows its content", () =>
    Effect.gen(function* () {
      const { skillFolder, stateDir, location } = setup();
      const outside = NodePath.join(tempFolder("evals-outside-"), "secret.json");
      NodeFS.writeFileSync(
        outside,
        JSON.stringify({
          skill_name: "x",
          evals: [{ id: 1, prompt: "OUTSIDE-SECRET", expected_output: "OUTSIDE-SECRET" }],
        }),
      );
      NodeFS.mkdirSync(NodePath.join(skillFolder, "evals"));
      const target = NodePath.join(skillFolder, "evals", "evals.json");
      NodeFS.symlinkSync(outside, target);
      const store = yield* makeSkillEvalStore(stateDir);

      const loaded = yield* store.loadCases(location(true));
      expect(JSON.stringify(loaded.caseSet)).not.toContain("OUTSIDE-SECRET");
      expect(loaded.problems[0]?.detail).toContain("is a link");

      const preview = yield* store
        .saveCases(location(true), [evalCase("a")], { confirm: false })
        .pipe(Effect.flip);
      expect(preview.reason).toBe("invalid");
      expect(preview.message).not.toContain("OUTSIDE-SECRET");
      const write = yield* store
        .saveCases(location(true), [evalCase("a")], { confirm: true })
        .pipe(Effect.flip);
      expect(write.reason).toBe("invalid");
      expect(NodeFS.lstatSync(target).isSymbolicLink()).toBe(true);
      expect(NodeFS.readFileSync(outside, "utf8")).toContain("OUTSIDE-SECRET");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses an evals folder that links outside and writes nothing there", () =>
    Effect.gen(function* () {
      const { skillFolder, stateDir, location } = setup();
      const outside = tempFolder("evals-outside-dir-");
      NodeFS.symlinkSync(outside, NodePath.join(skillFolder, "evals"));
      const store = yield* makeSkillEvalStore(stateDir);
      const preview = yield* store
        .saveCases(location(true), [evalCase("a")], { confirm: false })
        .pipe(Effect.flip);
      expect(preview.reason).toBe("invalid");
      const write = yield* store
        .saveCases(location(true), [evalCase("a")], { confirm: true })
        .pipe(Effect.flip);
      expect(write.reason).toBe("invalid");
      expect(NodeFS.readdirSync(outside)).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("sides a case added to a frozen suite once and keeps the old sides", () =>
    Effect.gen(function* () {
      const { stateDir, location } = setup();
      const store = yield* makeSkillEvalStore(stateDir);
      const cases = Array.from({ length: 15 }, (_, index) =>
        evalCase(`c${String(index).padStart(2, "0")}`, { group: `g${Math.floor(index / 3)}` }),
      );
      yield* store.saveCases(location(false), cases, { confirm: true });
      // g0 and g1 in holdout, the other three groups in dev.
      const split = cases.map((c, index) => ({
        ...c,
        split: index < 6 ? ("holdout" as const) : ("dev" as const),
      }));
      const firstDigest = yield* store.freezeSplit(location(false), split);
      yield* store.addHoldoutLook(firstDigest);
      yield* store.addHoldoutLook(firstDigest);

      const before = yield* store.loadCases(location(false));
      const added = [
        ...before.caseSet.cases,
        evalCase("n-joins", { group: "g0" }),
        evalCase("n-new", { group: "g-new" }),
      ];
      const preview = yield* store.saveCases(location(false), added, { confirm: false });
      expect(preview.diff).toContain('"n-new"');
      const saved = yield* store.saveCases(location(false), added, {
        confirm: true,
        expectedDigest: before.caseSet.digest,
      });
      const after = yield* store.loadCases(location(false));
      const sideOf = (id: string) => after.caseSet.cases.find((c) => c.id === id)?.split;
      for (const c of split) expect(sideOf(c.id)).toBe(c.split);
      expect(sideOf("n-joins")).toBe("holdout");
      expect(sideOf("n-new")).not.toBeNull();
      expect(after.caseSet.cases.every((c) => c.split !== null)).toBe(true);
      // The digest covers the new set and is stored with its sides.
      expect(after.caseSet.digest).toBe(digestCaseSet(after.caseSet.cases));
      expect(after.caseSet.digest).not.toBe(firstDigest);
      expect(after.caseSet.frozenSplit).toBe(true);
      expect(saved.caseSet.digest).toBe(after.caseSet.digest);
      // The new set has not been looked at; the old one was, twice.
      expect(yield* store.holdoutLooks(after.caseSet.digest)).toBe(0);
      expect(after.earlierHoldoutLooks).toBe(2);
      // The client sees the earlier looks next to the zero for the new set.
      expect(after.caseSet.earlierHoldoutLooks).toBe(2);
      expect(before.caseSet.earlierHoldoutLooks).toBeUndefined();
      // Loading again does not move anyone.
      const again = yield* store.loadCases(location(false));
      expect(again.caseSet.cases).toEqual(after.caseSet.cases);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("sides a case added to evals.json by hand and freezes what the digest covers", () =>
    Effect.gen(function* () {
      const { skillFolder, stateDir, location } = setup();
      const target = NodePath.join(skillFolder, "evals", "evals.json");
      NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
      const entry = (id: string) => ({
        id,
        prompt: `Convert ${id} inches.`,
        expected_output: "2.54",
        verified: true,
      });
      const ids = Array.from({ length: 15 }, (_, index) => `c${String(index).padStart(2, "0")}`);
      NodeFS.writeFileSync(
        target,
        JSON.stringify({ skill_name: "unit-converter", evals: ids.map(entry) }),
      );
      const store = yield* makeSkillEvalStore(stateDir);
      const first = yield* store.loadCases(location(true));
      const split = first.caseSet.cases.map((c, index) => ({
        ...c,
        split: index < 6 ? ("holdout" as const) : ("dev" as const),
      }));
      yield* store.freezeSplit(location(true), split);

      NodeFS.writeFileSync(
        target,
        JSON.stringify({ skill_name: "unit-converter", evals: [...ids, "n-hand"].map(entry) }),
      );
      const loaded = yield* store.loadCases(location(true));
      const side = loaded.caseSet.cases.find((c) => c.id === "n-hand")?.split;
      expect(side).not.toBeNull();
      expect(loaded.caseSet.cases.slice(0, 15).map((c) => c.split)).toEqual(
        split.map((c) => c.split),
      );
      // Not frozen until a dev run freezes the new set.
      expect(loaded.caseSet.frozenSplit).toBe(false);
      const digest = yield* store.freezeSplit(location(true), loaded.caseSet.cases);
      const frozen = yield* store.loadCases(location(true));
      expect(frozen.caseSet.digest).toBe(digest);
      expect(frozen.caseSet.frozenSplit).toBe(true);
      expect(frozen.caseSet.cases.find((c) => c.id === "n-hand")?.split).toBe(side);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("stores the sides it freezes, so a later freeze never leaves a mixed split", () =>
    Effect.gen(function* () {
      const { stateDir, location } = setup();
      const store = yield* makeSkillEvalStore(stateDir);
      const cases = Array.from({ length: 15 }, (_, index) => evalCase(`c${index}`));
      yield* store.saveCases(location(false), cases, { confirm: true });
      const side = (holdout: (index: number) => boolean) =>
        cases.map((c, index) => ({
          ...c,
          split: holdout(index) ? ("holdout" as const) : ("dev" as const),
        }));
      yield* store.freezeSplit(
        location(false),
        side((index) => index < 6),
      );
      const redrawn = side((index) => index >= 9);
      const digest = yield* store.freezeSplit(location(false), redrawn);
      const loaded = yield* store.loadCases(location(false));
      expect(loaded.caseSet.digest).toBe(digest);
      expect(loaded.caseSet.frozenSplit).toBe(true);
      expect(loaded.caseSet.cases.map((c) => c.split)).toEqual(redrawn.map((c) => c.split));
    }).pipe(Effect.provide(layer)),
  );
});
