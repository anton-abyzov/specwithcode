// @effect-diagnostics nodeBuiltinImport:off -- Synchronous node:fs watch closes the TOCTOU window between existence checks and watch attach.
/**
 * Notices a CLI login switching accounts outside Studio (`claude /login`,
 * `codex login` or `muse login` in a terminal) so the provider re-reads its usage straight
 * away instead of showing the previous account's meter until the next probe.
 *
 * Watches the directory that holds the login file, because CLIs replace the
 * file rather than edit it in place. Each change re-reads the file and only a
 * different account identity triggers `onChange`; the CLIs also rewrite these
 * files for token refreshes and session bookkeeping.
 *
 * @module provider/loginWatch
 */
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";

import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

function parseObject(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** The CLI keeps the account record beside its settings, or in the home directory by default. */
export const claudeAccountConfigPath = (configDir: string | undefined) =>
  Effect.map(Path.Path, (path) =>
    configDir ? path.join(configDir, ".claude.json") : path.join(NodeOS.homedir(), ".claude.json"),
  );

/** The signed-in Claude account recorded in `.claude.json` (`oauthAccount`). */
export function claudeLoginIdentity(contents: string): string | undefined {
  const parsed = parseObject(contents);
  if (!parsed) return undefined;
  const account = parsed.oauthAccount;
  return JSON.stringify([
    text(field(account, "accountUuid")),
    text(field(account, "organizationUuid")),
    text(field(account, "emailAddress"))?.toLowerCase() ?? null,
  ]);
}

function jwtEmail(token: unknown): string | null {
  const payload = typeof token === "string" ? token.split(".")[1] : undefined;
  if (!payload) return null;
  try {
    const claims = parseObject(Buffer.from(payload, "base64url").toString("utf8"));
    return text(claims?.email)?.toLowerCase() ?? null;
  } catch {
    return null;
  }
}

/**
 * The signed-in Codex account recorded in `auth.json`. Tokens rotate on every
 * refresh, so only the mode, workspace, email and whether a key is set count.
 */
export function codexLoginIdentity(contents: string): string | undefined {
  const parsed = parseObject(contents);
  if (!parsed) return undefined;
  const tokens = parsed.tokens;
  return JSON.stringify([
    text(parsed.auth_mode),
    text(parsed.OPENAI_API_KEY) !== null,
    text(field(tokens, "account_id")),
    jwtEmail(field(tokens, "id_token")),
  ]);
}

/**
 * Muse Code keeps its account beside its settings: `$XDG_CONFIG_HOME/muse`,
 * or `~/.config/muse` by default.
 */
export const museAccountConfigPath = (environment: NodeJS.ProcessEnv) =>
  Effect.map(Path.Path, (path) =>
    path.join(
      environment.XDG_CONFIG_HOME?.trim() || path.join(NodeOS.homedir(), ".config"),
      "muse",
      "auth.json",
    ),
  );

/** The signed-in Muse Code account recorded in `auth.json` (`providers.meta`). */
export function museLoginIdentity(contents: string): string | undefined {
  const parsed = parseObject(contents);
  if (!parsed) return undefined;
  const meta = field(parsed.providers, "meta");
  return JSON.stringify([
    text(field(meta, "mechanism")),
    text(field(meta, "user_email"))?.toLowerCase() ?? null,
    field(meta, "subs_active") === true,
  ]);
}

/** A 53-bit hash of a text (cyrb53): enough to tell two versions of one small file apart. */
function textHash(value: string): string {
  let high = 0xdeadbeef;
  let low = 0x41c6ce57;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    high = Math.imul(high ^ code, 2654435761);
    low = Math.imul(low ^ code, 1597334677);
  }
  high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909);
  low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909);
  return (4294967296 * (2097151 & low) + (high >>> 0)).toString(16);
}

/**
 * A mark of the whole login file. Unlike an identity it also changes when the
 * same account signs in again, which is what an expired sign-in needs. It is a
 * short hash and a length: nothing in the file can be read back from it. Never
 * fails: a missing or unreadable file is its own mark. Only a regular file of
 * a login file's size is read; anything else is marked by its size alone.
 */
