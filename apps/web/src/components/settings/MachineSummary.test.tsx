import { act, type ReactNode } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@specweave-studio/contracts";

const settings = vi.hoisted(() => ({
  value: {
    machinePhoneStepDismissed: {} as Record<string, boolean>,
    onboardingMachineRole: null as "main" | "joined" | null,
  },
  update: vi.fn(),
}));
vi.mock("@clerk/react", () => ({ useAuth: vi.fn(), useUser: vi.fn() }));
vi.mock("../../cloud/publicConfig", () => ({ hasCloudPublicConfig: vi.fn() }));
vi.mock("../../cloud/useCloudLinkController", () => ({ useCloudLinkController: vi.fn() }));
vi.mock("../../cloud/managedRelayState", () => ({ useManagedRelayPhones: vi.fn() }));
vi.mock("../../cloud/useRememberConnectChoice", () => ({ useRememberConnectChoice: vi.fn() }));
vi.mock("../clerk/useStudioConnectAuthPrompt", () => ({ useStudioConnectAuthPrompt: vi.fn() }));
vi.mock("../../hooks/useSettings", () => ({
  useClientSettings: (select: (value: typeof settings.value) => unknown) => select(settings.value),
  useUpdateClientSettings: () => settings.update,
}));
vi.mock("../../state/environments", () => ({ useEnvironment: vi.fn() }));
vi.mock("../../state/session", () => ({ useEnvironmentScope: vi.fn() }));
const names = vi.hoisted(() => ({ holders: new Map<string, string>() }));
vi.mock("../../studio/machineNickname", () => ({
  useMachineNickname: vi.fn(),
  useCustomMachineNickname: vi.fn(),
  useMachineNameHolder: () => (_id: string, name: string) => {
    const holder = names.holders.get(name.toLowerCase());
    return holder === undefined ? null : { environmentId: holder, name };
  },
}));
vi.mock("../../studio/machineIdentity", () => ({
  machineColorProps: (value: { color: string } | null | undefined) =>
    value ? { "data-machine-color": value.color } : {},
  useMachineIdentity: (id: string | null) =>
    id === null ? null : { environmentId: id, color: "teal", icon: "laptop" },
}));
vi.mock("./MachineColor", () => ({ MachineColorButton: () => null }));
const saveIdentity = vi.hoisted(() => vi.fn(() => true));
vi.mock("../../studio/useRenameMachine", () => ({
  useRenameMachine: () => ({ lock: null, saveIdentity }),
}));
vi.mock("../../teamRules/useTeamRules", () => ({ useTeamRules: vi.fn() }));
vi.mock("../../teamRules/teamRulesView", () => ({ teamRulesReachLock: vi.fn() }));
vi.mock("../../versionSkew", () => ({ resolveServerConfigVersionMismatch: vi.fn() }));
const desktopUpdate = vi.hoisted(() => ({
  value: null as {
    prereleaseVersions?: ReadonlyArray<string>;
    latestPromotedVersion?: string | null;
  } | null,
}));
vi.mock("../../state/desktopUpdate", () => ({ useDesktopUpdateState: () => desktopUpdate.value }));
vi.mock("./AddDeviceDialog", () => ({
  showMachinesTarget: vi.fn(),
  AddDeviceDialog: (props: { open: boolean; setup?: { step: { kind: string } } }) =>
    props.open ? <div data-add-device-dialog={props.setup?.step.kind ?? "own"} /> : null,
}));
vi.mock("./RenameMachineDialog", () => ({
  RenameMachineDialog: (props: { open: boolean; hostLabel: string }) =>
    props.open ? <div data-rename-dialog>{props.hostLabel}</div> : null,
}));

import { useAuth, useUser } from "@clerk/react";
import { useManagedRelayPhones } from "../../cloud/managedRelayState";
import { hasCloudPublicConfig } from "../../cloud/publicConfig";
import { useCloudLinkController } from "../../cloud/useCloudLinkController";
import { useRememberConnectChoice } from "../../cloud/useRememberConnectChoice";
import { useEnvironment } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { useCustomMachineNickname, useMachineNickname } from "../../studio/machineNickname";
import { teamRulesReachLock } from "../../teamRules/teamRulesView";
import { useTeamRules } from "../../teamRules/useTeamRules";
import { resolveServerConfigVersionMismatch } from "../../versionSkew";
import { useStudioConnectAuthPrompt } from "../clerk/useStudioConnectAuthPrompt";
import {
  MachineNextStepCard,
  MachineSetupState,
  MachineSummary,
  PHONE_POLL_MS,
  type MachineSetup,
} from "./MachineSummary";
import type { MachineRoleRow } from "./machineNextStep.logic";

