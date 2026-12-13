/**
 * `.specwithcode/workspace.yaml`: reading it into a {@link DesiredWorkspace}
 * and printing one back.
 *
 * The reader is strict. An unknown key is an error that names its place in the
 * file, so a typo never becomes a silently ignored setting. A secret value is
 * refused wherever one could go: the file names where `apply` finds a secret
 * (`env:NAME` or `file:PATH`) and never holds one.
 *
 * @module configAsCode/manifest
 */
import { parse, stringify } from "yaml";

import {
  type DesiredConnection,
  type DesiredProject,
  type DesiredRoutine,
  type DesiredSkill,
  type DesiredWorkspace,
  type RoutineBrief,
  type RoutineCheck,
  type RoutineTrigger,
  type SecretReference,
  type TrackRow,
  type Tracks,
  TRACK_NAMES,
  splitModel,
  trackRow,
} from "./model.ts";

export const MANIFEST_PATH = ".specwithcode/workspace.yaml";
export const MANIFEST_VERSION = 1;
export const UNCHECKED_TARGET = "unchecked";

export interface ManifestIssue {
  /** Where in the file, such as `projects[0].routines[1].every`. */
  readonly path: string;
  readonly message: string;
}

export type ManifestResult =
  | { readonly ok: true; readonly workspace: DesiredWorkspace }
  | { readonly ok: false; readonly issues: ReadonlyArray<ManifestIssue> };

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/u;
const SECRET_REF = /^(env:[A-Za-z_][A-Za-z0-9_]*|file:.+)$/u;
/** Keys that would hold a secret's value. None of them is ever accepted. */
const SECRET_VALUE_KEYS = new Set([
  "secret",
  "value",
  "token",
  "password",
  "apikey",
  "api_key",
  "key",
]);
const DURATION_UNITS = [
  ["d", 86_400_000],
  ["h", 3_600_000],
  ["m", 60_000],
  ["s", 1_000],
] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `30m`, `2h`, `1d` or `90s` as milliseconds; null when it is none of them. */
export const durationMs = (value: string): number | null => {
  const match = /^(\d+)\s*(s|m|h|d)$/u.exec(value.trim().toLowerCase());
  if (match === null) return null;
  const unit = DURATION_UNITS.find(([name]) => name === match[2]);
  const amount = Number(match[1]) * (unit?.[1] ?? 0);
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
};

/** Milliseconds in the largest unit that divides them: 1800000 is `30m`. */
export const durationText = (ms: number): string => {
  for (const [name, size] of DURATION_UNITS) {
    if (ms % size === 0) return `${ms / size}${name}`;
  }
  return `${Math.ceil(ms / 1_000)}s`;
};

class Reader {
  readonly issues: Array<ManifestIssue> = [];

  fail(path: string, message: string): undefined {
    this.issues.push({ path, message });
    return undefined;
  }

  /** The record at `path` with only `allowed` keys, or undefined with an issue recorded. */
  record(
    value: unknown,
    path: string,
    allowed: ReadonlyArray<string>,
  ): Record<string, unknown> | undefined {
    if (!isRecord(value)) return this.fail(path, "must be a mapping of keys to values.");
    for (const key of Object.keys(value)) {
      if (allowed.includes(key)) continue;
      const at = path.length === 0 ? key : `${path}.${key}`;
      if (SECRET_VALUE_KEYS.has(key.toLowerCase())) {
        this.fail(
          at,
          "a secret value does not go in this file. Name where it is kept with secretRef: env:NAME or file:PATH.",
        );
      } else {
        this.fail(at, `is not a known key. Known here: ${allowed.join(", ")}.`);
      }
    }
    return value;
  }

  text(value: unknown, path: string, options?: { readonly max?: number }): string | undefined {
    if (typeof value !== "string" || value.trim().length === 0) {
      return this.fail(path, "must be text that is not empty.");
    }
    if (options?.max !== undefined && value.length > options.max) {
      return this.fail(path, `must be at most ${options.max} characters.`);
    }
    return value.trim();
  }

  flag(value: unknown, path: string, fallback: boolean): boolean {
    if (value === undefined) return fallback;
    if (typeof value === "boolean") return value;
    this.fail(path, "must be true or false.");
    return fallback;
  }

