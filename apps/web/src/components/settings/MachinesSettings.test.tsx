// @vitest-environment jsdom
import { act, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, ProjectId, ThreadId } from "@specweave-studio/contracts";
import * as Option from "effect/Option";
import type {
  StudioFleetMachine,
  StudioFleetSnapshot,
} from "@specweave-studio/contracts/studioFleet";

const m4 = EnvironmentId.make("env-m4");
const m3 = EnvironmentId.make("env-m3");
const m1 = EnvironmentId.make("env-m1");

const runtime = vi.hoisted(() => ({
  fleet: null as unknown,
  environments: [] as unknown[],
  projects: [] as unknown[],
  blocks: [] as unknown[],
  grants: null as unknown,
  discovered: new Map<string, unknown>(),
  nicknames: {} as Record<string, string>,
  connect: vi.fn(async () => {}),
  createCredential: vi.fn(),
  // What the fleet roster hands a composed card: its controls and its own extras.
  controls: null as ReactNode,
  card: undefined as { actions: ReactNode; gone: ReactNode } | undefined,
  // The one next step the page read for this machine, and whether this build has Connect.
  step: "add-phone" as "sign-in" | "turn-on" | "add-phone" | "done" | "loading",
  connectKind: "on" as "on" | "unknown" | "unavailable",
  phoneCard: true,
  // The desktop app, which can add a machine it has full access to.
  electron: false,
  // The calls the allow step makes on the other machine.
  readMachines: vi.fn(async (): Promise<unknown[]> => []),
  addMachine: vi.fn(async (): Promise<unknown> => ({})),
  allowWorkers: vi.fn(async (): Promise<unknown> => ({})),
}));

vi.mock("./useSettingsProjectGroups", () => ({ useSettingsProjectGroups: () => [] }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => null }));
vi.mock("./settingsLayout", () => ({
  useSettingsSearchTarget: () => () => undefined,
  useSettingsSearchTargetId: () => null,
  TeamRulesLabel: ({ children }: { children: ReactNode }) => <em>{children}</em>,
  SettingsPageContainer: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  SettingsSection: ({
    title,
    headerAction,
    children,
  }: {
    title: string;
    headerAction?: ReactNode;
    children: ReactNode;
  }) => (
    <section aria-label={title}>
      {headerAction}
      {children}
    </section>
  ),
}));
vi.mock("../ui/button", () => ({
  Button: ({ children, ...props }: ComponentProps<"button">) => (
    <button {...props}>{children}</button>
  ),
}));
vi.mock("../ui/badge", () => ({
  Badge: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../ui/input", () => ({
  Input: (props: ComponentProps<"input">) => <input {...props} />,
}));
vi.mock("../ui/toast", () => ({
  toastManager: { add: vi.fn() },
  stackedThreadToast: (value: unknown) => value,
}));
vi.mock("../ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children, render }: { children?: ReactNode; render?: ReactNode }) => (
    <>
      {render}
      {children}
    </>
  ),
  TooltipPopup: () => null,
}));
vi.mock("../../confirmDialog", () => ({ requestConfirmDialog: vi.fn(async () => true) }));
vi.mock("./CloudEnvironmentsSection", () => ({ CloudEnvironmentsSection: () => null }));
vi.mock("./HandoffModeSettings", () => ({ HandoffModeSettings: () => null }));
// Access requests poll every connected machine; they have their own tests.
vi.mock("../away/AwayAccessRequests", () => ({ AwayAccessRequestsAll: () => null }));
vi.mock("./usePrimaryFleet", () => ({ usePrimaryFleet: () => runtime.fleet }));
vi.mock("../../env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../env")>()),
  get isElectron() {
    return runtime.electron;
  },
}));
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({ environments: runtime.environments }),
  usePrimaryEnvironmentId: () => null,
  useRelayEnvironmentDiscovery: () => ({
    environments: runtime.discovered,
    refreshing: false,
    offline: false,
    error: { _tag: "None" },
  }),
}));
vi.mock("../../connection/catalog", () => ({ environmentCatalog: {} }));
vi.mock("../../state/relay", () => ({ relayEnvironmentDiscovery: {} }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../../state/entities", () => ({
  useProjects: () => runtime.projects,
  useThreadShells: () => [],
  useServerConfigs: () => new Map(),
}));
vi.mock(import("../../state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: () => true,
  readEnvironmentScope: () => true,
}));
vi.mock("../../state/desktopNetworkAccess", () => ({ desktopNetworkAccessStateAtom: null }));
vi.mock("../../studio/fleet", () => ({
  useStudioFleet: () => ({ snapshot: null, loading: false, failed: false, refresh: vi.fn() }),
  useMachineWorkGrants: () => ({
    snapshot: runtime.grants,
    loading: false,
    failed: false,
    refresh: vi.fn(),
  }),
  changeMachineWorkGrant: vi.fn(),
  readStudioFleetMachines: runtime.readMachines,
  addVisibleMachineToStudioFleet: runtime.addMachine,
  allowStudioFleetWorkers: runtime.allowWorkers,
}));
vi.mock("../studio/shell/HostLimits", () => ({ useHostLimitBlocks: () => runtime.blocks }));
vi.mock("../../connection/desktopLocal", () => ({ isThisMachineTarget: () => false }));
vi.mock("../../studio/machineNickname", () => ({
  useMachineNickname: (environmentId: string, label?: string) =>
    runtime.nicknames[environmentId] ?? label ?? "",
  useMachineNicknames: () => (environmentId: string, label?: string | null) =>
    runtime.nicknames[environmentId] ?? label ?? environmentId,
}));
vi.mock("../../studio/machineIdentity", () => {
  const identity = (environmentId: string, name?: string | null) => ({
    environmentId,
    name: name ?? environmentId,
    color: "teal",
    icon: "laptop",
    short: "AB",
    derivedShort: "AB",
  });
  return {
    machineColorProps: (value: { color: string } | null | undefined) =>
      value ? { "data-machine-color": value.color } : {},
    useMachineIdentity: (id: string | null, name?: string | null) =>
      id ? identity(id, name) : null,
    useMachineIdentities: () => identity,
    useKnownMachineIdentities: () => [],
  };
});
vi.mock("./MachineColor", () => ({
  MachineColorButton: () => <span data-machine-color-button="" />,
}));
vi.mock("./RenameMachineDialog", () => ({ RenameMachineDialog: () => null }));
vi.mock("./AddProjectToMachine", () => ({
  AddProjectToMachine: ({
    environmentId,
    name,
    onChoose,
  }: {
    environmentId: string;
    name: string;
    onChoose: (target: { environmentId: string; source: { id: string } }) => void;
  }) => (
    <button
      type="button"
      data-add-project={name}
      onClick={() => onChoose({ environmentId, source: { id: "p-chosen" } })}
    />
  ),
  AddProjectToMachineDialog: ({
    target,
  }: {
    target: { environmentId: string; source: { id: string } } | null;
  }) =>
    target ? <div data-add-dialog={`${target.source.id} to ${target.environmentId}`} /> : null,
}));

