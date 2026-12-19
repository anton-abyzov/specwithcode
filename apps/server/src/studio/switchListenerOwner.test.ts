import { describe, expect, it } from "vite-plus/test";
import {
  parseProcNetListeners,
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

  it("refuses when either table cannot be read", async () => {
    const tcp6Missing: ProcNetRead = async (path) => {
      if (path === "/proc/net/tcp") return table(row(LOOPBACK4, OWN));
      throw Object.assign(new Error("synthetic ENOENT"), { code: "ENOENT" });
    };
    expect(await readPortListeners(8318, tcp6Missing)).toBeNull();
    expect(await portHeldOnlyByUid(8318, OWN, tcp6Missing)).toBe(false);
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
