// @effect-diagnostics nodeBuiltinImport:off - Effect has no SOCKS proxy; the browser pool runs outside Effect.
import * as NodeDnsPromises from "node:dns/promises";
import * as NodeNet from "node:net";

import {
  isBlockedPreviewAddress,
  isBlockedPreviewHost,
  isBlockedPreviewUrl,
  normalizePreviewUrl,
  PREVIEW_BLOCKED_DESTINATION_MESSAGE,
} from "@specweave-studio/shared/preview";

export interface ResolvedAddress {
  readonly address: string;
  readonly family: number;
}

/** Resolves a name to every address it has. */
export type PreviewLookup = (host: string) => Promise<ReadonlyArray<ResolvedAddress>>;

/** A connection the guard refused, with the addresses it would have reached. */
export interface PreviewEgressRefusal {
  readonly host: string;
  readonly port: number;
  readonly addresses: ReadonlyArray<string>;
}

export interface PreviewEgressProxyOptions {
  readonly lookup?: PreviewLookup;
  readonly onRefused?: (refusal: PreviewEgressRefusal) => void;
}

/** A loopback SOCKS5 proxy that starts on first use and refuses blocked destinations. */
export interface PreviewEgressProxy {
  readonly port: () => Promise<number>;
  readonly close: () => Promise<void>;
}

/**
 * The Chromium flags that send the browser's connections through the proxy.
 * Chromium connects to loopback and link-local literals directly whatever the
 * proxy; "<-loopback>" drops those implicit rules. Loopback is then listed
 * again, so dev servers and their HMR sockets still connect directly.
 */
export const previewEgressArgs = (port: number): ReadonlyArray<string> => [
  `--proxy-server=socks5://127.0.0.1:${port}`,
  "--proxy-bypass-list=<-loopback>,localhost,*.localhost,127.0.0.1/8,[::1],0.0.0.0",
];

const systemLookup: PreviewLookup = (host) =>
  NodeDnsPromises.lookup(host, { all: true, verbatim: true });

// SOCKS5 (RFC 1928) replies: success, refused by rule, host unreachable, command unsupported.
const REPLY_REFUSED = 2;
const REPLY_UNREACHABLE = 4;
const REPLY_UNSUPPORTED = 7;
const reply = (code: number) => Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0]);

// What a client may send before its tunnel opens; a TLS hello fits easily.
const MAX_EARLY_BYTES = 64 * 1024;

/** The CONNECT target in a complete SOCKS5 request, or "short" when more bytes are needed. */
const readRequest = (data: Buffer) => {
  if (data.length < 5) return "short" as const;
  // Version 5, reserved byte 0.
  if (data[0] !== 5 || data[2] !== 0) return undefined;
  const type = data[3];
  const end = type === 1 ? 10 : type === 3 ? 7 + data[4]! : type === 4 ? 22 : -1;
  if (end === -1) return undefined;
  if (data.length < end) return "short" as const;
  const host =
    type === 1
      ? [...data.subarray(4, 8)].join(".")
      : type === 3
        ? data.subarray(5, 5 + data[4]!).toString("latin1")
        : Array.from({ length: 8 }, (_, index) =>
            data.readUInt16BE(4 + index * 2).toString(16),
          ).join(":");
  return { command: data[1], host, port: data.readUInt16BE(end - 2), rest: data.subarray(end) };
};

/**
 * Where a connection to `host` may go: the addresses it resolves to, less
 * the blocked ones. A name with both kinds (a `.local` name with a link-local
 * and a LAN address) still connects through the rest. The caller connects
 * only to the addresses returned, so a name that resolves elsewhere later
 * changes nothing.
 */
const destinations = async (host: string, lookup: PreviewLookup) => {
  if (!NodeNet.isIP(host) && isBlockedPreviewHost(host)) {
    return { allowed: [], refused: [host] };
  }
  const resolved = NodeNet.isIP(host)
    ? [{ address: host, family: NodeNet.isIP(host) }]
    : await lookup(host).catch(() => []);
  const refused = resolved.filter(({ address }) => isBlockedPreviewAddress(address));
  return {
    allowed: resolved.filter(({ address }) => !isBlockedPreviewAddress(address)),
    refused: refused.map(({ address }) => address),
  };
};

/**
 * The preview browser's egress guard. Chromium sends every connection that is
 * not loopback here, naming the host, so this proxy sees redirect hops,
 * subresources, fetches and WebSockets alike, and checks the address it
 * actually connects to. It carries bytes only, so HTTP, TLS and WebSockets
 * pass through unchanged.
 */
