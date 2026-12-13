// @effect-diagnostics nodeBuiltinImport:off -- Grant checks stat, open and rename the one granted file through node:fs.
/**
 * One-file grants for boards no project owns (1728 D-03).
 *
 * Only the desktop app's own process makes a grant, for a file the operating
 * system handed it (`LooseFileGrantHttp.ts`). A grant is a random 256-bit id
 * bound to the file's real path and to the desktop session that asked. It
 * lives in memory only: gone at restart, after 12 hours unused, when its
 * session is signed out, revoked or replaced, and the oldest unused one makes
 * room once there are 64.
 *
 * `projects.readLooseFile` and `projects.writeLooseFile` name a grant, never a
 * path, and are answered only for the desktop app's own session on a
 * connection from this machine. Anything else gets one refusal that says
 * nothing about the id. Before every read and save the file must still be the
 * granted one: a regular file, not a link, one name, not a protected file, in
 * the same real folder. A save is the locked replace project boards get.
 *
 * @module project/LooseFileGrants
 */
import {
  LOOSE_FILE_GRANT_MAX_PATH_LENGTH,
  LOOSE_FILE_REFUSAL,
  ProjectLooseFileError,
  type ProjectLooseFileFailure,
} from "@specweave-studio/contracts";
import {
  WHITEBOARD_LIMITS,
  isWhiteboardPath,
  parseWhiteboard,
} from "@specweave-studio/shared/officeWhiteboard";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import type { AuthSessionId } from "@specweave-studio/contracts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as WorkspaceSensitivePaths from "../workspace/WorkspaceSensitivePaths.ts";
import { replaceFileCompareAndSet } from "./OfficeArtifacts.ts";

export const MAX_LOOSE_FILE_GRANTS = 64;
export const LOOSE_FILE_GRANT_IDLE_MS = 12 * 60 * 60 * 1000;

export interface LooseFileGrant {
  readonly id: string;
  /** The file's real path when the grant was made; every use checks the file is still there. */
  readonly realPath: string;
  /** The path the operating system handed over, which the viewer may name when it follows changes. */
  readonly openedPath: string;
  readonly sessionId: string;
  lastUsedMs: number;
}

/** A fresh 256-bit id, URL-safe. */
const randomGrantId = () => NodeCrypto.randomBytes(32).toString("base64url");

/** The grant list itself, with its clock passed in so tests need not wait. */
export function makeLooseFileGrantTable(deps: {
  readonly now: () => number;
  readonly randomId?: () => string;
}) {
  const randomId = deps.randomId ?? randomGrantId;
  const grants = new Map<string, LooseFileGrant>();
  const sweep = (now: number) => {
    for (const [id, grant] of grants)
      if (now - grant.lastUsedMs >= LOOSE_FILE_GRANT_IDLE_MS) grants.delete(id);
  };
  return {
    issue: (input: {
      readonly realPath: string;
      readonly openedPath: string;
      readonly sessionId: string;
    }): string => {
      const now = deps.now();
      sweep(now);
      // Opening the same file again replaces its grant rather than adding a second one.
      for (const [id, grant] of grants)
        if (grant.sessionId === input.sessionId && grant.realPath === input.realPath)
          grants.delete(id);
      while (grants.size >= MAX_LOOSE_FILE_GRANTS) {
        let oldest: LooseFileGrant | null = null;
        for (const grant of grants.values())
          if (oldest === null || grant.lastUsedMs < oldest.lastUsedMs) oldest = grant;
        if (oldest === null) break;
        grants.delete(oldest.id);
      }
      const id = randomId();
      grants.set(id, { id, ...input, lastUsedMs: now });
      return id;
    },
    /** The grant when `sessionId` owns it and it has not run out; it counts as used now. */
    use: (id: string, sessionId: string): LooseFileGrant | null => {
      const grant = grants.get(id);
      if (grant === undefined) return null;
      const now = deps.now();
      if (now - grant.lastUsedMs >= LOOSE_FILE_GRANT_IDLE_MS) {
        grants.delete(id);
        return null;
      }
      if (grant.sessionId !== sessionId) return null;
      grant.lastUsedMs = now;
      return grant;
    },
    dropSession: (sessionId: string) => {
      for (const [id, grant] of grants) if (grant.sessionId === sessionId) grants.delete(id);
    },
    size: () => grants.size,
  };
}

