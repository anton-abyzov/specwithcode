// CLI output is JSON for scripts, and tool arguments arrive as JSON text.
// @effect-diagnostics preferSchemaOverJson:off
/**
 * What the tool-backed CLI verbs share: flags, references to projects and
 * threads, argument parsing, tables and exit codes.
 *
 * Exit codes for these verbs: 0 done, 1 refused or failed, 2 timed out while
 * waiting (the work itself keeps running).
 *
 * @module toolCommand
 */
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { Flag } from "effect/cli";

import { type StudioMcpSession, StudioMcpError, studioMcpFlags } from "./studioMcpClient.ts";

export const TOOL_EXIT_TIMED_OUT = 2;

export const jsonFlag = Flag.Boolean("json").pipe(
  Flag.withDescription("Print the tool's own result as JSON, for scripts and agents."),
  Flag.withDefault(false),
);

export const toolFlags = { ...studioMcpFlags, json: jsonFlag } as const;

export const usageError = (reason: string) => new StudioMcpError({ kind: "usage", reason });

export const printJson = (value: unknown) => Console.log(JSON.stringify(value, null, 2));

export const setExitCode = (code: number) =>
  Effect.sync(() => {
    process.exitCode = code;
  });

/**
 * Ends a tool-backed verb on a refusal or a failure with one plain line on
 * standard error and exit 1, in place of a logged stack trace.
 */
export const reportToolErrors = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.catchIf(
      (error): error is Extract<E, StudioMcpError> =>
        isRecord(error) && error._tag === "StudioMcpError",
      (error) => Console.error(error.message).pipe(Effect.andThen(setExitCode(1))),
    ),
  );

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const text = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : typeof value === "number" ? String(value) : fallback;

const DURATION_UNITS: Readonly<Record<string, number>> = {
  ms: 1,
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

/** `90s`, `10m`, `2h`, `1d` or `1500ms` as milliseconds; null when it is none of them. */
export const parseDurationMs = (value: string): number | null => {
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)$/u.exec(value.trim().toLowerCase());
  if (match === null) return null;
  const amount = Number(match[1]) * DURATION_UNITS[match[2]!]!;
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount) : null;
};

const parseScalar = (raw: string): unknown => {
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (raw === "null") return null;
  if (/^-?\d+(?:\.\d+)?$/u.test(raw)) return Number(raw);
  if (/^[[{"]/u.test(raw)) {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return raw;
    }
  }
  return raw;
};

/**
 * Tool arguments from `--args '<json object>'` and `key=value` pairs; pairs
 * win. A value that reads as JSON (number, true, false, null, object, array,
 * quoted string) is taken as that; `key:=text` keeps the text as it is.
 */
export const parseToolArguments = (
  pairs: ReadonlyArray<string>,
  argsJson: string | undefined,
):
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | { readonly ok: false; readonly reason: string } => {
  let base: Record<string, unknown> = {};
  if (argsJson !== undefined) {
    try {
      const parsed: unknown = JSON.parse(argsJson);
      if (!isRecord(parsed)) return { ok: false, reason: "--args must be a JSON object." };
      base = parsed;
    } catch {
      return { ok: false, reason: "--args is not valid JSON." };
    }
  }
  const merged: Record<string, unknown> = { ...base };
  for (const pair of pairs) {
    const literal = /^([A-Za-z_][\w.-]*):=(.*)$/su.exec(pair);
    if (literal !== null) {
      merged[literal[1]!] = literal[2]!;
      continue;
    }
    const match = /^([A-Za-z_][\w.-]*)=(.*)$/su.exec(pair);
    if (match === null) {
      return {
        ok: false,
        reason: `"${pair}" is not key=value. Pass tool arguments as key=value or with --args '<json>'.`,
      };
    }
    merged[match[1]!] = parseScalar(match[2]!);
  }
  return { ok: true, value: merged };
};

/** A left-aligned text table; the last column is never padded. */
export const table = (
  headers: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
): string => {
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.map((row) => (row[index] ?? "").length)),
  );
  const line = (cells: ReadonlyArray<string>) =>
    cells
      .map((cell, index) => (index === cells.length - 1 ? cell : cell.padEnd(widths[index]!)))
      .join("  ")
      .trimEnd();
  return [line(headers), ...rows.map(line)].join("\n");
};

export const oneLine = (value: string, max: number): string => {
  const flat = value.replace(/\s+/gu, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, Math.max(0, max - 1))}…`;
};

/**
 * What names a thread to the app's tools: its id as given, or the
 * `studio://thread/...` address out of a link a command printed. The address
 * is passed on whole and unchanged: the tools read it, and its escapes are
 * part of it.
 */
export const threadIdFromRef = (ref: string): string => {
  const link = /studio:\/\/thread\/[^)\s]+/u.exec(ref);
  return link === null ? ref.trim() : link[0];
};

/**
 * The id of a thread on this machine, for a tool that takes only an id: the id
 * as given, or the one in a `studio://thread/<id>` address. Null for the
 * address of a thread on another machine.
 */
export const localThreadIdFromRef = (ref: string): string | null => {
  const named = threadIdFromRef(ref);
  if (!named.startsWith("studio://thread/")) return named;
  const parts = named.slice("studio://thread/".length).split("/");
  if (parts.length !== 1 || parts[0]!.length === 0) return null;
  try {
    return decodeURIComponent(parts[0]!);
  } catch {
    return null;
  }
};