export const loginFileMark = (
  filePath: string,
): Effect.Effect<string, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const info = yield* fs.stat(filePath);
    if (info.type !== "File") return "none";
    const size = Number(info.size);
    if (size > LOGIN_FILE_MARK_MAX_BYTES) return `${size}:unread`;
    const contents = yield* fs.readFileString(filePath);
    return `${contents.length}:${textHash(contents)}`;
  }).pipe(Effect.orElseSucceed(() => "none"));

/** Login files are a few kilobytes; a larger file at that path is not read. */
const LOGIN_FILE_MARK_MAX_BYTES = 1_048_576;

/**
 * The account recorded in a login file, by `readIdentity`. Never fails: a
 * missing or unreadable file is undefined, which counts as signed out.
 */
export const readLoginIdentity = (
  filePath: string,
  readIdentity: (contents: string) => string | undefined,
): Effect.Effect<string | undefined, never, FileSystem.FileSystem> =>
  Effect.flatMap(FileSystem.FileSystem, (fs) =>
    fs.readFileString(filePath).pipe(
      Effect.map(readIdentity),
      Effect.orElseSucceed(() => undefined),
    ),
  );

/**
 * Where Claude Code keeps Anthropic profiles (a Claude Console sign-in):
 * `ANTHROPIC_CONFIG_DIR`, else `$XDG_CONFIG_HOME/anthropic`, else
 * `~/.config/anthropic`. A profile there outranks the claude.ai login in every
 * Claude config folder, so signing in or out of one switches the account
 * without touching `.claude.json`.
 */
export const anthropicProfileDirectory = (environment: NodeJS.ProcessEnv) =>
  Effect.map(Path.Path, (path) => {
    const explicit = environment.ANTHROPIC_CONFIG_DIR?.trim();
    if (explicit) return path.resolve(explicit);
    const configHome =
      environment.XDG_CONFIG_HOME?.trim() ||
      path.join(environment.HOME?.trim() || NodeOS.homedir(), ".config");
    return path.join(configHome, "anthropic");
  });

/** Profile folders are small; a folder with more entries than this is not walked further. */
const PROFILE_MARK_MAX_ENTRIES = 200;

/**
 * A mark of the Anthropic profile folder: the names, sizes and modified times
 * of what is in it and one level below. It never reads a file, so no token or
 * address can be read back from it. It changes when a profile is signed in,
 * out or switched (and on a token refresh, which is harmless). Never fails: a
 * missing folder is its own mark.
 */
export const anthropicProfileMark = (
  directory: string,
): Effect.Effect<string, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const entries: Array<string> = [];
    const walk = (folder: string, prefix: string, depth: number): Effect.Effect<void> =>
      Effect.gen(function* () {
        const names = yield* fs
          .readDirectory(folder)
          .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
        for (const name of [...names].sort()) {
          if (entries.length >= PROFILE_MARK_MAX_ENTRIES) return;
          const full = path.join(folder, name);
          const info = yield* fs.stat(full).pipe(Effect.option);
          if (Option.isNone(info)) continue;
          const modified = Option.match(info.value.mtime, {
            onNone: () => 0,
            onSome: (date) => date.getTime(),
          });
          entries.push(
            `${prefix}${name}:${info.value.type}:${Number(info.value.size)}:${modified}`,
          );
          if (info.value.type === "Directory" && depth > 0) {
            yield* walk(full, `${prefix}${name}/`, depth - 1);
          }
        }
      });
    const root = yield* fs.stat(directory).pipe(Effect.option);
    if (Option.isNone(root) || root.value.type !== "Directory") return "none";
    yield* walk(directory, "", 1);
    return `${entries.length}:${textHash(entries.join("\n"))}`;
  });

