// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const runtime = vi.hoisted(() => ({
  status: null as any,
  teamRules: undefined as any,
  canWrite: true,
  access: "granted" as "granted" | "denied",
  capable: true,
  projects: [] as any[],
  commands: {
    configureSlackClient: vi.fn(),
    startSlackSignIn: vi.fn(),
    completeSlackSignIn: vi.fn(),
    setSlackProjectAccess: vi.fn(),
    disconnectSlack: vi.fn(),
    removeSlack: vi.fn(),
  } as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("../../../hooks/useSettings", () => ({ useAideEnabled: () => true }));
vi.mock("../../../state/entities", () => ({
  useProjects: () => runtime.projects,
  useServerConfigs: () =>
    new Map([
      [
        "m4",
        {
          scratchWorkspaceRoot: "/home/x/.specwithcode/m4/scratch",
          teamRules: runtime.teamRules,
          environment: { serverVersion: "1.0.0", capabilities: { slack: runtime.capable } },
        },
      ],
    ]),
}));
vi.mock("../../../state/session", () => ({
  useEnvironmentScope: (_environmentId: string | null, scope: string) =>
    scope === "settings:write" ? runtime.canWrite : true,
  useEnvironmentScopeAccess: () => runtime.access,
}));
vi.mock("../../../state/query", () => ({
  useEnvironmentQuery: (atom: unknown) => ({
    data: atom === null ? null : runtime.status,
    error: null,
    refresh: vi.fn(),
  }),
}));
vi.mock("../../../state/server", () => ({
  serverEnvironment: {
    slackStatus: () => "slack-status",
    configureSlackClient: "configureSlackClient",
    startSlackSignIn: "startSlackSignIn",
    completeSlackSignIn: "completeSlackSignIn",
    setSlackProjectAccess: "setSlackProjectAccess",
    disconnectSlack: "disconnectSlack",
    removeSlack: "removeSlack",
  },
}));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: (name: string) => runtime.commands[name],
}));
vi.mock("../SettingsScopeContext", () => ({
  useSettingsScope: () => ({
    scope: { kind: "environment", environmentId: "m4", label: "Mini" },
    environment: { environmentId: "m4" },
    environments: [{ environmentId: "m4", connection: { phase: "connected" } }],
  }),
}));
vi.mock("../PersonalDataAccessSection", () => ({
  PersonalDataAccessSection: () => <div data-testid="personal-data-access" />,
}));
vi.mock("../settingsLayout", () => ({
  SettingsSection: ({ children, headerAction }: any) => (
    <section>
      <header data-testid="header-action">{headerAction}</header>
      {children}
    </section>
  ),
  TeamRulesLabel: ({ children }: any) => <span>{children}</span>,
}));

import { SlackTab } from "./SlackTab";

const MANIFEST = "https://api.slack.com/apps?new_app=1&manifest_json=%7B%7D";
const baseStatus = {
  connectionState: "not-configured",
  clientId: null,
  workspace: null,
  user: null,
  grantedScopes: [],
  missingScopes: [],
  signIn: null,
  manifestUrl: MANIFEST,
  redirectUrl: "http://localhost:3773/api/slack/oauth/callback",
  projects: [],
  lastError: null,
  storage: null,
};
const ALL_SCOPES = [
  "search:read",
  "channels:history",
  "groups:history",
  "channels:read",
  "groups:read",
  "users:read",
  "chat:write",
];
const connected = (overrides: object = {}) => ({
  ...baseStatus,
  connectionState: "connected",
  clientId: "1234567890.9876543210",
  workspace: { teamId: "T1", name: "Acme", url: "https://acme.slack.com/" },
  user: { id: "U1", name: "Anna" },
  grantedScopes: ALL_SCOPES.filter((scope) => scope !== "chat:write"),
  missingScopes: ["chat:write"],
  projects: [{ projectId: "aide", services: ["read"] }],
  storage: "keychain",
  ...overrides,
});
const project = (id: string, title: string, workspaceRoot: string, settings: object = {}) => ({
  environmentId: "m4",
  id,
  title,
  workspaceRoot,
  workspaceSettings: settings,
});

let root: Root;
let container: HTMLDivElement;
const render = async () => {
  await act(async () => root.render(<SlackTab />));
  return container;
};
const button = (label: string) =>
  [...container.querySelectorAll("button, a")].find((node) =>
    node.textContent?.trim().startsWith(label),
  ) as HTMLButtonElement | HTMLAnchorElement | undefined;
