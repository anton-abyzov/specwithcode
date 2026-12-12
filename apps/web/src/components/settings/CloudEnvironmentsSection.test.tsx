import type { CloudEnvironmentsSnapshot } from "@specweave-studio/contracts";
import { act, type ReactNode } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ENV, SNAPSHOT } from "../../cloud/cloudEnvironments.testkit";

const atoms = vi.hoisted(() => ({
  list: Symbol("list"),
  catalog: Symbol("catalog"),
  commands: {
    setToken: Symbol("setToken"),
    clearToken: Symbol("clearToken"),
    create: Symbol("create"),
    sleep: Symbol("sleep"),
    wake: Symbol("wake"),
    destroy: Symbol("destroy"),
    update: Symbol("update"),
    linkStep: Symbol("linkStep"),
  },
}));
const state = vi.hoisted(() => ({
  canWrite: true,
  snapshot: null as unknown,
  calls: [] as Array<{ name: string; value: unknown }>,
  slots: { used: 1, max: 3 } as { used: number; max: number | null },
  getToken: vi.fn(async () => "clerk-token"),
}));

// 1724: the sign-in opens the VM; its own test covers it.
vi.mock("./CloudMachineSignIn", () => ({
  CloudMachineSignIn: (props: { environmentId: string }) => (
    <span data-cloud-sign-in-stub={props.environmentId} />
  ),
}));
vi.mock("@clerk/react", () => ({
  useAuth: () => ({ isSignedIn: true, getToken: state.getToken }),
}));
vi.mock("../../cloud/publicConfig", () => ({ resolveRelayClerkTokenOptions: () => ({}) }));
vi.mock("../../state/cloudEnvironments", () => ({
  cloudEnvironments: {
    list: () => atoms.list,
    catalog: () => atoms.catalog,
    ...atoms.commands,
  },
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (atom: symbol | null) => ({
    data:
      atom === null
        ? null
        : atom === atoms.list
          ? state.snapshot
          : atom === atoms.catalog
            ? {
                sizes: [
                  {
                    id: "cpx22",
                    description: "CPX22",
                    cores: 3,
                    memoryGb: 4,
                    diskGb: 80,
                    architecture: "x86",
                    prices: [{ location: "hel1", hourlyNet: 0.0128, monthlyNet: 7.99 }],
                  },
                ],
                locations: [{ id: "hel1", description: "Helsinki", country: "FI" }],
                pricing: { currency: "EUR", snapshotPerGbMonthNet: 0.0143, ipv4MonthlyNet: [] },
              }
            : null,
    error: null,
    refresh: () => {},
  }),
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => state.canWrite }));
vi.mock("../../state/environments", () => ({ usePrimaryEnvironmentId: () => "env-m5" }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (atom: symbol) => {
    const name = Object.entries(atoms.commands).find(([, value]) => value === atom)?.[0] ?? "?";
    return async (value: unknown) => {
      state.calls.push({ name, value });
      return name === "linkStep"
        ? { _tag: "Success", value: { outcome: "not_waiting", detail: null, slots: state.slots } }
        : { _tag: "Success", value: undefined };
    };
  },
}));
vi.mock("./SettingsScopeContext", () => ({
  useSettingsScope: () => ({
    connectedEnvironments: [
      {
        environmentId: "env-m5",
        label: "M5",
        serverConfig: { environment: { capabilities: { cloudEnvironments: true } } },
      },
    ],
  }),
}));
vi.mock("./settingsLayout", () => ({
  SettingsSection: ({ title, children }: { title: string; children: ReactNode }) => (
    <section aria-label={title}>{children}</section>
  ),
  SettingsRow: ({ children }: { children: ReactNode }) => <div>{children}</div>,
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

import { CloudEnvironmentsSection } from "./CloudEnvironmentsSection";

let renderer: ReactTestRenderer;

const render = async (snapshot: CloudEnvironmentsSnapshot) => {
  state.snapshot = snapshot;
  await act(async () => {
    renderer = create(<CloudEnvironmentsSection />);
  });
  await act(async () => {
    await Promise.resolve();
  });
};
const byData = (key: string): ReactTestInstance =>
  renderer.root.find((node) => typeof node.type === "string" && node.props[key] !== undefined);
const queryData = (key: string) =>
  renderer.root.findAll((node) => typeof node.type === "string" && node.props[key] !== undefined);
const text = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === "string" ? child : text(child))).join("");

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  state.canWrite = true;
  state.calls = [];
  state.slots = { used: 1, max: 3 };
});
afterEach(() => {
  act(() => renderer?.unmount());
});

