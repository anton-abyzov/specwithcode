import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  summarizeProjectSkills,
  type ServerProvider,
  type ServerProviderSkill,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  buildProjectSkillRows,
  comparableSkillContent,
  isListableSkillPath,
  lockEntryKey,
  lockSkillId,
  parseVskillDoctorReport,
  parseVskillLock,
  readSkillFrontmatter,
  vskillContentSha,
  type VskillDoctorFinding,
  type ProviderSkillSource,
  type SkillFileFact,
  type VskillLockEntry,
  type VskillLockSource,
} from "./projectSkillsInventory.ts";
import { gatherProjectSkills, readSkillFileFacts, runVskillDoctor } from "./projectSkillsScan.ts";
import { providerSkillsForCwd } from "./ProjectSkillsService.ts";

const CWD = "/work/app";
const HOME = "/home/me";

function provider(
  id: string,
  driver: string,
  label: string,
  skills: ReadonlyArray<ServerProviderSkill>,
): ProviderSkillSource {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(driver),
    label,
    skills,
  };
}

function skill(name: string, path: string, extra: Partial<ServerProviderSkill> = {}) {
  return { name, path, enabled: true, scope: "project", ...extra } satisfies ServerProviderSkill;
}

function lockEntry(extra: Partial<VskillLockEntry> = {}): VskillLockEntry {
  return {
    version: "1.0.0",
    sha: null,
    tier: "VERIFIED",
    source: "github:owner/repo",
    installedAt: "2026-01-01T00:00:00.000Z",
    installedPath: null,
    files: ["SKILL.md"],
    pluginDir: false,
    ...extra,
  };
}

function lock(
  scope: "project" | "user",
  entries: Record<string, VskillLockEntry>,
): VskillLockSource {
  const root = scope === "project" ? CWD : `${HOME}/.agents`;
  return { path: `${root}/vskill.lock`, root, scope, entries: new Map(Object.entries(entries)) };
}

const fact = (
  realPath: string,
  content: string | null,
  extra: Partial<SkillFileFact> = {},
): SkillFileFact => ({
  realPath,
  digest: content === null ? null : vskillContentSha(content),
  ...extra,
});

const finding = (skill: string, extra: Partial<VskillDoctorFinding> = {}): VskillDoctorFinding => ({
  skill,
  kind: null,
  message: `${skill} finding`,
  agents: [],
  paths: [],
  ...extra,
});

describe("vskillContentSha", () => {
  it("matches vskill's computeSha for normalized content", () => {
    // sha256("hello\n"), the digest vskill stores for this file.
    const expected = "5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03";
    assert.strictEqual(vskillContentSha("hello\n"), expected);
    assert.strictEqual(vskillContentSha("﻿hello\r\n"), expected);
  });
});

describe("parseVskillLock", () => {
  it("reads entries and skips malformed ones", () => {
    const entries = parseVskillLock(
      JSON.stringify({
        skills: {
          anymodel: { version: "1.0.1", sha: "abc", tier: "VERIFIED", files: ["SKILL.md"] },
          broken: "nope",
          plugin: { version: "2.0.0", sha: "", pluginDir: true },
        },
      }),
    );
    assert.deepEqual([...(entries?.keys() ?? [])], ["anymodel", "plugin"]);
    assert.strictEqual(entries?.get("anymodel")?.sha, "abc");
    assert.strictEqual(entries?.get("plugin")?.sha, null);
    assert.strictEqual(entries?.get("plugin")?.pluginDir, true);
    assert.strictEqual(parseVskillLock("{"), undefined);
  });

  it("reads the agents an entry was installed for and whether its version is declared", () => {
    const entries = parseVskillLock(
      JSON.stringify({
        skills: {
          motion: { version: "1.0.0", agents: ["claude-code", 3, ""], versionDeclared: false },
          plain: { version: "2.0.0", agents: "claude-code", versionDeclared: "no" },
        },
      }),
    );
    assert.deepEqual(entries?.get("motion")?.agents, ["claude-code"]);
    assert.strictEqual(entries?.get("motion")?.versionDeclared, false);
    assert.strictEqual(entries?.get("plain")?.agents, undefined);
    assert.strictEqual(entries?.get("plain")?.versionDeclared, undefined);
  });
});

describe("lock source fields", () => {
  it("keeps the pin, source links and the lock key of each entry", () => {
    const entries = parseVskillLock(
      JSON.stringify({
        skills: {
          "social-media-posting": {
            version: "1.3.1",
            source: "github:anton-abyzov/social-media-posting-skill",
            pinnedVersion: "1.3.1",
            sourceRepoUrl: "https://github.com/anton-abyzov/social-media-posting-skill",
            sourceSkillPath: "SKILL.md",
            sourceBranch: "main",
            sourceCommitSha: "2b25fe6",
          },
          bare: { version: "1.0.0" },
        },
      }),
    );
    const posting = entries?.get("social-media-posting");
    assert.strictEqual(posting?.name, "social-media-posting");
    assert.strictEqual(posting?.pinnedVersion, "1.3.1");
    assert.strictEqual(posting?.sourceSkillPath, "SKILL.md");
    assert.strictEqual(posting?.sourceBranch, "main");
    assert.strictEqual(posting?.sourceCommitSha, "2b25fe6");
    assert.strictEqual(entries?.get("bare")?.pinnedVersion, null);
    assert.strictEqual(entries?.get("bare")?.sourceRepoUrl, null);
  });

  it("names the registry skill owner/repo/key for GitHub and marketplace sources only", () => {
    assert.strictEqual(
      lockSkillId("github:anthropics/skills", "webapp-testing"),
      "anthropics/skills/webapp-testing",
    );
    assert.strictEqual(lockSkillId("github:owner/repo.git#plugin:sw", "sw"), "owner/repo/sw");
    assert.strictEqual(lockSkillId("marketplace:owner/market#sw", "sw"), "owner/market/sw");
    assert.strictEqual(lockSkillId("local:/tmp/skill", "x"), null);
    assert.strictEqual(lockSkillId(null, "x"), null);
    assert.strictEqual(lockSkillId("github:owner/repo", "-flag"), null);
    assert.strictEqual(lockSkillId("github:own.er/repo", "x"), null);
  });

  it("puts the fields on a row's lock", () => {
    const entries = parseVskillLock(
      JSON.stringify({
        skills: {
          "webapp-testing": {
            version: "1.0.0",
            source: "github:anthropics/skills",
            pinnedVersion: "1.0.0",
          },
        },
      }),
    )!;
    const rows = buildProjectSkillRows({
      cwd: "/work",
      providers: [],
      locks: [{ path: "/work/vskill.lock", root: "/work", scope: "project", entries }],
      files: new Map(),
      doctor: [],
    });
    assert.strictEqual(rows[0]?.lock?.skillId, "anthropics/skills/webapp-testing");
    assert.strictEqual(rows[0]?.lock?.pinnedVersion, "1.0.0");
    assert.strictEqual(rows[0]?.lock?.name, "webapp-testing");
  });
});

