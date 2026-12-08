import { NodeServices } from "@effect/platform-node";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import type { ServerProvider } from "@specweave-studio/contracts";

import {
  clearCopilotAccountPin,
  COPILOT_TOKEN_VARIABLE,
  copilotAccountPinPath,
  copilotAccountSpawnEnvironment,
  ensureCopilotAccountPin,
  parseGhActiveAccount,
  readCopilotAccountPin,
  readCopilotAccountPinState,
  readCopilotProbeEnvironment,
  withCopilotAccountWarning,
  writeCopilotAccountPin,
} from "./CopilotAccountPin.ts";

const STATUS = (active: string) => `github.com
  ✓ Logged in to github.com account octocat (keyring)
  - Active account: ${active === "octocat"}
  - Token: gho_************************************

  ✓ Logged in to github.com account octo-work (keyring)
  - Active account: ${active === "octo-work"}
`;

describe("parseGhActiveAccount", () => {
  it("reads the account marked active", () => {
    assert.strictEqual(parseGhActiveAccount(STATUS("octo-work")), "octo-work");
    assert.strictEqual(parseGhActiveAccount(STATUS("octocat")), "octocat");
  });

  it("takes the one account of an older gh without Active lines", () => {
    assert.strictEqual(
      parseGhActiveAccount("github.com\n  ✓ Logged in to github.com as octocat (oauth_token)\n"),
      "octocat",
    );
  });

  it("ignores enterprise hosts and says nothing when no account is active", () => {
    assert.strictEqual(
      parseGhActiveAccount(
        "ghe.example.com\n  ✓ Logged in to ghe.example.com account octocat (keyring)\n  - Active account: true\n",
      ),
      undefined,
    );
    assert.strictEqual(parseGhActiveAccount(STATUS("nobody")), undefined);
  });
});

describe("withCopilotAccountWarning", () => {
  const provider = { status: "ready" } as unknown as ServerProvider;

  it("turns a ready instance into a warning with the message", () => {
    const warned = withCopilotAccountWarning(provider, "moved");
    assert.strictEqual(warned.status, "warning");
    assert.strictEqual(warned.message, "moved");
  });

  it("keeps an existing message, a worse state and a missing warning as they are", () => {
    assert.strictEqual(withCopilotAccountWarning(provider, undefined), provider);
    const errored = { status: "error" } as unknown as ServerProvider;
    assert.strictEqual(withCopilotAccountWarning(errored, "moved"), errored);
    const messaged = { status: "ready", message: "other" } as unknown as ServerProvider;
    assert.strictEqual(withCopilotAccountWarning(messaged, "moved"), messaged);
  });
});

/**
 * A stand-in `gh` on PATH: `auth status` marks $FAKE_GH_ACTIVE active and
 * `auth token --user X` prints a token only for accounts in $FAKE_GH_USERS.
 */
const FAKE_GH = `#!/bin/sh
if [ "$1 $2" = "auth status" ]; then
  if [ -z "$FAKE_GH_USERS" ]; then echo "You are not logged into any GitHub hosts. To log in, run: gh auth login" >&2; exit 1; fi
  for u in $FAKE_GH_USERS; do
    echo "  ✓ Logged in to github.com account $u (keyring)"
    if [ "$u" = "$FAKE_GH_ACTIVE" ]; then echo "  - Active account: true"; else echo "  - Active account: false"; fi
  done
  exit 0
fi
if [ "$1 $2" = "auth token" ]; then
  [ -n "$FAKE_GH_NO_TOKEN" ] && exit 1
  user=""
  while [ $# -gt 0 ]; do [ "$1" = "--user" ] && user="$2"; shift; done
  for u in $FAKE_GH_USERS; do [ "$u" = "$user" ] && echo "token-for-$u" && exit 0; done
  echo "no oauth token found for github.com account $user" >&2
  exit 1
fi
exit 1
`;

