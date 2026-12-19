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
 * Every listener on `port` across both tables, or null when either table
 * cannot be read. Null means "unknown", which callers treat as not safe.
 */
export async function readPortListeners(
  port: number,
  read: ProcNetRead = defaultRead,
): Promise<PortListener[] | null> {
  try {
    const tables = await Promise.all(PROC_NET_TCP_FILES.map((path) => read(path)));
    return tables.flatMap(parseProcNetListeners).filter((listener) => listener.port === port);
  } catch {
    return null;
  }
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
  readonly localPort: number;
  readonly remotePort: number;
  /** Kernel state in hex, such as 0A (LISTEN) or 01 (ESTABLISHED). */
  readonly state: string;
  readonly uid: number;
}

const portOf = (field: string) => {
  const colon = field.lastIndexOf(":");
  return colon <= 0 ? Number.NaN : Number.parseInt(field.slice(colon + 1), 16);
};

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
    sockets.push({ localPort, remotePort, state: fields[3]!, uid });
  }
  return sockets;
}

/**
 * The uid that opened a loopback connection to this process: the socket whose
 * own port is `clientPort` and whose peer is `serverPort`. Null when no table
 * lists it or a table cannot be read, which callers treat as not safe.
 */
export async function connectionOwnerUid(
  clientPort: number,
  serverPort: number,
  read: ProcNetRead = defaultRead,
): Promise<number | null> {
  try {
    const tables = await Promise.all(PROC_NET_TCP_FILES.map((path) => read(path)));
    const owner = tables
      .flatMap(parseProcNetSockets)
      .find((socket) => socket.localPort === clientPort && socket.remotePort === serverPort);
    return owner?.uid ?? null;
  } catch {
    return null;
  }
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
