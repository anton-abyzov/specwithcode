import type { ProjectSkillRow, ServerProviderSkill } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { TimelineEntry } from "../../session-logic";
import {
  composerInventoryRead,
  buildComposerSkillGroups,
  COMPOSER_SKILLS_PAGE_SIZE,
  composerSkillCatalog,
  composerSkillFilesNamed,
  composerSkillsListScope,
  composerSkillsUntrustedNote,
  pageComposerSkillGroups,
  collectSessionSkillUses,
  composerSkillsDiscoveryError,
  composerSkillsRescanPlan,
  composerSkillVersion,
  countSessionSkillsUsed,
  sessionSkillUsesKey,
  skillTokensInText,
} from "./ComposerSkillsPopover.logic";

it("drops stale scope and unlocks Rescan on a transport failure even with cached data", () => {
  const query = { data: "old", isFailure: false, dataUpdatedAt: 1 };
  expect(composerInventoryRead(query, 2, true)).toEqual({
    snapshot: null,
    snapshotPending: true,
    awaitingServer: true,
  });
  expect(composerInventoryRead({ ...query, isFailure: true }, 2, true)).toEqual({
    snapshot: null,
    snapshotPending: false,
    awaitingServer: false,
  });
  expect(composerInventoryRead({ ...query, data: "new", dataUpdatedAt: 3 }, 2, true).snapshot).toBe(
    "new",
  );
});

const skill = (fields: Partial<ServerProviderSkill> & { name: string }): ServerProviderSkill =>
  ({
    path: `/home/me/.claude/skills/${fields.name}/SKILL.md`,
    scope: "user",
    enabled: true,
    ...fields,
  }) as ServerProviderSkill;

const presence = (fields: {
  instanceId?: string;
  path: string;
  name?: string;
  fileVersion?: string | null;
  pluginVersion?: string | null;
}) =>
  ({
    instanceId: fields.instanceId ?? "claudeAgent",
    driver: "claudeAgent",
    label: "Claude",
    path: fields.path,
    scope: "user",
    enabled: true,
    ...(fields.name ? { name: fields.name } : {}),
    fileVersion: fields.fileVersion ?? null,
    pluginVersion: fields.pluginVersion ?? null,
  }) as ProjectSkillRow["providers"][number];

const row = (fields: {
  name: string;
  aliases?: string[];
  lockVersion?: string | null;
  providers: ProjectSkillRow["providers"];
}): ProjectSkillRow =>
  ({
    name: fields.name,
    ...(fields.aliases ? { aliases: fields.aliases } : {}),
    status: "ok",
    attention: false,
    issues: [],
    path: fields.providers[0]?.path ?? null,
    scopes: [],
    providers: fields.providers,
    lock:
      fields.lockVersion === undefined
        ? null
        : {
            lockPath: "/p/vskill.lock",
            lockScope: "project",
            version: fields.lockVersion,
            tier: null,
            source: null,
            sha: null,
            installedAt: null,
          },
    drift: "unlocked",
    copies: 1,
    divergent: false,
    doctor: [],
  }) as ProjectSkillRow;

const work = (toolName: string, input: unknown): TimelineEntry =>
  ({
    id: `work-${toolName}-${Math.random()}`,
    kind: "work",
    createdAt: "2026-10-28T00:00:00.000Z",
    entry: { structuredPayload: { type: "dynamic_tool", toolName, input } },
  }) as unknown as TimelineEntry;

const message = (role: "user" | "assistant", text: string): TimelineEntry =>
  ({
    id: `message-${text}`,
    kind: "message",
    createdAt: "2026-10-28T00:00:00.000Z",
    message: { role, text },
  }) as unknown as TimelineEntry;

