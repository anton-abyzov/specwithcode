/**
 * GitHub keeps answering for a renamed or transferred repository under its old
 * name, but reports its pull requests under the new one. A checkout whose
 * remote still names the old repository then fails to recognize its own pull
 * request (1926: `anton-abyzov/specwithcode` became `anton-abyzov/persi`).
 *
 * @module gitHubRenamedRepository
 */
import type { NormalizedGitHubPullRequestRecord } from "./gitHubPullRequests.ts";

/**
 * `rows` read from the repository asked for as `queried`, whose current name GitHub gave as
 * `current`. Rows whose head is that same repository are reported under the queried name,
 * so they match the checkout's remote. A fork's head is another repository and stays as it is.
 */
export function reportUnderQueriedName(
  rows: ReadonlyArray<NormalizedGitHubPullRequestRecord>,
  queried: { readonly owner: string; readonly name: string },
  current: string | null | undefined,
): ReadonlyArray<NormalizedGitHubPullRequestRecord> {
  const queriedName = `${queried.owner}/${queried.name}`;
  const currentKey = current?.trim().toLowerCase() ?? "";
  if (currentKey === "" || currentKey === queriedName.toLowerCase()) return rows;
  return rows.map((row) =>
    row.isCrossRepository !== true && row.headRepositoryNameWithOwner?.toLowerCase() === currentKey
      ? {
          ...row,
          headRepositoryNameWithOwner: queriedName,
          headRepositoryOwnerLogin: queried.owner,
        }
      : row,
  );
}

/** A GraphQL `repository` object's own `nameWithOwner`, next to its aliased connections. */
export function repositoryCurrentName(
  repository: Readonly<Record<string, unknown>>,
): string | null {
  const value = repository.nameWithOwner;
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}
