import { EnvironmentId } from "@specweave-studio/contracts";
import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  configs: new Map<string, unknown>(),
  access: "granted" as "granted" | "denied" | "signed-out" | "unknown",
  persist: vi.fn(),
  toast: vi.fn(),
  desktopUpdate: null as null | {
    currentVersion: string;
    availableVersion: string | null;
    downloadedVersion: string | null;
    prereleaseVersions?: ReadonlyArray<string>;
  },
}));

vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: { environmentId: string }) => mocks.configs.get(atom.environmentId) ?? null,
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    configValueAtom: (environmentId: string) => ({ environmentId }),
    updateSettings: "updateSettings",
  },
}));
vi.mock("../../state/session", () => ({ useEnvironmentScopeAccess: () => mocks.access }));
vi.mock("../../state/desktopUpdate", () => ({ useDesktopUpdateState: () => mocks.desktopUpdate }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: string) => (command === "updateSettings" ? mocks.persist : vi.fn()),
}));
vi.mock("../ui/toast", () => ({
  toastManager: { add: mocks.toast },
  stackedThreadToast: (toast: unknown) => toast,
}));
vi.mock("../ui/switch", () => ({
  Switch: (props: {
    checked: boolean;
    disabled?: boolean;
    onCheckedChange: (value: boolean) => void;
    "aria-label": string;
  }) => (
    <button
      role="switch"
      aria-label={props["aria-label"]}
      aria-checked={props.checked}
      disabled={props.disabled}
      onClick={() => props.onCheckedChange(!props.checked)}
    />
  ),
}));

import { UpdatePrereleaseRow } from "./UpdatePrereleaseRow";

const linux = EnvironmentId.make("env-minisforum");
const mac = EnvironmentId.make("env-m4");

function config(settings: Record<string, unknown> = {}, prereleaseUpdateSetting = true) {
  return {
    environment: {
      platform: { os: "linux", arch: "x64" },
      capabilities: prereleaseUpdateSetting ? { prereleaseUpdateSetting: true } : {},
    },
    // As decoded: absent reads false.
    settings: { includePrereleases: false, ...settings },
  };
}

const bridge = { checkForUpdate: vi.fn(), checkServiceUpdate: vi.fn() };
let renderer: ReactTestRenderer | null = null;

async function render(environmentId = linux, reachable = true) {
  await act(async () => {
    renderer = create(
      <UpdatePrereleaseRow
        environmentId={environmentId}
        label={environmentId === linux ? "Minisforum" : "M4"}
        reachable={reachable}
        local={environmentId === mac}
      />,
    );
  });
}

const toggle = () => renderer!.root.findByProps({ role: "switch" });
const click = async () => {
  await act(async () => {
    toggle().props.onClick();
  });
};
const text = () =>
  renderer!.root
    .findAllByType("p")
    .map((node) => node.children.join(""))
    .join("\n");
const notes = () =>
  renderer!.root.findAllByProps({ role: "note" }).map((node) => node.children.join(""));

