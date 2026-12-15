// @effect-diagnostics globalFetch:off globalFetchInEffect:off -- One loopback request to this machine's own server, as screen sharing makes it.
/**
 * Asks this machine's own server for a one-file grant on a board the
 * operating system handed the app (1728 D-03), so a board no project owns
 * opens editable.
 *
 * Only this process can ask: the request carries the app's own session and
 * the proof only this process holds (the owner proof for an installed
 * service, the host proof of the launch secret for a backend the app
 * started), and goes only to a server on this machine. The window receives
 * the grant's id and nothing else. A path that came from a link or a drop is
 * never asked about: only the open-file queue's files are.
 *
 * Where the server is and what proves the app is worked out as screen sharing
 * does (`ipc/methods/screenShare.ts`); it is repeated here rather than moved,
 * so screen sharing's link is not touched by this change.
 */
import {
  type DesktopOpenRequest,
  LOOSE_FILE_GRANT_PATH,
  LooseFileGrantResponse,
  PRIMARY_LOCAL_ENVIRONMENT_ID,
} from "@specweave-studio/contracts";
import { currentScreenShareHostProof } from "@specweave-studio/shared/desktopBootstrapToken";
import { DESKTOP_OWNER_PROOF_HEADER } from "@specweave-studio/shared/httpObservability";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as DesktopBackendPool from "../backend/DesktopBackendPool.ts";
import * as DesktopLocalEnvironmentAuth from "../backend/DesktopLocalEnvironmentAuth.ts";
import * as DesktopLocalService from "../backend/DesktopLocalService.ts";
import {
  DESKTOP_SERVICE_CREDENTIAL_FILE,
  isThisMachineServiceUrl,
  resolveDesktopOwnerProof,
} from "../backend/desktopServiceCredential.ts";
import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import { makeComponentLogger } from "./DesktopObservability.ts";

const { logInfo } = makeComponentLogger("desktop-loose-file-grant");

/** How long one ask may take before the file opens without a grant (view-only). */
const LOOSE_FILE_GRANT_TIMEOUT_MS = 5_000;

export interface LocalServerPlace {
  readonly httpBaseUrl: URL;
  /** The app's proof; a secret, never logged and never sent off this machine. */
  readonly proof: string;
}

const decodeResponse = Schema.decodeUnknownOption(LooseFileGrantResponse);

/**
 * One ask. The grant id when the server made one; null when a project owns the
 * file, the server refused, or anything failed. The id, the proof and the
 * token are never logged.
 */
export async function requestLooseFileGrant(input: {
  readonly place: LocalServerPlace;
  readonly bearerToken: string;
  readonly path: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}): Promise<
  | { readonly outcome: "granted"; readonly grantId: string }
  | { readonly outcome: "owned" | "refused" }
> {
  // Never anywhere but this machine.
  if (!isThisMachineServiceUrl(input.place.httpBaseUrl)) return { outcome: "refused" };
  const send = input.fetch ?? fetch;
  try {
    const response = await send(new URL(LOOSE_FILE_GRANT_PATH, input.place.httpBaseUrl), {
      method: "POST",
      headers: {
        authorization: `Bearer ${input.bearerToken}`,
        [DESKTOP_OWNER_PROOF_HEADER]: input.place.proof,
        "content-type": "application/json",
      },
      body: JSON.stringify({ path: input.path }),
      redirect: "error",
      signal: AbortSignal.timeout(input.timeoutMs ?? LOOSE_FILE_GRANT_TIMEOUT_MS),
    });
    if (!response.ok) return { outcome: "refused" };
    const decoded = decodeResponse(await response.json());
    if (Option.isNone(decoded)) return { outcome: "refused" };
    return decoded.value.kind === "granted"
      ? { outcome: "granted", grantId: decoded.value.grantId }
      : { outcome: "owned" };
  } catch {
    return { outcome: "refused" };
  }
}

/**
 * The requests the main window takes, each file with the grant asked for it.
 * A link never gets one, and a file without a grant opens view-only.
 */
export const attachLooseFileGrants = <E, R>(
  requests: ReadonlyArray<DesktopOpenRequest>,
  grantFor: (path: string) => Effect.Effect<string | null, E, R>,
): Effect.Effect<ReadonlyArray<DesktopOpenRequest>, E, R> =>
  Effect.forEach(
    requests,
    (request): Effect.Effect<DesktopOpenRequest, E, R> =>
      request.kind === "file"
        ? grantFor(request.path).pipe(
            Effect.map((grantId) => (grantId === null ? request : { ...request, grantId })),
          )
        : Effect.succeed(request),
    { concurrency: 4 },
  );

export class DesktopLooseFileGrant extends Context.Service<
  DesktopLooseFileGrant,
  {
    /** A grant id for a file the operating system handed over, or null; never fails. */
    readonly grantFor: (path: string) => Effect.Effect<string | null>;
  }
>()("@specweave-studio/desktop/app/DesktopLooseFileGrant") {}

/** Shared by native, main-process-only features. Resolve anew for every request. */
export const makeLocalPlace = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const pool = yield* DesktopBackendPool.DesktopBackendPool;
  const localService = yield* DesktopLocalService.DesktopLocalService;
  const safeStorage = yield* ElectronSafeStorage.ElectronSafeStorage;

  /** As screen sharing's `place`: the attached service with the owner proof, else the launched backend. */
  const place = Effect.gen(function* () {
    const attached = yield* localService.attached;
    if (Option.isSome(attached)) {
      const proof = yield* resolveDesktopOwnerProof({
        filePath: environment.path.join(environment.stateDir, DESKTOP_SERVICE_CREDENTIAL_FILE),
        key: attached.value.descriptor.environmentId,
        crypto: safeStorage,
      });
      return { httpBaseUrl: attached.value.httpBaseUrl, proof };
    }
    const primary = (yield* pool.list).find(
      (instance) => instance.id === PRIMARY_LOCAL_ENVIRONMENT_ID,
    );
    const config = primary === undefined ? Option.none() : yield* primary.currentConfig;
    const secret = Option.getOrUndefined(config)?.bootstrap.desktopBootstrapSecret;
    if (Option.isNone(config) || secret === undefined) return null;
    return {
      httpBaseUrl: config.value.httpBaseUrl,
      proof: currentScreenShareHostProof(secret, yield* Clock.currentTimeMillis),
    };
  });

  return place;
});

const make = Effect.gen(function* () {
  const place = yield* makeLocalPlace;
  const localAuth = yield* DesktopLocalEnvironmentAuth.DesktopLocalEnvironmentAuth;
  const grantFor = (path: string) =>
    Effect.gen(function* () {
      const found = yield* place;
      if (found === null || !isThisMachineServiceUrl(found.httpBaseUrl)) return null;
      const bearerToken = yield* localAuth.getBearerToken;
      const answer = yield* Effect.promise(() =>
        requestLooseFileGrant({ place: found, bearerToken, path }),
      );
      yield* logInfo("asked for a loose-file grant", { outcome: answer.outcome });
      return answer.outcome === "granted" ? answer.grantId : null;
    }).pipe(
      Effect.timeoutOption(LOOSE_FILE_GRANT_TIMEOUT_MS + 1_000),
      Effect.map((found) => Option.getOrNull(found) ?? null),
      Effect.orElseSucceed(() => null),
    );

  return DesktopLooseFileGrant.of({ grantFor });
});

export const layer = Layer.effect(DesktopLooseFileGrant, make);