  list(value: unknown, path: string): ReadonlyArray<unknown> {
    if (value === undefined) return [];
    if (Array.isArray(value)) return value;
    this.fail(path, "must be a list.");
    return [];
  }

  whole(value: unknown, path: string, minimum: number, maximum: number): number | undefined {
    if (typeof value !== "number" || !Number.isInteger(value) || value < minimum || value > maximum)
      return this.fail(path, `must be a whole number from ${minimum} to ${maximum}.`);
    return value;
  }
}

const readSecretReference = (
  reader: Reader,
  value: unknown,
  path: string,
): SecretReference | undefined => {
  const bad = () =>
    reader.fail(
      path,
      "a secret value does not go in this file. Use secretRef: env:NAME or file:PATH, which apply reads on the machine.",
    );
  if (typeof value === "string") {
    return SECRET_REF.test(value) ? { secretRef: value, secretVersion: 1 } : bad();
  }
  if (!isRecord(value)) return bad();
  const record = reader.record(value, path, ["secretRef", "secretVersion"]);
  if (record === undefined) return undefined;
  if (typeof record.secretRef !== "string" || !SECRET_REF.test(record.secretRef)) {
    return reader.fail(`${path}.secretRef`, "must be env:NAME or file:PATH.");
  }
  const version =
    record.secretVersion === undefined
      ? 1
      : reader.whole(record.secretVersion, `${path}.secretVersion`, 1, 1_000_000);
  return version === undefined
    ? undefined
    : { secretRef: record.secretRef, secretVersion: version };
};

const readTrackRow = (reader: Reader, value: unknown, path: string): TrackRow | undefined => {
  const modelOf = (text: unknown, at: string) => {
    const model = reader.text(text, at);
    if (model === undefined) return undefined;
    return splitModel(model) === null
      ? reader.fail(at, `"${model}" must be <provider>/<model>, such as codex/gpt-6.2.`)
      : model;
  };
  if (typeof value === "string") {
    const model = modelOf(value, path);
    return model === undefined ? undefined : trackRow(model);
  }
  const record = reader.record(value, path, ["model", "ultracode", "options"]);
  if (record === undefined) return undefined;
  const model = modelOf(record.model, `${path}.model`);
  const options: Record<string, string | boolean> = {};
  if (record.options !== undefined) {
    if (!isRecord(record.options)) {
      reader.fail(`${path}.options`, "must be a mapping of option ids to text or true/false.");
    } else {
      for (const [id, option] of Object.entries(record.options)) {
        if (typeof option === "string" || typeof option === "boolean") options[id] = option;
        else reader.fail(`${path}.options.${id}`, "must be text, true or false.");
      }
    }
  }
  // Off is the option's absence, as the app saves it.
  if (reader.flag(record.ultracode, `${path}.ultracode`, false)) options.ultracode = true;
  else if (record.ultracode === false) delete options.ultracode;
  return model === undefined ? undefined : trackRow(model, options);
};

const readTracks = (reader: Reader, value: unknown, path: string): Tracks => {
  if (value === undefined) return {};
  const record = reader.record(value, path, TRACK_NAMES);
  if (record === undefined) return {};
  const tracks: { -readonly [Name in keyof Tracks]: Tracks[Name] } = {};
  for (const name of TRACK_NAMES) {
    if (record[name] === undefined) continue;
    const rows = reader
      .list(record[name], `${path}.${name}`)
      .map((row, index) => readTrackRow(reader, row, `${path}.${name}[${index}]`))
      .filter((row): row is TrackRow => row !== undefined);
    if (rows.length > 8) reader.fail(`${path}.${name}`, "holds at most 8 models.");
    tracks[name] = rows;
  }
  return tracks;
};

