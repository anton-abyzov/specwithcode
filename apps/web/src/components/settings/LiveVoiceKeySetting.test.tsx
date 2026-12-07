import { RegistryContext } from "@effect/atom-react";
import { Atom, AtomRegistry, AsyncResult } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { VoiceStatus } from "@specweave-studio/contracts";

import { LiveVoiceKeySetting } from "./LiveVoiceKeySetting";

const mocks = vi.hoisted(() => ({
  desktop: true,
  url: "",
  connected: true,
  read: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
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
      case "voice.setLiveKey":
        return mocks.save;
      case "voice.clearLiveKey":
        return mocks.remove;
      default:
        throw new Error("Unexpected voice RPC");
    }
  },
}));
vi.mock("./settingsLayout", () => ({
  SettingsRow: ({ title, children }: { title: string; children: ReactNode }) => (
    <section aria-label={title}>{children}</section>
  ),
}));
vi.mock("../ui/button", () => ({
  Button: (props: React.ComponentProps<"button">) => <button {...props} />,
  InlineButton: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../ui/input", () => ({
  Input: (props: React.ComponentProps<"input">) => <input {...props} />,
}));
vi.mock("../ui/label", () => ({
  Label: (props: React.ComponentProps<"label">) => <label {...props} />,
}));

const owner = {
  authenticated: true,
  machineOwner: true,
  permissions: ["settings:write", "orchestration:read"],
};
const session = Atom.make(AsyncResult.success(owner));
const saved: VoiceStatus = {
  liveKeySaved: true,
  liveAvailable: true,
  monthlySpentUsd: 1.25,
  monthlyCapUsd: 8,
  sessionLimitMinutes: 12,
  lockedPhoneVoice: false,
  percy: "ready",
};
const noKey: VoiceStatus = {
  ...saved,
  liveKeySaved: false,
  liveAvailable: false,
  unavailable: "no-live-key",
};
const fakeKey = "synthetic-voice-key-for-testing";
let registry: AtomRegistry.AtomRegistry;
let renderer: ReactTestRenderer;
const ok = (value: VoiceStatus) => ({ _tag: "Success", value });
const render = async () => {
  await act(() => {
    renderer = create(
      <RegistryContext.Provider value={registry}>
        <LiveVoiceKeySetting />
      </RegistryContext.Provider>,
    );
  });
};
const text = () => JSON.stringify(renderer.toJSON());
const button = (name: string) =>
  renderer.root
    .findByType("section")
    .findAllByType("button")
    .find((b) => b.children.includes(name))!;
const click = (name: string) => act(() => button(name).props.onClick());
const fill = (value: string) =>
  act(() => renderer.root.findByType("input").props.onChange({ target: { value } }));
const submit = () =>
  act(() => renderer.root.findByType("form").props.onSubmit({ preventDefault() {} }));

beforeEach(() => {
  registry = AtomRegistry.make();
  mocks.desktop = true;
  mocks.url = "http://127.0.0.1:8660";
  mocks.connected = true;
  mocks.read.mockReset().mockResolvedValue(ok(noKey));
  mocks.save.mockReset().mockResolvedValue(ok(saved));
  mocks.remove.mockReset().mockResolvedValue(ok(noKey));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(async () => {
  await act(() => renderer?.unmount());
  registry.dispose();
  vi.unstubAllGlobals();
});

describe("live voice key", () => {
  it("shows the default, billing and machine limits, then saves only to the local key RPC", async () => {
    await render();
    expect(text()).toContain("Built-in speech is the default");
    expect(text()).toContain("Your agent account");
    expect(text()).toContain("OpenAI bills your API account separately");
    expect(text()).toContain("No key saved on this machine");
    expect(text()).toContain("$1.25 of $8.00 used this month");
    expect(text()).toContain("12 min per session");
    expect(mocks.read).toHaveBeenCalledWith({ environmentId: "local", input: {} });
    await click("Add key");
    expect(renderer.root.findByType("input").props.type).toBe("password");
    await fill("incomplete");
    await submit();
    expect(mocks.save).not.toHaveBeenCalled();
    await fill("  " + fakeKey + " ");
    await submit();
    expect(mocks.save).toHaveBeenCalledWith({ environmentId: "local", input: { key: fakeKey } });
    expect(text()).toContain("Key saved on this machine");
    expect(text()).not.toContain(fakeKey);
    expect(text()).toContain("choose GPT-Live");
  });

  it("opens a blank replacement field and removes a saved key only on confirmation", async () => {
    mocks.read.mockResolvedValue(ok(saved));
    await render();
    await click("Replace key");
    expect(renderer.root.findByType("input").props.value).toBe("");
    await fill(fakeKey);
    await submit();
    expect(mocks.save).toHaveBeenCalledTimes(1);
    await click("Remove key");
    await click("Cancel");
    expect(mocks.remove).not.toHaveBeenCalled();
    await click("Remove key");
    await click("Confirm removal");
    expect(mocks.remove).toHaveBeenCalledWith({ environmentId: "local", input: {} });
    expect(text()).toContain("No key saved");
  });

  it("recovers from read and save failures without displaying the RPC error or draft", async () => {
    const failure = { _tag: "Failure", cause: new Error(fakeKey) };
    mocks.read.mockResolvedValueOnce(failure);
    mocks.save.mockResolvedValue(failure);
    await render();
    expect(text()).toContain("Could not read live voice settings");
    expect(button("Add key")).toBeUndefined();
    await click("Check again");
    await click("Add key");
    await fill(fakeKey);
    await submit();
    expect(text()).toContain("Could not confirm the key was saved");
    expect(text()).not.toContain(fakeKey);
    await click("Check again");
    expect(text()).toContain("No key saved");
  });

  it("checks the returned saved flag when a removal fails to erase the key", async () => {
    mocks.read.mockResolvedValue(ok(saved));
    mocks.remove.mockResolvedValue(ok(saved));
    await render();
    await click("Remove key");
    await click("Confirm removal");
    expect(text()).toContain("Could not confirm key removal");
    await click("Check again");
    expect(text()).toContain("Key saved on this machine");
  });

  it.each([
    "browser",
    "remote primary",
    "disconnected",
    "non-owner",
    "signed out",
    "read only",
    "voice only",
  ])("does not request status or offer keys for a %s session", async (kind) => {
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
    expect(button("Add key")).toBeUndefined();
    expect(text()).not.toContain("used this month");
  });

  it("drops a draft and refuses a stale submit when ownership changes", async () => {
    await render();
    await click("Add key");
    await fill(fakeKey);
    const oldSubmit = renderer.root.findByType("form").props.onSubmit;
    await act(() => {
      registry.set(session, AsyncResult.success({ ...owner, machineOwner: false }));
      oldSubmit({ preventDefault() {} });
    });
    expect(mocks.save).not.toHaveBeenCalled();
    expect(text()).not.toContain(fakeKey);
  });

  it("shows an exhausted machine budget even when the key is saved", async () => {
    mocks.read.mockResolvedValue(ok({ ...saved, monthlyCapUsd: 0, monthlySpentUsd: 0 }));
    await render();
    expect(text()).toContain("$0.00 of $0.00");
    expect(text()).toContain("Monthly limit reached. Built-in speech is available.");
    expect(text()).not.toContain("choose GPT-Live");
  });
});
