import { shareTokenPattern } from "@specweave-studio/shared/shareLink";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { HttpRouter, HttpServerResponse as Response, type HttpServerRequest } from "effect/http";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { ServerConfig } from "../config.ts";
import { BundleService } from "./BundleService.ts";
import { BundleStore } from "./BundleStore.ts";
import { canonicalBlobStore } from "./ZipWriter.ts";
import { parseResource, serveBundle, unavailable } from "./BundleViewHttp.ts";
import { commonHeaders, refusalHeaders } from "./bundlePolicy.ts";
import { dayMs, storedClientKey } from "./ShareEvents.ts";
import { byteRange } from "./rangeStream.ts";
import { linkClient, makeLinkLimits, tunnelPeer } from "./linkLimits.ts";
import { unlockSeconds } from "./linkSigning.ts";

type Request = HttpServerRequest.HttpServerRequest;
const rateLimited = (request: Request, seconds?: number) =>
  seconds !== undefined || request.method === "POST"
    ? Response.setHeader(unavailable(429), "retry-after", String(seconds ?? 60))
    : unavailable(429);
const cookieName = "persi-share";
function passcodePage(wrapper: string, head: boolean, status: 200 | 403 | 429 | 503 = 200) {
  const message =
    status === 403
      ? "The passcode did not match."
      : status === 503
        ? "This share is busy. Try again later."
        : status === 429
          ? "Too many attempts. Try again later."
          : "";
  const headers = {
    ...commonHeaders,
    ...(status === 503 ? { "retry-after": "1" } : {}),
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; form-action ${wrapper}/; frame-ancestors 'none'; base-uri 'none'`,
  };
  if (head) return Response.empty({ status, headers });
  return Response.text(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Open a shared bundle</title>
<style>body{font:1rem/1.5 system-ui;color:#172033;background:#f8fafc;margin:0}main{margin:12vh auto;max-width:28rem;padding:1.5rem}input,button{box-sizing:border-box;width:100%;margin-top:.75rem;padding:.8rem;border:1px solid #64748b;border-radius:.5rem;font:inherit}button{background:#244ea0;color:white;cursor:pointer}</style>
<main><strong>Persi</strong><h1>Open a shared bundle</h1>${message ? '<p role="alert">' + message + "</p>" : ""}<form method="post" action="${wrapper}/"><label>Six-word passcode<input name="passcode" type="password" autocomplete="off" required maxlength="512"></label><button>Open bundle</button></form></main></html>`,
    { headers, status },
  );
}
const readForm = (request: Request) =>
  Effect.gen(function* () {
    if (
      request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !==
      "application/x-www-form-urlencoded"
    )
      return 415 as const;
    if (Number(request.headers["content-length"]) > 4096) return 413 as const;
    const bytes = new Uint8Array(4096);
    let size = 0;
    yield* request.stream.pipe(
      Stream.runForEachWhile((part) =>
        Effect.sync(() => {
          const offset = size;
          size += part.byteLength;
          if (size > 4096) return false;
          bytes.set(part, offset);
          return true;
        }),
      ),
    );
    if (size > 4096) return 413 as const;
    const values = new URLSearchParams(new TextDecoder().decode(bytes.subarray(0, size))).getAll(
      "passcode",
    );
    return values.length === 1 ? values[0]! : "";
  });
const unlockCookie = (request: Request) =>
  request.headers.cookie
    ?.split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(cookieName + "="))
    ?.slice(cookieName.length + 1) ?? "";

