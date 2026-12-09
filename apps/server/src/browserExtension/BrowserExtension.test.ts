// @effect-diagnostics nodeBuiltinImport:off -- drives the plain relay hub with a fake extension socket.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  BROWSER_EXTENSION_STORE_ID,
  DEFAULT_SERVER_SETTINGS,
  type ServerSettings,
  ServerSettingsError,
} from "@specweave-studio/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { afterAll, describe, expect, it } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ServerSettingsModule from "../serverSettings.ts";

import {
  BrowserExtension,
  BROWSER_EXTENSION_STORE_ORIGIN,
  layer as browserExtensionLayer,
  makeBrowserExtension,
  relayOriginExtensionId,
  relayRequestAllowed,
} from "./BrowserExtension.ts";
import { BROWSER_EXTENSION_DIR, isPaired, PAIRING_FILE } from "./pairingState.ts";
import {
  BrowserRelayHub,
  CLOSE_NOT_ALLOWED,
  CLOSE_REASON_UNPAIRED,
  CLOSE_REJECTED,
  type RelayLifecycleEvent,
} from "./relayHub.ts";

const HAND_LOADED_ID = "abcdefghijklmnopabcdefghijklmnop";
const HAND_LOADED_ORIGIN = `chrome-extension://${HAND_LOADED_ID}`;

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) NodeFS.rmSync(dir, { recursive: true, force: true });
});

function tempStateDir() {
  const stateDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "swc-relay-origin-"));
  dirs.push(stateDir);
  return stateDir;
}

function readToken(extension: ReturnType<typeof makeBrowserExtension>): string {
  const code = extension.pairing(false).pairingCode;
  return JSON.parse(Buffer.from(code.split(":")[2]!, "base64url").toString("utf8")).t;
}

function setup(allowHandLoaded?: () => boolean) {
  const stateDir = tempStateDir();
  const extension = makeBrowserExtension({
    stateDir,
    port: 8319,
    machineName: "mac",
    ...(allowHandLoaded === undefined ? {} : { allowHandLoaded }),
  });
  const code = extension.pairing(false).pairingCode;
  const json = JSON.parse(Buffer.from(code.split(":")[2]!, "base64url").toString("utf8"));
  const paired = () =>
    isPaired(
      NodeFS.readFileSync(NodePath.join(stateDir, BROWSER_EXTENSION_DIR, PAIRING_FILE), "utf8"),
    );
  return { extension, token: json.t as string, paired };
}

/** What the route does after `relayRequestAllowed`: open a socket bound to the Origin's id. */
function connect(
  extension: ReturnType<typeof makeBrowserExtension>,
  input: { origin: string; token?: string | undefined; claimedId?: string; label?: string },
) {
  const closed: Array<{ code: number; reason: string }> = [];
  const session = extension.hub.open(
    { send: () => {}, close: (code, reason) => closed.push({ code, reason }) },
    { extensionId: relayOriginExtensionId(input.origin) ?? "" },
  );
  session.receive(
    JSON.stringify({
      method: "hello",
      params: {
        protocol: 1,
        ...(input.token === undefined ? {} : { token: input.token }),
        label: input.label ?? "Work",
        extensionVersion: "1.0.0",
        extensionId: input.claimedId ?? relayOriginExtensionId(input.origin) ?? "",
        userAgent: "Mozilla/5.0 Chrome/141.0.0.0 Safari/537.36",
      },
    }),
  );
  return { closed, session };
}

