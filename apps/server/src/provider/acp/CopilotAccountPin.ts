// @effect-diagnostics nodeBuiltinImport:off -- Hash the instance key into a file name.
import { createHash, randomUUID } from "node:crypto";
/**
 * Keeps a GitHub Copilot instance on one GitHub account.
 *
 * A Copilot CLI with no sign-in of its own (no `lastLoggedInUser` in its
 * `config.json`, no token in its environment) runs as whatever account the
 * GitHub CLI has active. A `gh auth switch` anywhere on the machine then moves
 * every such instance to another account without a word, and that account may
 * not be offered the instance's models ("Model ... is not available").
 *
 * So the first time such an instance is checked or started, the account gh has
 * active is recorded as its pin, one small file per instance and Copilot home
 * in the server's state folder. Each session then starts with that account's
 * token from `gh auth token --user <pin>` in COPILOT_GITHUB_TOKEN, which the
 * Copilot CLI reads before anything else and which `gh` itself ignores, so the
 * agent's own `gh` commands keep gh's active account. The token is never
 * written or logged; only the login is stored.
 *
 * A real sign-in (Settings > Providers writes the CLI's `config.json`) or a
 * token configured on the instance always wins over the pin.
 *
 * @module provider/acp/CopilotAccountPin
 */
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type { ChildProcessSpawner } from "effect/process";
import type { ServerProvider } from "@specweave-studio/contracts";

import {
  type CopilotUsageInput,
  readCopilotConfigUser,
  readGhToken,
  runGh,
} from "../copilotUsageLimits.ts";
import { parseGhAuthStatus } from "./copilotExistingSignIns.ts";

const GITHUB_HOST = "github.com";
const GH_TIMEOUT_MS = 5_000;
/** The variable the Copilot CLI reads first for its GitHub token. */
export const COPILOT_TOKEN_VARIABLE = "COPILOT_GITHUB_TOKEN";
/** Any of these in a session's environment decides the account; no pin is applied. */
const ACCOUNT_TOKEN_VARIABLES = ["COPILOT_GITHUB_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"] as const;
const PIN_FOLDER = "copilot-account-pins";
const LOGIN = /^[a-z0-9](?:[a-z0-9-]{0,38})$/iu;

const CopilotAccountPinFile = Schema.Struct({
  login: Schema.String,
  pinnedAt: Schema.String,
});

/** The pinned account is no longer one gh can hand a token for. */
export class CopilotPinnedAccountMissing extends Data.TaggedError("CopilotPinnedAccountMissing")<{
  readonly login: string;
}> {
  override get message(): string {
    return copilotPinnedAccountMissingMessage(this.login);
  }
}

export function copilotPinnedAccountMissingMessage(login: string): string {
  return `GitHub Copilot on this instance runs as ${login}, but the GitHub CLI no longer holds that account. Run gh auth login --hostname ${GITHUB_HOST} and approve as ${login}, or sign in again in Settings > Providers.`;
}

/** The warning shown while gh's active account is not the instance's pinned one. */
export function copilotAccountPinWarning(input: {
  readonly pinnedLogin: string;
  readonly ghActiveLogin: string;
}): string {
  return `Copilot keeps running as ${input.pinnedLogin}, the account it started with. The GitHub CLI's active account is now ${input.ghActiveLogin}; this instance does not follow it. To use ${input.ghActiveLogin} here, sign in again in Settings > Providers.`;
}

export const sameLogin = (left: string | undefined, right: string | undefined): boolean =>
  left !== undefined && right !== undefined && left.toLowerCase() === right.toLowerCase();

/**
 * The account `gh auth status` marks active for github.com. gh before
 * multi-account support prints no "Active account" line; its one account is
 * then the active one.
 */
export function parseGhActiveAccount(text: string): string | undefined {
  // oxlint-disable-next-line no-control-regex -- strips terminal colour codes.
  const lines = text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/gu, "").split(/\r?\n/u);
  const accounts: string[] = [];
  let current: string | undefined;
  let sawActiveLine = false;
  for (const line of lines) {
    const loggedIn = /Logged in to (\S+) (?:account|as) ([A-Za-z0-9][A-Za-z0-9-]*)/u.exec(line);
    if (loggedIn) {
      current = loggedIn[1]!.toLowerCase() === GITHUB_HOST ? loggedIn[2] : undefined;
      if (current !== undefined) accounts.push(current);
      continue;
    }
    const active = /Active account:\s*(true|false)/iu.exec(line);
    if (active) {
      sawActiveLine = true;
      if (active[1]!.toLowerCase() === "true" && current !== undefined) return current;
    }
  }
  return !sawActiveLine && accounts.length === 1 ? accounts[0] : undefined;
}