export const makePreviewEgressProxy = (
  options: PreviewEgressProxyOptions = {},
): PreviewEgressProxy => {
  const lookup = options.lookup ?? systemLookup;
  const sockets = new Set<NodeNet.Socket>();
  const track = (socket: NodeNet.Socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    return socket;
  };
  const refuse = (client: NodeNet.Socket, code: number) => {
    client.end(reply(code), () => client.destroy());
  };

  const handle = (client: NodeNet.Socket) => {
    track(client);
    let data = Buffer.alloc(0);
    let greeted = false;
    const onData = (chunk: Buffer) => {
      data = Buffer.concat([data, chunk]);
      if (!greeted) {
        if (data.length < 2 || data.length < 2 + data[1]!) return;
        // Version 5, offering "no authentication".
        if (data[0] !== 5 || !data.subarray(2, 2 + data[1]!).includes(0)) {
          return void client.end(Buffer.from([5, 0xff]));
        }
        data = data.subarray(2 + data[1]!);
        greeted = true;
        client.write(Buffer.from([5, 0]));
      }
      const request = readRequest(data);
      if (request === "short") return;
      client.off("data", onData);
      if (request === undefined || request.command !== 1 || request.port === 0) {
        return refuse(client, REPLY_UNSUPPORTED);
      }
      // Holds what the client sends while the target resolves, up to a cap.
      const early: Array<Buffer> = [request.rest];
      let earlyBytes = request.rest.length;
      const holdEarly = (chunk: Buffer) => {
        earlyBytes += chunk.length;
        if (earlyBytes > MAX_EARLY_BYTES) return void client.destroy();
        early.push(chunk);
      };
      client.on("data", holdEarly);
      void destinations(request.host, lookup).then(({ allowed, refused }) => {
        if (client.destroyed) return;
        client.off("data", holdEarly);
        if (allowed.length === 0) {
          if (refused.length > 0) {
            options.onRefused?.({ host: request.host, port: request.port, addresses: refused });
            return refuse(client, REPLY_REFUSED);
          }
          return refuse(client, REPLY_UNREACHABLE);
        }
        client.pause();
        const first = allowed[0]!;
        const upstream = track(
          NodeNet.connect({
            host: request.host,
            port: request.port,
            autoSelectFamily: true,
            // A name connects only to the addresses checked above; a literal
            // connects as itself.
            lookup: (_host, lookupOptions, callback) =>
              lookupOptions.all
                ? callback(null, [...allowed])
                : callback(null, first.address, first.family),
          }),
        );
        upstream.once("connect", () => {
          if (client.destroyed) return void upstream.destroy();
          client.write(reply(0));
          for (const chunk of early) upstream.write(chunk);
          upstream.pipe(client);
          client.pipe(upstream);
        });
        upstream.on("close", () => client.destroy());
        client.on("close", () => upstream.destroy());
      });
    };
    client.on("data", onData);
  };

  let server: NodeNet.Server | undefined;
  let started: Promise<number> | undefined;
  let closed = false;

  const start = () =>
    new Promise<number>((resolve, reject) => {
      const next = NodeNet.createServer(handle);
      let listening = false;
      // Once listening, a server error must not reach Node as an unhandled event.
      next.on("error", (error) => {
        if (!listening) reject(error);
      });
      next.listen(0, "127.0.0.1", () => {
        listening = true;
        server = next;
        const address = next.address();
        resolve(typeof address === "object" && address !== null ? address.port : 0);
      });
    });

  return {
    port: () => {
      if (closed) return Promise.reject(new Error("The preview egress guard is closed."));
      if (!started) {
        const pending = start();
        started = pending;
        // A failed start fails this launch; the next launch tries again.
        void pending.catch(() => {
          if (started === pending) started = undefined;
        });
      }
      return started;
    },
    close: async () => {
      closed = true;
      await started?.catch(() => undefined);
      for (const socket of sockets) socket.destroy();
      const current = server;
      server = undefined;
      if (current) await new Promise<void>((resolve) => current.close(() => resolve()));
    },
  };
};

/**
 * Normalises a URL an agent or viewer asked for and refuses one whose host is
 * written as a blocked address, so the request fails fast with a clear
 * message. The proxy above is the guard; this only answers early.
 */
export const checkedPreviewUrl = (rawUrl: string): string => {
  const url = normalizePreviewUrl(rawUrl);
  if (isBlockedPreviewUrl(url)) throw new Error(PREVIEW_BLOCKED_DESTINATION_MESSAGE);
  return url;
};