describe("relayRequestAllowed: only the Chrome Web Store copy", () => {
  const store = { remoteAddress: "127.0.0.1", origin: BROWSER_EXTENSION_STORE_ORIGIN, headers: {} };

  it("accepts exactly the store origin from loopback", () => {
    expect(BROWSER_EXTENSION_STORE_ORIGIN).toBe(
      "chrome-extension://okoinngelinfjfkmkcnbgndapeiofgbb",
    );
    expect(relayRequestAllowed(store)).toBe(true);
    expect(relayRequestAllowed({ ...store, remoteAddress: "::1" })).toBe(true);
  });

  it("refuses another extension's origin", () => {
    expect(relayRequestAllowed({ ...store, origin: HAND_LOADED_ORIGIN })).toBe(false);
    expect(
      relayRequestAllowed({
        ...store,
        origin: "chrome-extension://pppppppppppppppppppppppppppppppp",
      }),
    ).toBe(false);
  });

  it("refuses the prefix alone and near misses of the store origin", () => {
    for (const origin of [
      "chrome-extension://",
      "chrome-extension://okoinngelinfjfkmkcnbgndapeiofgb",
      `${BROWSER_EXTENSION_STORE_ORIGIN}x`,
      `${BROWSER_EXTENSION_STORE_ORIGIN}/`,
      ` ${BROWSER_EXTENSION_STORE_ORIGIN}`,
      BROWSER_EXTENSION_STORE_ORIGIN.toUpperCase(),
      `moz-extension://${BROWSER_EXTENSION_STORE_ID}`,
      `https://${BROWSER_EXTENSION_STORE_ID}`,
    ])
      expect(relayRequestAllowed({ ...store, origin }), origin).toBe(false);
  });

  it("refuses web pages, other machines and proxies even for the store origin", () => {
    expect(relayRequestAllowed({ ...store, origin: "https://evil.example" })).toBe(false);
    expect(relayRequestAllowed({ ...store, origin: undefined })).toBe(false);
    expect(relayRequestAllowed({ ...store, remoteAddress: "192.168.1.5" })).toBe(false);
    expect(relayRequestAllowed({ ...store, remoteAddress: undefined })).toBe(false);
    for (const header of ["x-forwarded-for", "forwarded", "x-real-ip", "cf-connecting-ip"])
      expect(relayRequestAllowed({ ...store, headers: { [header]: "1.2.3.4" } })).toBe(false);
  });

  it("the developer switch admits a hand-loaded id, and nothing else", () => {
    const hand = { ...store, origin: HAND_LOADED_ORIGIN };
    expect(relayRequestAllowed({ ...hand, allowHandLoaded: false })).toBe(false);
    expect(relayRequestAllowed({ ...hand, allowHandLoaded: true })).toBe(true);
    expect(relayRequestAllowed({ ...store, allowHandLoaded: true })).toBe(true);
    for (const origin of ["chrome-extension://", "chrome-extension://abc", "https://evil.example"])
      expect(relayRequestAllowed({ ...store, origin, allowHandLoaded: true }), origin).toBe(false);
    expect(
      relayRequestAllowed({ ...hand, allowHandLoaded: true, remoteAddress: "192.168.1.5" }),
    ).toBe(false);
    expect(
      relayRequestAllowed({
        ...hand,
        allowHandLoaded: true,
        headers: { forwarded: "for=1.2.3.4" },
      }),
    ).toBe(false);
  });
});

describe("the pairing token stays the only authentication", () => {
  it("refuses the store origin with a missing or wrong token when pairing", () => {
    const { extension, paired } = setup();
    for (const token of [undefined, "", "x".repeat(43)]) {
      const fake = connect(extension, { origin: BROWSER_EXTENSION_STORE_ORIGIN, token });
      expect(fake.closed, String(token)).toEqual([
        { code: CLOSE_REJECTED, reason: "pairing code rejected" },
      ]);
    }
    expect(extension.hub.profiles()).toEqual([]);
    expect(paired()).toBe(false);
  });

  it("refuses the store origin with a missing or wrong token when connecting", () => {
    const { extension, token, paired } = setup();
    const good = connect(extension, { origin: BROWSER_EXTENSION_STORE_ORIGIN, token });
    expect(good.closed).toEqual([]);
    expect(paired()).toBe(true);
    for (const presented of [undefined, "", `${token}x`, token.slice(1)]) {
      const fake = connect(extension, {
        origin: BROWSER_EXTENSION_STORE_ORIGIN,
        token: presented,
        label: "Other",
      });
      expect(fake.closed, String(presented)).toEqual([
        { code: CLOSE_REJECTED, reason: "pairing code rejected" },
      ]);
    }
    // The paired profile is untouched and still the only one.
    expect(good.closed).toEqual([]);
    expect(extension.hub.profiles().map((profile) => profile.label)).toEqual(["Work"]);
    // After a reset the old token no longer connects either.
    extension.pairing(true);
    const stale = connect(extension, { origin: BROWSER_EXTENSION_STORE_ORIGIN, token });
    expect(stale.closed).toEqual([{ code: CLOSE_REJECTED, reason: "pairing code rejected" }]);
  });
});

