import { assert, describe, it } from "@effect/vitest";

import { durationMs, durationText, parseManifest, printManifest } from "./manifest.ts";

const location = {
  root: "/work/shop",
  resolve: (root: string, folder: string) =>
    folder.startsWith("/") ? folder : folder === "." ? root : `${root}/${folder}`,
};

const read = (text: string) => parseManifest(text, location);

const issuesOf = (text: string) => {
  const result = read(text);
  assert.isFalse(result.ok, "expected the manifest to be refused");
  return result.ok ? [] : result.issues.map((issue) => `${issue.path}: ${issue.message}`);
};

const FULL = `
version: 1
target:
  environmentId: env-1
tracks:
  daily:
    - codex/gpt-6.2
    - model: claudeAgent/claude-sonnet-5-5
      ultracode: true
      options:
        reasoningEffort: high
  review: []
skills:
  installScope: user
teamRules: .specwithcode/team-rules.json
projects:
  - name: Shop
    folder: .
    worktrees: true
    tracks:
      complex: [gemini/gemini-4-neon]
    routines:
      - name: Disk watch
        prompt: Check the disk
        every: 30m
        check:
          command: df -h
          stopAfterPass: true
      - name: Standup
        prompt: Summarise yesterday
        at: "09:30"
        weekdays: [fri, mon]
        enabled: false
        model: codex/gpt-6.2
        deletionProtection: false
      - name: Invoices
        prompt: File the invoices
        at: "07:00"
        monthly: 1
        brief:
          inputs:
            - label: Receipts
              location: ~/receipts
          output: ~/books
          prepareOnly: true
      - name: PR review
        prompt: Review {{body.pull_request.html_url}}
        webhook:
          signature:
            header: x-hub-signature-256
            prefix: sha256=
            secretRef: env:GITHUB_WEBHOOK_SECRET
            secretVersion: 2
          github:
            repositories: [acme/shop]
            authors: [octocat]
    connections:
      - id: github
        command: npx
        args: [-y, "@modelcontextprotocol/server-github"]
        env:
          GITHUB_TOKEN: file:/run/secrets/github
        allowedTools: [search_issues, create_issue]
    skills:
      - sw-review
      - name: copywriting
        repo: acme/skills
  - name: API
    folder: /work/api
    deletionProtection: false
`;

