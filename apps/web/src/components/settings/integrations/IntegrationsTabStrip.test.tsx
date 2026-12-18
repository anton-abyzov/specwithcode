// @vitest-environment jsdom
import { AuthSettingsWriteScope } from "@specweave-studio/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  /** Grants this sign-in lacks, by name; `access` answers for the rest. */
  deniedScopes: [] as string[],
  navigate: vi.fn(() => Promise.resolve()),
  access: "granted" as "granted" | "denied" | "signed-out" | "unknown",
  accessFor: vi.fn(),
  scope: { kind: "environment", environmentId: "mini", label: "Mini" } as Record<string, unknown>,
  phase: "connected",
}));

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => state.navigate }));
vi.mock("../../../state/session", () => ({
  useEnvironmentScopeAccess: (environmentId: string | null, scope: string) => {
    if (environmentId === null) state.accessFor(null);
    else state.accessFor(environmentId, scope);
    if (environmentId === null) return "unknown";
    return state.deniedScopes.includes(scope) ? "denied" : state.access;
  },
}));
vi.mock("../SettingsScopeContext", () => ({
  useSettingsScope: () => ({
    scope: state.scope,
    environments: [{ environmentId: "mini", connection: { phase: state.phase } }],
  }),
}));

import { IntegrationsMachineState, IntegrationsTabStrip } from "./IntegrationsTabStrip";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let host: HTMLElement | null = null;
function render(node: React.ReactNode) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}
beforeEach(() => {
  vi.clearAllMocks();
  state.access = "granted";
  state.deniedScopes = [];
  state.scope = { kind: "environment", environmentId: "mini", label: "Mini" };
  state.phase = "connected";
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

import { useSettingsRowsLocked } from "../settingsRowsLocked";

describe("IntegrationsMachineState", () => {
  const view = () => render(<IntegrationsMachineState>rows</IntegrationsMachineState>);

  it("shows the rows of a connected machine this sign-in may change", () => {
    const shown = view();
    expect(
      shown.querySelector('[data-testid="integrations-machine-rows"]')!.hasAttribute("inert"),
    ).toBe(false);
    expect(shown.textContent).toBe("rows");
    expect(state.accessFor).toHaveBeenLastCalledWith("mini", AuthSettingsWriteScope);
  });

  it("says a machine is down instead of showing rows it cannot read", () => {
    state.phase = "error";
    const shown = view();
    const card = shown.querySelector('[data-testid="integrations-machine-away"]')!;
    expect(card.textContent).toContain("Mini");
    expect(card.textContent).toContain(
      "Its settings show when it reconnects. Pick another machine above to set that one up.",
    );
    expect(shown.textContent).not.toContain("rows");
    // A machine that is away keeps its last grant; it says nothing about now.
    expect(state.accessFor).toHaveBeenLastCalledWith(null);
  });

  it("keeps the rows readable for a sign-in that may not change them", () => {
    state.access = "denied";
    const shown = view();
    expect(
      shown.querySelector('[data-testid="integrations-machine-rows"]')!.hasAttribute("inert"),
    ).toBe(true);
    expect(shown.querySelector('[data-testid="integrations-machine-view-only"]')!.textContent).toBe(
      "You can look at Mini's settings from this sign-in, but not change them.",
    );
    expect(shown.textContent).toContain("rows");
  });

  it("takes the rows out of reach and leaves the links that lead elsewhere", () => {
    state.access = "denied";
    const shown = render(
      <IntegrationsMachineState links={<a href="#elsewhere">Open</a>}>
        <button type="button">Change</button>
      </IntegrationsMachineState>,
    );
    expect(shown.querySelector("button")!.closest("[inert]")).not.toBeNull();
    expect(shown.querySelector("a")!.closest("[inert]")).toBeNull();
  });

  it("leaves rows that guard themselves open, and asks for the grant the tab needs", () => {
    state.access = "denied";
    const shown = render(
      <IntegrationsMachineState changeScope={"filesystem:write" as never} disableRows={false}>
        <button type="button">Details</button>
      </IntegrationsMachineState>,
    );
    expect(shown.querySelector('[data-testid="integrations-machine-view-only"]')).not.toBeNull();
    expect(shown.querySelector("button")!.closest("[inert]")).toBeNull();
    expect(state.accessFor).toHaveBeenLastCalledWith("mini", "filesystem:write");
  });

  it("is view only when either of the two grants a tab needs is missing", () => {
    state.deniedScopes = ["terminal:operate"];
    const shown = render(
      <IntegrationsMachineState
        changeScope={"filesystem:write" as never}
        alsoScope={"terminal:operate" as never}
        disableRows={false}
      >
        rows
      </IntegrationsMachineState>,
    );
    expect(shown.querySelector('[data-testid="integrations-machine-view-only"]')).not.toBeNull();
  });

  it("tells its rows when they are out of reach, so lists show in full there", () => {
    const Probe = () => <span data-testid="probe">{String(useSettingsRowsLocked())}</span>;
    const probe = (node: Element) => node.querySelector('[data-testid="probe"]')!.textContent;
    state.access = "denied";
    expect(
      probe(
        render(
          <IntegrationsMachineState>
            <Probe />
          </IntegrationsMachineState>,
        ),
      ),
    ).toBe("true");
    // Rows that guard themselves stay in reach, and are told so.
    expect(
      probe(
        render(
          <IntegrationsMachineState disableRows={false}>
            <Probe />
          </IntegrationsMachineState>,
        ),
      ),
    ).toBe("false");
  });

  it.each(["unknown", "signed-out"] as const)(
    "makes no claim about permissions while the sign-in is %s",
    (access) => {
      state.access = access;
      const shown = view();
      expect(shown.querySelector('[data-testid="integrations-machine-view-only"]')).toBeNull();
      expect(shown.textContent).toBe("rows");
    },
  );
});

describe("IntegrationsTabStrip", () => {
  it("offers Slack as the fifth tab, drawn with Slack's own mark", () => {
    const shown = render(<IntegrationsTabStrip current="slack" />);
    const tabs = [...shown.querySelectorAll('[role="tab"]')];
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "Agent access",
      "MCP servers",
      "Devices",
      "Preview and recording",
      "Slack",
      "Sharing",
    ]);
    const slack = shown.querySelector("#integrations-tab-slack")!;
    expect(slack.getAttribute("aria-selected")).toBe("true");
    expect(slack.querySelector('svg[data-brand-logo="slack"]')!.getAttribute("aria-hidden")).toBe(
      "true",
    );
  });
});