/** What a grant may be made for, or why not. */
export type LooseFileInspection =
  | { readonly ok: true; readonly realPath: string }
  | {
      readonly ok: false;
      readonly reason:
        | "not_absolute"
        | "too_long"
        | "not_board"
        | "protected"
        | "link"
        | "hard_link"
        | "not_file"
        | "missing";
    };

interface LinkStat {
  isFile(): boolean;
  isSymbolicLink(): boolean;
  readonly nlink: number;
  readonly dev: number;
  readonly ino: number;
  readonly size: number;
}

/** The disk and the sensitive-path rules, as the grant checks use them. */
export interface LooseFileDisk {
  /** The lexical rule, asked before any file system call. */
  readonly isDenied: (path: string, access: "read" | "write") => boolean;
  /** The rule by file identity (a hard link, another mount of a protected folder). */
  readonly isProtected: (realPath: string, access: "read" | "write") => Promise<boolean>;
  /** Null when nothing is there. */
  readonly lstat: (path: string) => Promise<LinkStat | null>;
  readonly realpath: (path: string) => Promise<string>;
}

/** A board's name, as Windows reads it too (it drops dots and spaces from the end). */
const isBoardName = (path: string) => {
  const name = NodePath.basename(path);
  // A colon in a Windows name selects another stream of a file, not the file.
  if (NodePath.sep === "\\" && name.includes(":")) return false;
  return isWhiteboardPath(name) && isWhiteboardPath(name.replace(/[. ]+$/u, ""));
};

/** The checks the grant route runs before a grant exists. */
export async function inspectLooseFile(
  path: string,
  disk: LooseFileDisk,
): Promise<LooseFileInspection> {
  if (path.length > LOOSE_FILE_GRANT_MAX_PATH_LENGTH) return { ok: false, reason: "too_long" };
  if (path.length === 0 || path.includes("\0") || !NodePath.isAbsolute(path))
    return { ok: false, reason: "not_absolute" };
  const written = NodePath.resolve(path);
  if (!isBoardName(written)) return { ok: false, reason: "not_board" };
  if (disk.isDenied(written, "write")) return { ok: false, reason: "protected" };
  const stat = await disk.lstat(written).catch(() => null);
  if (stat === null) return { ok: false, reason: "missing" };
  if (stat.isSymbolicLink()) return { ok: false, reason: "link" };
  if (!stat.isFile()) return { ok: false, reason: "not_file" };
  if (stat.nlink > 1) return { ok: false, reason: "hard_link" };
  let real: string;
  try {
    real = await disk.realpath(written);
  } catch {
    return { ok: false, reason: "missing" };
  }
  if (!isBoardName(real)) return { ok: false, reason: "not_board" };
  if (disk.isDenied(real, "write") || (await disk.isProtected(real, "write")))
    return { ok: false, reason: "protected" };
  return { ok: true, realPath: real };
}

/**
 * Whether the granted file is still the one granted: a regular file, not a
 * link, one name, not protected for writing, and its folder's real path is the
 * one it had. Null when it is; a short reason when not.
 */
async function grantedFileChange(realPath: string, disk: LooseFileDisk): Promise<string | null> {
  if (disk.isDenied(realPath, "write")) return "protected";
  const stat = await disk.lstat(realPath).catch(() => null);
  if (stat === null) return "missing";
  if (stat.isSymbolicLink()) return "link";
  if (!stat.isFile()) return "not_file";
  if (stat.nlink > 1) return "hard_link";
  const folder = NodePath.dirname(realPath);
  const realFolder = await disk.realpath(folder).catch(() => null);
  if (realFolder !== folder) return "moved";
  if (await disk.isProtected(realPath, "write")) return "protected";
  return null;
}

/** Who is asking: the session, and whether it is the desktop app's own on a connection from this machine. */
export interface LooseFileCaller {
  readonly sessionId: string;
  readonly ownAppHere: boolean;
}

const isLooseFileError = Schema.is(ProjectLooseFileError);