describe("collectSessionSkillUses", () => {
  it("collects Claude Skill calls and $name tokens the person sent, first use first", () => {
    const uses = collectSessionSkillUses([
      message("user", "run $sw:do then fix it, not $5 or $10k"),
      work("Skill", { skill: "frontend-design", args: "x" }),
      work("Bash", { command: "ls" }),
      message("assistant", "I will use $not-from-the-user"),
      work("Skill", { skill: "sw:do" }),
      message("user", "again $sw:do"),
    ]);
    expect(uses).toEqual([
      { name: "sw:do", via: "tool" },
      { name: "frontend-design", via: "tool" },
    ]);
  });

  it("keeps token-only uses and gives a stable key", () => {
    const uses = collectSessionSkillUses([message("user", "$review please")]);
    expect(uses).toEqual([{ name: "review", via: "token" }]);
    expect(sessionSkillUsesKey(uses)).toBe("token:review");
    expect(skillTokensInText("price $20 and $x1 $x1")).toEqual(["x1"]);
  });
});

describe("composerSkillVersion", () => {
  const path = "/repo/.claude/skills/sw-do/SKILL.md";
  it("uses a verified scope-matching lock fallback, then plugin and file metadata", () => {
    expect(
      composerSkillVersion(
        {
          rows: [
            {
              ...row({
                name: "sw:do",
                lockVersion: "1.2.0",
                providers: [{ ...presence({ path }), scope: "project" }],
              }),
              drift: "match",
            },
          ],
        },
        "claudeAgent",
        { name: "sw:do", path },
      ),
    ).toEqual({ value: "1.2.0", source: "lockfile" });
    expect(
      composerSkillVersion(
        {
          rows: [
            row({
              name: "do",
              aliases: ["sw:do"],
              providers: [presence({ path, pluginVersion: "3.1.0", fileVersion: "0.9" })],
            }),
          ],
        },
        "claudeAgent",
        { name: "sw:do", path },
      ),
    ).toEqual({ value: "3.1.0", source: "plugin" });
    expect(
      composerSkillVersion(
        { rows: [row({ name: "sw:do", providers: [presence({ path, fileVersion: "0.9" })] })] },
        "claudeAgent",
        { name: "sw:do", path },
      ),
    ).toEqual({ value: "0.9", source: "file" });
  });

  it("reads this agent's copy when agents report different versions", () => {
    const rows = [
      row({
        name: "review",
        providers: [
          presence({ instanceId: "codex", path: "/a/SKILL.md", fileVersion: "1.0.0" }),
          presence({ instanceId: "claudeAgent", path: "/b/SKILL.md", fileVersion: "2.0.0" }),
        ],
      }),
    ];
    expect(
      composerSkillVersion({ rows }, "claudeAgent", { name: "review", path: "/b/SKILL.md" }),
    ).toEqual({ value: "2.0.0", source: "file" });
  });

  it("does not treat an unverified or foreign-scope lock as the loaded version", () => {
    const locked = row({ name: "review", lockVersion: "2.0.0", providers: [presence({ path })] });
    expect(
      composerSkillVersion({ rows: [locked] }, "claudeAgent", { name: "review", path }),
    ).toEqual({ value: null, source: null });
    expect(
      composerSkillVersion({ rows: [{ ...locked, drift: "match" }] }, "claudeAgent", {
        name: "review",
        path,
      }),
    ).toEqual({ value: null, source: null });
  });
});