beforeEach(() => {
  mocks.configs.clear();
  mocks.configs.set(linux, config());
  mocks.configs.set(mac, config());
  mocks.access = "granted";
  mocks.desktopUpdate = null;
  mocks.persist.mockReset();
  mocks.persist.mockImplementation(
    async (command: { input: { patch: { includePrereleases: boolean } } }) => ({
      _tag: "Success",
      value: { includePrereleases: command.input.patch.includePrereleases },
    }),
  );
  mocks.toast.mockReset();
  bridge.checkForUpdate.mockReset().mockResolvedValue({ checked: true });
  bridge.checkServiceUpdate.mockReset().mockResolvedValue({});
  vi.stubGlobal("window", { desktopBridge: bridge });
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

describe("UpdatePrereleaseRow", () => {
  it("is off by default and always says what pre-releases are", async () => {
    await render();
    expect(toggle().props["aria-checked"]).toBe(false);
    expect(toggle().props.disabled).toBe(false);
    expect(toggle().props["aria-label"]).toBe("Include pre-releases");
    expect(text()).toContain(
      "Pre-releases arrive earlier and may be unstable or incomplete on some platforms.",
    );
    expect(text()).toContain("Turning this off never installs an older build.");
  });

  it("patches only the machine whose card it is on", async () => {
    await render(linux);
    await click();
    expect(mocks.persist).toHaveBeenCalledTimes(1);
    expect(mocks.persist).toHaveBeenCalledWith({
      environmentId: linux,
      input: { patch: { includePrereleases: true } },
    });
    expect(toggle().props["aria-checked"]).toBe(true);
    // Another machine applies it at its own next check: this app's updater is not asked.
    expect(bridge.checkForUpdate).not.toHaveBeenCalled();
    expect(bridge.checkServiceUpdate).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "checks the app and the service on this machine once it is saved %s",
    async (checked) => {
      mocks.configs.set(mac, config({ includePrereleases: !checked }));
      await render(mac);
      await click();
      expect(mocks.persist).toHaveBeenCalledWith({
        environmentId: mac,
        input: { patch: { includePrereleases: checked } },
      });
      expect(bridge.checkForUpdate).toHaveBeenCalledTimes(1);
      expect(bridge.checkServiceUpdate).toHaveBeenCalledTimes(1);
    },
  );

  it("keeps the switch when a check after the save fails", async () => {
    bridge.checkForUpdate.mockRejectedValue(new Error("offline"));
    bridge.checkServiceUpdate.mockImplementation(() => {
      throw new Error("agent missing");
    });
    await render(mac);
    await click();
    expect(toggle().props["aria-checked"]).toBe(true);
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("restores the switch, shows an error and checks nothing when the save fails", async () => {
    mocks.persist.mockResolvedValue({ _tag: "Failure" });
    await render(mac);
    await click();
    expect(toggle().props["aria-checked"]).toBe(false);
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "error",
        title: "Could not save update settings",
        description: "The change could not be confirmed on M4. The switch shows what M4 reports.",
      }),
    );
    expect(bridge.checkForUpdate).not.toHaveBeenCalled();
  });

  it("restores the switch when the machine's release drops the key", async () => {
    mocks.persist.mockResolvedValue({ _tag: "Success", value: {} });
    await render();
    await click();
    expect(toggle().props["aria-checked"]).toBe(false);
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        description:
          "Minisforum runs a Persi version without this setting. Update Minisforum first.",
      }),
    );
  });

  it("shows off and disabled, with the reason, on a machine without the setting", async () => {
    // Its settings would decode to the client's own default, which reads as a chosen "off".
    mocks.configs.set(linux, config({ includePrereleases: true }, false));
    await render();
    expect(toggle().props.disabled).toBe(true);
    expect(toggle().props["aria-checked"]).toBe(false);
    expect(text()).toContain("Minisforum runs a Persi version without this setting.");
    await click();
    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it("is disabled when unreachable, before settings arrive, or without settings access", async () => {
    await render(linux, false);
    expect(toggle().props.disabled).toBe(true);
    expect(text()).toContain("Minisforum is unreachable");
    act(() => renderer?.unmount());

    mocks.configs.delete(linux);
    await render();
    expect(toggle().props.disabled).toBe(true);
    act(() => renderer?.unmount());

    mocks.configs.set(linux, config());
    mocks.access = "denied";
    await render();
    expect(toggle().props.disabled).toBe(true);
    expect(text()).toContain("This connection cannot change settings on Minisforum.");
    await click();
    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it("notes on this machine's card when it runs or found a pre-release", async () => {
    mocks.desktopUpdate = {
      currentVersion: "1.2.6",
      availableVersion: null,
      downloadedVersion: null,
      prereleaseVersions: ["1.2.6"],
    };
    await render(mac);
    expect(notes()).toEqual([
      "This machine runs 1.2.6, a pre-release. It stays on it until a newer release is out.",
    ]);
    act(() => renderer?.unmount());

    mocks.desktopUpdate = {
      currentVersion: "1.2.4",
      availableVersion: "1.2.6",
      downloadedVersion: null,
      prereleaseVersions: ["1.2.6"],
    };
    await render(mac);
    expect(notes()).toEqual(["Update 1.2.6 is a pre-release."]);
    act(() => renderer?.unmount());

    // Promoted, or an older desktop that does not say: no note.
    mocks.desktopUpdate = {
      currentVersion: "1.2.6",
      availableVersion: "1.2.7",
      downloadedVersion: null,
    };
    await render(mac);
    expect(notes()).toEqual([]);
  });

  it("shows no note on another machine's card", async () => {
    mocks.desktopUpdate = {
      currentVersion: "1.2.6",
      availableVersion: "1.2.7",
      downloadedVersion: null,
      prereleaseVersions: ["1.2.6", "1.2.7"],
    };
    await render(linux);
    expect(notes()).toEqual([]);
  });
});
