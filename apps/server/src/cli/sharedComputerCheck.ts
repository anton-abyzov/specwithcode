// @effect-diagnostics nodeBuiltinImport:off -- a read-only host check that stats folders and reads a few system files (/etc/passwd, /etc/group, /proc).
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { parseProcNetListeners, PROC_NET_TCP_FILES } from "../studio/switchListenerOwner.ts";

/**
 * `service status --shared` (1736 AC-16): a read-only check of this OS user's
 * setup on a computer that another person also uses. Every line passes or
 * fails and names the fix. Nothing here changes a file or runs sudo; the fixes
 * are printed for an administrator to run.
 */

export const SHARE_A_COMPUTER_GUIDE =
  "https://github.com/anton-abyzov/specwithcode/blob/main/docs/user/share-a-computer.md";

/** Switch's fixed loopback port (apps/server/src/studio/SwitchClient.ts). */
export const SWITCH_PORT = 8318;

/** Groups whose members are root in practice, or can become root. */
export const PRIVILEGED_GROUPS = [
  "sudo",
  "wheel",
  "admin",
  "docker",
  "lxd",
  "incus-admin",
  "libvirt",
  "disk",
] as const;

export interface FileFacts {
  readonly mode: number;
  readonly uid: number;
  readonly gid: number;
}

/** What the check reads from the host. Injected in tests. */
export interface SharedCheckHost {
  readonly uid: number;
  readonly gid: number;
  /** Supplementary group ids of this process. */
  readonly groups: ReadonlyArray<number>;
  readonly userName: string;
  readonly home: string;
  /** File contents, or null when the file cannot be read. */
  readonly readText: (path: string) => Promise<string | null>;
  /** Mode and owner, or null when the path does not exist or cannot be read. */
  readonly stat: (path: string) => Promise<FileFacts | null>;
}

export type ServeRoutesResult =
  | { readonly _tag: "absent" }
  | { readonly _tag: "unreadable" }
  | {
      readonly _tag: "routes";
      readonly routes: ReadonlyArray<{ readonly servePort: number; readonly targetPort: number }>;
    };

export interface SharedCheckInput {
  readonly host: SharedCheckHost;
  /** The base, data and log folders, which must be 700. */
  readonly folders: ReadonlyArray<{ readonly label: string; readonly path: string }>;
  /** The service log, which must be 600. */
  readonly serviceLogPath: string;
  /** This instance's project folders, or null when the running server could not list them. */
  readonly projectRoots: ReadonlyArray<string> | null;
  readonly serve: ServeRoutesResult;
  /** Ports this instance uses: stored, default, running. */
  readonly ownPorts: ReadonlyArray<number>;
}

export interface SharedCheckLine {
  readonly ok: boolean;
  readonly label: string;
  readonly detail: string;
  readonly fix?: string;
}

interface Account {
  readonly name: string;
  readonly uid: number;
  readonly gid: number;
  readonly home: string;
  readonly shell: string;
}

interface Group {
  readonly name: string;
  readonly gid: number;
  readonly members: ReadonlyArray<string>;
}

export function parsePasswd(text: string): Account[] {
  const accounts: Account[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "" || line.startsWith("#")) continue;
    const fields = line.split(":");
    if (fields.length < 7) continue;
    const uid = Number(fields[2]);
    const gid = Number(fields[3]);
    if (!Number.isInteger(uid) || !Number.isInteger(gid)) continue;
    accounts.push({ name: fields[0]!, uid, gid, home: fields[5]!, shell: fields[6]!.trim() });
  }
  return accounts;
}

export function parseGroups(text: string): Group[] {
  const groups: Group[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "" || line.startsWith("#")) continue;
    const fields = line.split(":");
    if (fields.length < 4) continue;
    const gid = Number(fields[2]);
    if (!Number.isInteger(gid)) continue;
    const members = fields[3]!
      .trim()
      .split(",")
      .map((member) => member.trim())
      .filter((member) => member !== "");
    groups.push({ name: fields[0]!, gid, members });
  }
  return groups;
}

const NO_LOGIN_SHELL = /(?:nologin|false|sync|halt|shutdown)$/u;

