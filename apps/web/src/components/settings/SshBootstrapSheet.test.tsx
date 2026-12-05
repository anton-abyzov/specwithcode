import type {
  CloudEnvironmentsSnapshot,
  EnvironmentId,
  SshBootstrapPlan,
  SshHost,
} from "@specweave-studio/contracts";
import { act, type ReactNode } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { SNAPSHOT } from "../../cloud/cloudEnvironments.testkit";

const atoms = vi.hoisted(() => ({
  sshPlan: Symbol("sshPlan"),
  sshRun: Symbol("sshRun"),
  sshRemove: Symbol("sshRemove"),
}));
const state = vi.hoisted(() => ({
  calls: [] as Array<{ name: string; value: unknown }>,
  plan: null as unknown,
}));

vi.mock("../../state/cloudEnvironments", () => ({ cloudEnvironments: atoms }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (atom: symbol) => {
    const name = Object.entries(atoms).find(([, value]) => value === atom)?.[0] ?? "?";
    return async (value: unknown) => {
      state.calls.push({ name, value });
      return { _tag: "Success", value: name === "sshPlan" ? state.plan : undefined };
    };
  },
}));
vi.mock("../ui/button", () => ({
  Button: ({
    children,
    onClick,
    disabled,
    ...rest
  }: {
    children: ReactNode;
    onClick?: () => void;
    disabled?: boolean;
  }) => (
    <button type="button" onClick={onClick} disabled={disabled} {...rest}>
      {children}
    </button>
  ),
}));

import { SshBootstrapSheet, sshInputOf } from "./SshBootstrapSheet";

const PLAN: SshBootstrapPlan = {
  destination: "root@vps.example.com",
  sshCommand: ["ssh", "-o", "BatchMode=yes", "--", "vps.example.com", "bash -s"],
  steps: [
    { title: "Sign in with your own SSH key", command: "ssh root@vps.example.com" },
    {
      title: "Install SpecWithCode, checked against the release's SHA256SUMS",
      command: "install.sh --standalone --version 1.1.43 (as the user swc)",
    },
  ],
  script: "main() {\nENROLMENT='SINGLE-USE-CODE-MADE-WHEN-YOU-RUN-IT'\n}\nmain </dev/null\n",
  version: "1.1.43",
  notes: ["Allow workers stays off. Turn it on for this machine in Settings > Machines."],
};
const HOST: SshHost = {
  id: "ssh-1a2b3c4d",
  label: "Hetzner VPS",
  destination: "root@vps.example.com",
  state: "running",
  detail: "In your fleet. Allow workers in Settings > Machines when you want work to run there.",
  environmentId: "vps-env",
  fleetMachineId: "fleet-1",
  slotHeld: true,
  createdAt: "2026-12-05T10:00:00.000Z",
  updatedAt: "2026-12-05T10:05:00.000Z",
  logTail: "installing...\nSPECWITHCODE_READY\n",
};

let renderer: ReactTestRenderer;
const done: Array<string | null> = [];
const render = async (snapshot: CloudEnvironmentsSnapshot, canWrite = true) => {
  await act(async () => {
    renderer = create(
      <SshBootstrapSheet
        environmentId={"env-m5" as EnvironmentId}
        snapshot={snapshot}
        canWrite={canWrite}
        onDone={(text) => done.push(text)}
      />,
    );
  });
};
const byData = (key: string): ReactTestInstance =>
  renderer.root.find((node) => typeof node.type === "string" && node.props[key] !== undefined);
const queryData = (key: string) =>
  renderer.root.findAll((node) => typeof node.type === "string" && node.props[key] !== undefined);
const text = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === "string" ? child : text(child))).join("");
const type = async (label: string, value: string) => {
  const input = renderer.root.find(
    (node) => node.type === "input" && node.props["aria-label"] === label,
  );
  await act(async () => input.props.onChange({ target: { value } }));
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  state.calls = [];
  state.plan = PLAN;
  done.length = 0;
});
afterEach(() => {
  act(() => renderer?.unmount());
});