/** How many missing parent folders a watch climbs to wait for its folder to appear. */
const WATCH_PARENT_LEVELS = 3;
/** The pause before a watch that ended (its folder was removed) is set up again. */
const WATCH_REARM_DELAY: Duration.Input = "1 second";
/** Bounded retries when checking a newly appeared directory hits a non-missing stat error. */
const WATCH_STAT_RETRY_ATTEMPTS = 3;
/**
 * Bounded post-attach settle delays after `node:fs.watch` returns (50ms, then
 * +200ms = 250ms total). On Linux (`inotify`), the immediate post-attach tick
 * closes the TOCTOU window completely; on macOS (`FSEvents`), libuv arms the
 * stream asynchronously on a background CFRunLoop thread, so a change written
 * milliseconds after `fs.watch()` returns can otherwise be missed.
 */
const WATCH_SETTLE_DELAYS: ReadonlyArray<Duration.Input> = ["50 millis", "200 millis"];

type DirectoryWatchError =
  | { readonly _tag: "Missing" }
  | { readonly _tag: "Stopped"; readonly cause: unknown };

type OpenDirectoryWatch = (
  directory: string,
  options: { readonly persistent: boolean },
  listener: (event: string, filename: string | Buffer | null) => void,
) => NodeFS.FSWatcher;

interface FolderWatchRuntime {
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly openWatch: OpenDirectoryWatch;
  readonly rearmDelay: Duration.Input;
  readonly onSettled?: ((directory: string) => void) | undefined;
}

const errorCode = (error: unknown): string | undefined =>
  typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;

const isMissingDirectoryError = (error: unknown): boolean => {
  const code = errorCode(error);
  return code === "ENOENT" || code === "ENOTDIR";
};

const isMissingPlatformError = (error: unknown): boolean => {
  if (isMissingDirectoryError(error)) return true;
  if (typeof error !== "object" || error === null || !("reason" in error)) return false;
  const reason = error.reason;
  if (typeof reason !== "object" || reason === null) return false;
  if ("_tag" in reason && reason._tag === "NotFound") return true;
  if ("cause" in reason) return isMissingDirectoryError(reason.cause);
  return false;
};

const isDirectoryDisappearedError = (error: unknown): boolean => {
  const code = errorCode(error);
  return code === "ENOENT" || code === "ENOTDIR" || code === "EPERM";
};

/**
 * Watches an existing directory synchronously via `node:fs.watch` and offers
 * an immediate post-attach tick (plus bounded settle checks for async OS
 * backends like macOS FSEvents), closing the TOCTOU window where a child
 * folder or file is created while the watch is arming. Also detects directory
 * removal or replacement on rename-only inode-bound backends (Linux inotify).
 */
const watchExistingDirectory = (
  runtime: FolderWatchRuntime,
  directory: string,
  fileName: string | undefined,
  onReady: () => void,
): Stream.Stream<void, DirectoryWatchError> =>
  Stream.callback<void, DirectoryWatchError>((queue) =>
    Effect.gen(function* () {
      const watcher = yield* Effect.acquireRelease(
        Effect.sync((): NodeFS.FSWatcher | undefined => {
          try {
            const stat = NodeFS.statSync(directory);
            if (!stat.isDirectory()) {
              const error: NodeJS.ErrnoException = new Error(`Not a directory: ${directory}`);
              error.code = "ENOTDIR";
              throw error;
            }
            const { dev, ino } = stat;
            const directoryName = runtime.path.basename(directory);
            const directoryStillSame = () => {
              try {
                const current = NodeFS.statSync(directory);
                return current.isDirectory() && current.dev === dev && current.ino === ino;
              } catch {
                return false;
              }
            };
            const handle = runtime.openWatch(directory, { persistent: false }, (event, name) => {
              const rawName = name === null ? "" : String(name);
              const entryName = rawName.length === 0 ? undefined : runtime.path.basename(rawName);
              const matchesEntry =
                fileName === undefined || entryName === undefined || entryName === fileName;
              if (event === "rename") {
                const possibleSelfRename =
                  entryName === undefined ||
                  (directoryName.length > 0 && entryName === directoryName);
                if (possibleSelfRename || !directoryStillSame()) {
                  Queue.offerUnsafe(queue, undefined);
                  Queue.endUnsafe(queue);
                  return;
                }
              }
              if (matchesEntry) {
                Queue.offerUnsafe(queue, undefined);
              }
            });
            handle.on("error", (error) => {
              if (isDirectoryDisappearedError(error)) {
                Queue.endUnsafe(queue);
              } else {
                Queue.failCauseUnsafe(queue, Cause.fail({ _tag: "Stopped", cause: error }));
              }
            });
            handle.on("close", () => {
              Queue.endUnsafe(queue);
            });
            Queue.offerUnsafe(queue, undefined);
            onReady();
            return handle;
          } catch (error) {
            const failure: DirectoryWatchError = isMissingDirectoryError(error)
              ? { _tag: "Missing" }
              : { _tag: "Stopped", cause: error };
            Queue.failCauseUnsafe(queue, Cause.fail(failure));
            return undefined;
          }
        }),
        (handle) => Effect.sync(() => handle?.close()),
      );
      if (watcher === undefined) return;
      yield* Effect.forEach(WATCH_SETTLE_DELAYS, (delay, index) =>
        Effect.sleep(delay).pipe(
          Effect.andThen(
            Effect.sync(() => {
              if (index === WATCH_SETTLE_DELAYS.length - 1) {
                runtime.onSettled?.(directory);
              }
              Queue.offerUnsafe(queue, undefined);
            }),
          ),
        ),
      ).pipe(Effect.forkScoped);
    }),
  );

