/**
 * Where skill eval cases and runs live (increment 1928, AC-01, AC-04, AC-07).
 *
 * - Cases of a skill inside the project folder are read from
 *   `<skill>/evals/evals.json` (vskill format plus our optional fields) once
 *   that file exists. Saving there needs a confirmed preview: without
 *   `confirm` a save returns the unified diff and the absolute target path.
 * - Cases of any other skill, and production-derived cases of every skill,
 *   stay in app data: `stateDir/skill-evals/cases/<skill key>.json`. A
 *   production-derived case is never written to the skill folder.
 * - A split the app drew is kept in the same app-data record, with the digest
 *   that froze it, so a skill folder file needs no write to freeze a split.
 * - Runs: `stateDir/skill-evals/runs/<runId>/run.json` (what the client sees),
 *   `cases.json` (the frozen cases and grader settings, written before any
 *   call) and, for dev runs only, `outputs.jsonl` with the raw answers.
 * - Holdout looks per case-set digest: `stateDir/skill-evals/holdout-looks.json`.
 *
 * @module skillEvals/SkillEvalStore
 */
import {
  fromVskillEvals,
  SkillEvalCase,
  type SkillEvalCaseSet,
  SkillEvalRun,
  SkillEvalsError,
  type SkillEvalSkillRef,
  SkillEvalSplit,
  type SkillEvalsSaveCasesResult,
  VskillEvalsFile,
} from "@specweave-studio/contracts";
import { createTwoFilesPatch } from "diff";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import {
  type SkillEvalGraderProblem,
  type SkillEvalGraderProblemKind,
  validateGraders,
} from "./skillEvalGraders.ts";
import { digestCaseSet, SKILL_EVAL_MIN_CASES_FOR_SPLIT } from "./skillEvalSplit.ts";

/** Runs a read returns, newest first. */
export const SKILL_EVAL_RUNS_LISTED = 20;

/** A skill resolved to its folder, with where its cases may be saved. */
export interface SkillEvalLocation {
  readonly ref: SkillEvalSkillRef;
  /** The folder that holds SKILL.md, through links. */
  readonly skillFolder: string;
  /** The skill folder's listed base name: the name the CLI lists the copied skill under. */
  readonly skillName: string;
  /** The project root or thread worktree the skill was read in. */
  readonly cwd: string;
  /** True only for a skill inside the project folder that is not a plugin or package. */
  readonly savable: boolean;
  /** `<skillFolder>/evals/evals.json` when savable. */
  readonly targetPath: string | null;
  /** File name stem for app data. */
  readonly key: string;
}

/** A case that cannot be run as stored: a substring or malformed grader, or a broken entry. */
export interface SkillEvalStoredProblem {
  readonly caseId: string;
  readonly kind: SkillEvalGraderProblemKind | "invalid_case";
  readonly detail: string;
}

export interface SkillEvalLoadedCases {
  readonly caseSet: SkillEvalCaseSet;
  readonly problems: ReadonlyArray<SkillEvalStoredProblem>;
  /** Cases whose stored form has a split; the others carry a drawn split or none. */
  readonly explicitSplits: ReadonlySet<string>;
}