vi.mock("../../environments/primary", () => ({
  createServerPairingCredential: runtime.createCredential,
  readPrimaryEnvironmentTarget: () => ({ target: { httpBaseUrl: "https://m4max.tailnet.ts.net" } }),
}));

vi.mock("./ConnectionsSettings", () => ({
  ConnectionsSettings: ({ additionalMachines, renderMachine, renderLayout }: any) =>
    renderLayout({
      otherMachines: (
        <ul data-part="other-machines">
          {additionalMachines}
          {(runtime.fleet as { snapshot?: StudioFleetSnapshot })?.snapshot?.machines?.map(
            (machine: any) =>
              renderMachine(machine.environmentId, runtime.controls, null, runtime.card),
          )}
        </ul>
      ),
      pairPhone: <div data-part="pair-phone" />,
      thisMachine: <div data-part="this-machine-rows" />,
      savedConnections: <div data-part="saved-connections" />,
      routing: <div data-part="routing" />,
    }),
}));
// The summary, the next step and the phone card read SpecWithCode Connect; they have their own tests.
vi.mock("./MachineSummary", () => ({
  MachineHardwareLoadLine: () => null,
  MachineSetupState: ({ children }: { children: (setup: unknown) => ReactNode }) =>
    children({ step: { kind: runtime.step }, connect: { kind: runtime.connectKind } }),
  MachineSummary: ({ rows }: { rows: readonly unknown[] }) => (
    <header data-part="summary" data-rows={rows.length} />
  ),
}));
vi.mock("./PhoneConnectSettings", () => ({
  isPhoneConnectShown: () => runtime.phoneCard,
  PhoneConnectSettings: ({ setup, pairRow }: { setup?: unknown; pairRow?: ReactNode }) => (
    <section data-part="your-phone" data-has-setup={setup ? "yes" : "no"}>
      {pairRow}
    </section>
  ),
}));
vi.mock("./ThisMachineAdvanced", () => ({
  ThisMachineAdvanced: ({ children }: { children: ReactNode }) => (
    <details data-part="advanced">{children}</details>
  ),
}));
import {
  AddForAgentsView,
  ConnectBothWaysView,
  MachineCardsStartOpen,
  MachinesSettingsPanel,
} from "./MachinesSettings";

/** Other machines' cards start folded; most tests here read what is inside them. */
function OpenCardsPanel() {
  // Updates must reach the panel: the compiler would otherwise keep the first element.
  "use no memo";
  return (
    <MachineCardsStartOpen.Provider value>
      <MachinesSettingsPanel />
    </MachineCardsStartOpen.Provider>
  );
}
import { requestConfirmDialog } from "../../confirmDialog";
import { toastManager } from "../ui/toast";

const machine = (
  environmentId: EnvironmentId,
  label: string,
  extra: Partial<StudioFleetMachine> = {},
): StudioFleetMachine => ({
  id: label.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
  environmentId,
  label,
  url: `https://${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.tailnet.ts.net`,
  status: "reachable",
  pairingConfigured: true,
  ...extra,
});
const snapshot: StudioFleetSnapshot = {
  configured: true,
  connectPermission: "access:write",
  observedAt: "2026-10-19T12:00:00Z",
  listener: "network",
  machines: [
    machine(m3, "MacBook Pro", {
      workers: {
        status: "allowed",
        access: "auto",
        expiresAt: null,
        renewable: true,
        problem: null,
      },
    }),
    machine(m1, "M1Max"),
  ],
};
const environment = (environmentId: EnvironmentId, label: string) => ({
  environmentId,
  label,
  entry: {},
  connection: { phase: "connected", error: null },
});
const member = (environmentId: EnvironmentId, projectId: string) => ({
  environmentId,
  projectId: ProjectId.make(projectId),
  coordinatorThreadId: ThreadId.make(`project-coordinator:${projectId}`),
});

function setUp() {
  runtime.grants = null;
  runtime.nicknames = {};
  runtime.step = "add-phone";
  runtime.connectKind = "on";
  runtime.phoneCard = true;
  runtime.fleet = {
    primaryEnvironmentId: m4,
    snapshot,
    loading: false,
    failed: false,
    refresh: vi.fn(),
    canPair: true,
    savedOrigins: new Map(),
    unseen: [snapshot.machines[1]],
    connect: runtime.connect,
  };
  runtime.environments = [environment(m4, "M4MAX"), environment(m3, "MacBook Pro")];
  runtime.projects = [
    {
      environmentId: m3,
      id: "p-m3",
      title: "easychamp",
      workspaceRoot: "/Users/a/easychamp",
      workspaceSettings: {
        kind: "code",
        logicalProject: {
          id: "logical-easychamp",
          title: "EasyChamp",
          coordinatorId: "c",
          members: [member(m4, "p-m4"), member(m3, "p-m3")],
        },
        coordinatorBinding: { epoch: 1, state: "transferred" },
      },
    },
  ];
  runtime.blocks = [
    {
      environmentId: m3,
      providers: [
        {
          key: "codex",
          label: "Codex",
          identity: "someone@example.com",
          sharedWith: ["M4MAX"],
        },
      ],
    },
  ];
}

let rendered: ReactTestRenderer | null = null;
afterEach(async () => {
  if (rendered) await act(async () => rendered!.unmount());
  rendered = null;
  runtime.controls = null;
  runtime.card = undefined;
  vi.clearAllMocks();
});

