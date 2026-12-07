import type { AdvertisedEndpoint, DesktopWslState } from "@specweave-studio/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  applyWslEnableSelection,
  canDisableTailscaleHttpsEndpoint,
  canRevokeOtherClients,
  isQrShareableEndpoint,
  isWslSettingsRowVisible,
  resolveTailscaleHttpsRowState,
  revokeClientNotice,
  revokeClientSessions,
  revokeUnusedClients,
  selectQrEndpointOption,
  togglePairingScopeSelection,
  UNUSED_CLIENT_AFTER_MS,
  unusedClientSessions,
  type UnusedClientCandidate,
} from "./ConnectionsSettings.logic";

describe("togglePairingScopeSelection", () => {
  it.each([
    {
      label: "adds terminal:read when terminal:operate is selected",
      current: ["orchestration:read"],
      scope: "terminal:operate",
      checked: true,
      expected: ["orchestration:read", "terminal:operate", "terminal:read"],
    },
    {
      label: "drops terminal:operate when terminal:read is cleared",
      current: ["terminal:read", "terminal:operate", "relay:read"],
      scope: "terminal:read",
      checked: false,
      expected: ["relay:read"],
    },
    {
      label: "keeps terminal:read when terminal:operate is cleared",
      current: ["terminal:read", "terminal:operate"],
      scope: "terminal:operate",
      checked: false,
      expected: ["terminal:read"],
    },
    {
      label: "toggles unrelated scopes on their own",
      current: ["terminal:read"],
      scope: "filesystem:read",
      checked: true,
      expected: ["terminal:read", "filesystem:read"],
    },
  ] as const)("$label", ({ current, scope, checked, expected }) => {
    expect(togglePairingScopeSelection(current, scope, checked)).toEqual(expected);
  });
});

const baseWslState: DesktopWslState = {
  enabled: false,
  distro: null,
  available: true,
  wslOnly: true,
  distros: [],
  preflightError: null,
};

describe("isWslSettingsRowVisible", () => {
  it("shows the retry row when the WSL state failed to load", () => {
    expect(isWslSettingsRowVisible({ state: null, error: "load failed" })).toBe(true);
  });

  it("hides an unavailable and unused WSL snapshot", () => {
    expect(
      isWslSettingsRowVisible({
        state: { ...baseWslState, available: false, wslOnly: false },
        error: null,
      }),
    ).toBe(false);
  });

  it("shows an available WSL snapshot", () => {
    expect(isWslSettingsRowVisible({ state: baseWslState, error: null })).toBe(true);
  });
});

describe("applyWslEnableSelection", () => {
  it("clears WSL-only and updates the distro before enabling both backends", async () => {
    const calls: Array<string> = [];
    let persistedWslOnly = true;
    let persistedDistro: string | null = "Ubuntu";
    const setWslDistro = vi.fn(async (distro: string | null) => {
      calls.push(`setWslDistro:${distro ?? "default"}`);
      persistedDistro = distro;
      return { ...baseWslState, distro, wslOnly: persistedWslOnly };
    });
    const setWslBackendEnabled = vi.fn(async (enabled: boolean) => {
      calls.push(`setWslBackendEnabled:${enabled}`);
      return {
        ...baseWslState,
        enabled,
        distro: persistedDistro,
        wslOnly: persistedWslOnly,
      };
    });
    const setWslOnly = vi.fn(async (enabled: boolean) => {
      calls.push(`setWslOnly:${enabled}`);
      persistedWslOnly = enabled;
      return { ...baseWslState, distro: persistedDistro, wslOnly: enabled };
    });

    const state = await applyWslEnableSelection({
      bridge: { setWslDistro, setWslBackendEnabled, setWslOnly },
      mode: "both",
      nextDistro: "Debian",
      persistedDistro: "Ubuntu",
    });

    expect(calls).toEqual(["setWslOnly:false", "setWslDistro:Debian", "setWslBackendEnabled:true"]);
    expect(state).toMatchObject({ enabled: true, distro: "Debian", wslOnly: false });
  });

  it("stages WSL-only before enabling without rewriting an unchanged distro", async () => {
    const calls: Array<string> = [];
    let persistedWslOnly = false;
    const setWslDistro = vi.fn(async () => baseWslState);
    const setWslOnly = vi.fn(async (enabled: boolean) => {
      calls.push(`setWslOnly:${enabled}`);
      persistedWslOnly = enabled;
      return { ...baseWslState, wslOnly: enabled };
    });
    const setWslBackendEnabled = vi.fn(async (enabled: boolean) => {
      calls.push(`setWslBackendEnabled:${enabled}`);
      return { ...baseWslState, enabled, wslOnly: persistedWslOnly };
    });

    const state = await applyWslEnableSelection({
      bridge: { setWslDistro, setWslBackendEnabled, setWslOnly },
      mode: "wsl-only",
      nextDistro: null,
      persistedDistro: null,
    });

    expect(calls).toEqual(["setWslOnly:true", "setWslBackendEnabled:true"]);
    expect(setWslDistro).not.toHaveBeenCalled();
    expect(state).toMatchObject({ enabled: true, wslOnly: true });
  });
});

