import type { DesktopBridge } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const DESKTOP_AUTH = {
  policy: "desktop-managed-local",
  bootstrapMethods: ["desktop-bootstrap"],
  sessionMethods: ["browser-session-cookie"],
  sessionCookieName: "studio_session",
} as const;

let servicePort = 8319;

function installDesktopWindow() {
  const bridge = {
    // Read live, as the desktop serves the address it currently follows.
    getLocalEnvironmentBootstraps: () => [
      {
        id: "primary",
        label: "Local environment",
        httpBaseUrl: `http://127.0.0.1:${servicePort}`,
        wsBaseUrl: `ws://127.0.0.1:${servicePort}`,
      },
    ],
    getLocalEnvironmentBearerToken: async () => "fixture-desktop-bearer",
  } as unknown as DesktopBridge;
  vi.stubGlobal("window", {
    location: new URL("http://localhost/"),
    history: { state: null, replaceState: () => {} },
    desktopBridge: bridge,
  });
  vi.stubGlobal("document", { title: "SpecWithCode" });
}

function requestedUrls(fetch: ReturnType<typeof vi.fn>): string[] {
  return fetch.mock.calls.map(([input]) =>
    input instanceof Request ? input.url : String(input as string | URL),
  );
}

describe("primary environment HTTP client", () => {
  beforeEach(async () => {
    vi.resetModules();
    servicePort = 8319;
    installDesktopWindow();
    const { __resetDesktopPrimaryAuthForTests } = await import("./desktopAuth");
    __resetDesktopPrimaryAuthForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("calls the service at its new port once the desktop follows it there", async () => {
    const fetch = vi.fn(async () => Response.json({ authenticated: false, auth: DESKTOP_AUTH }));
    vi.stubGlobal("fetch", fetch);
    const { runPrimaryHttp } = await import("../../lib/runtime");
    const { PrimaryEnvironmentHttpClient } = await import("./httpClient");
    const readSession = () =>
      runPrimaryHttp(
        PrimaryEnvironmentHttpClient.pipe(
          Effect.flatMap((client) => client.auth.session({ headers: {} })),
        ),
      );

    await readSession();
    // An update restarted the installed service on another port.
    servicePort = 8420;
    await readSession();
    await readSession();

    expect(requestedUrls(fetch)).toEqual([
      "http://127.0.0.1:8319/api/auth/session",
      "http://127.0.0.1:8420/api/auth/session",
      "http://127.0.0.1:8420/api/auth/session",
    ]);
  });

  it("recovers the startup session read when the service moved while the window waited", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      // The old port has nothing listening any more.
      if (url.includes(":8319/")) throw new TypeError("Failed to fetch");
      return Response.json({ authenticated: false, auth: DESKTOP_AUTH });
    });
    vi.stubGlobal("fetch", fetch);
    const { fetchSessionState } = await import("./auth");

    const session = fetchSessionState();
    await vi.advanceTimersByTimeAsync(1_500);
    servicePort = 8420;
    await vi.advanceTimersByTimeAsync(1_000);

    await expect(session).resolves.toMatchObject({ authenticated: false, auth: DESKTOP_AUTH });
    const urls = requestedUrls(fetch);
    expect(urls.at(-1)).toBe("http://127.0.0.1:8420/api/auth/session");
    expect(urls.filter((url) => url.includes(":8420/"))).toHaveLength(1);
  });
});
