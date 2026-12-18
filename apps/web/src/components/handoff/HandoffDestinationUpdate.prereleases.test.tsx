import type {
  EnvironmentId,
  HandoffPreflightResult,
  ServerConfig,
  ThreadId,
} from "@specweave-studio/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

// This app runs 1.0.70, which its feed lists as a pre-release: Update on the
// destination installs this app's version, so only an opted-in one is offered it.
const state = vi.hoisted(() => ({
  appVersion: "1.0.70",
  configs: new Map<string, unknown>(),
  desktopUpdate: null as {
    prereleaseVersions?: ReadonlyArray<string>;
    latestPromotedVersion?: string | null;
  } | null,
  // The version each Update button would install there.
  targets: [] as string[],
}));

vi.mock("../../branding", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../branding")>()),
  get APP_VERSION() {
    return state.appVersion;
  },
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: { readonly kind: string }) =>
    atom.kind === "update"
      ? { status: "idle" }
      : { _tag: "Success", value: { authenticated: true, scopes: ["environment:maintain"] } },
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    updateStateAtom: (id: string) => ({ kind: "update", id }),
    updateServer: { kind: "updateServer" },
  },
  updateOutdatedServer: { kind: "updateOutdatedServer" },
}));
vi.mock("../../state/session", () => ({
  environmentSession: { sessionStateAtom: (id: string) => ({ kind: "session", id }) },
}));
vi.mock("../../rpc/atomRegistry", () => ({ appAtomRegistry: { get: () => null } }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../../hooks/useSettings", () => ({ useEnvironmentSettings: () => false }));
vi.mock("../../state/entities", () => ({ useServerConfigs: () => state.configs }));
vi.mock("../../state/desktopUpdate", () => ({
  useDesktopUpdateState: () => state.desktopUpdate,
}));
vi.mock("../ServerUpdateAction", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ServerUpdateAction")>()),
  ServerUpdateAction: (props: { readonly targetVersion: string; readonly label: string }) => {
    state.targets.push(props.targetVersion);
    return <button type="button">{props.label}</button>;
  },
}));

import { HandoffDestinationUpdate } from "./HandoffDestinationUpdate";

const MINIS = "env-minis" as EnvironmentId;

const versionCheck = {
  threadId: "thread-1" as ThreadId,
  title: "Fix the build",
  ok: false,
  failures: [
    {
      check: "version",
      message:
        "Minis runs Persi 1.0.66 and M4 runs 1.0.70; they cannot hand off between these versions. Update Minis first.",
    },
  ],
  resume: true,
  runEnding: "active",
} as unknown as HandoffPreflightResult;

function destination(includePrereleases: boolean, serverVersion = "1.0.66") {
  state.configs = new Map([
    [
      MINIS,
      {
        environment: {
          environmentId: MINIS,
          label: "Minis",
          platform: { os: "darwin", arch: "arm64" },
          serverVersion,
          capabilities: {
            repositoryIdentity: true,
            serverSelfUpdate: "boot-service",
            desktopAppUpdate: false,
            serverUpdateThreadContinuation: false,
          },
        },
        settings: { includePrereleases },
      } as unknown as Pick<ServerConfig, "environment">,
    ],
  ]);
}

function render() {
  return renderToStaticMarkup(
    <HandoffDestinationUpdate environmentId={MINIS} label="Minis" results={[versionCheck]} />,
  );
}

beforeEach(() => {
  state.appVersion = "1.0.70";
  state.desktopUpdate = { prereleaseVersions: ["1.0.70"] };
  state.targets = [];
});

describe("HandoffDestinationUpdate with pre-releases", () => {
  it("does not offer this app's pre-release to a destination that has the setting off", () => {
    destination(false);
    expect(render()).toBe("");
  });

  it("offers it to a destination that opted in", () => {
    destination(true);
    expect(render()).toContain("Update Minis");
  });

  describe("with the newest promoted release known", () => {
    beforeEach(() => {
      state.appVersion = "1.2.6";
      state.desktopUpdate = { prereleaseVersions: ["1.2.6"], latestPromotedVersion: "1.2.5" };
    });

    it("offers a destination that has the setting off the promoted release", () => {
      destination(false, "1.2.4");
      expect(render()).toContain("Update Minis");
      expect(state.targets).toEqual(["1.2.5"]);
    });

    it("offers nothing to a destination already on the promoted release", () => {
      destination(false, "1.2.5");
      expect(render()).toBe("");
      expect(state.targets).toEqual([]);
    });

    it("offers this app's pre-release to a destination that opted in", () => {
      destination(true, "1.2.4");
      expect(render()).toContain("Update Minis");
      expect(state.targets).toEqual(["1.2.6"]);
    });
  });
});