const switchFor = (label: string) =>
  container.querySelector(`[role="switch"][aria-label="${label}"]`) as HTMLElement | null;

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  runtime.status = { ...baseStatus };
  runtime.teamRules = undefined;
  runtime.canWrite = true;
  runtime.access = "granted";
  runtime.capable = true;
  runtime.projects = [
    project("aide", "Errands", "/home/x/.specwithcode/m4/projects/aide", { kind: "personal" }),
    project("app", "App", "/work/app"),
  ];
  for (const command of Object.values(runtime.commands)) {
    command.mockReset();
    command.mockResolvedValue({ _tag: "Success", value: runtime.status });
  }
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("Slack tab", () => {
  it("walks a machine with no Slack app through the three steps", async () => {
    await render();
    const steps = [...container.querySelectorAll("[data-slack-step]")].map(
      (step) => step.querySelector("[data-slack-step-title]")?.textContent,
    );
    expect(steps).toEqual(["Create your Slack app", "Paste the Client ID", "Connect"]);
    const create = button("Create your Slack app") as HTMLAnchorElement;
    expect(create.getAttribute("href")).toBe(MANIFEST);
    expect(create.getAttribute("target")).toBe("_blank");
    expect(container.textContent).toContain("http://localhost:3773/api/slack/oauth/callback");
    expect((button("Connect Slack") as HTMLButtonElement).disabled).toBe(true);
    expect((button("Save") as HTMLButtonElement).disabled).toBe(true);

    const input = container.querySelector('input[aria-label="Slack app Client ID"]')!;
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setValue.call(input, " 1234567890.9876543210 ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect((button("Save") as HTMLButtonElement).disabled).toBe(false);
    await act(async () => (button("Save") as HTMLButtonElement).click());
    expect(runtime.commands.configureSlackClient).toHaveBeenCalledWith({
      environmentId: "m4",
      input: { clientId: "1234567890.9876543210" },
    });
    expect(container.querySelector('[data-testid="slack-workspace"]')).toBeNull();
    expect(container.querySelector('[data-testid="personal-data-access"]')).toBeNull();
  });

  it("opens Slack's consent page in a tab opened inside the click", async () => {
    runtime.status = { ...baseStatus, connectionState: "signed-out", clientId: "1.2" };
    const tab = { location: { href: "" }, close: vi.fn() };
    const open = vi.spyOn(window, "open").mockReturnValue(tab as never);
    runtime.commands.startSlackSignIn!.mockResolvedValue({
      _tag: "Success",
      value: {
        ...runtime.status,
        signIn: { authorizationUrl: "https://slack.com/oauth/v2/authorize?x=1", expiresAt: "" },
      },
    });
    await render();
    await act(async () => (button("Connect Slack") as HTMLButtonElement).click());
    expect(open).toHaveBeenCalledWith("about:blank", "_blank");
    expect(tab.location.href).toBe("https://slack.com/oauth/v2/authorize?x=1");
  });

  it("shows a connected workspace, what Slack granted and each project's switches", async () => {
    runtime.status = connected();
    await render();
    const workspace = container.querySelector('[data-testid="slack-workspace"]')!;
    expect(workspace.textContent).toContain("Acme");
    expect(workspace.textContent).toContain("Signed in as Anna");
    expect(container.querySelector('[data-testid="header-action"]')!.textContent).toBe("Connected");
    expect(container.querySelector('[data-testid="slack-setup"]')).toBeNull();

    const scopes = [...container.querySelectorAll("[data-slack-scope]")];
    expect(scopes.map((row) => row.getAttribute("data-slack-scope"))).toEqual(ALL_SCOPES);
    expect(
      scopes
        .filter((row) => row.getAttribute("data-granted") === "false")
        .map((row) => row.getAttribute("data-slack-scope")),
    ).toEqual(["chat:write"]);
    expect(container.textContent).toContain("Not granted");

    expect(switchFor("Slack search and read for Errands")!.getAttribute("aria-checked")).toBe(
      "true",
    );
    // Slack did not grant chat:write, so no project can be switched to send.
    expect(switchFor("Slack send with approval for App")!.hasAttribute("data-disabled")).toBe(true);
    await act(async () => switchFor("Slack search and read for App")!.click());
    expect(runtime.commands.setSlackProjectAccess).toHaveBeenCalledWith({
      environmentId: "m4",
      input: { projectId: "app", services: ["read"] },
    });

    expect(container.querySelector('[data-testid="personal-data-access"]')).not.toBeNull();
    expect(button("Disconnect")).toBeDefined();
    expect(button("Remove")).toBeDefined();
  });

  it("asks to sign in again when Slack refused the saved sign-in, and keeps project access", async () => {
    runtime.status = connected({ connectionState: "needs-sign-in" });
    await render();
    expect(container.querySelector('[data-testid="header-action"]')!.textContent).toBe(
      "Sign in again",
    );
    expect(container.textContent).toContain("each project's access is kept");
    expect(container.querySelector('[data-testid="slack-projects"]')).not.toBeNull();
  });

  it("keeps the workspace, its projects and Disconnect in reach while signing in again", async () => {
    runtime.status = connected({
      connectionState: "signing-in",
      signIn: { authorizationUrl: "https://slack.com/oauth/v2/authorize?x=1", expiresAt: "" },
    });
    await render();
    expect(container.querySelector('[data-testid="slack-setup"]')).toBeNull();
    expect(container.querySelector('[data-testid="slack-workspace"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="slack-projects"]')).not.toBeNull();
    expect(container.querySelector('input[aria-label="Address Slack sent you to"]')).not.toBeNull();
    expect(button("Disconnect")).toBeDefined();
  });

  it("finishes from a pasted address that carries Slack's refusal", async () => {
    runtime.status = connected({
      connectionState: "signing-in",
      signIn: { authorizationUrl: "https://slack.com/oauth/v2/authorize?x=1", expiresAt: "" },
    });
    await render();
    const input = container.querySelector('input[aria-label="Address Slack sent you to"]')!;
    const paste = async (value: string) =>
      act(async () => {
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setValue.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    const refused = "http://localhost:3773/api/slack/oauth/callback?error=access_denied&state=s";
    await paste("http://localhost:3773/api/slack/oauth/callback?state=s");
    expect((button("Finish sign-in") as HTMLButtonElement).disabled).toBe(true);
    await paste(refused);
    expect((button("Finish sign-in") as HTMLButtonElement).disabled).toBe(false);
    await act(async () => (button("Finish sign-in") as HTMLButtonElement).click());
    expect(runtime.commands.completeSlackSignIn).toHaveBeenCalledWith({
      environmentId: "m4",
      input: { callbackUrl: refused },
    });
  });

  it("links the workspace only at an https address", async () => {
    runtime.status = connected();
    await render();
    const workspace = () => container.querySelector('[data-testid="slack-workspace"]')!;
    expect(workspace().querySelector("a[href]")!.getAttribute("href")).toBe(
      "https://acme.slack.com/",
    );
    await act(async () => root.unmount());
    root = createRoot(container);
    runtime.status = connected({
      workspace: { teamId: "T1", name: "Acme", url: "javascript:alert(1)" },
    });
    await render();
    expect(workspace().textContent).toContain("Acme");
    expect(workspace().querySelector('a[href^="javascript"]')).toBeNull();
  });

  it("locks every Slack control a team rule turns off, but not Disconnect or Remove", async () => {
    runtime.status = connected();
    runtime.teamRules = { status: "active", owner: "Acme", tools: { slack: false } };
    await render();
    expect(container.textContent).toContain("Set by Acme");
    expect(
      switchFor("Slack search and read for App")!.closest("[data-team-rules-locked]"),
    ).not.toBe(null);
    expect(button("Disconnect")!.closest("[inert]")).toBeNull();
    expect(button("Remove")!.closest("[inert]")).toBeNull();
    expect((button("Remove") as HTMLButtonElement).disabled).toBe(false);
  });

  it("lets a sign-in that may only look read the tab and change nothing", async () => {
    runtime.status = { ...baseStatus };
    runtime.canWrite = false;
    runtime.access = "denied";
    await render();
    expect(
      container.querySelector('[data-testid="integrations-machine-view-only"]')!.textContent,
    ).toBe("You can look at Mini's settings from this sign-in, but not change them.");
    expect(
      container.querySelector('input[aria-label="Slack app Client ID"]')!.hasAttribute("disabled"),
    ).toBe(true);
    // Reading the steps still works: the manifest link is a link, not a change.
    expect(button("Create your Slack app")!.closest("[inert]")).toBeNull();
  });

  it("says when the service is older than Slack support and asks it for nothing", async () => {
    runtime.capable = false;
    await render();
    expect(container.textContent).toContain("is older than Slack support");
    expect(container.querySelector('[data-testid="slack-setup"]')).toBeNull();
  });
});