describe("Settings > Machines", () => {
  it("renders the whole page inside the settings scroll container", () => {
    setUp();
    const html = renderToStaticMarkup(<OpenCardsPanel />);
    // SettingsPageContainer is the only scroll area; a plain wrapper leaves the page stuck.
    expect(html.startsWith("<main>")).toBe(true);
    expect(html.endsWith("</main>")).toBe(true);
    expect(html.match(/<main>/g)).toHaveLength(1);
  });

  it("offers to add a project only on a connected machine that holds none", () => {
    setUp();
    // MacBook Pro (m3) is connected and has a project; M1Max is not connected, M4MAX is here.
    expect(renderToStaticMarkup(<OpenCardsPanel />)).not.toContain("data-add-project");
    runtime.projects = [];
    const html = renderToStaticMarkup(<OpenCardsPanel />);
    expect(html.match(/data-add-project="[^"]*"/g)).toEqual(['data-add-project="MacBook Pro"']);
    expect(html).not.toContain("data-add-dialog");
  });

  it("keeps the add dialog open when the card that opened it changes or leaves", async () => {
    setUp();
    const withProject = runtime.projects;
    runtime.projects = [];
    await act(async () => {
      rendered = create(<OpenCardsPanel />);
    });
    const dialogs = () =>
      rendered!.root
        .findAll((node) => typeof node.props["data-add-dialog"] === "string")
        .map((node) => node.props["data-add-dialog"]);
    const prompts = () =>
      rendered!.root.findAll(
        (node) => node.type === "button" && node.props["data-add-project"] !== undefined,
      );
    await act(async () => prompts()[0]!.props.onClick());
    expect(dialogs()).toEqual([`p-chosen to ${m3}`]);

    // The project arrives on the machine: its prompt goes, the dialog stays.
    runtime.projects = withProject;
    await act(async () => rendered!.update(<OpenCardsPanel />));
    expect(prompts()).toHaveLength(0);
    expect(dialogs()).toEqual([`p-chosen to ${m3}`]);

    // The machine drops out of the list for a moment, as after a failed check.
    runtime.environments = [environment(m4, "M4MAX")];
    runtime.fleet = {
      ...(runtime.fleet as object),
      snapshot: { ...snapshot, machines: [] },
      unseen: [],
    };
    await act(async () => rendered!.update(<OpenCardsPanel />));
    expect(dialogs()).toEqual([`p-chosen to ${m3}`]);
  });

  it("adds no team rules line when no machine has rules", () => {
    setUp();
    const html = renderToStaticMarkup(<OpenCardsPanel />);
    expect(html).not.toContain("Team rules");
    expect(html).not.toContain("<em>");
    expect(html).not.toContain("inert");
  });

  it("shows the fingerprint and flags drift once a machine has rules", () => {
    setUp();
    runtime.environments = [
      {
        ...environment(m4, "M4MAX"),
        serverConfig: {
          teamRules: {
            status: "active",
            owner: "Acme",
            fingerprint: "aaaaaaaaaaaa",
            reach: { machines: "same-rules" },
          },
        },
      },
      {
        ...environment(m3, "MacBook Pro"),
        serverConfig: {
          teamRules: { status: "active", owner: "Acme", fingerprint: "aaaaaaaaaaaa" },
        },
      },
    ];
    const html = renderToStaticMarkup(<OpenCardsPanel />);
    expect(html).toContain("Team rules");
    expect(html).toContain("rules aaaaaaaa");
    expect(html).toContain("Rules on this machine");
    expect(html).toContain("Same rules");
    // M1Max is reachable with no rules, so same-rules refuses it and its Connect is locked.
    expect(html).toContain("No rules");
    expect(html).toContain("Work refused.");
    expect(html).toContain("Set by Acme");
    expect(html).toContain("M1Max has different rules");
    expect(html).toContain("inert");
  });

  it("replaces Connect both ways with the lock", () => {
    const html = renderToStaticMarkup(
      <ConnectBothWaysView
        machineLabel="MacBook Pro"
        canCreate
        creating={false}
        created={null}
        teamRulesLock={{ setBy: "Set by Acme", message: "Acme's rules turn this off." }}
        onCreate={vi.fn()}
        onDone={vi.fn()}
      />,
    );
    expect(html).toContain("Set by Acme");
    expect(html).not.toContain("one-time link");
  });

  it("says in a folded card's summary what is still to set up, and only that a gone machine is gone", () => {
    setUp();
    let html = renderToStaticMarkup(<MachinesSettingsPanel />);
    // M1Max has no access either way: its summary says so instead of staying empty.
    expect(html).toMatch(/data-machine-summary="">[^<]*M1Max can(&#x27;|')t start work on M4MAX/);
    expect(html).not.toMatch(/aria-controls="[^"]*-body"/);
    runtime.card = { actions: null, gone: <p>No longer answers.</p> };
    html = renderToStaticMarkup(<MachinesSettingsPanel />);
    expect(html).toContain("No longer answers.");
    expect(html).not.toMatch(/data-machine-summary="">[^<]*can start work/);
  });

  it("groups the page: This machine, then Across machines, then Advanced", () => {
    setUp();
    const html = renderToStaticMarkup(<MachinesSettingsPanel />);
    const at = (text: string) => html.indexOf(text);
    expect(at(">This machine</h2>")).toBeGreaterThan(-1);
    expect(at(">This machine</h2>")).toBeLessThan(at('data-part="pair-phone"'));
    expect(at('data-part="pair-phone"')).toBeLessThan(at(">Across machines</h2>"));
    expect(at(">Across machines</h2>")).toBeLessThan(at('data-part="other-machines"'));
    expect(at('data-part="routing"')).toBeLessThan(at(">Advanced</h2>"));
    expect(at(">Advanced</h2>")).toBeLessThan(at('data-part="saved-connections"'));
  });

  it("shows each machine with visibility, workers, shared projects and accounts", () => {
    setUp();
    const html = renderToStaticMarkup(<OpenCardsPanel />);
    expect(html).toContain("M4MAX");
    expect(html).toContain("This machine");
    expect(html).toContain("Online");
    expect(html).toContain("not open in this window");
    expect(html).not.toContain("Not connected");
    expect(html).toContain("M4MAX can start work on MacBook Pro");
    expect(html).not.toContain('href="/settings/machines"');
    // One sentence per direction with its one button; the rest sits under ⋯.
    expect(html).toContain('data-slot="machine-directions"');
    expect(html).toContain("Auto");
    expect(html).toContain("data-machine-more");
    expect(html).not.toContain("Limits");
    expect(html).not.toContain("Its app sees this machine");
    expect(html).toContain("EasyChamp");
    // A machine without the coordinator carries no role word.
    expect(html).not.toContain("<span>Copy");
    expect(html).not.toContain("orkers only");
    // The row keeps the folder short; the button says it in full.
    expect(html).toContain("~/easychamp");
    expect(html).toContain(
      'aria-label="EasyChamp: Also on M4MAX (This machine). Folder on MacBook Pro: /Users/a/easychamp. Show every copy"',
    );
    // Another machine's accounts and its app link wait under Connection details.
    expect(html).not.toContain("someone@example.com");
    expect(html).not.toContain("Make pairing link");
  });

  it("keeps a machine's no-longer-answers line on the card and its actions under Connection details", async () => {
    setUp();
    runtime.controls = <li>route and readiness</li>;
    runtime.card = {
      actions: <button aria-label="More actions for MacBook Pro">…</button>,
      gone: <p>No longer answers.</p>,
    };
    const html = renderToStaticMarkup(<OpenCardsPanel />);
    expect(html).toContain("No longer answers.");
    expect(html).not.toContain("More actions for MacBook Pro");
    expect(html).not.toContain("route and readiness");
    await act(async () => {
      rendered = create(<OpenCardsPanel />);
    });
    await openConnectionDetails();
    const text = JSON.stringify(rendered!.toJSON());
    expect(text).toContain("More actions for MacBook Pro");
    expect(text).toContain("route and readiness");
  });

  it("names two other machines as chips, folds the rest into +N and reads them all aloud", () => {
    setUp();
    const m2 = EnvironmentId.make("env-m2");
    runtime.environments = [...runtime.environments, environment(m2, "ministorm")];
    runtime.projects = [
      {
        environmentId: m4,
        id: "p-wide",
        title: "wide",
        workspaceRoot: "/Users/you/Projects/github/specweave-umb",
        workspaceSettings: {
          kind: "code",
          logicalProject: {
            id: "logical-wide",
            title: "Umbrella",
            coordinatorId: "c",
            members: [
              member(m4, "p-wide"),
              member(m3, "p-3"),
              member(m2, "p-2"),
              member(m1, "p-1"),
            ],
          },
        },
      },
    ];
    runtime.blocks = [
      {
        environmentId: m4,
        providers: [
          {
            key: "claude",
            label: "Claude",
            identity: "admin@example.com",
            sharedWith: ["MacBook Pro", "M1Max", "ministorm"],
          },
        ],
      },
    ];
    const html = renderToStaticMarkup(<OpenCardsPanel />);
    expect(html).toContain('aria-label="Same account on MacBook Pro, M1Max, ministorm"');
    // Home as "~", and the folder's own name kept whole however narrow the row.
    expect(html).toContain('~/Projects/github/</span><span class="shrink-0">specweave-umb');
    expect(html).toContain(">+1<");
    expect(html).toContain(
      "Umbrella: Also on MacBook Pro (Online); ministorm (Online); M1Max (Not connected). Folder on M4MAX: /Users/you/Projects/github/specweave-umb. Show every copy",
    );
    expect(html).not.toContain("Also on MacBook Pro, ministorm");
  });

  it("names each machine by its nickname, keeps the host name beside it and offers Rename", () => {
    setUp();
    runtime.nicknames = { [m3]: "M3" };
    const html = renderToStaticMarkup(<OpenCardsPanel />);
    expect(html).toContain("M3");
    expect(html).toContain(" · MacBook Pro");
    // Rename sits in the card's ⋯ menu.
    expect(html).toContain('aria-label="More for M3"');
  });

  it("lists who can run work on this Mac and says it on that machine's row", () => {
    setUp();
    runtime.grants = {
      grants: [
        {
          coordinatorEnvironmentId: m3,
          machineLabel: "MacBook Pro",
          projects: { kind: "linked" },
          accounts: { kind: "all" },
          owner: "self",
          hopLimit: 2,
          runtimeCap: "auto",
          expiresAt: null,
          status: "active",
          revokedAt: null,
          interruptAt: null,
          runningThreads: 1,
          legacy: false,
        },
      ],
      projects: [{ id: ProjectId.make("p-m4"), title: "easychamp", linkedTo: [m3] }],
      accounts: [],
    };
    const html = renderToStaticMarkup(<OpenCardsPanel />);
    expect(html).toContain('aria-label="Who can run work here"');
    expect(html).toContain("MacBook Pro can start work on M4MAX");
    expect(html).toContain("Linked projects");
    expect(html.match(/MacBook Pro can start work on M4MAX/g)).toHaveLength(1);
    expect(html).toContain('data-direction-action="stop"');
    expect(html).not.toContain("use this machine too");
  });

  it("keeps one order: this machine, your phone, other machines, who can run work here, Advanced", () => {
    setUp();
    runtime.grants = { grants: [], projects: [], accounts: [] };
    const m5 = EnvironmentId.make("env-m5");
    runtime.discovered = new Map([
      [
        m5,
        {
          environment: { environmentId: m5, label: "MacBook Pro (2)" },
          availability: "online",
          status: Option.none(),
        },
      ],
    ]);
    try {
      const html = renderToStaticMarkup(<OpenCardsPanel />);
      const at = (mark: string) => {
        expect(html.split(mark)).toHaveLength(2);
        return html.indexOf(mark);
      };
      const order = [
        at('data-part="summary"'),
        at("data-machine-here-details"),
        at('data-part="your-phone"'),
        at('data-part="other-machines"'),
        at('id="machines-join-card"'),
        at('aria-label="Who can run work here"'),
        at('data-part="routing"'),
        at('data-part="advanced"'),
      ];
      expect(order).toEqual([...order].sort((a, b) => a - b));
      // The private QR row sits in the phone card; this machine's rows and saved connections are folded.
      expect(html).toMatch(/data-part="your-phone"[^>]*><div data-part="pair-phone">/);
      expect(html).toMatch(
        /<details data-part="advanced"><div data-part="this-machine-rows"><\/div><div data-part="saved-connections">/,
      );
      // A pending step is the head of the phone card, so the page adds no second step.
      expect(html).not.toContain("You are set");
      expect(html).toContain('data-has-setup="yes"');
      expect(html).toContain("Let another of your machines run work here");
      // A machine of the same Connect account this app never opened is offered by name.
      expect(html).toMatch(/<input type="radio"[^>]* value="env-m5"/);
      expect(html).toContain("MacBook Pro (2)");
      expect(html).not.toContain("Allow another machine to run work here");
    } finally {
      runtime.discovered = new Map();
    }
  });

  it("keeps the same order once a machine may run work here", () => {
    setUp();
    runtime.grants = {
      grants: [
        {
          coordinatorEnvironmentId: m3,
          machineLabel: "MacBook Pro",
          projects: { kind: "all" },
          accounts: { kind: "all" },
          owner: "self",
          hopLimit: 2,
          runtimeCap: "auto",
          expiresAt: null,
          status: "active",
          revokedAt: null,
          interruptAt: null,
          runningThreads: 0,
          legacy: false,
        },
      ],
      projects: [],
      accounts: [],
    };
    const html = renderToStaticMarkup(<OpenCardsPanel />);
    const machines = html.indexOf('data-part="other-machines"');
    const card = html.indexOf('id="machines-join-card"');
    const section = html.indexOf('aria-label="Who can run work here"');
    expect(machines).toBeGreaterThan(-1);
    expect(machines).toBeLessThan(card);
    expect(card).toBeLessThan(section);
    expect(html.match(/id="machines-join-card"/g)).toHaveLength(1);
  });

  it("lists this machine under its summary, without a second name line, and not among the others", () => {
    setUp();
    const html = renderToStaticMarkup(<OpenCardsPanel />);
    const here = html.slice(
      html.indexOf("data-machine-here-details"),
      html.indexOf('data-part="your-phone"'),
    );
    expect(here).toContain("Projects and accounts on this machine");
    expect(here).toContain('aria-label="M4MAX"');
    // Its name and Rename are the summary's; the card keeps its projects and accounts.
    expect(here).toMatch(/<div class="hidden"><span data-machine-color-button=""/);
    expect(here).toContain(">Projects<");
    const others = html.slice(html.indexOf('data-part="other-machines"'));
    expect(others).not.toContain('aria-label="M4MAX"');
    expect(others).toContain('aria-label="MacBook Pro"');
  });

  it("draws this machine once when the fleet list names it too", () => {
    setUp();
    runtime.fleet = {
      ...(runtime.fleet as object),
      snapshot: { ...snapshot, machines: [machine(m4, "M4MAX"), ...snapshot.machines] },
    };
    const html = renderToStaticMarkup(<OpenCardsPanel />);
    expect(html.match(/aria-label="M4MAX"/g)).toHaveLength(1);
    const others = html.slice(html.indexOf('data-part="other-machines"'));
    expect(others).not.toContain('aria-label="M4MAX"');
    expect(others).toContain('aria-label="MacBook Pro"');
  });

  it("adds no done line once no step is left: the summary's facts already say it", () => {
    setUp();
    runtime.step = "done";
    expect(renderToStaticMarkup(<OpenCardsPanel />)).not.toContain("You are set");
    runtime.connectKind = "unavailable";
    runtime.phoneCard = false;
    const html = renderToStaticMarkup(<OpenCardsPanel />);
    expect(html).not.toContain("You are set");
    // Without the phone card, pairing over the person's own network stands where the card would.
    expect(html).not.toContain('data-part="your-phone"');
    expect(html.indexOf('data-part="pair-phone"')).toBeLessThan(
      html.indexOf('data-part="other-machines"'),
    );
  });

  it("offers letting a connected machine without a grant here use this machine too", () => {
    setUp();
    runtime.grants = { grants: [], projects: [], accounts: [] };
    const html = renderToStaticMarkup(<OpenCardsPanel />);
    expect(html).toContain("MacBook Pro can&#x27;t start work on M4MAX");
    expect(html).toContain("Not set up");
    expect(html).toContain('data-direction-action="allow-setup"');
    expect(html).not.toContain("use this machine too");
    // Never for this machine itself.
    expect(html).not.toContain("M4MAX can&#x27;t start work on M4MAX");
  });

  it("shows no allow-back step before the grants load or once that machine holds a grant", () => {
    setUp();
    expect(renderToStaticMarkup(<OpenCardsPanel />)).not.toContain(">Allow MacBook Pro<");
    runtime.grants = {
      grants: [
        {
          coordinatorEnvironmentId: m3,
          machineLabel: "MacBook Pro",
          projects: { kind: "linked" },
          accounts: { kind: "all" },
          owner: "self",
          hopLimit: 2,
          runtimeCap: "auto",
          expiresAt: null,
          status: "revoked",
          revokedAt: null,
          interruptAt: null,
          runningThreads: 0,
          legacy: false,
        },
      ],
      projects: [],
      accounts: [],
    };
    expect(renderToStaticMarkup(<OpenCardsPanel />)).not.toContain(">Allow MacBook Pro<");
  });

  it("names a coordinator the server sends only by id, never printing the raw id", () => {
    setUp();
    const grant = {
      coordinatorEnvironmentId: m3,
      machineLabel: m3 as string,
      projects: { kind: "linked" as const },
      accounts: { kind: "all" as const },
      owner: "self" as const,
      hopLimit: 2,
      runtimeCap: "auto" as const,
      expiresAt: null,
      status: "active" as const,
      revokedAt: null,
      interruptAt: null,
      runningThreads: 0,
      legacy: false,
    };
    runtime.grants = { grants: [grant], projects: [], accounts: [] };
    runtime.nicknames = { [m3]: "M3" };
    const html = renderToStaticMarkup(<OpenCardsPanel />);
    expect(html).toContain("Projects linked to M3 (none yet)");
    expect(html).not.toContain(`Projects linked to ${m3}`);
  });

  it("connects a private machine this app cannot see with the fleet pairing", async () => {
    setUp();
    await act(async () => {
      rendered = create(<OpenCardsPanel />);
    });
    const connect = rendered!.root
      .findAllByType("button")
      .find((button) => button.props.children === "Connect");
    expect(connect).toBeDefined();
    await act(async () => connect!.props.onClick());
    expect(runtime.connect).toHaveBeenCalledWith(snapshot.machines[1]);
  });

  it("makes a one-time link for the other machine's app and says where to paste it", async () => {
    setUp();
    runtime.createCredential.mockResolvedValue({
      id: "link",
      credential: "pairing-secret",
      expiresAt: { epochMillis: Date.UTC(2026, 9, 19, 12, 5) },
    });
    await act(async () => {
      rendered = create(<OpenCardsPanel />);
    });
    await openConnectionDetails();
    const bothWays = rendered!.root
      .findAllByType("button")
      .find((button) => button.props.children === "Make pairing link");
    await act(async () => bothWays!.props.onClick());
    expect(runtime.createCredential).toHaveBeenCalledWith(
      expect.objectContaining({ label: "App on MacBook Pro" }),
    );
    const input = rendered!.root.findByType("input");
    expect(input.props.value).toBe("https://m4max.tailnet.ts.net/pair#token=pairing-secret");
    expect(JSON.stringify(rendered!.toJSON())).toContain(
      "On MacBook Pro, open Settings > Machines > Advanced > Saved connections > Add connection > Remote link and paste this link.",
    );
  });

  it("falls back to the pairing code when no address another machine can open is known", () => {
    const html = renderToStaticMarkup(
      <ConnectBothWaysView
        machineLabel="MacBook Pro"
        canCreate
        creating={false}
        created={{ link: null, code: "pairing-secret", expiresAt: "12:05 PM" }}
        onCreate={vi.fn()}
        onDone={vi.fn()}
      />,
    );
    expect(html).toContain("enter this machine&#x27;s private address and this pairing code");
    expect(html).toContain("Works once, until 12:05 PM");
  });
});

describe("Machine card: keyboard and screen readers", () => {
  const m2 = EnvironmentId.make("env-m2");
  const grant = (coordinatorEnvironmentId: EnvironmentId, machineLabel: string) => ({
    coordinatorEnvironmentId,
    machineLabel,
    projects: { kind: "linked" },
    accounts: { kind: "all" },
    owner: "self",
    hopLimit: 2,
    runtimeCap: "auto",
    expiresAt: null,
    status: "active",
    revokedAt: null,
    interruptAt: null,
    runningThreads: 0,
    legacy: false,
  });
  let container: HTMLDivElement;
  let root: import("react-dom/client").Root;
  async function mount() {
    const { createRoot } = await import("react-dom/client");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root.render(<OpenCardsPanel />));
  }
  afterEach(async () => {
    await act(async () => root?.unmount());
    container?.remove();
  });
  const press = (element: Element, key: string) =>
    act(async () => {
      element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });

  it("gives each card's repeated buttons its machine's name", async () => {
    setUp();
    runtime.environments = [...runtime.environments, environment(m2, "ministorm")];
    runtime.grants = {
      grants: [grant(m3, "MacBook Pro"), grant(m2, "ministorm")],
      projects: [],
      accounts: [],
    };
    await mount();
    const buttons = [...container.querySelectorAll<HTMLButtonElement>("[data-direction-action]")];
    const labels = buttons.map((button) => button.getAttribute("aria-label"));
    expect(labels).toContain("Stop MacBook Pro starting work here");
    expect(labels).toContain("Stop ministorm starting work here");
    expect(labels.every((label) => label && /MacBook Pro|ministorm/.test(label))).toBe(true);
    expect(new Set(labels).size).toBe(labels.length);
    // Each one is a real button in the tab order.
    for (const button of buttons) {
      expect(button.tagName).toBe("BUTTON");
      expect(button.tabIndex).toBe(0);
    }
  });

  it("says Set up… and Change… open Connection details, and points at them", async () => {
    setUp();
    await mount();
    const opener = container.querySelector<HTMLButtonElement>(
      '[data-direction-action="change"], [data-direction-action="set-up"]',
    )!;
    expect(opener.getAttribute("aria-label")).toMatch(/on MacBook Pro$/);
    expect(opener.getAttribute("aria-expanded")).toBe("false");
    const panelId = opener.getAttribute("aria-controls")!;
    expect(document.getElementById(panelId)).toBeNull();
    opener.focus();
    expect(document.activeElement).toBe(opener);
    await act(async () => opener.click());
    expect(opener.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(panelId)?.dataset.slot).toBe("connection-details");
  });

  it("opens Connection details from the ⋯ menu with the keyboard", async () => {
    setUp();
    await mount();
    const more = container.querySelector<HTMLButtonElement>('[aria-label="More for MacBook Pro"]')!;
    more.focus();
    await press(more, "ArrowDown");
    const item = document.querySelector<HTMLElement>("[data-connection-details]")!;
    expect(item.getAttribute("aria-expanded")).toBe("false");
    const panelId = item.getAttribute("aria-controls")!;
    await press(item, "Enter");
    expect(document.getElementById(panelId)?.dataset.slot).toBe("connection-details");
    await press(more, "ArrowDown");
    expect(document.querySelector("[data-connection-details]")!.getAttribute("aria-expanded")).toBe(
      "true",
    );
  });

  it("folds another machine's card to its header and summary until it is opened", async () => {
    setUp();
    const { createRoot } = await import("react-dom/client");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root.render(<MachinesSettingsPanel />));
    const card = container.querySelector<HTMLElement>('li[aria-label="MacBook Pro"]')!;
    const fold = card.querySelector<HTMLButtonElement>("[data-machine-fold]")!;
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(fold.getAttribute("aria-label")).toBe("Show details for MacBook Pro");
    expect(card.querySelector("[data-machine-summary]")?.textContent).toContain(
      "M4MAX can start work on MacBook Pro",
    );
    expect(card.querySelector('[data-slot="machine-directions"]')).toBeNull();
    expect(card.textContent).not.toContain("EasyChamp");
    // This machine's own card has no fold.
    expect(container.querySelectorAll("[data-machine-fold]").length).toBeLessThan(
      container.querySelectorAll("li.machine-card").length,
    );

    await act(async () => fold.click());
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(fold.getAttribute("aria-controls")!)).not.toBeNull();
    expect(card.querySelector('[data-slot="machine-directions"]')).not.toBeNull();
    expect(card.querySelector("[data-machine-summary]")).toBeNull();
    expect(card.textContent).toContain("EasyChamp");

    await act(async () => fold.click());
    expect(card.querySelector('[data-slot="machine-directions"]')).toBeNull();

    // Connection details from the ⋯ menu opens the card it belongs to.
    const more = card.querySelector<HTMLButtonElement>('[aria-label="More for MacBook Pro"]')!;
    more.focus();
    await press(more, "ArrowDown");
    await press(document.querySelector<HTMLElement>("[data-connection-details]")!, "Enter");
    expect(card.querySelector('[data-slot="connection-details"]')).not.toBeNull();
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    // Closing Connection details from ⋯ leaves the card open.
    await press(more, "ArrowDown");
    await press(document.querySelector<HTMLElement>("[data-connection-details]")!, "Enter");
    expect(card.querySelector('[data-slot="connection-details"]')).toBeNull();
    expect(card.querySelector('[data-slot="machine-directions"]')).not.toBeNull();
  });

  it("says whether the long project list is open and which list it controls", async () => {
    setUp();
    runtime.projects = Array.from({ length: 8 }, (_, index) => ({
      environmentId: m3,
      id: `p-${index}`,
      title: `project-${index}`,
      workspaceRoot: `/Users/a/project-${index}`,
    }));
    await mount();
    const more = container.querySelector<HTMLButtonElement>("[data-projects-more]")!;
    expect(more.getAttribute("aria-expanded")).toBe("false");
    const list = document.getElementById(more.getAttribute("aria-controls")!)!;
    expect(list.textContent).not.toContain("project-7");
    await act(async () => more.click());
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(list.textContent).toContain("project-7");
  });
});

