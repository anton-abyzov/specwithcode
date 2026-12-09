import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { ServerProvider } from "@specweave-studio/contracts";

import { withAcpSignInCapabilities } from "./AcpRegistryCredentialSettings.ts";
import { withGeminiAuthSource } from "./GeminiAuthSource.ts";

import {
  backupAndClearGeminiLogin,
  geminiCliDirectory,
  geminiFreshRefusal,
  geminiLoginIsShared,
  restoreGeminiLogin,
} from "./GeminiCredentialReset.ts";

// A new private folder per test; the real ~/.gemini is never read or written.
const folder = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "gemini-reset-unit-" });
  const directory = path.join(root, ".gemini");
  yield* fs.makeDirectory(directory, { recursive: true });
  return { fs, path, root, directory, backupRoot: path.join(root, "backups") };
});

it("finds Gemini CLI's folder and whether other tools share it", () => {
  assert.strictEqual(geminiCliDirectory({ GEMINI_CLI_HOME: "/iso/" }, "/home/me"), "/iso/.gemini");
  assert.strictEqual(geminiCliDirectory({ HOME: "/h" }, "/home/me"), "/h/.gemini");
  assert.strictEqual(geminiCliDirectory({}, "/home/me"), "/home/me/.gemini");
  assert.isTrue(geminiLoginIsShared([]));
  assert.isTrue(geminiLoginIsShared([{ name: "GEMINI_CLI_HOME", value: " " }]));
  assert.isFalse(geminiLoginIsShared([{ name: "GEMINI_CLI_HOME", value: "/iso" }]));
  assert.isDefined(geminiFreshRefusal("vertex-ai"));
  assert.isDefined(geminiFreshRefusal("gateway"));
  assert.isUndefined(geminiFreshRefusal("oauth-personal"));
  assert.isUndefined(geminiFreshRefusal("gemini-api-key"));
});

it.effect("moves only the Google login, and restores it without overwriting a newer one", () =>
  Effect.gen(function* () {
    const { fs, path, directory, backupRoot } = yield* folder;
    yield* fs.writeFileString(path.join(directory, "oauth_creds.json"), "old-login");
    yield* fs.writeFileString(path.join(directory, "google_accounts.json"), "old-accounts");
    yield* fs.writeFileString(path.join(directory, "settings.json"), "settings");
    const backup = yield* backupAndClearGeminiLogin({
      geminiDirectory: directory,
      backupRoot,
      instanceId: "../escape/attempt",
      at: "1",
    });
    assert.deepEqual([...backup.moved].toSorted(), ["google_accounts.json", "oauth_creds.json"]);
    // The instance id cannot climb out of the backup folder.
    assert.isTrue(backup.backupDirectory.startsWith(backupRoot));
    assert.isFalse(path.relative(backupRoot, backup.backupDirectory).startsWith(".."));
    const dots = yield* backupAndClearGeminiLogin({
      geminiDirectory: directory,
      backupRoot,
      instanceId: "..",
      at: "..",
    });
    assert.strictEqual(path.dirname(path.dirname(dots.backupDirectory)), backupRoot);
    assert.isFalse(yield* fs.exists(path.join(directory, "oauth_creds.json")));
    assert.isTrue(yield* fs.exists(path.join(directory, "settings.json")));
    // A login Gemini CLI wrote since is newer: it stays whole, with no old file beside it.
    yield* fs.writeFileString(path.join(directory, "oauth_creds.json"), "new-login");
    const restored = yield* restoreGeminiLogin({ geminiDirectory: directory, backup });
    assert.deepEqual(restored, []);
    assert.strictEqual(
      yield* fs.readFileString(path.join(directory, "oauth_creds.json")),
      "new-login",
    );
    assert.isFalse(yield* fs.exists(path.join(directory, "google_accounts.json")));
    // With no newer login, both files come back.
    yield* fs.remove(path.join(directory, "oauth_creds.json"));
    const back = yield* restoreGeminiLogin({ geminiDirectory: directory, backup });
    assert.deepEqual([...back].toSorted(), ["google_accounts.json", "oauth_creds.json"]);
    assert.strictEqual(
      yield* fs.readFileString(path.join(directory, "google_accounts.json")),
      "old-accounts",
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("writes nothing when there is no login to move", () =>
  Effect.gen(function* () {
    const { fs, directory, backupRoot } = yield* folder;
    const backup = yield* backupAndClearGeminiLogin({
      geminiDirectory: directory,
      backupRoot,
      instanceId: "gemini",
      at: "1",
    });
    assert.deepEqual(backup.moved, []);
    assert.isFalse(yield* fs.exists(backupRoot));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it("warns before Change account only when it moves the shared Google login", () => {
  const scope = (shared: boolean) => ({
    directory: "/home/test/.gemini",
    shared,
    backupRoot: "/state/credential-backups",
    disconnect: Effect.void,
  });
  const provider = { auth: { status: "authenticated" } } as unknown as ServerProvider;
  const google = withAcpSignInCapabilities(provider, scope(true), "oauth-personal").auth;
  assert.strictEqual(google.freshSignIn, true);
  assert.include(google.freshSignInWarning ?? "", ".gemini");
  assert.include(google.sharedCredentialWarning ?? "", ".gemini");
  // Vertex AI answers Change account with guidance and moves nothing.
  const vertex = withAcpSignInCapabilities(provider, scope(true), "vertex-ai").auth;
  assert.strictEqual(vertex.freshSignIn, true);
  assert.strictEqual(vertex.freshSignInWarning, undefined);
  assert.isDefined(vertex.sharedCredentialWarning);
  // No method saved here: the method Gemini CLI reports (set by withGeminiAuthSource) decides.
  const reported = withAcpSignInCapabilities(
    withGeminiAuthSource(provider, { method: "vertex-ai", keySource: null }),
    scope(true),
  ).auth;
  assert.strictEqual(reported.type, "vertex-ai");
  assert.strictEqual(reported.freshSignInWarning, undefined);
  // An instance with its own GEMINI_CLI_HOME shares nothing.
  const own = withAcpSignInCapabilities(provider, scope(false), "oauth-personal").auth;
  assert.strictEqual(own.freshSignInWarning, undefined);
  assert.strictEqual(own.sharedCredentialWarning, undefined);
  // Another ACP agent: sign-out only where it advertises logout, no fresh promise.
  const other = withAcpSignInCapabilities(provider, undefined).auth;
  assert.strictEqual(other.signOut, "unsupported");
  assert.strictEqual(other.freshSignIn, undefined);
});
