// @effect-diagnostics nodeBuiltinImport:off - raw sockets speak SOCKS5 to the proxy.
import * as NodeNet from "node:net";

import { PREVIEW_BLOCKED_DESTINATION_MESSAGE } from "@specweave-studio/shared/preview";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import {
  checkedPreviewUrl,
  makePreviewEgressProxy,
  previewEgressArgs,
  type PreviewEgressRefusal,
  type ResolvedAddress,
} from "./previewEgressProxy.ts";

/** Sends a SOCKS5 greeting and request, and resolves with the reply code. */
const connectThrough = (port: number, target: Buffer, command = 1) =>
  new Promise<{ readonly code: number; readonly socket: NodeNet.Socket }>((resolve) => {
    const socket = NodeNet.connect(port, "127.0.0.1", () => {
      socket.write(Buffer.from([5, 1, 0]));
      socket.write(Buffer.concat([Buffer.from([5, command, 0]), target]));
    });
    socket.on("error", () => {});
    let received = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      received = Buffer.concat([received, chunk]);
      // Method selection (2 bytes) then the 10-byte reply.
      if (received.length >= 12) resolve({ code: received[3]!, socket });
    });
    socket.on("close", () => resolve({ code: received[3] ?? -1, socket }));
  });

const withPort = (head: Buffer, port: number) => {
  const tail = Buffer.alloc(2);
  tail.writeUInt16BE(port);
  return Buffer.concat([head, tail]);
};
const ipv4Target = (address: string, port: number) =>
  withPort(Buffer.from([1, ...address.split(".").map(Number)]), port);
const ipv6Target = (groups: ReadonlyArray<number>, port: number) => {
  const bytes = Buffer.alloc(17);
  bytes[0] = 4;
  groups.forEach((group, index) => bytes.writeUInt16BE(group, 1 + index * 2));
  return withPort(bytes, port);
};
const domainTarget = (host: string, port: number) =>
  withPort(Buffer.concat([Buffer.from([3, host.length]), Buffer.from(host, "latin1")]), port);