describe("parseVskillDoctorReport", () => {
  it("reads findings with their agents and paths from several report shapes", () => {
    const report = parseVskillDoctorReport(
      JSON.stringify({
        problems: [
          { kind: "divergent", name: "deploy", message: "Two copies differ." },
          { type: "broken-link", path: "/p/.claude/skills/lint" },
          {
            code: "redundant-link",
            paths: ["/p/.agents/skills/lint/SKILL.md"],
            detail: "Redundant.",
            agents: ["cursor"],
          },
        ],
      }),
    );
    assert.deepEqual(
      report?.map((entry) => [entry.skill, entry.kind, entry.message, entry.agents, entry.paths]),
      [
        ["deploy", "divergent", "Two copies differ.", [], []],
        ["lint", "broken-link", "broken-link", [], ["/p/.claude/skills/lint"]],
        ["lint", "redundant-link", "Redundant.", ["cursor"], ["/p/.agents/skills/lint/SKILL.md"]],
      ],
    );
    assert.deepEqual(parseVskillDoctorReport("[]"), []);
    assert.strictEqual(parseVskillDoctorReport("error: unknown command 'doctor'"), undefined);
    assert.strictEqual(parseVskillDoctorReport('{"ok":true}'), undefined);
  });
});

describe("skill file helpers", () => {
  it("reads name and version from frontmatter, nested under metadata too", () => {
    assert.deepEqual(readSkillFrontmatter('---\nname: "gws"\nversion: "1.1.0"\n---\nBody'), {
      name: "gws",
      version: "1.1.0",
      declaredVersions: ["1.1.0"],
    });
    assert.deepEqual(
      readSkillFrontmatter(
        "---\nname: cold-email\nmetadata:\n  author: x\n  version: 2.2.0\n---\n",
      ),
      { name: "cold-email", version: "2.2.0", declaredVersions: ["2.2.0"] },
    );
    assert.deepEqual(readSkillFrontmatter("no frontmatter"), {
      name: null,
      version: null,
      declaredVersions: [],
    });
  });

  it("prefers metadata.version over a top-level version", () => {
    assert.deepEqual(
      readSkillFrontmatter(
        "---\nname: notes\nversion: 1.0.12\nmetadata:\n  version: 1.4.0\n---\nBody",
      ),
      { name: "notes", version: "1.4.0", declaredVersions: ["1.4.0", "1.0.12"] },
    );
  });

  it("drops a Claude-only key together with its value block", () => {
    const clean = "---\nname: notes\nversion: 1.0.12\nmetadata:\n  version: 1.4.0\n---\nbody\n";
    for (const claudeOnly of [
      "allowed-tools:\n  - Read\n  - Write\n",
      "allowed-tools: [Read, Write]\n",
      "argument-hint: >\n  a folded\n  hint\n",
      "allowed-tools:\n  - Read\n\n  - Write\nmodel: opus\n",
      "allowed-tools:\n# tools\n  - Read\n",
      // A flow collection that closes at column 0.
      "allowed-tools: [\n  Read,\n  Write\n]\n",
      "allowed-tools: {\n  a: Read\n}  # tools\nmodel: opus\n",
    ]) {
      const claude = clean.replace("version: 1.0.12\n", `version: 1.0.12\n${claudeOnly}`);
      assert.strictEqual(
        comparableSkillContent(claude, "notes"),
        comparableSkillContent(clean, "notes"),
      );
    }
    // The key as the last line before the closing marker.
    assert.strictEqual(
      comparableSkillContent(clean.replace("---\nbody", "context: fork\n---\nbody"), "notes"),
      comparableSkillContent(clean, "notes"),
    );
    // A nested key of the same name is not Claude-only.
    const nested = clean.replace("  version: 1.4.0\n", "  version: 1.4.0\n  model: opus\n");
    assert.notStrictEqual(
      comparableSkillContent(nested, "notes"),
      comparableSkillContent(clean, "notes"),
    );
    assert.include(comparableSkillContent(nested, "notes"), "  model: opus\n");
    // A `---` inside a value is not the closing marker.
    assert.strictEqual(
      comparableSkillContent(
        clean.replace("name: notes\n", "name: notes\ndescription: x---y\nmodel: opus\n"),
        "notes",
      ),
      comparableSkillContent(
        clean.replace("name: notes\n", "name: notes\ndescription: x---y\n"),
        "notes",
      ),
    );
    // Stripping twice changes nothing more.
    const once = comparableSkillContent(
      clean.replace("---\nbody", "model: opus\n---\nbody"),
      "notes",
    );
    assert.strictEqual(comparableSkillContent(once, "notes"), once);
  });

  it("compares copies the way vskill doctor does, ignoring Claude-only fields", () => {
    const shared = "---\nname: review\ndescription: Review.\n---\nBody\n";
    const claude =
      "---\nname: review\nuser-invocable: false\nallowed-tools: Read\ndescription: Review.\n---\nBody\n";
    assert.strictEqual(
      comparableSkillContent(claude, "review"),
      comparableSkillContent(shared, "review"),
    );
    assert.strictEqual(
      comparableSkillContent("---\ndescription: Review.\n---\nBody\n", "review"),
      comparableSkillContent("---\nname: review\ndescription: Review.\n---\nBody\n", "review"),
    );
    assert.notStrictEqual(
      comparableSkillContent(shared.replace("Body", "Other"), "review"),
      comparableSkillContent(shared, "review"),
    );
  });

  it("drops trash folders and plugin command files from catalogs", () => {
    assert.isTrue(isListableSkillPath("/h/.claude/skills/review/SKILL.md"));
    assert.isTrue(isListableSkillPath("/h/.codex/skills/.system/imagegen/SKILL.md"));
    assert.isTrue(isListableSkillPath("/h/.claude/plugins/cache/m/sw/3.0.0/skills/do/SKILL.md"));
    assert.isFalse(isListableSkillPath("/h/.claude/skills/.trash/1-2-x/docs/SKILL.md"));
    assert.isFalse(isListableSkillPath("/h/.agents/skills/.root-owned-social/SKILL.md"));
    assert.isFalse(
      isListableSkillPath("/h/.claude/plugins/marketplaces/o/plugins/codex/commands/setup.md"),
    );
  });
});

