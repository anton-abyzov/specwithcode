// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  desktop: true,
  pathname: "/settings/skills",
  search: {} as { project?: string; machine?: string },
  singleEnvironment: true,
}));

const primaryAt = (httpBaseUrl: string) => ({
  target: { _tag: "PrimaryConnectionTarget", httpBaseUrl },
});
const environments = [
  {
    environmentId: "env-a",
    label: "Desk",
    connection: { phase: "connected" },
    serverConfig: null,
    entry: primaryAt("http://127.0.0.1:3773"),
  },
  {
    environmentId: "env-b",
    label: "Mini",
    connection: { phase: "offline" },
    serverConfig: null,
    entry: { target: { _tag: "RemoteConnectionTarget" } },
  },
];
const groups = [{ projectKey: "p1", displayName: "notes-app", memberProjects: [] }];

vi.mock("@tanstack/react-router", () => ({
  useLocation: (input: { select: (location: { pathname: string }) => unknown }) =>
    input.select({ pathname: state.pathname }),
}));
vi.mock("./SettingsScopeContext", () => ({
  useOptionalSettingsScope: () => ({
    search: state.search,
    singleEnvironment: state.singleEnvironment,
    groups,
    scope: { kind: state.search.machine ? "environment" : "all" },
    selectScope: () => {},
  }),
}));
vi.mock("../../env", () => ({
  get isElectron() {
    return state.desktop;
  },
}));
vi.mock("./useNamedEnvironments", () => ({ useNamedEnvironments: () => ({ environments }) }));
vi.mock("../../state/entities", () => ({ useServerConfigs: () => new Map() }));
vi.mock("../EnvironmentMachineIcon", () => ({ EnvironmentMachineIcon: () => null }));
vi.mock("../ProjectFavicon", () => ({ ProjectFavicon: () => null }));
// Render every menu open, so its choices are in the document.
vi.mock("../ui/menu", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Menu: Pass,
    MenuPopup: Pass,
    MenuRadioGroup: Pass,
    MenuRadioItem: ({ children, value }: { children?: ReactNode; value: string }) => (
      <div role="menuitemradio" data-value={value}>
        {children}
      </div>
    ),
    MenuRadioItemIndicator: () => null,
    MenuSeparator: () => null,
    MenuTrigger: ({ children, ...props }: { children?: ReactNode; "aria-label"?: string }) => (
      <button type="button" aria-label={props["aria-label"]}>
        {children}
      </button>
    ),
  };
});

import { SettingsScopeSentence } from "./SettingsScopeSentence";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let host: HTMLElement | null = null;
function render(next: Partial<typeof state>) {
  Object.assign(state, next);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<SettingsScopeSentence />));
  return host;
}
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});
const choices = (view: HTMLElement) =>
  [...view.querySelectorAll('[role="menuitemradio"]')].map((item) => item.textContent);

describe("SettingsScopeSentence", () => {
  it("reads 'Set up for All projects on <machine>' on Skills, with the caption", () => {
    const view = render({
      pathname: "/settings/skills",
      search: { machine: "env-a" },
      singleEnvironment: true,
    });
    expect(view.textContent).toContain("Set up for");
    expect(view.textContent).toContain("All projects");
    expect(choices(view)).not.toContain("All environments");
    expect(choices(view)).toEqual(expect.arrayContaining(["Desk", "MiniOffline"]));
  });

  it("says which machine you are on when setting up another one", () => {
    const here = render({
      pathname: "/settings/skills",
      search: { machine: "env-a" },
      singleEnvironment: true,
    });
    expect(here.querySelector('[data-testid="settings-scope-seat"]')).toBeNull();
    act(() => root?.unmount());
    const other = render({
      pathname: "/settings/skills",
      search: { machine: "env-b" },
      singleEnvironment: true,
    });
    expect(other.querySelector('[data-testid="settings-scope-seat"]')!.textContent).toBe(
      "You are on Desk",
    );
    expect(other.textContent).toContain("Changes here only affect Mini.");
  });

  it("says the preview tab is saved in this app window and offers no machine", () => {
    const view = render({
      pathname: "/settings/integrations/preview",
      search: { machine: "env-b" },
      singleEnvironment: false,
    });
    expect(view.querySelector('[data-testid="settings-scope-app-window"]')!.textContent).toBe(
      "Only in this app windowSaved in the app on this computer. Other machines and your phone keep their own.",
    );
    expect(view.querySelector("button")).toBeNull();
    expect(choices(view)).toEqual([]);
    // The browser client has no such settings, so it claims nothing about them.
    act(() => root?.unmount());
    try {
      const browser = render({ desktop: false });
      expect(browser.textContent).toBe("");
    } finally {
      state.desktop = true;
    }
  });

  it("makes no claim about your device when this page came from another machine", () => {
    const local = environments[0]!.entry;
    environments[0]!.entry = primaryAt("https://desk.example.ts.net");
    try {
      const view = render({
        pathname: "/settings/skills",
        search: { machine: "env-b" },
        singleEnvironment: true,
      });
      expect(view.querySelector('[data-testid="settings-scope-seat"]')).toBeNull();
      expect(view.textContent).toContain("Changes here only affect Mini.");
    } finally {
      environments[0]!.entry = local;
    }
  });
});