/** UID_MIN from /etc/login.defs, 1000 when it is not set. */
export function parseUidMin(loginDefs: string | null): number {
  const match = /^\s*UID_MIN\s+(\d+)/mu.exec(loginDefs ?? "");
  return match === null ? 1000 : Number(match[1]);
}

const octal = (mode: number) => (mode & 0o777).toString(8).padStart(3, "0");

/**
 * The permission bits that another person on the computer gets: always the
 * "other" bits, the group bits when the group has anyone else in it, and the
 * owner bits when someone else owns the path.
 */
function bitsForOthers(
  facts: FileFacts,
  self: { readonly uid: number },
  groupHasOthers: (gid: number) => boolean,
): number {
  let bits = facts.mode & 0o7;
  if (groupHasOthers(facts.gid)) bits |= (facts.mode >> 3) & 0o7;
  if (facts.uid !== self.uid) bits |= (facts.mode >> 6) & 0o7;
  return bits;
}

const ancestorsOf = (path: string): string[] => {
  const result: string[] = [];
  let current = NodePath.dirname(NodePath.resolve(path));
  for (;;) {
    result.unshift(current);
    const parent = NodePath.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return result;
};

/** Reads the host and returns one line per check. Changes nothing. */
export async function runSharedComputerCheck(input: SharedCheckInput): Promise<SharedCheckLine[]> {
  const { host } = input;
  const [passwdText, groupText, loginDefs, mounts] = await Promise.all([
    host.readText("/etc/passwd"),
    host.readText("/etc/group"),
    host.readText("/etc/login.defs"),
    host.readText("/proc/mounts"),
  ]);
  const accounts = parsePasswd(passwdText ?? "");
  const groups = parseGroups(groupText ?? "");
  const groupHasOthers = (gid: number) => {
    const group = groups.find((entry) => entry.gid === gid);
    if (group === undefined) return gid !== host.gid;
    if (group.members.some((member) => member !== host.userName)) return true;
    return accounts.some((account) => account.gid === gid && account.uid !== host.uid);
  };
  const lines: SharedCheckLine[] = [];

  // 1. Privileged groups.
  const memberOf = groups.filter(
    (group) =>
      group.gid === host.gid ||
      host.groups.includes(group.gid) ||
      group.members.includes(host.userName),
  );
  const privileged = memberOf
    .map((group) => group.name)
    .filter((name) => (PRIVILEGED_GROUPS as ReadonlyArray<string>).includes(name));
  lines.push(
    groupText === null
      ? {
          ok: false,
          label: "Groups",
          detail: "/etc/group could not be read.",
          fix: `An administrator checks with \`id ${host.userName}\` that this user is in none of ${PRIVILEGED_GROUPS.join(", ")}.`,
        }
      : privileged.length === 0
        ? {
            ok: true,
            label: "Groups",
            detail: `${host.userName} is in none of ${PRIVILEGED_GROUPS.join(", ")}.`,
          }
        : {
            ok: false,
            label: "Groups",
            detail: `${host.userName} is in ${privileged.join(", ")}. An agent running as this user can become root and read every user's files.`,
            fix: `An administrator, from another account, runs ${privileged.map((group) => `\`sudo gpasswd -d ${host.userName} ${group}\``).join(", ")}, and removes any sudoers rule for ${host.userName}.`,
          },
  );

  // 2. Home folder.
  const home = await host.stat(host.home);
  if (home === null) {
    lines.push({
      ok: false,
      label: "Home folder",
      detail: `${host.home} could not be read.`,
      fix: `chmod 700 ${host.home}`,
    });
  } else {
    const open = bitsForOthers(home, host, groupHasOthers) & 0o5;
    lines.push(
      open === 0
        ? { ok: true, label: "Home folder", detail: `${host.home} is ${octal(home.mode)}.` }
        : {
            ok: false,
            label: "Home folder",
            detail: `${host.home} is ${octal(home.mode)}: other users can open it.`,
            fix: `chmod 700 ${host.home}`,
          },
    );
  }

  // 3. The instance's own folders and its service log.
  for (const folder of input.folders) {
    const facts = await host.stat(folder.path);
    if (facts === null) {
      lines.push({
        ok: true,
        label: folder.label,
        detail: `${folder.path} does not exist yet; the app creates it at 700.`,
      });
      continue;
    }
    lines.push(
      (facts.mode & 0o077) === 0 && facts.uid === host.uid
        ? { ok: true, label: folder.label, detail: `${folder.path} is ${octal(facts.mode)}.` }
        : {
            ok: false,
            label: folder.label,
            detail: `${folder.path} is ${octal(facts.mode)}${facts.uid === host.uid ? "" : `, owned by uid ${facts.uid}`}; it must be 700 and this user's.`,
            fix: `chmod 700 ${folder.path}`,
          },
    );
  }
  const log = await host.stat(input.serviceLogPath);
  lines.push(
    log === null
      ? {
          ok: true,
          label: "Service log",
          detail: `${input.serviceLogPath} does not exist yet; the service writes it at 600.`,
        }
      : (log.mode & 0o077) === 0
        ? {
            ok: true,
            label: "Service log",
            detail: `${input.serviceLogPath} is ${octal(log.mode)}.`,
          }
        : {
            ok: false,
            label: "Service log",
            detail: `${input.serviceLogPath} is ${octal(log.mode)}: other users can read it.`,
            fix: "Run `specweave-studio service install`, which replaces it with a 600 log while the service is stopped.",
          },
  );

  // 4. Project folders another user can read or write.
  if (input.projectRoots === null) {
    lines.push({
      ok: false,
      label: "Project folders",
      detail: "Not checked: the running app could not list this instance's projects.",
      fix: "Start the service (`specweave-studio service restart`) and run this check again.",
    });
  } else {
    const exposed: string[] = [];
    for (const root of input.projectRoots) {
      const facts = await host.stat(root);
      if (facts === null) continue;
      let reachable = true;
      for (const ancestor of ancestorsOf(root)) {
        const parent = await host.stat(ancestor);
        if (parent !== null && (bitsForOthers(parent, host, groupHasOthers) & 0o1) === 0) {
          reachable = false;
          break;
        }
      }
      const bits = bitsForOthers(facts, host, groupHasOthers);
      if (reachable && (bits & 0o6) !== 0) {
        exposed.push(
          `${root} (${octal(facts.mode)}${(bits & 0o2) === 0 ? ", readable" : ", writable"})`,
        );
      }
    }
    lines.push(
      exposed.length === 0
        ? {
            ok: true,
            label: "Project folders",
            detail: `No other user can read or write any of the ${input.projectRoots.length} project folders.`,
          }
        : {
            ok: false,
            label: "Project folders",
            detail: `Other users can reach ${exposed.join("; ")}.`,
            fix: "Keep projects inside your 700 home folder, or run `chmod -R go-rwx <folder>` on each.",
          },
    );
  }

  // 5. /proc hides other users' processes.
  const procLine = (mounts ?? "")
    .split("\n")
    .map((line) => line.split(/\s+/u))
    .find((fields) => fields[1] === "/proc" && fields[2] === "proc");
  const procOptions = procLine?.[3]?.split(",") ?? [];
  const hidden = procOptions.some(
    (option) => option === "hidepid=invisible" || option === "hidepid=2",
  );
  lines.push(
    hidden
      ? {
          ok: true,
          label: "Process list",
          detail: `/proc is mounted ${procOptions.filter((option) => option.startsWith("hidepid") || option.startsWith("gid")).join(",")}.`,
        }
      : {
          ok: false,
          label: "Process list",
          detail:
            mounts === null
              ? "/proc/mounts could not be read."
              : "/proc shows every user's processes and their command lines to everyone.",
          fix: "An administrator adds `proc /proc proc defaults,hidepid=invisible,gid=<owner's group> 0 0` to /etc/fstab and runs `sudo mount -o remount /proc`.",
        },
  );

  // 6. Tailscale Serve mappings to this instance.
  const own = new Set(input.ownPorts);
  if (input.serve._tag === "absent") {
    lines.push({
      ok: true,
      label: "Tailscale Serve",
      detail: "The tailscale command is not installed.",
    });
  } else if (input.serve._tag === "unreadable") {
    lines.push({
      ok: false,
      label: "Tailscale Serve",
      detail: "Serve's mappings could not be listed.",
      fix: "Run `tailscale serve status` and turn off any mapping to this instance's port.",
    });
  } else {
    const mine = input.serve.routes.filter((route) => own.has(route.targetPort));
    lines.push(
      mine.length === 0
        ? { ok: true, label: "Tailscale Serve", detail: "No mapping forwards to this instance." }
        : {
            ok: false,
            label: "Tailscale Serve",
            detail: `${mine.map((route) => `HTTPS port ${route.servePort} forwards to port ${route.targetPort}`).join("; ")}. Whoever holds that port during a restart gets the traffic.`,
            fix: `Use Connect instead and turn Serve off: ${mine.map((route) => `\`tailscale serve --https=${route.servePort} off\``).join(", ")} (an administrator adds sudo when this user is not the Tailscale operator).`,
          },
    );
  }

  // 7. Switch on its loopback port.
  const tables = await Promise.all(PROC_NET_TCP_FILES.map((path) => host.readText(path)));
  if (tables.some((table) => table === null)) {
    lines.push({
      ok: false,
      label: "Switch",
      detail: "The socket tables in /proc/net could not be read.",
      fix: `Check with \`ss -ltnp 'sport = :${SWITCH_PORT}'\` that no Switch listens.`,
    });
  } else {
    const listeners = tables
      .flatMap((table) => parseProcNetListeners(table ?? ""))
      .filter((listener) => listener.port === SWITCH_PORT);
    const mine = listeners.some((listener) => listener.uid === host.uid);
    const others = [...new Set(listeners.filter((l) => l.uid !== host.uid).map((l) => l.uid))];
    lines.push(
      mine
        ? {
            ok: false,
            label: "Switch",
            detail: `Your Switch listens on 127.0.0.1:${SWITCH_PORT}. It answers every local user, who can read your subscription list and change its selection.`,
            fix: "Stop Switch on a computer you share.",
          }
        : {
            ok: true,
            label: "Switch",
            detail:
              others.length === 0
                ? `Nothing listens on port ${SWITCH_PORT}.`
                : `uid ${others.join(", uid ")} listens on port ${SWITCH_PORT}; this instance never calls a Switch it does not own.`,
          },
    );
  }

  // 8. Other people who can log in.
  const uidMin = parseUidMin(loginDefs);
  const humans = accounts.filter(
    (account) =>
      account.uid >= uidMin &&
      account.uid !== 65534 &&
      account.uid !== host.uid &&
      !NO_LOGIN_SHELL.test(account.shell),
  );
  lines.push(
    passwdText === null
      ? {
          ok: false,
          label: "Other users",
          detail: "/etc/passwd could not be read.",
          fix: "Run `getent passwd` and check who can log in.",
        }
      : humans.length === 0
        ? { ok: true, label: "Other users", detail: "No other person can log in to this computer." }
        : {
            ok: false,
            label: "Other users",
            detail: `${humans.length === 1 ? "1 other account" : `${humans.length} other accounts`} can log in: ${humans.map((account) => account.name).join(", ")}.`,
            fix: "Run this check as each of them too, and follow Level 1 of the guide; for the owner's main computer give the other person a virtual machine (Level 2).",
          },
  );

  return lines;
}