function makeEndpoint(overrides: Partial<AdvertisedEndpoint>): AdvertisedEndpoint {
  return {
    id: "desktop-lan:http://192.168.1.42:4780",
    label: "Local network",
    provider: { id: "desktop-core", label: "Desktop", kind: "core", isAddon: false },
    httpBaseUrl: "http://192.168.1.42:4780",
    wsBaseUrl: "ws://192.168.1.42:4780",
    reachability: "lan",
    compatibility: { hostedHttpsApp: "unknown", desktopApp: "compatible" },
    source: "desktop-core",
    status: "available",
    ...overrides,
  };
}

describe("isQrShareableEndpoint", () => {
  it("excludes loopback endpoints so a scanned phone never dials itself", () => {
    expect(
      isQrShareableEndpoint(
        makeEndpoint({
          id: "desktop-loopback:4780",
          reachability: "loopback",
          httpBaseUrl: "http://127.0.0.1:4780",
        }),
      ),
    ).toBe(false);
  });

  it("excludes unavailable endpoints and keeps reachable ones", () => {
    expect(isQrShareableEndpoint(makeEndpoint({ status: "unavailable" }))).toBe(false);
    expect(isQrShareableEndpoint(makeEndpoint({}))).toBe(true);
    expect(
      isQrShareableEndpoint(makeEndpoint({ reachability: "private-network", status: "unknown" })),
    ).toBe(true);
  });
});

describe("selectQrEndpointOption", () => {
  const options = [
    {
      id: "desktop-loopback:4780",
      preferenceKey: "desktop-core:loopback:http",
      qrShareable: false,
    },
    {
      id: "tailscale-ip:http://100.84.12.7:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "tailscale-ip:http://100.84.12.8:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "desktop-lan:http://192.168.1.42:4780",
      preferenceKey: "desktop-core:lan:http",
      qrShareable: true,
    },
  ];

  it("resolves an explicit selection by unique endpoint id, not the shared preference key", () => {
    expect(selectQrEndpointOption(options, "tailscale-ip:http://100.84.12.8:4780", null)?.id).toBe(
      "tailscale-ip:http://100.84.12.8:4780",
    );
  });

  it("falls back to the saved default preference key when nothing is selected", () => {
    expect(selectQrEndpointOption(options, null, "desktop-core:lan:http")?.id).toBe(
      "desktop-lan:http://192.168.1.42:4780",
    );
  });

  it("skips non-QR-shareable options in the fallback so the panel never opens on loopback", () => {
    expect(selectQrEndpointOption(options, "tailscale-ip:gone", "nope")?.id).toBe(
      "tailscale-ip:http://100.84.12.7:4780",
    );
  });

  it("returns the first option when nothing is QR-shareable, and null when empty", () => {
    const loopbackOnly = options.slice(0, 1);
    expect(selectQrEndpointOption(loopbackOnly, null, null)?.id).toBe("desktop-loopback:4780");
    expect(selectQrEndpointOption([], "anything", "anything")).toBeNull();
  });
});