const here = EnvironmentId.make("m4");
const openAuthPrompt = vi.fn();
const reconcileCloudState = vi.fn();
const rememberConnectChoice = vi.fn();
const refreshPhones = vi.fn();
const refreshLink = vi.fn();

const thisRow: MachineRoleRow = {
  label: "Sam's MacBook Pro",
  seen: { state: "this-machine" },
  workers: null,
  workHere: null,
};

interface World {
  configured?: boolean;
  desktop?: boolean;
  signedIn?: boolean;
  /** null: unread. */
  link?: { linked: boolean; managedTunnelActive?: boolean; revokedElsewhereAt?: string } | null;
  phones?: ReadonlyArray<unknown> | null;
  canManage?: boolean;
  lock?: "connect" | "phones" | null;
  mismatch?: { serverVersion: string; clientVersion: string; targetVersion?: string } | null;
}

function world(input: World = {}) {
  const signedIn = input.signedIn ?? false;
  const link =
    input.link === undefined ? { linked: false, managedTunnelActive: false } : input.link;
  vi.mocked(hasCloudPublicConfig).mockReturnValue(input.configured ?? true);
  if (input.desktop ?? true) vi.stubGlobal("window", { desktopBridge: {} });
  else vi.stubGlobal("window", {});
  vi.mocked(useAuth).mockReturnValue({ isLoaded: true, isSignedIn: signedIn } as never);
  vi.mocked(useUser).mockReturnValue({
    user: signedIn ? { primaryEmailAddress: { emailAddress: "sam@example.com" } } : null,
  } as never);
  vi.mocked(useCloudLinkController).mockReturnValue({
    linkState: { data: link, isPending: false, error: null, refresh: refreshLink },
    linked: link?.linked ?? false,
    managedTunnelActive: link?.managedTunnelActive ?? link?.linked ?? false,
    publishAgentActivity: false,
    operationError: null,
    reconcileCloudState,
  } as never);
  vi.mocked(useManagedRelayPhones).mockReturnValue({
    accountId: signedIn ? "acct" : null,
    data: signedIn ? (input.phones === undefined ? [] : input.phones) : null,
    isPending: false,
    refresh: refreshPhones,
  } as never);
  vi.mocked(useEnvironmentScope).mockReturnValue(input.canManage ?? true);
  vi.mocked(useTeamRules).mockReturnValue({ summary: undefined } as never);
  vi.mocked(teamRulesReachLock).mockImplementation(((_: unknown, path: string) =>
    path === input.lock ? { setBy: "Team rules", message: "Off" } : null) as never);
  vi.mocked(useStudioConnectAuthPrompt).mockReturnValue({
    authPrompt: null,
    openAuthPrompt,
    openSetupAuthPrompt: vi.fn(),
    openRenewAuthPrompt: vi.fn(),
  });
  vi.mocked(useRememberConnectChoice).mockReturnValue(rememberConnectChoice);
  vi.mocked(useEnvironment).mockReturnValue({
    label: "sams-mbp.local",
    serverConfig: {
      environment: { platform: { machine: "laptop" }, serverVersion: "1.0.233" },
    },
  } as never);
  vi.mocked(useMachineNickname).mockReturnValue("Sam's MacBook Pro");
  vi.mocked(useCustomMachineNickname).mockReturnValue(null);
  vi.mocked(resolveServerConfigVersionMismatch).mockReturnValue((input.mismatch ?? null) as never);
}

function textOf(node: ReactTestInstance | string): string {
  return typeof node === "string" ? node : node.children.map(textOf).join("");
}

const byAttr = (root: ReactTestInstance, name: string) =>
  root.findAll((node) => typeof node.type === "string" && node.props[name] !== undefined);

