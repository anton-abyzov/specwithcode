import { pullRequestHostOf, type GitHubSettings } from "@specweave-studio/contracts";
import { sourceControlRepositorySelector } from "@specweave-studio/shared/sourceControl";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { RepositoryIdentityResolver } from "../project/RepositoryIdentityResolver.ts";
import { GitHubCredentials, repositoryAccount } from "./GitHubCredentials.ts";

/** Resolve only explicit checkout rules. No host default or ambient token is captured here. */
export const makeProviderGitHubCredential = Effect.gen(function* () {
  const identities = yield* Effect.serviceOption(RepositoryIdentityResolver);
  const credentials = yield* Effect.serviceOption(GitHubCredentials);
  return Effect.fn("providerGitHubCredential")(function* (
    cwd: string,
    hosts: GitHubSettings["hosts"],
  ) {
    if (!Object.values(hosts).some((host) => Object.keys(host.repositoryAccounts ?? {}).length))
      return undefined;
    const unavailable =
      "Cannot verify the repository login. Check GitHub accounts in Source Control settings.";
    if (Option.isNone(identities)) return yield* Effect.fail(unavailable);
    const resolver = identities.value;
    const identity = yield* (
      resolver.resolveStrict
        ? resolver.resolveStrict(cwd)
        : resolver.resolve(cwd, { refresh: true })
    ).pipe(Effect.mapError(() => unavailable));
    if (identity?.provider !== "github") return undefined;
    const host = pullRequestHostOf(identity, "github");
    const repository = sourceControlRepositorySelector(identity);
    if (!repository) return undefined;
    const choice = hosts[host];
    const account = repositoryAccount(choice?.repositoryAccounts, repository);
    if (!account) return undefined;
    // GH_ENTERPRISE_TOKEN is not host-scoped. Enterprise Server stays with gh's own
    // per-host credentials. Never put a private server's login in a generic variable.
    if (host !== "github.com" && !host.endsWith(".ghe.com")) return undefined;
    if (!choice?.enabled || Option.isNone(credentials)) return yield* Effect.fail(unavailable);
    const selected = yield* credentials.value
      .get(host, { repository })
      .pipe(Effect.mapError(() => unavailable));
    if (
      !selected.repositoryBound ||
      selected.source !== "gh" ||
      selected.host !== host ||
      selected.login?.toLowerCase() !== account.toLowerCase()
    )
      return yield* Effect.fail(unavailable);
    return { token: selected.token, fingerprint: selected.fingerprint };
  });
});
