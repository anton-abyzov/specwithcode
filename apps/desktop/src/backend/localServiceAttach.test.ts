// @effect-diagnostics-next-line nodeBuiltinImport:off -- Native disk fixtures prove the legacy-root link rule.
import * as FS from "node:fs";
import * as OS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Native disk fixtures prove the legacy-root link rule.
import * as Path from "node:path";
import { AuthAdministrativeScopes } from "@specweave-studio/contracts";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  buildPairArgs,
  embeddedBackendRefusal,
  isProcessAlive,
  parsePairToken,
  parseServerRuntimeState,
  parseStudioInstallation,
  parseWindowsCommandLine,
  resolveServiceCliCommand,
} from "./localServiceAttach.ts";

describe("parseServerRuntimeState", () => {
  it("reads the owner of a Studio home", () => {
    expect(
      parseServerRuntimeState(
        JSON.stringify({
          version: 1,
          pid: 4242,
          port: 8319,
          origin: "http://127.0.0.1:8319",
          startedAt: "2026-10-09T10:00:00.000Z",
          serviceManaged: true,
        }),
      ),
    ).toEqual({ pid: 4242, port: 8319, origin: "http://127.0.0.1:8319", serviceManaged: true });
  });

  it("rejects malformed or unsafe records", () => {
    expect(parseServerRuntimeState("not json")).toBeNull();
    expect(parseServerRuntimeState(JSON.stringify({ pid: "1", port: 1, origin: "x" }))).toBeNull();
    expect(
      parseServerRuntimeState(JSON.stringify({ pid: 0, port: 8319, origin: "http://127.0.0.1" })),
    ).toBeNull();
    expect(
      parseServerRuntimeState(JSON.stringify({ pid: 3, port: 8319, origin: "file:///etc/passwd" })),
    ).toBeNull();
  });
});

describe("parseStudioInstallation", () => {
  const join = (...parts: string[]) => parts.join("/");
  const expected = { studioRoot: "/Users/a/.specweave-studio", directoryName: "m4", join };

  it("reads the fleet installer's receipt for its own folder", () => {
    expect(
      parseStudioInstallation(
        JSON.stringify({
          schemaVersion: 1,
          identity: "m4",
          studioHome: "/Users/a/.specweave-studio/m4",
          stateDir: "/Users/a/.specweave-studio/m4/userdata",
          service: { installed: true, label: "com.specweave.studio.m4" },
        }),
        expected,
      ),
    ).toEqual({
      identity: "m4",
      studioHome: "/Users/a/.specweave-studio/m4",
      stateDir: "/Users/a/.specweave-studio/m4/userdata",
      serviceInstalled: true,
    });
  });

  it("records the launchd job that runs the installed service", () => {
    const receipt = (service: object) =>
      JSON.stringify({
        schemaVersion: 1,
        studioHome: "/Users/a/.specweave-studio/m4",
        stateDir: "/Users/a/.specweave-studio/m4/userdata",
        service,
      });
    expect(
      parseStudioInstallation(
        receipt({ installed: true, domain: "gui/501", label: "com.specweave.studio.m4" }),
        expected,
      )?.launchdTarget,
    ).toBe("gui/501/com.specweave.studio.m4");
    // Only a well-formed job name reaches launchctl, and only for an installed service.
    for (const service of [
      { installed: true, domain: "system", label: "com.specweave.studio.m4" },
      { installed: true, domain: "gui/501", label: "-x; rm -rf ~" },
      { installed: false, domain: "gui/501", label: "com.specweave.studio.m4" },
    ]) {
      expect(parseStudioInstallation(receipt(service), expected)?.launchdTarget).toBeUndefined();
    }
  });

  it("ignores receipts that point outside their folder", () => {
    const receipt = (studioHome: string, stateDir: string) =>
      JSON.stringify({ schemaVersion: 1, studioHome, stateDir, service: { installed: true } });
    expect(parseStudioInstallation(receipt("/etc", "/etc/userdata"), expected)).toBeNull();
    expect(
      parseStudioInstallation(receipt("/Users/a/.specweave-studio/m4", "/Users/a/.ssh"), expected),
    ).toBeNull();
    expect(parseStudioInstallation("{}", expected)).toBeNull();
    expect(parseStudioInstallation("not json", expected)).toBeNull();
  });
});