/** One raw answer of a dev cell; never written for a holdout run. */
export interface SkillEvalOutputRecord {
  readonly caseId: string;
  readonly arm: string;
  readonly repeat: number;
  readonly attempt: number;
  readonly text: string;
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

const segmentsOf = (relative: string) => relative.split(/[\\/]+/).filter((part) => part !== "");

/** Folder names that mark a skill another tool installed, not one the project owns. */
const FOREIGN_SEGMENTS = new Set(["node_modules", "plugins", ".git"]);

/**
 * Whether a skill folder may receive `evals/evals.json`: inside the project
 * folder, not under a plugin, package or git folder, and the project folder
 * is not the home folder or above it (where global installs live).
 */
export function skillFolderSavable(input: {
  readonly skillFolder: string;
  readonly projectFolder: string;
  readonly home: string;
  readonly userLevel: boolean;
  readonly relative: (from: string, to: string) => string;
}): boolean {
  if (input.userLevel) return false;
  const inside = input.relative(input.projectFolder, input.skillFolder);
  if (inside === "" || inside.startsWith("..") || /^[A-Za-z]:|^[\\/]/.test(inside)) return false;
  if (segmentsOf(inside).some((part) => FOREIGN_SEGMENTS.has(part.toLowerCase()))) return false;
  const homeFromProject = input.relative(input.projectFolder, input.home);
  // The project folder is the home folder or one of its ancestors.
  if (homeFromProject === "" || !homeFromProject.startsWith("..")) return false;
  return true;
}

/** A readable, collision-safe file stem for a skill's app data. */
export function skillEvalKey(ref: SkillEvalSkillRef, hashHex: string): string {
  const slug =
    ref.skill
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "skill";
  return `${slug}-${hashHex.slice(0, 16)}`;
}

const MANAGED_KEYS = new Set([
  "id",
  "name",
  "prompt",
  "expected_output",
  "grader",
  "checks",
  "split",
  "source",
  "group",
  "tags",
  "verified",
  "veto",
  "draftedBy",
]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const decodeVskill = Schema.decodeUnknownOption(VskillEvalsFile);
const decodeCase = Schema.decodeUnknownOption(SkillEvalCase);

/**
 * Reads a skill folder's `evals/evals.json`: vskill entries mapped with
 * `fromVskillEvals`, then our optional fields when present. A substring or
 * unknown grader is kept as a problem; the case reads as exact so it can be
 * shown, and a run is refused until it is fixed.
 */
export function parseSkillEvalsFile(text: string): {
  readonly cases: ReadonlyArray<SkillEvalCase>;
  readonly problems: ReadonlyArray<SkillEvalStoredProblem>;
  readonly explicitSplits: ReadonlySet<string>;
} {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {
      cases: [],
      problems: [{ caseId: "evals.json", kind: "invalid_case", detail: "evals.json is not JSON." }],
      explicitSplits: new Set(),
    };
  }
  const decoded = decodeVskill(raw);
  if (decoded._tag === "None") {
    return {
      cases: [],
      problems: [
        {
          caseId: "evals.json",
          kind: "invalid_case",
          detail: "evals.json needs skill_name and an evals list of prompts and expected outputs.",
        },
      ],
      explicitSplits: new Set(),
    };
  }
  const entries = (raw as { evals: ReadonlyArray<unknown> }).evals;
  const base = fromVskillEvals(decoded.value);
  const cases: SkillEvalCase[] = [];
  const problems: SkillEvalStoredProblem[] = [];
  const explicitSplits = new Set<string>();
  const seen = new Set<string>();
  base.forEach((mapped, index) => {
    const entry = isRecord(entries[index]) ? (entries[index] as Record<string, unknown>) : {};
    let id = mapped.id;
    for (let n = 2; seen.has(id); n += 1) id = `${mapped.id}-${n}`.slice(0, 100);
    seen.add(id);
    const rawGrader = typeof entry.grader === "string" ? entry.grader : "exact";
    const rawChecks = Array.isArray(entry.checks) ? entry.checks : [];
    for (const problem of validateGraders([
      {
        id,
        grader: rawGrader,
        expected: mapped.expected,
        checks: rawChecks.map((check) => ({
          path: isRecord(check) && typeof check.path === "string" ? check.path : "",
        })),
      },
    ])) {
      problems.push(problem satisfies SkillEvalGraderProblem);
    }
    const grader = rawGrader === "structured" ? "structured" : "exact";
    const candidate = {
      ...mapped,
      id,
      grader,
      checks: grader === "structured" ? rawChecks : [],
      ...(entry.split === "dev" || entry.split === "holdout" ? { split: entry.split } : {}),
      ...(typeof entry.source === "string" ? { source: entry.source } : {}),
      ...(typeof entry.group === "string" && entry.group.trim() !== ""
        ? { group: entry.group.trim() }
        : {}),
      ...(Array.isArray(entry.tags) ? { tags: entry.tags } : {}),
      ...(typeof entry.verified === "boolean" ? { verified: entry.verified } : {}),
      ...(typeof entry.veto === "boolean" ? { veto: entry.veto } : {}),
      ...(typeof entry.draftedBy === "string" && entry.draftedBy.trim() !== ""
        ? { draftedBy: entry.draftedBy.trim() }
        : {}),
    };
    const full = decodeCase(candidate);
    if (full._tag === "Some") {
      cases.push(full.value);
    } else {
      problems.push({
        caseId: id,
        kind: "invalid_case",
        detail: `Case ${id} has a field the app cannot read. Fix it in evals.json.`,
      });
      cases.push({ ...mapped, id });
    }
    if (entry.split === "dev" || entry.split === "holdout") explicitSplits.add(id);
  });
  return { cases, problems, explicitSplits };
}

/**
 * The text `evals/evals.json` gets: vskill keys plus our optional fields.
 * Keys this app does not manage (`files`, `assertions`, extra top-level keys)
 * are kept from the existing file, matched by case id.
 */
export function renderSkillEvalsFile(
  existingText: string | null,
  skillName: string,
  cases: ReadonlyArray<SkillEvalCase>,
): string {
  let top: Record<string, unknown> = {};
  const byId = new Map<string, Record<string, unknown>>();
  if (existingText !== null) {
    try {
      const raw: unknown = JSON.parse(existingText);
      if (isRecord(raw)) {
        top = raw;
        const decoded = decodeVskill(raw);
        if (decoded._tag === "Some" && Array.isArray(raw.evals)) {
          fromVskillEvals(decoded.value).forEach((mapped, index) => {
            const entry = (raw.evals as ReadonlyArray<unknown>)[index];
            if (isRecord(entry) && !byId.has(mapped.id)) byId.set(mapped.id, entry);
          });
        }
      }
    } catch {
      top = {};
    }
  }
  const evals = cases.map((evalCase) => {
    const previous = byId.get(evalCase.id) ?? {};
    const kept = Object.fromEntries(
      Object.entries(previous).filter(([key]) => !MANAGED_KEYS.has(key)),
    );
    // Keep a numeric vskill id numeric so Skill Studio still reads it.
    const id =
      typeof previous.id === "number" && String(previous.id) === evalCase.id
        ? previous.id
        : evalCase.id;
    return {
      id,
      ...(evalCase.name === undefined ? {} : { name: evalCase.name }),
      prompt: evalCase.prompt,
      expected_output: evalCase.expected,
      ...kept,
      grader: evalCase.grader,
      ...(evalCase.checks.length > 0 ? { checks: evalCase.checks } : {}),
      ...(evalCase.split === null ? {} : { split: evalCase.split }),
      source: evalCase.source,
      ...(evalCase.group === undefined ? {} : { group: evalCase.group }),
      ...(evalCase.tags.length > 0 ? { tags: evalCase.tags } : {}),
      verified: evalCase.verified,
      ...(evalCase.veto === undefined ? {} : { veto: evalCase.veto }),
      ...(evalCase.draftedBy === undefined ? {} : { draftedBy: evalCase.draftedBy }),
    };
  });
  const skill_name = typeof top.skill_name === "string" ? top.skill_name : skillName;
  return `${JSON.stringify({ ...top, skill_name, evals }, null, 2)}\n`;
}

// ---------------------------------------------------------------------------
// App data records
// ---------------------------------------------------------------------------

const AppDataCases = Schema.Struct({
  version: Schema.Literal(1),
  cases: Schema.Array(SkillEvalCase),
  /** Split sides the app drew, by case id. A side in the stored case wins. */
  splits: Schema.Record(Schema.String, SkillEvalSplit),
  /** Digest of the case set when its split was frozen. */
  frozenDigest: Schema.NullOr(Schema.String),
});
type AppDataCases = typeof AppDataCases.Type;
const AppDataCasesJson = Schema.fromJsonString(AppDataCases);
const decodeAppData = Schema.decodeUnknownEffect(AppDataCasesJson);
const encodeAppData = Schema.encodeEffect(AppDataCasesJson);
const emptyAppData: AppDataCases = { version: 1, cases: [], splits: {}, frozenDigest: null };

const OutputRecordJson = Schema.fromJsonString(
  Schema.Struct({
    caseId: Schema.String,
    arm: Schema.String,
    repeat: Schema.Number,
    attempt: Schema.Number,
    text: Schema.String,
  }),
);
const encodeOutput = Schema.encodeEffect(OutputRecordJson);
const HoldoutLooks = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Number));
const RunJson = Schema.fromJsonString(SkillEvalRun);
const CasesJson = Schema.fromJsonString(Schema.Array(SkillEvalCase));
const encodeRun = Schema.encodeEffect(RunJson);
const decodeRun = Schema.decodeUnknownEffect(RunJson);
const encodeRunCases = Schema.encodeEffect(CasesJson);
const encodeLooks = Schema.encodeEffect(HoldoutLooks);
const decodeLooks = Schema.decodeUnknownEffect(HoldoutLooks);

