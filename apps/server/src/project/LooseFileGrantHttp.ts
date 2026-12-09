/**
 * `POST /api/loose-files/grant` (1728 D-03): the desktop app's main process
 * asks for a one-file grant on a board the operating system handed it.
 *
 * Only that process gets one. The request must come straight from this
 * machine, carry the desktop app's own session (`isOwnApp`) with the file
 * write scope, and carry the app's proof in `x-specwithcode-desktop-proof`:
 * the owner proof for an installed service, or the host proof of the launch
 * secret for a backend the app started, as screen sharing checks it. The
 * app's window holds neither, so a page, a link, a tool or another machine
 * cannot make a grant. The body is JSON `{ path }`; a file a live project owns
 * gets no grant and opens in its project. Neither the id, the proof nor the
 * token is ever logged.
 *
 * @module project/LooseFileGrantHttp
 */
import {
  AuthFilesystemWriteScope,
  LOOSE_FILE_GRANT_MAX_PATH_LENGTH,
  LOOSE_FILE_GRANT_PATH,
  type LooseFileGrantResponse,
} from "@specweave-studio/contracts";
import * as ByteSize from "effect/ByteSize";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";

import { DESKTOP_OWNER_VERIFIER_SECRET, desktopOwnerProofOf } from "../auth/deviceApprover.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { isOwnApp, ownAppProofKind } from "../auth/personDevice.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { parseJson } from "../json.ts";
import * as LooseFileGrants from "./LooseFileGrants.ts";
import { SharedProjectPathResolver } from "./SharedProjectPathResolver.ts";

/** A path of 4,096 characters, escaped, with room to spare. */
const MAX_BODY_BYTES = 32 * 1024;

export interface LooseFileGrantAnswer {
  readonly status: number;
  readonly body: LooseFileGrantResponse | { readonly error: string; readonly reason?: string };
}

const REASONS: Record<
  Exclude<LooseFileGrants.LooseFileInspection, { ok: true }>["reason"],
  string
> = {
  not_absolute: "Only a full path on this machine can be opened for editing.",
  too_long: "The path is too long.",
  not_board: "Only Excalidraw whiteboards (.excalidraw) can be opened for editing this way.",
  protected: "This is a protected credential or app state file, so the app does not open it.",
  link: "The file is a link, so the app does not open it for editing.",
  hard_link: "The file has more than one name, so the app does not open it for editing.",
  not_file: "Only a regular file can be opened for editing.",
  missing: "The file is not there.",
};

/**
 * The route's decision, apart from HTTP. `caller` is judged by the route from
 * the request: every check on who is asking runs before the path is looked at,
 * and none of them reads the disk.
 */
export async function answerLooseFileGrant(input: {
  readonly caller: {
    readonly ownApp: boolean;
    readonly proofHolds: boolean;
    readonly canWrite: boolean;
  };
  readonly body: unknown;
  readonly inspect: (path: string) => Promise<LooseFileGrants.LooseFileInspection>;
  /** Whether a live project owns the real path; `protected` when the resolver will not look at it. */
  readonly owner: (realPath: string) => Promise<"owned" | "free" | "protected">;
  readonly issue: (realPath: string, openedPath: string) => Promise<string>;
}): Promise<LooseFileGrantAnswer> {
  const { caller } = input;
  if (!caller.ownApp || !caller.proofHolds || !caller.canWrite)
    return { status: 403, body: { error: "forbidden" } };
  const path =
    typeof input.body === "object" && input.body !== null && "path" in input.body
      ? (input.body as { readonly path: unknown }).path
      : undefined;
  if (typeof path !== "string")
    return { status: 400, body: { error: "Send the file's full path as { path }." } };
  if (path.length > LOOSE_FILE_GRANT_MAX_PATH_LENGTH)
    return { status: 422, body: { error: REASONS.too_long, reason: "too_long" } };
  const inspection = await input.inspect(path);
  if (!inspection.ok)
    return { status: 422, body: { error: REASONS[inspection.reason], reason: inspection.reason } };
  const owner = await input.owner(inspection.realPath);
  if (owner === "protected")
    return { status: 422, body: { error: REASONS.protected, reason: "protected" } };
  if (owner === "owned") return { status: 200, body: { kind: "owned" } };
  const grantId = await input.issue(inspection.realPath, path);
  return { status: 200, body: { kind: "granted", grantId } };
}

