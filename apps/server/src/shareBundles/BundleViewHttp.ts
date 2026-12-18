// @effect-diagnostics nodeBuiltinImport:off -- process-local HMACs and the stored signed manifest.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeUtil from "node:util";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  SHARE_BUNDLE_LIMITS,
  type ShareBundleId,
  type ShareBundleManifest,
  type ShareBundleOrigin,
} from "@specweave-studio/contracts";
import {
  shareBundlePath,
  SHARE_BUNDLE_MAX_PATH_BYTES,
} from "@specweave-studio/shared/shareBundlePath";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { appAncestors } from "../artifactSnapshots/snapshotPolicy.ts";
import { openMediaFile } from "../assets/MediaFile.ts";
import * as ServerConfig from "../config.ts";
import { BundleStore, shareBundleRootHash } from "./BundleStore.ts";
import { canonicalJson, verifyManifest } from "./BundleSigning.ts";
import {
  attachment,
  refusalHeaders,
  byFolder,
  entryDestination,
  entryHeaders,
  openAddress,
  wrapperDocument,
  wrapperHeaders,
  type Viewing,
} from "./bundlePolicy.ts";
import { bundleType } from "./bundleTypes.ts";
import { byteRange, rangeResponse } from "./rangeStream.ts";
import { canonicalBlobStore, readBlobs } from "./ZipWriter.ts";
import { topFolder, zipLayout, type ZipLayout } from "./zipLayout.ts";

const prefix = "/api/share-bundles/view";
const key = NodeCrypto.randomBytes(32);
const sign = (claim: string) => NodeCrypto.createHmac("sha256", key).update(claim).digest("hex");

export function mintView(
  manifest: Pick<ShareBundleManifest, "id" | "rootHash">,
  origin: ShareBundleOrigin,
  runScripts: boolean,
  now: number,
) {
  const scripts = origin === "own" || runScripts;
  const expiresAt = now + 12 * 60 * 60 * 1000;
  const claim = [manifest.id, manifest.rootHash, origin, Number(scripts), expiresAt].join(".");
  return { relativeUrl: prefix + "/" + claim + "." + sign(claim) + "/", scripts, expiresAt };
}

// Use the raw target. URL.pathname would first remove encoded dot segments.
function parseTarget(target: string, now: number) {
  const query = target.indexOf("?");
  const path = query < 0 ? target : target.slice(0, query);
  if (!path.startsWith(prefix + "/")) return null;
  const match =
    /^(([a-f0-9]{32})\.([a-f0-9]{64})\.(own|received)\.([01])\.(\d{13}))\.([a-f0-9]{64})\/(.*)$/.exec(
      path.slice(prefix.length + 1),
    );
  if (!match) return null;
  const [, claim, id, rootHash, origin, flag, expiry, mac, tail] = match;
  if (
    !claim ||
    !mac ||
    tail === undefined ||
    Number(expiry) <= now ||
    !NodeCrypto.timingSafeEqual(Buffer.from(mac), Buffer.from(sign(claim)))
  )
    return null;
  const base = prefix + "/" + claim + "." + mac;
  const resource = parseResource(tail, query < 0 ? "" : target.slice(query));
  if (!resource) return null;
  return {
    id: id as ShareBundleId,
    rootHash,
    origin,
    scripts: flag === "1",
    base,
    ...resource,
  };
}
export function parseResource(tail: string, query: string) {
  const route: "entry" | "wrapper" | "zip" | null =
    tail === "" ? "wrapper" : tail === "zip" ? "zip" : tail.startsWith("f/") ? "entry" : null;
  if (!route) return null;
  let selected: string | undefined;
  if (route === "entry" || query !== "") {
    if (route !== "entry" && (route !== "wrapper" || !query.startsWith("?open="))) return null;
    const raw = route === "entry" ? tail.slice(2) : query.slice(6);
    if (
      raw.length > 3 * SHARE_BUNDLE_MAX_PATH_BYTES ||
      /%2f|[\\#]/i.test(raw) ||
      (route === "wrapper" && raw.includes("&"))
    )
      return null;
    try {
      selected = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (!shareBundlePath(selected).ok) return null;
  }
  return { route, selected };
}
export const unavailable = (status = 404) =>
  HttpServerResponse.empty({
    status,
    headers: { ...refusalHeaders, ...(status === 405 ? { allow: "GET, HEAD" } : {}) },
  });

// Match openMediaFile's JS realpath (the native binding expands Windows
// short names differently). Resolve only the configured root, never a member.
const realPath = NodeUtil.promisify(NodeFS.realpath);
export type VerifiedLayouts = Map<
  ShareBundleId,
  { rootHash: string; title: string; stamp: string; layout: ZipLayout }
>;
const validEntries = (manifest: ShareBundleManifest) =>
  manifest.entries.length <= SHARE_BUNDLE_LIMITS.maxEntries &&
  manifest.entries.every((e) => Number.isSafeInteger(e.size) && shareBundlePath(e.path).ok) &&
  shareBundleRootHash(manifest.entries) === manifest.rootHash;

const verifiedLayout = (
  path: string,
  manifest: ShareBundleManifest,
  cache?: { layouts: VerifiedLayouts; current: () => boolean },
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const signature = yield* openMediaFile(path);
      if (!signature || signature.info.size > 64n * 1024n * 1024n) return null;
      const { dev, ino, ctimeNs, mtimeNs, size } = signature.info;
      const stamp = [dev, ino, ctimeNs, mtimeNs, size].join(":");
      const hit = cache?.layouts.get(manifest.id);
      // Serve only the previously verified layout, never members from a fresh
      // unverified manifest. Authorization and requested blob checks stay live.
      if (
        hit &&
        hit.rootHash === manifest.rootHash &&
        hit.title === manifest.title &&
        hit.stamp === stamp
      )
        return hit.layout;
      if (!validEntries(manifest)) return null;
      const signed = yield* Effect.tryPromise(() => signature.handle.readFile());
      const verified = verifyManifest(signed);
      if (!verified || canonicalJson(verified) !== canonicalJson(manifest)) return null;
      const layout = zipLayout(manifest, signed);
      if (cache?.current() && signed.length + 2 * layout.directory.length <= 16 * 1024 * 1024) {
        const { layouts } = cache;
        layouts.delete(manifest.id);
        if (layouts.size >= 4) layouts.delete(layouts.keys().next().value!);
        layouts.set(manifest.id, {
          rootHash: manifest.rootHash,
          title: manifest.title,
          stamp,
          layout,
        });
      }
      return layout;
    }),
  );

