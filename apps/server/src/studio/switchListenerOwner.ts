// @effect-diagnostics nodeBuiltinImport:off -- reads two kernel tables inside plain async socket paths (Switch transport, preview proxy, port checks).
import { readFile } from "node:fs/promises";

/**
 * Who listens on a local TCP port, read from the Linux socket tables.
 *
 * Another OS user on the same computer can bind a loopback port before this
 * user does, or beside this user's own wildcard listener. A request to
 * `127.0.0.1:<port>` then reaches that user's process. Callers ask here,
 * just before they connect, whether every listener on the port is their own.
 */

export const PROC_NET_TCP_FILES = ["/proc/net/tcp", "/proc/net/tcp6"] as const;

/** TCP state 0A in the kernel tables: LISTEN. */
const TCP_LISTEN = "0A";

export interface PortListener {
  /** Local address as the kernel prints it (hex, host byte order per word). */
  readonly address: string;
  readonly port: number;
  readonly uid: number;
}

export type ProcNetRead = (path: string) => Promise<string>;

const defaultRead: ProcNetRead = (path) => readFile(path, "utf8");

/**
 * Both tables' text, or null when one cannot be read. A table that does not
 * exist (`/proc/net/tcp6` on a kernel booted with `ipv6.disable=1`) holds no
 * sockets, so it reads as empty rather than unknown.
 */
async function readTables(read: ProcNetRead): Promise<string[] | null> {
  const results = await Promise.allSettled(PROC_NET_TCP_FILES.map((path) => read(path)));
  const tables: string[] = [];
  for (const result of results) {
    if (result.status === "fulfilled") tables.push(result.value);
    else if ((result.reason as { code?: unknown } | null)?.code === "ENOENT") tables.push("");
    else return null;
  }
  return tables;
}

/** Listening sockets in one `/proc/net/tcp` or `/proc/net/tcp6` table. */
export function parseProcNetListeners(text: string): PortListener[] {
  const listeners: PortListener[] = [];
  for (const line of text.split("\n").slice(1)) {
    const fields = line.trim().split(/\s+/);
    // sl local_address rem_address st tx:rx tr:when retrnsmt uid ...
    if (fields.length < 8 || fields[3] !== TCP_LISTEN) continue;
    const local = fields[1]!;
    const colon = local.lastIndexOf(":");
    if (colon <= 0) continue;
    const port = Number.parseInt(local.slice(colon + 1), 16);
    const uid = Number(fields[7]);
    if (!Number.isInteger(port) || !Number.isInteger(uid)) continue;
    listeners.push({ address: local.slice(0, colon), port, uid });
  }
  return listeners;
}

/**
 * Every listener on `port` across both tables, or null when a table exists
 * but cannot be read. Null means "unknown", which callers treat as not safe.
 */
export async function readPortListeners(
  port: number,
  read: ProcNetRead = defaultRead,
): Promise<PortListener[] | null> {
  const tables = await readTables(read).catch(() => null);
  if (tables === null) return null;
  return tables.flatMap(parseProcNetListeners).filter((listener) => listener.port === port);
}

/**
 * True only when at least one socket listens on `port` and every one of them,
 * on any address and in both tables, belongs to `uid`. A wildcard listener of
 * this uid shadowed by another uid's loopback listener is not safe.
 */
export async function portHeldOnlyByUid(
  port: number,
  uid: number,
  read: ProcNetRead = defaultRead,
): Promise<boolean> {
  const listeners = await readPortListeners(port, read);
  if (listeners === null || listeners.length === 0) return false;
  return listeners.every((listener) => listener.uid === uid);
}

/**
 * The listener check for this platform. On Linux it reads the socket tables
 * before each use. macOS and Windows expose no per-socket owner this cheaply,
 * so there the check passes and today's behaviour stays.
 */
export function platformPortOwnerCheck(
  options: {
    readonly platform?: NodeJS.Platform;
    readonly uid?: number | undefined;
    readonly read?: ProcNetRead;
  } = {},
): (port: number) => Promise<boolean> {
  const platform = options.platform ?? process.platform;
  if (platform !== "linux") return () => Promise.resolve(true);
  const uid = "uid" in options ? options.uid : process.getuid?.();
  if (uid === undefined) return () => Promise.resolve(false);
  const read = options.read ?? defaultRead;
  return (port) => portHeldOnlyByUid(port, uid, read).catch(() => false);
}

