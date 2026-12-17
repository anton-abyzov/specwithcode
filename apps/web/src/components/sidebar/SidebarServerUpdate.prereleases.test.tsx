import type { AuthSessionState, EnvironmentId, ServerConfig } from "@specweave-studio/contracts";
import { AsyncResult } from "effect/reactivity";
import type { ReactElement, ReactNode } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

// The pre-release rule at the sidebar's call site: what each other machine's
// Update row offers, read from this app's feed and that machine's own setting.
const state = vi.hoisted(() => ({
  appVersion: "1.0.66",
  configs: new Map<string, unknown>(),
  environments: [] as Array<{ readonly environmentId: string; readonly label: string }>,
  session: null as unknown,
  desktopUpdate: null as {
    availableVersion: string | null;
    downloadedVersion: string | null;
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
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: { readonly kind: string }) =>
    atom.kind === "update" ? { status: "idle" } : state.session,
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
vi.mock("../../rpc/atomRegistry", () => ({ appAtomRegistry: { get: () => state.session } }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../../hooks/useSettings", () => ({
  useEnvironmentSettings: (
    _environmentId: string,
    select: (settings: { continueThreadsAfterServerUpdate: boolean }) => unknown,
  ) => select({ continueThreadsAfterServerUpdate: false }),
}));
vi.mock("../../state/entities", () => ({ useServerConfigs: () => state.configs }));
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({ environments: state.environments }),
  usePrimaryEnvironmentId: () => null,
}));
vi.mock("../../state/desktopUpdate", () => ({
  useDesktopUpdateState: () => state.desktopUpdate,
}));
vi.mock("../ui/toast", () => ({ toastManager: { add: vi.fn() } }));
vi.mock("../ui/spinner", () => ({ Spinner: () => null }));
vi.mock("../ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  TooltipTrigger: ({ render }: { render: ReactElement }) => render,
  TooltipPopup: () => null,
}));

import { SidebarServerUpdate } from "./SidebarServerUpdate";

const currentSession = {
  authenticated: true,
  scopes: ["environment:maintain"],
  auth: {
    policy: "remote-reachable",
    bootstrapMethods: ["one-time-token"],
    sessionMethods: ["bearer-access-token"],
    sessionCookieName: "studio_session",
    serverUpdateScope: "environment:maintain",
  },
} as const satisfies AuthSessionState;

function server(environmentId: string, includePrereleases: boolean, serverVersion = "1.0.66") {
  state.configs.set(environmentId, {
    environment: {
      environmentId: environmentId as EnvironmentId,
      label: environmentId,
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
  } as unknown as Pick<ServerConfig, "environment">);
  state.environments.push({ environmentId, label: environmentId });
}

let renderer: ReactTestRenderer | null = null;

function text(node: ReactTestInstance | string): string {
  return typeof node === "string" ? node : node.children.map(text).join("");
}

/** The "machine from → to" label of each Update row. */
function offers(): string[] {
  act(() => {
    renderer = create(<SidebarServerUpdate />);
  });
  return renderer!.root
    .findAll((node) => node.type === "div" && node.props["data-testid"] === "sidebar-server-update")
    .map((row) => text(row.findAll((node) => node.type === "button")[0]!));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.configs.clear();
  state.environments.length = 0;
  state.session = AsyncResult.success(currentSession);
  state.desktopUpdate = null;
  state.appVersion = "1.0.66";
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

describe("SidebarServerUpdate with pre-releases", () => {
  it("offers a listed pre-release only to a machine that opted in", () => {
    state.desktopUpdate = {
      availableVersion: "1.0.70",
      downloadedVersion: null,
      prereleaseVersions: ["1.0.70"],
    };
    server("off", false);
    server("on", true);

    expect(offers()).toEqual(["on 1.0.66 → 1.0.70"]);
  });

  it("offers an opted-out machine the promoted download under a newer pre-release", () => {
    state.desktopUpdate = {
      availableVersion: "1.0.70",
      downloadedVersion: "1.0.68",
      prereleaseVersions: ["1.0.70"],
    };
    server("off", false);
    server("on", true);

    expect(offers()).toEqual(["off 1.0.66 → 1.0.68", "on 1.0.66 → 1.0.70"]);
  });

  it("offers an opted-out machine the newest promoted release while this app runs a pre-release", () => {
    state.appVersion = "1.2.6";
    state.desktopUpdate = {
      availableVersion: null,
      downloadedVersion: null,
      prereleaseVersions: ["1.2.6"],
      latestPromotedVersion: "1.2.5",
    };
    server("behind", false, "1.2.4");
    server("promoted", false, "1.2.5");
    server("opted-in", true, "1.2.4");

    expect(offers()).toEqual(["behind 1.2.4 → 1.2.5", "opted-in 1.2.4 → 1.2.6"]);
  });

  it("offers an opted-out machine the newest promoted release above the version this app runs", () => {
    // This app runs 1.2.4 and found the 1.2.6 pre-release; 1.2.5 is promoted.
    state.appVersion = "1.2.4";
    state.desktopUpdate = {
      availableVersion: "1.2.6",
      downloadedVersion: null,
      prereleaseVersions: ["1.2.6"],
      latestPromotedVersion: "1.2.5",
    };
    server("off", false, "1.2.4");
    server("on", true, "1.2.4");

    expect(offers()).toEqual(["off 1.2.4 → 1.2.5", "on 1.2.4 → 1.2.6"]);
  });
});