describe("buildProjectSkillRows", () => {
  it("carries discovery and other copies for display without changing any status", () => {
    const content = "---\nname: deploy\n---\nBody\n";
    const projectPath = `${CWD}/.agents/skills/deploy/SKILL.md`;
    const userPath = `${HOME}/.agents/skills/deploy/SKILL.md`;
    const build = (extra: Partial<ServerProviderSkill>) =>
      buildProjectSkillRows({
        cwd: CWD,
        providers: [
          provider("copilot", "acpRegistry", "GitHub Copilot", [
            skill("deploy", projectPath, extra),
          ]),
        ],
        locks: [lock("project", { deploy: lockEntry({ sha: vskillContentSha(content) }) })],
        files: new Map([[projectPath, fact(projectPath, content)]]),
        doctor: [],
      })[0]!;
    const plain = build({});
    const withCopies = build({
      discovery: "folder-scan",
      // A different file at another level: it must not make the row a duplicate or drift.
      otherCopies: [{ path: userPath, scope: "user" }],
    });
    assert.strictEqual(plain.providers[0]?.discovery, undefined);
    assert.strictEqual(plain.providers[0]?.otherCopies, undefined);
    assert.strictEqual(withCopies.providers[0]?.discovery, "folder-scan");
    assert.deepEqual(withCopies.providers[0]?.otherCopies, [{ path: userPath, scope: "user" }]);
    // Everything a status is computed from is identical.
    const { providers: _plainProviders, ...plainRest } = plain;
    const { providers: _copyProviders, ...copyRest } = withCopies;
    assert.deepEqual(copyRest, plainRest);
    assert.strictEqual(withCopies.status, "ok");
    assert.strictEqual(withCopies.attention, false);
    assert.strictEqual(withCopies.drift, "match");
    assert.strictEqual(withCopies.copies, 1);
    assert.strictEqual(withCopies.divergent, false);
    assert.deepEqual(withCopies.scopes, ["project"]);
    assert.strictEqual(withCopies.lock?.lockScope, "project");
  });

  it("does not attach a lock that names another folder, and compares only that folder's copies", () => {
    const content = "---\nname: notes\n---\nBody\n";
    const at = (folder: string) => `${CWD}/${folder}/notes/SKILL.md`;
    const build = (
      copies: ReadonlyArray<readonly [folder: string, body: string, realPath?: string]>,
      installedPath: string | null,
      lockFolders?: ReadonlyMap<string, string>,
    ) => {
      const locks = [
        lock("project", {
          notes: lockEntry({ sha: vskillContentSha(content), version: "9.9.9", installedPath }),
        }),
      ];
      return buildProjectSkillRows({
        cwd: CWD,
        providers: [
          provider(
            "copilot",
            "acpRegistry",
            "GitHub Copilot",
            copies.map(([folder]) => skill("notes", at(folder))),
          ),
        ],
        locks,
        files: new Map(
          copies.map(([folder, body, realPath]) => [
            at(folder),
            fact(realPath ?? at(folder), body),
          ]),
        ),
        doctor: [],
        ...(lockFolders ? { lockFolders } : {}),
      })[0]!;
    };
    // Same name, same content, another folder: not this lock's copy.
    const elsewhere = build([["drafts", content]], ".agents/skills/notes");
    assert.strictEqual(elsewhere.lock, null);
    assert.strictEqual(elsewhere.drift, "unlocked");
    assert.match(
      elsewhere.issues.join(" "),
      /belongs to another folder \(\.agents\/skills\/notes\)/,
    );
    // The folder the lock names, and a lock that names none, attach as before.
    assert.strictEqual(build([[".agents/skills", content]], ".agents/skills/notes").drift, "match");
    assert.strictEqual(build([["drafts", content]], null).lock?.version, "9.9.9");
    // An edited copy of the same name elsewhere is not drift of the locked copy.
    const sibling = build(
      [
        [".agents/skills", content],
        ["drafts", `${content}edited\n`],
      ],
      ".agents/skills/notes",
    );
    assert.strictEqual(sibling.drift, "match");
    // The row says which of its copies the lock is about.
    assert.deepEqual(sibling.lock?.lockedPaths, [at(".agents/skills")]);
    assert.strictEqual(build([["drafts", content]], null).lock?.lockedPaths, undefined);
    // The named folder reached through a link is still the named folder.
    const linked = build(
      [["store", content, "/real/store/notes/SKILL.md"]],
      ".agents/skills/notes",
      new Map([[lockEntryKey(`${CWD}/vskill.lock`, "notes"), "/real/store/notes"]]),
    );
    assert.strictEqual(linked.lock?.version, "9.9.9");
    assert.strictEqual(linked.drift, "match");
  });

  it("a project lock covers the copies inside its project, not a same-name copy in a parent folder", () => {
    const content = "---\nname: notes\n---\nBody\n";
    const parent = "/work/.claude/skills/notes/SKILL.md";
    const own = `${CWD}/.agents/skills/notes/SKILL.md`;
    assert.ok(!parent.startsWith(`${CWD}/`));
    const build = (paths: ReadonlyArray<string>) =>
      buildProjectSkillRows({
        cwd: CWD,
        providers: [
          provider(
            "claude",
            "claudeAgent",
            "Claude",
            paths.map((path) => skill("notes", path)),
          ),
        ],
        locks: [lock("project", { notes: lockEntry({ version: "2.0.0" }) })],
        files: new Map(paths.map((path) => [path, fact(path, content)])),
        doctor: [],
      })[0]!;
    assert.deepEqual(build([parent, own]).lock?.lockedPaths, [own]);
    // Every copy inside the project, or none of them: the lock is read as before.
    assert.strictEqual(build([own]).lock?.lockedPaths, undefined);
    assert.strictEqual(build([parent]).lock?.lockedPaths, undefined);
  });

  it("a project lock that names another folder does not hide the user lock of a user copy", () => {
    const content = "---\nname: notes\n---\nBody\n";
    const userPath = `${HOME}/.agents/skills/notes/SKILL.md`;
    const projectPath = `${CWD}/drafts/notes/SKILL.md`;
    const row = buildProjectSkillRows({
      cwd: CWD,
      providers: [
        provider("copilot", "acpRegistry", "GitHub Copilot", [
          skill("notes", projectPath),
          skill("notes", userPath, { scope: "user" }),
        ]),
      ],
      locks: [
        lock("project", {
          notes: lockEntry({ version: "9.9.9", installedPath: ".agents/skills/notes" }),
        }),
        lock("user", { notes: lockEntry({ version: "1.0.0", sha: vskillContentSha(content) }) }),
      ],
      files: new Map([
        [projectPath, fact(projectPath, content)],
        [userPath, fact(userPath, content)],
      ]),
      doctor: [],
    })[0]!;
    assert.strictEqual(row.lock?.lockScope, "user");
    assert.strictEqual(row.lock?.version, "1.0.0");
    assert.match(row.issues.join(" "), /belongs to another folder/);
  });

  it("joins providers by name, with lock info and a matching digest", () => {
    const content = "---\nname: deploy\n---\nBody\n";
    const projectPath = `${CWD}/.claude/skills/deploy/SKILL.md`;
    const sharedPath = `${CWD}/.agents/skills/deploy/SKILL.md`;
    const rows = buildProjectSkillRows({
      cwd: CWD,
      providers: [
        provider("claude", "claudeAgent", "Claude", [
          skill("deploy", projectPath, { description: "Ship it." }),
        ]),
        provider("codex", "codex", "Codex", [skill("deploy", sharedPath, { scope: "repo" })]),
      ],
      locks: [lock("project", { deploy: lockEntry({ sha: vskillContentSha(content) }) })],
      files: new Map([
        [projectPath, fact(sharedPath, content)],
        [sharedPath, fact(sharedPath, content)],
      ]),
      doctor: [],
    });
    assert.strictEqual(rows.length, 1);
    const row = rows[0]!;
    assert.strictEqual(row.status, "ok");
    assert.strictEqual(row.attention, false);
    assert.strictEqual(row.drift, "match");
    assert.strictEqual(row.copies, 1);
    assert.strictEqual(row.description, "Ship it.");
    assert.deepEqual(row.scopes, ["project", "repo"]);
    assert.deepEqual(
      row.providers.map((presence) => presence.label),
      ["Claude", "Codex"],
    );
    assert.strictEqual(row.lock?.version, "1.0.0");
    assert.strictEqual(row.lock?.lockScope, "project");
    assert.deepEqual(row.issues, []);
  });

  it("flags drift when the file no longer hashes to the locked sha, accepting short prefixes", () => {
    const original = "original\n";
    const edited = "edited\n";
    const path = `${CWD}/.claude/skills/lint/SKILL.md`;
    const build = (content: string, sha: string) =>
      buildProjectSkillRows({
        cwd: CWD,
        providers: [provider("claude", "claudeAgent", "Claude", [skill("lint", path)])],
        locks: [lock("project", { lint: lockEntry({ sha }) })],
        files: new Map([[path, fact(path, content)]]),
        doctor: [],
      })[0]!;
    const shortSha = vskillContentSha(original).slice(0, 12);
    assert.strictEqual(build(original, shortSha).drift, "match");
    const drifted = build(edited, shortSha);
    assert.strictEqual(drifted.drift, "drift");
    assert.strictEqual(drifted.status, "drift");
    assert.match(drifted.issues[0] ?? "", /changed since vskill installed it/);
  });

  it("does not flag the copy vskill rewrote at install time as drift", () => {
    // vskill locks the sha of the downloaded SKILL.md but writes it with `name:` set to the folder.
    const downloaded = "---\nname: greet-anton-abyzov\nversion: 1.0.3\n---\nHi\n";
    const written = "---\nname: greet-anton\nversion: 1.0.3\n---\nHi\n";
    const path = `${CWD}/.agents/skills/greet-anton/SKILL.md`;
    const installedAt = "2026-10-31T07:56:36.630Z";
    const build = (content: string, modifiedAtMs: number | null) =>
      buildProjectSkillRows({
        cwd: CWD,
        providers: [provider("claude", "claudeAgent", "Claude", [skill("greet-anton", path)])],
        locks: [
          lock("project", {
            "greet-anton": lockEntry({ sha: vskillContentSha(downloaded), installedAt }),
          }),
        ],
        files: new Map([[path, fact(path, content, { modifiedAtMs })]]),
        doctor: [],
      })[0]!;
    const installMs = Date.parse(installedAt);
    const fresh = build(written, installMs - 191);
    assert.strictEqual(fresh.drift, "match");
    assert.strictEqual(fresh.status, "ok");
    assert.deepEqual(fresh.issues, []);
    // Edited after the install, or with no write time to go on: drift.
    assert.strictEqual(
      build("---\nname: greet-anton\n---\nBye\n", installMs + 60_000).drift,
      "drift",
    );
    assert.strictEqual(build(written, null).drift, "drift");
  });

  it("flags a copy written at install time whose version is not the lock's", () => {
    const downloaded = "---\nname: playbook\nversion: 1.0.3\n---\nHi\n";
    const written = "---\nname: playbook\nversion: 1.1.1\n---\nHi again\n";
    const path = `${CWD}/.agents/skills/playbook/SKILL.md`;
    const installedAt = "2026-11-05T23:28:42.666Z";
    const build = (fileVersion: string | null) =>
      buildProjectSkillRows({
        cwd: CWD,
        providers: [provider("claude", "claudeAgent", "Claude", [skill("playbook", path)])],
        locks: [
          lock("project", {
            playbook: lockEntry({
              version: "1.0.3",
              sha: vskillContentSha(downloaded),
              installedAt,
            }),
          }),
        ],
        files: new Map([
          [path, fact(path, written, { modifiedAtMs: Date.parse(installedAt), fileVersion })],
        ]),
        doctor: [],
      })[0]!;
    const mismatch = build("1.1.1");
    assert.strictEqual(mismatch.drift, "drift");
    assert.strictEqual(mismatch.status, "drift");
    assert.include(mismatch.issues, "The lock records 1.0.3, the file says 1.1.1.");
    // The same version, or none in the file, is still the copy vskill wrote.
    assert.strictEqual(build("1.0.3").drift, "match");
    assert.strictEqual(build(null).drift, "match");
  });

  it("agrees with a lock that records the top-level version of a file with both keys", () => {
    const downloaded = "---\nname: notes\nversion: 1.0.12\nmetadata:\n  version: 1.4.0\n---\nHi\n";
    const path = `${CWD}/.agents/skills/notes/SKILL.md`;
    const installedAt = "2026-11-05T23:28:42.666Z";
    const build = (written: string) => {
      const frontmatter = readSkillFrontmatter(written);
      return buildProjectSkillRows({
        cwd: CWD,
        providers: [provider("claude", "claudeAgent", "Claude", [skill("notes", path)])],
        locks: [
          lock("project", {
            notes: lockEntry({
              version: "1.0.13",
              sha: vskillContentSha(downloaded),
              installedAt,
            }),
          }),
        ],
        files: new Map([
          [
            path,
            fact(path, written, {
              modifiedAtMs: Date.parse(installedAt),
              fileVersion: frontmatter.version,
              declaredVersions: frontmatter.declaredVersions,
            }),
          ],
        ]),
        doctor: [],
      })[0]!;
    };
    // vskill synced the top-level key to the version it locked.
    const synced = build(
      "---\nname: notes\nversion: 1.0.13\nmetadata:\n  version: 1.4.0\n---\nHi\n",
    );
    assert.strictEqual(synced.drift, "match");
    assert.deepEqual(synced.issues, []);
    const other = build("---\nname: notes\nversion: 1.0.9\nmetadata:\n  version: 1.4.0\n---\nHi\n");
    assert.strictEqual(other.drift, "drift");
    assert.include(other.issues, "The lock records 1.0.13, the file says 1.4.0.");
  });

  it("marks a skill installed for Claude Code only that no other agent loads", () => {
    const path = `${HOME}/.claude/skills/motion/SKILL.md`;
    const build = (
      scope: "project" | "user",
      agents: ReadonlyArray<string> | undefined,
      sharedByLink = false,
    ) =>
      buildProjectSkillRows({
        cwd: CWD,
        providers: [
          provider("claude", "claudeAgent", "Claude", [skill("motion", path, { scope: "user" })]),
          // `~/.claude/skills` linked to `~/.agents/skills`: Codex loads the same file.
          ...(sharedByLink
            ? [
                provider("codex", "codex", "Codex", [
                  skill("motion", `${HOME}/.agents/skills/motion/SKILL.md`, { scope: "user" }),
                ]),
              ]
            : []),
        ],
        locks: [lock(scope, { motion: lockEntry(agents ? { agents } : {}) })],
        files: new Map([
          [path, fact(path, "x")],
          [`${HOME}/.agents/skills/motion/SKILL.md`, fact(path, "x")],
        ]),
        doctor: [],
      })[0]!.issues;
    const issue = "Installed for Claude Code only. Codex, Copilot and Gemini do not have it.";
    assert.include(build("user", ["claude-code"]), issue);
    assert.include(build("project", ["claude-code"]), issue);
    assert.notInclude(build("user", ["claude-code"], true), issue);
    assert.notInclude(build("user", ["claude-code", "codex"]), issue);
    assert.notInclude(build("user", []), issue);
    assert.notInclude(build("user", undefined), issue);
  });

  it("says when the lock's version is a placeholder for an undeclared one", () => {
    const path = `${CWD}/.claude/skills/kit/SKILL.md`;
    const build = (versionDeclared: boolean | undefined) =>
      buildProjectSkillRows({
        cwd: CWD,
        providers: [provider("claude", "claudeAgent", "Claude", [skill("kit", path)])],
        locks: [
          lock("project", {
            kit: lockEntry(versionDeclared === undefined ? {} : { versionDeclared }),
          }),
        ],
        files: new Map([[path, fact(path, "x")]]),
        doctor: [],
      })[0]!;
    const undeclared = build(false);
    assert.strictEqual(undeclared.lock?.versionDeclared, false);
    assert.strictEqual(undeclared.lock?.version, "1.0.0");
    assert.include(
      undeclared.issues,
      "The skill does not declare a version. The lock's 1.0.0 is a placeholder.",
    );
    assert.strictEqual(undeclared.attention, false);
    for (const declared of [true, undefined]) {
      const row = build(declared);
      assert.strictEqual(row.lock?.versionDeclared, undefined);
      assert.deepEqual(row.issues, []);
    }
  });

  it("reports unknown drift for empty shas and multi-file or plugin entries", () => {
    const path = `${CWD}/.claude/skills/kit/SKILL.md`;
    const build = (entry: VskillLockEntry) =>
      buildProjectSkillRows({
        cwd: CWD,
        providers: [provider("claude", "claudeAgent", "Claude", [skill("kit", path)])],
        locks: [lock("project", { kit: entry })],
        files: new Map([[path, fact(path, "x")]]),
        doctor: [],
      })[0]!.drift;
    assert.strictEqual(build(lockEntry({ sha: null })), "unknown");
    assert.strictEqual(
      build(lockEntry({ sha: "a".repeat(64), files: ["SKILL.md", "refs/a.md"] })),
      "unknown",
    );
    assert.strictEqual(build(lockEntry({ sha: "a".repeat(64), pluginDir: true })), "unknown");
  });

  it("marks divergent copies as duplicate and identical copies as ok", () => {
    const user = `${HOME}/.claude/skills/review/SKILL.md`;
    const shared = `${HOME}/.agents/skills/review/SKILL.md`;
    const build = (userContent: string) =>
      buildProjectSkillRows({
        cwd: CWD,
        providers: [
          provider("claude", "claudeAgent", "Claude", [skill("review", user, { scope: "user" })]),
          provider("codex", "codex", "Codex", [skill("review", shared, { scope: "user" })]),
        ],
        locks: [],
        files: new Map([
          [user, fact(user, userContent)],
          [shared, fact(shared, "same\n")],
        ]),
        doctor: [],
      })[0]!;
    const divergent = build("other\n");
    assert.strictEqual(divergent.status, "duplicate");
    assert.strictEqual(divergent.divergent, true);
    assert.strictEqual(divergent.copies, 2);
    assert.strictEqual(divergent.drift, "unlocked");
    const identical = build("same\n");
    assert.strictEqual(identical.status, "ok");
    assert.strictEqual(identical.divergent, false);
    assert.match(identical.issues[0] ?? "", /2 identical copies/);
  });

  it("adds rows for locked skills nobody loads, keyed by folder name", () => {
    const path = `${CWD}/.claude/skills/sw-do/SKILL.md`;
    const rows = buildProjectSkillRows({
      cwd: CWD,
      providers: [provider("claude", "claudeAgent", "Claude", [skill("sw:do", path)])],
      locks: [
        lock("project", {
          "sw-do": lockEntry(),
          ghost: lockEntry(),
          // A plugin install: its skills load namespaced, never under this key.
          frontend: lockEntry({ pluginDir: true, sha: "" }),
        }),
        lock("user", { ghost: lockEntry({ version: "9.0.0" }) }),
      ],
      files: new Map([[path, fact(path, "x")]]),
      doctor: [],
    });
    assert.deepEqual(
      rows.map((row) => [row.name, row.status, row.lock?.version ?? null]),
      [
        ["ghost", "missing", "1.0.0"],
        ["sw:do", "ok", "1.0.0"],
      ],
    );
    assert.strictEqual(rows[0]!.copies, 0);
    assert.strictEqual(rows[0]!.path, null);
  });

  it("never attaches a lock to a skill built into the agent", () => {
    const synced = `${HOME}/.claude/skills/synced/a_b/pdf/SKILL.md`;
    const system = `${HOME}/.codex/skills/.system/plan/SKILL.md`;
    const rows = buildProjectSkillRows({
      cwd: CWD,
      providers: [
        provider("claude", "claudeAgent", "Claude", [
          skill("anthropic-skills:pdf", synced, { scope: "claude.ai" }),
        ]),
        provider("codex", "codex", "Codex", [skill("plan", system, { scope: "system" })]),
      ],
      // Unrelated packages a person installed under the same folder names.
      locks: [lock("user", { pdf: lockEntry(), plan: lockEntry({ version: "2.0.0" }) })],
      files: new Map([
        [synced, fact(synced, "x")],
        [system, fact(system, "y")],
      ]),
      doctor: [],
    });
    assert.deepEqual(
      rows.map((row) => [row.name, row.lock?.version ?? null, row.providers.length]),
      [
        ["anthropic-skills:pdf", null, 1],
        ["pdf", "1.0.0", 0],
        // The system skill keeps its row; the same-named package's lock is not its lock.
        ["plan", null, 1],
      ],
    );
  });

  it("attaches a plugin install's lock to its namespaced skills", () => {
    const pluginSkill = `${HOME}/.claude/plugins/cache/mkt/frontend/1.0.0/skills/build/SKILL.md`;
    const ownLocked = `${HOME}/.claude/plugins/cache/mkt/frontend/1.0.0/skills/lint/SKILL.md`;
    const otherSkill = `${HOME}/.claude/plugins/cache/mkt/other/1.0.0/skills/build/SKILL.md`;
    const rows = buildProjectSkillRows({
      cwd: CWD,
      providers: [
        provider("claude", "claudeAgent", "Claude", [
          skill("frontend:build", pluginSkill, { scope: "plugin" }),
          skill("frontend:lint", ownLocked, { scope: "plugin" }),
          skill("other:build", otherSkill, { scope: "plugin" }),
        ]),
      ],
      locks: [
        lock("user", {
          frontend: lockEntry({ pluginDir: true, version: "2.0.0", sha: "" }),
          // A standalone skill that shares a plugin skill's folder name is a
          // different skill: it keeps its own row and never claims `frontend:lint`.
          lint: lockEntry({ version: "3.0.0" }),
          // Not a plugin install, so it never claims `other:*` skills.
          other: lockEntry({ version: "4.0.0" }),
        }),
      ],
      files: new Map([
        [pluginSkill, fact(pluginSkill, "x")],
        [ownLocked, fact(ownLocked, "y")],
        [otherSkill, fact(otherSkill, "z")],
      ]),
      doctor: [],
    });
    assert.deepEqual(
      rows.map((row) => [row.name, row.status, row.drift, row.lock?.version ?? null]),
      [
        ["frontend:build", "ok", "unknown", "2.0.0"],
        ["frontend:lint", "ok", "unknown", "2.0.0"],
        ["lint", "missing", "unknown", "3.0.0"],
        ["other", "missing", "unknown", "4.0.0"],
        ["other:build", "ok", "unlocked", null],
      ],
    );
  });

  it("prefers the user lock for a skill that only loads from the user scope", () => {
    const path = `${HOME}/.agents/skills/gws/SKILL.md`;
    const row = buildProjectSkillRows({
      cwd: CWD,
      providers: [provider("codex", "codex", "Codex", [skill("gws", path, { scope: "user" })])],
      locks: [
        lock("project", { gws: lockEntry({ version: "1.0.0" }) }),
        lock("user", { gws: lockEntry({ version: "2.0.0" }) }),
      ],
      files: new Map([[path, fact(path, "x")]]),
      doctor: [],
    })[0]!;
    assert.strictEqual(row.lock?.version, "2.0.0");
    assert.strictEqual(row.lock?.lockScope, "user");
  });

  it("reports disabled skills and doctor findings", () => {
    const path = `${CWD}/.claude/skills/old/SKILL.md`;
    const shared = `${CWD}/.agents/skills/old/SKILL.md`;
    const rows = buildProjectSkillRows({
      cwd: CWD,
      providers: [
        provider("claude", "claudeAgent", "Claude", [skill("old", path, { enabled: false })]),
        provider("codex", "codex", "Codex", [
          skill("old", shared, { enabled: false }),
          skill("fine", `${CWD}/.agents/skills/fine/SKILL.md`),
        ]),
      ],
      locks: [],
      files: new Map(),
      doctor: [finding("fine", { message: "Description is too long." })],
    });
    const [fine, old] = rows;
    assert.strictEqual(old?.status, "disabled");
    assert.strictEqual(old?.attention, true);
    assert.strictEqual(fine?.status, "ok");
    assert.strictEqual(fine?.attention, true);
    assert.deepEqual(fine?.doctor, ["Description is too long."]);
    assert.strictEqual(summarizeProjectSkills(rows), "2 skills, 2 need attention");
    assert.strictEqual(summarizeProjectSkills([]), "0 skills, all ok");
  });

  it("joins presences of one file before names, keeping other names as aliases", () => {
    const store = `${HOME}/.agents/skills/apify-data-gathering/SKILL.md`;
    const claudeLink = `${HOME}/.claude/skills/apify-data-gathering/SKILL.md`;
    const content = "---\nname: marketing/apify-data-gathering\n---\nBody\n";
    const rows = buildProjectSkillRows({
      cwd: CWD,
      providers: [
        provider("claude", "claudeAgent", "Claude", [
          skill("apify-data-gathering", claudeLink, { scope: "user" }),
        ]),
        provider("codex", "codex", "Codex", [
          skill("marketing/apify-data-gathering", store, { scope: "user" }),
        ]),
        provider("grok", "grok", "Grok", [
          skill("marketing-apify-data-gathering", store, { scope: "user" }),
        ]),
      ],
      locks: [lock("user", { "apify-data-gathering": lockEntry() })],
      files: new Map([
        [claudeLink, fact(store, content, { frontmatterName: "marketing/apify-data-gathering" })],
        [store, fact(store, content, { frontmatterName: "marketing/apify-data-gathering" })],
      ]),
      doctor: [],
    });
    assert.deepEqual(
      rows.map((row) => row.name),
      ["apify-data-gathering"],
    );
    assert.deepEqual(rows[0]!.aliases, [
      "marketing-apify-data-gathering",
      "marketing/apify-data-gathering",
    ]);
    assert.strictEqual(rows[0]!.copies, 1);
    assert.strictEqual(rows[0]!.lock?.version, "1.0.0");
    assert.deepEqual(
      rows[0]!.providers.map((presence) => [presence.label, presence.name ?? null]),
      [
        ["Claude", null],
        ["Codex", "marketing/apify-data-gathering"],
        ["Grok", "marketing-apify-data-gathering"],
      ],
    );
  });

  it("joins a plugin skill listed bare by one agent and reports version skew", () => {
    const claudeCopy = `${HOME}/.claude/plugins/cache/specweave/sw/3.0.23/skills/do/SKILL.md`;
    const codexCopy = `${HOME}/.codex/plugins/cache/specweave/sw/3.0.20/skills/do/SKILL.md`;
    const rows = buildProjectSkillRows({
      cwd: CWD,
      providers: [
        provider("claude", "claudeAgent", "Claude", [
          skill("sw:do", claudeCopy, { scope: "plugin" }),
        ]),
        provider("grok", "grok", "Grok", [skill("do", claudeCopy, { scope: "plugin" })]),
        provider("codex", "codex", "Codex", [skill("sw:do", codexCopy, { scope: "user" })]),
      ],
      locks: [],
      files: new Map([
        [claudeCopy, fact(claudeCopy, "new\n", { fileVersion: "3.0.0", pluginVersion: "3.0.23" })],
        [codexCopy, fact(codexCopy, "old\n", { fileVersion: "3.0.0", pluginVersion: "3.0.20" })],
      ]),
      doctor: [],
    });
    assert.strictEqual(rows.length, 1);
    const row = rows[0]!;
    assert.strictEqual(row.name, "sw:do");
    assert.deepEqual(row.aliases, ["do"]);
    assert.strictEqual(row.status, "duplicate");
    assert.strictEqual(row.copies, 2);
    assert.match(row.issues[0] ?? "", /Claude, Grok 3\.0\.23; Codex 3\.0\.20/);
    assert.deepEqual(
      row.providers.map((presence) => [presence.label, presence.pluginVersion]),
      [
        ["Claude", "3.0.23"],
        ["Codex", "3.0.20"],
        ["Grok", "3.0.23"],
      ],
    );
  });

  it("treats copies that differ only in Claude-only frontmatter as identical", () => {
    const claudeCopy = `${HOME}/.claude/skills/review/SKILL.md`;
    const shared = `${HOME}/.agents/skills/review/SKILL.md`;
    const row = buildProjectSkillRows({
      cwd: CWD,
      providers: [
        provider("claude", "claudeAgent", "Claude", [
          skill("review", claudeCopy, { scope: "user" }),
        ]),
        provider("codex", "codex", "Codex", [skill("review", shared, { scope: "user" })]),
      ],
      locks: [],
      files: new Map([
        [claudeCopy, fact(claudeCopy, "claude\n", { comparableDigest: "same" })],
        [shared, fact(shared, "shared\n", { comparableDigest: "same" })],
      ]),
      doctor: [],
    })[0]!;
    assert.strictEqual(row.status, "ok");
    assert.strictEqual(row.divergent, false);
    assert.strictEqual(row.attention, false);
    assert.match(row.issues[0] ?? "", /2 identical copies/);
  });

  it("counts doctor findings only for agents and folders in the snapshot", () => {
    const claudeCopy = `${HOME}/.claude/skills/media/SKILL.md`;
    const shared = `${HOME}/.agents/skills/media/SKILL.md`;
    const build = (doctor: ReadonlyArray<VskillDoctorFinding>) =>
      buildProjectSkillRows({
        cwd: CWD,
        providers: [
          provider("claude", "claudeAgent", "Claude", [
            skill("media", claudeCopy, { scope: "user" }),
          ]),
          provider("grok", "grok", "Grok", [skill("media", shared, { scope: "user" })]),
        ],
        locks: [],
        files: new Map([
          [claudeCopy, fact(shared, "x")],
          [shared, fact(shared, "x")],
        ]),
        doctor,
      })[0]!;
    const other = build([
      finding("media", {
        kind: "redundant-link",
        agents: ["cursor"],
        paths: [`${HOME}/.cursor/skills/media`],
      }),
      finding("media", { kind: "redundant-link", agents: ["gemini-cli"] }),
      finding("media", { kind: "identical-copy", paths: [`${HOME}/.copilot/skills/media`] }),
    ]);
    assert.strictEqual(other.attention, false);
    assert.deepEqual(other.doctor, []);
    const own = build([
      finding("media", { message: "claude link", agents: ["claude-code"] }),
      finding("media", { message: "own folder", paths: [`${HOME}/.agents/skills/media`] }),
      finding("media", { message: "no detail" }),
    ]);
    assert.strictEqual(own.attention, true);
    assert.deepEqual(own.doctor, ["claude link", "own folder", "no detail"]);
  });

  it("shows doctor's identical-copy finding in place of the app's own", () => {
    const claudeCopy = `${HOME}/.claude/skills/media/SKILL.md`;
    const shared = `${HOME}/.agents/skills/media/SKILL.md`;
    const row = buildProjectSkillRows({
      cwd: CWD,
      providers: [
        provider("claude", "claudeAgent", "Claude", [
          skill("media", claudeCopy, { scope: "user" }),
        ]),
        provider("codex", "codex", "Codex", [skill("media", shared, { scope: "user" })]),
      ],
      locks: [],
      files: new Map([
        [claudeCopy, fact(claudeCopy, "x")],
        [shared, fact(shared, "x")],
      ]),
      doctor: [
        finding("media", {
          kind: "identical-copy",
          message: "2 byte-identical copies, keep the shared one",
          paths: [`${HOME}/.claude/skills/media`, `${HOME}/.agents/skills/media`],
        }),
      ],
    })[0]!;
    assert.strictEqual(row.status, "ok");
    assert.strictEqual(row.attention, true);
    assert.deepEqual(row.issues, ["2 byte-identical copies, keep the shared one"]);
  });

  it("defers lock-only rows on a partial read even if the disk check found nothing", () => {
    const input = {
      cwd: CWD,
      providers: [provider("codex", "codex", "Codex", [])],
      locks: [lock("user", { gone: lockEntry() })],
      files: new Map(),
      doctor: [],
      lockOnDisk: new Set<string>(),
    };
    assert.deepEqual(buildProjectSkillRows({ ...input, readIncomplete: true }), []);
    assert.deepEqual(
      buildProjectSkillRows({
        ...input,
        providers: input.providers.map((source) => ({ ...source, scanIncomplete: true })),
      }),
      [],
    );
    assert.strictEqual(buildProjectSkillRows(input)[0]?.status, "missing");
  });

  it("marks lock entries with nothing on disk as stale, without attention", () => {
    const userLock = lock("user", {
      gone: lockEntry(),
      parked: lockEntry(),
    });
    const rows = buildProjectSkillRows({
      cwd: CWD,
      providers: [],
      locks: [userLock],
      files: new Map(),
      doctor: [finding("gone", { kind: "lock-missing", message: "nothing on disk" })],
      lockOnDisk: new Set([lockEntryKey(userLock.path, "parked")]),
    });
    const [gone, parked] = rows;
    assert.strictEqual(gone?.status, "missing");
    assert.strictEqual(gone?.staleLock, true);
    assert.strictEqual(gone?.attention, false);
    assert.match(gone?.issues[0] ?? "", /Stale lock entry/);
    assert.strictEqual(parked?.staleLock, undefined);
    assert.strictEqual(parked?.attention, true);
  });

  it("keeps skills an agent hides from its slash menu enabled", () => {
    const path = `${HOME}/.grok/bundled/skills/pdf/SKILL.md`;
    const row = buildProjectSkillRows({
      cwd: CWD,
      providers: [
        provider("grok", "grok", "Grok", [
          skill("pdf", path, { scope: "bundled", userInvocable: false }),
        ]),
      ],
      locks: [],
      files: new Map(),
      doctor: [],
    })[0]!;
    assert.strictEqual(row.status, "ok");
    assert.strictEqual(row.attention, false);
    assert.strictEqual(row.providers[0]?.userInvocable, false);
  });
});

