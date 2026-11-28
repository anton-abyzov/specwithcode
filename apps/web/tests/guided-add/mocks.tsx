// Fixture answers for the guided add of an MCP server. Nothing here reaches a machine.
import * as Cause from "effect/Cause";
import type { ReactNode } from "react";

const at = "2026-11-28T00:00:00.000Z";
const snapshot = {
  observedAt: at,
  runtime: "unverified",
  truncated: false,
  sources: [],
  connections: [],
  plugins: [],
  otherTools: [
    { tool: "claude-desktop", status: "read", connections: [] },
    { tool: "gemini", status: "read", connections: [] },
  ],
  moreTools: [{ tool: "antigravity", status: "read", connections: [] }],
};
const { plugins: _plugins, ...legacy } = snapshot;

// Laptop takes the add, Build box already has the name, Old desk cannot preview,
// Mini is closed to this sign-in and Tower is offline.
const machines = [
  {
    environmentId: "local",
    label: "Workstation",
    connected: true,
    canChange: true,
    data: snapshot,
  },
  { environmentId: "laptop", label: "Laptop", connected: true, canChange: true, data: snapshot },
  {
    environmentId: "build-box",
    label: "Build box",
    connected: true,
    canChange: true,
    data: snapshot,
  },
  { environmentId: "old-desk", label: "Old desk", connected: true, canChange: true, data: legacy },
  { environmentId: "mini", label: "Mini", connected: true, canChange: false, data: snapshot },
  { environmentId: "tower", label: "Tower", connected: false, canChange: true, data: snapshot },
];
const machine = (id: string | null) => machines.find((item) => item.environmentId === id);
const presentation = (item: (typeof machines)[number]) => ({
  environmentId: item.environmentId,
  label: item.label,
  connection: { phase: item.connected ? "connected" : "available" },
});

/** Every call the page made, as "machine:action", for the runner to read. */
const calls: string[] = [];
(globalThis as { fixtureCalls?: string[] }).fixtureCalls = calls;

const FILES: Record<string, string> = {
  codex: "~/.codex/config.toml",
  claude: "~/.claude.json",
  gemini: "~/.gemini/settings.json",
  antigravity: "~/.gemini/antigravity/mcp_config.json",
  "claude-desktop": "~/Library/Application Support/Claude/claude_desktop_config.json",
};
const LABELS: Record<string, string> = {
  codex: "Codex",
  claude: "Claude Code",
  gemini: "Gemini CLI",
  antigravity: "Antigravity",
  "claude-desktop": "Claude Desktop",
};

interface ApplyInput {
  readonly action: string;
  readonly preview?: boolean;
  readonly name?: string;
  readonly tools?: ReadonlyArray<string>;
  readonly server?: { readonly url?: string; readonly command?: string };
  readonly changeId?: string;
}
class Refusal extends Error {
  readonly code = "exists";
}

export const useAtomCommand =
  () =>
  async ({ environmentId, input }: { environmentId: string; input: ApplyInput }) => {
    calls.push(`${environmentId}:${input.action}${input.preview ? ":preview" : ""}`);
    if (input.action === "undo") return { _tag: "Success", value: snapshot };
    if (environmentId === "build-box")
      return {
        _tag: "Failure",
        cause: Cause.fail(
          new Refusal("The other tool already declares a connection with this name."),
        ),
      };
    const entry = input.server?.url
      ? `{"url":"${input.server.url}"}`
      : `{"command":"${input.server?.command ?? ""}"}`;
    return {
      _tag: "Success",
      value: {
        ...snapshot,
        change: {
          ...(input.preview ? {} : { id: `change-${environmentId}` }),
          preview: Boolean(input.preview),
          files: (input.tools ?? []).map((tool) => ({
            tool: LABELS[tool] ?? tool,
            path: FILES[tool] ?? tool,
            lines: [`Add ${input.name}: ${entry}`],
          })),
        },
      },
    };
  };
export const projectWorkspace = {
  nativeConnections: (input: { environmentId: string }) => input,
  nativeConnectionApply: {},
};
export const useEnvironmentQuery = (atom: { environmentId: string } | null) => ({
  data: atom ? (machine(atom.environmentId)?.data ?? null) : null,
  error: null,
  isPending: false,
  refresh: () => {},
});
export const useEnvironmentScope = (id: string | null) => machine(id)?.canChange ?? false;
export const useEnvironment = (id: string | null) => {
  const found = machine(id);
  return found ? presentation(found) : null;
};
export const useEnvironments = () => ({ environments: machines.map(presentation) });
export const useMachineNickname = (_id: string, label?: string | null) => label ?? "";
export const useMachineNicknames = () => (id: string, label?: string | null) => label ?? id;
export const machineNickname = (id: string, label?: string | null) => label ?? id;
export const BuiltInLink = ({
  tool,
  children,
  className,
}: {
  tool: { to: string };
  children: ReactNode;
  className?: string;
}) => (
  <a href={`#${tool.to}`} className={className}>
    {children}
  </a>
);
export const readEnvironmentScope = () => true;
export const awaitEnvironmentScope = () => Promise.resolve(true);
export const environmentSession = {};
export const usePreparedConnection = () => null;
export const homeSnapshot = snapshot;
