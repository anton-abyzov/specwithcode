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
  for (const value of [
    "http://example.test",
    "https://127.0.0.1",
    "https://user@example.test",
    "https://example.test:44",
  ])
    await expect(
      guardedClient(async () => [], dial)(new URL(value), get, signal, () => 2),
    ).rejects.toBeInstanceOf(UnsafeResponse);
  await expect(
    guardedClient(async () => [], dial)(url, { form: "a".repeat(4097) }, signal, () => 0),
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
    answer = "8.8.8.8";
    await expect(client(new URL("/chunked", url), get, signal, () => 2)).rejects.toBeInstanceOf(
      UnsafeResponse,
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