const sameSkill = (a: SkillEvalSkillRef, b: SkillEvalSkillRef) =>
  a.projectId === b.projectId &&
  a.skill === b.skill &&
  (a.userLevel === true) === (b.userLevel === true);

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export interface SkillEvalStoreShape {
  readonly key: (ref: SkillEvalSkillRef) => Effect.Effect<string, SkillEvalsError>;
  readonly loadCases: (
    location: SkillEvalLocation,
  ) => Effect.Effect<SkillEvalLoadedCases, SkillEvalsError>;
  readonly saveCases: (
    location: SkillEvalLocation,
    cases: ReadonlyArray<SkillEvalCase>,
    options: { readonly confirm: boolean; readonly expectedDigest?: string | undefined },
  ) => Effect.Effect<SkillEvalsSaveCasesResult, SkillEvalsError>;
  /** Records a drawn split and the digest that freezes it. */
  readonly freezeSplit: (
    location: SkillEvalLocation,
    cases: ReadonlyArray<SkillEvalCase>,
  ) => Effect.Effect<string, SkillEvalsError>;
  readonly writeRun: (run: SkillEvalRun) => Effect.Effect<void, SkillEvalsError>;
  readonly writeRunCases: (
    runId: string,
    cases: ReadonlyArray<SkillEvalCase>,
  ) => Effect.Effect<void, SkillEvalsError>;
  readonly appendOutput: (
    runId: string,
    record: SkillEvalOutputRecord,
  ) => Effect.Effect<void, SkillEvalsError>;
  /** Runs of this skill on disk, newest first. */
  readonly listRuns: (
    ref: SkillEvalSkillRef,
  ) => Effect.Effect<ReadonlyArray<SkillEvalRun>, SkillEvalsError>;
  /** The measured floor of the latest completed dev run on this digest, in points. */
  readonly devFloor: (
    ref: SkillEvalSkillRef,
    digest: string,
  ) => Effect.Effect<number | null, SkillEvalsError>;
  readonly holdoutLooks: (digest: string) => Effect.Effect<number, SkillEvalsError>;
  /** Counts one more holdout look and returns the new count. */
  readonly addHoldoutLook: (digest: string) => Effect.Effect<number, SkillEvalsError>;
}