/** Opens every card's Connection details through its direction rows' Set up… or Change…. */
async function openConnectionDetails() {
  const openers = rendered!.root
    .findAllByType("button")
    .filter((button) =>
      ["allow-setup", "set-up", "change"].includes(button.props["data-direction-action"]),
    );
  for (const opener of openers) await act(async () => opener.props.onClick());
}

describe("Add for agents", () => {
  const view = (allowed: boolean, error: string | null = null) =>
    renderToStaticMarkup(
      <AddForAgentsView
        machineLabel="Windows"
        allowed={allowed}
        adding={false}
        error={error}
        onAdd={vi.fn()}
      />,
    );

  it("offers the button when this app can reach both machines", () => {
    const html = view(true);
    expect(html).toContain(">Add Windows<");
    expect(html).toContain("Step 1: add Windows");
  });

  it("names the machine that can allow it, with no button, when the connection cannot add it", () => {
    const html = renderToStaticMarkup(
      <AddForAgentsView
        machineLabel="Windows"
        hereLabel="M4"
        allowed={false}
        adding={false}
        error={null}
        onAdd={vi.fn()}
      />,
    );
    expect(html).not.toContain(">Add Windows<");
    expect(html).toContain(
      "Only Windows can allow this. On Windows, open Settings &gt; Machines and find M4&#x27;s card: if it offers Connect, connect first, then choose Allow… there.",
    );
    expect(html).not.toMatch(/main machine/iu);
  });

  it("says what is next once added, with no button to press twice", () => {
    const html = renderToStaticMarkup(
      <AddForAgentsView
        machineLabel="Windows"
        allowed
        adding={false}
        added
        error={null}
        onAdd={vi.fn()}
      />,
    );
    expect(html).toContain("Added Windows");
    expect(html).toContain("Choose Allow on this line after Refresh.");
    expect(html).not.toContain(">Add Windows<");
  });

  it("shows why adding failed", () => {
    expect(view(true, "Machine offline")).toContain("Machine offline");
  });
});