/** gh's active github.com account, or undefined when gh is missing or says nothing. */
export const readGhActiveLogin = (
  environment: NodeJS.ProcessEnv,
): Effect.Effect<string | undefined, never, ChildProcessSpawner.ChildProcessSpawner> =>
  runGh(["auth", "status", "--hostname", GITHUB_HOST], environment).pipe(
    Effect.timeoutOption(GH_TIMEOUT_MS),
    Effect.map((result) =>
      Option.match(result, {
        onNone: () => undefined,
        onSome: ({ stdout, stderr }) => parseGhActiveAccount(`${stdout}\n${stderr}`),
      }),
    ),
    Effect.orElseSucceed(() => undefined),
  );

/**
 * The github.com accounts `gh auth status` lists, empty when it answered that
 * none is signed in, undefined when gh is missing or did not answer in time.
 */
export const readGhStatusAccounts = (
  environment: NodeJS.ProcessEnv,
): Effect.Effect<
  ReadonlyArray<string> | undefined,
  never,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  runGh(["auth", "status", "--hostname", GITHUB_HOST], environment).pipe(
    Effect.timeoutOption(GH_TIMEOUT_MS),
    Effect.map((result) =>
      Option.match(result, {
        onNone: () => undefined,
        onSome: ({ stdout, stderr }) => {
          const text = `${stdout}\n${stderr}`;
          const accounts = parseGhAuthStatus(text)
            .filter((account) => account.host === GITHUB_HOST)
            .map((account) => account.account);
          // gh says so plainly when no host is signed in; anything else that
          // lists nothing is not an answer.
          return accounts.length > 0 || /not logged in/iu.test(text) ? accounts : undefined;
        },
      }),
    ),
    Effect.orElseSucceed(() => undefined),
  );

/** Whether the session's own environment already decides the account. */
export const hasAccountToken = (environment: NodeJS.ProcessEnv): boolean =>
  ACCOUNT_TOKEN_VARIABLES.some((name) => Boolean(environment[name]?.trim()));

export interface CopilotAccountPinKey {
  readonly stateDir: string;
  readonly instanceId: string;
  /** The Copilot home the CLI runs with, resolved. */
  readonly copilotHome: string;
}

export function copilotAccountPinPath(
  key: CopilotAccountPinKey,
  path: Pick<Path.Path, "join" | "resolve">,
): string {
  const digest = createHash("sha256")
    .update(`${key.instanceId}\n${path.resolve(key.copilotHome)}`)
    .digest("hex")
    .slice(0, 32);
  return path.join(key.stateDir, PIN_FOLDER, `${digest}.json`);
}

const PinJson = Schema.fromJsonString(CopilotAccountPinFile);
const decodePin = Schema.decodeUnknownOption(PinJson);
const encodePin = Schema.encodeSync(PinJson);

/** The pinned login, or undefined when none is recorded or the file is unreadable. */
export const readCopilotAccountPin = Effect.fn("readCopilotAccountPin")(function* (
  key: CopilotAccountPinKey,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const text = yield* fs
    .readFileString(copilotAccountPinPath(key, path))
    .pipe(Effect.orElseSucceed(() => ""));
  const pin = decodePin(text);
  return Option.isSome(pin) && LOGIN.test(pin.value.login) ? pin.value.login : undefined;
});

/**
 * Records the pin when none is recorded: written whole to a temporary file,
 * then linked into place, which refuses to replace a pin another check wrote
 * first. A failed write records nothing and leaves no temporary file.
 */
export const writeCopilotAccountPin = Effect.fn("writeCopilotAccountPin")(function* (
  key: CopilotAccountPinKey,
  login: string,
  pinnedAt: string,
) {
  if (!LOGIN.test(login)) return false;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = copilotAccountPinPath(key, path);
  const temporary = `${file}.${randomUUID()}.tmp`;
  return yield* Effect.gen(function* () {
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(temporary, `${encodePin({ login, pinnedAt })}\n`);
    yield* fs.link(temporary, file);
    return true;
  }).pipe(
    Effect.orElseSucceed(() => false),
    Effect.ensuring(fs.remove(temporary).pipe(Effect.ignore)),
  );
});

/**
 * Forgets the instance's pin, so a sign-out in the app does not keep starting
 * sessions as that account and the next sign-in pins the account it chose.
 */
export const clearCopilotAccountPin = Effect.fn("clearCopilotAccountPin")(function* (
  key: CopilotAccountPinKey,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.remove(copilotAccountPinPath(key, path)).pipe(Effect.ignore);
});