const readWeekdays = (
  reader: Reader,
  value: unknown,
  path: string,
): ReadonlyArray<number> | undefined => {
  const days: Array<number> = [];
  for (const [index, entry] of reader.list(value, path).entries()) {
    const named =
      typeof entry === "string"
        ? WEEKDAYS.indexOf(entry.trim().toLowerCase().slice(0, 3) as (typeof WEEKDAYS)[number])
        : typeof entry === "number" && Number.isInteger(entry) && entry >= 0 && entry <= 6
          ? entry
          : -1;
    if (named < 0) reader.fail(`${path}[${index}]`, "must be a day: mon, tue, ... or 0 to 6.");
    else if (!days.includes(named)) days.push(named);
  }
  return days.length === 0 ? undefined : days.toSorted((left, right) => left - right);
};

const TRIGGER_KEYS = ["every", "at", "once", "manual", "webhook"] as const;

const readTrigger = (
  reader: Reader,
  record: Record<string, unknown>,
  path: string,
): { readonly trigger: RoutineTrigger; readonly secret: SecretReference | null } | undefined => {
  const chosen = TRIGGER_KEYS.filter(
    (key) => record[key] !== undefined && record[key] !== false && record[key] !== null,
  );
  if (chosen.length !== 1) {
    return reader.fail(
      path,
      chosen.length === 0
        ? "needs one trigger: every, at (with weekdays or monthly), once, manual or webhook."
        : `names ${chosen.length} triggers (${chosen.join(", ")}); keep one.`,
    );
  }
  const [kind] = chosen;
  if (kind !== "at" && (record.weekdays !== undefined || record.monthly !== undefined)) {
    reader.fail(path, "weekdays and monthly go with at.");
  }
  if (kind === "every") {
    const text = reader.text(record.every, `${path}.every`);
    if (text === undefined) return undefined;
    const everyMs = durationMs(text);
    return everyMs === null || everyMs < 60_000
      ? reader.fail(
          `${path}.every`,
          "must be a number and a unit, at least one minute: 5m, 2h or 1d.",
        )
      : { trigger: { type: "interval", everyMs }, secret: null };
  }
  if (kind === "once") {
    const at = reader.text(record.once, `${path}.once`);
    if (at === undefined) return undefined;
    return /(?:Z|[+-]\d{2}:\d{2})$/u.test(at) && Number.isFinite(Date.parse(at))
      ? { trigger: { type: "once", at }, secret: null }
      : reader.fail(
          `${path}.once`,
          "must be a date and time with an offset or Z, such as 2027-01-15T09:00:00-05:00.",
        );
  }
  if (kind === "manual") {
    return record.manual === true
      ? { trigger: { type: "manual" }, secret: null }
      : reader.fail(`${path}.manual`, "must be true.");
  }
  if (kind === "at") {
    const timeOfDay = reader.text(record.at, `${path}.at`);
    if (timeOfDay === undefined) return undefined;
    if (!TIME_OF_DAY.test(timeOfDay)) {
      return reader.fail(`${path}.at`, 'must be a 24-hour time in quotes, such as "09:30".');
    }
    if (record.monthly !== undefined) {
      if (record.weekdays !== undefined) reader.fail(path, "monthly and weekdays do not combine.");
      const dayOfMonth = reader.whole(record.monthly, `${path}.monthly`, 1, 28);
      return dayOfMonth === undefined
        ? undefined
        : { trigger: { type: "monthly", dayOfMonth, timeOfDay }, secret: null };
    }
    const weekdays = readWeekdays(reader, record.weekdays, `${path}.weekdays`);
    return {
      trigger: { type: "fixed_time", timeOfDay, ...(weekdays === undefined ? {} : { weekdays }) },
      secret: null,
    };
  }
  if (record.webhook === true) {
    return {
      trigger: { type: "webhook", signature: null, maxDeliveryAgeMinutes: null, github: null },
      secret: null,
    };
  }
  const webhook = reader.record(record.webhook, `${path}.webhook`, [
    "signature",
    "maxDeliveryAgeMinutes",
    "github",
  ]);
  if (webhook === undefined) return undefined;
  let signature: Extract<RoutineTrigger, { type: "webhook" }>["signature"] = null;
  let secret: SecretReference | null = null;
  if (webhook.signature !== undefined && webhook.signature !== null) {
    const at = `${path}.webhook.signature`;
    const fields = reader.record(webhook.signature, at, [
      "header",
      "encoding",
      "prefix",
      "secretRef",
      "secretVersion",
    ]);
    if (fields !== undefined) {
      const header = reader.text(fields.header, `${at}.header`, { max: 120 });
      const encoding =
        fields.encoding === undefined || fields.encoding === "hex"
          ? ("hex" as const)
          : fields.encoding === "base64"
            ? ("base64" as const)
            : reader.fail(`${at}.encoding`, "must be hex or base64.");
      const prefix = typeof fields.prefix === "string" ? fields.prefix : "";
      if (fields.prefix !== undefined && typeof fields.prefix !== "string") {
        reader.fail(`${at}.prefix`, "must be text.");
      }
      if (fields.secretRef === undefined) {
        reader.fail(`${at}.secretRef`, "is needed: env:NAME or file:PATH for the signing secret.");
      } else {
        secret =
          readSecretReference(
            reader,
            {
              secretRef: fields.secretRef,
              ...(fields.secretVersion === undefined
                ? {}
                : { secretVersion: fields.secretVersion }),
            },
            at,
          ) ?? null;
      }
      if (header !== undefined && encoding !== undefined) signature = { header, encoding, prefix };
    }
  }
  const maxDeliveryAgeMinutes =
    webhook.maxDeliveryAgeMinutes === undefined || webhook.maxDeliveryAgeMinutes === null
      ? null
      : (reader.whole(
          webhook.maxDeliveryAgeMinutes,
          `${path}.webhook.maxDeliveryAgeMinutes`,
          1,
          10_080,
        ) ?? null);
  const github =
    webhook.github === undefined || webhook.github === null
      ? null
      : (reader.record(webhook.github, `${path}.webhook.github`, [
          "repositories",
          "authors",
          "cooldownMinutes",
        ]) ?? null);
  return { trigger: { type: "webhook", signature, maxDeliveryAgeMinutes, github }, secret };
};