describe("from the Chrome Web Store", () => {
  it("is decided by the Origin's id, not the id the hello claims", () => {
    const { extension, token } = setup();
    connect(extension, { origin: BROWSER_EXTENSION_STORE_ORIGIN, token, label: "Store" });
    connect(extension, {
      origin: HAND_LOADED_ORIGIN,
      token,
      claimedId: BROWSER_EXTENSION_STORE_ID,
      label: "Hand",
    });
    const byLabel = Object.fromEntries(
      extension.status().profiles.map((profile) => [profile.label, profile.fromStore]),
    );
    expect(byLabel).toEqual({ Store: true, Hand: false });
  });

  it("closes hand-loaded copies when the switch goes off and keeps the store copy", () => {
    const { extension, token } = setup();
    const store = connect(extension, {
      origin: BROWSER_EXTENSION_STORE_ORIGIN,
      token,
      label: "Store",
    });
    const hand = connect(extension, { origin: HAND_LOADED_ORIGIN, token, label: "Hand" });
    extension.hub.disconnectExtensions(
      (extensionId) => extensionId === BROWSER_EXTENSION_STORE_ID,
      "hand-loaded extension not allowed",
    );
    expect(hand.closed).toEqual([
      { code: CLOSE_NOT_ALLOWED, reason: "hand-loaded extension not allowed" },
    ]);
    expect(store.closed).toEqual([]);
    expect(extension.status().profiles.map((profile) => profile.label)).toEqual(["Store"]);
  });
});

describe("the developer switch at hello", () => {
  it("refuses a hand-loaded id while off, before the token, even after the socket opened", () => {
    let allow = true;
    const { extension, token, paired } = setup(() => allow);
    // The route admitted it while the switch was on; the switch went off before its hello.
    const closed: Array<{ code: number; reason: string }> = [];
    const session = extension.hub.open(
      { send: () => {}, close: (code, reason) => closed.push({ code, reason }) },
      { extensionId: HAND_LOADED_ID },
    );
    allow = false;
    session.receive(
      JSON.stringify({
        method: "hello",
        params: { protocol: 1, token, label: "Hand", extensionId: BROWSER_EXTENSION_STORE_ID },
      }),
    );
    expect(closed).toEqual([{ code: CLOSE_NOT_ALLOWED, reason: "extension not allowed" }]);
    expect(paired()).toBe(false);
    // The store copy is never affected by the switch.
    expect(connect(extension, { origin: BROWSER_EXTENSION_STORE_ORIGIN, token }).closed).toEqual(
      [],
    );
    allow = true;
    expect(connect(extension, { origin: HAND_LOADED_ORIGIN, token, label: "Hand" }).closed).toEqual(
      [],
    );
  });
});