describe("Machine card: Set up… and Allow… always land on a step", () => {
  const m2 = EnvironmentId.make("env-m2");
  let container: HTMLDivElement;
  let root: import("react-dom/client").Root;
  async function mount() {
    setUp();
    // ministorm is connected but not on this machine's server, and has no grant here.
    runtime.environments = [...runtime.environments, environment(m2, "ministorm")];
    runtime.grants = { grants: [], projects: [], accounts: [] };
    const { createRoot } = await import("react-dom/client");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root.render(<OpenCardsPanel />));
    return container.querySelector<HTMLElement>('li[aria-label="ministorm"]')!;
  }
  afterEach(async () => {
    await act(async () => root?.unmount());
    container?.remove();
    runtime.electron = false;
  });
  /** Presses twice; the second press, with the panel already open, used to do nothing. */
  async function pressTwice(button: HTMLButtonElement, landed: () => void) {
    for (const _press of [1, 2]) {
      button.focus();
      await act(async () => button.click());
      expect(document.activeElement).not.toBe(button);
      landed();
    }
  }

  it("says where to allow it, with no dead button, when this app cannot add the machine", async () => {
    const card = await mount();
    const outgoing = card.querySelector('[data-direction="outgoing"]')!;
    expect(outgoing.textContent).toContain("M4MAX can't start work on ministorm");
    expect(outgoing.textContent).toContain("Allow it on ministorm in Settings > Machines");
    expect(outgoing.querySelector("button")).toBeNull();
    expect(card.textContent).not.toMatch(/main machine|this machine can/iu);
  });

  it("Set up… opens Connection details and focuses Add, on every press", async () => {
    runtime.electron = true;
    const card = await mount();
    const setUpButton = card.querySelector<HTMLButtonElement>('[data-direction-action="set-up"]')!;
    expect(setUpButton.getAttribute("aria-label")).toBe("Set up M4MAX to start work on ministorm");
    await pressTwice(setUpButton, () =>
      expect(document.activeElement?.textContent).toBe("Add ministorm"),
    );
    expect(setUpButton.getAttribute("aria-expanded")).toBe("true");
  });

  it("reopening Connection details from the ⋯ menu does not jump back to an old step", async () => {
    const card = await mount();
    const allow = card.querySelector<HTMLButtonElement>('[data-direction-action="allow-setup"]')!;
    allow.focus();
    await act(async () => allow.click());
    const step = () => card.querySelector('[data-setup-step="incoming"]');
    expect(step()!.contains(document.activeElement)).toBe(true);
    const more = card.querySelector<HTMLButtonElement>('[aria-label="More for ministorm"]')!;
    const toggleDetails = async () => {
      more.focus();
      await act(async () => {
        more.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
        );
      });
      const item = document.querySelector<HTMLElement>("[data-connection-details]")!;
      await act(async () => {
        item.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
        );
      });
    };
    await toggleDetails();
    expect(step()).toBeNull();
    (document.activeElement as HTMLElement | null)?.blur();
    await toggleDetails();
    expect(step()).not.toBeNull();
    expect(step()!.contains(document.activeElement)).toBe(false);
  });

  it("the first-time Allow… only focuses a step that cannot run, and says why", async () => {
    vi.mocked(requestConfirmDialog).mockClear();
    const card = await mount();
    const allow = card.querySelector<HTMLButtonElement>('[data-direction-action="allow-setup"]')!;
    await pressTwice(allow, () =>
      expect(
        card.querySelector('[data-setup-step="incoming"]')!.contains(document.activeElement),
      ).toBe(true),
    );
    expect(card.querySelector('[data-setup-step="incoming"]')!.textContent).toContain(
      "Open the installed desktop app to set this up.",
    );
    expect(requestConfirmDialog).not.toHaveBeenCalled();
    expect(runtime.allowWorkers).not.toHaveBeenCalled();
  });

  describe("the first-time Allow… asks at once (1606)", () => {
    const allowed = (renewable: boolean) => ({
      id: "line-m4",
      environmentId: m4,
      workers: {
        status: "allowed",
        access: "full-access",
        expiresAt: "2027-01-02T05:11:41.150Z",
        renewable,
        problem: null,
      },
    });
    beforeEach(() => {
      runtime.electron = true;
      vi.mocked(requestConfirmDialog).mockReset().mockResolvedValue(true);
      vi.mocked(toastManager.add).mockClear();
      runtime.readMachines.mockReset().mockResolvedValue([]);
      runtime.addMachine.mockReset().mockResolvedValue({ id: "line-m4", environmentId: m4 });
      runtime.allowWorkers.mockReset().mockResolvedValue(allowed(false));
    });
    const press = async (card: HTMLElement) => {
      const allow = card.querySelector<HTMLButtonElement>('[data-direction-action="allow-setup"]')!;
      await act(async () => allow.click());
      // The confirmation and the calls behind it settle over a few turns.
      await act(async () => {
        for (let turn = 0; turn < 10; turn++) await Promise.resolve();
      });
    };

    it("opens the step's own confirmation and grants on Confirm, with a toast", async () => {
      const card = await mount();
      expect(card.querySelector('[data-setup-step="incoming"]')).toBeNull();
      await press(card);
      expect(card.querySelector('[data-setup-step="incoming"]')).not.toBeNull();
      expect(requestConfirmDialog).toHaveBeenCalledTimes(1);
      expect(vi.mocked(requestConfirmDialog).mock.calls[0]![0]).toContain(
        "Allow ministorm to run work on M4MAX?",
      );
      // The same calls, at the level the step shows, as pressing "Allow ministorm" there.
      expect(runtime.allowWorkers).toHaveBeenCalledTimes(1);
      expect(runtime.allowWorkers).toHaveBeenCalledWith(m2, {
        id: "line-m4",
        access: "full-access",
      });
      const date = new Date("2027-01-02T05:11:41.150Z").toLocaleDateString("en", {
        month: "long",
        day: "numeric",
        year: "numeric",
      });
      expect(toastManager.add).toHaveBeenCalledWith({
        type: "success",
        title: "ministorm can now start work on M4MAX",
        description: `Full access · until ${date}`,
      });
    });

    it("says a renewing grant renews by itself", async () => {
      runtime.allowWorkers.mockResolvedValue(allowed(true));
      await press(await mount());
      expect(toastManager.add).toHaveBeenCalledWith(
        expect.objectContaining({ description: "Full access · renews by itself" }),
      );
    });

    it("grants nothing and says nothing when the confirmation is cancelled", async () => {
      vi.mocked(requestConfirmDialog).mockResolvedValue(false);
      await press(await mount());
      expect(requestConfirmDialog).toHaveBeenCalledTimes(1);
      expect(runtime.readMachines).not.toHaveBeenCalled();
      expect(runtime.allowWorkers).not.toHaveBeenCalled();
      expect(toastManager.add).not.toHaveBeenCalled();
    });

    it("a second press with the panel open asks again instead of doing nothing", async () => {
      vi.mocked(requestConfirmDialog).mockResolvedValue(false);
      const card = await mount();
      await press(card);
      await press(card);
      expect(requestConfirmDialog).toHaveBeenCalledTimes(2);
    });

    it("asks once while the confirmation is open, at the level chosen in the step", async () => {
      let answer: (confirmed: boolean) => void = () => {};
      vi.mocked(requestConfirmDialog).mockImplementation(
        () => new Promise<boolean>((resolve) => (answer = resolve)),
      );
      const card = await mount();
      // Open the step without asking, and choose a level other than the default.
      const more = card.querySelector<HTMLButtonElement>('[aria-label="More for ministorm"]')!;
      more.focus();
      await act(async () => {
        more.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
        );
      });
      await act(async () => {
        document
          .querySelector<HTMLElement>("[data-connection-details]")!
          .dispatchEvent(
            new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
          );
      });
      // The ⋯ menu only opens the panel: nothing is asked.
      expect(requestConfirmDialog).not.toHaveBeenCalled();
      const select = card.querySelector<HTMLSelectElement>('[data-setup-step="incoming"] select')!;
      const other = [...select.options].find((option) => option.value !== select.value)!;
      await act(async () => {
        const setValue = Object.getOwnPropertyDescriptor(
          HTMLSelectElement.prototype,
          "value",
        )!.set!;
        setValue.call(select, other.value);
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await press(card);
      await press(card);
      // The second press finds the step busy: one confirmation, and nothing sent yet.
      expect(requestConfirmDialog).toHaveBeenCalledTimes(1);
      expect(vi.mocked(requestConfirmDialog).mock.calls[0]![0]).toContain(
        `capped at ${other.textContent}`,
      );
      expect(runtime.readMachines).not.toHaveBeenCalled();
      expect(runtime.allowWorkers).not.toHaveBeenCalled();
      await act(async () => {
        answer(true);
        for (let turn = 0; turn < 10; turn++) await Promise.resolve();
      });
      expect(runtime.allowWorkers).toHaveBeenCalledTimes(1);
      expect(runtime.allowWorkers).toHaveBeenCalledWith(m2, { id: "line-m4", access: other.value });
    });

    it("never presses the other direction's Add when the allow step is gone", async () => {
      const card = await mount();
      const allow = card.querySelector<HTMLButtonElement>('[data-direction-action="allow-setup"]')!;
      // The grants answer is lost between the press and the panel opening: no allow step.
      await act(async () => {
        allow.click();
        runtime.grants = null;
        root.render(<OpenCardsPanel />);
      });
      await act(async () => {
        for (let turn = 0; turn < 10; turn++) await Promise.resolve();
      });
      expect(card.querySelector('[data-setup-step="incoming"]')).toBeNull();
      // Add for the other direction is there and enabled, and was left alone.
      const add = card.querySelector<HTMLButtonElement>(
        '[data-setup-step="outgoing"] [data-setup-action]',
      )!;
      expect(add.textContent).toBe("Add ministorm");
      expect(add.disabled).toBe(false);
      // The panel holds the focus, so the next key press cannot reach Add either.
      expect(document.activeElement).toBe(card.querySelector('[data-slot="connection-details"]'));
      expect(requestConfirmDialog).not.toHaveBeenCalled();
      expect(runtime.addMachine).not.toHaveBeenCalled();
      expect(runtime.allowWorkers).not.toHaveBeenCalled();
    });

    it("says a failure in a toast as well as under the button", async () => {
      runtime.allowWorkers.mockRejectedValue(new Error("Machine offline"));
      const card = await mount();
      await press(card);
      const added = vi.mocked(toastManager.add).mock.calls[0]![0] as {
        type: string;
        title: string;
        description: string;
      };
      expect(added.type).toBe("error");
      expect(added.title).toBe("Could not allow ministorm");
      expect(added.description).toContain("Machine offline");
      expect(card.querySelector('[role="alert"]')!.textContent).toBe(added.description);
    });
  });
});