describe("the preview egress proxy", () => {
  const refusals: Array<PreviewEgressRefusal> = [];
  const lookups: Array<string> = [];
  const names: Record<string, ReadonlyArray<ResolvedAddress>> = {
    "metadata-alias.test": [
      { address: "169.254.169.254", family: 4 },
      { address: "fd00:ec2::254", family: 6 },
    ],
    "devbox.local": [
      { address: "fe80::1%lo0", family: 6 },
      { address: "127.0.0.1", family: 4 },
    ],
  };
  const proxy = makePreviewEgressProxy({
    lookup: async (host) => {
      lookups.push(host);
      const addresses = names[host];
      if (!addresses) throw new Error(`no test address for ${host}`);
      return addresses;
    },
    onRefused: (refusal) => refusals.push(refusal),
  });
  let proxyPort: number;
  let target: NodeNet.Server;
  let targetPort: number;

  beforeAll(async () => {
    proxyPort = await proxy.port();
    target = NodeNet.createServer((socket) => socket.end("hello"));
    await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
    targetPort = (target.address() as NodeNet.AddressInfo).port;
  });
  afterAll(async () => {
    await proxy.close();
    target.close();
  });

  it("starts once and reuses its port", async () => {
    expect(await proxy.port()).toBe(proxyPort);
  });

  it.each([
    ["link-local IPv4", ipv4Target("169.254.169.254", 80), "169.254.169.254"],
    ["the Alibaba metadata address", ipv4Target("100.100.100.200", 80), "100.100.100.200"],
    ["link-local IPv6", ipv6Target([0xfe80, 0, 0, 0, 0, 0, 0, 1], 80), "fe80:0:0:0:0:0:0:1"],
    [
      "the AWS IPv6 metadata address",
      ipv6Target([0xfd00, 0xec2, 0, 0, 0, 0, 0, 0x254], 80),
      "fd00:ec2:0:0:0:0:0:254",
    ],
    [
      "an IPv4-mapped metadata address",
      ipv6Target([0, 0, 0, 0, 0, 0xffff, 0xa9fe, 0xa9fe], 80),
      "0:0:0:0:0:ffff:a9fe:a9fe",
    ],
    [
      "a metadata address written as a name",
      domainTarget("169.254.169.254", 80),
      "169.254.169.254",
    ],
    [
      "a metadata host name",
      domainTarget("metadata.google.internal", 80),
      "metadata.google.internal",
    ],
  ])("refuses %s", async (_label, request, host) => {
    refusals.length = 0;
    const { code, socket } = await connectThrough(proxyPort, request);
    socket.destroy();
    expect(code).toBe(2);
    expect(refusals.map((refusal) => refusal.host)).toEqual([host]);
  });

  it("refuses a name only after resolving it, and names every blocked address", async () => {
    refusals.length = 0;
    const { code, socket } = await connectThrough(
      proxyPort,
      domainTarget("metadata-alias.test", 80),
    );
    socket.destroy();
    expect(code).toBe(2);
    expect(lookups).toContain("metadata-alias.test");
    expect(refusals).toEqual([
      { host: "metadata-alias.test", port: 80, addresses: ["169.254.169.254", "fd00:ec2::254"] },
    ]);
  });

  it("connects a name through its allowed addresses when others are blocked", async () => {
    refusals.length = 0;
    const { code, socket } = await connectThrough(
      proxyPort,
      domainTarget("devbox.local", targetPort),
    );
    expect(code).toBe(0);
    const greeting = await new Promise<string>((resolve) =>
      socket.once("data", (chunk) => resolve(chunk.toString())),
    );
    socket.destroy();
    expect(greeting).toBe("hello");
    expect(refusals).toEqual([]);
  });

  it("connects to a loopback literal", async () => {
    const { code, socket } = await connectThrough(proxyPort, ipv4Target("127.0.0.1", targetPort));
    socket.destroy();
    expect(code).toBe(0);
  });

  it("answers host unreachable, not refused, for a name that does not resolve", async () => {
    refusals.length = 0;
    const { code, socket } = await connectThrough(proxyPort, domainTarget("missing.test", 80));
    socket.destroy();
    expect(code).toBe(4);
    expect(refusals).toEqual([]);
  });

  it("refuses commands other than CONNECT", async () => {
    const { code, socket } = await connectThrough(proxyPort, ipv4Target("127.0.0.1", 80), 3);
    socket.destroy();
    expect(code).toBe(7);
  });
});

describe("previewEgressArgs", () => {
  it("subtracts Chromium's implicit bypass rules and lists loopback again", () => {
    expect(previewEgressArgs(4321)).toEqual([
      "--proxy-server=socks5://127.0.0.1:4321",
      "--proxy-bypass-list=<-loopback>,localhost,*.localhost,127.0.0.1/8,[::1],0.0.0.0",
    ]);
  });
});

describe("checkedPreviewUrl", () => {
  it.each([
    "169.254.169.254/latest/meta-data/",
    "http://0xa9fea9fe/",
    "http://[::ffff:169.254.169.254]/",
    "http://[fe80::1]:3000/",
    "http://metadata.google.internal/",
  ])("refuses %s with a short message", (url) => {
    expect(() => checkedPreviewUrl(url)).toThrow(PREVIEW_BLOCKED_DESTINATION_MESSAGE);
  });

  it.each([
    ["localhost:5173", "http://localhost:5173/"],
    ["http://192.168.1.20:3000", "http://192.168.1.20:3000/"],
    ["http://100.100.100.100/", "http://100.100.100.100/"],
    ["http://devbox.local:3000/", "http://devbox.local:3000/"],
  ])("normalises %s", (url, expected) => {
    expect(checkedPreviewUrl(url)).toBe(expected);
  });
});