export class SkillEvalStore extends Context.Service<SkillEvalStore, SkillEvalStoreShape>()(
  "specweave-studio/skillEvals/SkillEvalStore",
) {}

const readFailed = (cause: unknown, detail?: string) =>
  new SkillEvalsError({ reason: "read_failed", cause, ...(detail ? { detail } : {}) });
const writeFailed = (cause: unknown, detail?: string) =>
  new SkillEvalsError({ reason: "write_failed", cause, ...(detail ? { detail } : {}) });

/** Builds the store over `stateDir`. Tests pass a temporary folder. */
export const makeSkillEvalStore = Effect.fn("SkillEvalStore.make")(function* (stateDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const crypto = yield* Crypto.Crypto;
  const root = path.join(stateDir, "skill-evals");
  const casesDir = path.join(root, "cases");
  const runsDir = path.join(root, "runs");
  const looksFile = path.join(root, "holdout-looks.json");
  const lock = yield* Semaphore.make(1);
  const locked = <A, E, R>(effect: Effect.Effect<A, E, R>) => lock.withPermits(1)(effect);

  const readOptional = (file: string) =>
    fs.exists(file).pipe(
      Effect.flatMap((exists) => (exists ? fs.readFileString(file) : Effect.succeed(null))),
      Effect.mapError((cause) => readFailed(cause)),
    );

  const writeAtomic = (file: string, text: string) =>
    Effect.gen(function* () {
      yield* fs.makeDirectory(path.dirname(file), { recursive: true });
      const temp = `${file}.${yield* crypto.randomUUIDv4}.tmp`;
      yield* fs.writeFileString(temp, text, { mode: 0o600 });
      yield* fs.rename(temp, file).pipe(Effect.onError(() => fs.remove(temp).pipe(Effect.ignore)));
    }).pipe(Effect.mapError((cause) => writeFailed(cause)));

  const key: SkillEvalStoreShape["key"] = (ref) =>
    crypto
      .digest(
        "SHA-256",
        new TextEncoder().encode(
          `${ref.projectId}\0${ref.userLevel === true ? "user" : "project"}\0${ref.skill}`,
        ),
      )
      .pipe(
        Effect.map((bytes) =>
          skillEvalKey(
            ref,
            Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(""),
          ),
        ),
        Effect.mapError((cause) => readFailed(cause)),
      );

  const appDataFile = (location: SkillEvalLocation) => path.join(casesDir, `${location.key}.json`);

  const readAppData = (location: SkillEvalLocation) =>
    readOptional(appDataFile(location)).pipe(
      Effect.flatMap((text) =>
        text === null
          ? Effect.succeed({ record: emptyAppData, text: null as string | null })
          : decodeAppData(text).pipe(
              Effect.map((record) => ({ record, text: text as string | null })),
              Effect.mapError((cause) =>
                readFailed(cause, "The app's copy of these cases could not be read."),
              ),
            ),
      ),
    );

  const writeAppData = (location: SkillEvalLocation, record: AppDataCases) =>
    encodeAppData(record).pipe(
      Effect.mapError((cause) => writeFailed(cause)),
      Effect.flatMap((text) => writeAtomic(appDataFile(location), text)),
    );

  const renderAppData = (record: AppDataCases) =>
    encodeAppData(record).pipe(
      Effect.map((text) => `${JSON.stringify(JSON.parse(text), null, 2)}\n`),
      Effect.mapError((cause) => writeFailed(cause)),
    );

  const loadUnlocked = (location: SkillEvalLocation) =>
    Effect.gen(function* () {
      const { record } = yield* readAppData(location);
      const folderText =
        location.savable && location.targetPath !== null
          ? yield* readOptional(location.targetPath)
          : null;
      const fromFolder = folderText === null ? null : parseSkillEvalsFile(folderText);
      const local = record.cases;
      const stored = fromFolder
        ? [
            ...fromFolder.cases,
            // Production-derived cases never leave app data.
            ...local.filter(
              (c) =>
                c.source === "production-derived" &&
                !fromFolder.cases.some((other) => other.id === c.id),
            ),
          ]
        : local;
      const explicitSplits = new Set(
        fromFolder
          ? [
              ...fromFolder.explicitSplits,
              ...local
                .filter((c) => c.split !== null && c.source === "production-derived")
                .map((c) => c.id),
            ]
          : local
              .filter((c) => c.split !== null && record.splits[c.id] === undefined)
              .map((c) => c.id),
      );
      const cases = stored.map((c) =>
        c.split !== null ? c : { ...c, split: record.splits[c.id] ?? null },
      );
      const digest = digestCaseSet(cases);
      const frozenSplit =
        cases.length >= SKILL_EVAL_MIN_CASES_FOR_SPLIT &&
        cases.every((c) => c.split !== null) &&
        record.frozenDigest === digest;
      const caseSet: SkillEvalCaseSet = {
        skill: location.ref,
        cases,
        digest,
        frozenSplit,
        storage: fromFolder ? "skill-folder" : "app-data",
        savable: location.savable,
        targetPath: location.savable ? location.targetPath : null,
      };
      return {
        caseSet,
        problems: fromFolder?.problems ?? [],
        explicitSplits,
      } satisfies SkillEvalLoadedCases;
    });

  const loadCases: SkillEvalStoreShape["loadCases"] = (location) => locked(loadUnlocked(location));

  const saveCases: SkillEvalStoreShape["saveCases"] = (location, cases, options) =>
    locked(
      Effect.gen(function* () {
        const ids = new Set<string>();
        for (const evalCase of cases) {
          if (ids.has(evalCase.id)) {
            return yield* new SkillEvalsError({
              reason: "invalid",
              detail: `Two cases share the id ${evalCase.id}.`,
            });
          }
          ids.add(evalCase.id);
        }
        const current = yield* loadUnlocked(location);
        if (
          options.expectedDigest !== undefined &&
          options.expectedDigest !== current.caseSet.digest
        ) {
          return yield* new SkillEvalsError({
            reason: "stale",
            detail: "The cases changed since the preview. Review them again.",
          });
        }
        const { record, text: oldAppText } = yield* readAppData(location);
        const local = cases.filter((c) => c.source === "production-derived");
        const keptSplits = Object.fromEntries(
          Object.entries(record.splits).filter(([id]) => ids.has(id)),
        );

        if (location.savable && location.targetPath !== null) {
          const target = location.targetPath;
          const folderCases = cases.filter((c) => c.source !== "production-derived");
          const oldText = yield* readOptional(target);
          const newText = renderSkillEvalsFile(oldText, location.skillName, folderCases);
          const note =
            local.length === 0
              ? ""
              : `\n${local.length} production-derived ${local.length === 1 ? "case stays" : "cases stay"} in app data and ${local.length === 1 ? "is" : "are"} not written to the skill folder.\n`;
          if (!options.confirm) {
            const diff = createTwoFilesPatch(target, target, oldText ?? "", newText, "", "");
            return {
              saved: false,
              diff: `${diff}${note}`,
              targetPath: target,
              caseSet: current.caseSet,
            };
          }
          yield* writeAtomic(target, newText);
          yield* writeAppData(location, {
            ...record,
            cases: local,
            splits: keptSplits,
          });
          const reloaded = yield* loadUnlocked(location);
          return { saved: true, diff: null, targetPath: target, caseSet: reloaded.caseSet };
        }

        const next: AppDataCases = { ...record, cases: [...cases], splits: keptSplits };
        if (!options.confirm) {
          const file = appDataFile(location);
          const oldText = oldAppText === null ? "" : yield* renderAppData(record);
          const diff = createTwoFilesPatch(file, file, oldText, yield* renderAppData(next), "", "");
          return { saved: false, diff, targetPath: null, caseSet: current.caseSet };
        }
        yield* writeAppData(location, next);
        const reloaded = yield* loadUnlocked(location);
        return { saved: true, diff: null, targetPath: null, caseSet: reloaded.caseSet };
      }),
    );

  const freezeSplit: SkillEvalStoreShape["freezeSplit"] = (location, cases) =>
    locked(
      Effect.gen(function* () {
        const { record } = yield* readAppData(location);
        const splits: Record<string, "dev" | "holdout"> = {};
        for (const evalCase of cases)
          if (evalCase.split !== null) splits[evalCase.id] = evalCase.split;
        const digest = digestCaseSet(cases);
        // App-data cases carry their side themselves; folder cases carry it in the overlay.
        const appCases = record.cases.map((c) =>
          c.split === null && splits[c.id] !== undefined
            ? { ...c, split: splits[c.id] ?? null }
            : c,
        );
        yield* writeAppData(location, { ...record, cases: appCases, splits, frozenDigest: digest });
        return digest;
      }),
    );

  const runFolder = (runId: string) => path.join(runsDir, runId);

  const writeRun: SkillEvalStoreShape["writeRun"] = (run) =>
    encodeRun(run).pipe(
      Effect.mapError((cause) => writeFailed(cause)),
      Effect.flatMap((text) => writeAtomic(path.join(runFolder(run.runId), "run.json"), text)),
    );

  const writeRunCases: SkillEvalStoreShape["writeRunCases"] = (runId, cases) =>
    encodeRunCases(cases).pipe(
      Effect.mapError((cause) => writeFailed(cause)),
      Effect.flatMap((text) => writeAtomic(path.join(runFolder(runId), "cases.json"), text)),
    );

  const appendOutput: SkillEvalStoreShape["appendOutput"] = (runId, record) =>
    Effect.gen(function* () {
      yield* fs.makeDirectory(runFolder(runId), { recursive: true });
      yield* fs.writeFileString(
        path.join(runFolder(runId), "outputs.jsonl"),
        `${yield* encodeOutput(record)}\n`,
        { flag: "a", mode: 0o600 },
      );
    }).pipe(Effect.mapError((cause) => writeFailed(cause)));

  const listRuns: SkillEvalStoreShape["listRuns"] = (ref) =>
    Effect.gen(function* () {
      const exists = yield* fs.exists(runsDir).pipe(Effect.mapError((cause) => readFailed(cause)));
      if (!exists) return [];
      const names = yield* fs
        .readDirectory(runsDir)
        .pipe(Effect.mapError((cause) => readFailed(cause)));
      const runs = yield* Effect.forEach(
        names,
        (name) =>
          fs
            .readFileString(path.join(runsDir, name, "run.json"))
            .pipe(Effect.flatMap(decodeRun), Effect.option),
        { concurrency: 8 },
      );
      return runs
        .flatMap((run) =>
          run._tag === "Some" && sameSkill(run.value.skill, ref) ? [run.value] : [],
        )
        .sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0));
    });

  const devFloor: SkillEvalStoreShape["devFloor"] = (ref, digest) =>
    listRuns(ref).pipe(
      Effect.map((runs) => {
        const run = runs.find(
          (candidate) =>
            candidate.config.stage === "dev" &&
            candidate.status === "completed" &&
            candidate.caseSetDigest === digest &&
            candidate.summary?.measuredFloor !== null &&
            candidate.summary?.measuredFloor !== undefined,
        );
        return run?.summary?.measuredFloor ?? null;
      }),
    );

  const readLooks = readOptional(looksFile).pipe(
    Effect.flatMap((text) =>
      text === null
        ? Effect.succeed({} as Record<string, number>)
        : decodeLooks(text).pipe(Effect.mapError((cause) => readFailed(cause))),
    ),
  );

  const holdoutLooks: SkillEvalStoreShape["holdoutLooks"] = (digest) =>
    locked(readLooks.pipe(Effect.map((looks) => looks[digest] ?? 0)));

  const addHoldoutLook: SkillEvalStoreShape["addHoldoutLook"] = (digest) =>
    locked(
      Effect.gen(function* () {
        const looks = yield* readLooks;
        const count = (looks[digest] ?? 0) + 1;
        const text = yield* encodeLooks({ ...looks, [digest]: count }).pipe(
          Effect.mapError((cause) => writeFailed(cause)),
        );
        yield* writeAtomic(looksFile, text);
        return count;
      }),
    );

  return SkillEvalStore.of({
    key,
    loadCases,
    saveCases,
    freezeSplit,
    writeRun,
    writeRunCases,
    appendOutput,
    listRuns,
    devFloor,
    holdoutLooks,
    addHoldoutLook,
  });
});