const readCheck = (reader: Reader, value: unknown, path: string): RoutineCheck | null => {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") {
    const command = reader.text(value, path);
    return command === undefined ? null : { command };
  }
  const record = reader.record(value, path, ["command", "timeoutMs", "stopAfterPass"]);
  if (record === undefined) return null;
  const command = reader.text(record.command, `${path}.command`);
  const timeoutMs =
    record.timeoutMs === undefined
      ? undefined
      : reader.whole(record.timeoutMs, `${path}.timeoutMs`, 1_000, 600_000);
  if (command === undefined) return null;
  return {
    command,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(reader.flag(record.stopAfterPass, `${path}.stopAfterPass`, false)
      ? { stopAfterPass: true }
      : {}),
  };
};

const readBrief = (reader: Reader, value: unknown, path: string): RoutineBrief | null => {
  if (value === undefined || value === null) return null;
  const record = reader.record(value, path, ["inputs", "output", "prepareOnly"]);
  if (record === undefined) return null;
  const inputs = reader.list(record.inputs, `${path}.inputs`).flatMap((entry, index) => {
    const at = `${path}.inputs[${index}]`;
    const input = reader.record(entry, at, ["label", "location"]);
    if (input === undefined) return [];
    const label = reader.text(input.label, `${at}.label`, { max: 80 });
    const location = reader.text(input.location, `${at}.location`, { max: 500 });
    return label === undefined || location === undefined ? [] : [{ label, location }];
  });
  if (inputs.length > 8) reader.fail(`${path}.inputs`, "holds at most 8 inputs.");
  const output =
    record.output === undefined || record.output === null
      ? null
      : (reader.text(record.output, `${path}.output`) ?? null);
  return {
    inputs,
    output,
    prepareOnly: reader.flag(record.prepareOnly, `${path}.prepareOnly`, false),
  };
};

const ROUTINE_KEYS = [
  "name",
  "id",
  "prompt",
  "enabled",
  "every",
  "at",
  "weekdays",
  "monthly",
  "once",
  "manual",
  "webhook",
  "check",
  "brief",
  "model",
  "deletionProtection",
] as const;