// A lazy zip reader cannot turn a missing member into a 404 after headers
// have gone out. Check metadata only for members whose bytes will be sent.
// ZipWriter rechecks the size on the descriptor it actually streams.
async function intactRange(
  layout: ZipLayout,
  blobPath: BundleStore["Service"]["blobPath"],
  headers: Readonly<Record<string, string>>,
  rootHash: string,
  signal: AbortSignal,
) {
  const { start, end } = byteRange(layout.length, headers, '"' + rootHash + '"');
  for (const member of layout.members) {
    if (member.dataOffset >= end) break;
    if (!member.sha256 || member.dataOffset + member.size <= start) continue;
    signal.throwIfAborted();
    const path = blobPath(member.sha256);
    if (!path || (await realPath(path)) !== path) return false;
    const info = await NodeFSP.lstat(path);
    if (!info.isFile() || info.size !== member.size) return false;
  }
  return true;
}

export const makeLayer = (now: Effect.Effect<number>) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const store = yield* BundleStore;
      const config = yield* ServerConfig.ServerConfig;
      const { root, blobPath } = yield* Effect.promise(() =>
        canonicalBlobStore(config.shareBundlesDir, store.blobPath),
      );
      const ancestors = appAncestors(
        config.devUrl ? [config.devUrl.origin, ...config.devAllowedOrigins] : [],
      );
      return HttpRouter.add("*", `${prefix}/*`, (request) =>
        Effect.gen(function* () {
          if (request.method !== "GET" && request.method !== "HEAD") return unavailable(405);
          const parsed = parseTarget(request.url, yield* now);
          if (!parsed) return unavailable();
          const url = HttpServerRequest.toURL(request);
          if (
            Option.isNone(url) ||
            !/^https?:$/.test(url.value.protocol) ||
            url.value.username ||
            url.value.password ||
            !/^[a-z0-9.\-[\]:]+$/i.test(url.value.host)
          )
            return unavailable();
          const folder = NodePath.join(root, "bundles", parsed.id);
          if ((yield* Effect.tryPromise(() => realPath(folder))) !== folder) return unavailable();
          const { manifest, local } = yield* store.get(parsed.id);
          if (
            local.origin !== parsed.origin ||
            manifest.id !== parsed.id ||
            manifest.rootHash !== parsed.rootHash
          )
            return unavailable();
          const base = url.value.origin + parsed.base;
          const view: Viewing = {
            wrapper: base,
            files: base,
            origin: local.origin,
            runScripts: parsed.scripts,
            appAncestors: ancestors,
            permission: "copy",
          };
          return yield* serveBundle(request, { root, blobPath }, manifest, view, parsed);
        }).pipe(Effect.catch(() => Effect.succeed(unavailable()))),
      );
    }),
  );