describe("buildComposerSkillGroups", () => {
  const skills = [
    skill({ name: "zeta", scope: "project", path: "/repo/.claude/skills/zeta/SKILL.md" }),
    skill({ name: "alpha", scope: "repo", path: "/repo/.agents/skills/alpha/SKILL.md" }),
    skill({ name: "off-skill", scope: "user", enabled: false }),
    skill({ name: "mine", scope: "user" }),
    skill({
      name: "sw:do",
      scope: "user",
      path: "/home/me/.claude/plugins/cache/sw/skills/do/SKILL.md",
    }),
    skill({ name: "builtin", scope: "bundled" }),
  ];

  it("puts used skills first, then project, user, plugin and other, each once", () => {
    const groups = buildComposerSkillGroups({
      skills,
      instanceId: "claudeAgent",
      snapshot: null,
      uses: [
        { name: "mine", via: "token" },
        { name: "gone", via: "tool" },
        { name: "not-a-skill", via: "token" },
      ],
    });
    expect(groups.map((group) => [group.label, group.items.map((item) => item.name)])).toEqual([
      ["Used in this session", ["mine", "gone"]],
      ["Project", ["alpha", "zeta"]],
      ["User", ["off-skill"]],
      ["Plugin", ["sw:do"]],
      ["Bundled", ["builtin"]],
    ]);
    const gone = groups[0]!.items[1]!;
    expect(gone).toMatchObject({ missing: true, levelLabel: "Not in this list", used: "tool" });
    expect(groups[2]!.items[0]).toMatchObject({ enabled: false });
    // No snapshot yet: versions are pending, never a claim.
    expect(groups[1]!.items[0]!.version).toBeNull();
    expect(groups[1]!.items[0]!.detail).toBe("Checking…");
    // The agent reported these paths itself, so the level is its own word.
    expect(groups[1]!.items[0]!.location).toEqual({ kind: "reported" });
  });

  it("marks a listed skill used when the agent named it with a folder prefix", () => {
    const groups = buildComposerSkillGroups({
      skills: [
        skill({
          name: "sw-review",
          scope: "project",
          path: "/repo/.agents/skills/sw-review/SKILL.md",
        }),
        ...skills,
      ],
      instanceId: "claudeAgent",
      snapshot: null,
      uses: [
        { name: "specweave-umb:sw-review", via: "tool" },
        { name: "sw-review", via: "tool" },
        { name: "other-folder:gone", via: "tool" },
        { name: "gone", via: "tool" },
        // A plugin namespace stays: this is not the user skill `do`.
        { name: "sw:do", via: "tool" },
      ],
    });
    const used = groups[0]!;
    expect(used.label).toBe("Used in this session");
    expect(used.items.map((item) => [item.name, item.missing])).toEqual([
      ["sw-review", false],
      ["other-folder:gone", true],
      ["sw:do", false],
    ]);
    expect(
      countSessionSkillsUsed(
        [skill({ name: "sw-review" }), skill({ name: "sw:do" })],
        [
          { name: "specweave-umb:sw-review", via: "tool" },
          { name: "SW-Review", via: "token" },
          { name: "sw:do", via: "token" },
          { name: "do", via: "token" },
        ],
      ),
    ).toBe(2);
  });
});

describe("heading and errors", () => {
  it("reports a provider error or a failed folder scan, not an empty list", () => {
    expect(
      composerSkillsDiscoveryError({
        providerStatus: "error",
        providerMessage: "claude: command not found",
        instanceId: "claudeAgent",
        snapshot: null,
      }),
    ).toBe("claude: command not found");
    expect(
      composerSkillsDiscoveryError({
        providerStatus: "ready",
        providerMessage: null,
        instanceId: "claudeAgent",
        snapshot: {
          providers: [
            {
              instanceId: "claudeAgent",
              state: "timeout",
              message: "The folder scan did not finish in time.",
            } as never,
          ],
        },
      }),
    ).toBe("The folder scan did not finish in time.");
    expect(
      composerSkillsDiscoveryError({
        providerStatus: "ready",
        providerMessage: null,
        instanceId: "claudeAgent",
        snapshot: { providers: [{ instanceId: "claudeAgent", state: "ok" } as never] },
      }),
    ).toBeNull();
  });
});

describe("countSessionSkillsUsed", () => {
  it("counts listed skills and tool-call uses, not $HOME-style tokens", () => {
    const skills = [skill({ name: "sw-do" }), skill({ name: "frontend-design" })];
    expect(
      countSessionSkillsUsed(skills, [
        { name: "HOME", via: "token" },
        { name: "sw-do", via: "token" },
        { name: "unlisted-tool-skill", via: "tool" },
      ]),
    ).toBe(2);
    expect(countSessionSkillsUsed(skills, [{ name: "PATH", via: "token" }])).toBe(0);
  });
});

