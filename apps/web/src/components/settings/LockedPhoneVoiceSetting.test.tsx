import { RegistryContext } from "@effect/atom-react";
import { Atom, AtomRegistry, AsyncResult } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { VoiceStatus } from "@specweave-studio/contracts";

import { LockedPhoneVoiceSetting } from "./LockedPhoneVoiceSetting";

const mocks = vi.hoisted(() => ({
  desktop: true,
  url: "",
  connected: true,
  read: vi.fn(),
  update: vi.fn(),
}));
vi.mock("../../env", () => ({
  get isElectron() {
    return mocks.desktop;
  },
}));
vi.mock("../../state/environments", () => ({
  usePrimaryEnvironment: () => ({
    environmentId: "local",
    entry: { target: { _tag: "PrimaryConnectionTarget", httpBaseUrl: mocks.url } },
    connection: { phase: mocks.connected ? "connected" : "disconnected" },
  }),
}));
vi.mock("../../state/session", () => ({ environmentSession: { sessionStateAtom: () => session } }));
vi.mock("../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("@specweave-studio/client-runtime/state/runtime", () => ({
  createEnvironmentRpcCommand: (_: unknown, config: { tag: string }) => config.tag,
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand(tag: string, options: object) {
    expect(options).toMatchObject({ reportFailure: false, reportDefect: false });
    switch (tag) {
      case "voice.status":
        return mocks.read;
      case "voice.updatePreferences":
        return mocks.update;
      default:
        return vi.fn();
    }
  },
}));
vi.mock("./settingsLayout", () => ({
  SettingsRow: ({
    title,
    description,
    status,
    control,
  }: {
    title: string;
    description: ReactNode;
    status: ReactNode;
    control: ReactNode;
  }) => (
    <section aria-label={title}>
      {description}
      {status}
      {control}
    </section>
  ),
}));
vi.mock("../ui/button", () => ({
  Button: (props: React.ComponentProps<"button">) => <button {...props} />,
  InlineButton: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../ui/switch", () => ({
  Switch: (props: {
    checked: boolean;
    disabled?: boolean;
    onCheckedChange: (checked: boolean) => void;
    "aria-label": string;
  }) => (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props["aria-label"]}
      disabled={props.disabled}
      onClick={() => props.onCheckedChange(!props.checked)}
    />
  ),
}));

const TITLE = "Talk while your iPhone is locked";
const owner = {
  authenticated: true,
  machineOwner: true,
  permissions: ["settings:write", "orchestration:read"],
};
const session = Atom.make(AsyncResult.success(owner));
const off: VoiceStatus = {
  liveKeySaved: true,
  liveAvailable: true,
  monthlySpentUsd: 1.25,
  monthlyCapUsd: 8,
  sessionLimitMinutes: 12,
  lockedPhoneVoice: false,
  percy: "ready",
};
const on: VoiceStatus = { ...off, lockedPhoneVoice: true };
const rpcText = "synthetic-rpc-error-text";
let registry: AtomRegistry.AtomRegistry;
let renderer: ReactTestRenderer;
const ok = (value: VoiceStatus) => ({ _tag: "Success", value });
const render = async () => {
  await act(() => {
    renderer = create(
      <RegistryContext.Provider value={registry}>
        <LockedPhoneVoiceSetting />
      </RegistryContext.Provider>,
    );
  });
};
const text = () => JSON.stringify(renderer.toJSON());
const switches = () => renderer.root.findAll((node) => node.props.role === "switch");
const toggle = () => switches()[0]!;
const flip = () => act(() => toggle().props.onClick());
const button = (name: string) =>
  renderer.root.findAllByType("button").find((b) => b.children.includes(name))!;