export const layer = Layer.effect(
  SkillEvalStore,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    return yield* makeSkillEvalStore(config.stateDir);
  }),
);

/** Resolves a skill row's SKILL.md to a location. */
export const locateSkill = Effect.fn("SkillEvalStore.locateSkill")(function* (input: {
  readonly ref: SkillEvalSkillRef;
  readonly skillMdPath: string;
  readonly cwd: string;
  readonly home: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const store = yield* SkillEvalStore;
  const realOrSelf = (target: string) =>
    fs.realPath(target).pipe(Effect.orElseSucceed(() => target));
  const skillFolder = yield* realOrSelf(path.dirname(input.skillMdPath));
  const projectFolder = yield* realOrSelf(input.cwd);
  const home = yield* realOrSelf(input.home);
  const savable = skillFolderSavable({
    skillFolder,
    projectFolder,
    home,
    userLevel: input.ref.userLevel === true,
    relative: (from, to) => path.relative(from, to),
  });
  return {
    ref: input.ref,
    skillFolder,
    // The name the folder is listed under, before links are resolved.
    skillName: path.basename(path.dirname(input.skillMdPath)),
    cwd: input.cwd,
    savable,
    targetPath: savable ? path.join(skillFolder, "evals", "evals.json") : null,
    key: yield* store.key(input.ref),
  } satisfies SkillEvalLocation;
});