describe("composerSkillsRescanPlan", () => {
  const base = {
    projectId: "p1",
    failureReason: null,
    hasSnapshot: true,
    instanceId: "claudeAgent",
    cwd: "/wt/a",
  };

  it("uses the server rescan for a folder the server accepts", () => {
    expect(composerSkillsRescanPlan(base)).toEqual({ server: true, providers: false });
  });

  it("refreshes the composer's own agent when the server refuses the folder", () => {
    expect(
      composerSkillsRescanPlan({ ...base, failureReason: "cwd_not_allowed", hasSnapshot: false }),
    ).toEqual({ server: false, providers: true });
  });

  it("refreshes the agent too while there is no answer yet", () => {
    expect(composerSkillsRescanPlan({ ...base, hasSnapshot: false })).toEqual({
      server: true,
      providers: true,
    });
  });

  it("refreshes the agent alone without a project, and nothing without a folder", () => {
    expect(composerSkillsRescanPlan({ ...base, projectId: null })).toEqual({
      server: false,
      providers: true,
    });
    expect(composerSkillsRescanPlan({ ...base, projectId: null, cwd: null })).toEqual({
      server: false,
      providers: false,
    });
  });
});

describe("composerSkillCatalog", () => {
  it("keeps each advertised name as its own skill: a name is not proof of one file", () => {
    const command = skill({ name: "unslop", path: "acp://command/unslop" });
    const advertised = skill({ name: "workspace-skill", path: "acp://skill/workspace-skill" });
    // Another presence's aliases must not fold two advertised commands into one.
    const snapshot = {
      rows: [
        row({
          name: "canonical",
          aliases: ["unslop", "workspace-skill"],
          providers: [
            presence({ instanceId: "copilot", path: "/work/.agents/skills/canonical/SKILL.md" }),
          ],
        }),
      ],
    };
    expect(composerSkillCatalog([command, advertised], "copilot", null)).toEqual([
      command,
      advertised,
    ]);
    expect(composerSkillCatalog([command, advertised], "copilot", snapshot)).toEqual([
      command,
      advertised,
    ]);
    // The same name advertised twice is still one skill.
    expect(composerSkillCatalog([command, { ...command }], "copilot", snapshot)).toHaveLength(1);
  });
  it("excludes plugin commands and hidden copies exactly like Settings", () => {
    const valid = skill({ name: "valid" });
    expect(
      composerSkillCatalog(
        [
          valid,
          skill({ name: "command", path: "/plugins/commands/setup.md" }),
          skill({ name: "trash", path: "/skills/.trash/test/SKILL.md" }),
        ],
        "codex",
        null,
      ),
    ).toEqual([valid]);
  });
  it("joins alias names only when this instance's exact copies share a Settings row", () => {
    const first = skill({ name: "one" });
    const second = skill({ name: "alias" });
    const snapshot = {
      rows: [
        row({
          name: "canonical",
          providers: [presence({ path: first.path }), presence({ path: second.path })],
        }),
      ],
    };
    expect(composerSkillCatalog([first, second], "claudeAgent", snapshot)).toEqual([first]);
    expect(composerSkillCatalog([first, second], "codex", snapshot)).toHaveLength(2);
  });
  it("searches full descriptions behind short summaries, across tokens", () => {
    const groups = buildComposerSkillGroups({
      skills: [
        skill({
          name: "launch",
          shortDescription: "Write copy",
          description: "Marketing campaigns for football",
        }),
      ],
      instanceId: "codex",
      snapshot: null,
      uses: [],
      query: "football marketing",
    });
    expect(groups.flatMap((group) => group.items).map((item) => item.name)).toEqual(["launch"]);
  });
});