const checkDirectoryStatus = (
  fs: FileSystem.FileSystem,
  directory: string,
): Effect.Effect<"ready" | "missing" | "retry"> =>
  fs.stat(directory).pipe(
    Effect.map((info): "ready" | "missing" => (info.type === "Directory" ? "ready" : "missing")),
    Effect.catch((error) => {
      if (isMissingPlatformError(error)) return Effect.succeed("missing" as const);
      return Effect.logDebug("login watch directory stat failed", { directory, error }).pipe(
        Effect.as("retry" as const),
      );
    }),
  );

/**
 * Waits in its own scope for `directory` to appear under `parent`. Using
 * `Stream.runHead` guarantees the ancestor watcher and its settle fiber close
 * before descending to `directory`. Transient non-missing stat failures are
 * logged and re-checked after a bounded delay.
 */
const waitForDirectory = (
  runtime: FolderWatchRuntime,
  parent: string,
  directory: string,
  parentLevels: number,
  onReady: () => void,
): Effect.Effect<boolean> =>
  folderChanges(runtime, parent, runtime.path.basename(directory), parentLevels, onReady).pipe(
    Stream.switchMap(() =>
      Stream.fromEffect(checkDirectoryStatus(runtime.fs, directory)).pipe(
        Stream.flatMap((status) => {
          if (status === "ready") return Stream.succeed(true);
          if (status === "missing") return Stream.empty;
          return Stream.fromEffect(
            Effect.gen(function* () {
              for (let attempt = 0; attempt < WATCH_STAT_RETRY_ATTEMPTS; attempt += 1) {
                yield* Effect.sleep(runtime.rearmDelay);
                const next = yield* checkDirectoryStatus(runtime.fs, directory);
                if (next === "ready") return true;
                if (next === "missing") return false;
              }
              return false;
            }),
          ).pipe(Stream.filter(Boolean));
        }),
      ),
    ),
    Stream.runHead,
    Effect.map(Option.isSome),
  );

/**
 * Changes in `directory` (to the entry named `fileName` only, when given). A
 * folder that does not exist yet is waited for from the nearest parent that
 * does, and its appearing counts as a change: a first Console sign-in creates
 * the Anthropic profile folder. A watch that ends is set up again. Never fails.
 */