const failure = (kind: ProjectLooseFileFailure, message: string) =>
  new ProjectLooseFileError({ failure: kind, message });

/** The one answer for an id this caller may not use, whatever the reason. */
const refused = () => failure("refused", LOOSE_FILE_REFUSAL);

const CHANGED_MESSAGE =
  "This file was moved, linked or replaced since it was opened, so the app no longer saves to it. Open it again from Finder.";

class GrantedFileChanged extends Error {}

/** The real disk, under the server's sensitive-path rules. */
export const makeNodeLooseFileDisk = (
  guard: Pick<WorkspaceSensitivePaths.SensitivePathGuard, "isDenied" | "matchesProtectedIdentity">,
): LooseFileDisk => ({
  isDenied: (path, access) => guard.isDenied(path, access),
  isProtected: (realPath, access) => guard.matchesProtectedIdentity(realPath, new Map(), access),
  lstat: async (path) => {
    const stat = await NodeFSP.lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
      throw error;
    });
    return stat;
  },
  realpath: (path) => WorkspaceSensitivePaths.realpathNative(path),
});

/** Reads the granted file through a handle that follows no link, and checks it is the file just checked. */
async function readGrantedFile(realPath: string, disk: LooseFileDisk) {
  const before = await disk.lstat(realPath);
  if (before === null) throw new GrantedFileChanged();
  if (before.size > WHITEBOARD_LIMITS.bytes) return { tooLarge: true as const };
  const handle = await NodeFSP.open(
    realPath,
    NodeFS.constants.O_RDONLY | (NodeFS.constants.O_NOFOLLOW ?? 0),
  ).catch(() => {
    throw new GrantedFileChanged();
  });
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.ino !== before.ino || opened.dev !== before.dev)
      throw new GrantedFileChanged();
    if (opened.size > WHITEBOARD_LIMITS.bytes) return { tooLarge: true as const };
    const bytes = await handle.readFile();
    if (bytes.byteLength > WHITEBOARD_LIMITS.bytes) return { tooLarge: true as const };
    return { contents: bytes.toString("utf8"), byteLength: bytes.byteLength };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

const TOO_LARGE_MESSAGE = `A whiteboard holds at most ${WHITEBOARD_LIMITS.bytes / (1024 * 1024)} MB and ${WHITEBOARD_LIMITS.elements.toLocaleString("en-US")} elements.`;

/** Read and save by grant, with the checks above; `disk` is the real disk outside tests. */
export function makeLooseFileAccess(
  table: ReturnType<typeof makeLooseFileGrantTable>,
  disk: LooseFileDisk,
) {
  const authorize = (grantId: string, caller: LooseFileCaller) =>
    caller.ownAppHere ? table.use(grantId, caller.sessionId) : null;

  const read = async (grantId: string, caller: LooseFileCaller) => {
    const grant = authorize(grantId, caller);
    if (grant === null) throw refused();
    try {
      if ((await grantedFileChange(grant.realPath, disk)) !== null) throw new GrantedFileChanged();
      const read = await readGrantedFile(grant.realPath, disk);
      if ("tooLarge" in read) throw failure("invalid", TOO_LARGE_MESSAGE);
      return { ...read, path: grant.realPath, openedPath: grant.openedPath };
    } catch (error) {
      if (isLooseFileError(error)) throw error;
      if (error instanceof GrantedFileChanged) throw failure("changed", CHANGED_MESSAGE);
      throw failure("failed", "The file could not be read.");
    }
  };

  const write = async (
    input: {
      readonly grantId: string;
      readonly contents: string;
      readonly expectedRevision: string;
    },
    caller: LooseFileCaller,
  ) => {
    const grant = authorize(input.grantId, caller);
    if (grant === null) throw refused();
    if (Buffer.byteLength(input.contents, "utf8") > WHITEBOARD_LIMITS.bytes)
      throw failure("invalid", TOO_LARGE_MESSAGE);
    const parsed = parseWhiteboard(input.contents);
    if (!parsed.ok) throw failure("invalid", parsed.error);
    try {
      await replaceFileCompareAndSet({
        target: grant.realPath,
        contents: input.contents,
        expectedRevision: input.expectedRevision,
        maxBytes: WHITEBOARD_LIMITS.bytes,
        check: async () => {
          if ((await grantedFileChange(grant.realPath, disk)) !== null)
            throw new GrantedFileChanged();
        },
      });
    } catch (error) {
      if (error instanceof GrantedFileChanged) throw failure("changed", CHANGED_MESSAGE);
      const message = error instanceof Error ? error.message : "";
      if (message.startsWith("Conflict:"))
        throw failure(
          "conflict",
          "The file changed on disk since this window read it. Reload it to see the latest.",
        );
      throw failure("failed", "The file could not be saved.");
    }
  };

  return { read, write };
}