export interface ProjectRow {
  readonly id: string;
  readonly title: string;
  readonly workspaceRoot: string;
  /** The folder with its symlinks resolved, when it is on this machine and differs. */
  readonly realRoot?: string;
}

const withinFolder = (folder: string, child: string) => {
  const base = folder.replace(/[\\/]+$/u, "");
  return child === base || child.startsWith(`${base}/`) || child.startsWith(`${base}\\`);
};

const rootsOf = (project: ProjectRow) =>
  project.realRoot === undefined
    ? [project.workspaceRoot]
    : [project.workspaceRoot, project.realRoot];

/**
 * The project a `--project` value names: its id, its title (any case) or its
 * folder. With none given, the project whose folder holds the working
 * directory, the innermost when projects nest. Folders match in either
 * spelling, as stored or with symlinks resolved (`/tmp` and `/private/tmp`).
 */
export const matchProject = (input: {
  readonly projects: ReadonlyArray<ProjectRow>;
  readonly ref: string | undefined;
  /** The working directory, in each spelling it has. */
  readonly cwd: string | ReadonlyArray<string>;
  /** `ref` as an absolute path, in each spelling, when it could be one. */
  readonly refPath?: string | ReadonlyArray<string>;
}):
  | { readonly ok: true; readonly project: ProjectRow }
  | { readonly ok: false; readonly reason: string } => {
  const { projects } = input;
  const cwds = typeof input.cwd === "string" ? [input.cwd] : input.cwd;
  const refPaths =
    input.refPath === undefined
      ? []
      : typeof input.refPath === "string"
        ? [input.refPath]
        : input.refPath;
  const ref = input.ref?.trim();
  if (ref === undefined || ref.length === 0) {
    const holding = projects
      .filter((project) =>
        rootsOf(project).some((root) => cwds.some((cwd) => withinFolder(root, cwd))),
      )
      .toSorted((left, right) => right.workspaceRoot.length - left.workspaceRoot.length);
    return holding[0] === undefined
      ? {
          ok: false,
          reason: `No project holds ${cwds[0] ?? "this folder"}. Name one with --project <id, title or folder>; \`project list\` shows them.`,
        }
      : { ok: true, project: holding[0] };
  }
  const byId = projects.find((project) => project.id === ref);
  if (byId !== undefined) return { ok: true, project: byId };
  const byPath = projects.find((project) =>
    rootsOf(project).some((root) => root === ref || refPaths.includes(root)),
  );
  if (byPath !== undefined) return { ok: true, project: byPath };
  const byTitle = projects.filter((project) => project.title.toLowerCase() === ref.toLowerCase());
  if (byTitle.length === 1) return { ok: true, project: byTitle[0]! };
  return {
    ok: false,
    reason:
      byTitle.length > 1
        ? `${byTitle.length} projects are titled "${ref}". Name one by id: ${byTitle.map((project) => project.id).join(", ")}.`
        : `No project matches "${ref}". \`project list\` shows ids, titles and folders.`,
  };
};

/** Every project the app offers this caller, all pages. */
export const listProjects = (session: StudioMcpSession) =>
  Effect.gen(function* () {
    const projects: Array<ProjectRow> = [];
    let cursor: number | undefined;
    for (let page = 0; page < 50; page += 1) {
      const result = yield* session.callTool("studio_project_list", {
        limit: 100,
        ...(cursor === undefined ? {} : { cursor }),
      });
      const listed = isRecord(result) && Array.isArray(result.projects) ? result.projects : [];
      for (const project of listed) {
        if (!isRecord(project) || typeof project.id !== "string") continue;
        if (project.deletedAt !== null && project.deletedAt !== undefined) continue;
        projects.push({
          id: project.id,
          title: text(project.title),
          workspaceRoot: text(project.workspaceRoot),
        });
      }
      cursor =
        isRecord(result) && typeof result.nextCursor === "number" ? result.nextCursor : undefined;
      if (cursor === undefined) break;
    }
    return projects;
  });

/** A path as given and with its symlinks resolved, when that differs and it exists here. */
const spellings = (fs: FileSystem.FileSystem, path: string) =>
  fs.realPath(path).pipe(
    Effect.map((real) => (real === path ? [path] : [path, real])),
    Effect.orElseSucceed(() => [path]),
  );

export const resolveProject = (
  session: StudioMcpSession,
  ref: string | undefined,
  location: { readonly cwd: string; readonly resolve: (path: string) => string },
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const listed = yield* listProjects(session);
    const projects = yield* Effect.forEach(listed, (project) =>
      spellings(fs, project.workspaceRoot).pipe(
        Effect.map((roots) =>
          roots[1] === undefined ? project : { ...project, realRoot: roots[1] },
        ),
      ),
    );
    const matched = matchProject({
      projects,
      ref,
      cwd: yield* spellings(fs, location.cwd),
      ...(ref === undefined ? {} : { refPath: yield* spellings(fs, location.resolve(ref)) }),
    });
    return matched.ok ? matched.project : yield* usageError(matched.reason);
  });

/** All of standard input as text, for `-` in place of a message. */
export const readStdin = Effect.promise(async () => {
  const chunks: Array<Buffer> = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks).toString("utf8");
});

/** A message from its flag or argument; `-` reads standard input. */
export const messageFrom = (value: string | undefined) =>
  Effect.gen(function* () {
    if (value === undefined) return undefined;
    const message = value === "-" ? yield* readStdin : value;
    if (message.trim().length === 0) return yield* usageError("The message is empty.");
    return message;
  });