describe("providerSkillsForCwd", () => {
  const base = {
    instanceId: ProviderInstanceId.make("claude"),
    driver: ProviderDriverKind.make("claudeAgent"),
    status: "ready",
    skills: [skill("machine", "/m/SKILL.md")],
  } as unknown as ServerProvider;

  it("uses the folder snapshot and falls back to the machine list", () => {
    const withWorkspace = {
      ...base,
      workspaceSnapshots: [
        {
          cwd: CWD,
          checkedAt: "2026-01-01T00:00:00.000Z",
          slashCommands: [],
          skills: [skill("local", "/l/SKILL.md")],
        },
      ],
    } as ServerProvider;
    const scanned = providerSkillsForCwd(withWorkspace, CWD, "done");
    assert.deepEqual(
      scanned.source.skills.map((entry) => entry.name),
      ["local"],
    );
    assert.strictEqual(scanned.state.state, "ok");
    assert.strictEqual(scanned.state.label, "Claude");
    assert.strictEqual(providerSkillsForCwd(withWorkspace, CWD, "timeout").state.state, "cached");
    const machine = providerSkillsForCwd(base, CWD, "done");
    assert.strictEqual(machine.state.state, "unsupported");
    assert.deepEqual(
      machine.source.skills.map((entry) => entry.name),
      ["machine"],
    );
    const timedOut = providerSkillsForCwd(base, CWD, "timeout");
    assert.strictEqual(timedOut.state.state, "timeout");
    assert.strictEqual(timedOut.state.skills, 0);
  });
});

