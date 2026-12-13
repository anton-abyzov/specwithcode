import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";
import { beforeEach, vi } from "vite-plus/test";

const { fromPartition, sessions, showMessageBox } = vi.hoisted(() => ({
  fromPartition: vi.fn(),
  showMessageBox: vi.fn(),
  sessions: new Map<
    string,
    {
      readonly clearCache: ReturnType<typeof vi.fn>;
      readonly clearStorageData: ReturnType<typeof vi.fn>;
      readonly getUserAgent: ReturnType<typeof vi.fn<() => string>>;
      readonly setPermissionRequestHandler: ReturnType<typeof vi.fn>;
      readonly setPermissionCheckHandler: ReturnType<typeof vi.fn>;
      readonly setProxy: ReturnType<typeof vi.fn>;
      readonly setUserAgent: ReturnType<typeof vi.fn>;
      readonly webRequest: { readonly onBeforeRequest: ReturnType<typeof vi.fn> };
    }
  >(),
}));

vi.mock("electron", () => ({
  session: {
    fromPartition,
  },
  dialog: { showMessageBox },
  BrowserWindow: { fromWebContents: () => null },
}));

import { PREVIEW_EGRESS_BYPASS_LIST } from "@specweave-studio/shared/previewEgressProxy";
import * as BrowserSession from "./BrowserSession.ts";

const layer = BrowserSession.layer.pipe(Layer.provide(NodeServices.layer));