describe("canRevokeOtherClients", () => {
  it("permits revocation when a write-only grant cannot list clients", () => {
    expect(canRevokeOtherClients(null)).toBe(true);
  });

  it("disables revocation only when a loaded list has no other clients", () => {
    expect(canRevokeOtherClients([])).toBe(false);
    expect(canRevokeOtherClients([{ current: true }])).toBe(false);
    expect(canRevokeOtherClients([{ current: true }, { current: false }])).toBe(true);
  });
});

describe("resolveTailscaleHttpsRowState", () => {
  const endpoint = (overrides: Partial<AdvertisedEndpoint> = {}): AdvertisedEndpoint => ({
    id: "tailscale-magicdns:https://desktop.tail.ts.net/",
    label: "Tailscale HTTPS",
    provider: { id: "tailscale", label: "Tailscale", kind: "private-network", isAddon: true },
    httpBaseUrl: "https://desktop.tail.ts.net/",
    wsBaseUrl: "wss://desktop.tail.ts.net/",
    reachability: "private-network",
    compatibility: { hostedHttpsApp: "compatible", desktopApp: "compatible" },
    source: "desktop-addon",
    status: "available",
    ...overrides,
  });

  it("asks the user to check before Studio reads Tailscale", () => {
    expect(resolveTailscaleHttpsRowState({ endpoint: null, tailscaleChecked: false })).toEqual({
      kind: "unchecked",
    });
  });

  it("reports Tailscale as not found once it was read, or on older desktops", () => {
    expect(resolveTailscaleHttpsRowState({ endpoint: null, tailscaleChecked: true }).kind).toBe(
      "not-found",
    );
    expect(
      resolveTailscaleHttpsRowState({ endpoint: null, tailscaleChecked: undefined }).kind,
    ).toBe("not-found");
  });

  it("separates routes set up outside Studio from Studio's own", () => {
    expect(
      resolveTailscaleHttpsRowState({
        endpoint: endpoint({ managedOutsideStudio: true }),
        tailscaleChecked: true,
      }).kind,
    ).toBe("outside-studio");
    expect(
      resolveTailscaleHttpsRowState({
        endpoint: endpoint({ managedOutsideStudio: true, status: "unavailable" }),
        tailscaleChecked: true,
      }).kind,
    ).toBe("outside-studio-unreachable");
    expect(
      resolveTailscaleHttpsRowState({ endpoint: endpoint(), tailscaleChecked: true }).kind,
    ).toBe("on");
    expect(
      resolveTailscaleHttpsRowState({
        endpoint: endpoint({ status: "unavailable" }),
        tailscaleChecked: true,
      }).kind,
    ).toBe("off");
  });

  it("never offers to turn off a route set up outside Studio", () => {
    expect(canDisableTailscaleHttpsEndpoint(endpoint())).toBe(true);
    expect(canDisableTailscaleHttpsEndpoint(endpoint({ managedOutsideStudio: true }))).toBe(false);
    expect(canDisableTailscaleHttpsEndpoint(endpoint({ status: "unavailable" }))).toBe(false);
  });
});

