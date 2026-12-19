import { describe, expect, it } from "vite-plus/test";
import {
  connectionOwnerUid,
  parseProcNetListeners,
  procNetIPv4,
  platformPortOwnerCheck,
  portHeldOnlyByUid,
  readPortListeners,
  type ProcNetRead,
} from "./switchListenerOwner.ts";

const HEADER =
  "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode";
const row = (local: string, uid: number, state = "0A") =>
  `   0: ${local} 00000000:0000 ${state} 00000000:00000000 00:00000000 00000000 ${String(uid).padStart(5)}        0 4242 1 0000000000000000 100 0 0 10 0`;
const table = (...rows: string[]) => [HEADER, ...rows, ""].join("\n");

// 8318 is 0x207E.
const LOOPBACK4 = "0100007F:207E";
const WILDCARD4 = "00000000:207E";
const LOOPBACK6 = "00000000000000000000000001000000:207E";
const OWN = 1000;
const OTHER = 1001;

const reader =
  (tcp: string, tcp6: string): ProcNetRead =>
  async (path) => {
    if (path === "/proc/net/tcp") return tcp;
    if (path === "/proc/net/tcp6") return tcp6;
    throw new Error(`unexpected read ${path}`);
  };

describe("listener owner from the Linux socket tables", () => {
  it("reads only listening sockets with their port and uid", () => {
    expect(
      parseProcNetListeners(
        table(row(LOOPBACK4, OWN), row("0100007F:1F90", OTHER), row(LOOPBACK4, OTHER, "01")),
      ),
    ).toEqual([
      { address: "0100007F", port: 8318, uid: OWN },
      { address: "0100007F", port: 8080, uid: OTHER },
    ]);
  });

  it("passes when every listener on the port is this uid's, in both tables", async () => {
    const read = reader(table(row(LOOPBACK4, OWN)), table(row(LOOPBACK6, OWN)));
    expect(await readPortListeners(8318, read)).toHaveLength(2);
    expect(await portHeldOnlyByUid(8318, OWN, read)).toBe(true);
  });

  it("refuses another uid's listener", async () => {
    expect(await portHeldOnlyByUid(8318, OWN, reader(table(row(LOOPBACK4, OTHER)), table()))).toBe(
      false,
    );
  });

  it("refuses this uid's wildcard listener shadowed by another uid's loopback listener", async () => {
    const read = reader(table(row(WILDCARD4, OWN), row(LOOPBACK4, OTHER)), table());
    expect(await portHeldOnlyByUid(8318, OWN, read)).toBe(false);
  });

  it("refuses another uid's listener in the IPv6 table only", async () => {
    const read = reader(table(row(LOOPBACK4, OWN)), table(row(LOOPBACK6, OTHER)));
    expect(await portHeldOnlyByUid(8318, OWN, read)).toBe(false);
  });

  it("reads a missing IPv6 table as empty, and refuses when a table cannot be read", async () => {
    const failing =
      (code: string): ProcNetRead =>
      async (path) => {
        if (path === "/proc/net/tcp") return table(row(LOOPBACK4, OWN));
        throw Object.assign(new Error(`synthetic ${code}`), { code });
      };
    // A kernel booted with ipv6.disable=1 has no /proc/net/tcp6.
    expect(await readPortListeners(8318, failing("ENOENT"))).toHaveLength(1);
    expect(await portHeldOnlyByUid(8318, OWN, failing("ENOENT"))).toBe(true);
    expect(await readPortListeners(8318, failing("EACCES"))).toBeNull();
    expect(await portHeldOnlyByUid(8318, OWN, failing("EACCES"))).toBe(false);
  });

  it("names a connection's owner by the whole four-tuple, never by ports alone", async () => {
    // 40000 is 0x9C40. 127.0.0.2 is 0200007F.
    const socketRow = (local: string, remote: string, uid: number, state: string) =>
      `   0: ${local} ${remote} ${state} 00000000:00000000 00:00000000 00000000 ${String(uid).padStart(5)}        0 4242 1 0000000000000000 100 0 0 10 0`;
    const tcp = table(
      // The proxy listens on 127.0.0.1:40000.
      socketRow("0100007F:9C40", "00000000:0000", OWN, "0A"),
      // Its accepted socket for a client at 127.0.0.2:40000, owned by this uid.
      socketRow("0100007F:9C40", "0200007F:9C40", OWN, "01"),
      // The other user's client socket at 127.0.0.2:40000.
      socketRow("0200007F:9C40", "0100007F:9C40", OTHER, "01"),
    );
    const read = reader(tcp, table());
    const proxy = { address: "127.0.0.1", port: 40000 };
    expect(await connectionOwnerUid({ address: "127.0.0.2", port: 40000 }, proxy, read)).toBe(
      OTHER,
    );
    expect(await connectionOwnerUid({ address: "127.0.0.1", port: 40000 }, proxy, read)).toBeNull();
    expect(procNetIPv4("0100007F:9C40")).toBe("127.0.0.1");
    expect(procNetIPv4("0000000000000000FFFF00000100007F:9C40")).toBe("127.0.0.1");
    expect(procNetIPv4("00000000000000000000000001000000:9C40")).toBeUndefined();
  });

  it("refuses when nothing listens on the port", async () => {
    expect(await portHeldOnlyByUid(8318, OWN, reader(table(), table()))).toBe(false);
  });

  it("checks only on Linux and keeps today's behaviour elsewhere", async () => {
    const hostile = reader(table(row(LOOPBACK4, OTHER)), table());
    for (const platform of ["darwin", "win32"] as const) {
      expect(await platformPortOwnerCheck({ platform, uid: OWN, read: hostile })(8318)).toBe(true);
    }
    expect(await platformPortOwnerCheck({ platform: "linux", uid: OWN, read: hostile })(8318)).toBe(
      false,
    );
    expect(
      await platformPortOwnerCheck({ platform: "linux", uid: undefined, read: hostile })(8318),
    ).toBe(false);
  });
});
