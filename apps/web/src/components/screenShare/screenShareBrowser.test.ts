import { EnvironmentId } from "@specweave-studio/contracts";
import { afterEach, expect, it, vi } from "vite-plus/test";

import {
  browserScreenViewerDeps,
  readMachineReadiness,
  askMachineToSetUp,
  screenShareRouteOf,
} from "./screenShareBrowser";

const prepared = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../../state/session", () => ({
  readPreparedConnection: (environmentId: string) => prepared.get(environmentId) ?? null,
}));

const target = EnvironmentId.make("env-viewed-machine");
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("answers readiness and setup without waiting for a missing connection", async () => {
  vi.useFakeTimers();
  await expect(readMachineReadiness(target)).resolves.toBe("unreachable");
  await expect(askMachineToSetUp(target)).resolves.toBeNull();
});

it("opens without an announcement in a desktop window with the local environment disabled", () => {
  vi.stubGlobal("window", { desktopBridge: { getLocalEnvironmentEnabled: () => false } });
  expect(browserScreenViewerDeps(target).announce).toBeUndefined();
});

it("names the way to the machine from the prepared connection (1519 AC-28)", () => {
  const direct = (httpBaseUrl: string) => ({
    target: { _tag: "DirectConnectionTarget" },
    httpBaseUrl,
  });
  const cases = {
    relay: { target: { _tag: "RelayConnectionTarget" }, httpBaseUrl: "https://relay.example" },
    loopback: direct("http://127.0.0.1:3773"),
    tailnet: direct("http://m1.tail1234.ts.net:3773"),
    tailnetIp: direct("http://100.101.102.103:3773"),
    lan: direct("http://192.168.1.20:3773"),
    lanLocal: direct("http://m1.local:3773"),
    public: direct("https://machine.example.com"),
    broken: direct("not a url"),
  } as const;
  for (const [name, connection] of Object.entries(cases)) prepared.set(`env-${name}`, connection);
  const route = (name: string) => screenShareRouteOf(EnvironmentId.make(`env-${name}`));
  expect(route("relay")).toBe("relay");
  expect(route("loopback")).toBe("loopback");
  expect(route("tailnet")).toBe("tailnet");
  expect(route("tailnetIp")).toBe("tailnet");
  expect(route("lan")).toBe("lan");
  expect(route("lanLocal")).toBe("lan");
  expect(route("public")).toBe("public");
  expect(route("broken")).toBe("unknown");
  // No prepared connection: the way is not known.
  expect(route("missing")).toBe("unknown");
});