describe("unusedClientSessions", () => {
  const now = Date.parse("2026-11-12T12:00:00.000Z");
  const old = new Date(now - UNUSED_CLIENT_AFTER_MS - 60_000).toISOString();
  const recent = new Date(now - 60 * 60_000).toISOString();
  const session = (overrides: Partial<UnusedClientCandidate> = {}): UnusedClientCandidate => ({
    sessionId: "session",
    subject: "one-time-token",
    label: "1068 installed check headless",
    deviceType: "desktop",
    principalKind: "device",
    issuedAt: old,
    lastConnectedAt: old,
    connected: false,
    current: false,
    ...overrides,
  });
  const ids = (sessions: ReadonlyArray<UnusedClientCandidate>) =>
    unusedClientSessions(sessions, now).map((entry) => entry.sessionId);

  it("offers a paired computer sign-in with no connection for a day", () => {
    expect(ids([session()])).toEqual(["session"]);
    expect(ids([session({ subject: "device-approval" })])).toEqual(["session"]);
    expect(ids([session({ label: undefined, principalKind: undefined })])).toEqual(["session"]);
  });

  it("starts at exactly a day", () => {
    const at = (ago: number) => session({ lastConnectedAt: new Date(now - ago).toISOString() });
    expect(ids([at(UNUSED_CLIENT_AFTER_MS)])).toEqual(["session"]);
    expect(ids([at(UNUSED_CLIENT_AFTER_MS - 1)])).toEqual([]);
  });

  it("keeps this app, a connected client and anything seen within a day", () => {
    expect(ids([session({ current: true })])).toEqual([]);
    expect(ids([session({ connected: true })])).toEqual([]);
    expect(ids([session({ lastConnectedAt: recent })])).toEqual([]);
  });

  it("keeps a sign-in that never connected, however old", () => {
    // The server records connections, not requests: a script looks like this.
    expect(ids([session({ lastConnectedAt: null })])).toEqual([]);
  });

  it("keeps everything that is not a person's computer", () => {
    expect(ids([session({ label: "iPhone", deviceType: "mobile" })])).toEqual([]);
    expect(ids([session({ label: "iPad", deviceType: "tablet" })])).toEqual([]);
    expect(ids([session({ deviceType: "bot" })])).toEqual([]);
    expect(ids([session({ deviceType: "unknown" })])).toEqual([]);
  });

  it("keeps the fleet's machines by principal and by label", () => {
    expect(ids([session({ principalKind: "coordinator", label: "Another label" })])).toEqual([]);
    expect(ids([session({ label: "Private fleet browser" })])).toEqual([]);
  });

  it("keeps every kind it does not know to be paired by a person", () => {
    for (const subject of [
      "fleet-invitation",
      "mcp-client",
      "cloud-connect",
      "phone-link:abc",
      "desktop-bootstrap",
      "cli-issued-session",
      "something-new",
    ])
      expect(ids([session({ subject })]), subject).toEqual([]);
  });

  it("does not take an unreadable time as proof of disuse", () => {
    expect(ids([session({ lastConnectedAt: "not a time" })])).toEqual([]);
  });
});

describe("revokeClientSessions", () => {
  it("revokes every sign-in, a few at a time", async () => {
    let running = 0;
    let most = 0;
    const revoke = vi.fn(async () => {
      running += 1;
      most = Math.max(most, running);
      await Promise.resolve();
      running -= 1;
    });
    const result = await revokeClientSessions(["a", "b", "c", "d", "e"], revoke, () => true, 2);
    expect(result).toEqual({ revoked: 5, failed: 0, skipped: 0, error: null });
    expect(revoke).toHaveBeenCalledTimes(5);
    expect(most).toBe(2);
  });

  it("goes on after a failure and reports the first message", async () => {
    const revoke = vi.fn(async (sessionId: string) => {
      if (sessionId !== "a") throw new Error(`refused ${sessionId}`);
    });
    expect(await revokeClientSessions(["a", "b", "c"], revoke, () => true, 1)).toEqual({
      revoked: 1,
      failed: 2,
      skipped: 0,
      error: "refused b",
    });
  });

  it("asks again right before each request", async () => {
    const revoke = vi.fn(async (_sessionId: string) => undefined);
    const result = await revokeClientSessions(["a", "b", "c"], revoke, (id) => id !== "b", 2);
    expect(result).toEqual({ revoked: 2, failed: 0, skipped: 1, error: null });
    expect(revoke.mock.calls.map(([id]) => id)).toEqual(["a", "c"]);
  });
});