describe("CloudEnvironmentsSection", () => {
  it("guides to a dedicated Hetzner project and a write-only token field", async () => {
    await render({ ...SNAPSHOT, tokenStored: false, environments: [] });
    // One line until asked (1710).
    expect(queryData("data-cloud-token-form")).toHaveLength(0);
    expect(text(byData("data-cloud-token-closed"))).toMatch(/No Hetzner token/);
    await act(async () => byData("data-cloud-set-up").props.onClick());
    const form = byData("data-cloud-token-form");
    expect(text(form)).toMatch(/project only for Persi/);
    expect(text(form)).toMatch(/never sent to Persi servers/);
    expect(form.findByType("input").props.type).toBe("password");
    expect(queryData("data-cloud-create")).toHaveLength(0);
  });

  it("shows state, route, slot use and the snapshot and IPv4 cost", async () => {
    await render(SNAPSHOT);
    expect(state.calls).toContainEqual({
      name: "linkStep",
      value: { environmentId: "env-m5", input: { clerkToken: "clerk-token" } },
    });
    expect(text(byData("data-cloud-slots"))).toBe("Connect links: 1 of 3 in use");
    const card = byData("data-cloud-environment");
    expect(card.props["data-cloud-state"]).toBe("running");
    expect(text(card)).toMatch(/Running/);
    expect(text(byData("data-cloud-route"))).toBe("Route: Connect link (uses 1 slot)");
    const costs = queryData("data-cloud-cost").map(text).join(" ");
    expect(costs).toMatch(/IPv4 €0.50/);
    expect(costs).toMatch(/snapshot 3.2 GB/);
  });

  it("offers a Claude Code sign-in on a running machine that joined the fleet (1724)", async () => {
    await render(SNAPSHOT);
    expect(byData("data-cloud-sign-in-stub").props["data-cloud-sign-in-stub"]).toBe("vm-env");
  });

  it("offers no sign-in before the machine joined the fleet", async () => {
    await render({ ...SNAPSHOT, environments: [{ ...ENV, fleetMachineId: null }] });
    expect(queryData("data-cloud-sign-in-stub")).toHaveLength(0);
  });

  it("turns Create off at the link limit and offers the user's own route", async () => {
    state.slots = { used: 3, max: 3 };
    await render(SNAPSHOT);
    expect(text(byData("data-cloud-own-route"))).toMatch(/your own route/);
    expect(byData("data-cloud-create-button").props.disabled).toBe(true);
  });

  it("destroys only after the name is typed", async () => {
    await render(SNAPSHOT);
    await act(async () => byData("data-cloud-destroy").props.onClick());
    const go = () => byData("data-cloud-destroy-go");
    expect(go().props.disabled).toBe(true);
    const confirm = byData("data-cloud-destroy-confirm").findAllByType("input")[0]!;
    await act(async () => confirm.props.onChange({ target: { value: ENV.label } }));
    expect(go().props.disabled).toBe(false);
    await act(async () => go().props.onClick());
    expect(state.calls).toContainEqual({
      name: "destroy",
      value: { environmentId: "env-m5", input: { id: ENV.id, confirmLabel: ENV.label } },
    });
  });

  it("offers Wake for a sleeping environment and Sleep for a running one", async () => {
    await render({
      ...SNAPSHOT,
      environments: [{ ...ENV, state: "sleeping", serverId: null, snapshotId: 7 }],
    });
    expect(queryData("data-cloud-sleep")).toHaveLength(0);
    await act(async () => byData("data-cloud-wake").props.onClick());
    expect(state.calls).toContainEqual({
      name: "wake",
      value: { environmentId: "env-m5", input: { id: ENV.id } },
    });
  });

  it("loads nothing and offers no action without write scope", async () => {
    state.canWrite = false;
    await render(SNAPSHOT);
    expect(byData("data-cloud-no-scope")).toBeDefined();
    expect(queryData("data-cloud-environment")).toHaveLength(0);
    expect(queryData("data-cloud-create-button")).toHaveLength(0);
    expect(state.calls).toHaveLength(0);
  });
});
