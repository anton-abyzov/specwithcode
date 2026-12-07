// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- The probe is a plain Node child; this deadline kills it if it hangs.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

const cursorSdkUrl = new URL("./cursorSdk.ts", import.meta.url).href;

// Loads cursorSdk.ts in a fresh process. @cursor/sdk is stubbed so the guard
// can be tested without the real package. The vitest worker already has its
// own unhandledRejection listener, which would hide the process-exit behavior.
const probeProgram = `
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";

const dir = mkdtempSync(join(tmpdir(), "cursor-sdk-stub-"));
const stub = join(dir, "stub.cjs");
writeFileSync(
  stub,
  "globalThis.__cursorSdkStubLoads = (globalThis.__cursorSdkStubLoads ?? 0) + 1; module.exports = { Agent: {}, AuthenticationError: class {}, createAgentPlatform: () => ({}), Cursor: {}, CursorSdkError: class {}, InMemoryCredentialStore: class {} };",
);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@cursor/sdk") {
      return { url: pathToFileURL(stub).href, shortCircuit: true };
    }
    return next(specifier, context);
  },
});

const { cursorSdk, isCursorShellSpawnFailure } = await import(${JSON.stringify(cursorSdkUrl)});
const mode = process.argv[1];

if (mode === "lazy") {
  const beforeFirstUse = globalThis.__cursorSdkStubLoads ?? 0;
  const first = cursorSdk();
  const second = cursorSdk();
  console.log(
    JSON.stringify({
      beforeFirstUse,
      afterUse: globalThis.__cursorSdkStubLoads,
      sameModule: first === second,
    }),
  );
  process.exit(0);
}
const missingCwd = join(tmpdir(), "studio-missing-cwd-" + process.pid);

if (mode === "predicate") {
  const cursorShell = Object.assign(new Error("spawn /bin/zsh ENOENT"), {
    code: "ENOENT",
    syscall: "spawn /bin/zsh",
    path: "/bin/zsh",
    spawnargs: ["-c", "dump_zsh_state >&4", "--", "true"],
  });
  const bashShell = Object.assign(new Error("spawn bash ENOENT"), {
    code: "ENOENT",
    syscall: "spawn bash",
    spawnargs: ["-c", "dump_bash_state >&4"],
  });
  const sandboxRestore = Object.assign(new Error("spawn /bin/zsh ENOENT"), {
    code: "ENOENT",
    syscall: "spawn /bin/zsh",
    spawnargs: ["-c", "builtin eval \\"\${__CURSOR_SANDBOX_ENV_RESTORE:-}\\""],
  });
  const gitSpawn = Object.assign(new Error("spawn git ENOENT"), {
    code: "ENOENT",
    syscall: "spawn git",
    path: "git",
    spawnargs: ["status"],
  });
  const plainZsh = Object.assign(new Error("spawn /bin/zsh ENOENT"), {
    code: "ENOENT",
    syscall: "spawn /bin/zsh",
    path: "/bin/zsh",
    spawnargs: ["-lc", "true"],
  });
  console.log(
    JSON.stringify({
      cursorShell: isCursorShellSpawnFailure(cursorShell),
      bashShell: isCursorShellSpawnFailure(bashShell),
      sandboxRestore: isCursorShellSpawnFailure(sandboxRestore),
      gitSpawn: isCursorShellSpawnFailure(gitSpawn),
      plainZsh: isCursorShellSpawnFailure(plainZsh),
      open: isCursorShellSpawnFailure(
        Object.assign(new Error("open failed"), { code: "ENOENT", syscall: "open" }),
      ),
      plain: isCursorShellSpawnFailure(new Error("boom")),
      string: isCursorShellSpawnFailure("spawn ENOENT"),
    }),
  );
  process.exit(0);
}

if (mode === "cursor-shell") {
  const child = spawn("/bin/zsh", ["-c", "dump_zsh_state >&4", "--", "true"], {
    cwd: missingCwd,
  });
  child.on("error", (error) => {
    Promise.reject(error);
  });
  setTimeout(() => process.exit(0), 500);
} else if (mode === "other-spawn") {
  Promise.reject(
    Object.assign(new Error("spawn git ENOENT"), {
      code: "ENOENT",
      syscall: "spawn git",
      path: "git",
      spawnargs: ["status"],
    }),
  );
  setTimeout(() => process.exit(0), 500);
} else if (mode === "other-rejection") {
  Promise.reject(new Error("boom"));
  setTimeout(() => process.exit(0), 500);
} else if (mode === "spawn-without-listener") {
  spawn(process.execPath, ["-e", "process.exit(0)"], { cwd: missingCwd });
  setTimeout(() => process.exit(0), 500);
} else {
  console.error("Unknown cursor shell spawn guard probe: " + mode);
  process.exit(2);
}
`;