describe("parseStudioInstallation port", () => {
  const join = (...parts: string[]) => parts.join("/");
  const expected = { studioRoot: "/Users/a/.specwithcode", directoryName: "m4", join };
  const receipt = (port: unknown) =>
    JSON.stringify({
      schemaVersion: 1,
      studioHome: "/Users/a/.specwithcode/m4",
      stateDir: "/Users/a/.specwithcode/m4/userdata",
      port,
      service: { installed: true },
    });

  it("records the port the service listens on", () => {
    expect(parseStudioInstallation(receipt(8319), expected)?.port).toBe(8319);
  });

  it("ignores a port that is not a TCP port", () => {
    for (const port of ["8319", 0, -1, 70_000, 8319.5, null]) {
      expect(parseStudioInstallation(receipt(port), expected)?.port).toBeUndefined();
    }
  });
});

describe("embeddedBackendRefusal", () => {
  const m4 = { stateDir: "/Users/a/.specwithcode/m4/userdata", port: 8319 };
  const own = "/Users/a/.specwithcode/userdata";

  it("lets the app start its own server when no service is installed", () => {
    expect(
      embeddedBackendRefusal({ services: [], stateDir: own, port: 8319, defaultHome: true }),
    ).toBeNull();
  });

  // 2026-10-27 on M4: the app's server took 8319 while the service restarted.
  it("never takes an installed service's port", () => {
    expect(
      embeddedBackendRefusal({
        services: [m4],
        stateDir: "/tmp/dev/userdata",
        port: 8319,
        defaultHome: false,
      }),
    ).toContain("port 8319 belongs to the installed Persi service");
  });

  it("never runs a second writer on the service's own home", () => {
    expect(
      embeddedBackendRefusal({
        services: [m4],
        stateDir: m4.stateDir,
        port: 8320,
        defaultHome: false,
      }),
    ).toContain("a second server would write the same store");
  });

  it("never opens the empty default home beside an installed service", () => {
    expect(
      embeddedBackendRefusal({ services: [m4], stateDir: own, port: 8320, defaultHome: true }),
    ).toContain("keeps your projects in /Users/a/.specwithcode/m4/userdata");
  });

  it("allows a deliberate separate home on another port", () => {
    expect(
      embeddedBackendRefusal({
        services: [m4],
        stateDir: "/tmp/dev/userdata",
        port: 8320,
        defaultHome: false,
      }),
    ).toBeNull();
  });
});

describe("parseStudioInstallation across the home move", () => {
  const roots: string[] = [];
  afterEach(() =>
    roots.splice(0).forEach((root) => FS.rmSync(root, { recursive: true, force: true })),
  );
  const receipt = (studioHome: string) =>
    JSON.stringify({
      schemaVersion: 1,
      identity: "m4",
      studioHome,
      stateDir: Path.join(studioHome, "userdata"),
      service: { installed: true },
    });

  it("reads receipts in the branded root and in a real legacy root", () => {
    const home = FS.realpathSync(FS.mkdtempSync(Path.join(OS.tmpdir(), "attach-roots-")));
    roots.push(home);
    for (const root of [".specwithcode", ".specweave-studio"]) {
      FS.mkdirSync(Path.join(home, root, "m4"), { recursive: true });
      const studioRoot = Path.join(home, root);
      expect(
        parseStudioInstallation(receipt(Path.join(studioRoot, "m4")), {
          studioRoot,
          directoryName: "m4",
          join: Path.join,
        })?.studioHome,
      ).toBe(Path.join(studioRoot, "m4"));
    }
    // A real legacy root is its own place: its receipt never describes the branded folder.
    expect(
      parseStudioInstallation(receipt(Path.join(home, ".specweave-studio", "m4")), {
        studioRoot: Path.join(home, ".specwithcode"),
        directoryName: "m4",
        join: Path.join,
      }),
    ).toBeNull();
  });

  it("accepts a pre-move receipt in the branded root once the legacy root is a link", () => {
    const home = FS.realpathSync(FS.mkdtempSync(Path.join(OS.tmpdir(), "attach-linked-")));
    roots.push(home);
    const studioRoot = Path.join(home, ".specwithcode");
    FS.mkdirSync(Path.join(studioRoot, "m4"), { recursive: true });
    FS.symlinkSync(studioRoot, Path.join(home, ".specweave-studio"));
    expect(
      parseStudioInstallation(receipt(Path.join(home, ".specweave-studio", "m4")), {
        studioRoot,
        directoryName: "m4",
        join: Path.join,
      }),
    ).toEqual({
      identity: "m4",
      studioHome: Path.join(studioRoot, "m4"),
      stateDir: Path.join(studioRoot, "m4", "userdata"),
      serviceInstalled: true,
    });
  });
});