describe("SshBootstrapSheet (1647)", () => {
  it("shows the plan before Run, and runs only the host that was previewed", async () => {
    await render({ ...SNAPSHOT, sshHosts: [] });
    await act(async () => byData("data-ssh-open").props.onClick());
    // No password field anywhere: the user's own key signs in.
    expect(
      renderer.root.findAll((node) => node.type === "input" && node.props.type === "password"),
    ).toHaveLength(0);
    expect(byData("data-ssh-run").props.disabled).toBe(true);
    await type("Host", "vps.example.com");
    await type("Machine name", "Hetzner VPS");
    await act(async () => byData("data-ssh-preview").props.onClick());
    expect(state.calls).toEqual([
      {
        name: "sshPlan",
        value: {
          environmentId: "env-m5",
          input: { host: "vps.example.com", label: "Hetzner VPS", user: "root" },
        },
      },
    ]);
    expect(queryData("data-ssh-step")).toHaveLength(2);
    expect(text(byData("data-ssh-script"))).toContain("SINGLE-USE-CODE-MADE-WHEN-YOU-RUN-IT");
    expect(text(byData("data-ssh-plan"))).toContain("Allow workers stays off");
    // Editing the host hides the plan; Run needs a fresh preview.
    await type("Host", "other.example.com");
    expect(queryData("data-ssh-plan")).toHaveLength(0);
    expect(byData("data-ssh-run").props.disabled).toBe(true);
    // A port the server would not take hides the plan and turns Run off; it never falls back to 22.
    await type("Port", "2222a");
    expect(queryData("data-ssh-plan")).toHaveLength(0);
    expect(byData("data-ssh-run").props.disabled).toBe(true);
    expect(byData("data-ssh-preview").props.disabled).toBe(true);
    expect(byData("data-ssh-port-invalid")).toBeDefined();
    await type("Port", "");
    await type("Host", "vps.example.com");
    await act(async () => byData("data-ssh-preview").props.onClick());
    await act(async () => byData("data-ssh-run").props.onClick());
    expect(state.calls.at(-1)).toEqual({
      name: "sshRun",
      value: {
        environmentId: "env-m5",
        input: { host: "vps.example.com", label: "Hetzner VPS", user: "root" },
      },
    });
    // Nothing turns on worker access from here.
    expect(state.calls.map((call) => call.name)).toEqual(["sshPlan", "sshPlan", "sshRun"]);
  });

  it("lists a joined host with its output and the API-key step, and removes it", async () => {
    await render({ ...SNAPSHOT, sshHosts: [HOST] });
    const card = byData("data-ssh-host");
    expect(card.props["data-ssh-state"]).toBe("running");
    expect(text(card)).toContain("In your fleet");
    expect(text(byData("data-ssh-log"))).toContain("SPECWITHCODE_READY");
    const step = byData("data-linux-api-key-step");
    expect(text(byData("data-linux-datacenter-warning"))).toMatch(/datacenter addresses/);
    expect(text(step)).toContain("studio_file_transfer");
    expect(text(step)).toContain("/home/swc/.config/specwithcode/anthropic.key");
    expect(text(step)).toContain("umask 077");
    await act(async () => byData("data-ssh-remove").props.onClick());
    expect(state.calls).toEqual([
      { name: "sshRemove", value: { environmentId: "env-m5", input: { id: HOST.id } } },
    ]);
  });

  it("shows no API-key step until the host has joined, and nothing runs without write scope", async () => {
    await render({ ...SNAPSHOT, sshHosts: [{ ...HOST, state: "installing" }] }, false);
    expect(queryData("data-linux-api-key-step")).toHaveLength(0);
    expect(byData("data-ssh-open").props.disabled).toBe(true);
    expect(byData("data-ssh-remove").props.disabled).toBe(true);
  });

  it("leaves an empty user or port to ~/.ssh/config", () => {
    expect(sshInputOf({ host: " my-alias ", user: "", port: "", label: "" })).toEqual({
      host: "my-alias",
      label: "my-alias",
    });
    expect(sshInputOf({ host: "h", user: "deploy", port: "2222", label: "Box" })).toEqual({
      host: "h",
      label: "Box",
      user: "deploy",
      port: 2222,
    });
  });
});
