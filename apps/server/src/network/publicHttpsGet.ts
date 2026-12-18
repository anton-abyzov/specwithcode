// @effect-diagnostics nodeBuiltinImport:off -- connect to the validated IP, retaining TLS hostname verification.
import * as NodeDnsPromises from "node:dns/promises";
import * as NodeHttps from "node:https";
import * as NodeNet from "node:net";
import * as NodeTls from "node:tls";
import type * as NodeHttp from "node:http";
import { isLocal, nat64Target } from "../htmlRender/publicProxy.ts";

const special = new NodeNet.BlockList();
for (const [ip, bits] of [
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["168.63.129.16", 32],
] as const)
  special.addSubnet(ip, bits, "ipv4");
for (const [ip, bits] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const)
  special.addSubnet(ip, bits, "ipv6");
const globalV6 = new NodeNet.BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

export function publicAddress(address: string) {
  const family = NodeNet.isIP(address);
  if (!family || address.includes("%") || isLocal(address, family)) return false;
  // isLocal also checked the embedded address. Apply the same special-use list.
  const target = family === 6 ? nat64Target(address) : undefined;
  if (target) return !special.check(target, "ipv4");
  return family === 4
    ? !special.check(address, "ipv4")
    : globalV6.check(address, "ipv6") && !special.check(address, "ipv6");
}

type Dial = (
  options: NodeHttps.RequestOptions,
  reply: (response: NodeHttp.IncomingMessage) => void,
) => NodeHttp.ClientRequest;
type Resolve = (host: string) => Promise<readonly string[]>;
const lookup: Resolve = async (host) =>
  (await NodeDnsPromises.lookup(host, { all: true, verbatim: true })).map((item) => item.address);
type Request = { form: string } | { range: string; etag?: string; cookie?: string };
export class TransportFailure extends Error {}
export class UnsafeResponse extends Error {}
const maxBytes = 16 * 1024 * 1024;

// The caller checks the status and metadata before any body is buffered.
// No proxy, redirect handling, cookie jar, connection pool or second DNS lookup.
export function guardedClient(
  resolve: Resolve = lookup,
  dial: Dial = NodeHttps.request,
  deadline: (milliseconds: number) => AbortSignal = AbortSignal.timeout,
) {
  return async (
    url: URL,
    input: Request,
    signal: AbortSignal,
    inspect: (status: number, headers: NodeHttp.IncomingHttpHeaders) => number,
    attempt = 0,
  ) => {
    const host = url.hostname;
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash ||
      !host ||
      host.startsWith("[") ||
      host.length > 253 ||
      ("form" in input && Buffer.byteLength(input.form) > 4096)
    )
      throw new UnsafeResponse();
    const timeout = AbortSignal.any([signal, deadline("form" in input ? 60000 : 70 * 60000)]);
    const addresses = await new Promise<readonly string[]>((ok, fail) => {
      const limit = AbortSignal.any([timeout, deadline(10000)]);
      if (limit.aborted) return fail(new TransportFailure());
      const abort = () => fail(new TransportFailure());
      limit.addEventListener("abort", abort, { once: true });
      const answer = NodeNet.isIP(host) ? Promise.resolve([host]) : resolve(host);
      void answer
        .then(ok, () => fail(new TransportFailure()))
        .finally(() => limit.removeEventListener("abort", abort));
    });
    if (!addresses.length || !addresses.every(publicAddress)) throw new UnsafeResponse();
    const post = "form" in input;
    const headers = {
      host,
      "accept-encoding": "identity",
      ...(post
        ? {
            "content-type": "application/x-www-form-urlencoded",
            "content-length": Buffer.byteLength(input.form),
          }
        : {
            range: input.range,
            ...(input.etag ? { "if-range": input.etag } : {}),
            ...(input.cookie ? { cookie: input.cookie } : {}),
          }),
    };
    // One DNS snapshot and header deadline across all connection attempts.
    const headersDue = deadline(45000);
    let response: NodeHttp.IncomingMessage | undefined;
    for (let i = 0; i < addresses.length; i++) {
      if (timeout.aborted || headersDue.aborted) throw new TransportFailure();
      const address = addresses[(attempt + i) % addresses.length]!;
      response = await new Promise<NodeHttp.IncomingMessage | undefined>((ok, fail) => {
        const request = dial(
          {
            hostname: address,
            port: 443,
            servername: NodeNet.isIP(host) ? "" : host,
            checkServerIdentity: (_, cert) => NodeTls.checkServerIdentity(host, cert),
            rejectUnauthorized: true,
            path: url.pathname,
            agent: false,
            method: post ? "POST" : "GET",
            headers,
            signal: timeout,
            maxHeaderSize: 16384,
          },
          ok,
        );
        const connectDue = i + 1 < addresses.length ? deadline(3000) : undefined;
        const stop = () => request.destroy(new TransportFailure());
        headersDue.addEventListener("abort", stop, { once: true });
        connectDue?.addEventListener("abort", stop, { once: true });
        const clear = () => {
          headersDue.removeEventListener("abort", stop);
          connectDue?.removeEventListener("abort", stop);
        };
        request.once("response", clear);
        request.once("close", clear);
        let connected = false;
        request.on("error", () => {
          clear();
          if (connected || timeout.aborted || headersDue.aborted) fail(new TransportFailure());
          else ok(undefined);
        });
        request.setTimeout(60000, stop);
        // Never queue the body until TCP connects. Once connected, even a TLS
        // or response failure must not send the passcode to another address.
        request.once("socket", (socket) => {
          // A failed connect may already be destroyed and not connecting.
          // With agent:false every request gets a fresh socket.
          socket.once("connect", () => {
            if (request.destroyed || socket.destroyed) return;
            connected = true;
            connectDue?.removeEventListener("abort", stop);
            request.end(post ? input.form : undefined);
          });
        });
      });
      if (response) break;
    }
    if (!response) throw new TransportFailure();
    try {
      const size = inspect(response.statusCode ?? 0, response.headers);
      if (
        !Number.isSafeInteger(size) ||
        size < 0 ||
        size > maxBytes ||
        (response.headers["content-encoding"] &&
          response.headers["content-encoding"] !== "identity") ||
        (response.headers["content-length"] !== undefined &&
          response.headers["content-length"] !== String(size))
      )
        throw new UnsafeResponse();
      const bytes = Buffer.alloc(size);
      let offset = 0;
      try {
        for await (const chunk of response) {
          if (!Buffer.isBuffer(chunk) || offset + chunk.length > size) throw new UnsafeResponse();
          offset += chunk.copy(bytes, offset);
        }
      } catch (error) {
        if (error instanceof UnsafeResponse) throw error;
        throw new TransportFailure();
      }
      if (!response.complete || offset !== size) throw new TransportFailure();
      return bytes;
    } finally {
      response.destroy();
    }
  };
}
export const publicHttpsGet = guardedClient();