describe("isProcessAlive", () => {
  it("treats EPERM as alive and ESRCH as gone", () => {
    const fail = (code: string) => () => {
      throw Object.assign(new Error(code), { code });
    };
    const running = () => "Ss";
    expect(isProcessAlive(1, () => {}, running)).toBe(true);
    expect(isProcessAlive(1, fail("EPERM"), running)).toBe(true);
    expect(isProcessAlive(1, fail("ESRCH"), running)).toBe(false);
  });

  it("treats an exiting or zombie pid as gone, and an unreadable state as alive", () => {
    expect(
      isProcessAlive(
        1,
        () => {},
        () => "?E",
      ),
    ).toBe(false);
    expect(
      isProcessAlive(
        1,
        () => {},
        () => "Z+",
      ),
    ).toBe(false);
    expect(
      isProcessAlive(
        1,
        () => {},
        () => null,
      ),
    ).toBe(true);
    const eperm = () => {
      throw Object.assign(new Error("EPERM"), { code: "EPERM" });
    };
    expect(isProcessAlive(1, eperm, () => "?E")).toBe(false);
  });

  it("does not read the state of a pid that is gone", () => {
    let reads = 0;
    const esrch = () => {
      throw Object.assign(new Error("ESRCH"), { code: "ESRCH" });
    };
    expect(
      isProcessAlive(1, esrch, () => {
        reads += 1;
        return "S";
      }),
    ).toBe(false);
    expect(reads).toBe(0);
  });

  it("reports this process as alive with the real state reader", () => {
    expect(isProcessAlive(process.pid)).toBe(true);
  });
});

describe("parsePairToken", () => {
  it("reads the text output of every released pair command", () => {
    const stdout = [
      "Pairing with Anton's Mac (http://127.0.0.1:8319).",
      "",
      "█▀▀▀▀▀█",
      "",
      "Pairing URL: http://127.0.0.1:8319/pair#token=abc",
      "Token: tok_123",
      "Expires: 2026-10-09T10:02:00.000Z",
      "",
    ].join("\n");
    expect(parsePairToken(stdout)).toBe("tok_123");
  });

  it("reads JSON output and rejects output without a token", () => {
    expect(parsePairToken('{"token":"tok_json","origin":"http://127.0.0.1:8319"}')).toBe(
      "tok_json",
    );
    expect(parsePairToken("No running Persi server found.")).toBeNull();
    expect(parsePairToken('{"token":""}')).toBeNull();
  });
});

