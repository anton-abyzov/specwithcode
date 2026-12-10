import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { inertMcpSource, createPersonalFixture } from "./tutorial-personal.mjs";

test("Personal fixture preserves no-Git root and prepares only a synthetic local matching checkout", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "studio-personal-tutorial-"));
  try {
    const project = { dir: path.join(root, "managed-personal") };
    fs.mkdirSync(project.dir);
    fs.mkdirSync(path.join(root, "home"));
    const fixture = createPersonalFixture(project, root);
    assert(!fs.existsSync(path.join(project.dir, ".git")));
    assert(fs.existsSync(path.join(fixture.checkout, ".git")));
    assert.equal(
      execFileSync("/usr/bin/git", ["remote", "get-url", "origin"], {
        cwd: fixture.checkout,
        encoding: "utf8",
        env: {
          HOME: path.join(root, "home"),
          PATH: "/usr/bin:/bin",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
        },
      }).trim(),
      fixture.repositoryUrl,
    );
    assert.equal(fs.readFileSync(fixture.mcp, "utf8"), inertMcpSource());
    fs.mkdirSync(path.join(project.dir, ".git"));
    assert.throws(() => createPersonalFixture(project, root), /must start without Git/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
