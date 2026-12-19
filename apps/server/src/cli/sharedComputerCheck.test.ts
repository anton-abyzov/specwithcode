import { describe, expect, it } from "vite-plus/test";

import {
  type FileFacts,
  formatSharedComputerCheck,
  runSharedComputerCheck,
  type SharedCheckHost,
  type SharedCheckInput,
} from "./sharedComputerCheck.ts";

const UID = 1001;
const GID = 1001;
const OTHER = 1002;

const PROC_HEADER =
  "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n";
const listener = (port: number, uid: number) =>
  `   0: 0100007F:${port.toString(16).toUpperCase().padStart(4, "0")} 00000000:0000 0A 00000000:00000000 00:00000000 00000000  ${uid}        0 12345 1\n`;

interface Fixture {
  readonly files?: Record<string, string | null>;
  readonly stats?: Record<string, FileFacts | null>;
  readonly groups?: number[];
}

const dir = (mode: number, uid = UID, gid = GID): FileFacts => ({ mode: 0o40000 | mode, uid, gid });
const file = (mode: number, uid = UID, gid = GID): FileFacts => ({
  mode: 0o100000 | mode,
  uid,
  gid,
});

const hardenedFiles: Record<string, string | null> = {
  "/etc/passwd": [
    "root:x:0:0:root:/root:/bin/bash",
    "nobody:x:65534:65534:nobody:/nonexistent:/usr/sbin/nologin",
    `me:x:${UID}:${GID}::/home/me:/bin/bash`,
    "svc:x:1500:1500::/var/lib/svc:/usr/sbin/nologin",
  ].join("\n"),
  "/etc/group": ["root:x:0:", "sudo:x:27:", "docker:x:998:", `me:x:${GID}:`].join("\n"),
  "/etc/login.defs": "UID_MIN 1000\n",
  "/proc/mounts":
    "proc /proc proc rw,nosuid,nodev,noexec,relatime,hidepid=invisible,gid=1001 0 0\n",
  "/proc/net/tcp": PROC_HEADER,
  "/proc/net/tcp6": PROC_HEADER,
};

const hardenedStats: Record<string, FileFacts | null> = {
  "/": dir(0o755, 0, 0),
  "/home": dir(0o755, 0, 0),
  "/home/me": dir(0o700),
  "/home/me/.persi": dir(0o700),
  "/home/me/.persi/userdata": dir(0o700),
  "/home/me/.persi/userdata/logs": dir(0o700),
  "/home/me/.persi/userdata/logs/boot-service.log": file(0o600),
  "/home/me/Projects": dir(0o755),
  "/home/me/Projects/app": dir(0o755),
};

function makeInput(
  fixture: Fixture = {},
  overrides: Partial<SharedCheckInput> = {},
): SharedCheckInput {
  const files = { ...hardenedFiles, ...fixture.files };
  const stats = { ...hardenedStats, ...fixture.stats };
  const host: SharedCheckHost = {
    uid: UID,
    gid: GID,
    groups: fixture.groups ?? [GID],
    userName: "me",
    home: "/home/me",
    readText: async (path) => files[path] ?? null,
    stat: async (path) => stats[path] ?? null,
  };
  return {
    host,
    folders: [
      { label: "Base folder", path: "/home/me/.persi" },
      { label: "Data folder", path: "/home/me/.persi/userdata" },
      { label: "Log folder", path: "/home/me/.persi/userdata/logs" },
    ],
    serviceLogPath: "/home/me/.persi/userdata/logs/boot-service.log",
    projectRoots: ["/home/me/Projects/app"],
    serve: { _tag: "absent" },
    ownPorts: [3773, 4123],
    ...overrides,
  };
}

const byLabel = async (input: SharedCheckInput) =>
  Object.fromEntries((await runSharedComputerCheck(input)).map((line) => [line.label, line]));