it.layer(NodeServices.layer)("gatherProjectSkills", (it) => {
  it.effect("reads project and user locks, resolves links and digests files", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const temp = yield* fs.makeTempDirectoryScoped({ prefix: "studio-project-skills-" });
      const home = path.join(temp, "home");
      const project = path.join(temp, "project");
      const store = path.join(home, ".agents", "skills", "review");
      const content = "---\nname: review\n---\nReview.\n";
      yield* fs.makeDirectory(store, { recursive: true });
      yield* fs.writeFileString(path.join(store, "SKILL.md"), content);
      yield* fs.makeDirectory(path.join(home, ".claude", "skills"), { recursive: true });
      yield* fs.symlink(store, path.join(home, ".claude", "skills", "review"));
      const local = path.join(project, ".claude", "skills", "deploy");
      yield* fs.makeDirectory(local, { recursive: true });
      yield* fs.writeFileString(path.join(local, "SKILL.md"), "edited locally\n");
      yield* fs.writeFileString(
        path.join(project, "vskill.lock"),
        JSON.stringify({
          skills: { deploy: { version: "1.2.0", sha: vskillContentSha("as installed\n") } },
        }),
      );
      yield* fs.writeFileString(
        path.join(home, ".agents", "vskill.lock"),
        JSON.stringify({
          skills: { review: { version: "3.0.0", sha: vskillContentSha(content) } },
        }),
      );
      const linked = path.join(home, ".claude", "skills", "review", "SKILL.md");
      const shared = path.join(store, "SKILL.md");

      const facts = yield* readSkillFileFacts([linked, linked, shared]);
      assert.strictEqual(facts.size, 2);
      assert.strictEqual(facts.get(linked)?.realPath, yield* fs.realPath(shared));

      const snapshot = yield* gatherProjectSkills({
        cwd: project,
        homeDir: home,
        doctor: false,
        providers: [
          provider("claude", "claudeAgent", "Claude", [
            skill("deploy", path.join(local, "SKILL.md")),
            skill("review", linked, { scope: "user" }),
          ]),
          provider("codex", "codex", "Codex", [skill("review", shared, { scope: "user" })]),
        ],
        providerStates: [],
      });
      assert.strictEqual(snapshot.doctor, "unavailable");
      assert.deepEqual(
        snapshot.locks.map((entry) => [entry.scope, entry.skills]),
        [
          ["project", 1],
          ["user", 1],
        ],
      );
      assert.deepEqual(
        snapshot.rows.map((row) => [
          row.name,
          row.status,
          row.drift,
          row.copies,
          row.lock?.version,
        ]),
        [
          ["deploy", "drift", "drift", 1, "1.2.0"],
          ["review", "ok", "match", 1, "3.0.0"],
        ],
      );
    }),
  );
});

