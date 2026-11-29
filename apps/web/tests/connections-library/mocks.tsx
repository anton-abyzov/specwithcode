import { useSyncExternalStore, type ReactNode } from "react";
import {
  EnvironmentId,
  ProjectId,
  type NativeConnectionsSnapshot,
} from "@specweave-studio/contracts";
let mode = "ready";
let project = false;
let machine = "mac";
const listeners = new Set<() => void>();
export const requests: string[] = [];
export function setFixture(next: string) {
  mode = next;
  for (const notify of listeners) notify();
}
export function setMachine(next: string) {
  machine = next;
  for (const notify of listeners) notify();
}
export function setProject(next: boolean) {
  project = next;
  for (const notify of listeners) notify();
}
function useFixture() {
  return useSyncExternalStore(
    (callback) => {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
    () => `${mode}:${project}:${machine}`,
  );
}
const environments = ["mac", "remote"].map((id) => ({
  environmentId: EnvironmentId.make(id),
  label: `${id === "mac" ? "Mac" : "Remote"} fixture`,
}));
/** Settings > Integrations is set up one machine at a time and never takes a project. */
export function useSettingsScope() {
  useFixture();
  const environment = environments.find((e) => e.environmentId === machine)!;
  return {
    scope: {
      kind: "environment",
      environmentId: environment.environmentId,
      label: environment.label,
    },
    search: { machine },
    environments,
  };
}
/** The project a checkout on the picked machine belongs to, as the Project page passes it. */
export function useFixtureTarget() {
  useFixture();
  return {
    environmentId: EnvironmentId.make(machine),
    projectId: ProjectId.make(`project-${machine}`),
  };
}
export function useEnvironments() {
  useFixture();
  return {
    environments: environments.map((e) => ({
      environmentId: e.environmentId,
      entry: null,
      connection: { phase: mode === "offline" ? "offline" : "connected" },
    })),
  };
}
export function useEnvironment(environmentId?: string | null) {
  useFixture();
  return {
    label: environments.find((e) => e.environmentId === environmentId)?.label ?? "",
    connection: { phase: mode === "offline" ? "offline" : "connected" },
  };
}
/** Imported by modules the fixture bundles but never runs. */
export const deviceEnvironment = {};
/** The built-in tools block reads device readiness; the fixture has one ready simulator host. */
export function useDeviceState() {
  return {
    loaded: true,
    state: { hosts: [{ kind: "local", platforms: [{ platform: "ios", available: true }] }] },
  };
}
/** Imported by modules the fixture bundles but never runs. */
export const environmentSession = {};
export const readEnvironmentScope = () => mode !== "denied";
export const awaitEnvironmentScope = async () => mode !== "denied";
export function useEnvironmentScopeAccess() {
  useFixture();
  return mode === "denied" ? "denied" : "granted";
}
export function useEnvironmentScope() {
  useFixture();
  return mode !== "denied";
}
export const projectWorkspace = {
  nativeConnections: (request: unknown) => request,
  browserBridgeStatus: (request: object) => ({ ...request, chrome: true }),
  nativeConnectionApply: "nativeConnectionApply",
};
export const mcpSignIn = {
  check: "mcpSignIn.check",
  start: "mcpSignIn.start",
  status: "mcpSignIn.status",
  submit: "mcpSignIn.submit",
  cancel: "mcpSignIn.cancel",
  accountConnectors: "mcpSignIn.accountConnectors",
};
export const useMcpSignInSupported = () => true;
export const useMcpAccountConnectorsSupported = () => true;
/** The claude.ai group (1559): one connector in each state, with fictional servers. */
const ACCOUNT_CONNECTORS = {
  status: "read",
  checkedAt: Date.parse("2026-11-28T21:05:00Z"),
  connectors: [
    { name: "Example Images", address: "https://mcp.images.example/mcp", state: "connected" },
    { name: "Example Pay", address: "https://mcp.pay.example", state: "needs_sign_in" },
    {
      name: "Marketing Suite Analytics",
      address: "https://mcp.suite.example/analytics/mcp",
      state: "failed",
    },
    { name: 'Odd "One"', address: "https://odd.example/mcp", state: "needs_sign_in" },
  ],
};
const SIGN_IN_LINK =
  "https://auth.example.com/oauth/authorize?response_type=code&client_id=https%3A%2F%2Fclient.example%2Fmeta&state=fixture&redirect_uri=http%3A%2F%2F127.0.0.1%3A50123%2Fcallback";
let signInFlow = {
  flowId: null as string | null,
  phase: "idle" as string,
  tool: null as string | null,
  name: null as string | null,
  link: null as string | null,
  failure: null,
  message: null,
  expiresAt: null,
};
/** Sign-in (1557): the check reports every Codex server as needing sign-in, Claude Code's as connected. */
function signInReply(command: string, request: { input?: Record<string, unknown> }) {
  if (command === "mcpSignIn.accountConnectors") return ACCOUNT_CONNECTORS;
  if (command === "mcpSignIn.check") {
    const servers = (request.input?.servers ?? []) as Array<{ tool: string; name: string }>;
    return {
      checkedAt: Date.parse("2026-11-28T21:05:00Z"),
      entries: servers.map((s) => ({
        ...s,
        state: s.tool === "codex" ? "needs-sign-in" : "signed-in",
      })),
    };
  }
  if (command === "mcpSignIn.start")
    signInFlow = {
      ...signInFlow,
      flowId: "fixture-flow",
      phase: "waiting",
      tool: String(request.input?.tool),
      name: String(request.input?.name),
      link: SIGN_IN_LINK,
    };
  if (command === "mcpSignIn.cancel") signInFlow = { ...signInFlow, phase: "cancelled" };
  return signInFlow;
}
/** The fixture never writes: every other command reports the machine as unavailable. */
export function useAtomCommand(command?: unknown) {
  if (typeof command === "string" && command.startsWith("mcpSignIn."))
    return async (request: { input?: Record<string, unknown> }) => ({
      _tag: "Success" as const,
      value: signInReply(command, request),
    });
  return async () => ({ _tag: "Failure" as const, cause: new Error("Fixture is read-only") });
}
/** Claude Code local-scope entries outside project context, as Settings lists them. */
const folderEntry = (name: string, folder: string, transport: "http" | "stdio") => ({
  id: `claude:claude-all-projects:${name}:${folder}`,
  name,
  provider: "claude" as const,
  sourceId: "claude-all-projects",
  scope: "local" as const,
  transport,
  state: "configured" as const,
  shadowed: false,
  project: folder,
});
const folderEntries: NativeConnectionsSnapshot["connections"] = [
  {
    id: "codex-user:posthog",
    name: "PostHog",
    provider: "codex",
    sourceId: "codex-user",
    scope: "user",
    transport: "http",
    state: "configured",
    shadowed: false,
  },
  folderEntry("design-mcp", "sample-portal", "http"),
  folderEntry("browser-mcp", "sample-portal", "stdio"),
  folderEntry("browser-mcp", "demo-site", "stdio"),
  folderEntry("browser-mcp", "notes-app", "stdio"),
  folderEntry("scheduler", "travel-demo", "http"),
];
/** A wide machine: many servers across Codex, Claude Code and four other tools. */
const gridNames = [
  "pencil",
  "blender",
  "posthog",
  "rea",
  "supermetrics",
  "excalidraw",
  "higgsfield",
  "n8n-mcp",
  "node_repl",
  "playwright",
  "context7",
  "sentry",
];
type GridState = "configured" | "disabled" | "invalid" | null;
const gridCodex: GridState[] = [
  "configured",
  "configured",
  "configured",
  null,
  "configured",
  "disabled",
  null,
  "configured",
  "configured",
  null,
  "configured",
  "invalid",
];
const gridClaude: GridState[] = [
  "configured",
  "configured",
  "configured",
  "configured",
  "configured",
  "configured",
  "configured",
  null,
  null,
  "configured",
  "disabled",
  null,
];
const gridOther: Record<string, GridState[]> = {
  "claude-desktop": [
    "configured",
    null,
    null,
    null,
    null,
    "configured",
    null,
    null,
    null,
    null,
    null,
    null,
  ],
  gemini: [
    "configured",
    null,
    "disabled",
    null,
    null,
    null,
    null,
    null,
    null,
    "configured",
    null,
    null,
  ],
  cursor: [
    "configured",
    "configured",
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    "configured",
    "configured",
    null,
  ],
  opencode: [null, null, null, null, null, null, null, "configured", null, null, null, null],
};
const gridEntries = (provider: "codex" | "claude", states: GridState[]) =>
  gridNames.flatMap((name, index) => {
    const state = states[index];
    if (!state) return [];
    return [
      {
        id: `${provider}-user:${name}`,
        name,
        provider,
        sourceId: `${provider}-user`,
        scope: "user" as const,
        transport: index % 3 === 0 ? ("stdio" as const) : ("http" as const),
        state,
        shadowed: false,
        portable: name !== "node_repl",
        ...(provider === "claude" && state === "disabled" ? { parked: true } : {}),
      },
    ];
  });
const gridSnapshot: NativeConnectionsSnapshot = {
  observedAt: "2026-10-14T12:00:00Z",
  runtime: "unverified",
  truncated: false,
  sources: [
    { id: "codex-user", provider: "codex", scope: "user", status: "read" },
    { id: "claude-user", provider: "claude", scope: "user", status: "read" },
  ],
  connections: [...gridEntries("codex", gridCodex), ...gridEntries("claude", gridClaude)],
  otherTools: Object.entries(gridOther).map(([tool, states]) => ({
    tool: tool as "claude-desktop" | "gemini" | "cursor" | "opencode",
    status: "read" as const,
    connections: gridNames.flatMap((name, index) => {
      const state = states[index];
      return state && state !== "invalid"
        ? [{ id: `${tool}:${name}`, name, transport: "stdio" as const, state }]
        : [];
    }),
  })),
};
export function useEnvironmentQuery(
  atom: { environmentId: string; input: { projectId?: string } } | null,
) {
  useFixture();
  // Chrome's pairing state for the built-in tools block, not a scan of MCP files.
  if (atom && "chrome" in atom)
    return {
      data: { extension: { pairedBrowserName: "Chrome", liveConnections: 1 } },
      error: null,
      isPending: false,
      refresh() {},
    } as never;
  if (atom) requests.push(`${atom.environmentId}:${atom.input.projectId ?? "user"}`);
  const provider = atom?.environmentId === "remote" ? "claude" : "codex";
  const scope = atom?.input.projectId ? "project" : "user";
  const sourceId = `${provider}-${scope}`;
  const snapshot: NativeConnectionsSnapshot =
    mode === "grid"
      ? gridSnapshot
      : {
          observedAt: "2026-10-14T12:00:00Z",
          runtime: "unverified",
          truncated: false,
          plugins: [
            { provider: "codex", key: "docs@sample", label: "Documentation", enabled: true },
            {
              provider: "codex",
              key: "drive@sample",
              label: "Drive",
              enabled: true,
              account: true,
            },
            {
              provider: "codex",
              key: "mail@sample",
              label: "Mail",
              enabled: true,
              account: true,
              switchable: false,
            },
          ],
          sources: [
            { id: sourceId, provider, scope, status: mode === "invalid" ? "invalid" : "read" },
          ],
          connections:
            mode === "empty" || mode === "invalid"
              ? []
              : mode === "folders"
                ? folderEntries
                : [
                    {
                      id: sourceId,
                      name: provider === "claude" ? "Remote analytics" : "PostHog",
                      provider,
                      scope,
                      sourceId,
                      transport: "http",
                      state: scope === "project" ? "disabled" : "configured",
                      shadowed: false,
                    },
                  ],
        };
  return {
    data: mode === "loading" ? null : snapshot,
    error: mode === "error" ? "Discovery unavailable" : null,
    isPending: mode === "loading",
    refresh: () => setFixture("ready"),
  };
}
export function SettingsPageContainer({ children }: { children: ReactNode }) {
  return <main className="mx-auto max-w-4xl p-4">{children}</main>;
}
export function SettingsSection({
  title,
  headerAction,
  children,
}: {
  title: string;
  headerAction?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-5 rounded-xl border border-border bg-background p-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-medium">{title}</h1>
        {headerAction}
      </div>
      {children}
    </section>
  );
}
