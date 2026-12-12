import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  clearWorkspaceProviderRefresh,
  isWorkspaceProviderRefreshFresh,
  MAX_RECENT_WORKSPACE_PROVIDER_REFRESHES,
  recordWorkspaceProviderRefresh,
  resetWorkspaceProviderRefreshCache,
  WORKSPACE_PROVIDER_REFRESH_TTL_MS,
} from "./workspaceProviderRefreshCache";

describe("workspaceProviderRefreshCache", () => {
  beforeEach(() => {
    resetWorkspaceProviderRefreshCache();
  });

  it("treats keys as fresh only within the TTL window", () => {
    const key = "env-1:codex:/repo";
    expect(isWorkspaceProviderRefreshFresh(key, 1_000)).toBe(false);

    recordWorkspaceProviderRefresh(key, 1_000);
    expect(isWorkspaceProviderRefreshFresh(key, 1_000)).toBe(true);
    expect(
      isWorkspaceProviderRefreshFresh(key, 1_000 + WORKSPACE_PROVIDER_REFRESH_TTL_MS - 1),
    ).toBe(true);
    expect(isWorkspaceProviderRefreshFresh(key, 1_000 + WORKSPACE_PROVIDER_REFRESH_TTL_MS)).toBe(
      false,
    );
  });

  it("clears failed refreshes only when the timestamp matches", () => {
    const key = "env-1:claude:/repo";
    recordWorkspaceProviderRefresh(key, 5_000);

    clearWorkspaceProviderRefresh(key, 4_000);
    expect(isWorkspaceProviderRefreshFresh(key, 5_500)).toBe(true);

    clearWorkspaceProviderRefresh(key, 5_000);
    expect(isWorkspaceProviderRefreshFresh(key, 5_500)).toBe(false);
  });

  it("evicts the oldest entry when exceeding the bounded capacity", () => {
    for (let i = 0; i <= MAX_RECENT_WORKSPACE_PROVIDER_REFRESHES; i += 1) {
      recordWorkspaceProviderRefresh(`env:inst:/repo-${i}`, 10_000 + i);
    }

    expect(
      isWorkspaceProviderRefreshFresh(
        "env:inst:/repo-0",
        10_000 + MAX_RECENT_WORKSPACE_PROVIDER_REFRESHES,
      ),
    ).toBe(false);
    expect(
      isWorkspaceProviderRefreshFresh(
        `env:inst:/repo-${MAX_RECENT_WORKSPACE_PROVIDER_REFRESHES}`,
        10_000 + MAX_RECENT_WORKSPACE_PROVIDER_REFRESHES,
      ),
    ).toBe(true);
  });
});