const folderChanges = (
  runtime: FolderWatchRuntime,
  directory: string,
  fileName: string | undefined,
  levels: number,
  onReady: () => void,
  emitOnStop = false,
): Stream.Stream<void> =>
  watchExistingDirectory(runtime, directory, fileName, onReady).pipe(
    // A watch that ends (its folder went away) is set up again; one that
    // fails (no watches left on this system) stays off, as before.
    Stream.concat(
      Stream.fromEffect(Effect.sleep(runtime.rearmDelay)).pipe(
        Stream.flatMap(() =>
          Stream.concat(
            Stream.succeed(undefined),
            folderChanges(runtime, directory, fileName, levels, onReady),
          ),
        ),
      ),
    ),
    Stream.catchTags({
      Missing: () => {
        const parent = runtime.path.dirname(directory);
        if (levels <= 0 || parent === directory) {
          onReady();
          return Stream.empty;
        }
        return Stream.unwrap(
          waitForDirectory(runtime, parent, directory, levels - 1, onReady).pipe(
            Effect.map((appeared) =>
              appeared
                ? folderChanges(runtime, directory, fileName, levels, onReady, true)
                : Stream.empty,
            ),
          ),
        );
      },
      Stopped: ({ cause }) => {
        onReady();
        return Stream.fromEffect(Effect.logDebug("login watch stopped", { directory, cause })).pipe(
          Stream.flatMap(() => (emitOnStop ? Stream.succeed(undefined) : Stream.empty)),
        );
      },
    }),
  );

/**
 * Runs `onChange` whenever `readMark` answers differently from before, after
 * something changes in one of the watched directories (to the file named
 * `fileName` only, when given). A directory that does not exist yet is
 * watched for from its parent. Never fails: a directory that cannot be
 * watched leaves the periodic probe and the account-keyed probe cache in charge.
 */
export const watchMarkChanges = (input: {
  readonly watches: ReadonlyArray<{ readonly directory: string; readonly fileName?: string }>;
  readonly readMark: Effect.Effect<string | undefined>;
  readonly onChange: Effect.Effect<void>;
  readonly debounce?: Duration.Input;
  readonly openWatch?: OpenDirectoryWatch;
  readonly rearmDelay?: Duration.Input;
  readonly onSettled?: (directory: string) => void;
}): Effect.Effect<void, never, FileSystem.FileSystem | Path.Path | Scope.Scope> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const runtime: FolderWatchRuntime = {
      fs,
      path,
      openWatch:
        input.openWatch ??
        ((directory, options, listener) => NodeFS.watch(directory, options, listener)),
      rearmDelay: input.rearmDelay ?? WATCH_REARM_DELAY,
      onSettled: input.onSettled,
    };
    let last = yield* input.readMark;
    const check = Effect.gen(function* () {
      const next = yield* input.readMark;
      if (next === last) return;
      last = next;
      yield* input.onChange;
    });
    const readyLatches = input.watches.map(() => Deferred.makeUnsafe<void>());
    const changes = Stream.mergeAll(
      input.watches.map(({ directory, fileName }, index) => {
        const latch = readyLatches[index]!;
        const onReady = () => {
          Deferred.doneUnsafe(latch, Effect.void);
        };
        return folderChanges(runtime, directory, fileName, WATCH_PARENT_LEVELS, onReady).pipe(
          Stream.ensuring(Effect.sync(onReady)),
        );
      }),
      { concurrency: "unbounded" },
    );
    yield* changes.pipe(
      Stream.debounce(Duration.fromInputUnsafe(input.debounce ?? "500 millis")),
      Stream.runForEach(() => check),
      Effect.ignoreCause({ log: true }),
      Effect.forkScoped,
    );
    yield* Effect.forEach(readyLatches, Deferred.await, { concurrency: "unbounded" });
  });

/**
 * Runs `onChange` whenever the account in `filePath` differs from the one
 * seen before. A missing or unreadable file counts as signed out. Never fails:
 * a directory that cannot be watched leaves the periodic probe in charge.
 */
export const watchLoginChanges = (input: {
  readonly filePath: string;
  readonly readIdentity: (contents: string) => string | undefined;
  readonly onChange: Effect.Effect<void>;
  readonly debounce?: Duration.Input;
}): Effect.Effect<void, never, FileSystem.FileSystem | Path.Path | Scope.Scope> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* watchMarkChanges({
      watches: [
        { directory: path.dirname(input.filePath), fileName: path.basename(input.filePath) },
      ],
      readMark: readLoginIdentity(input.filePath, input.readIdentity).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
      ),
      onChange: input.onChange,
      ...(input.debounce === undefined ? {} : { debounce: input.debounce }),
    });
  });