beforeEach(() => {
  registry = AtomRegistry.make();
  mocks.desktop = true;
  mocks.url = "http://127.0.0.1:8660";
  mocks.connected = true;
  mocks.read.mockReset().mockResolvedValue(ok(off));
  mocks.update
    .mockReset()
    .mockImplementation(({ input }) =>
      Promise.resolve(ok({ ...off, lockedPhoneVoice: input.lockedPhoneVoice })),
    );
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(async () => {
  await act(() => renderer?.unmount());
  registry.dispose();
  vi.unstubAllGlobals();
});

describe("locked-phone voice switch", () => {
  it("turns on with only the switch key and points to the iPhone toggle", async () => {
    await render();
    expect(renderer.root.findByType("section").props["aria-label"]).toBe(TITLE);
    expect(mocks.read).toHaveBeenCalledWith({ environmentId: "local", input: {} });
    expect(toggle().props["aria-checked"]).toBe(false);
    expect(toggle().props["aria-label"]).toBe(TITLE);
    expect(text()).toContain("Your usual approvals still need a tap.");
    await flip();
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls[0]![0]).toEqual({
      environmentId: "local",
      input: { lockedPhoneVoice: true },
    });
    expect(toggle().props["aria-checked"]).toBe(true);
    expect(text()).toContain("Next, turn on Talk while locked in Voice settings on your iPhone.");
  });

  it("turns off with only the switch key and says locked sessions end now", async () => {
    mocks.read.mockResolvedValue(ok(on));
    await render();
    expect(toggle().props["aria-checked"]).toBe(true);
    await flip();
    expect(mocks.update.mock.calls[0]![0]).toEqual({
      environmentId: "local",
      input: { lockedPhoneVoice: false },
    });
    expect(toggle().props["aria-checked"]).toBe(false);
    expect(text()).toContain(
      "Off. A locked iPhone or Watch cannot talk to Persi. Turning it off ends any locked session now.",
    );
  });

  it.each([
    ["a failure", { _tag: "Failure", cause: new Error(rpcText) }],
    ["an unchanged status", ok(off)],
  ])("shows a fixed alert on %s and checks again on request", async (_, refused) => {
    mocks.update.mockResolvedValue(refused);
    await render();
    await flip();
    const alert = renderer.root.find((node) => node.props.role === "alert");
    expect(alert.children).toContain("Could not confirm the change.");
    expect(text()).not.toContain(rpcText);
    expect(switches()).toHaveLength(0);
    mocks.read.mockResolvedValue(ok(on));
    await act(() => button("Check again").props.onClick());
    expect(mocks.read).toHaveBeenCalledTimes(2);
    expect(toggle().props["aria-checked"]).toBe(true);
  });

  it("sends one update for two quick clicks and stays disabled while busy", async () => {
    let finish: (value: unknown) => void = () => {};
    mocks.update.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await render();
    const click = toggle().props.onClick;
    await act(() => {
      click();
      click();
    });
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(toggle().props.disabled).toBe(true);
    await act(async () => finish(ok(on)));
    expect(toggle().props.disabled).toBe(false);
    expect(toggle().props["aria-checked"]).toBe(true);
  });

  it("stays disabled when this machine cannot read the voice budget", async () => {
    mocks.read.mockResolvedValue(ok({ ...off, unavailable: "live-unavailable" }));
    await render();
    expect(toggle().props.disabled).toBe(true);
    expect(text()).toContain("This machine cannot read the live voice budget.");
  });

  it("works without a saved live key, because built-in locked voice needs none", async () => {
    mocks.read.mockResolvedValue(
      ok({ ...off, liveKeySaved: false, liveAvailable: false, unavailable: "no-live-key" }),
    );
    await render();
    expect(toggle().props.disabled).toBe(false);
    await flip();
    expect(mocks.update.mock.calls[0]![0]).toEqual({
      environmentId: "local",
      input: { lockedPhoneVoice: true },
    });
  });

  it.each([
    "browser",
    "remote primary",
    "disconnected",
    "non-owner",
    "signed out",
    "read only",
    "voice only",
  ])("does not read status or offer the switch for a %s session", async (kind) => {
    if (kind === "browser") mocks.desktop = false;
    if (kind === "remote primary") mocks.url = "https://remote.example.test";
    if (kind === "disconnected") mocks.connected = false;
    registry.set(
      session,
      AsyncResult.success({
        ...owner,
        machineOwner: kind !== "non-owner",
        authenticated: kind !== "signed out",
        permissions:
          kind === "voice only"
            ? ["voice:converse"]
            : kind === "read only"
              ? ["orchestration:read"]
              : owner.permissions,
      }),
    );
    await render();
    expect(mocks.read).not.toHaveBeenCalled();
    expect(switches()).toHaveLength(0);
    expect(text()).toContain("Change this in the desktop app on one of your Macs.");
  });

  it("refuses a stale click when ownership changes", async () => {
    await render();
    const oldClick = toggle().props.onClick;
    await act(() => {
      registry.set(session, AsyncResult.success({ ...owner, machineOwner: false }));
      oldClick();
    });
    expect(mocks.update).not.toHaveBeenCalled();
    expect(switches()).toHaveLength(0);
  });
});