const readRoutine = (reader: Reader, value: unknown, path: string): DesiredRoutine | undefined => {
  const record = reader.record(value, path, ROUTINE_KEYS);
  if (record === undefined) return undefined;
  const name = reader.text(record.name, `${path}.name`, { max: 200 });
  const prompt = reader.text(record.prompt, `${path}.prompt`);
  const trigger = readTrigger(reader, record, path);
  const id = record.id === undefined ? undefined : reader.text(record.id, `${path}.id`);
  const model =
    record.model === undefined || record.model === null
      ? null
      : (readTrackRow(reader, record.model, `${path}.model`) ?? null);
  const check = readCheck(reader, record.check, `${path}.check`);
  const brief = readBrief(reader, record.brief, `${path}.brief`);
  const enabled = reader.flag(record.enabled, `${path}.enabled`, true);
  const deletionProtection = reader.flag(
    record.deletionProtection,
    `${path}.deletionProtection`,
    true,
  );
  if (name === undefined || prompt === undefined || trigger === undefined) return undefined;
  return {
    name,
    ...(id === undefined ? {} : { id }),
    prompt,
    enabled,
    trigger: trigger.trigger,
    check,
    brief,
    model,
    deletionProtection,
    signatureSecret: trigger.secret,
  };
};

const readConnection = (
  reader: Reader,
  value: unknown,
  path: string,
): DesiredConnection | undefined => {
  const record = reader.record(value, path, [
    "id",
    "name",
    "command",
    "args",
    "env",
    "allowedTools",
  ]);
  if (record === undefined) return undefined;
  const id = reader.text(record.id, `${path}.id`, { max: 240 });
  const command = reader.text(record.command, `${path}.command`, { max: 1024 });
  const name =
    record.name === undefined ? id : reader.text(record.name, `${path}.name`, { max: 240 });
  const args = reader.list(record.args, `${path}.args`).flatMap((arg, index) => {
    if (typeof arg === "string") return [arg];
    if (typeof arg === "number" || typeof arg === "boolean") return [String(arg)];
    reader.fail(`${path}.args[${index}]`, "must be text.");
    return [];
  });
  const env: Record<string, SecretReference | null> = {};
  if (record.env !== undefined) {
    if (!isRecord(record.env)) {
      reader.fail(`${path}.env`, "must map variable names to where their values are kept.");
    } else {
      for (const [key, entry] of Object.entries(record.env)) {
        env[key] =
          entry === null
            ? null
            : (readSecretReference(reader, entry, `${path}.env.${key}`) ?? null);
      }
    }
  }
  const allowedTools = reader
    .list(record.allowedTools, `${path}.allowedTools`)
    .flatMap((tool, index) => {
      const text = reader.text(tool, `${path}.allowedTools[${index}]`, { max: 240 });
      return text === undefined ? [] : [text];
    });
  if (id === undefined || command === undefined || name === undefined) return undefined;
  return {
    id,
    name,
    command,
    args,
    envKeys: Object.keys(env).toSorted(),
    env,
    allowedTools: allowedTools.toSorted(),
  };
};

const readSkill = (reader: Reader, value: unknown, path: string): DesiredSkill | undefined => {
  if (typeof value === "string") {
    const name = reader.text(value, path);
    return name === undefined ? undefined : { name };
  }
  const record = reader.record(value, path, ["name", "repo"]);
  if (record === undefined) return undefined;
  const name = reader.text(record.name, `${path}.name`);
  const repo = record.repo === undefined ? undefined : reader.text(record.repo, `${path}.repo`);
  return name === undefined ? undefined : { name, ...(repo === undefined ? {} : { repo }) };
};

export interface ManifestLocation {
  /** The folder a relative project `folder` is resolved against: the repository root. */
  readonly root: string;
  readonly resolve: (root: string, folder: string) => string;
}

