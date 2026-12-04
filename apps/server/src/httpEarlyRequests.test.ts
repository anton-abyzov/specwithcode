// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalTimers:off - the test drives a real Node HTTP server on a loopback port.
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodeNetRuntime from "node:net";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { holdEarlyHttpRequests, MAX_EARLY_HTTP_REQUESTS } from "./httpEarlyRequests.ts";

const servers: Array<NodeHttp.Server> = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    ),
  );
});

async function listen(): Promise<{ readonly server: NodeHttp.Server; readonly url: string }> {
  const server = holdEarlyHttpRequests(NodeHttp.createServer());
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as NodeNet.AddressInfo;
  return { server, url: `http://127.0.0.1:${port}` };
}

const requestsSeen = (server: NodeHttp.Server, count: number) =>
  new Promise<void>((resolve) => {
    let seen = 0;
    server.on("connection", (socket) => {
      socket.once("data", () => {
        seen += 1;
        if (seen === count) resolve();
      });
    });
  });

describe("holdEarlyHttpRequests", () => {
  it("answers a request that arrived before the handler was attached", async () => {
    const { server, url } = await listen();
    const arrived = requestsSeen(server, 2);
    const early = [fetch(`${url}/first`), fetch(`${url}/second`)];
    await arrived;
    await new Promise<void>((resolve) => setImmediate(resolve));

    server.on("request", (request, response) => {
      response.end(`handled ${request.url}`);
    });

    const bodies = await Promise.all(early.map(async (response) => (await response).text()));
    expect(bodies).toEqual(["handled /first", "handled /second"]);
  });

  it("passes later requests straight to the handler, once each", async () => {
    const { server, url } = await listen();
    let handled = 0;
    server.on("request", (_request, response) => {
      handled += 1;
      response.end("ok");
    });

    expect(await (await fetch(url)).text()).toBe("ok");
    expect(await (await fetch(url)).text()).toBe("ok");
    expect(handled).toBe(2);
    expect(server.listenerCount("newListener")).toBe(0);
  });

  it("skips a request whose client went away while it waited", async () => {
    const { server, url } = await listen();
    const arrived = requestsSeen(server, 1);
    const abort = new AbortController();
    const gone = fetch(`${url}/gone`, { signal: abort.signal }).catch(() => "aborted");
    await arrived;
    await new Promise<void>((resolve) => setImmediate(resolve));
    const closed = new Promise<void>((resolve) => server.once("connection", () => resolve()));
    abort.abort();
    expect(await gone).toBe("aborted");

    const handledUrls: Array<string | undefined> = [];
    const kept = fetch(`${url}/kept`);
    await closed;
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    server.on("request", (request, response) => {
      handledUrls.push(request.url);
      response.end("ok");
    });

    expect(await (await kept).text()).toBe("ok");
    expect(handledUrls).toEqual(["/kept"]);
  });

  it("gives the place of a client that went away to the next one", async () => {
    const { server, url } = await listen();
    const { port } = server.address() as NodeNet.AddressInfo;
    for (let index = 0; index < MAX_EARLY_HTTP_REQUESTS; index += 1) {
      // One raw request per connection, closed by the client once the server has read it.
      const serverSide = new Promise<NodeNet.Socket>((resolve) =>
        server.once("connection", (socket) => socket.once("data", () => resolve(socket))),
      );
      const client = NodeNetRuntime.connect(port, "127.0.0.1");
      client.on("error", () => undefined);
      client.write(`GET /gone-${index} HTTP/1.1\r\nHost: early\r\n\r\n`);
      const socket = await serverSide;
      const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
      client.destroy();
      await closed;
    }
    await new Promise<void>((resolve) => setImmediate(resolve));

    const arrived = requestsSeen(server, 1);
    const kept = fetch(`${url}/kept`);
    await arrived;
    await new Promise<void>((resolve) => setImmediate(resolve));
    server.on("request", (request, response) => {
      response.end(`handled ${request.url}`);
    });
    const response = await kept;
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("handled /kept");
  });

  it("frees every place of a client that went away with several requests waiting", async () => {
    const { server, url } = await listen();
    const { port } = server.address() as NodeNet.AddressInfo;
    // A second request that kept its place after its client left would, over
    // this many connections, leave a single place for everyone who comes next.
    for (let index = 0; index < MAX_EARLY_HTTP_REQUESTS; index += 1) {
      // Two requests on one connection: the second waits behind the first.
      const serverSide = new Promise<NodeNet.Socket>((resolve) =>
        server.once("connection", (socket) => socket.once("data", () => resolve(socket))),
      );
      const client = NodeNetRuntime.connect(port, "127.0.0.1");
      client.on("error", () => undefined);
      const one = `GET /gone-${index} HTTP/1.1\r\nHost: early\r\n\r\n`;
      client.write(one + one);
      const socket = await serverSide;
      // Both requests came in one write; let the server take them in.
      await new Promise<void>((resolve) => setImmediate(resolve));
      const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
      client.destroy();
      await closed;
    }
    await new Promise<void>((resolve) => setImmediate(resolve));

    const arrived = requestsSeen(server, 2);
    const kept = [fetch(`${url}/kept-1`), fetch(`${url}/kept-2`)];
    await arrived;
    await new Promise<void>((resolve) => setImmediate(resolve));
    server.on("request", (request, response) => {
      response.end(`handled ${request.url}`);
    });
    const responses = await Promise.all(kept);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
  });

  it("answers 503 once too many requests are waiting", async () => {
    const { server, url } = await listen();
    const arrived = requestsSeen(server, MAX_EARLY_HTTP_REQUESTS);
    const waiting = Array.from({ length: MAX_EARLY_HTTP_REQUESTS }, (_, index) =>
      fetch(`${url}/${index}`),
    );
    await arrived;
    await new Promise<void>((resolve) => setImmediate(resolve));

    const refused = await fetch(`${url}/over`);
    expect(refused.status).toBe(503);
    expect(refused.headers.get("retry-after")).toBe("1");

    server.on("request", (_request, response) => {
      response.end("ok");
    });
    const statuses = await Promise.all(waiting.map(async (response) => (await response).status));
    expect(statuses.every((status) => status === 200)).toBe(true);
  });
});