it.layer(NodeServices.layer)("gatherProjectSkills versions and catalogs", (it) => {
  it.effect("reads file and plugin versions, drops trash, marks stale lock entries", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const temp = yield* fs.makeTempDirectoryScoped({ prefix: "studio-project-skills-v-" });
      const home = path.join(temp, "home");
      const project = path.join(temp, "project");
      yield* fs.makeDirectory(project, { recursive: true });
      const plugin = path.join(home, ".claude", "plugins", "cache", "specweave", "sw", "3.0.23");
      const pluginSkill = path.join(plugin, "skills", "do", "SKILL.md");
      yield* fs.makeDirectory(path.dirname(pluginSkill), { recursive: true });
      yield* fs.makeDirectory(path.join(plugin, ".claude-plugin"), { recursive: true });
      yield* fs.writeFileString(pluginSkill, "---\ndescription: Do.\nversion: 3.0.0\n---\nDo.\n");
      yield* fs.writeFileString(
        path.join(plugin, ".claude-plugin", "plugin.json"),
        JSON.stringify({ name: "sw", version: "3.0.23" }),
      );
      const trashed = path.join(home, ".claude", "skills", ".trash", "1-x", "docs", "SKILL.md");
      const parked = path.join(home, ".agents", "skills", "parked");
      yield* fs.makeDirectory(parked, { recursive: true });
      yield* fs.writeFileString(
        path.join(home, ".agents", "vskill.lock"),
        JSON.stringify({ skills: { gone: { version: "1.0.0" }, parked: { version: "1.0.0" } } }),
      );

      const state = {
        instanceId: ProviderInstanceId.make("grok"),
        driver: ProviderDriverKind.make("grok"),
        label: "Grok",
        skills: 0,
      };
      for (const providerStates of [
        [],
        [{ ...state, state: "unsupported" as const }],
        [{ ...state, state: "ok" as const, discovery: "folder-scan" as const }],
      ]) {
        const partial = yield* gatherProjectSkills({
          cwd: project,
          homeDir: home,
          doctor: false,
          providers: [],
          providerStates,
        });
        assert.deepEqual(partial.rows, []);
        assert.strictEqual(partial.locks[0]?.skills, 2);
      }
      const snapshot = yield* gatherProjectSkills({
        cwd: project,
        homeDir: home,
        doctor: false,
        providers: [
          provider("claude", "claudeAgent", "Claude", [
            skill("sw:do", pluginSkill, {
              scope: "plugin",
              otherCopies: [{ path: trashed, scope: "user" }],
            }),
          ]),
          provider("grok", "grok", "Grok", [
            skill("do", pluginSkill, { scope: "plugin" }),
            skill("docs", trashed, { scope: "user" }),
          ]),
        ],
        providerStates: [
          {
            instanceId: ProviderInstanceId.make("grok"),
            driver: ProviderDriverKind.make("grok"),
            label: "Grok",
            state: "ok",
            skills: 2,
          },
        ],
      });
      assert.deepEqual(
        snapshot.rows.map((row) => [row.name, row.status, row.attention, row.staleLock ?? false]),
        [
          ["gone", "missing", false, true],
          ["parked", "missing", true, false],
          ["sw:do", "ok", false, false],
        ],
      );
      const swDo = snapshot.rows.find((row) => row.name === "sw:do")!;
      assert.deepEqual(swDo.aliases, ["do"]);
      assert.isTrue(swDo.providers.every((p) => !p.otherCopies?.length));
      assert.deepEqual(
        swDo.providers.map((presence) => [presence.fileVersion, presence.pluginVersion]),
        [
          ["3.0.0", "3.0.23"],
          ["3.0.0", "3.0.23"],
        ],
      );
      assert.strictEqual(snapshot.providers[0]?.skills, 1);
    }),
  );
});