const withFakeGh = <A, E>(
  body: (input: {
    readonly stateDir: string;
    readonly environment: (active: string, users: string) => NodeJS.ProcessEnv;
  }) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | NodeServices.NodeServices>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "copilot-pin-" });
    const bin = path.join(root, "bin");
    yield* fs.makeDirectory(bin, { recursive: true });
    yield* fs.writeFileString(path.join(bin, "gh"), FAKE_GH);
    yield* fs.chmod(path.join(bin, "gh"), 0o755);
    return yield* body({
      stateDir: path.join(root, "state"),
      environment: (active, users) => ({
        PATH: `${bin}:/usr/bin:/bin`,
        HOME: root,
        FAKE_GH_ACTIVE: active,
        FAKE_GH_USERS: users,
      }),
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const key = (stateDir: string) => ({
  stateDir,
  instanceId: "acpRegistry_github_copilot_2",
  copilotHome: "/copilot-home-two",
});

describe.skipIf(process.platform === "win32")("Copilot account pin", () => {
  it.effect("pins gh's active account once and keeps it after gh switches", () =>
    withFakeGh(({ stateDir, environment }) =>
      Effect.gen(function* () {
        const first = yield* ensureCopilotAccountPin(
          key(stateDir),
          environment("octo-work", "octocat octo-work"),
        );
        assert.strictEqual(first, "octo-work");
        const afterSwitch = yield* ensureCopilotAccountPin(
          key(stateDir),
          environment("octocat", "octocat octo-work"),
        );
        assert.strictEqual(afterSwitch, "octo-work");
        assert.strictEqual(yield* readCopilotAccountPin(key(stateDir)), "octo-work");
      }),
    ),
  );

  it.effect("keys the pin by instance and Copilot home", () =>
    withFakeGh(({ stateDir }) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const one = copilotAccountPinPath(key(stateDir), path);
        const otherHome = copilotAccountPinPath(
          { ...key(stateDir), copilotHome: "/copilot-home-one" },
          path,
        );
        const otherInstance = copilotAccountPinPath(
          { ...key(stateDir), instanceId: "acpRegistry_github_copilot" },
          path,
        );
        assert.notStrictEqual(one, otherHome);
        assert.notStrictEqual(one, otherInstance);
      }),
    ),
  );

  it.effect("starts sessions with the pinned account's token after gh switches", () =>
    withFakeGh(({ stateDir, environment }) =>
      Effect.gen(function* () {
        yield* ensureCopilotAccountPin(
          key(stateDir),
          environment("octo-work", "octocat octo-work"),
        );
        const spawn = yield* copilotAccountSpawnEnvironment({
          key: key(stateDir),
          environment: environment("octocat", "octocat octo-work"),
          configLogin: undefined,
        });
        assert.strictEqual(spawn[COPILOT_TOKEN_VARIABLE], "token-for-octo-work");
        const state = yield* readCopilotAccountPinState(
          key(stateDir),
          environment("octocat", "octocat octo-work"),
        );
        assert.strictEqual(state.pinned, "octo-work");
        assert.include(state.warning ?? "", "now octocat");
      }),
    ),
  );

  it.effect("gives the model probe the pinned account's token", () =>
    withFakeGh(({ stateDir, environment }) =>
      Effect.gen(function* () {
        yield* ensureCopilotAccountPin(
          key(stateDir),
          environment("octo-work", "octocat octo-work"),
        );
        const probe = yield* readCopilotProbeEnvironment(key(stateDir), {
          instanceEnvironment: {},
          processEnvironment: environment("octocat", "octocat octo-work"),
        });
        assert.strictEqual(probe.environment[COPILOT_TOKEN_VARIABLE], "token-for-octo-work");
        assert.strictEqual(probe.missing, undefined);
      }),
    ),
  );

  it.effect("never replaces a pin another check wrote first", () =>
    withFakeGh(({ stateDir }) =>
      Effect.gen(function* () {
        assert.isTrue(yield* writeCopilotAccountPin(key(stateDir), "octo-work", "t1"));
        assert.isFalse(yield* writeCopilotAccountPin(key(stateDir), "octocat", "t2"));
        assert.strictEqual(yield* readCopilotAccountPin(key(stateDir)), "octo-work");
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const folder = path.dirname(copilotAccountPinPath(key(stateDir), path));
        const left = (yield* fs.readDirectory(folder)).filter((name) => name.endsWith(".tmp"));
        assert.deepStrictEqual(left, []);
      }),
    ),
  );

  it.effect("a sign-out forgets the pin, so the next check pins the account gh has now", () =>
    withFakeGh(({ stateDir, environment }) =>
      Effect.gen(function* () {
        assert.isTrue(yield* writeCopilotAccountPin(key(stateDir), "octo-work", "t1"));
        yield* clearCopilotAccountPin(key(stateDir));
        assert.strictEqual(yield* readCopilotAccountPin(key(stateDir)), undefined);
        // Clearing twice is harmless.
        yield* clearCopilotAccountPin(key(stateDir));
        const next = yield* ensureCopilotAccountPin(
          key(stateDir),
          environment("octocat", "octocat octo-work"),
        );
        assert.strictEqual(next, "octocat");
      }),
    ),
  );

  it.effect("falls back when gh still lists the pinned account but hands over no token", () =>
    withFakeGh(({ stateDir, environment }) =>
      Effect.gen(function* () {
        yield* ensureCopilotAccountPin(
          key(stateDir),
          environment("octo-work", "octocat octo-work"),
        );
        // An older gh without --user, or a locked keychain: listed, no token.
        const env = { ...environment("octocat", "octocat octo-work"), FAKE_GH_NO_TOKEN: "1" };
        const spawn = yield* copilotAccountSpawnEnvironment({
          key: key(stateDir),
          environment: env,
          configLogin: undefined,
        });
        assert.strictEqual(spawn, env);
      }),
    ),
  );

  it.effect("reports a missing pinned account to the probe instead of probing as another", () =>
    withFakeGh(({ stateDir, environment }) =>
      Effect.gen(function* () {
        yield* ensureCopilotAccountPin(
          key(stateDir),
          environment("octo-work", "octocat octo-work"),
        );
        const probe = yield* readCopilotProbeEnvironment(key(stateDir), {
          instanceEnvironment: {},
          processEnvironment: environment("octocat", "octocat"),
        });
        assert.include(probe.missing ?? "", "octo-work");
        assert.strictEqual(probe.environment[COPILOT_TOKEN_VARIABLE], undefined);
      }),
    ),
  );

  it.effect("refuses when gh holds no account at all", () =>
    withFakeGh(({ stateDir, environment }) =>
      Effect.gen(function* () {
        yield* ensureCopilotAccountPin(key(stateDir), environment("octo-work", "octo-work"));
        const exit = yield* Effect.exit(
          copilotAccountSpawnEnvironment({
            key: key(stateDir),
            environment: environment("", ""),
            configLogin: undefined,
          }),
        );
        assert.isTrue(Exit.isFailure(exit));
      }),
    ),
  );

  it.effect("leaves a CLI sign-in or a configured token alone", () =>
    withFakeGh(({ stateDir, environment }) =>
      Effect.gen(function* () {
        const signedIn = environment("octocat", "octocat");
        assert.strictEqual(
          yield* copilotAccountSpawnEnvironment({
            key: key(stateDir),
            environment: signedIn,
            configLogin: "octocat",
          }),
          signedIn,
        );
        const withToken = { ...signedIn, GH_TOKEN: "configured" };
        assert.strictEqual(
          yield* copilotAccountSpawnEnvironment({
            key: key(stateDir),
            environment: withToken,
            configLogin: undefined,
          }),
          withToken,
        );
        // Neither made a pin.
        assert.strictEqual(yield* readCopilotAccountPin(key(stateDir)), undefined);
      }),
    ),
  );

  it.effect("refuses to start when gh no longer holds the pinned account", () =>
    withFakeGh(({ stateDir, environment }) =>
      Effect.gen(function* () {
        yield* ensureCopilotAccountPin(
          key(stateDir),
          environment("octo-work", "octocat octo-work"),
        );
        const exit = yield* Effect.exit(
          copilotAccountSpawnEnvironment({
            key: key(stateDir),
            environment: environment("octocat", "octocat"),
            configLogin: undefined,
          }),
        );
        assert.isTrue(Exit.isFailure(exit));
        if (Exit.isFailure(exit)) {
          assert.include(String(exit.cause), "no longer holds that account");
        }
      }),
    ),
  );
});
