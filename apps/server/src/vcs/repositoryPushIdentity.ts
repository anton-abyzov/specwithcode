import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { GitCommandError } from "@specweave-studio/contracts";

import { ServerSettingsService } from "../serverSettings.ts";
import { GitHubCredentials, repositoryAccount } from "../sourceControl/GitHubCredentials.ts";
import { GITHUB_HELPER_VALUE } from "../sourceControl/gitHubSpawnEnvironment.ts";

/** Only HTTPS uses a Git credential helper. SSH and local remotes keep their own transports. */
function destination(raw: string) {
  if (!/^https:\/\//i.test(raw) || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  const match = /^\/([\w-]+)\/([\w.-]+)\/?$/.exec(url.pathname);
  if (!match) return null;
  const repository = match[1] + "/" + match[2]!.replace(/\.git$/i, "");
  return { url, repository };
}

/** The actual push URL includes pushInsteadOf and remote.pushurl. No branch or cwd cache. */
export const makeRepositoryPushIdentity = Effect.gen(function* () {
  const settings = yield* Effect.serviceOption(ServerSettingsService);
  const credentials = yield* Effect.serviceOption(GitHubCredentials);
  return Effect.fn("repositoryPushIdentity")(function* (
    cwd: string,
    readUrls: () => Effect.Effect<ReadonlyArray<string>, GitCommandError>,
    env: NodeJS.ProcessEnv | undefined,
  ) {
    if (Option.isNone(settings)) return undefined;
    const failure = (detail: string) =>
      new GitCommandError({
        operation: "GitVcsDriver.repositoryPushIdentity",
        cwd,
        command: "git push",
        detail,
      });
    const { github } = yield* settings.value.getSettings.pipe(
      Effect.mapError(() =>
        failure("Cannot verify the repository account. Check Source Control settings."),
      ),
    );
    if (
      !Object.values(github.hosts).some((host) => Object.keys(host.repositoryAccounts ?? {}).length)
    )
      return undefined;
    const urls = yield* readUrls();
    if (urls.length === 0) return yield* failure("Cannot verify the push destination.");
    for (const raw of urls) {
      const target = destination(raw);
      if (!target) continue;
      const { url, repository } = target;
      const host = github.hosts[url.host];
      const account = repositoryAccount(host?.repositoryAccounts, repository);
      if (!account) continue;
      if (urls.length !== 1 || url.username || url.password || url.search || url.hash) {
        return yield* failure(
          "Use one HTTPS push URL without embedded credentials for this repository.",
        );
      }
      if (!host?.enabled || Option.isNone(credentials)) {
        return yield* failure(
          "The repository's GitHub account is unavailable. Check Source Control settings.",
        );
      }
      const chosen = yield* credentials.value
        .get(url.host, { repository })
        .pipe(
          Effect.mapError(() =>
            failure("The selected repository login is unavailable. Check Source Control settings."),
          ),
        );
      if (!chosen.repositoryBound || chosen.login?.toLowerCase() !== account.toLowerCase()) {
        return yield* failure(
          "The repository login changed. Check Source Control settings and retry.",
        );
      }
      // Clear other helpers and HTTP authorization headers for this URL in this one process.
      const key = "credential." + url.href + ".helper";
      const count = Number(env?.GIT_CONFIG_COUNT ?? process.env.GIT_CONFIG_COUNT ?? 0);
      if (!Number.isSafeInteger(count) || count < 0)
        return yield* failure("Invalid Git configuration count.");
      return {
        invalidate: Effect.suspend(() => credentials.value.invalidate(url.host)),
        env: {
          ...env,
          GH_TOKEN: Redacted.value(chosen.token),
          GIT_TERMINAL_PROMPT: "0",
          GIT_CONFIG_COUNT: String(count + 3),
          [`GIT_CONFIG_KEY_${count}`]: "http." + url.href + ".extraHeader",
          [`GIT_CONFIG_VALUE_${count}`]: "",
          [`GIT_CONFIG_KEY_${count + 1}`]: key,
          [`GIT_CONFIG_VALUE_${count + 1}`]: "",
          [`GIT_CONFIG_KEY_${count + 2}`]: key,
          [`GIT_CONFIG_VALUE_${count + 2}`]: GITHUB_HELPER_VALUE,
        } satisfies NodeJS.ProcessEnv,
      };
    }
    return undefined;
  });
});