it.layer(NodeServices.layer)("gatherProjectSkills counts for a scanned agent", (it) => {
  it.effect("counts the files the folder scan found, not the agent's machine-wide list", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const temp = yield* fs.makeTempDirectoryScoped({ prefix: "studio-project-skills-c-" });
      const project = path.join(temp, "project");
      const file = path.join(project, ".agents", "skills", "notes", "SKILL.md");
      yield* fs.makeDirectory(path.dirname(file), { recursive: true });
      yield* fs.writeFileString(file, "---\nname: notes\ndescription: Notes.\n---\nNotes.\n");
      const state = (id: string, extra: Record<string, unknown>) => ({
        instanceId: ProviderInstanceId.make(id),
        driver: ProviderDriverKind.make("acpRegistry"),
        label: id,
        state: "unsupported" as const,
        skills: 9,
        ...extra,
      });
      const snapshot = yield* gatherProjectSkills({
        cwd: project,
        homeDir: path.join(temp, "home"),
        doctor: false,
        providers: [
          provider("scanned", "acpRegistry", "scanned", [skill("notes", file)]),
          provider("listed", "acpRegistry", "listed", [skill("notes", file)]),
        ],
        providerStates: [state("scanned", { discovery: "folder-scan" }), state("listed", {})],
      });
      assert.deepEqual(
        snapshot.providers.map((entry) => [entry.instanceId, entry.skills]),
        [
          ["scanned", 1],
          ["listed", 9],
        ],
      );
    }),
  );
});

