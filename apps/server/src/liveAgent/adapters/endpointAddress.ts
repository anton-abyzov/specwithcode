// @effect-diagnostics nodeBuiltinImport:off - fetch cannot pin the address it connects to; node:https can.
/**
 * Where an OpenAI-compatible planner may connect. The host name is resolved at connect time and
 * every address it resolves to is checked: a server elsewhere must be public (never private,
 * loopback, link-local, shared, multicast, documentation or a cloud metadata address, also when
 * one is carried inside an IPv6 address), and the configured server on this Mac must be loopback
 * and nothing else. A name with one bad address is refused as a whole. The connection then goes
 * only to the checked addresses, so a name that resolves elsewhere a moment later (DNS rebinding)
 * changes nothing. The TLS certificate is still checked against the configured host name.
 */
import * as NodeDnsPromises from "node:dns/promises";
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import * as NodeNet from "node:net";
import * as NodeStream from "node:stream";

import { isNonPublicHost } from "@specweave-studio/shared/liveAgent/protocol";

import { PlannerFailure } from "./stream.ts";

export interface ResolvedAddress {
  readonly address: string;
  readonly family: 4 | 6;
}

/** Every address a host name resolves to. Tests provide a fake; nothing else does. */
export type Resolve = (host: string) => Promise<readonly ResolvedAddress[]>;

export const systemResolve: Resolve = async (host) =>
  (await NodeDnsPromises.lookup(host, { all: true, verbatim: true })).map(
    ({ address, family }) => ({ address, family: family === 6 ? 6 : 4 }),
  );

/** Opens a fetch-shaped connection that reaches only these addresses. */
export type Connect = (addresses: readonly ResolvedAddress[]) => typeof fetch;

const bare = (address: string) => address.split("%", 1)[0]!;

/** The sixteen-bit groups of a plain (unbracketed) IPv6 address, or null. */
function groupsOf(address: string): number[] | null {
  if (NodeNet.isIPv6(address) === false) return null;
  const halves = address.toLowerCase().split("::");
  const read = (part: string) => (part === "" ? [] : part.split(":"));
  const head = read(halves[0]!);
  const tail = halves.length === 2 ? read(halves[1]!) : [];
  const expand = (list: string[]) =>
    list.flatMap((group) => {
      if (!group.includes(".")) return [parseInt(group, 16)];
      const [a, b, c, d] = group.split(".").map(Number) as [number, number, number, number];
      return [(a << 8) | b, (c << 8) | d];
    });
  const left = expand(head);
  const right = expand(tail);
  const fill = halves.length === 2 ? 8 - left.length - right.length : 0;
  return [...left, ...Array<number>(fill).fill(0), ...right];
}

/** Whether a resolved address is on the public internet. */
export function isPublicAddress(address: string): boolean {
  const plain = bare(address);
  const family = NodeNet.isIP(plain);
  if (family === 4) return !isNonPublicHost(plain);
  if (family !== 6) return false;
  if (isNonPublicHost(`[${plain}]`)) return false;
  const g = groupsOf(plain);
  if (g === null || g.length !== 8) return false;
  const v4 = (high: number, low: number) =>
    !isNonPublicHost(`${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`);
  const zero = (from: number, to: number) => g.slice(from, to).every((group) => group === 0);
  // Round 3, M5: an IPv4 address carried inside IPv6 is judged as that IPv4 address. Mapped
  // (::ffff:a.b.c.d), SIIT-translated (::ffff:0:a.b.c.d) and the well-known NAT64 prefix
  // (64:ff9b::a.b.c.d) all reach it through a translator.
  if (zero(0, 5) && g[5] === 0xffff) return v4(g[6]!, g[7]!);
  if (zero(0, 4) && g[4] === 0xffff && g[5] === 0) return v4(g[6]!, g[7]!);
  if (g[0] === 0x64 && g[1] === 0xff9b && zero(2, 6)) return v4(g[6]!, g[7]!);
  // Anything else outside global unicast (2000::/3) is not on the public internet; that covers
  // the local-use NAT64 prefix 64:ff9b:1::/48, whose translator is on this network by definition.
  if ((g[0]! & 0xe000) !== 0x2000) return false;
  // 6to4 carries an IPv4 address a relay may route to; Teredo hides one. Neither is trusted.
  if (g[0] === 0x2002) return v4(g[1]!, g[2]!);
  if (g[0] === 0x2001 && g[1] === 0) return false;
  // 3fff::/20 is documentation (RFC 9637), never a server.
  if (g[0] === 0x3fff && g[1]! < 0x1000) return false;
  return true;
}

