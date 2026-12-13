// @effect-diagnostics nodeBuiltinImport:off - a loopback stand-in for this machine's server.
import { LOOSE_FILE_GRANT_PATH } from "@specweave-studio/contracts";
import { DESKTOP_OWNER_PROOF_HEADER } from "@specweave-studio/shared/httpObservability";
import * as NodeHttp from "node:http";

import * as Effect from "effect/Effect";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { attachLooseFileGrants, requestLooseFileGrant } from "./DesktopLooseFileGrant.ts";

interface Seen {
  readonly method: string | undefined;
  readonly url: string | undefined;
  readonly headers: NodeHttp.IncomingHttpHeaders;
  readonly body: string;
}

let server: NodeHttp.Server | null = null;
afterEach(async () => {
  await new Promise<void>((done) => (server === null ? done() : server.close(() => done())));
  server = null;
});

const serve = async (reply: (seen: Seen) => { status: number; body: string } | "hang") => {
  const seen: Array<Seen> = [];
  server = NodeHttp.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const entry = { method: request.method, url: request.url, headers: request.headers, body };
      seen.push(entry);
      const answer = reply(entry);
      if (answer === "hang") return;
      response.writeHead(answer.status, { "content-type": "application/json" });
      response.end(answer.body);
    });
  });
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  const { port } = server.address() as { port: number };
  return { seen, url: new URL(`http://127.0.0.1:${port}`) };
};

describe("asking for a loose-file grant", () => {
  it("posts the path with the app's session and proof, and returns the grant", async () => {
    const { seen, url } = await serve(() => ({
      status: 200,
      body: JSON.stringify({ kind: "granted", grantId: "g".repeat(43) }),
    }));
    const answer = await requestLooseFileGrant({
      place: { httpBaseUrl: url, proof: "app-proof" },
      bearerToken: "app-token",
      path: "/boards/plan.excalidraw",
    });
    expect(answer).toEqual({ outcome: "granted", grantId: "g".repeat(43) });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: "POST", url: LOOSE_FILE_GRANT_PATH });
    expect(seen[0]!.headers.authorization).toBe("Bearer app-token");
    expect(seen[0]!.headers[DESKTOP_OWNER_PROOF_HEADER]).toBe("app-proof");
    // The path goes in the body, never in the address.
    expect(JSON.parse(seen[0]!.body)).toEqual({ path: "/boards/plan.excalidraw" });
  });

  it("takes no grant for a file a project owns, or when the server refuses or says nonsense", async () => {
    for (const [status, body, outcome] of [
      [200, JSON.stringify({ kind: "owned" }), "owned"],
      [403, JSON.stringify({ error: "forbidden" }), "refused"],
      [422, JSON.stringify({ reason: "link" }), "refused"],
      [200, "not json", "refused"],
      [200, JSON.stringify({ kind: "granted" }), "refused"],
    ] as const) {
      const { url } = await serve(() => ({ status, body }));
      expect(
        await requestLooseFileGrant({
          place: { httpBaseUrl: url, proof: "p" },
          bearerToken: "t",
          path: "/a.excalidraw",
        }),
      ).toEqual({ outcome });
      await new Promise<void>((done) => server!.close(() => done()));
      server = null;
    }
  });

  it("gives up after its time limit", async () => {
    const { url } = await serve(() => "hang");
    expect(
      await requestLooseFileGrant({
        place: { httpBaseUrl: url, proof: "p" },
        bearerToken: "t",
        path: "/a.excalidraw",
        timeoutMs: 50,
      }),
    ).toEqual({ outcome: "refused" });
    server!.closeAllConnections();
  });

  it("never sends the proof or the session anywhere but this machine", async () => {
    let called = false;
    const answer = await requestLooseFileGrant({
      place: { httpBaseUrl: new URL("https://example.com"), proof: "p" },
      bearerToken: "t",
      path: "/a.excalidraw",
      fetch: (async () => {
        called = true;
        return new Response("{}");
      }) as typeof fetch,
    });
    expect(answer).toEqual({ outcome: "refused" });
    expect(called).toBe(false);
  });
});

describe("what the main window is handed", () => {
  it("asks only for files the operating system delivered, never for a link", async () => {
    const asked: Array<string> = [];
    const requests = await Effect.runPromise(
      attachLooseFileGrants(
        [
          { kind: "file", path: "/loose.excalidraw" },
          { kind: "link", url: "studio://app/artifact?project=p&path=a.excalidraw" },
          { kind: "file", path: "/owned.excalidraw" },
        ],
        (path) =>
          Effect.sync(() => {
            asked.push(path);
            return path === "/loose.excalidraw" ? "grant" : null;
          }),
      ),
    );
    expect(asked).toEqual(["/loose.excalidraw", "/owned.excalidraw"]);
    expect(requests).toEqual([
      { kind: "file", path: "/loose.excalidraw", grantId: "grant" },
      { kind: "link", url: "studio://app/artifact?project=p&path=a.excalidraw" },
      { kind: "file", path: "/owned.excalidraw" },
    ]);
  });
});
