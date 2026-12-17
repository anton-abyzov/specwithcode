// @effect-diagnostics nodeBuiltinImport:off -- Tests wrap node:fs.watch to count live watcher handles and simulate rename-only backends.
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";

import {
  anthropicProfileDirectory,
  anthropicProfileMark,
  claudeLoginIdentity,
  codexLoginIdentity,
  loginFileMark,
  museLoginIdentity,
  readLoginIdentity,
  watchLoginChanges,
  watchMarkChanges,
} from "./loginWatch.ts";

function claudeConfig(account: { accountUuid: string; emailAddress: string } | null, startups = 1) {
  return JSON.stringify({
    numStartups: startups,
    ...(account ? { oauthAccount: { ...account, organizationUuid: "org-1" } } : {}),
  });
}

function jwt(claims: object): string {
  return `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;
}

function codexAuth(accountId: string, email: string, accessToken: string) {
  return JSON.stringify({
    auth_mode: "chatgpt",
    OPENAI_API_KEY: null,
    tokens: {
      id_token: jwt({ email }),
      access_token: accessToken,
      refresh_token: "r",
      account_id: accountId,
    },
    last_refresh: DateTime.formatIso(DateTime.makeUnsafe(0)),
  });
}

/**
 * How long a test waits for a real file-system watch event. A loaded release
 * machine delivered these after almost 3 seconds, so the wait is far above that.
 */
const WATCH_EVENT_WAIT = "20 seconds";

describe("login identities", () => {
  it("ignores Claude bookkeeping writes and sees a different account", () => {
    const first = claudeLoginIdentity(
      claudeConfig({ accountUuid: "a", emailAddress: "A@x.dev" }, 1),
    );
    const bookkeeping = claudeLoginIdentity(
      claudeConfig({ accountUuid: "a", emailAddress: "a@x.dev" }, 2),
    );
    const other = claudeLoginIdentity(claudeConfig({ accountUuid: "b", emailAddress: "b@x.dev" }));
    const signedOut = claudeLoginIdentity(claudeConfig(null));
    assert.strictEqual(first, bookkeeping);
    assert.notStrictEqual(first, other);
    assert.notStrictEqual(first, signedOut);
    assert.strictEqual(claudeLoginIdentity("{not json"), undefined);
  });

  it("ignores Codex token rotation and sees a different account", () => {
    const first = codexLoginIdentity(codexAuth("acct-1", "a@x.dev", "t1"));
    const rotated = codexLoginIdentity(codexAuth("acct-1", "a@x.dev", "t2"));
    const other = codexLoginIdentity(codexAuth("acct-2", "b@x.dev", "t3"));
    const sameWorkspaceOtherPerson = codexLoginIdentity(codexAuth("acct-1", "b@x.dev", "t4"));
    assert.strictEqual(first, rotated);
    assert.notStrictEqual(first, other);
    assert.notStrictEqual(first, sameWorkspaceOtherPerson);
  });
});

function museAuth(email: string | null, subscribed = true) {
  return JSON.stringify({
    schema_version: 1,
    providers: email
      ? {
          meta: {
            mechanism: "oauth",
            storage: "keychain",
            subs_active: subscribed,
            user_full_name: "A Person",
            user_email: email,
          },
        }
      : {},
  });
}

describe("the Muse Code account", () => {
  it("is told apart by who is signed in, not by how the file is written", () => {
    const first = museLoginIdentity(museAuth("A@x.dev"));
    assert.strictEqual(first, museLoginIdentity(museAuth("a@x.dev")));
    assert.notStrictEqual(first, museLoginIdentity(museAuth("b@x.dev")));
    assert.notStrictEqual(first, museLoginIdentity(museAuth(null)));
    assert.notStrictEqual(first, museLoginIdentity(museAuth("a@x.dev", false)));
    assert.strictEqual(museLoginIdentity("{not json"), undefined);
  });
});

describe("loginFileMark", () => {
  it.live("changes with any rewrite, also by the same account, and never fails", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped();
        const filePath = path.join(dir, "auth.json");
        assert.strictEqual(yield* loginFileMark(filePath), "none");

        yield* fs.writeFileString(filePath, codexAuth("acct-1", "a@x.dev", "t1"));
        const first = yield* loginFileMark(filePath);
        assert.strictEqual(yield* loginFileMark(filePath), first);
        // The same account signs in again: new tokens, same identity.
        yield* fs.writeFileString(filePath, codexAuth("acct-1", "a@x.dev", "t2"));
        const again = yield* loginFileMark(filePath);
        assert.notStrictEqual(again, first);
        // A short hash and a length: no part of the file can be read from the mark.
        assert.match(again, /^\d+:[0-9a-f]{1,14}$/);

        yield* fs.remove(filePath);
        assert.strictEqual(yield* loginFileMark(filePath), "none");

        // A folder at that path is not a login file, and a huge file is not read.
        yield* fs.makeDirectory(filePath);
        assert.strictEqual(yield* loginFileMark(filePath), "none");
        yield* fs.remove(filePath, { recursive: true });
        yield* fs.writeFileString(filePath, "x".repeat(1_048_577));
        assert.strictEqual(yield* loginFileMark(filePath), "1048577:unread");
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("watchLoginChanges", () => {
  it.live("refreshes once per account switch, not per rewrite", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped();
        const filePath = path.join(dir, ".claude.json");
        yield* fs.writeFileString(
          filePath,
          claudeConfig({ accountUuid: "a", emailAddress: "a@x.dev" }),
        );
        const changes = yield* Queue.unbounded<void>();
        yield* watchLoginChanges({
          filePath,
          readIdentity: claudeLoginIdentity,
          onChange: Queue.offer(changes, undefined).pipe(Effect.asVoid),
          debounce: "30 millis",
        });

        // The CLI rewrites the file all the time for the same account.
        yield* fs.writeFileString(
          filePath,
          claudeConfig({ accountUuid: "a", emailAddress: "a@x.dev" }, 7),
        );
        yield* fs.writeFileString(path.join(dir, "unrelated.json"), "{}");
        yield* Effect.sleep("200 millis");
        assert.strictEqual(yield* Queue.size(changes), 0);

        // `/login` replaces the file with another account.
        const staged = path.join(dir, ".claude.json.tmp");
        yield* fs.writeFileString(
          staged,
          claudeConfig({ accountUuid: "b", emailAddress: "b@x.dev" }),
        );
        yield* fs.rename(staged, filePath);
        yield* Queue.take(changes).pipe(Effect.timeout(WATCH_EVENT_WAIT));
        yield* Effect.sleep("200 millis");
        assert.strictEqual(yield* Queue.size(changes), 0);
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("leaves a missing directory to the periodic probe", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped();
        yield* watchLoginChanges({
          filePath: path.join(dir, "missing", "auth.json"),
          readIdentity: codexLoginIdentity,
          onChange: Effect.die("must not run"),
        });
        yield* Effect.sleep("50 millis");
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("Anthropic profile folder", () => {
  it.effect(
    "is ANTHROPIC_CONFIG_DIR, else XDG_CONFIG_HOME/anthropic, else ~/.config/anthropic",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        assert.strictEqual(
          yield* anthropicProfileDirectory({ ANTHROPIC_CONFIG_DIR: "/p", XDG_CONFIG_HOME: "/x" }),
          path.resolve("/p"),
        );
        assert.strictEqual(
          yield* anthropicProfileDirectory({ XDG_CONFIG_HOME: "/x", HOME: "/h" }),
          path.join("/x", "anthropic"),
        );
        assert.strictEqual(
          yield* anthropicProfileDirectory({ HOME: "/h" }),
          path.join("/h", ".config", "anthropic"),
        );
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("marks a Console sign-in, a switch and a sign-out without reading a file", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = path.join(yield* fs.makeTempDirectoryScoped(), "anthropic");
      assert.strictEqual(yield* anthropicProfileMark(dir), "none");

      yield* fs.makeDirectory(path.join(dir, "configs"), { recursive: true });
      const empty = yield* anthropicProfileMark(dir);
      assert.strictEqual(yield* anthropicProfileMark(dir), empty);

      yield* fs.writeFileString(path.join(dir, "configs", "default.json"), '{"org":"one"}');
      yield* fs.writeFileString(path.join(dir, "active_config"), "default");
      const signedIn = yield* anthropicProfileMark(dir);
      assert.notStrictEqual(signedIn, empty);
      // A short count and hash: no name, address or token can be read from it.
      assert.match(signedIn, /^\d+:[0-9a-f]{1,14}$/);

      yield* fs.writeFileString(path.join(dir, "configs", "work.json"), '{"org":"two"}');
      const switched = yield* anthropicProfileMark(dir);
      assert.notStrictEqual(switched, signedIn);

      yield* fs.remove(dir, { recursive: true });
      assert.strictEqual(yield* anthropicProfileMark(dir), "none");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe("watchMarkChanges", () => {
  it.live("sees a switch in any watched folder, also when another folder is missing", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped();
        const accountFile = path.join(home, ".claude.json");
        // Not there yet: a first Console sign-in creates it.
        const profiles = path.join(home, ".config", "anthropic");
        yield* fs.writeFileString(
          accountFile,
          claudeConfig({ accountUuid: "a", emailAddress: "a@x.dev" }),
        );
        const readMark = Effect.all([
          readLoginIdentity(accountFile, claudeLoginIdentity),
          anthropicProfileMark(profiles),
        ]).pipe(
          Effect.map((parts) => JSON.stringify(parts)),
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
        );
        const changes = yield* Queue.unbounded<void>();
        yield* watchMarkChanges({
          watches: [
            { directory: home, fileName: ".claude.json" },
            { directory: profiles },
            { directory: path.join(profiles, "configs") },
          ],
          readMark,
          onChange: Queue.offer(changes, undefined).pipe(Effect.asVoid),
          debounce: "30 millis",
        });

        // Bookkeeping for the same account and unrelated files in the home folder.
        yield* fs.writeFileString(
          accountFile,
          claudeConfig({ accountUuid: "a", emailAddress: "a@x.dev" }, 9),
        );
        yield* fs.writeFileString(path.join(home, ".zsh_history"), "ls");
        yield* Effect.sleep("200 millis");
        assert.strictEqual(yield* Queue.size(changes), 0);

        // A Console sign-in creates the profile folder; `.claude.json` is untouched.
        yield* fs.makeDirectory(path.join(profiles, "configs"), { recursive: true });
        yield* fs.writeFileString(path.join(profiles, "configs", "default.json"), "{}");
        yield* fs.writeFileString(path.join(profiles, "active_config"), "default");
        yield* Queue.take(changes).pipe(Effect.timeout(WATCH_EVENT_WAIT));
        yield* Effect.sleep("200 millis");
        yield* Queue.clear(changes);

        // Its sign-out, in the folder that did not exist when the watch began.
        yield* fs.remove(path.join(profiles, "active_config"));
        yield* Queue.take(changes).pipe(Effect.timeout(WATCH_EVENT_WAIT));

        // Then `/login` to another claude.ai account, by an atomic rename.
        const staged = path.join(home, ".claude.json.tmp");
        yield* fs.writeFileString(
          staged,
          claudeConfig({ accountUuid: "b", emailAddress: "b@x.dev" }),
        );
        yield* fs.rename(staged, accountFile);
        yield* Queue.take(changes).pipe(Effect.timeout(WATCH_EVENT_WAIT));
        yield* Effect.sleep("200 millis");
        assert.strictEqual(yield* Queue.size(changes), 0);
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live(
    "catches nested missing folders created step-by-step right after startup and closes ancestor watchers",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const home = yield* fs.makeTempDirectoryScoped();
          const configDir = path.join(home, ".config");
          const profiles = path.join(configDir, "anthropic");
          const configs = path.join(profiles, "configs");
          let configsSettled = false;
          const settledCheck = Deferred.makeUnsafe<void>();
          const baseReadMark = anthropicProfileMark(profiles).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, path),
          );
          const readMark = baseReadMark.pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                if (configsSettled) {
                  Deferred.doneUnsafe(settledCheck, Effect.void);
                }
              }),
            ),
          );
          const activeHandles = new Map<NodeFS.FSWatcher, string>();
          const openWatch: Parameters<typeof watchMarkChanges>[0]["openWatch"] = (
            directory,
            options,
            listener,
          ) => {
            const handle = NodeFS.watch(directory, options, listener);
            activeHandles.set(handle, directory);
            const originalClose = handle.close.bind(handle);
            handle.close = () => {
              activeHandles.delete(handle);
              originalClose();
            };
            handle.on("close", () => {
              activeHandles.delete(handle);
            });
            return handle;
          };
          const changes = yield* Queue.unbounded<void>();
          const watchScope = yield* Scope.make();
          yield* watchMarkChanges({
            watches: [{ directory: configs }],
            readMark,
            onChange: Queue.offer(changes, undefined).pipe(Effect.asVoid),
            debounce: "30 millis",
            openWatch,
            onSettled: (directory) => {
              if (directory === configs) {
                configsSettled = true;
              }
            },
          }).pipe(Scope.provide(watchScope));

          // Create each nested directory separately immediately after watchMarkChanges returns.
          yield* fs.makeDirectory(configDir);
          yield* fs.makeDirectory(profiles);
          yield* fs.makeDirectory(configs);
          const defaultConfig = path.join(configs, "default.json");
          yield* fs.writeFileString(defaultConfig, '{"org":"one"}');
          yield* Queue.take(changes).pipe(Effect.timeout(WATCH_EVENT_WAIT));

          // Wait for the final post-attach settle tick to finish its debounced mark check
          // so the next edit can only be delivered by the live `configs` watcher.
          yield* Deferred.await(settledCheck).pipe(Effect.timeout(WATCH_EVENT_WAIT));
          yield* Queue.clear(changes);

          // Only the target (`configs`) watcher should remain open after 3-level descent.
          assert.deepStrictEqual([...activeHandles.values()], [configs]);

          // A later edit inside the deepest folder notifies through its own watcher.
          yield* fs.writeFileString(defaultConfig, '{"org":"two","changed":true}');
          yield* Queue.take(changes).pipe(Effect.timeout(WATCH_EVENT_WAIT));

          // Closing the watch scope releases all handles.
          yield* Scope.close(watchScope, Exit.void);
          assert.strictEqual(activeHandles.size, 0);
        }),
      ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("rearms when a rename-only watcher sees its directory replaced", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const parent = yield* fs.makeTempDirectoryScoped();
        const dir = path.join(parent, "claude");
        const filePath = path.join(dir, ".claude.json");
        yield* fs.makeDirectory(dir);
        yield* fs.writeFileString(
          filePath,
          claudeConfig({ accountUuid: "a", emailAddress: "a@x.dev" }),
        );

        const watchers: Array<{
          readonly directory: string;
          readonly listener: (event: string, filename: string | Buffer | null) => void;
          closed: boolean;
        }> = [];
        const attached = yield* Queue.unbounded<number>();
        const openWatch: Parameters<typeof watchMarkChanges>[0]["openWatch"] = (
          directory,
          _options,
          listener,
        ) => {
          const emitter = new NodeEvents.EventEmitter();
          const entry = { directory, listener, closed: false };
          watchers.push(entry);
          const index = watchers.length - 1;
          Queue.offerUnsafe(attached, index);
          const fake = Object.assign(emitter, {
            close: () => {
              entry.closed = true;
            },
            ref: () => fake,
            unref: () => fake,
          });
          return fake as unknown as NodeFS.FSWatcher;
        };

        const changes = yield* Queue.unbounded<void>();
        yield* watchMarkChanges({
          watches: [{ directory: dir, fileName: ".claude.json" }],
          readMark: readLoginIdentity(filePath, claudeLoginIdentity).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
          ),
          onChange: Queue.offer(changes, undefined).pipe(Effect.asVoid),
          debounce: "20 millis",
          openWatch,
          rearmDelay: "20 millis",
        });

        assert.strictEqual(yield* Queue.take(attached).pipe(Effect.timeout(WATCH_EVENT_WAIT)), 0);

        // Keep the old directory alive under a sibling path so the replacement is guaranteed
        // to receive a distinct inode, then deliver only a rename event with an unrelated name.
        const archivedDir = path.join(parent, "claude-old");
        yield* fs.rename(dir, archivedDir);
        yield* fs.makeDirectory(dir);
        yield* fs.writeFileString(
          filePath,
          claudeConfig({ accountUuid: "a", emailAddress: "a@x.dev" }),
        );
        watchers[0]!.listener("rename", "unrelated.tmp");

        // The old watcher closes and a new watcher attaches to the replacement directory.
        assert.strictEqual(yield* Queue.take(attached).pipe(Effect.timeout(WATCH_EVENT_WAIT)), 1);
        assert.strictEqual(watchers[0]!.closed, true);

        // A subsequent edit delivered through the replacement watcher notifies normally.
        yield* fs.writeFileString(
          filePath,
          claudeConfig({ accountUuid: "b", emailAddress: "b@x.dev" }),
        );
        watchers[1]!.listener("rename", ".claude.json");
        yield* Queue.take(changes).pipe(Effect.timeout(WATCH_EVENT_WAIT));
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live(
    "rearms on same-identity self-rename and null rename while preserving child filtering",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const parent = yield* fs.makeTempDirectoryScoped();
          const dir = path.join(parent, "claude");
          const filePath = path.join(dir, ".claude.json");
          yield* fs.makeDirectory(dir);
          yield* fs.writeFileString(
            filePath,
            claudeConfig({ accountUuid: "a", emailAddress: "a@x.dev" }),
          );

          const watchers: Array<{
            readonly listener: (event: string, filename: string | Buffer | null) => void;
            closed: boolean;
          }> = [];
          const attached = yield* Queue.unbounded<number>();
          const openWatch: Parameters<typeof watchMarkChanges>[0]["openWatch"] = (
            _directory,
            _options,
            listener,
          ) => {
            const emitter = new NodeEvents.EventEmitter();
            const entry = { listener, closed: false };
            watchers.push(entry);
            Queue.offerUnsafe(attached, watchers.length - 1);
            const fake = Object.assign(emitter, {
              close: () => {
                entry.closed = true;
              },
              ref: () => fake,
              unref: () => fake,
            });
            return fake as unknown as NodeFS.FSWatcher;
          };

          const changes = yield* Queue.unbounded<void>();
          yield* watchMarkChanges({
            watches: [{ directory: dir, fileName: ".claude.json" }],
            readMark: readLoginIdentity(filePath, claudeLoginIdentity).pipe(
              Effect.provideService(FileSystem.FileSystem, fs),
            ),
            onChange: Queue.offer(changes, undefined).pipe(Effect.asVoid),
            debounce: "20 millis",
            openWatch,
            rearmDelay: "20 millis",
          });

          assert.strictEqual(yield* Queue.take(attached).pipe(Effect.timeout(WATCH_EVENT_WAIT)), 0);

          // Normal child renames do not rearm; unrelated children stay filtered out.
          watchers[0]!.listener("rename", "unrelated.tmp");
          yield* fs.writeFileString(
            filePath,
            claudeConfig({ accountUuid: "b", emailAddress: "b@x.dev" }),
          );
          watchers[0]!.listener("rename", ".claude.json");
          yield* Queue.take(changes).pipe(Effect.timeout(WATCH_EVENT_WAIT));
          assert.strictEqual(watchers[0]!.closed, false);
          assert.strictEqual(watchers.length, 1);

          // Same-identity self-rename (recycled inode) rearms so later edits still reach a live watch.
          watchers[0]!.listener("rename", "claude");
          assert.strictEqual(yield* Queue.take(attached).pipe(Effect.timeout(WATCH_EVENT_WAIT)), 1);
          assert.strictEqual(watchers[0]!.closed, true);
          yield* fs.writeFileString(
            filePath,
            claudeConfig({ accountUuid: "c", emailAddress: "c@x.dev" }),
          );
          watchers[1]!.listener("rename", ".claude.json");
          yield* Queue.take(changes).pipe(Effect.timeout(WATCH_EVENT_WAIT));

          // Ambiguous null rename also rearms when the directory identity matches.
          watchers[1]!.listener("rename", null);
          assert.strictEqual(yield* Queue.take(attached).pipe(Effect.timeout(WATCH_EVENT_WAIT)), 2);
          assert.strictEqual(watchers[1]!.closed, true);
          yield* fs.writeFileString(
            filePath,
            claudeConfig({ accountUuid: "d", emailAddress: "d@x.dev" }),
          );
          watchers[2]!.listener("rename", ".claude.json");
          yield* Queue.take(changes).pipe(Effect.timeout(WATCH_EVENT_WAIT));
        }),
      ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("recovers when child stat fails transiently with EACCES during descent", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const realFs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* realFs.makeTempDirectoryScoped();
        const profiles = path.join(home, "anthropic");
        const activeConfig = path.join(profiles, "active_config");

        let created = false;
        let denyChildStat = true;
        const deniedAfterCreate = Deferred.makeUnsafe<void>();
        const flakyFs: FileSystem.FileSystem = {
          ...realFs,
          stat: (target) => {
            if (created && denyChildStat && target === profiles) {
              Deferred.doneUnsafe(deniedAfterCreate, Effect.void);
              const cause: NodeJS.ErrnoException = new Error(`EACCES: ${target}`);
              cause.code = "EACCES";
              return Effect.fail(
                PlatformError.systemError({
                  _tag: "PermissionDenied",
                  module: "FileSystem",
                  method: "stat",
                  pathOrDescriptor: target,
                  cause,
                }),
              );
            }
            return realFs.stat(target);
          },
        };

        const readMark = anthropicProfileMark(profiles).pipe(
          Effect.provideService(FileSystem.FileSystem, realFs),
          Effect.provideService(Path.Path, path),
        );
        const changes = yield* Queue.unbounded<void>();
        yield* watchMarkChanges({
          watches: [{ directory: profiles }],
          readMark,
          onChange: Queue.offer(changes, undefined).pipe(Effect.asVoid),
          debounce: "20 millis",
          rearmDelay: "40 millis",
        }).pipe(Effect.provideService(FileSystem.FileSystem, flakyFs));

        // Directory appears while child stat fails transiently with EACCES.
        created = true;
        yield* realFs.makeDirectory(profiles);
        yield* realFs.writeFileString(activeConfig, "default");
        yield* Deferred.await(deniedAfterCreate).pipe(Effect.timeout(WATCH_EVENT_WAIT));

        // Restore access without generating another parent directory event.
        denyChildStat = false;
        yield* Queue.take(changes).pipe(Effect.timeout(WATCH_EVENT_WAIT));
        yield* Queue.clear(changes);

        // Once descended, edits inside the folder notify directly.
        yield* realFs.remove(activeConfig);
        yield* Queue.take(changes).pipe(Effect.timeout(WATCH_EVENT_WAIT));
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );
});