describe("resolveServiceCliCommand", () => {
  const files = new Set([
    "/Users/a/.specweave-studio/runtime/versions/0.1.4/bin/specweave-studio",
    "/opt/node22/bin/node",
    "/Users/a/My Tools/studio/dist/bin.mjs",
    "/usr/lib/studio/bin.mjs",
  ]);
  const exists = (path: string) => files.has(path);

  it("pairs through packaged Electron without launching another desktop or running the preload", () => {
    const app = "/My Apps/Persi.app/Contents";
    const command = app + "/MacOS/Persi";
    const preload = app + "/Resources/app.asar/apps/desktop/dist-electron/compileCache.cjs";
    const entry = app + "/Resources/app.asar/apps/server/dist/bin.mjs";
    const present = (path: string) => [command, preload, entry].includes(path);
    const joinedArgs = [command, "--require", preload, entry, "--bootstrap-fd", "3"].join(" ");
    expect(resolveServiceCliCommand({ joinedArgs, exists: present })).toEqual({
      command,
      args: [entry],
      viaRuntime: true,
    });
    expect(
      resolveServiceCliCommand({ argv: [command, "--require", preload], exists: present }),
    ).toBeNull();
  });

  it("reuses a self-contained CLI executable", () => {
    expect(
      resolveServiceCliCommand({
        argv: [
          "/Users/a/.specweave-studio/runtime/versions/0.1.4/bin/specweave-studio",
          "__server",
        ],
        exists,
      }),
    ).toEqual({
      command: "/Users/a/.specweave-studio/runtime/versions/0.1.4/bin/specweave-studio",
      args: [],
      viaRuntime: false,
    });
  });

  it("runs the server script through the same Node runtime", () => {
    expect(
      resolveServiceCliCommand({
        argv: ["/opt/node22/bin/node", "--enable-source-maps", "/usr/lib/studio/bin.mjs", "serve"],
        exists,
      }),
    ).toEqual({
      command: "/opt/node22/bin/node",
      args: ["/usr/lib/studio/bin.mjs"],
      viaRuntime: true,
    });
  });

  it("rebuilds macOS ps output whose paths contain spaces", () => {
    expect(
      resolveServiceCliCommand({
        joinedArgs: "/opt/node22/bin/node /Users/a/My Tools/studio/dist/bin.mjs serve --port 8319",
        exists,
      }),
    ).toEqual({
      command: "/opt/node22/bin/node",
      args: ["/Users/a/My Tools/studio/dist/bin.mjs"],
      viaRuntime: true,
    });
  });

  it("gives up rather than guess", () => {
    expect(resolveServiceCliCommand({ argv: ["node", "bin.mjs"], exists })).toBeNull();
    expect(
      resolveServiceCliCommand({ argv: ["/opt/node22/bin/node", "-e", "1"], exists }),
    ).toBeNull();
    expect(resolveServiceCliCommand({ exists })).toBeNull();
  });
});

describe("parseWindowsCommandLine", () => {
  it("groups quoted paths and keeps backslashes literal", () => {
    expect(
      parseWindowsCommandLine(
        '"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\a\\My Tools\\bin.mjs" serve  --port 8319',
      ),
    ).toEqual([
      "C:\\Program Files\\nodejs\\node.exe",
      "C:\\Users\\a\\My Tools\\bin.mjs",
      "serve",
      "--port",
      "8319",
    ]);
  });
});

describe("resolveServiceCliCommand on Windows", () => {
  const files = new Set([
    "C:\\Program Files\\nodejs\\node.exe",
    "C:\\Users\\a\\AppData\\Roaming\\npm\\node_modules\\specweave-studio\\dist\\bin.mjs",
  ]);
  const exists = (path: string) => files.has(path);

  it("runs the script through the server's Node even when its name is upper case", () => {
    const script =
      "C:\\Users\\a\\AppData\\Roaming\\npm\\node_modules\\specweave-studio\\dist\\bin.mjs";
    expect(
      resolveServiceCliCommand({
        argv: parseWindowsCommandLine(`NODE.EXE "${script}" serve`),
        executable: "C:\\Program Files\\nodejs\\node.exe",
        exists,
      }),
    ).toEqual({
      command: "C:\\Program Files\\nodejs\\node.exe",
      args: [script],
      viaRuntime: true,
    });
  });
});

describe("buildPairArgs", () => {
  it("mints a short-lived token for the given home", () => {
    expect(buildPairArgs({ baseDir: "/Users/a/.specweave-studio", label: "Desktop" })).toEqual([
      "pair",
      "--base-dir",
      "/Users/a/.specweave-studio",
      "--ttl",
      "2m",
      "--label",
      "Desktop",
      ...AuthAdministrativeScopes.flatMap((scope) => ["--scope", scope]),
    ]);
  });

  it("asks for the access scopes Settings needs to pair phones and other clients", () => {
    const args = buildPairArgs({ baseDir: "/Users/a/.specweave-studio", label: "Desktop" });
    expect(args).toContain("access:read");
    expect(args).toContain("access:write");
  });
});