export class LooseFileGrants extends Context.Service<
  LooseFileGrants,
  {
    /** The checks a grant needs, on the path the operating system handed over. */
    readonly inspect: (path: string) => Effect.Effect<LooseFileInspection>;
    /** A new grant for `session`, which ends with it. The id is a secret: never log it. */
    readonly issue: (input: {
      readonly realPath: string;
      readonly openedPath: string;
      readonly session: {
        readonly sessionId: AuthSessionId;
        readonly expiresAt?: DateTime.DateTime | undefined;
      };
    }) => Effect.Effect<string>;
    readonly read: (
      grantId: string,
      caller: LooseFileCaller,
    ) => Effect.Effect<
      {
        readonly contents: string;
        readonly byteLength: number;
        readonly path: string;
        readonly openedPath: string;
      },
      ProjectLooseFileError
    >;
    readonly write: (
      input: {
        readonly grantId: string;
        readonly contents: string;
        readonly expectedRevision: string;
      },
      caller: LooseFileCaller,
    ) => Effect.Effect<void, ProjectLooseFileError>;
  }
>()("specweave-studio/project/LooseFileGrants") {}

const asLooseFileError = (error: unknown) =>
  isLooseFileError(error) ? error : failure("failed", "The file could not be read.");

const make = Effect.gen(function* () {
  const sessions = yield* SessionStore.SessionStore;
  const guard = yield* WorkspaceSensitivePaths.sensitivePathGuard;
  const clock = yield* Clock.Clock;
  const scope = yield* Effect.scope;
  const table = makeLooseFileGrantTable({ now: () => clock.currentTimeMillisUnsafe() });
  const disk = makeNodeLooseFileDisk(guard);
  const access = makeLooseFileAccess(table, disk);
  // One watch per session that holds grants; its end drops them all.
  const watched = new Set<string>();

  const followSession = (session: {
    readonly sessionId: AuthSessionId;
    readonly expiresAt?: DateTime.DateTime | undefined;
  }) =>
    Effect.gen(function* () {
      if (watched.has(session.sessionId)) return;
      watched.add(session.sessionId);
      yield* Effect.scoped(
        sessions
          .watchEnd({ sessionId: session.sessionId, expiresAt: session.expiresAt })
          .pipe(Effect.flatMap((ended) => ended)),
      ).pipe(
        // Also when the watch itself is cut short: a session never keeps grants unwatched.
        Effect.ensuring(
          Effect.sync(() => {
            table.dropSession(session.sessionId);
            watched.delete(session.sessionId);
          }),
        ),
        Effect.forkIn(scope),
      );
    });

  return LooseFileGrants.of({
    inspect: (path) =>
      Effect.promise(() =>
        inspectLooseFile(path, disk).catch((): LooseFileInspection => ({
          ok: false,
          reason: "missing",
        })),
      ),
    issue: (input) =>
      Effect.gen(function* () {
        const id = table.issue({
          realPath: input.realPath,
          openedPath: input.openedPath,
          sessionId: input.session.sessionId,
        });
        yield* followSession(input.session);
        return id;
      }),
    read: (grantId, caller) =>
      Effect.tryPromise({ try: () => access.read(grantId, caller), catch: asLooseFileError }),
    write: (input, caller) =>
      Effect.tryPromise({ try: () => access.write(input, caller), catch: asLooseFileError }),
  });
});

/** One store per server: the grant route and every connection's calls share it. */
export const layer = Layer.effect(LooseFileGrants, make);