it.layer(NodeServices.layer)("runVskillDoctor", (it) => {
  const isWindows = process.platform === "win32";
  // Windows finds the fake through PATHEXT, so it is a batch file there.
  const withFakeVskill = (script: { readonly posix: string; readonly windows: string }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const bin = yield* fs.makeTempDirectoryScoped({ prefix: "studio-fake-vskill-" });
      const executable = path.join(bin, isWindows ? "vskill.cmd" : "vskill");
      yield* fs.writeFileString(
        executable,
        isWindows ? `@echo off\r\n${script.windows}\r\n` : `#!/bin/sh\n${script.posix}\n`,
      );
      yield* fs.chmod(executable, 0o755);
      return yield* runVskillDoctor({
        cwd: bin,
        environment: {
          ...process.env,
          PATH: isWindows
            ? [bin, process.env.SystemRoot ? path.join(process.env.SystemRoot, "System32") : ""]
                .filter(Boolean)
                .join(";")
            : `${bin}:/usr/bin:/bin`,
        },
      });
    });

  it.effect("parses a doctor report", () =>
    Effect.gen(function* () {
      const result = yield* withFakeVskill({
        posix: `echo '{"problems":[{"name":"deploy","message":"Broken link."}]}'; exit 1`,
        windows: `echo {"problems":[{"name":"deploy","message":"Broken link."}]}\r\nexit /b 1`,
      });
      assert.strictEqual(result.state, "ok");
      assert.deepEqual(
        result.state === "ok" ? result.findings.map((entry) => [entry.skill, entry.message]) : null,
        [["deploy", "Broken link."]],
      );
    }),
  );

  it.effect("treats a vskill without doctor as unavailable", () =>
    Effect.gen(function* () {
      const result = yield* withFakeVskill({
        posix: `echo "error: unknown command 'doctor'" >&2; exit 1`,
        windows: `echo error: unknown command 'doctor' 1>&2\r\nexit /b 1`,
      });
      assert.strictEqual(result.state, "unavailable");
    }),
  );

  it.effect("treats a missing vskill as unavailable", () =>
    Effect.gen(function* () {
      const result = yield* runVskillDoctor({
        cwd: process.cwd(),
        environment: { ...process.env, PATH: "/nonexistent-studio-bin" },
      });
      assert.strictEqual(result.state, "unavailable");
    }),
  );
});