function page(rows: ReadonlyArray<MachineRoleRow> = [thisRow], body?: ReactNode) {
  let seen: MachineSetup | null = null;
  let renderer: ReactTestRenderer | null = null;
  act(() => {
    renderer = create(
      <MachineSetupState environmentId={here}>
        {(setup) => {
          seen = setup;
          return (
            <>
              <MachineSummary environmentId={here} rows={rows} setup={setup} />
              <MachineNextStepCard setup={setup} machineName="Sam's MacBook Pro">
                {body}
              </MachineNextStepCard>
            </>
          );
        }}
      </MachineSetupState>,
    );
  });
  const root = renderer!.root;
  return {
    root,
    setup: () => seen!,
    unmount: () => act(() => renderer!.unmount()),
    facts: () => byAttr(root, "data-machine-fact").map((fact) => textOf(fact)),
    step: () => byAttr(root, "data-machine-next-step")[0] ?? null,
    stepKind: () => byAttr(root, "data-machine-next-step")[0]?.props["data-machine-next-step"],
    buttons: () => root.findAllByType("button").map((button) => textOf(button)),
    press: (label: string) => {
      const button = root.findAllByType("button").find((item) => textOf(item) === label);
      if (!button) throw new Error(`No button "${label}"`);
      act(() => button.props.onClick());
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  desktopUpdate.value = null;
  settings.value = { machinePhoneStepDismissed: {}, onboardingMachineRole: null };
  reconcileCloudState.mockResolvedValue(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the machine's short name", () => {
  const named = (label: string) =>
    vi.mocked(useEnvironment).mockReturnValue({
      label,
      serverConfig: {
        environment: { platform: { machine: "laptop" }, serverVersion: "1.0.233" },
      },
    } as never);

  beforeEach(() => {
    names.holders.clear();
    saveIdentity.mockClear();
  });

  it("offers the chip in the computer name in one click", () => {
    world({ signedIn: true, link: { linked: true, managedTunnelActive: true }, phones: [{}] });
    named("Anton M5MAX PROLED");
    const view = page();
    expect(view.buttons()).toEqual(["Add a device or machine", "Call it M5", "Rename"]);
    view.press("Call it M5");
    expect(saveIdentity).toHaveBeenCalledWith(here, {
      name: "M5",
      color: "teal",
      icon: "laptop",
      short: "",
    });
  });

  it("leaves a name another machine already shows to the Rename dialog", () => {
    world({ signedIn: true, link: { linked: true, managedTunnelActive: true }, phones: [{}] });
    named("Anton M5MAX PROLED");
    names.holders.set("m5", "stale-m5");
    const view = page();
    expect(view.buttons()).toEqual(["Add a device or machine", "Rename"]);
  });

  it("offers nothing once a name is chosen, and keeps the computer name in view", () => {
    world({ signedIn: true, link: { linked: true, managedTunnelActive: true }, phones: [{}] });
    named("Anton M5MAX PROLED");
    vi.mocked(useCustomMachineNickname).mockReturnValue("M5");
    vi.mocked(useMachineNickname).mockReturnValue("M5");
    const view = page();
    expect(view.buttons()).toEqual(["Add a device or machine", "Rename"]);
    expect(textOf(byAttr(view.root, "data-machine-about")[0]!)).toContain(
      "Computer name Anton M5MAX PROLED",
    );
  });
});

describe("the version label", () => {
  it("names the promoted release a machine without pre-releases is offered", () => {
    world({
      signedIn: true,
      link: { linked: true, managedTunnelActive: true },
      phones: [{}],
      // This app runs the 1.2.6 pre-release; the machine has the setting off.
      mismatch: { serverVersion: "1.2.4", clientVersion: "1.2.6", targetVersion: "1.2.5" },
    });
    desktopUpdate.value = { prereleaseVersions: ["1.2.6"], latestPromotedVersion: "1.2.5" };
    const view = page();
    const about = textOf(byAttr(view.root, "data-machine-about")[0]!);
    expect(about).toContain("1.2.4, update to 1.2.5 available");
    expect(about).not.toContain("1.2.6");
    // The machine's config and this app's feed facts both reach the rule.
    expect(resolveServerConfigVersionMismatch).toHaveBeenCalledWith(
      expect.objectContaining({ environment: expect.anything() }),
      null,
      ["1.2.6"],
      "1.2.5",
    );
  });
});

describe("the one next step", () => {
  it("is Sign in while signed out, and the button opens the sign-in", () => {
    world();
    const view = page();
    expect(view.stepKind()).toBe("sign-in");
    expect(textOf(view.step()!)).toContain("Sign in to Persi");
    expect(view.buttons()).toEqual(["Add a device or machine", "Rename", "Sign in"]);
    view.press("Sign in");
    expect(openAuthPrompt).toHaveBeenCalledTimes(1);
    expect(reconcileCloudState).not.toHaveBeenCalled();
  });

  it("is Turn on once signed in, and turning on keeps the choice", async () => {
    world({ signedIn: true });
    const view = page();
    expect(view.stepKind()).toBe("turn-on");
    expect(view.buttons()).toEqual(["Add a device or machine", "Rename", "Turn on"]);
    await act(async () => {
      view.press("Turn on");
    });
    expect(reconcileCloudState).toHaveBeenCalledWith({ managedTunnel: true, publish: true });
    expect(rememberConnectChoice).toHaveBeenCalledWith(true);
  });

  it("says the machine was deregistered from another device, and offers to turn it on again", () => {
    world({
      signedIn: true,
      link: { linked: false, revokedElsewhereAt: "2026-11-12T23:00:00.000Z" },
    });
    const view = page();
    expect(view.stepKind()).toBe("turn-on");
    expect(view.facts()[0]).toBe("Connect: deregistered from another device");
    expect(textOf(byAttr(view.root, "data-machine-deregistered-elsewhere")[0]!)).toBe(
      "This machine was deregistered from another device, so it is off Persi.",
    );
    expect(view.buttons()).toContain("Turn on");
  });

  it("keeps activity for phone notifications off on a link that already had it off", async () => {
    world({ signedIn: true, link: { linked: true, managedTunnelActive: false } });
    const view = page();
    expect(view.stepKind()).toBe("turn-on");
    await act(async () => {
      view.press("Turn on");
    });
    expect(reconcileCloudState).toHaveBeenCalledWith({ managedTunnel: true, publish: false });
  });

  it("does not record a choice when turning on fails", async () => {
    world({ signedIn: true });
    reconcileCloudState.mockResolvedValue(false);
    const view = page();
    await act(async () => {
      view.press("Turn on");
    });
    expect(rememberConnectChoice).not.toHaveBeenCalled();
  });

  it("looks for the phone by itself while it waits, and stops once one is there", () => {
    vi.useFakeTimers();
    try {
      world({ signedIn: true, link: { linked: true, managedTunnelActive: true } });
      const waiting = page();
      expect(refreshPhones).not.toHaveBeenCalled();
      act(() => void vi.advanceTimersByTime(PHONE_POLL_MS * 2));
      expect(refreshPhones).toHaveBeenCalledTimes(2);
      expect(PHONE_POLL_MS).toBeLessThan(10_000);
      waiting.unmount();
      act(() => void vi.advanceTimersByTime(PHONE_POLL_MS * 2));
      expect(refreshPhones).toHaveBeenCalledTimes(2);

      refreshPhones.mockClear();
      world({ signedIn: true, link: { linked: true, managedTunnelActive: true }, phones: [{}] });
      page();
      act(() => void vi.advanceTimersByTime(PHONE_POLL_MS * 2));
      expect(refreshPhones).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("remembers Not now for this machine", () => {
    world({ signedIn: true, link: { linked: true, managedTunnelActive: true } });
    settings.value.machinePhoneStepDismissed = { m1: true };
    const view = page();
    view.press("Not now");
    expect(settings.update).toHaveBeenCalledWith({
      machinePhoneStepDismissed: { m1: true, m4: true },
    });
  });

  it("draws no step once done, with a phone linked or after Not now: the facts say it", () => {
    world({ signedIn: true, link: { linked: true, managedTunnelActive: true }, phones: [{}] });
    let view = page();
    expect(view.setup().step.kind).toBe("done");
    expect(view.step()).toBeNull();
    expect(textOf(view.root)).not.toContain("You are set");
    expect(view.buttons()).toEqual(["Add a device or machine", "Rename"]);

    world({ signedIn: true, link: { linked: true, managedTunnelActive: true } });
    settings.value.machinePhoneStepDismissed = { m4: true };
    view = page();
    expect(view.setup().step.kind).toBe("done");
    expect(view.step()).toBeNull();
  });

  it("says where to do it in a window that cannot change this machine's link", () => {
    world({ desktop: false });
    const view = page();
    expect(view.stepKind()).toBe("sign-in");
    expect(view.buttons()).toEqual(["Add a device or machine", "Rename"]);
    expect(textOf(view.step()!)).toContain("Open Persi on Sam's MacBook Pro to do this.");
  });

  it("offers no button without leave to manage the link", () => {
    world({ signedIn: true, canManage: false });
    const view = page();
    expect(view.stepKind()).toBe("turn-on");
    expect(view.buttons()).toEqual(["Add a device or machine", "Rename"]);
  });

  it("offers no step Team rules forbid, and the fact says why", () => {
    world({ signedIn: true, lock: "connect" });
    const view = page();
    expect(view.setup().step.kind).toBe("done");
    expect(view.step()).toBeNull();
    expect(view.facts()[0]).toBe("Connect: off by your team's rules");
    expect(view.setup().lock).toEqual({ setBy: "Team rules", message: "Off" });
  });

  it("hands on why the link could not be read, and a way to read it again", () => {
    world({ signedIn: true, link: null });
    vi.mocked(useCloudLinkController).mockReturnValue({
      linkState: { data: null, isPending: false, error: "offline", refresh: refreshLink },
      linked: false,
      managedTunnelActive: false,
      publishAgentActivity: false,
      operationError: null,
      reconcileCloudState,
    } as never);
    const view = page();
    expect(view.facts()[0]).toBe("Connect: could not check");
    expect(view.setup().error).toBe("offline");
    view.setup().retry();
    expect(refreshLink).toHaveBeenCalledTimes(1);
  });

  it("lists what to do instead under a link to another account, naming no account (1736)", () => {
    world({ signedIn: true, link: { linked: true, managedTunnelActive: true } });
    vi.mocked(useAuth).mockReturnValue({
      isLoaded: true,
      isSignedIn: true,
      userId: "user_b",
    } as never);
    vi.mocked(useCloudLinkController).mockReturnValue({
      linkState: {
        data: { linked: true, managedTunnelActive: true, cloudUserId: "user_a" },
        isPending: false,
        error: null,
        refresh: refreshLink,
      },
      linked: true,
      managedTunnelActive: true,
      publishAgentActivity: true,
      operationError: null,
      reconcileCloudState,
    } as never);
    const view = page();
    expect(view.facts()[0]).toBe("Connect: linked to another account");
    const block = byAttr(view.root, "data-machine-another-account")[0]!;
    expect(
      byAttr(block, "data-machine-another-account-choice").map(
        (node) => node.props["data-machine-another-account-choice"],
      ),
    ).toEqual(["sign-in", "changed-accounts", "shared-computer"]);
    const text = textOf(block);
    expect(text).toContain("Sign in with that account");
    expect(text).toContain("This is my computer and I changed accounts");
    expect(text).toContain("Someone else uses this computer too");
    expect(text).not.toMatch(/user_a|@/);
    expect(block.findByType("a").props.href).toBe(
      "https://github.com/anton-abyzov/persi/blob/main/docs/user/share-a-computer.md",
    );
    expect(view.step()).toBeNull();
  });

  it("lists no choices for a machine on this window's own account", () => {
    world({ signedIn: true, link: { linked: true, managedTunnelActive: true }, phones: [{}] });
    expect(byAttr(page().root, "data-machine-another-account")).toEqual([]);
  });

  it("has no step and reads no account in a build without Persi", () => {
    world({ configured: false });
    const view = page();
    expect(view.setup().step.kind).toBe("done");
    expect(view.step()).toBeNull();
    expect(view.facts()[0]).toBe("Connect: not in this build");
    expect(useAuth).not.toHaveBeenCalled();
    expect(useCloudLinkController).not.toHaveBeenCalled();
  });
});
