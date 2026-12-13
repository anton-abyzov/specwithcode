export const WORKSPACE_PROVIDER_REFRESH_TTL_MS = 30_000;
export const MAX_RECENT_WORKSPACE_PROVIDER_REFRESHES = 256;

const recentWorkspaceProviderRefreshes = new Map<string, number>();

export function isWorkspaceProviderRefreshFresh(key: string, now = Date.now()): boolean {
  const lastAt = recentWorkspaceProviderRefreshes.get(key);
  return lastAt !== undefined && now - lastAt < WORKSPACE_PROVIDER_REFRESH_TTL_MS;
}

export function recordWorkspaceProviderRefresh(key: string, now = Date.now()): void {
  recentWorkspaceProviderRefreshes.delete(key);
  recentWorkspaceProviderRefreshes.set(key, now);
  if (recentWorkspaceProviderRefreshes.size > MAX_RECENT_WORKSPACE_PROVIDER_REFRESHES) {
    const oldestKey = recentWorkspaceProviderRefreshes.keys().next().value;
    if (oldestKey !== undefined) recentWorkspaceProviderRefreshes.delete(oldestKey);
  }
}

export function clearWorkspaceProviderRefresh(key: string, expectedTimestamp?: number): void {
  if (
    expectedTimestamp !== undefined &&
    recentWorkspaceProviderRefreshes.get(key) !== expectedTimestamp
  ) {
    return;
  }
  recentWorkspaceProviderRefreshes.delete(key);
}

export function resetWorkspaceProviderRefreshCache(): void {
  recentWorkspaceProviderRefreshes.clear();
}
