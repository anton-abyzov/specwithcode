import * as Clock from "effect/Clock";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ArtifactSnapshotId } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import { expect, it } from "@effect/vitest";
import * as ServerConfig from "../config.ts";
import { layerBrowserApiCors } from "../http.ts";
import { SnapshotStore } from "./SnapshotStore.ts";
import { layer, mintView } from "./SnapshotViewHttp.ts";

it("serves verified bytes only on a signed, framed inner request", async () => {
  const id = ArtifactSnapshotId.make("a".repeat(32));
  const page = "<script>alert(1)</script>";
  let reads = 0;
  const store = SnapshotStore.of({
    put: () => Effect.die("Unexpected write"),
    remove: () => Effect.die("Unexpected delete"),
    list: Effect.succeed([]),
    read: () =>
      Effect.sync(() => {
        reads++;
        return {
          manifest: {
            version: 1 as const,
            id,
            kind: "page" as const,
            title: "<Plan>",
            source: {},
            byteSize: page.length,
            sha256: "a".repeat(64),
            createdAt: "2026-01-01T00:00:00.000Z",
            origin: "received" as const,
            networkReferences: 0,
            homePathsReplaced: 0,
          },
          page: new TextEncoder().encode(page),
        };
      }),
  });
  const app = Layer.merge(layer, layerBrowserApiCors).pipe(
    Layer.provide(Layer.succeed(SnapshotStore, store)),
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "snapshot-http-" })),
    Layer.provide(NodeServices.layer),
  );
  const { handler, dispose } = HttpRouter.toWebHandler(app, { disableLogger: true });
  const request = (path: string, dest?: string, method = "GET") =>
    handler(
      new Request("https://backend.example" + path, {
        method,
        headers: {
          host: "backend.example",
          origin: "studio://app",
          "x-forwarded-proto": "https",
          ...(dest ? { "sec-fetch-dest": dest } : {}),
        },
      }),
    );
  try {
    const now = await Effect.runPromise(Clock.currentTimeMillis);
    const wrapper = mintView(id, false, now).relativeUrl;
    const inner = wrapper.replace("/snapshot.html", "/page/snapshot.html");
    expect((await request(wrapper, "iframe", "HEAD")).status).toBe(405);
    expect((await request(inner, "iframe", "HEAD")).status).toBe(405);
    expect((await request(inner)).status).toBe(403);
    expect((await request(inner, "image")).status).toBe(403);
    const redirect = await request(inner, "document");
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("location")).toBe(wrapper);
    expect((await request(inner.replace(".0.", ".1."), "iframe")).status).toBe(404);
    expect((await request(mintView(id, false, now - 301000).relativeUrl, "iframe")).status).toBe(
      404,
    );
    expect(reads).toBe(0);
    const outer = await request(wrapper, "iframe");
    expect(outer.headers.get("content-security-policy")).toContain(
      "frame-src https://backend.example" + inner + ";",
    );
    expect(outer.headers.has("access-control-allow-origin")).toBe(false);
    const html = await outer.text();
    expect(html).toContain('sandbox=""');
    expect(html).not.toContain(page);
    const response = await request(inner, "iframe");
    expect(response.headers.get("content-security-policy")).toContain("script-src 'none'");
    expect(response.headers.get("vary")).toContain("Sec-Fetch-Dest");
    expect(response.headers.has("access-control-allow-origin")).toBe(false);
    expect(await response.text()).toBe(page);
    expect(reads).toBe(2);
  } finally {
    await dispose();
  }
});