const readProject = (
  reader: Reader,
  value: unknown,
  path: string,
  location: ManifestLocation,
): DesiredProject | undefined => {
  const record = reader.record(value, path, [
    "name",
    "folder",
    "worktrees",
    "deletionProtection",
    "tracks",
    "routines",
    "connections",
    "skills",
  ]);
  if (record === undefined) return undefined;
  const name = reader.text(record.name, `${path}.name`, { max: 200 });
  const folderText = reader.text(record.folder, `${path}.folder`);
  const collect = <A>(
    key: string,
    read: (reader: Reader, value: unknown, path: string) => A | undefined,
  ) =>
    reader
      .list(record[key], `${path}.${key}`)
      .map((entry, index) => read(reader, entry, `${path}.${key}[${index}]`))
      .filter((entry): entry is A => entry !== undefined);
  const routines = collect("routines", readRoutine);
  const connections = collect("connections", readConnection);
  const skills = collect("skills", readSkill);
  const tracks = readTracks(reader, record.tracks, `${path}.tracks`);
  const worktrees =
    record.worktrees === undefined
      ? undefined
      : reader.flag(record.worktrees, `${path}.worktrees`, false);
  const deletionProtection = reader.flag(
    record.deletionProtection,
    `${path}.deletionProtection`,
    true,
  );
  if (name === undefined || folderText === undefined) return undefined;
  return {
    name,
    folder: location.resolve(location.root, folderText),
    folderText,
    ...(worktrees === undefined ? {} : { worktrees }),
    deletionProtection,
    tracks,
    routines,
    connections,
    skills,
  };
};

/** A manifest's text as what it asks for, or every problem in it with its place. */
export const parseManifest = (text: string, location: ManifestLocation): ManifestResult => {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (cause) {
    return {
      ok: false,
      issues: [
        {
          path: "",
          message: `is not valid YAML: ${cause instanceof Error ? cause.message.split("\n")[0] : "it could not be read"}`,
        },
      ],
    };
  }
  const reader = new Reader();
  const root = reader.record(raw, "", [
    "version",
    "target",
    "tracks",
    "skills",
    "teamRules",
    "projects",
  ]);
  if (root === undefined) return { ok: false, issues: reader.issues };
  if (root.version !== MANIFEST_VERSION) {
    reader.fail("version", `must be ${MANIFEST_VERSION}.`);
  }
  let target: string | undefined;
  if (root.target === UNCHECKED_TARGET) {
    target = UNCHECKED_TARGET;
  } else if (root.target === undefined) {
    reader.fail(
      "target",
      `is needed: the machine this file is for, as target: { environmentId: <id> }, or the word ${UNCHECKED_TARGET}. \`export\` writes it.`,
    );
  } else {
    const record = reader.record(root.target, "target", ["environmentId"]);
    target =
      record === undefined ? undefined : reader.text(record.environmentId, "target.environmentId");
  }
  const tracks = readTracks(reader, root.tracks, "tracks");
  let skillInstallScope: DesiredWorkspace["skillInstallScope"];
  if (root.skills !== undefined) {
    const skills = reader.record(root.skills, "skills", ["installScope"]);
    if (skills?.installScope === "user" || skills?.installScope === "project") {
      skillInstallScope = skills.installScope;
    } else if (skills?.installScope !== undefined) {
      reader.fail("skills.installScope", "must be user or project.");
    }
  }
  const teamRules =
    root.teamRules === undefined ? undefined : reader.text(root.teamRules, "teamRules");
  const projects = reader
    .list(root.projects, "projects")
    .map((project, index) => readProject(reader, project, `projects[${index}]`, location))
    .filter((project): project is DesiredProject => project !== undefined);
  if (reader.issues.length > 0 || target === undefined) return { ok: false, issues: reader.issues };
  return {
    ok: true,
    workspace: {
      target,
      tracks,
      ...(skillInstallScope === undefined ? {} : { skillInstallScope }),
      ...(teamRules === undefined ? {} : { teamRules }),
      projects,
    },
  };
};

const printTrackRow = (row: TrackRow): unknown => {
  const { ultracode, ...options } = row.options;
  if (ultracode !== true && Object.keys(options).length === 0) return row.model;
  return {
    model: row.model,
    ...(ultracode === true ? { ultracode: true } : {}),
    ...(Object.keys(options).length === 0 ? {} : { options }),
  };
};

const printTracks = (tracks: Tracks): Record<string, unknown> | undefined => {
  const printed: Record<string, unknown> = {};
  for (const name of TRACK_NAMES) {
    const rows = tracks[name];
    if (rows !== undefined) printed[name] = rows.map(printTrackRow);
  }
  return Object.keys(printed).length === 0 ? undefined : printed;
};

