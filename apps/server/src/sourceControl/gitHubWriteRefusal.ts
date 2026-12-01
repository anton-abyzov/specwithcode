/**
 * GitHub's words when a credential may read a repository but not write to it: opening a pull
 * request from a branch of a repository the login cannot push to answers 422 "must be a
 * collaborator"; other writes answer 403. No imports, so notice code can share it without
 * pulling the GitHub API service into its module graph.
 */
export const GITHUB_WRITE_REFUSAL =
  /must be a collaborator|must have (?:push|write|admin) access|resource not accessible by|not permitted to|permission to .* denied/i;