describe("workspace manifest", () => {
  it("reads every kind of resource into the app's own terms", () => {
    const result = read(FULL);
    assert.isTrue(result.ok);
    if (!result.ok) return;
    const { workspace } = result;
    assert.strictEqual(workspace.target, "env-1");
    assert.deepStrictEqual(workspace.tracks, {
      daily: [
        { model: "codex/gpt-6.2", options: {} },
        {
          model: "claudeAgent/claude-sonnet-5-5",
          options: { reasoningEffort: "high", ultracode: true },
        },
      ],
      review: [],
    });
    assert.strictEqual(workspace.skillInstallScope, "user");
    assert.strictEqual(workspace.teamRules, ".specwithcode/team-rules.json");
    const [shop, api] = workspace.projects;
    assert.strictEqual(shop?.folder, "/work/shop");
    assert.strictEqual(shop?.worktrees, true);
    assert.strictEqual(shop?.deletionProtection, true);
    assert.strictEqual(api?.deletionProtection, false);
    assert.strictEqual(api?.worktrees, undefined);
    assert.deepStrictEqual(
      shop?.routines.map((routine) => routine.trigger),
      [
        { type: "interval", everyMs: 1_800_000 },
        { type: "fixed_time", timeOfDay: "09:30", weekdays: [1, 5] },
        { type: "monthly", dayOfMonth: 1, timeOfDay: "07:00" },
        {
          type: "webhook",
          signature: { header: "x-hub-signature-256", encoding: "hex", prefix: "sha256=" },
          maxDeliveryAgeMinutes: null,
          github: { repositories: ["acme/shop"], authors: ["octocat"] },
        },
      ],
    );
    assert.deepStrictEqual(shop?.routines[0]?.check, { command: "df -h", stopAfterPass: true });
    assert.strictEqual(shop?.routines[1]?.enabled, false);
    assert.strictEqual(shop?.routines[1]?.deletionProtection, false);
    assert.deepStrictEqual(shop?.routines[3]?.signatureSecret, {
      secretRef: "env:GITHUB_WEBHOOK_SECRET",
      secretVersion: 2,
    });
    assert.deepStrictEqual(shop?.connections[0]?.env, {
      GITHUB_TOKEN: { secretRef: "file:/run/secrets/github", secretVersion: 1 },
    });
    assert.deepStrictEqual(shop?.connections[0]?.allowedTools, ["create_issue", "search_issues"]);
    assert.deepStrictEqual(shop?.skills, [
      { name: "sw-review" },
      { name: "copywriting", repo: "acme/skills" },
    ]);
  });

  it("prints a manifest that reads back as the same workspace, the same text each time", () => {
    const first = read(FULL);
    assert.isTrue(first.ok);
    if (!first.ok) return;
    const printed = printManifest(first.workspace);
    const second = read(printed);
    assert.isTrue(second.ok);
    if (!second.ok) return;
    assert.deepStrictEqual(second.workspace, first.workspace);
    assert.strictEqual(printManifest(second.workspace), printed);
  });

  it("refuses a secret value wherever one could go, naming the field and never echoing it", () => {
    const signature = issuesOf(`
version: 1
target: unchecked
projects:
  - name: Shop
    folder: .
    routines:
      - name: Hook
        prompt: Go
        webhook:
          signature:
            header: x-signature
            secret: hunter2-signing-value
`);
    assert.isTrue(
      signature.some(
        (issue) =>
          issue.startsWith("projects[0].routines[0].webhook.signature.secret:") &&
          issue.includes("secret value does not go in this file"),
      ),
      signature.join("\n"),
    );
    assert.isFalse(signature.join("\n").includes("hunter2"));

    const env = issuesOf(`
version: 1
target: unchecked
projects:
  - name: Shop
    folder: .
    connections:
      - id: github
        command: npx
        env:
          GITHUB_TOKEN: ghp_plainTokenValue123
          OTHER:
            value: also-a-secret
`);
    assert.isTrue(
      env.some((issue) => issue.startsWith("projects[0].connections[0].env.GITHUB_TOKEN:")),
      env.join("\n"),
    );
    assert.isTrue(
      env.some((issue) => issue.startsWith("projects[0].connections[0].env.OTHER")),
      env.join("\n"),
    );
    assert.isFalse(env.join("\n").includes("ghp_plainTokenValue123"));
    assert.isFalse(env.join("\n").includes("also-a-secret"));
  });

  it("needs a target and names the opt-out word", () => {
    const issues = issuesOf("version: 1\nprojects: []\n");
    assert.isTrue(
      issues.some((issue) => issue.startsWith("target:") && issue.includes("unchecked")),
    );
    const unchecked = read("version: 1\ntarget: unchecked\n");
    assert.isTrue(unchecked.ok && unchecked.workspace.target === "unchecked");
  });

  it("names the place of each mistake", () => {
    const issues = issuesOf(`
version: 2
target: unchecked
trakcs: {}
tracks:
  daily: [gpt-6.2]
projects:
  - name: Shop
    folder: .
    routines:
      - name: Two triggers
        prompt: Go
        every: 30m
        manual: true
      - name: Too fast
        prompt: Go
        every: 30s
      - name: Bad time
        prompt: Go
        at: "25:00"
      - name: No trigger
        prompt: Go
      - name: Naive
        prompt: Go
        once: 2027-01-15T09:00:00
`);
    const starts = (prefix: string) => issues.some((issue) => issue.startsWith(prefix));
    assert.isTrue(starts("version:"), issues.join("\n"));
    assert.isTrue(starts("trakcs: is not a known key"), issues.join("\n"));
    assert.isTrue(starts("tracks.daily[0]:"), issues.join("\n"));
    assert.isTrue(starts("projects[0].routines[0]: names 2 triggers"), issues.join("\n"));
    assert.isTrue(starts("projects[0].routines[1].every:"), issues.join("\n"));
    assert.isTrue(starts("projects[0].routines[2].at:"), issues.join("\n"));
    assert.isTrue(starts("projects[0].routines[3]: needs one trigger"), issues.join("\n"));
    assert.isTrue(starts("projects[0].routines[4].once:"), issues.join("\n"));
  });

  it("reports text that is not YAML", () => {
    assert.isTrue(issuesOf("version: [1\n")[0]?.includes("not valid YAML"));
  });

  it("reads and prints durations in the largest whole unit", () => {
    assert.strictEqual(durationMs("30m"), 1_800_000);
    assert.strictEqual(durationMs("soon"), null);
    assert.strictEqual(durationText(1_800_000), "30m");
    assert.strictEqual(durationText(86_400_000), "1d");
    assert.strictEqual(durationText(90_000), "90s");
  });
});
