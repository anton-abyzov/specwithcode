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
  configs: new Map<string, unknown>(),
  desktopUpdate: null as { prereleaseVersions?: ReadonlyArray<string> } | null,
}));

vi.mock("../../branding", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../branding")>()),
  APP_VERSION: "1.0.70",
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

function destination(includePrereleases: boolean) {
  state.configs = new Map([
    [
      MINIS,
      {
        environment: {
          environmentId: MINIS,
          label: "Minis",
          platform: { os: "darwin", arch: "arm64" },
          serverVersion: "1.0.66",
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
  state.desktopUpdate = { prereleaseVersions: ["1.0.70"] };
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
});
