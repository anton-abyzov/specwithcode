// @effect-diagnostics nodeBuiltinImport:off globalFetch:off - serves real pages and sockets to a real browser, whose pages call fetch.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { BrowserContext } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { ServerBrowserContexts } from "./ServerBrowserContexts.ts";
import {
  makePreviewEgressProxy,
  type PreviewEgressRefusal,
  type ResolvedAddress,
} from "./previewEgressProxy.ts";

// Real-browser tests run only when this names a chrome-headless-shell, for
// example one Studio installed under <Studio home>/tools/chrome-headless-shell.
const executable = process.env.STUDIO_TEST_HEADLESS_SHELL;

const METADATA = "169.254.169.254";

/** A private LAN address this machine holds, if any, to serve a page on. */
const lanAddress = Object.values(NodeOS.networkInterfaces())
  .flat()
  .find(
    (entry) =>
      entry?.family === "IPv4" &&
      !entry.internal &&
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address),
  )?.address;

/** Answers a WebSocket upgrade and sends one text frame. */
const greetWebSocket = (request: NodeHttp.IncomingMessage, socket: NodeNet.Socket) => {
  const accept = NodeCrypto.createHash("sha1")
    .update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");
  socket.write(
    `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  const text = Buffer.from("socket-ok");
  socket.write(Buffer.concat([Buffer.from([0x81, text.length]), text]));
};

const serve = (host: string) =>
  new Promise<NodeHttp.Server>((resolve) => {
    const server = NodeHttp.createServer((request, response) => {
      if (request.url === "/redirect") {
        response.writeHead(302, { location: `http://${METADATA}/latest/meta-data/` });
        return void response.end();
      }
      response.writeHead(200, { "content-type": "text/html" });
      response.end("<!doctype html><title>preview-ok</title><p>served</p>");
    });
    server.on("upgrade", greetWebSocket);
    server.listen(0, host, () => resolve(server));
  });

const portOf = (server: NodeHttp.Server) => (server.address() as NodeNet.AddressInfo).port;

describe.skipIf(!executable)("the preview browser's egress guard", () => {
  const refusals: Array<PreviewEgressRefusal> = [];
  const lookups: Array<string> = [];
  const names: Record<string, ReadonlyArray<ResolvedAddress>> = {
    "metadata-alias.test": [{ address: METADATA, family: 4 }],
    "devbox.local": [
      { address: "fe80::1", family: 6 },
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
  const profilesDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studio-egress-"));
  const pool = new ServerBrowserContexts({
    profilesDir,
    executable: async () => executable!,
    egressProxy: proxy,
  });
  let loopback: NodeHttp.Server;
  let lan: NodeHttp.Server | undefined;
  let context: BrowserContext;
  let origin: string;

  const refusedHosts = () => refusals.map((refusal) => refusal.host);

  beforeAll(async () => {
    loopback = await serve("127.0.0.1");
    origin = `http://127.0.0.1:${portOf(loopback)}`;
    if (lanAddress) lan = await serve(lanAddress);
    context = await pool.contextFor("default", "egress-test");
  }, 60_000);

  afterAll(async () => {
    await pool.close();
    loopback?.close();
    lan?.close();
    NodeFS.rmSync(profilesDir, { recursive: true, force: true });
  });

  it("loads a page from a loopback server", async () => {
    const page = await context.newPage();
    await page.goto(`${origin}/`);
    expect(await page.title()).toBe("preview-ok");
    await page.close();
  });

  it("refuses a redirect hop to a metadata address", async () => {
    refusals.length = 0;
    const page = await context.newPage();
    await expect(page.goto(`${origin}/redirect`, { timeout: 15_000 })).rejects.toThrow(/ERR_/);
    expect(refusedHosts()).toContain(METADATA);
    await page.close();
  });

  it("refuses a name that resolves to a metadata address", async () => {
    refusals.length = 0;
    const page = await context.newPage();
    await expect(
      page.goto("http://metadata-alias.test/latest/meta-data/", { timeout: 15_000 }),
    ).rejects.toThrow(/ERR_/);
    expect(lookups).toContain("metadata-alias.test");
    expect(refusals).toContainEqual(
      expect.objectContaining({ host: "metadata-alias.test", addresses: [METADATA] }),
    );
    await page.close();
  });

  it("refuses a page's fetch and WebSocket to blocked literals", async () => {
    refusals.length = 0;
    const page = await context.newPage();
    await page.goto(`${origin}/`);
    const outcome = await page.evaluate(async () => {
      const fetched = await fetch("http://169.254.169.254/latest/meta-data/", { mode: "no-cors" })
        .then(() => "loaded")
        .catch(() => "failed");
      const socket = await new Promise<string>((resolve) => {
        const ws = new WebSocket("ws://[fd00:ec2::254]/");
        ws.addEventListener("open", () => resolve("open"));
        ws.addEventListener("error", () => resolve("failed"));
      });
      return { fetched, socket };
    });
    expect(outcome).toEqual({ fetched: "failed", socket: "failed" });
    expect(refusedHosts()).toEqual(expect.arrayContaining([METADATA, "fd00:ec2::254"]));
    await page.close();
  });

  it("still reaches localhost, *.localhost, a .local name and a loopback WebSocket", async () => {
    refusals.length = 0;
    const port = portOf(loopback);
    const page = await context.newPage();
    for (const url of [
      `http://localhost:${port}/`,
      `http://app.localhost:${port}/`,
      `http://devbox.local:${port}/`,
    ]) {
      await page.goto(url);
      expect(await page.title()).toBe("preview-ok");
    }
    const message = await page.evaluate(
      (socketUrl) =>
        new Promise<string>((resolve) => {
          const ws = new WebSocket(socketUrl);
          ws.addEventListener("message", (event) => resolve(String(event.data)));
          ws.addEventListener("error", () => resolve("failed"));
        }),
      `ws://127.0.0.1:${port}/hmr`,
    );
    expect(message).toBe("socket-ok");
    expect(lookups).toContain("devbox.local");
    expect(refusals).toEqual([]);
    await page.close();
  });

  it.skipIf(!lanAddress)("still reaches a server on a private LAN address", async () => {
    refusals.length = 0;
    const page = await context.newPage();
    await page.goto(`http://${lanAddress}:${portOf(lan!)}/`);
    expect(await page.title()).toBe("preview-ok");
    expect(refusals).toEqual([]);
    await page.close();
  });

  it("guards a persistent profile's browser too", async () => {
    refusals.length = 0;
    const persistent = await pool.contextFor("egress-profile");
    const page = await persistent.newPage();
    await page.goto(`${origin}/`);
    expect(await page.title()).toBe("preview-ok");
    await expect(page.goto(`${origin}/redirect`, { timeout: 15_000 })).rejects.toThrow(/ERR_/);
    expect(refusedHosts()).toContain(METADATA);
    await persistent.close();
  });
});
