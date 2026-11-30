import { EnvironmentId } from "@specweave-studio/contracts";
import { afterEach, expect, it, vi } from "vite-plus/test";

import {
  browserScreenViewerDeps,
  readMachineReadiness,
  askMachineToSetUp,
} from "./screenShareBrowser";

vi.mock("../../state/session", () => ({ readPreparedConnection: () => null }));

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
