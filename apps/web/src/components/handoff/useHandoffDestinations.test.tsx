import type { EnvironmentId } from "@specweave-studio/contracts";
import { act, create } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { HandoffDestination } from "./HandoffResults";

// Whether a destination "Needs an update", read from this app's feed facts and
// the destination's own "Include pre-releases" setting.
const state = vi.hoisted(() => ({
  appVersion: "1.2.6",
  configs: new Map<string, unknown>(),
  machines: [] as Array<{ environmentId: string; label: string; status: string }>,
  desktopUpdate: null as {
    prereleaseVersions?: ReadonlyArray<string>;
    latestPromotedVersion?: string | null;
  } | null,
}));

vi.mock("../../branding", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../branding")>()),
  get APP_VERSION() {
    return state.appVersion;
  },
}));
vi.mock("../../studio/fleet", () => ({
  useStudioFleet: () => ({ snapshot: { machines: state.machines } }),
}));
vi.mock("../../studio/machineNickname", () => ({
  useMachineNicknames: () => (environmentId: string, fallback?: string | null) =>
    fallback ?? environmentId,
}));
vi.mock("../../state/entities", () => ({ useServerConfigs: () => state.configs }));
vi.mock("../../state/desktopUpdate", () => ({
  useDesktopUpdateState: () => state.desktopUpdate,
}));

import { useHandoffDestinations } from "./useHandoffDestinations";

const SOURCE = "env-m4" as EnvironmentId;

function machine(environmentId: string, includePrereleases: boolean, serverVersion: string) {
  state.machines.push({ environmentId, label: environmentId, status: "reachable" });
  state.configs.set(environmentId, {
    environment: { environmentId, serverVersion },
    settings: { includePrereleases },
  });
}

/** Each destination's reason, by label. */
function reasons(): Record<string, string | null> {
  let destinations: HandoffDestination[] = [];
  function Probe() {
    destinations = useHandoffDestinations(SOURCE, false);
    return null;
  }
  act(() => {
    create(<Probe />);
  });
  return Object.fromEntries(
    destinations.map((destination) => [destination.label, destination.reason ?? null]),
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.appVersion = "1.2.6";
  state.configs.clear();
  state.machines.length = 0;
  state.desktopUpdate = { prereleaseVersions: ["1.2.6"] };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useHandoffDestinations with pre-releases", () => {
  it("does not mark a machine with the setting off as behind this app's pre-release", () => {
    machine("off", false, "1.2.5");
    machine("on", true, "1.2.5");

    expect(reasons()).toEqual({ off: null, on: "Needs an update" });
  });

  it("still marks a machine with the setting off as behind the newest promoted release", () => {
    state.desktopUpdate = { prereleaseVersions: ["1.2.6"], latestPromotedVersion: "1.2.5" };
    machine("behind", false, "1.2.4");
    machine("promoted", false, "1.2.5");

    expect(reasons()).toEqual({ behind: "Needs an update", promoted: null });
  });
});