describe("shared computer check", () => {
  it("passes every line on a hardened setup and says nothing was changed", async () => {
    const lines = await runSharedComputerCheck(makeInput());
    expect(lines.filter((line) => !line.ok)).toEqual([]);
    expect(lines.map((line) => line.label)).toEqual([
      "Groups",
      "Home folder",
      "Base folder",
      "Data folder",
      "Log folder",
      "Service log",
      "Project folders",
      "Process list",
      "Tailscale Serve",
      "Switch",
      "Other users",
    ]);
    const text = formatSharedComputerCheck(lines);
    expect(text).toContain("All checks passed. Nothing was changed.");
    expect(text).toContain("docs/user/share-a-computer.md");
  });

  it("fails each exposed part with its fix", async () => {
    const lines = await byLabel(
      makeInput(
        {
          files: {
            "/etc/passwd": `${hardenedFiles["/etc/passwd"]}\nguest:x:${OTHER}:${OTHER}::/home/guest:/bin/bash`,
            "/etc/group": ["sudo:x:27:me", "docker:x:998:me", `me:x:${GID}:`].join("\n"),
            "/proc/mounts": "proc /proc proc rw,nosuid,nodev,noexec,relatime 0 0\n",
            "/proc/net/tcp": PROC_HEADER + listener(8318, UID),
          },
          stats: {
            "/home/me": dir(0o755),
            "/home/me/.persi": dir(0o755),
            "/home/me/.persi/userdata/logs/boot-service.log": file(0o644),
          },
        },
        {
          serve: { _tag: "routes", routes: [{ servePort: 443, targetPort: 4123 }] },
        },
      ),
    );
    expect(lines.Groups!.ok).toBe(false);
    expect(lines.Groups!.fix).toContain("sudo gpasswd -d me sudo");
    expect(lines.Groups!.fix).toContain("sudo gpasswd -d me docker");
    expect(lines["Home folder"]!.fix).toBe("chmod 700 /home/me");
    expect(lines["Base folder"]!.detail).toContain("755");
    expect(lines["Data folder"]!.ok).toBe(true);
    expect(lines["Service log"]!.ok).toBe(false);
    expect(lines["Project folders"]!.detail).toContain("/home/me/Projects/app (755, readable)");
    expect(lines["Process list"]!.fix).toContain("hidepid=invisible");
    expect(lines["Tailscale Serve"]!.fix).toContain("tailscale serve --https=443 off");
    expect(lines.Switch!.ok).toBe(false);
    expect(lines["Other users"]!.detail).toContain("guest");
    const text = formatSharedComputerCheck(Object.values(lines));
    expect(text).toContain("FAIL  Groups");
    expect(text).toContain("Fix: chmod 700 /home/me");
  });

  it("treats a 750 home with a private group as closed, and a shared group as open", async () => {
    const privateGroup = await byLabel(makeInput({ stats: { "/home/me": dir(0o750) } }));
    expect(privateGroup["Home folder"]!.ok).toBe(true);

    const shared = await byLabel(
      makeInput({
        files: { "/etc/group": `me:x:${GID}:guest` },
        stats: { "/home/me": dir(0o750) },
      }),
    );
    expect(shared["Home folder"]!.ok).toBe(false);
  });

  it("finds a project outside the home that another user can write", async () => {
    const lines = await byLabel(
      makeInput(
        { stats: { "/srv": dir(0o755, 0, 0), "/srv/shared": dir(0o777, OTHER, OTHER) } },
        { projectRoots: ["/home/me/Projects/app", "/srv/shared"] },
      ),
    );
    expect(lines["Project folders"]!.ok).toBe(false);
    expect(lines["Project folders"]!.detail).toContain("/srv/shared (777, writable)");
    expect(lines["Project folders"]!.detail).not.toContain("/home/me/Projects/app");
  });

  it("does not pass what it could not read", async () => {
    const lines = await byLabel(
      makeInput(
        { files: { "/proc/net/tcp6": null, "/etc/passwd": null, "/proc/mounts": null } },
        { projectRoots: null, serve: { _tag: "unreadable" } },
      ),
    );
    expect(lines["Project folders"]!.ok).toBe(false);
    expect(lines["Tailscale Serve"]!.ok).toBe(false);
    expect(lines.Switch!.ok).toBe(false);
    expect(lines["Other users"]!.ok).toBe(false);
    expect(lines["Process list"]!.ok).toBe(false);
  });

  it("passes when only another user's Switch listens, which this instance never calls", async () => {
    const lines = await byLabel(
      makeInput({ files: { "/proc/net/tcp": PROC_HEADER + listener(8318, OTHER) } }),
    );
    expect(lines.Switch!.ok).toBe(true);
    expect(lines.Switch!.detail).toContain(`uid ${OTHER}`);
  });
});