/**
 * Who is asking, judged from the request without reading the disk: the app's
 * own session straight from this machine, the app's proof, and file write.
 */
export function looseFileGrantCaller(input: {
  /** `isOwnApp(session, request)`. */
  readonly ownApp: boolean;
  readonly scopes: ReadonlyArray<string>;
  readonly proof: string | undefined;
  readonly launchSecret: string | undefined;
  readonly verifier: Uint8Array | null;
  readonly nowMs: number;
}) {
  return {
    ownApp: input.ownApp,
    proofHolds:
      input.proof !== undefined &&
      ownAppProofKind({
        proof: input.proof,
        launchSecret: input.launchSecret,
        verifier: input.verifier,
        nowMs: input.nowMs,
      }) !== null,
    canWrite: input.scopes.includes(AuthFilesystemWriteScope),
  };
}

const answer = ({ status, body }: LooseFileGrantAnswer) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });

export const routeLayer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const grants = yield* LooseFileGrants.LooseFileGrants;
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const config = yield* ServerConfig.ServerConfig;
    // The server's one list of project folders; empty until the WebSocket layer has started.
    const sharedResolver = yield* SharedProjectPathResolver;
    const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
    const verifierNow = secrets.get(DESKTOP_OWNER_VERIFIER_SECRET).pipe(
      Effect.map(Option.getOrNull),
      Effect.orElseSucceed(() => null),
    );

    yield* router.add(
      "POST",
      LOOSE_FILE_GRANT_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const auth = yield* EnvironmentAuth.EnvironmentAuth;
        const session = yield* auth.authenticateHttpRequest(request).pipe(Effect.option);
        if (Option.isNone(session)) return answer({ status: 401, body: { error: "unauthorized" } });
        const caller = looseFileGrantCaller({
          ownApp: isOwnApp(session.value, request),
          scopes: session.value.scopes,
          proof: desktopOwnerProofOf(request),
          launchSecret: config.desktopBootstrapSecret,
          verifier: yield* verifierNow,
          nowMs: yield* Clock.currentTimeMillis,
        });
        if (!caller.ownApp || !caller.proofHolds || !caller.canWrite) {
          // The subject only: nothing from the credential, the proof or the body.
          yield* Effect.logInfo("Refused a loose-file grant request.", {
            subject: session.value.subject,
          });
          return answer({ status: 403, body: { error: "forbidden" } });
        }
        const contentLength = Number(request.headers["content-length"] ?? "0");
        if (!Number.isFinite(contentLength) || contentLength > MAX_BODY_BYTES)
          return answer({ status: 413, body: { error: "The request is too large." } });
        const text = yield* request.text.pipe(
          Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_BODY_BYTES)),
          Effect.option,
        );
        if (Option.isNone(text))
          return answer({ status: 413, body: { error: "The request is too large." } });
        let body: unknown = null;
        try {
          body = parseJson(text.value);
        } catch {
          body = null;
        }
        const result = yield* Effect.promise(() =>
          answerLooseFileGrant({
            caller,
            body,
            inspect: (path) => runPromise(grants.inspect(path)),
            owner: async (realPath) => {
              const resolver = sharedResolver.get();
              // Not knowing the projects yet is no reason to make a grant.
              if (resolver === null) return "protected";
              const resolution = await resolver.resolve(realPath);
              if (resolution.kind !== "resolved") return "protected";
              return resolution.matches.length > 0 ? "owned" : "free";
            },
            issue: (realPath, openedPath) =>
              runPromise(
                grants.issue({
                  realPath,
                  openedPath,
                  session: {
                    sessionId: session.value.sessionId,
                    expiresAt: session.value.expiresAt,
                  },
                }),
              ),
          }).catch((): LooseFileGrantAnswer => ({
            status: 500,
            body: { error: "The app could not check this file." },
          })),
        );
        yield* Effect.logInfo("Answered a loose-file grant request.", {
          status: result.status,
          outcome: "kind" in result.body ? result.body.kind : (result.body.reason ?? "refused"),
        });
        return answer(result);
      }),
    );
  }),
);