/** Whether a resolved address is this machine's loopback. */
export function isLoopbackAddress(address: string): boolean {
  const plain = bare(address);
  if (NodeNet.isIPv4(plain)) return plain.startsWith("127.");
  const g = groupsOf(plain);
  if (g === null) return false;
  if (g.slice(0, 7).every((group) => group === 0) && g[7] === 1) return true;
  // IPv4-mapped loopback.
  return g.slice(0, 5).every((group) => group === 0) && g[5] === 0xffff && g[6]! >> 8 === 127;
}

/**
 * The addresses `host` may be reached at, or null when it resolves to nothing or to any address
 * that `local` (the configured server on this Mac) or a public server may not use.
 */
export async function checkedAddresses(
  host: string,
  local: boolean,
  resolve: Resolve,
): Promise<readonly ResolvedAddress[] | null> {
  const name = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  const literal = NodeNet.isIP(bare(name));
  let addresses: readonly ResolvedAddress[];
  if (literal !== 0) addresses = [{ address: name, family: literal === 6 ? 6 : 4 }];
  else {
    if (!local && isNonPublicHost(name)) return null;
    addresses = await resolve(name).catch(() => []);
  }
  if (addresses.length === 0) return null;
  const allowed = local ? isLoopbackAddress : isPublicAddress;
  return addresses.every(({ address }) => allowed(address)) ? addresses : null;
}

/**
 * A fetch that resolves and checks the host first, then connects only to the checked addresses.
 * A refused host throws `provider_unavailable` before any byte is sent.
 */
export function checkedFetch(local: boolean, resolve: Resolve, connect: Connect): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const addresses = await checkedAddresses(url.hostname, local, resolve);
    if (addresses === null) throw new PlannerFailure("provider_unavailable");
    if (init?.signal?.aborted) throw new PlannerFailure("provider_unavailable");
    return connect(addresses)(input, init);
  };
}

/**
 * The real connection: node:http(s) with a lookup that hands back only the checked addresses. It
 * follows no redirect (a 3xx is an answer like any other, which the adapter refuses) and sends no
 * cookie or other credential beyond the headers given.
 */
export const pinnedConnect: Connect = (addresses) => (input, init) =>
  new Promise<Response>((resolve, reject) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const body = typeof init?.body === "string" ? init.body : "";
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    headers["content-length"] = String(new TextEncoder().encode(body).length);
    const first = addresses[0]!;
    const transport = url.protocol === "https:" ? NodeHttps : NodeHttp;
    const request = transport.request(
      url,
      {
        method: init?.method ?? "GET",
        headers,
        ...(init?.signal ? { signal: init.signal } : {}),
        lookup: (_host, options, callback) =>
          options.all
            ? callback(
                null,
                addresses.map(({ address, family }) => ({ address: bare(address), family })),
              )
            : callback(null, bare(first.address), first.family),
      },
      (response) => {
        try {
          const answer = new Headers();
          const raw = response.rawHeaders;
          for (let i = 0; i + 1 < raw.length; i += 2) answer.append(raw[i]!, raw[i + 1]!);
          const status = response.statusCode ?? 0;
          const stream = NodeStream.Readable.toWeb(
            response,
          ) as unknown as ReadableStream<Uint8Array>;
          resolve(
            new Response(status === 204 || status === 304 ? null : stream, {
              status,
              headers: answer,
            }),
          );
        } catch (cause) {
          response.destroy();
          reject(cause);
        }
      },
    );
    request.on("error", reject);
    request.end(body);
  });