export interface ProcNetSocket {
  /** Local IPv4 address, dotted, or undefined for an IPv6 address that maps none. */
  readonly localAddress: string | undefined;
  readonly localPort: number;
  readonly remoteAddress: string | undefined;
  readonly remotePort: number;
  /** Kernel state in hex, such as 0A (LISTEN) or 01 (ESTABLISHED). */
  readonly state: string;
  readonly uid: number;
}

const portOf = (field: string) => {
  const colon = field.lastIndexOf(":");
  return colon <= 0 ? Number.NaN : Number.parseInt(field.slice(colon + 1), 16);
};

/**
 * The IPv4 address in a kernel table field: eight hex digits in host byte
 * order (little-endian on every Linux the app ships for), or an IPv4-mapped
 * IPv6 address as four such words. Undefined for any other IPv6 address.
 */
export function procNetIPv4(field: string): string | undefined {
  const colon = field.lastIndexOf(":");
  const hex = (colon < 0 ? field : field.slice(0, colon)).toUpperCase();
  const word = (text: string) => {
    const bytes = text.match(/../g)!.map((pair) => Number.parseInt(pair, 16));
    return bytes.reverse().join(".");
  };
  if (/^[0-9A-F]{8}$/.test(hex)) return word(hex);
  if (/^0{16}FFFF0000[0-9A-F]{8}$/.test(hex)) return word(hex.slice(24));
  return undefined;
}

/** Every socket, in any state, in one `/proc/net/tcp` or `/proc/net/tcp6` table. */
export function parseProcNetSockets(text: string): ProcNetSocket[] {
  const sockets: ProcNetSocket[] = [];
  for (const line of text.split("\n").slice(1)) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 8) continue;
    const localPort = portOf(fields[1]!);
    const remotePort = portOf(fields[2]!);
    const uid = Number(fields[7]);
    if (!Number.isInteger(localPort) || !Number.isInteger(remotePort) || !Number.isInteger(uid)) {
      continue;
    }
    sockets.push({
      localAddress: procNetIPv4(fields[1]!),
      localPort,
      remoteAddress: procNetIPv4(fields[2]!),
      remotePort,
      state: fields[3]!,
      uid,
    });
  }
  return sockets;
}

export interface TcpEndpoint {
  /** Dotted IPv4 address. */
  readonly address: string;
  readonly port: number;
}

/**
 * The uid that opened a loopback connection to this process: the socket
 * whose own address and port are `client` and whose peer is `server`. It
 * matches the whole four-tuple, never ports alone, so another user cannot
 * stand in this user's socket by reusing a port on another 127/8 address.
 * Null when no table lists it, when matches disagree, or when a table cannot
 * be read, which callers treat as not safe.
 */
export async function connectionOwnerUid(
  client: TcpEndpoint,
  server: TcpEndpoint,
  read: ProcNetRead = defaultRead,
): Promise<number | null> {
  const tables = await readTables(read).catch(() => null);
  if (tables === null) return null;
  const uids = new Set(
    tables
      .flatMap(parseProcNetSockets)
      .filter(
        (socket) =>
          socket.state !== TCP_LISTEN &&
          socket.localAddress === client.address &&
          socket.localPort === client.port &&
          socket.remoteAddress === server.address &&
          socket.remotePort === server.port,
      )
      .map((socket) => socket.uid),
  );
  return uids.size === 1 ? [...uids][0]! : null;
}

/**
 * The uids other than `uid` that listen on `port`, or null when the tables
 * cannot be read. An empty list means the port is free or only this user's.
 */
export async function otherListenerUids(
  port: number,
  uid: number,
  read: ProcNetRead = defaultRead,
): Promise<number[] | null> {
  const listeners = await readPortListeners(port, read);
  if (listeners === null) return null;
  return [...new Set(listeners.map((listener) => listener.uid).filter((owner) => owner !== uid))];
}