/**
 * The instance's pinned login, recording gh's active account as the pin when
 * none is recorded yet. Undefined when gh has no active github.com account.
 */
export const ensureCopilotAccountPin = Effect.fn("ensureCopilotAccountPin")(function* (
  key: CopilotAccountPinKey,
  environment: NodeJS.ProcessEnv,
) {
  const pinned = yield* readCopilotAccountPin(key);
  if (pinned !== undefined) return pinned;
  const active = yield* readGhActiveLogin(environment);
  if (active === undefined || !LOGIN.test(active)) return undefined;
  yield* writeCopilotAccountPin(key, active, DateTime.formatIso(yield* DateTime.now));
  // Another check may have pinned first; the file decides.
  return (yield* readCopilotAccountPin(key)) ?? active;
});

/**
 * The session environment with the pinned account's token in
 * COPILOT_GITHUB_TOKEN. Unchanged when the environment already carries a
 * token, when the CLI holds its own sign-in (`configLogin`), when no account
 * can be pinned, or when gh cannot be asked right now. Fails only when gh
 * answers that it no longer holds the pinned account: starting as another
 * account is exactly what the pin prevents.
 */
export const copilotAccountSpawnEnvironment = Effect.fn("copilotAccountSpawnEnvironment")(
  function* (input: {
    readonly key: CopilotAccountPinKey;
    readonly environment: NodeJS.ProcessEnv;
    readonly configLogin: string | undefined;
  }) {
    if (hasAccountToken(input.environment) || input.configLogin !== undefined) {
      return input.environment;
    }
    const login = yield* ensureCopilotAccountPin(input.key, input.environment);
    if (login === undefined) return input.environment;
    const token = yield* readGhToken(login, input.environment);
    switch (token._tag) {
      case "token":
        return { ...input.environment, [COPILOT_TOKEN_VARIABLE]: token.token };
      case "notSignedIn": {
        // Only an account gh confirms it no longer lists is missing. An older gh
        // without --user, or a locked keychain, also exits non-zero; those fall
        // back to the CLI's own choice rather than block the session.
        const held = yield* readGhStatusAccounts(input.environment);
        if (held !== undefined && !held.some((account) => sameLogin(account, login))) {
          return yield* new CopilotPinnedAccountMissing({ login });
        }
        return input.environment;
      }
      default:
        return input.environment;
    }
  },
);

/**
 * The pinned login (made now when missing) and the warning to show while gh's
 * active account is another one.
 */
export const readCopilotAccountPinState = Effect.fn("readCopilotAccountPinState")(function* (
  key: CopilotAccountPinKey,
  environment: NodeJS.ProcessEnv,
) {
  const pinned = yield* ensureCopilotAccountPin(key, environment);
  const active = pinned === undefined ? undefined : yield* readGhActiveLogin(environment);
  const warning =
    pinned !== undefined && active !== undefined && !sameLogin(pinned, active)
      ? copilotAccountPinWarning({ pinnedLogin: pinned, ghActiveLogin: active })
      : undefined;
  return { pinned, warning };
});

/**
 * Shows that gh's active account moved away from the account a Copilot
 * instance is pinned to. A ready instance becomes a warning; an existing
 * message or a worse state stays.
 */
export function withCopilotAccountWarning(
  provider: ServerProvider,
  warning: string | undefined,
): ServerProvider {
  if (warning === undefined || provider.message !== undefined || provider.status !== "ready") {
    return provider;
  }
  return { ...provider, status: "warning", message: warning };
}

/**
 * The environment for an instance's model probe and session management: its
 * process environment with the pinned account's token, as sessions get it.
 * `missing` names a pinned account gh no longer holds; the probe must not run
 * as another account then.
 */
export const readCopilotProbeEnvironment = Effect.fn("readCopilotProbeEnvironment")(function* (
  key: CopilotAccountPinKey,
  input: CopilotUsageInput,
) {
  const configLogin = (yield* readCopilotConfigUser(input))?.login;
  const environment = input.processEnvironment;
  const result = yield* copilotAccountSpawnEnvironment({ key, environment, configLogin }).pipe(
    Effect.map((pinned) => ({ pinned, missing: undefined as string | undefined })),
    Effect.catchTag("CopilotPinnedAccountMissing", (error) =>
      Effect.succeed({ pinned: environment, missing: error.message }),
    ),
  );
  const token = result.pinned[COPILOT_TOKEN_VARIABLE];
  return {
    environment:
      token === undefined || token === environment[COPILOT_TOKEN_VARIABLE]
        ? environment
        : { ...environment, [COPILOT_TOKEN_VARIABLE]: token },
    missing: result.missing,
  };
});