export function formatSharedComputerCheck(lines: ReadonlyArray<SharedCheckLine>): string {
  const failed = lines.filter((line) => !line.ok).length;
  const body = lines.flatMap((line) => [
    `  ${line.ok ? "pass" : "FAIL"}  ${line.label}: ${line.detail}`,
    ...(line.ok || line.fix === undefined ? [] : [`        Fix: ${line.fix}`]),
  ]);
  return [
    "Shared computer check",
    ...body,
    `  ${failed === 0 ? "All checks passed." : `${failed} of ${lines.length} checks failed.`} Nothing was changed.`,
    `  Guide: ${SHARE_A_COMPUTER_GUIDE}`,
  ].join("\n");
}

/** The real host: this process's user, plain file reads, no subprocess. */
export function nodeSharedCheckHost(): SharedCheckHost {
  const info = NodeOS.userInfo();
  return {
    uid: info.uid,
    gid: info.gid,
    groups: process.getgroups?.() ?? [],
    userName: info.username,
    home: NodeOS.homedir(),
    readText: (path) => NodeFSP.readFile(path, "utf8").catch(() => null),
    stat: (path) =>
      NodeFSP.stat(path).then(
        (facts) => ({ mode: facts.mode, uid: facts.uid, gid: facts.gid }),
        () => null,
      ),
  };
}
