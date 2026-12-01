/**
 * Plain words for a pull request the finish action could not open: what GitHub refused, as
 * whom, and what the person does about it. The provider's own text stays in the notice details.
 */
import { GITHUB_WRITE_REFUSAL } from "../sourceControl/GitHubApi.ts";

export interface PullRequestOpenFailureExplanation {
  /** One short sentence for the timeline row. */
  readonly cause: string;
  /** What to do, starting with a verb. */
  readonly fix: string;
}

interface Tagged {
  readonly _tag?: unknown;
  readonly cause?: unknown;
  readonly status?: unknown;
  readonly githubErrors?: unknown;
  readonly repository?: unknown;
  readonly account?: unknown;
  readonly credentialSource?: unknown;
  readonly host?: unknown;
}

const GITHUB_TAGS = new Set([
  "GitHubApiResponseError",
  "GitHubApiNotFoundError",
  "GitHubApiAuthenticationError",
  "GitHubApiRateLimitError",
  "GitHubCliMissingError",
  "GitHubNotSignedInError",
  "GitHubHostDisabledError",
  "GitHubCliUnavailableError",
  "GitHubCliAuthenticationError",
  "GitHubCliRateLimitError",
]);

/** The deepest GitHub failure in an error's `cause` chain, or null. */
function gitHubFailure(error: unknown): Tagged | null {
  let found: Tagged | null = null;
  let current: unknown = error;
  for (let depth = 0; depth < 8 && typeof current === "object" && current !== null; depth++) {
    const tagged = current as Tagged;
    if (typeof tagged._tag === "string" && GITHUB_TAGS.has(tagged._tag)) found = tagged;
    current = tagged.cause;
  }
  return found;
}

const NO_COMMITS = /no commits between/i;

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function messages(failure: Tagged): ReadonlyArray<string> {
  return Array.isArray(failure.githubErrors)
    ? failure.githubErrors.filter((entry): entry is string => typeof entry === "string")
    : [];
}

/** Who the request went out as, for a sentence: "GitHub login abycrash", "the GH_TOKEN token". */
function sender(failure: Tagged): string {
  const account = text(failure.account);
  switch (failure.credentialSource) {
    case "settings":
      return "The GitHub token saved in Settings";
    case "env":
      return `The ${account ?? "GH_TOKEN"} token`;
    default:
      return account === undefined ? "This machine's GitHub login" : `GitHub login ${account}`;
  }
}

/** How to get a credential with the access `need` describes on `repository`. */
function credentialFix(failure: Tagged, repository: string, need: "write to" | "see"): string {
  const account = text(failure.account);
  const owner = repository.includes("/") ? repository.split("/")[0] : undefined;
  switch (failure.credentialSource) {
    case "settings":
      return `Save a token that can ${need} ${repository} in Settings → Source Control, or remove the saved token so gh's logins are used.`;
    case "env":
      return `Set ${account ?? "GH_TOKEN"} to a token that can ${need} ${repository}, or unset it so gh's logins are used.`;
    default: {
      const signIn = `Run \`gh auth login\` on this machine with a GitHub account that can ${need} ${repository}`;
      const picked =
        owner === undefined ? "" : `; a login named ${owner} is used for ${owner}'s repositories`;
      const grant =
        account === undefined ? "" : `, or give ${account} access to ${repository} on GitHub`;
      return `${signIn}${picked}${grant}.`;
    }
  }
}

/** Plain cause and fix for a failure to open a pull request, or null when nothing fits. */
export function explainPullRequestOpenFailure(
  error: unknown,
): PullRequestOpenFailureExplanation | null {
  const failure = gitHubFailure(error);
  if (failure === null) return null;
  const repository = text(failure.repository) ?? "the repository";
  const host = text(failure.host) ?? "github.com";
  switch (failure._tag) {
    case "GitHubApiResponseError": {
      const said = messages(failure);
      if (said.some((message) => NO_COMMITS.test(message)))
        return {
          cause: "The branch has no commits ahead of its base branch",
          fix: "Commit the work to the branch first; with nothing to merge no pull request is needed.",
        };
      if (
        (failure.status === 403 || failure.status === 422) &&
        said.some((message) => GITHUB_WRITE_REFUSAL.test(message))
      )
        return {
          cause: `${sender(failure)} cannot write to ${repository}`,
          fix: credentialFix(failure, repository, "write to"),
        };
      return null;
    }
    case "GitHubApiNotFoundError":
      return {
        cause: `${sender(failure)} cannot see ${repository}`,
        fix: credentialFix(failure, repository, "see"),
      };
    case "GitHubApiAuthenticationError":
    case "GitHubCliAuthenticationError":
    case "GitHubNotSignedInError":
      return {
        cause: `GitHub refused this machine's sign-in for ${host}`,
        fix: `Run \`gh auth login --hostname ${host}\` on this machine, then finish the thread again.`,
      };
    case "GitHubHostDisabledError":
      return {
        cause: `GitHub host ${host} is turned off in Settings`,
        fix: "Turn it on in Settings → Source Control.",
      };
    case "GitHubCliMissingError":
    case "GitHubCliUnavailableError":
      return {
        cause: "The GitHub CLI is not installed on this machine",
        fix: "Install it and run `gh auth login`, or save a token in Settings → Source Control.",
      };
    case "GitHubApiRateLimitError":
    case "GitHubCliRateLimitError":
      return {
        cause: "GitHub's API rate limit is used up for this login",
        fix: "Nothing to do: the next finished turn after the limit resets opens it.",
      };
    default:
      return null;
  }
}