/** The real layer with a settings double whose reads can fail and whose changes the test publishes. */
async function withLayer(
  initial: boolean | "unreadable",
  body: (input: {
    extension: ReturnType<typeof makeBrowserExtension>;
    publish: (allow: boolean) => Promise<void>;
  }) => Promise<void>,
) {
  const stateDir = tempStateDir();
  const settingsOf = (allow: boolean): ServerSettings => ({
    ...DEFAULT_SERVER_SETTINGS,
    allowHandLoadedBrowserExtension: allow,
  });
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const changes = yield* Queue.unbounded<ServerSettings>();
        const settingsDouble = {
          getSettings:
            initial === "unreadable"
              ? Effect.fail(
                  new ServerSettingsError({ settingsPath: "test", operation: "normalize" }),
                )
              : Effect.succeed(settingsOf(initial)),
          subscribeChanges: Effect.succeed(Stream.fromQueue(changes)),
        } as unknown as ServerSettingsModule.ServerSettingsService["Service"];
        const deps = Layer.mergeAll(
          Layer.succeed(ServerConfig.ServerConfig, {
            stateDir,
            port: 8319,
          } as unknown as ServerConfig.ServerConfig["Service"]),
          Layer.succeed(ServerEnvironment.ServerEnvironment, {
            getDescriptor: Effect.succeed({ label: "mac" }),
          } as unknown as ServerEnvironment.ServerEnvironment["Service"]),
          Layer.succeed(ServerSettingsModule.ServerSettingsService, settingsDouble),
        );
        const context = yield* Layer.build(browserExtensionLayer.pipe(Layer.provide(deps)));
        const extension = Context.get(context, BrowserExtension) as ReturnType<
          typeof makeBrowserExtension
        >;
        const publish = async (allow: boolean) => {
          Queue.offerUnsafe(changes, settingsOf(allow));
          // Let the layer's change fiber take the update.
          for (let i = 0; i < 50; i++) await new Promise((resolve) => setImmediate(resolve));
        };
        yield* Effect.promise(() => body({ extension, publish }));
      }),
    ),
  );
}

describe("the layer wires the switch from settings", () => {
  it("keeps hand-loaded copies out when settings cannot be read", async () => {
    await withLayer("unreadable", async ({ extension }) => {
      const token = readToken(extension);
      expect(connect(extension, { origin: HAND_LOADED_ORIGIN, token }).closed).toEqual([
        { code: CLOSE_NOT_ALLOWED, reason: "extension not allowed" },
      ]);
      expect(connect(extension, { origin: BROWSER_EXTENSION_STORE_ORIGIN, token }).closed).toEqual(
        [],
      );
    });
  });

  it("admits a hand-loaded copy while on and closes it when the switch goes off", async () => {
    await withLayer(true, async ({ extension, publish }) => {
      const token = readToken(extension);
      const hand = connect(extension, { origin: HAND_LOADED_ORIGIN, token, label: "Hand" });
      const store = connect(extension, {
        origin: BROWSER_EXTENSION_STORE_ORIGIN,
        token,
        label: "Store",
      });
      expect(hand.closed).toEqual([]);
      await publish(false);
      expect(hand.closed).toEqual([
        { code: CLOSE_NOT_ALLOWED, reason: "hand-loaded extension not allowed" },
      ]);
      expect(store.closed).toEqual([]);
      expect(connect(extension, { origin: HAND_LOADED_ORIGIN, token }).closed).toEqual([
        { code: CLOSE_NOT_ALLOWED, reason: "extension not allowed" },
      ]);
      await publish(true);
      expect(
        connect(extension, { origin: HAND_LOADED_ORIGIN, token, label: "Again" }).closed,
      ).toEqual([]);
    });
  });
});

describe("status for first-run's browser row", () => {
  it("says whether a profile paired with the current code, connected or not", () => {
    const { extension, token } = setup();
    expect(extension.status().paired).toBe(false);
    connect(extension, { origin: BROWSER_EXTENSION_STORE_ORIGIN, token, label: "Work" });
    expect(extension.status().paired).toBe(true);
    // A new code forgets the pairing.
    extension.pairing(true);
    expect(extension.status().paired).toBe(false);
  });

  it("reading the status makes no pairing code", () => {
    const stateDir = tempStateDir();
    const extension = makeBrowserExtension({ stateDir, port: 8319 });
    expect(extension.status().paired).toBe(false);
    expect(NodeFS.existsSync(NodePath.join(stateDir, BROWSER_EXTENSION_DIR, PAIRING_FILE))).toBe(
      false,
    );
  });

  it("sends chromeInstalled only where it was checked", () => {
    const stateDir = tempStateDir();
    const missing = makeBrowserExtension({ stateDir, port: 8319, chromeInstalled: () => false });
    expect(missing.status().chromeInstalled).toBe(false);
    const unchecked = makeBrowserExtension({
      stateDir: tempStateDir(),
      port: 8319,
      chromeInstalled: () => undefined,
    });
    expect("chromeInstalled" in unchecked.status()).toBe(false);
  });
});