describe("skills an agent only advertises by name", () => {
  const advertised = (name: string) =>
    skill({ name, path: `acp://command/${name}`, scope: "agent" });
  const file = (fields: {
    instanceId?: string;
    path: string;
    scope: string;
    name?: string;
    fileVersion?: string | null;
    otherCopies?: ReadonlyArray<{ path: string; scope: string | null }>;
  }) =>
    ({
      ...presence({
        instanceId: fields.instanceId ?? "copilot",
        path: fields.path,
        ...(fields.name ? { name: fields.name } : {}),
        fileVersion: fields.fileVersion ?? null,
      }),
      scope: fields.scope,
      discovery: "folder-scan",
      ...(fields.otherCopies ? { otherCopies: fields.otherCopies } : {}),
    }) as ProjectSkillRow["providers"][number];
  const locked = (base: ProjectSkillRow, source: string, lockScope = "project") =>
    ({
      ...base,
      lock: { ...base.lock!, lockScope, source },
    }) as ProjectSkillRow;
  const build = (
    skills: ReadonlyArray<ServerProviderSkill>,
    rows: ProjectSkillRow[] | null,
    extra: { snapshotPending?: boolean; query?: string } = {},
  ) =>
    buildComposerSkillGroups({
      skills,
      instanceId: "copilot",
      snapshot: rows ? { rows } : null,
      uses: [],
      ...extra,
    });
  const only = (groups: ReturnType<typeof build>) => groups.flatMap((group) => group.items)[0]!;

  it("does not settle on one file, or on none, when the scan could not open every folder", () => {
    const notes = row({
      name: "notes",
      providers: [
        file({
          path: "/work/.agents/skills/notes/SKILL.md",
          scope: "project",
          fileVersion: "1.0.0",
        }),
      ],
    });
    const partial = (rows: ProjectSkillRow[]) =>
      only(
        buildComposerSkillGroups({
          skills: [advertised("notes")],
          instanceId: "copilot",
          snapshot: {
            rows,
            providers: [
              {
                instanceId: "copilot",
                driver: "acpRegistry",
                label: "Copilot",
                state: "unsupported",
                skills: rows.length,
                incomplete: true,
              },
            ] as never,
          },
          uses: [],
        }),
      );
    expect(partial([notes])).toMatchObject({
      level: "several",
      levelLabel: "1 file found",
      version: { value: null, source: null },
      detail:
        "Found at Project v1.0.0. Some skill folders could not be opened, so another copy may exist.",
    });
    expect(partial([]).detail).toBe(
      "Listed by the agent. No file found, but some skill folders could not be opened.",
    );
    // A complete scan still settles on the one file.
    expect(only(build([advertised("notes")], [notes])).location.kind).toBe("matched");
  });

  it("never picks between two matching files", () => {
    const notes = row({
      name: "notes",
      providers: [
        file({
          path: "/work/.agents/skills/notes/SKILL.md",
          scope: "project",
          fileVersion: "1.2.0",
          otherCopies: [{ path: "/home/me/.agents/skills/notes/SKILL.md", scope: "user" }],
        }),
      ],
    });
    const item = only(build([advertised("notes")], [notes]));
    expect(item).toMatchObject({ level: "several", levelLabel: "2 matching files" });
    expect(item.version).toEqual({ value: null, source: null });
    expect(item.detail).toBe(
      "Found at Project v1.2.0, User. The agent does not report which it uses.",
    );
    expect(item.location).toMatchObject({ kind: "several" });
  });

  it("matches only this agent instance's files, and only the name that instance uses", () => {
    const rows = [
      // Another agent's file under the same name.
      row({
        name: "notes",
        providers: [
          file({
            instanceId: "claudeAgent",
            path: "/work/.claude/skills/notes/SKILL.md",
            scope: "project",
          }),
        ],
      }),
      // A row whose alias matches, but this agent lists the file under another name.
      row({
        name: "canonical",
        aliases: ["notes"],
        providers: [
          file({
            path: "/work/.agents/skills/canonical/SKILL.md",
            scope: "project",
            name: "other",
          }),
        ],
      }),
    ];
    expect(composerSkillFilesNamed({ rows }, "copilot", "notes")).toEqual([]);
    expect(only(build([advertised("notes")], rows)).level).toBe("unknown");
    // A second instance of the same agent, with its own home, has its own files.
    expect(composerSkillFilesNamed({ rows }, "claudeAgent", "notes")).toHaveLength(1);
  });
});