const printTrigger = (routine: DesiredRoutine): Record<string, unknown> => {
  const { trigger } = routine;
  switch (trigger.type) {
    case "interval":
      return { every: durationText(trigger.everyMs) };
    case "fixed_time":
      return {
        at: trigger.timeOfDay,
        ...(trigger.weekdays === undefined
          ? {}
          : { weekdays: trigger.weekdays.map((day) => WEEKDAYS[day] ?? String(day)) }),
      };
    case "monthly":
      return { at: trigger.timeOfDay, monthly: trigger.dayOfMonth };
    case "once":
      return { once: trigger.at };
    case "manual":
      return { manual: true };
    case "webhook": {
      const body = {
        ...(trigger.signature === null
          ? {}
          : {
              signature: {
                header: trigger.signature.header,
                encoding: trigger.signature.encoding,
                ...(trigger.signature.prefix.length === 0
                  ? {}
                  : { prefix: trigger.signature.prefix }),
                secretRef: routine.signatureSecret?.secretRef ?? "env:WEBHOOK_SIGNING_SECRET",
                ...((routine.signatureSecret?.secretVersion ?? 1) === 1
                  ? {}
                  : { secretVersion: routine.signatureSecret?.secretVersion }),
              },
            }),
        ...(trigger.maxDeliveryAgeMinutes === null
          ? {}
          : { maxDeliveryAgeMinutes: trigger.maxDeliveryAgeMinutes }),
        ...(trigger.github === null ? {} : { github: trigger.github }),
      };
      return { webhook: Object.keys(body).length === 0 ? true : body };
    }
  }
};

const printSecret = (reference: SecretReference): unknown =>
  reference.secretVersion === 1 ? reference.secretRef : { ...reference };

const drop = (value: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(value).filter(([, inner]) => inner !== undefined));

/** A workspace as manifest text. The same workspace always prints the same text. */
export const printManifest = (workspace: DesiredWorkspace): string => {
  const document = drop({
    version: MANIFEST_VERSION,
    target:
      workspace.target === UNCHECKED_TARGET
        ? UNCHECKED_TARGET
        : { environmentId: workspace.target },
    tracks: printTracks(workspace.tracks),
    skills:
      workspace.skillInstallScope === undefined
        ? undefined
        : { installScope: workspace.skillInstallScope },
    teamRules: workspace.teamRules,
    projects: workspace.projects.map((project) =>
      drop({
        name: project.name,
        folder: project.folderText,
        worktrees: project.worktrees,
        deletionProtection: project.deletionProtection ? undefined : false,
        tracks: printTracks(project.tracks),
        routines:
          project.routines.length === 0
            ? undefined
            : project.routines.map((routine) =>
                drop({
                  name: routine.name,
                  id: routine.id,
                  prompt: routine.prompt,
                  ...printTrigger(routine),
                  enabled: routine.enabled ? undefined : false,
                  model: routine.model === null ? undefined : printTrackRow(routine.model),
                  check: routine.check ?? undefined,
                  brief: routine.brief ?? undefined,
                  deletionProtection: routine.deletionProtection ? undefined : false,
                }),
              ),
        connections:
          project.connections.length === 0
            ? undefined
            : project.connections.map((connection) =>
                drop({
                  id: connection.id,
                  name: connection.name === connection.id ? undefined : connection.name,
                  command: connection.command,
                  args: connection.args.length === 0 ? undefined : connection.args,
                  env:
                    connection.envKeys.length === 0
                      ? undefined
                      : Object.fromEntries(
                          connection.envKeys.map((key) => {
                            const reference = connection.env[key];
                            return [
                              key,
                              reference === null || reference === undefined
                                ? `env:${key}`
                                : printSecret(reference),
                            ];
                          }),
                        ),
                  allowedTools:
                    connection.allowedTools.length === 0 ? undefined : connection.allowedTools,
                }),
              ),
        skills:
          project.skills.length === 0
            ? undefined
            : project.skills.map((skill) =>
                skill.repo === undefined ? skill.name : { name: skill.name, repo: skill.repo },
              ),
      }),
    ),
  });
  return stringify(document, { lineWidth: 0 });
};