describe("revokeUnusedClients", () => {
  const now = Date.parse("2026-11-12T12:00:00.000Z");
  const old = new Date(now - UNUSED_CLIENT_AFTER_MS - 60_000).toISOString();
  const session = (
    sessionId: string,
    overrides: Partial<UnusedClientCandidate> = {},
  ): UnusedClientCandidate => ({
    sessionId,
    subject: "one-time-token",
    label: "check",
    deviceType: "desktop",
    principalKind: undefined,
    issuedAt: old,
    lastConnectedAt: old,
    connected: false,
    current: false,
    ...overrides,
  });
  const run = (input: {
    readonly lists: ReadonlyArray<ReadonlyArray<UnusedClientCandidate> | null>;
    readonly confirm: boolean;
  }) => {
    let read = 0;
    const revoke = vi.fn(async (_sessionId: string) => undefined);
    const confirm = vi.fn(async (_count: number) => input.confirm);
    const result = revokeUnusedClients({
      // The first read is the question; later reads are after the answer.
      sessions: () => input.lists[Math.min(read++, input.lists.length - 1)] ?? null,
      now: () => now,
      confirm,
      revoke,
    });
    return { result, revoke, confirm };
  };

  it("asks with the number and revokes nothing when the owner says no", async () => {
    const { result, revoke, confirm } = run({
      lists: [[session("a"), session("b"), session("me", { current: true })]],
      confirm: false,
    });
    expect(await result).toBeNull();
    expect(confirm).toHaveBeenCalledWith(2);
    expect(revoke).not.toHaveBeenCalled();
  });

  it("does not ask when nothing is unused or the list is unknown", async () => {
    for (const lists of [[[session("me", { current: true })]], [null]]) {
      const { result, confirm } = run({ lists, confirm: true });
      expect(await result).toBeNull();
      expect(confirm).not.toHaveBeenCalled();
    }
  });

  it("leaves a client that connected while the question was open", async () => {
    const { result, revoke } = run({
      lists: [
        [session("a"), session("b")],
        [session("a"), session("b", { connected: true })],
      ],
      confirm: true,
    });
    expect(await result).toEqual({ revoked: 1, failed: 0, skipped: 1, error: null });
    expect(revoke.mock.calls.map(([id]) => id)).toEqual(["a"]);
  });

  it("never revokes a sign-in that was not in the number confirmed", async () => {
    const { result, revoke } = run({
      lists: [[session("a")], [session("a"), session("late")]],
      confirm: true,
    });
    expect(await result).toEqual({ revoked: 1, failed: 0, skipped: 0, error: null });
    expect(revoke.mock.calls.map(([id]) => id)).toEqual(["a"]);
  });

  it("revokes nothing once the list is unknown", async () => {
    const { result, revoke } = run({ lists: [[session("a")], null], confirm: true });
    expect(await result).toEqual({ revoked: 0, failed: 0, skipped: 1, error: null });
    expect(revoke).not.toHaveBeenCalled();
  });
});

describe("revokeClientNotice", () => {
  it("says a phone's removal on the other Macs is still pending", () => {
    expect(revokeClientNotice({ accountWide: "pending" })).toEqual({
      type: "warning",
      title: "Phone access revoked",
      description: "Removed on this Mac. Removal on your other Macs is pending and will retry.",
    });
  });

  it("says when the phone left every Mac", () => {
    expect(revokeClientNotice({ accountWide: "removed" })).toMatchObject({
      type: "success",
      description: "Removed on this Mac and your other Macs.",
    });
  });

  it("stays quiet for a sign-in that was never a phone", () => {
    expect(revokeClientNotice({ accountWide: "none" })).toBeNull();
    expect(revokeClientNotice({})).toBeNull();
  });
});
