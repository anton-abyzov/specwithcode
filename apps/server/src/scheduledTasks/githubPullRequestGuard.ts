/**
 * Decides whether a GitHub delivery may wake a webhook routine that carries a
 * GitHub guard. It reads only the signed payload's structured fields (event
 * header, action, repository, author, sender, draft, head repository), never
 * the title, body or diff, so a stranger's pull request is turned away before
 * any of its text reaches a prompt.
 *
 * Pure: the caller verifies the signature first and keeps the cooldown.
 */
import {
  WEBHOOK_GITHUB_GUARD_DEFAULT_COOLDOWN_MINUTES,
  type ScheduledTaskWebhookGithubGuard,
} from "@specweave-studio/contracts";

/** Pull request actions that mean new code to review. */
const REVIEWED_ACTIONS: ReadonlySet<string> = new Set([
  "opened",
  "reopened",
  "synchronize",
  "ready_for_review",
]);

export type GithubGuardDecision =
  | {
      readonly allow: true;
      /** Identifies the pull request for the cooldown: `owner/name#number`, lowercased. */
      readonly pullRequestKey: string;
      readonly cooldownMs: number;
    }
  | { readonly allow: false; readonly reason: string };

const deny = (reason: string): GithubGuardDecision => ({ allow: false, reason });

const record = (value: unknown): Readonly<Record<string, unknown>> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;

/** Lowercased, trimmed and deduplicated, the way a guard is stored. */
export function normalizeGithubGuardEntries(entries: ReadonlyArray<string>): Array<string> {
  return [
    ...new Set(
      entries
        .map((entry) =>
          entry
            .trim()
            .replace(/^@/u, "")
            .replace(/^https?:\/\/github\.com\//iu, "")
            .replace(/\.git$/iu, "")
            .replace(/\/+$/u, "")
            .toLowerCase(),
        )
        .filter((entry) => entry !== ""),
    ),
  ];
}

/** A guard as it is stored: entries normalised, cooldown null for the default. */
export function normalizeGithubGuard(
  guard: ScheduledTaskWebhookGithubGuard,
): ScheduledTaskWebhookGithubGuard {
  return {
    repositories: normalizeGithubGuardEntries(guard.repositories),
    authors: normalizeGithubGuardEntries(guard.authors),
    cooldownMinutes: guard.cooldownMinutes ?? null,
  };
}

/** Why a webhook schedule's guard cannot be saved, or null when it can (or has none). */
export function githubGuardSaveProblem(schedule: {
  readonly signature: unknown;
  readonly github?: ScheduledTaskWebhookGithubGuard | null | undefined;
}): string | null {
  const guard = schedule.github;
  if (guard == null) return null;
  // Without a signature anyone with the URL could forge the payload the guard trusts.
  if (schedule.signature === null) {
    return "A GitHub guard needs a signature check: turn on Require signature and set the webhook secret.";
  }
  if (guard.repositories.length === 0 || guard.authors.length === 0) {
    return "A GitHub guard needs at least one allowed repository and one allowed author.";
  }
  if (guard.repositories.some((entry) => !/^[\w.-]+\/[\w.-]+$/u.test(entry))) {
    return "Allowed repositories are written as owner/name, such as anton-abyzov/specwithcode.";
  }
  return null;
}

/** Parses a JSON body or GitHub's `application/x-www-form-urlencoded` form (`payload=`). */
function parsePayload(
  headers: Readonly<Record<string, string>>,
  bodyText: string,
): Readonly<Record<string, unknown>> | null {
  const contentType = (headers["content-type"] ?? "").toLowerCase();
  let json = bodyText;
  if (contentType.startsWith("application/x-www-form-urlencoded")) {
    const payload = new URLSearchParams(bodyText).get("payload");
    if (payload === null) return null;
    json = payload;
  }
  try {
    return record(JSON.parse(json));
  } catch {
    return null;
  }
}

export function evaluateGithubGuard(input: {
  readonly guard: ScheduledTaskWebhookGithubGuard;
  /** Lowercased header names. */
  readonly headers: Readonly<Record<string, string>>;
  readonly bodyText: string;
}): GithubGuardDecision {
  const event = (input.headers["x-github-event"] ?? "").trim().toLowerCase();
  if (event === "") return deny("Not a GitHub delivery (no X-GitHub-Event header).");
  if (event === "ping") return deny("GitHub ping: the webhook is connected.");
  if (event !== "pull_request")
    return deny(`GitHub event ${event.slice(0, 40)} is not a pull request.`);

  const payload = parsePayload(input.headers, input.bodyText);
  if (payload === null) return deny("The GitHub payload could not be read.");
  const action = text(payload.action) ?? "";
  if (!REVIEWED_ACTIONS.has(action)) {
    return deny(`Pull request action ${action.slice(0, 40) || "(none)"} is not reviewed.`);
  }

  const repository = text(record(payload.repository)?.full_name)?.toLowerCase() ?? null;
  const allowedRepositories = normalizeGithubGuardEntries(input.guard.repositories);
  if (repository === null || !allowedRepositories.includes(repository)) {
    return deny(`Repository ${repository?.slice(0, 140) ?? "(none)"} is not on the allowed list.`);
  }

  const pullRequest = record(payload.pull_request);
  const number = pullRequest?.number;
  if (pullRequest === null || typeof number !== "number" || !Number.isInteger(number)) {
    return deny("The delivery has no pull request number.");
  }
  const allowedAuthors = normalizeGithubGuardEntries(input.guard.authors);
  const author = text(record(pullRequest.user)?.login)?.toLowerCase() ?? null;
  if (author === null || !allowedAuthors.includes(author)) {
    return deny(`Author ${author?.slice(0, 40) ?? "(none)"} is not an allowed author.`);
  }
  const sender = text(record(payload.sender)?.login)?.toLowerCase() ?? null;
  if (sender === null || !allowedAuthors.includes(sender)) {
    return deny(`Sender ${sender?.slice(0, 40) ?? "(none)"} is not an allowed author.`);
  }
  if (pullRequest.draft === true) return deny("Draft pull requests are not reviewed.");
  const headRepository =
    text(record(record(pullRequest.head)?.repo)?.full_name)?.toLowerCase() ?? null;
  if (headRepository !== repository) {
    return deny("Pull requests from forks are not reviewed.");
  }

  const cooldownMinutes =
    input.guard.cooldownMinutes ?? WEBHOOK_GITHUB_GUARD_DEFAULT_COOLDOWN_MINUTES;
  return {
    allow: true,
    pullRequestKey: `${repository}#${number}`,
    cooldownMs: cooldownMinutes * 60_000,
  };
}
