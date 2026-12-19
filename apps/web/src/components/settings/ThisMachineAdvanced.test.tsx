import { act, type ReactNode } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const runtime = vi.hoisted(() => ({
  controller: {
    isSignedIn: true as boolean,
    linkedToAnotherAccount: false as boolean,
    linkState: {
      data: { linked: true, cloudUserId: "user_a" } as object | null,
      isPending: false,
      error: null as string | null,
    },
    managedTunnelActive: true,
    publishAgentActivity: true,
    holdWebhooksWhileOffline: false,
    operationError: null as string | null,
    reconcileCloudState: vi.fn(async () => true),
  },
}));

vi.mock("~/cloud/publicConfig", () => ({ hasCloudPublicConfig: () => true }));
vi.mock("~/cloud/useCloudLinkController", () => ({
  useCloudLinkController: () => runtime.controller,
}));
vi.mock("~/cloud/useRememberConnectChoice", () => ({ useRememberConnectChoice: () => vi.fn() }));
vi.mock("~/state/environments", () => ({ usePrimaryEnvironmentId: () => "env-m5" }));
vi.mock("~/state/session", () => ({ readEnvironmentScope: () => true }));
vi.mock("../../teamRules/useTeamRules", () => ({ useTeamRules: () => ({ summary: undefined }) }));
vi.mock("../../teamRules/teamRulesView", () => ({ teamRulesReachLock: () => null }));
vi.mock("../clerk/useStudioConnectAuthPrompt", () => ({
  useStudioConnectAuthPrompt: () => ({ openAuthPrompt: vi.fn() }),
}));
vi.mock("../ui/toast", () => ({ toastManager: { add: vi.fn() } }));
vi.mock("../ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ render }: { render: ReactNode }) => <>{render}</>,
  TooltipPopup: ({ children }: { children: ReactNode }) => (
    <span data-disabled-reason>{children}</span>
  ),
}));
vi.mock("../ui/switch", () => ({
  Switch: (props: { "aria-label": string; disabled: boolean }) => (
    <input
      type="checkbox"
      role="switch"
      aria-label={props["aria-label"]}
      disabled={props.disabled}
    />
  ),
}));
vi.mock("./PhoneConnectSettings", () => ({ isPhoneConnectShown: () => true }));
vi.mock("./TeamRulesLock", () => ({
  TeamRulesInert: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("./settingsLayout", () => ({
  SettingsRow: ({ control }: { control?: ReactNode }) => <div>{control}</div>,
  TeamRulesLabel: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

import { CloudLinkRow } from "./ThisMachineAdvanced";

let renderer: ReactTestRenderer | null = null;

function render() {
  act(() => {
    renderer = create(<CloudLinkRow canReadRelay canManageRelay />);
  });
  const switches = renderer!.root.findAll(
    (node) => node.type === "input" && node.props.role === "switch",
  );
  const reasons = renderer!.root
    .findAll((node) => node.type === "span" && node.props["data-disabled-reason"] !== undefined)
    .map((node) => node.children.join(""));
  return { switches, reasons };
}

beforeEach(() => {
  vi.stubGlobal("window", { desktopBridge: {} });
  runtime.controller.isSignedIn = true;
  runtime.controller.linkedToAnotherAccount = false;
});
afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

describe("This machine's Persi switches (1736)", () => {
  it("are all inactive, with the reason, on a machine linked to another account", () => {
    runtime.controller.linkedToAnotherAccount = true;
    const { switches, reasons } = render();
    expect(switches.map((node) => node.props["aria-label"])).toEqual([
      "Enable Persi remote access",
      "Send activity for phone notifications",
      "Hold webhook requests while this machine is offline",
    ]);
    expect(switches.every((node) => node.props.disabled === true)).toBe(true);
    expect(reasons).toEqual(
      Array(3).fill(
        "This machine is linked to another Persi account. Sign in with that account to change it.",
      ),
    );
  });

  it("stay active for the account the machine is linked to", () => {
    const { switches, reasons } = render();
    expect(switches).toHaveLength(3);
    expect(switches.every((node) => node.props.disabled === false)).toBe(true);
    expect(reasons).toEqual([]);
  });
});