describe("pageComposerSkillGroups", () => {
  const many = (count: number, scope: string, prefix: string) =>
    Array.from({ length: count }, (_, index) =>
      skill({
        name: `${prefix}-${String(index + 1).padStart(2, "0")}`,
        scope,
        path: `/x/${scope}/skills/${prefix}-${index}/SKILL.md`,
      }),
    );
  const skills = [...many(15, "project", "proj"), ...many(30, "user", "user")];
  const groups = (query?: string) =>
    buildComposerSkillGroups({
      skills,
      instanceId: "claudeAgent",
      snapshot: null,
      uses: [],
      ...(query ? { query } : {}),
    });

  it("cuts pages across groups and keeps each group's whole count on its heading", () => {
    const first = pageComposerSkillGroups(groups(), 1);
    expect(COMPOSER_SKILLS_PAGE_SIZE).toBe(20);
    expect(first.page).toMatchObject({ page: 1, pageCount: 3, total: 45, from: 1, to: 20 });
    expect(first.groups.map((group) => [group.label, group.items.length, group.total])).toEqual([
      ["Project", 15, 15],
      ["User", 5, 30],
    ]);
    const second = pageComposerSkillGroups(groups(), 2);
    expect(second.groups.map((group) => [group.label, group.items.length, group.total])).toEqual([
      ["User", 20, 30],
    ]);
    expect(second.groups[0]!.items[0]!.name).toBe("user-06");
    expect(pageComposerSkillGroups(groups(), 3).page).toMatchObject({ from: 41, to: 45 });
  });

  it("searches every skill before paging, so a match on a later page is found", () => {
    const page = pageComposerSkillGroups(groups("user-29"), 1);
    expect(page.groups.flatMap((group) => group.items).map((item) => item.name)).toEqual([
      "user-29",
    ]);
    expect(page.page).toMatchObject({ total: 1, pageCount: 1 });
  });
});

describe("where the list comes from", () => {
  it("calls a list of advertised commands the agent's machine-wide list", () => {
    expect(
      composerSkillsListScope({
        skills: [{ path: "acp://command/notes" }],
        workspaceDiscovery: null,
      }),
    ).toBe("machine");
    expect(
      composerSkillsListScope({ skills: [{ path: "/x/SKILL.md" }], workspaceDiscovery: "machine" }),
    ).toBe("machine");
    expect(
      composerSkillsListScope({ skills: [{ path: "/x/SKILL.md" }], workspaceDiscovery: undefined }),
    ).toBe("folder");
  });
});

describe("project skills the agent skipped", () => {
  it("says so when the folder's project skills were skipped as untrusted", () => {
    expect(
      composerSkillsUntrustedNote({
        agent: "Muse",
        workspace: { projectSkillsUntrusted: true },
        provider: undefined,
      }),
    ).toBe("Muse skipped this folder's project skills because the folder is not trusted.");
  });

  it("reads the folder's own snapshot before the provider's", () => {
    expect(
      composerSkillsUntrustedNote({
        agent: "Muse",
        workspace: {},
        provider: { projectSkillsUntrusted: true },
      }),
    ).toBeNull();
    expect(
      composerSkillsUntrustedNote({
        agent: "Muse",
        workspace: undefined,
        provider: { projectSkillsUntrusted: true },
      }),
    ).toBe("Muse skipped this folder's project skills because the folder is not trusted.");
    expect(
      composerSkillsUntrustedNote({ agent: "Muse", workspace: undefined, provider: {} }),
    ).toBeNull();
  });
});