// Every probe gets a home of its own: a rejection that ends the process writes
// a fatal record, and that must never land in a real data folder.
function runProbe(
  mode: string,
  home: string = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "cursor-sdk-probe-home-")),
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = NodeChildProcess.spawn(
      process.execPath,
      [
        "--experimental-strip-types",
        "--disable-warning=ExperimentalWarning",
        "--input-type=module",
        "-e",
        probeProgram,
        mode,
      ],
      {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, STUDIO_HOME: home, STUDIO_CRASH_REPORTS: "false" },
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`probe ${mode} timed out`));
    }, 5_000);
    child.on("error", reject);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

describe("cursorSdk", () => {
  it("loads the SDK on first use, once", async () => {
    const result = await runProbe("lazy");
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      beforeFirstUse: 0,
      afterUse: 1,
      sameModule: true,
    });
  });
});

describe("isCursorShellSpawnFailure", () => {
  it("matches only Cursor's shell wrapper", async () => {
    const result = await runProbe("predicate");
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      cursorShell: true,
      bashShell: true,
      sandboxRestore: true,
      gitSpawn: false,
      plainZsh: false,
      open: false,
      plain: false,
      string: false,
    });
  });
});

describe("Cursor shell spawn guard", () => {
  it("keeps the process alive when Cursor's shell spawn rejects", async () => {
    const result = await runProbe("cursor-shell");
    expect(result.code).toBe(0);
    expect(result.stderr).toContain("The server will keep running.");
    expect(result.stderr).toContain("ENOENT");
  });

  it("still exits when a different spawn failure is unhandled", async () => {
    const result = await runProbe("other-spawn");
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("spawn git ENOENT");
    expect(result.stderr).not.toContain("The server will keep running.");
  });

  it("still exits on unrelated unhandled rejections", async () => {
    const result = await runProbe("other-rejection");
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("boom");
  });

  it("records the rejection that ended the process", async () => {
    // Node raises no uncaughtExceptionMonitor while this listener exists, so
    // without its own record nothing would say which error ended the server.
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "cursor-sdk-fatal-home-"));
    const result = await runProbe("other-rejection", home);
    expect(result.code).toBe(1);
    const lines = NodeFS.readFileSync(
      NodePath.join(home, "userdata", "logs", "server-lifecycle.ndjson"),
      "utf8",
    )
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines.filter((line) => line.kind === "fatal")).toEqual([
      expect.objectContaining({ kind: "fatal", errorName: "Error", message: "boom" }),
    ]);

    // A rejection the guard survives is not a fatal error.
    const quietHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "cursor-sdk-quiet-home-"));
    expect((await runProbe("cursor-shell", quietHome)).code).toBe(0);
    expect(NodeFS.existsSync(NodePath.join(quietHome, "userdata", "logs"))).toBe(false);
  });

  it("leaves a spawn with no error listener fatal", async () => {
    const result = await runProbe("spawn-without-listener");
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Unhandled");
    expect(result.stderr).not.toContain("The server will keep running.");
  });
});
