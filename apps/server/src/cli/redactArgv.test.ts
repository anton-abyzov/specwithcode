import { assert, describe, it } from "@effect/vitest";

import { REDACTED, redactArgv, redactCommandText } from "./redactArgv.ts";

// Built at run time so no secret scanner mistakes the fixtures for real tokens.
const fake = (prefix: string) => `${prefix}${"a1B2c3D4e5".repeat(4)}`;

describe("redactArgv", () => {
  it("hides the value of NAME=value when NAME looks secret, and keeps the rest", () => {
    assert.deepStrictEqual(
      redactArgv([
        "GITHUB_TOKEN=abc123",
        "OPENAI_API_KEY=xyz",
        "DB_PASSWORD=hunter2",
        "CLIENT_SECRET=s3",
        "GH_AUTH=t",
        "--api-key=k",
        "NODE_ENV=test",
        "--reporter=verbose",
        "pnpm",
        "test",
      ]),
      [
        `GITHUB_TOKEN=${REDACTED}`,
        `OPENAI_API_KEY=${REDACTED}`,
        `DB_PASSWORD=${REDACTED}`,
        `CLIENT_SECRET=${REDACTED}`,
        `GH_AUTH=${REDACTED}`,
        `--api-key=${REDACTED}`,
        "NODE_ENV=test",
        "--reporter=verbose",
        "pnpm",
        "test",
      ],
    );
  });

  it("hides the whole value of a secret NAME=value argument, shell characters included", () => {
    assert.deepStrictEqual(
      redactArgv([
        "env",
        "DB_PASSWORD=abc;def&ghi",
        'API_SECRET=s3cr"et|tail',
        "GITHUB_TOKEN=abc def",
        "--api-key='quoted' rest",
        "AUTH_HEADER=a=b=c",
        "NODE_ENV=a;b",
      ]),
      [
        "env",
        `DB_PASSWORD=${REDACTED}`,
        `API_SECRET=${REDACTED}`,
        `GITHUB_TOKEN=${REDACTED}`,
        `--api-key=${REDACTED}`,
        `AUTH_HEADER=${REDACTED}`,
        "NODE_ENV=a;b",
      ],
    );
    // The script after -c is shell text: the value stops at the shell's separators.
    assert.deepStrictEqual(redactArgv(["bash", "-c", "DB_PASSWORD=pw; pnpm test"]), [
      "bash",
      "-c",
      `DB_PASSWORD=${REDACTED}; pnpm test`,
    ]);
    assert.deepStrictEqual(redactArgv(["sh", "-lc", "GITHUB_TOKEN=abc pnpm lint"]), [
      "sh",
      "-lc",
      `GITHUB_TOKEN=${REDACTED} pnpm lint`,
    ]);
  });

  it("hides the argument after a secret flag, but not a following flag", () => {
    assert.deepStrictEqual(
      redactArgv(["gh", "--token", "abc", "--password", "pw", "--api-key", "k", "run"]),
      ["gh", "--token", REDACTED, "--password", REDACTED, "--api-key", REDACTED, "run"],
    );
    assert.deepStrictEqual(redactArgv(["tool", "--auth", "--verbose"]), [
      "tool",
      "--auth",
      "--verbose",
    ]);
    assert.deepStrictEqual(redactArgv(["vitest", "--passWithNoTests", "src/auth"]), [
      "vitest",
      "--passWithNoTests",
      "src/auth",
    ]);
  });

  it("hides tokens with a known prefix wherever they appear", () => {
    for (const prefix of ["ghp_", "gho_", "ghs_", "github_pat_", "sk-", "xoxb-", "AIza"]) {
      const token = fake(prefix);
      assert.deepStrictEqual(redactArgv(["curl", "-H", `Authorization: Bearer ${token}`]), [
        "curl",
        "-H",
        `Authorization: Bearer ${REDACTED}`,
      ]);
      assert.deepStrictEqual(redactArgv([token]), [REDACTED]);
    }
    // A prefix inside a longer word is not a token.
    assert.deepStrictEqual(redactArgv(["task-runner", "risk-assessment-report"]), [
      "task-runner",
      "risk-assessment-report",
    ]);
  });

  it("hides secrets inside one argument, such as a shell command or a URL", () => {
    const token = fake("gho_");
    const shown = redactCommandText(
      `GITHUB_TOKEN=${token} gh api --token "quoted value" https://user:pw@github.com/x?access_token=q&page=2`,
    );
    assert.strictEqual(
      shown,
      `GITHUB_TOKEN=${REDACTED} gh api --token ${REDACTED} https://${REDACTED}@github.com/x?access_token=${REDACTED}&page=2`,
    );
    assert.notInclude(shown, token);
    assert.strictEqual(redactCommandText("pnpm --filter web test"), "pnpm --filter web test");
  });

  it("hides a double-quoted value with escaped quotes inside it whole", () => {
    const shown = redactCommandText(
      String.raw`GITHUB_TOKEN="a \"secret\" b" gh --password "x \"y\" z" pr list`,
    );
    assert.strictEqual(shown, `GITHUB_TOKEN=${REDACTED} gh --password ${REDACTED} pr list`);
    assert.notInclude(shown, "secret");
    assert.deepStrictEqual(redactArgv(["bash", "-c", String.raw`API_KEY="p \"q\" r" pnpm test`]), [
      "bash",
      "-c",
      `API_KEY=${REDACTED} pnpm test`,
    ]);
  });

  it("hides the argument after a camelCase secret flag", () => {
    assert.deepStrictEqual(
      redactArgv([
        "tool",
        "--accessToken",
        "a1",
        "--dbPassword",
        "p2",
        "--apiKey",
        "k3",
        "--clientSecret",
        "s4",
        "--maxTokens",
        "100",
      ]),
      [
        "tool",
        "--accessToken",
        REDACTED,
        "--dbPassword",
        REDACTED,
        "--apiKey",
        REDACTED,
        "--clientSecret",
        REDACTED,
        "--maxTokens",
        "100",
      ],
    );
    assert.strictEqual(
      redactCommandText("deploy --accessToken a1 --region eu"),
      `deploy --accessToken ${REDACTED} --region eu`,
    );
  });
});