describe("BrowserSession", () => {
  beforeEach(() => {
    sessions.clear();
    showMessageBox.mockReset();
    fromPartition.mockReset();
    fromPartition.mockImplementation((partition: string) => {
      const browserSession = {
        clearCache: vi.fn(() => Promise.resolve()),
        clearStorageData: vi.fn(() => Promise.resolve()),
        getUserAgent: vi.fn(() => "Mozilla/5.0 Electron/41.5.0 studio/0.0.27"),
        setPermissionRequestHandler: vi.fn(),
        setPermissionCheckHandler: vi.fn(),
        setProxy: vi.fn(() => Promise.resolve()),
        setUserAgent: vi.fn(),
        webRequest: { onBeforeRequest: vi.fn() },
      };
      sessions.set(partition, browserSession);
      return browserSession;
    });
  });

  it.effect("derives deterministic partitions and memoizes sessions", () =>
    Effect.gen(function* () {
      const browserSessions = yield* BrowserSession.BrowserSession;

      const partition = yield* browserSessions.getPartition("scope-a");
      const first = yield* browserSessions.getSession("scope-a");
      const second = yield* browserSessions.getSession("scope-a");

      assert.strictEqual(partition, "persist:studio-preview-f051bb2c68cb7b2fe969");
      assert.strictEqual(first, second);
      assert.strictEqual(fromPartition.mock.calls.length, 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("cancels requests to link-local and metadata addresses in every preview session", () =>
    Effect.gen(function* () {
      const browserSessions = yield* BrowserSession.BrowserSession;
      yield* browserSessions.getSession("scope-a");
      yield* browserSessions.getSession("scope-b", false);

      for (const browserSession of sessions.values()) {
        assert.strictEqual(browserSession.webRequest.onBeforeRequest.mock.calls.length, 1);
        const listener = browserSession.webRequest.onBeforeRequest.mock.calls[0]![0] as (
          details: { url: string },
          callback: (response: { cancel: boolean }) => void,
        ) => void;
        const cancelled = (url: string) => {
          let cancel: boolean | undefined;
          listener({ url }, (response) => (cancel = response.cancel));
          return cancel;
        };
        assert.strictEqual(cancelled("http://169.254.169.254/latest/meta-data/"), true);
        assert.strictEqual(cancelled("ws://[::ffff:a9fe:a9fe]/"), true);
        assert.strictEqual(cancelled("http://localhost:5173/"), false);
        assert.strictEqual(cancelled("http://192.168.1.20:3000/"), false);
        assert.strictEqual(browserSession.setProxy.mock.calls.length, 1);
        const proxyConfig = browserSession.setProxy.mock.calls[0]![0] as {
          mode: string;
          proxyRules: string;
          proxyBypassRules: string;
        };
        assert.strictEqual(proxyConfig.mode, "fixed_servers");
        assert.match(proxyConfig.proxyRules, /^socks5:\/\/127\.0\.0\.1:\d+$/);
        assert.strictEqual(proxyConfig.proxyBypassRules, PREVIEW_EGRESS_BYPASS_LIST);
      }
      assert.strictEqual(sessions.size, 2);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps scopes that differ only by a lone surrogate in separate partitions", () =>
    Effect.gen(function* () {
      const browserSessions = yield* BrowserSession.BrowserSession;

      // TextEncoder folds a lone surrogate to U+FFFD, so without escaping these
      // two supported ids would hash to one partition and share every cookie.
      const loneSurrogate = yield* browserSessions.getPartition("p\ud800");
      const replacementChar = yield* browserSessions.getPartition("p\ufffd");
      assert.notStrictEqual(loneSurrogate, replacementChar);

      // The escape can't be forged with a literal backslash either.
      const literal = yield* browserSessions.getPartition("p\\ud800");
      assert.notStrictEqual(literal, loneSurrogate);

      // And a well-formed scope still lands on its historical partition.
      assert.strictEqual(
        yield* browserSessions.getPartition("scope-a"),
        "persist:studio-preview-f051bb2c68cb7b2fe969",
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps legacy defaults disjoint from nondefault profile partitions", () =>
    Effect.gen(function* () {
      const browserSessions = yield* BrowserSession.BrowserSession;

      // These share the same scope string: default environment `a::b`, and
      // environment `a` with nondefault profile `b`.
      const legacyDefault = yield* browserSessions.getPartition("a::b");
      const nondefaultProfile = yield* browserSessions.getPartition("a::b", true, "profile");

      assert.strictEqual(legacyDefault, "persist:studio-preview-78f0be89237d77f7a70e");
      assert.strictEqual(nondefaultProfile, "persist:studio-preview-profile-78f0be89237d77f7a70e");
      assert.notStrictEqual(nondefaultProfile, legacyDefault);
      assert.isTrue(browserSessions.isPartition(legacyDefault));
      assert.isTrue(browserSessions.isPartition(nondefaultProfile));
    }).pipe(Effect.provide(layer)),
  );

  // A rewritten session UA — any variant, even ones that keep the Electron
  // token — makes Cloudflare Turnstile loop with error 600010 (#5002), so
  // the guest must end up with Electron's native User-Agent. The mock applies
  // setUserAgent calls, so this fails on any reintroduced rewrite while still
  // permitting a harmless re-set of the unchanged native string.
  it.effect("keeps the guest's effective User-Agent equal to Electron's native one", () =>
    Effect.gen(function* () {
      // Electron's real UA shape: app token, then Chrome, then Electron, then
      // Safari — the token order and casing matter to any strip regex.
      const nativeUserAgent =
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) SpecWeaveStudio(Alpha)/0.0.33 Chrome/146.0.7680.216 Electron/41.5.0 Safari/537.36";
      fromPartition.mockReset();
      fromPartition.mockImplementation((partition: string) => {
        let userAgent = nativeUserAgent;
        const browserSession = {
          clearCache: vi.fn(() => Promise.resolve()),
          clearStorageData: vi.fn(() => Promise.resolve()),
          getUserAgent: vi.fn(() => userAgent),
          setPermissionRequestHandler: vi.fn(),
          setPermissionCheckHandler: vi.fn(),
          setProxy: vi.fn(() => Promise.resolve()),
          setUserAgent: vi.fn((next: string) => {
            userAgent = next;
          }),
          webRequest: { onBeforeRequest: vi.fn() },
        };
        sessions.set(partition, browserSession);
        return browserSession;
      });

      const browserSessions = yield* BrowserSession.BrowserSession;
      const partition = yield* browserSessions.getPartition("scope-a");
      yield* browserSessions.getSession("scope-a");

      const browserSession = sessions.get(partition);
      assert.isDefined(browserSession);
      assert.strictEqual(browserSession.getUserAgent(), nativeUserAgent);
    }).pipe(Effect.provide(layer)),
  );

  const permissionHandlers = Effect.gen(function* () {
    const browserSessions = yield* BrowserSession.BrowserSession;
    const partition = yield* browserSessions.getPartition("scope-a");
    yield* browserSessions.getSession("scope-a");
    const browserSession = sessions.get(partition);
    assert.isDefined(browserSession);
    const requestHandler = browserSession.setPermissionRequestHandler.mock.calls[0]?.[0];
    const checkHandler = browserSession.setPermissionCheckHandler.mock.calls[0]?.[0];
    assert.isFunction(requestHandler);
    assert.isFunction(checkHandler);
    const request = (permission: string, requestingUrl?: string): Promise<boolean> =>
      new Promise((resolve) => {
        requestHandler(
          {},
          permission,
          resolve,
          requestingUrl === undefined ? {} : { requestingUrl },
        );
      });
    const check = (
      permission: string,
      requestingOrigin = "",
      details?: { readonly requestingUrl?: string; readonly isMainFrame?: boolean },
    ): boolean => checkHandler(null, permission, requestingOrigin, details) as boolean;
    return { request, check };
  });

  it.effect("grants clipboard-sanitized-write through both handlers without asking", () =>
    Effect.gen(function* () {
      const { request, check } = yield* permissionHandlers;
      assert.isTrue(
        yield* Effect.promise(() => request("clipboard-sanitized-write", "https://a.example/")),
      );
      assert.isTrue(check("clipboard-sanitized-write", "https://a.example"));
      assert.strictEqual(showMessageBox.mock.calls.length, 0);

      // `clipboard-write` is not a real Electron permission — the async write API
      // uses `clipboard-sanitized-write` — so the stale name must not be granted,
      // and unrelated permissions stay denied.
      for (const permission of ["clipboard-write", "midi"]) {
        assert.isFalse(yield* Effect.promise(() => request(permission, "https://a.example/")));
        assert.isFalse(check(permission, "https://a.example"));
      }
    }).pipe(Effect.provide(layer)),
  );

  for (const permission of ["clipboard-read", "notifications", "geolocation"]) {
    it.effect(`asks once per origin before granting ${permission}`, () =>
      Effect.gen(function* () {
        const { request, check } = yield* permissionHandlers;
        // Before any answer the check handler reports no grant.
        assert.isFalse(check(permission, "https://a.example"));

        showMessageBox.mockResolvedValueOnce({ response: 1 });
        assert.isFalse(yield* Effect.promise(() => request(permission, "https://a.example/page")));
        assert.strictEqual(showMessageBox.mock.calls.length, 1);
        assert.include(JSON.stringify(showMessageBox.mock.calls[0]), "https://a.example");

        // A remembered Block answers without a second prompt.
        assert.isFalse(yield* Effect.promise(() => request(permission, "https://a.example/other")));
        assert.strictEqual(showMessageBox.mock.calls.length, 1);
        assert.isFalse(check(permission, "https://a.example"));

        // Another origin asks on its own, and Allow is remembered for it.
        showMessageBox.mockResolvedValueOnce({ response: 0 });
        assert.isTrue(yield* Effect.promise(() => request(permission, "https://b.example/")));
        assert.strictEqual(showMessageBox.mock.calls.length, 2);
        assert.isTrue(check(permission, "https://b.example"));
        assert.isTrue(yield* Effect.promise(() => request(permission, "https://b.example/x")));
        assert.strictEqual(showMessageBox.mock.calls.length, 2);
      }).pipe(Effect.provide(layer)),
    );
  }

  it.effect("refuses consent permissions for frames whose origin cannot be read", () =>
    Effect.gen(function* () {
      const { request, check } = yield* permissionHandlers;
      for (const url of ["about:srcdoc", "about:blank", "data:text/html,x", undefined]) {
        assert.isFalse(yield* Effect.promise(() => request("clipboard-read", url)));
      }
      assert.isFalse(check("geolocation", "null"));
      assert.strictEqual(showMessageBox.mock.calls.length, 0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses the check for a child frame without a readable origin of its own", () =>
    Effect.gen(function* () {
      const { request, check } = yield* permissionHandlers;
      showMessageBox.mockResolvedValueOnce({ response: 0 });
      assert.isTrue(yield* Effect.promise(() => request("geolocation", "https://a.example/")));
      // The allowed frame itself, and a check made with no frame (a service worker), still read granted.
      assert.isTrue(
        check("geolocation", "https://a.example", { requestingUrl: "https://a.example/map" }),
      );
      assert.isTrue(check("geolocation", "https://a.example"));
      // Its about:blank, about:srcdoc and data: children inherit the origin but are refused,
      // as the request handler refuses them.
      for (const requestingUrl of ["about:blank", "about:srcdoc", "data:text/html,x"]) {
        assert.isFalse(
          check("geolocation", "https://a.example", { requestingUrl, isMainFrame: false }),
          requestingUrl,
        );
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect("names the whole origin in the prompt, so two long origins never look alike", () =>
    Effect.gen(function* () {
      const { request } = yield* permissionHandlers;
      const prefix = `${"a".repeat(60)}.${"b".repeat(30)}`;
      const first = `https://${prefix}.trusted.example:8443`;
      const second = `https://${prefix}.attacker.example:8443`;
      showMessageBox.mockResolvedValue({ response: 1 });
      yield* Effect.promise(() => request("geolocation", `${first}/`));
      yield* Effect.promise(() => request("geolocation", `${second}/`));
      const messages = showMessageBox.mock.calls.map((call) => {
        const options = call.at(-1) as { message: string };
        return options.message;
      });
      assert.strictEqual(messages.length, 2);
      assert.notStrictEqual(messages[0], messages[1]);
      assert.include(messages[0], first);
      assert.include(messages[1], second);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("shows one prompt for concurrent requests from the same origin", () =>
    Effect.gen(function* () {
      const { request } = yield* permissionHandlers;
      let answer: (value: { response: number }) => void = () => {};
      showMessageBox.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      const first = request("geolocation", "https://a.example/");
      const second = request("geolocation", "https://a.example/again");
      yield* Effect.promise(() => Promise.resolve());
      assert.strictEqual(showMessageBox.mock.calls.length, 1);
      answer({ response: 0 });
      assert.deepEqual(yield* Effect.promise(() => Promise.all([first, second])), [true, true]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("blocks without remembering when the prompt fails", () =>
    Effect.gen(function* () {
      const { request } = yield* permissionHandlers;
      showMessageBox.mockRejectedValueOnce(new Error("no window"));
      assert.isFalse(yield* Effect.promise(() => request("clipboard-read", "https://a.example/")));
      showMessageBox.mockResolvedValueOnce({ response: 0 });
      assert.isTrue(yield* Effect.promise(() => request("clipboard-read", "https://a.example/")));
      assert.strictEqual(showMessageBox.mock.calls.length, 2);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("preserves partition scope and the platform failure chain", () => {
    const nativeCause = new Error("native digest failed");
    const platformCause = PlatformError.systemError({
      _tag: "Unknown",
      module: "Crypto",
      method: "digest",
      cause: nativeCause,
    });
    const layerFailingCrypto = Layer.succeed(
      Crypto.Crypto,
      Crypto.make({
        randomBytes: (size) => new Uint8Array(size),
        digest: () => Effect.fail(platformCause),
      }),
    );

    return Effect.gen(function* () {
      const browserSessions = yield* BrowserSession.BrowserSession;
      const error = yield* browserSessions.getPartition("environment-a").pipe(Effect.flip);

      assert.instanceOf(error, BrowserSession.BrowserSessionPartitionDerivationError);
      assert.equal(error.scope, "environment-a");
      assert.strictEqual(error.cause, platformCause);
      assert.strictEqual(error.cause.reason.cause, nativeCause);
    }).pipe(Effect.provide(BrowserSession.layer.pipe(Layer.provide(layerFailingCrypto))));
  });

  it.effect("preserves session scope, partition, and the Electron failure", () =>
    Effect.gen(function* () {
      const cause = new Error("Electron session failed");
      fromPartition.mockImplementationOnce(() => {
        throw cause;
      });
      const browserSessions = yield* BrowserSession.BrowserSession;
      const partition = yield* browserSessions.getPartition("environment-b");
      const error = yield* browserSessions.getSession("environment-b").pipe(Effect.flip);

      assert.instanceOf(error, BrowserSession.BrowserSessionCreationError);
      assert.equal(error.scope, "environment-b");
      assert.equal(error.partition, partition);
      assert.strictEqual(error.cause, cause);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("clears storage and cache for every created session", () =>
    Effect.gen(function* () {
      const browserSessions = yield* BrowserSession.BrowserSession;
      yield* browserSessions.getSession("scope-a");
      yield* browserSessions.getSession("scope-b");

      yield* browserSessions.clearCookies();
      yield* browserSessions.clearCache();

      assert.strictEqual(sessions.size, 2);
      for (const browserSession of sessions.values()) {
        assert.strictEqual(browserSession.clearStorageData.mock.calls.length, 1);
        assert.deepEqual(browserSession.clearStorageData.mock.calls[0], [
          {
            storages: ["cookies", "localstorage", "indexdb", "serviceworkers"],
          },
        ]);
        assert.strictEqual(browserSession.clearCache.mock.calls.length, 1);
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect("clears a partition whose session has not been opened yet", () =>
    Effect.gen(function* () {
      const browserSessions = yield* BrowserSession.BrowserSession;
      const partition = yield* browserSessions.getPartition("scope-untouched");

      // Deriving the partition string does not create the session, and the
      // clear only walks sessions it already holds. Without loading it first
      // this reports success and deletes nothing — which is what a user
      // clearing a profile after a restart would get.
      assert.isUndefined(sessions.get(partition));
      yield* browserSessions.clearCookies([partition]);
      assert.isUndefined(sessions.get(partition));

      yield* browserSessions.getSession("scope-untouched");
      yield* browserSessions.clearCookies([partition]);

      const created = sessions.get(partition);
      assert.isDefined(created);
      assert.strictEqual(created.clearStorageData.mock.calls.length, 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("correlates clear failures while still attempting every session", () =>
    Effect.gen(function* () {
      const browserSessions = yield* BrowserSession.BrowserSession;
      yield* browserSessions.getSession("scope-a");
      yield* browserSessions.getSession("scope-b");
      const firstPartition = yield* browserSessions.getPartition("scope-a");
      const secondPartition = yield* browserSessions.getPartition("scope-b");
      const firstSession = sessions.get(firstPartition);
      const secondSession = sessions.get(secondPartition);
      assert.isDefined(firstSession);
      assert.isDefined(secondSession);

      const storageCause = new Error("storage clear failed");
      secondSession.clearStorageData.mockImplementationOnce(() => Promise.reject(storageCause));
      const storageError = yield* browserSessions.clearCookies().pipe(Effect.flip);

      assert.instanceOf(storageError, BrowserSession.BrowserSessionStorageClearError);
      assert.equal(storageError.partition, secondPartition);
      assert.strictEqual(storageError.cause, storageCause);
      for (const browserSession of sessions.values()) {
        assert.strictEqual(browserSession.clearStorageData.mock.calls.length, 1);
      }

      const cacheCause = new Error("cache clear failed");
      firstSession.clearCache.mockImplementationOnce(() => Promise.reject(cacheCause));
      const cacheError = yield* browserSessions.clearCache().pipe(Effect.flip);

      assert.instanceOf(cacheError, BrowserSession.BrowserSessionCacheClearError);
      assert.equal(cacheError.partition, firstPartition);
      assert.strictEqual(cacheError.cause, cacheCause);
      for (const browserSession of sessions.values()) {
        assert.strictEqual(browserSession.clearCache.mock.calls.length, 1);
      }
    }).pipe(Effect.provide(layer)),
  );
});