export const makeRoutes = (compare?: Parameters<typeof makeLinkLimits>[1]) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const { sharing } = yield* BundleService;
      const store = yield* BundleStore;
      const config = yield* ServerConfig;
      const secrets = yield* ServerSecretStore.ServerSecretStore;
      const sql = yield* SqlClient.SqlClient;
      const limits = makeLinkLimits(sql, compare);
      const blobs = yield* Effect.promise(() =>
        canonicalBlobStore(config.shareBundlesDir, store.blobPath),
      );
      const handle = (request: Request) =>
        Effect.gen(function* () {
          if (!sharing || !tunnelPeer(request)) return unavailable();
          const { links, access: events } = sharing;
          const query = request.url.indexOf("?");
          const path = query < 0 ? request.url : request.url.slice(0, query);
          const match = /^\/s\/([^/]+)\/(.*)$/.exec(path);
          const token = match?.[1] ?? "";
          const id = shareTokenPattern.exec(token)?.[1];
          const address = linkClient(request);
          const ticket = id ? yield* links.gate.register(id) : null;
          const origin = yield* links.origin;
          if (!origin || request.headers.host?.toLowerCase() !== new URL(origin).host)
            return unavailable();
          const keyOf = yield* storedClientKey.pipe(
            Effect.provideService(ServerSecretStore.ServerSecretStore, secrets),
          );
          const now = yield* Clock.currentTimeMillis;
          const guessKey = keyOf("invalid", address, now);
          const signer = id ? yield* links.signer : null;
          if (!id || !ticket || !signer || signer.verify(token) !== id) {
            const allowed = yield* Effect.result(limits.guesses.gate(guessKey));
            if (allowed._tag === "Failure")
              return rateLimited(request, allowed.failure.retryAfterSeconds);
            yield* limits.guesses.recordFailure(guessKey);
            return unavailable();
          }
          const keyAt = (at: number) => keyOf(id, address, at);
          const tail = match![2]!;
          const unlocked = /^u\/([^/]+)\/(f\/.*)$/.exec(tail);
          const rangedZip =
            tail === "zip" && request.method === "GET" && request.headers.range !== undefined;
          const asset = rangedZip || tail.startsWith("f/") || !!unlocked;
          if (asset && !limits.requests(id, now, keyAt(now), keyAt(now - dayMs)))
            return rateLimited(request);
          // Only a syntactically possible resume may defer the start charge
          // until the actual archive length and strong ETag are available.
          const candidate = rangedZip
            ? byteRange(Number.MAX_SAFE_INTEGER, { range: request.headers.range! }, "")
            : null;
          const possibleResume = candidate?.status === 206 && candidate.start > 0;
          if ((!asset || (rangedZip && !possibleResume)) && !limits.requests(id, now))
            return rateLimited(request);
          const resolved = yield* sharing.resolveLink(id);
          if (!resolved || resolved.origin !== origin || ticket.stopped) return unavailable();
          const { grant, bundle } = resolved;
          const validator = request.headers["if-range"];
          const stale =
            possibleResume && validator !== undefined && validator !== '"' + grant.rootHash + '"';
          if (stale && !limits.requests(id, now)) return rateLimited(request);
          const target = { grantId: id, bundleId: grant.bundleId };
          const refused = (status = 403) =>
            events
              .afterCommit({ ...target, kind: "refused", clientKey: keyAt(now), outcome: "denied" })
              .pipe(Effect.as(unavailable(status)));
          const wrapper = origin + "/s/" + token;
          const resource = parseResource(
            unlocked ? unlocked[2]! : tail,
            query < 0 ? "" : request.url.slice(query),
          );
          if (!resource) return yield* refused(404);
          const { route } = resource;
          const privateLink = grant.channel === "private-link";
          const head = request.method === "HEAD";
          const live = links.origin.pipe(Effect.map((current) => current === origin));
          if (request.method === "POST" && privateLink && route === "wrapper" && query < 0) {
            if (yield* limits.blocked(target, keyAt, now)) return passcodePage(wrapper, false, 429);
            if (!signer.expiry(id, unlockCookie(request), now) && !(yield* limits.hashAvailable))
              return passcodePage(wrapper, false, 503);
            const code = yield* readForm(request);
            if (typeof code === "number") return unavailable(code);
            if (!(yield* live)) return unavailable();
            const submitted = yield* Clock.currentTimeMillis;
            if (ticket.stopped || submitted >= grant.expiresAt) return unavailable();
            if (signer.expiry(id, unlockCookie(request), submitted))
              return Response.redirect(wrapper + "/", { status: 303, headers: refusalHeaders });
            const result = yield* limits.attempt(target, keyAt, submitted, code);
            if (result === "unknown" || !(yield* live)) return unavailable();
            const at = yield* Clock.currentTimeMillis;
            if (ticket.stopped || at >= grant.expiresAt) return unavailable();
            if (typeof result === "object") return rateLimited(request, result.retryAfterSeconds);
            if (result === "miss") return passcodePage(wrapper, false, 403);
            if (result !== "ok") return passcodePage(wrapper, false, result === "busy" ? 503 : 429);
            return Response.redirect(wrapper + "/", {
              status: 303,
              headers: {
                ...refusalHeaders,
                "set-cookie": `${cookieName}=${signer.unlock(id, at)}; Path=/s/${token}/; HttpOnly; Secure; SameSite=Lax; Max-Age=${unlockSeconds}`,
              },
            });
          }
          if (request.method !== "GET" && !head) return unavailable(405);
          if (route === "zip" && grant.permission !== "copy") return yield* refused();
          let files = wrapper;
          let deadline = grant.expiresAt;
          if (privateLink) {
            // The opaque frame never authenticates via a cookie.
            const unlock =
              route === "entry"
                ? (unlocked?.[1] ?? "")
                : head && route === "wrapper"
                  ? ""
                  : unlockCookie(request);
            const expiry = signer.expiry(id, unlock, now, route === "entry" ? "frame" : "unlock");
            if (!expiry) {
              if (route === "wrapper") {
                if (yield* limits.blocked(target, keyAt, now))
                  return passcodePage(wrapper, head, 429);
                return passcodePage(wrapper, head);
              }
              if (route === "zip" && request.headers["sec-fetch-dest"] === "document")
                return Response.redirect(wrapper + "/", { status: 302, headers: refusalHeaders });
              return yield* refused();
            }
            deadline = Math.min(deadline, expiry);
            files += "/u/" + signer.frame(id, expiry);
          } else if (unlocked) return yield* refused(404);
          const visitor = yield* limits.visitor(id, now, keyAt);
          const denied = () =>
            ticket.stopped
              ? unavailable()
              : ticket.busy
                ? Response.setHeader(unavailable(429), "retry-after", "15")
                : unavailable(429);
          if (
            route === "zip" &&
            !(yield* links.gate.available(ticket, events, visitor, deadline, head))
          )
            return denied();
          const response = yield* serveBundle(
            request,
            blobs,
            bundle.manifest,
            {
              wrapper,
              files,
              permission: grant.permission,
              origin: "own",
              runScripts: true,
            },
            resource,
            possibleResume && !stale ? (resume) => resume || limits.requests(id, now) : undefined,
            { layouts: sharing.zipLayouts, current: () => !ticket.stopped },
          );
          if (!(yield* live) || ticket.stopped || (yield* Clock.currentTimeMillis) >= deadline)
            return unavailable();
          if (response.status === 403) return yield* refused();
          const length = response.headers["content-length"];
          const emptyFile =
            route === "entry" &&
            request.method === "GET" &&
            response.status === 200 &&
            length === "0";
          if (response.body._tag !== "Stream" && !emptyFile) return response;
          const transfer = yield* links.gate.transfer(
            ticket,
            grant,
            events,
            keyAt,
            route === "wrapper"
              ? "open"
              : route !== "zip"
                ? "file"
                : response.status === 206 &&
                    /^bytes [1-9]/.test(response.headers["content-range"] ?? "")
                  ? "resume"
                  : "zip",
            length === undefined ? undefined : Number(length),
            live,
            deadline,
            () => {
              // Node may be waiting for drain rather than pulling the next chunk.
              const source = request.source;
              if (source && typeof source === "object" && "socket" in source) {
                const socket = source.socket;
                if (
                  socket &&
                  typeof socket === "object" &&
                  "destroy" in socket &&
                  typeof socket.destroy === "function"
                )
                  socket.destroy();
              }
            },
            visitor,
          );
          if (!transfer) return denied();
          if (!(yield* transfer.valid)) return unavailable();
          if (response.body._tag !== "Stream") {
            // A successful empty file has no first chunk to record its access.
            const at = yield* Clock.currentTimeMillis;
            yield* events.recordAccess(target, keyAt(at), at, "file");
            return response;
          }
          return Response.stream(transfer.wrap(response.body.stream), {
            status: response.status,
            headers: response.headers,
          });
        }).pipe(
          Effect.catch(() => Effect.succeed(unavailable())),
          Effect.withTracerEnabled(false),
        );
      // HttpRouter expands this wildcard to include bare /s.
      return HttpRouter.add("*", "/s/*", handle);
    }),
  );
export const routes = makeRoutes();
export const layer = routes.pipe(Layer.provide(ServerSecretStore.layer));