export const layer = makeLayer(Clock.currentTimeMillis);

// Pull one bounded UTF-8 buffer per gate check. encodeInto leaves a code
// point intact when there is too little room at the end of the buffer.
function* linkWrapperChunks(html: Iterable<string>) {
  const encoder = new TextEncoder();
  const size = 24 * 1024;
  let buffer = new Uint8Array(size);
  let used = 0;
  for (let piece of html) {
    while (piece.length) {
      const { read, written } = encoder.encodeInto(piece, buffer.subarray(used));
      used += written;
      if (read === piece.length) break;
      yield buffer.subarray(0, used);
      buffer = new Uint8Array(size);
      used = 0;
      piece = piece.slice(read);
    }
  }
  if (used) yield buffer.subarray(0, used);
}

/** Shared after the caller has checked its own capability and local provenance. */
export const serveBundle = (
  request: HttpServerRequest.HttpServerRequest,
  { root, blobPath }: Awaited<ReturnType<typeof canonicalBlobStore>>,
  manifest: ShareBundleManifest,
  view: Viewing,
  parsed: NonNullable<ReturnType<typeof parseResource>>,
  allowZip?: (resume: boolean) => boolean,
  cache?: { layouts: VerifiedLayouts; current: () => boolean },
) =>
  Effect.gen(function* () {
    const folder = NodePath.join(root, "bundles", manifest.id);
    if ((yield* Effect.tryPromise(() => realPath(folder))) !== folder) return unavailable();
    if (parsed.route === "zip") {
      const layout = yield* verifiedLayout(
        NodePath.join(folder, "persi-share.json"),
        manifest,
        cache,
      );
      if (!layout) return unavailable();
      if (allowZip) {
        const range = byteRange(layout.length, request.headers, '"' + manifest.rootHash + '"');
        if (!allowZip(range.status === 206 && range.start > 0)) return unavailable(429);
      }
      if (
        !(yield* Effect.tryPromise((signal) =>
          intactRange(layout, blobPath, request.headers, manifest.rootHash, signal),
        ))
      )
        return unavailable();
      return rangeResponse(
        request,
        {
          ...refusalHeaders,
          "content-type": "application/zip",
          "content-disposition": attachment(topFolder(manifest.title) + ".zip"),
        },
        manifest.rootHash,
        { layout, read: readBlobs(blobPath) },
      );
    }
    if (!validEntries(manifest)) return unavailable();
    const path = parsed.selected ?? manifest.startPage ?? manifest.entries[0]?.path;
    const entry = manifest.entries.find((e) => e.path === path);
    if (!entry) return unavailable();
    if (parsed.route === "wrapper") {
      const headers: Record<string, string> = wrapperHeaders(view);
      if (request.method === "HEAD") return HttpServerResponse.empty({ status: 200, headers });
      // Store.get decodes a fresh manifest per request. Reuse its array only on
      // the wrapper branch, after verification, never changing zip member order.
      const rows = manifest.entries as Array<(typeof manifest.entries)[number]>;
      rows.sort(byFolder);
      // Check the known length against the remaining budget before headers. Count
      // without buffering a potentially large list or changing in-app headers.
      const render = () => wrapperDocument(view, manifest.title, rows, entry.path);
      if (view.appAncestors === undefined) {
        let length = 0;
        for (const piece of render()) length += Buffer.byteLength(piece);
        headers["content-length"] = String(length);
        return HttpServerResponse.stream(
          Stream.fromIterable(linkWrapperChunks(render()), { chunkSize: 1 }),
          { headers },
        );
      }
      const html = render();
      return HttpServerResponse.stream(
        Stream.fromIterable(html, { chunkSize: 32 }).pipe(Stream.encodeText),
        { headers },
      );
    }
    const destination = entryDestination(request.headers["sec-fetch-dest"]);
    if (destination === 302)
      return HttpServerResponse.redirect(openAddress(view, entry.path), {
        status: 302,
        headers: refusalHeaders,
      });
    const type = bundleType(entry.path, view.runScripts, view.permission);
    if (destination === 403 || !type.allowed) return unavailable(403);
    const blob = blobPath(entry.sha256);
    if (!blob) return unavailable();
    const file = yield* openMediaFile(blob);
    if (!file || file.info.size !== BigInt(entry.size)) return unavailable();
    return rangeResponse(request, entryHeaders(view, type, entry.path), manifest.rootHash, {
      file,
      ranged: type.ranged,
    });
  });