describe("reconnect tab state, live rename and lifecycle events", () => {
  function openProfile(
    hub: BrowserRelayHub,
    hello: Record<string, unknown>,
    originId = BROWSER_EXTENSION_STORE_ID,
  ) {
    const sent: Array<Record<string, unknown>> = [];
    const closed: Array<{ code: number; reason: string }> = [];
    const session = hub.open(
      {
        send: (text) => sent.push(JSON.parse(text)),
        close: (code, reason) => closed.push({ code, reason }),
      },
      { extensionId: originId },
    );
    session.receive(
      JSON.stringify({
        method: "hello",
        params: {
          protocol: 1,
          token: "secret-tok",
          label: "Work",
          extensionVersion: "1.0.8",
          extensionId: originId,
          instanceId: "inst-1",
          sessionId: "sess-a",
          ...hello,
        },
      }),
    );
    return { session, sent, closed };
  }

  it("restores only the intersection of server and extension agentTabs within the same Chrome session", () => {
    const events: RelayLifecycleEvent[] = [];
    const hub = new BrowserRelayHub({
      verifyToken: (t) => t === "secret-tok",
      machineName: () => "M5",
      onLifecycleEvent: (e) => events.push(e),
    });

    const first = openProfile(hub, { agentTabs: [] });
    const profile1 = hub.profiles()[0]!;
    profile1.agentTabs.add(10);
    profile1.agentTabs.add(20);
    hub.claimTab(profile1, "thread-a", 10);
    hub.claimTab(profile1, "thread-b", 20);
    profile1.lastTabByThread.set("thread-a", 10);
    profile1.lastTabByThread.set("thread-b", 20);
    first.session.closed("service worker idle", 1001);

    // Same sessionId: tab 10 still open, tab 20 closed by user, tab 99 is a personal tab.
    const second = openProfile(hub, { agentTabs: [10, 99] });
    const welcome = second.sent.find((m) => m.method === "welcome") as {
      params: { keptAgentTabs: number[]; liveRename: boolean };
    };
    expect(welcome.params.liveRename).toBe(true);
    expect(welcome.params.keptAgentTabs).toEqual([10]);
    const profile2 = hub.profiles()[0]!;
    expect([...profile2.agentTabs]).toEqual([10]);
    expect(hub.tabOwner(profile2, 10)).toBe("thread-a");
    expect(hub.tabOwner(profile2, 20)).toBeNull();
    expect(profile2.lastTabByThread.get("thread-a")).toBe(10);
    expect(profile2.lastTabByThread.has("thread-b")).toBe(false);
    second.session.closed("", 1006);

    // Different sessionId (Chrome restarted): must NOT restore any prior tabs.
    const third = openProfile(hub, { sessionId: "sess-b", agentTabs: [10] });
    const welcome3 = third.sent.find((m) => m.method === "welcome") as {
      params: { keptAgentTabs: number[] };
    };
    expect(welcome3.params.keptAgentTabs).toEqual([]);
    expect([...hub.profiles()[0]!.agentTabs]).toEqual([]);

    // Lifecycle events recorded without ever exposing the token.
    expect(events.map((e) => e.kind)).toEqual([
      "connected",
      "disconnected",
      "reconnected",
      "disconnected",
      "reconnected",
    ]);
    expect(JSON.stringify(events)).not.toContain("secret-tok");
    expect(events[1]).toMatchObject({ kind: "disconnected", closeCode: 1001 });
  });

  it("clears saved tab state when unpaired", () => {
    const hub = new BrowserRelayHub({
      verifyToken: (t) => t === "secret-tok",
      machineName: () => "M5",
    });
    const first = openProfile(hub, { agentTabs: [] });
    hub.profiles()[0]!.agentTabs.add(42);
    first.session.closed(CLOSE_REASON_UNPAIRED, 1000);

    const second = openProfile(hub, { agentTabs: [42] });
    const welcome = second.sent.find((m) => m.method === "welcome") as {
      params: { keptAgentTabs: number[] };
    };
    expect(welcome.params.keptAgentTabs).toEqual([]);
  });

  it("renames a connected profile in place without dropping the socket and migrates legacy keys", () => {
    const events: RelayLifecycleEvent[] = [];
    const hub = new BrowserRelayHub({
      verifyToken: (t) => t === "secret-tok",
      machineName: () => "M5",
      onLifecycleEvent: (e) => events.push(e),
    });

    // Legacy install without instanceId: holds + saved tab state keyed by extensionId + label.
    const conn = openProfile(hub, { instanceId: "", label: "Profile 1", agentTabs: [] });
    const profile = hub.profiles()[0]!;
    const oldPersonKey = profile.personKey;
    hub.holdForPerson(profile, 77, "view-1");
    profile.agentTabs.add(55);

    conn.session.receive(JSON.stringify({ method: "rename", params: { label: "  Work  " } }));
    expect(conn.closed).toEqual([]);
    expect(profile.label).toBe("Work");
    expect(conn.sent.at(-1)).toEqual({ method: "renamed", params: { label: "Work" } });
    expect(hub.profileByPersonKey(oldPersonKey)).toBe(profile);
    expect(
      events.some((e) => e.kind === "renamed" && e.from === "Profile 1" && e.to === "Work"),
    ).toBe(true);

    // Reconnecting under the new label still finds the saved tab state and person hold.
    conn.session.closed("", 1006);
    const conn2 = openProfile(hub, { instanceId: "", label: "Work", agentTabs: [55] });
    const welcome = conn2.sent.find((m) => m.method === "welcome") as {
      params: { keptAgentTabs: number[] };
    };
    expect(welcome.params.keptAgentTabs).toEqual([55]);
    expect(hub.heldForPerson(hub.profiles()[0]!, 77)).toBe(true);
  });

  it("handles tab_released, stop/stopThreadsWithPrefix cleanup, CLOSE_REPLACED snapshots, and multi-rename", async () => {
    const events: RelayLifecycleEvent[] = [];
    const hub = new BrowserRelayHub({
      verifyToken: (t) => t === "secret-tok",
      machineName: () => "M5",
      onLifecycleEvent: (e) => events.push(e),
    });

    // 1. tab_released clears agentTabs, tabOwners and lastTabByThread even when not debugger-attached.
    const first = openProfile(hub, { sessionId: "sess-r", agentTabs: [] });
    const p1 = hub.profiles()[0]!;
    p1.agentTabs.add(11);
    p1.agentTabs.add(12);
    hub.claimTab(p1, "thread-x", 11);
    hub.claimTab(p1, "thread-x", 12);
    first.session.receive(JSON.stringify({ method: "tab_released", params: { tabId: 11 } }));
    expect([...p1.agentTabs]).toEqual([12]);
    expect(hub.tabOwner(p1, 11)).toBeNull();

    // 2. CLOSE_REPLACED snapshots tab state before dropping the old socket so the new socket inherits it.
    const second = openProfile(hub, { sessionId: "sess-r", agentTabs: [12] });
    const welcome2 = second.sent.find((m) => m.method === "welcome") as {
      params: { keptAgentTabs: number[] };
    };
    expect(welcome2.params.keptAgentTabs).toEqual([12]);
    expect(
      events.some((e) => e.kind === "replaced" && e.code === 4409 && e.reason === "replaced"),
    ).toBe(true);

    // 3. stop() clears agentTabs and sends release_tabs to the extension.
    await hub.stop(hub.profiles()[0]!.id);
    expect(second.sent.some((m) => m.method === "release_tabs")).toBe(true);

    // 4. stopThreadsWithPrefix clears disconnected savedTabStates for matching threads.
    const third = openProfile(hub, { sessionId: "sess-s", agentTabs: [] });
    const p3 = hub.profiles()[0]!;
    p3.agentTabs.add(21);
    hub.claimTab(p3, "prefix-1", 21);
    third.session.closed("arbitrary secret reason", 1006);
    // Peer-supplied close reason is classified, never logged verbatim.
    expect(JSON.stringify(events)).not.toContain("arbitrary secret reason");
    await hub.stopThreadsWithPrefix("prefix-");
    const fourth = openProfile(hub, { sessionId: "sess-s", agentTabs: [21] });
    const welcome4 = fourth.sent.find((m) => m.method === "welcome") as {
      params: { keptAgentTabs: number[] };
    };
    expect(welcome4.params.keptAgentTabs).toEqual([]);

    // 5. Multiple legacy renames resolve transitively and uniqueLabel caps at 60 chars.
    const legacy = openProfile(hub, { instanceId: "", label: "A", agentTabs: [] });
    const lp = hub.profiles().find((p) => p.label === "A")!;
    const keyA = lp.personKey;
    const endCreate = hub.beginPersonCreate(lp);
    legacy.session.receive(JSON.stringify({ method: "rename", params: { label: "B" } }));
    legacy.session.receive(JSON.stringify({ method: "rename", params: { label: "C" } }));
    expect(hub.profileByPersonKey(keyA)).toBe(lp);
    expect(() => hub.claimTab(lp, "thread-other", 99)).toThrow();
    endCreate();
    expect(() => hub.claimTab(lp, "thread-other", 99)).not.toThrow();

    const longName = "X".repeat(60);
    openProfile(hub, { instanceId: "inst-long-1", label: longName, agentTabs: [] });
    openProfile(hub, { instanceId: "inst-long-2", label: longName, agentTabs: [] });
    const dup = hub.profiles().find((p) => p.instanceId === "inst-long-2")!;
    expect(dup.label.length).toBeLessThanOrEqual(60);
    expect(dup.label.endsWith(" (2)")).toBe(true);
  });

  it("does not release a tab now owned by another thread when stopping an old thread, and avoids legacy rename-back cycles", async () => {
    let now = 1_000_000;
    const hub = new BrowserRelayHub({
      verifyToken: (t) => t === "secret-tok",
      machineName: () => "M5",
      now: () => now,
    });

    const c1 = openProfile(hub, { sessionId: "sess-own", agentTabs: [] });
    const p1 = hub.profiles()[0]!;
    p1.agentTabs.add(42);
    hub.claimTab(p1, "thread-a", 42);
    now += 3 * 60_000;
    hub.claimTab(p1, "thread-b", 42);

    // Stopping thread-a must not release tab 42 owned by thread-b.
    await hub.stop(p1.id, "thread-a");
    expect(hub.tabOwner(p1, 42)).toBe("thread-b");
    expect(p1.agentTabs.has(42)).toBe(true);
    expect(c1.sent.some((m) => m.method === "release_tabs")).toBe(false);

    // Disconnected stopThreadsWithPrefix for thread-a must also preserve tab 42 for thread-b.
    now += 3 * 60_000;
    hub.claimTab(p1, "old-a", 42);
    now += 3 * 60_000;
    hub.claimTab(p1, "keep-b", 42);
    c1.session.closed("network", 1006);
    await hub.stopThreadsWithPrefix("old-");
    const c2 = openProfile(hub, { sessionId: "sess-own", agentTabs: [42] });
    const welcome2 = c2.sent.find((m) => m.method === "welcome") as {
      params: { keptAgentTabs: number[] };
    };
    expect(welcome2.params.keptAgentTabs).toEqual([42]);

    // Legacy rename A -> B -> A must not create an alias cycle or rename to A (2).
    const legacy = openProfile(hub, { instanceId: "", label: "A", agentTabs: [] });
    const lp = hub.profiles().find((p) => p.label === "A")!;
    hub.holdForPerson(lp, 99, "view-1");
    legacy.session.receive(JSON.stringify({ method: "rename", params: { label: "B" } }));
    const keyB = lp.personKey;
    legacy.session.receive(JSON.stringify({ method: "rename", params: { label: "A" } }));
    expect(lp.label).toBe("A");
    expect(hub.profileByPersonKey(keyB)).toBe(lp);
  });
});
