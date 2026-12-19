import type { GitHubSettings, SourceControlProviderAuth } from "@specweave-studio/contracts";

export type GitHubDiscoveredAccount = NonNullable<SourceControlProviderAuth["accounts"]>[number];

export interface GitHubHostGroup {
  readonly host: string;
  /** gh's active stored login, the one used when Settings pin nothing. */
  readonly activeAccount: string | null;
  /** Stored logins that work and can be pinned with `gh auth token --user`. */
  readonly selectable: ReadonlyArray<string>;
  /** Logins gh holds but cannot use; shown with their error. */
  readonly broken: ReadonlyArray<GitHubDiscoveredAccount>;
  /** Set when GH_TOKEN or a sibling overrides every stored login for this host. */
  readonly environmentVariable: string | null;
}

/** Groups gh's logins by host, in the order gh reported the hosts. */
export function groupGitHubAccounts(
  accounts: ReadonlyArray<GitHubDiscoveredAccount>,
  saved: GitHubSettings["hosts"] = {},
): ReadonlyArray<GitHubHostGroup> {
  // A stale rule must remain removable even after the last login disappears.
  const savedHosts = Object.keys(saved).filter(
    (host) => Object.keys(saved[host]?.repositoryAccounts ?? {}).length > 0,
  );
  const hosts = [...new Set([...accounts.map((entry) => entry.host), ...savedHosts])];
  return hosts.map((host) => {
    const entries = accounts.filter((entry) => entry.host === host);
    const stored = entries.filter((entry) => entry.environmentVariable === undefined);
    const selectable = stored.filter((entry) => entry.authenticated);
    return {
      host,
      activeAccount: (selectable.find((entry) => entry.active) ?? selectable[0])?.account ?? null,
      selectable: selectable.map((entry) => entry.account),
      broken: stored.filter((entry) => !entry.authenticated),
      environmentVariable:
        entries.find((entry) => entry.environmentVariable)?.environmentVariable ?? null,
    };
  });
}

export function repositoryTarget(input: string): string | null {
  const target = input.trim().toLowerCase();
  return /^[a-z0-9_-]+\/(?:[a-z0-9_.-]+|\*)$/.test(target) && !/\/\.{1,2}$/.test(target)
    ? target
    : null;
}

export interface GitHubHostChange {
  readonly enabled?: boolean;
  readonly account?: string | null;
  readonly rule?: { readonly target: string; readonly login: string | null };
}

/**
 * The full `hosts` map after one host changes. Hosts left on gh's defaults (enabled,
 * no pinned account) are dropped so settings only hold real choices.
 */
export function nextGitHubHosts(
  current: GitHubSettings["hosts"],
  host: string,
  change: GitHubHostChange,
): GitHubSettings["hosts"] {
  const previous = current[host];
  const enabled = change.enabled ?? previous?.enabled ?? true;
  const account = change.account === undefined ? previous?.account : (change.account ?? undefined);
  const { [host]: _replaced, ...rest } = current;
  const repositoryAccounts = { ...previous?.repositoryAccounts };
  if (change.rule) {
    const target = repositoryTarget(change.rule.target);
    if (change.rule.login === null) delete repositoryAccounts[change.rule.target];
    else if (target !== null && change.rule.login.trim())
      repositoryAccounts[target] = change.rule.login;
    else return current;
  }
  const hasBindings = Object.keys(repositoryAccounts).length > 0;
  if (enabled && account === undefined && !hasBindings) return rest;
  return {
    ...rest,
    [host]: {
      enabled,
      ...(hasBindings ? { repositoryAccounts } : {}),
      ...(account === undefined ? {} : { account }),
    },
  };
}
