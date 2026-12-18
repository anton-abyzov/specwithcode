// @effect-diagnostics nodeBuiltinImport:off -- ephemeral TLS endpoint, pinned test dialer only.
import * as DateTime from "effect/DateTime";
import * as NodeHttps from "node:https";
import { expect, it, vi } from "@effect/vitest";
import { createLanCertificate } from "../fleet/folderTransfer/lanCertificate.ts";
import { LAN_CERTIFICATE_SUBJECT } from "../fleet/folderTransfer/lanWire.ts";
import {
  guardedClient,
  publicAddress,
  UnsafeResponse,
  TransportFailure,
} from "./publicHttpsGet.ts";

const url = new URL("https://" + LAN_CERTIFICATE_SUBJECT + "/fixture");
const get = { range: "bytes=0-1" };
const signal = new AbortController().signal;
it("refuses non-public, metadata, mapped and mixed answers before dialing", async () => {
  const dial = vi.fn(() => {
    throw new Error("Unexpected connection");
  });
  for (const address of [
    "127.0.0.1",
    "::1",
    "10.1.1.1",
    "172.17.1.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "168.63.129.16",
    "192.0.0.1",
    "192.0.2.1",
    "192.88.99.1",
    "198.51.100.1",
    "203.0.113.1",
    "255.255.255.255",
    "2001:10::1",
    "3fff::1",
    "2002:808:808::1",
    "100::1",
    "64:ff9b:1::1",
    "2001:4860::1%en0",
    "64:ff9b::192.0.2.1",
    "64:ff9b::169.254.169.254",
    "::ffff:127.0.0.1",
    "64:ff9b::a00:1",
    "fe80::1",
    "fc00::1",
    "2001:db8::1",
    "2002:7f00:0001::1",
    "0.0.0.0",
    "198.18.0.1",
    "224.0.0.1",
    "240.0.0.1",
    "ff02::1",
    "bad",
  ]) {
    expect(publicAddress(address), address).toBe(false);
    await expect(
      guardedClient(async () => ["8.8.8.8", address], dial)(url, get, signal, () => 2),
    ).rejects.toBeInstanceOf(UnsafeResponse);
  }
  for (const address of [
    "8.8.8.8",
    "1.1.1.1",
    "2606:4700:4700::1111",
    "64:ff9b::808:808",
    "64:ff9b::8.8.8.8",
  ])
    expect(publicAddress(address), address).toBe(true);
  for (const value of [
    "https://:pass@example.test",
    "https://example.test/?q",
    "https://example.test/#h",
    "https://" + "a".repeat(254),
    "http://example.test",
    "https://127.0.0.1",
    "https://[2606:4700:4700::1111]/",
    "https://user@example.test",
    "https://example.test:44",
  ])
    await expect(
      guardedClient(async () => ["8.8.8.8"], dial)(new URL(value), get, signal, () => 2),
    ).rejects.toBeInstanceOf(UnsafeResponse);
  await expect(
    guardedClient(async () => ["8.8.8.8"], dial)(url, { form: "a".repeat(4097) }, signal, () => 0),
  ).rejects.toBeInstanceOf(UnsafeResponse);
  expect(dial).not.toHaveBeenCalled();
});
it("pins the checked address, verifies the hostname and checks DNS again per connection", async () => {
  const cert = createLanCertificate({
    role: "source",
    notBefore: DateTime.toDateUtc(DateTime.makeUnsafe("2020-01-01")),
    notAfter: DateTime.toDateUtc(DateTime.makeUnsafe("2049-01-01")),
  });
  const server = NodeHttps.createServer(
    { key: cert.keyPem, cert: cert.certificatePem },
    (req, res) => {
      if (req.url === "/unsized") {
        res.write("ok");
        res.end();
        return;
      }
      if (req.url === "/encoded") res.setHeader("content-encoding", "gzip");
      if (req.url === "/length") res.setHeader("content-length", "2");
      if (req.url === "/large") res.setHeader("x-large", "x".repeat(17000));
      if (req.url === "/chunked") {
        res.write("abc");
        res.end();
        return;
      }
      res.end("ok");
    },
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No loopback port");
    let answer = "8.8.8.8";
    const resolve = vi.fn(async () => [answer]);
    const client = guardedClient(resolve, (options, reply) => {
      answer = "127.0.0.1";
      expect(options.hostname).toBe("8.8.8.8");
      expect(options.agent).toBe(false);
      return NodeHttps.request(
        { ...options, hostname: "127.0.0.1", port: address.port, ca: cert.certificatePem },
        reply,
      );
    });
    expect((await client(url, get, signal, () => 2)).toString()).toBe("ok");
    expect(resolve).toHaveBeenCalledTimes(1);
    await expect(client(url, get, signal, () => 2)).rejects.toBeInstanceOf(UnsafeResponse);
    for (const invalid of [new URL("https://wrong.test/"), new URL("/large", url)]) {
      answer = "8.8.8.8";
      await expect(client(invalid, get, signal, () => 2)).rejects.toBeInstanceOf(TransportFailure);
    }
    for (const [path, size] of [
      ["/encoded", 2],
      ["/length", 3],
      ["/unsized", 16 * 1024 ** 2 + 1],
      ["/unsized", -1],
      ["/unsized", 1.5],
    ] as const) {
      answer = "8.8.8.8";
      await expect(client(new URL(path, url), get, signal, () => size)).rejects.toBeInstanceOf(
        UnsafeResponse,
      );
    }
    answer = "8.8.8.8";
    await expect(client(new URL("/chunked", url), get, signal, () => 2)).rejects.toBeInstanceOf(
      UnsafeResponse,
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it("falls back only before connect for POST and ranged GET and never replays a delivered POST", async () => {
  const cert = createLanCertificate({
    role: "source",
    notBefore: DateTime.toDateUtc(DateTime.makeUnsafe("2020-01-01")),
    notAfter: DateTime.toDateUtc(DateTime.makeUnsafe("2049-01-01")),
  });
  const seen: string[] = [];
  const server = NodeHttps.createServer(
    { key: cert.keyPem, cert: cert.certificatePem },
    (req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk.toString();
      });
      req.on("end", () => {
        seen.push([req.method, req.headers.range ?? body].join(" "));
        if (req.url === "/drop") req.socket.destroy();
        else res.end("ok");
      });
    },
  );
  const listen = async (s: NodeHttps.Server) => {
    await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve));
    const address = s.address();
    if (!address || typeof address === "string") throw new Error("Missing loopback port");
    return address.port;
  };
  const port = await listen(server);
  try {
    const closed = NodeHttps.createServer();
    const refused = await listen(closed);
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const v6 = "2606:4700:4700::1111",
      v4 = "8.8.8.8";
    const resolve = vi.fn(async () => [v6, v4]);
    const tried: string[] = [];
    const client = guardedClient(resolve, (options, reply) => {
      tried.push(String(options.hostname));
      expect(options.servername).toBe(url.hostname);
      expect(options.agent).toBe(false);
      return NodeHttps.request(
        {
          ...options,
          hostname: "127.0.0.1",
          port: options.hostname === v4 ? port : refused,
          ca: cert.certificatePem,
        },
        reply,
      );
    });
    const post = { form: "passcode=fixture" };
    for (const request of [post, get]) {
      expect((await client(url, request, signal, () => 2)).toString()).toBe("ok");
      expect(tried.splice(0)).toEqual([v6, v4]);
    }
    expect(seen).toEqual(["POST passcode=fixture", "GET bytes=0-1"]);
    resolve.mockResolvedValueOnce([v6, "1.1.1.1"]);
    await expect(client(url, post, signal, () => 2)).rejects.toBeInstanceOf(TransportFailure);
    expect(tried.splice(0)).toEqual([v6, "1.1.1.1"]);
    resolve.mockResolvedValueOnce([v4, v6]);
    await expect(client(new URL("/drop", url), post, signal, () => 2)).rejects.toBeInstanceOf(
      TransportFailure,
    );
    expect(tried).toEqual([v4]);
    expect(seen).toEqual(["POST passcode=fixture", "GET bytes=0-1", "POST passcode=fixture"]);
    expect(resolve).toHaveBeenCalledTimes(4);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
