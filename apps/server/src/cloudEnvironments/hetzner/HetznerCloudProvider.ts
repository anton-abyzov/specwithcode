import {
  CLOUD_LABEL_ENVIRONMENT,
  CLOUD_LABEL_MANAGED_BY,
  CLOUD_LABEL_MANAGED_BY_VALUE,
  type CloudCatalog,
  type CloudSize,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import {
  CloudProviderError,
  type CloudEnvironmentProvider,
  type CloudServerRef,
  type CloudServerStatus,
} from "../CloudEnvironmentProvider.ts";

/**
 * Hetzner Cloud adapter (1648). Talks to https://api.hetzner.cloud/v1 with a
 * project token the user made for the app. Hetzner bills a powered-off server
 * in full, so sleep is snapshot then delete, never power off.
 */
export const HETZNER_API = "https://api.hetzner.cloud/v1";
/** Ubuntu LTS; the app's installer supports it. */
export const HETZNER_DEFAULT_IMAGE = "ubuntu-24.04";

const HetznerPrice = Schema.Struct({
  location: Schema.String,
  price_hourly: Schema.Struct({ net: Schema.String }),
  price_monthly: Schema.Struct({ net: Schema.String }),
});
const HetznerServerType = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  cores: Schema.Number,
  memory: Schema.Number,
  disk: Schema.Number,
  architecture: Schema.String,
  deprecation: Schema.optional(Schema.NullOr(Schema.Unknown)),
  prices: Schema.Array(HetznerPrice),
});
const ServerTypesResponse = Schema.Struct({ server_types: Schema.Array(HetznerServerType) });
const LocationsResponse = Schema.Struct({
  locations: Schema.Array(
    Schema.Struct({ name: Schema.String, description: Schema.String, country: Schema.String }),
  ),
});
const PricingResponse = Schema.Struct({
  pricing: Schema.Struct({
    currency: Schema.String,
    image: Schema.Struct({ price_per_gb_month: Schema.Struct({ net: Schema.String }) }),
    primary_ips: Schema.Array(
      Schema.Struct({
        type: Schema.String,
        prices: Schema.Array(
          Schema.Struct({
            location: Schema.String,
            price_monthly: Schema.Struct({ net: Schema.String }),
          }),
        ),
      }),
    ),
  }),
});
const HetznerServer = Schema.Struct({
  id: Schema.Number,
  status: Schema.String,
  labels: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});
const ServerResponse = Schema.Struct({ server: HetznerServer });
const ServersResponse = Schema.Struct({ servers: Schema.Array(HetznerServer) });
const HetznerAction = Schema.Struct({
  id: Schema.Number,
  status: Schema.String,
  error: Schema.optional(
    Schema.NullOr(Schema.Struct({ code: Schema.String, message: Schema.String })),
  ),
});
const ActionResponse = Schema.Struct({ action: HetznerAction });
const HetznerImage = Schema.Struct({
  id: Schema.Number,
  status: Schema.String,
  image_size: Schema.optional(Schema.NullOr(Schema.Number)),
});
const CreateImageResponse = Schema.Struct({ image: HetznerImage, action: HetznerAction });
const ImageResponse = Schema.Struct({ image: HetznerImage });
const ImagesResponse = Schema.Struct({ images: Schema.Array(HetznerImage) });
const PrimaryIpsResponse = Schema.Struct({
  primary_ips: Schema.Array(Schema.Struct({ id: Schema.Number })),
});
const HetznerErrorBody = Schema.Struct({
  error: Schema.Struct({ code: Schema.String, message: Schema.String }),
});

const SERVER_STATUSES: ReadonlySet<string> = new Set([
  "initializing",
  "starting",
  "running",
  "stopping",
  "off",
  "deleting",
  "rebuilding",
  "migrating",
  "unknown",
]);
const serverStatus = (raw: string): CloudServerStatus =>
  SERVER_STATUSES.has(raw) ? (raw as CloudServerStatus) : "unknown";

export const hetznerLabels = (environmentKey: string): Record<string, string> => ({
  [CLOUD_LABEL_MANAGED_BY]: CLOUD_LABEL_MANAGED_BY_VALUE,
  [CLOUD_LABEL_ENVIRONMENT]: environmentKey,
});
export const hetznerLabelSelector = (environmentKey: string): string =>
  `${CLOUD_LABEL_MANAGED_BY}=${CLOUD_LABEL_MANAGED_BY_VALUE},${CLOUD_LABEL_ENVIRONMENT}=${environmentKey}`;

const toNumber = (value: string): number => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

export interface HetznerProviderOptions {
  readonly token: string;
  readonly baseUrl?: string;
  /** How often long steps are polled. */
  readonly pollInterval?: Duration.Input;
  /** How long a graceful shutdown may take before a hard power off. */
  readonly shutdownTimeout?: Duration.Input;
  /** How long a snapshot may take to become available. */
  readonly snapshotTimeout?: Duration.Input;
}

export const makeHetznerProvider = Effect.fnUntraced(function* (options: HetznerProviderOptions) {
  const client = yield* HttpClient.HttpClient;
  const baseUrl = options.baseUrl ?? HETZNER_API;
  const pollInterval = Duration.fromInputUnsafe(options.pollInterval ?? "3 seconds");
  const shutdownTimeout = Duration.fromInputUnsafe(options.shutdownTimeout ?? "3 minutes");
  const snapshotTimeout = Duration.fromInputUnsafe(options.snapshotTimeout ?? "45 minutes");

  const send = <A, I>(
    operation: string,
    request: HttpClientRequest.HttpClientRequest,
    schema: Schema.Codec<A, I> | null,
  ): Effect.Effect<A, CloudProviderError> =>
    client.execute(HttpClientRequest.bearerToken(request, options.token)).pipe(
      Effect.timeout("30 seconds"),
      Effect.mapError(
        (cause) =>
          new CloudProviderError({
            operation,
            detail:
              cause._tag === "TimeoutError"
                ? "Hetzner did not answer in 30 seconds."
                : "Could not reach Hetzner.",
          }),
      ),
      Effect.flatMap((response) =>
        response.status >= 200 && response.status < 300
          ? schema === null
            ? Effect.succeed(undefined as A)
            : HttpClientResponse.schemaBodyJson(schema)(response).pipe(
                Effect.mapError(
                  () =>
                    new CloudProviderError({
                      operation,
                      status: response.status,
                      detail: "Hetzner sent an answer the app could not read.",
                    }),
                ),
              )
          : HttpClientResponse.schemaBodyJson(HetznerErrorBody)(response).pipe(
              Effect.orElseSucceed(() => null),
              Effect.flatMap((body) =>
                Effect.fail(
                  new CloudProviderError({
                    operation,
                    status: response.status,
                    ...(body ? { code: body.error.code } : {}),
                    detail: body?.error.message ?? `Hetzner answered HTTP ${response.status}.`,
                  }),
                ),
              ),
            ),
      ),
    );

  const get = <A, I>(operation: string, path: string, schema: Schema.Codec<A, I>) =>
    send(operation, HttpClientRequest.get(`${baseUrl}${path}`), schema);
  /** Hetzner pages lists at 50: follow until a short page (at most 20 pages, 1,000 items). */
  const listAll = <A, I, T>(
    operation: string,
    path: string,
    schema: Schema.Codec<A, I>,
    pick: (page: A) => ReadonlyArray<T>,
  ): Effect.Effect<ReadonlyArray<T>, CloudProviderError> =>
    Effect.gen(function* () {
      const all: T[] = [];
      for (let page = 1; page <= 20; page++) {
        const separator = path.includes("?") ? "&" : "?";
        const items = pick(
          yield* get(operation, `${path}${separator}per_page=50&page=${page}`, schema),
        );
        all.push(...items);
        if (items.length < 50) break;
      }
      return all;
    });
  const post = <A, I>(
    operation: string,
    path: string,
    body: unknown,
    schema: Schema.Codec<A, I> | null,
  ) =>
    send(
      operation,
      HttpClientRequest.post(`${baseUrl}${path}`).pipe(HttpClientRequest.bodyJsonUnsafe(body)),
      schema,
    );
  const del = (operation: string, path: string) =>
    send(operation, HttpClientRequest.delete(`${baseUrl}${path}`), null).pipe(
      // Already gone is what a delete wants.
      Effect.catchIf(
        (error) => error.status === 404,
        () => Effect.void,
      ),
    );

  const selector = (key: string) => encodeURIComponent(hetznerLabelSelector(key));

  /** Polls until `done` holds, failing with `timeoutDetail` after `limit`. */
  const pollUntil = <A>(
    operation: string,
    read: Effect.Effect<A, CloudProviderError>,
    done: (value: A) => boolean | { readonly failed: CloudProviderError },
    limit: Duration.Duration,
    timeoutDetail: string,
  ): Effect.Effect<A, CloudProviderError> =>
    Effect.gen(function* () {
      const startedAt = yield* Clock.currentTimeMillis;
      while (true) {
        const value = yield* read;
        const verdict = done(value);
        if (typeof verdict === "object") return yield* verdict.failed;
        if (verdict) return value;
        if ((yield* Clock.currentTimeMillis) - startedAt > Duration.toMillis(limit)) {
          return yield* new CloudProviderError({ operation, detail: timeoutDetail });
        }
        yield* Effect.sleep(pollInterval);
      }
    });

  const waitAction = (operation: string, actionId: number, limit: Duration.Duration) =>
    pollUntil(
      operation,
      get(operation, `/actions/${actionId}`, ActionResponse),
      ({ action }) =>
        action.status === "success"
          ? true
          : action.status === "error"
            ? {
                failed: new CloudProviderError({
                  operation,
                  ...(action.error ? { code: action.error.code } : {}),
                  detail: action.error?.message ?? "Hetzner reported the step failed.",
                }),
              }
            : false,
      limit,
      "Hetzner did not finish the step in time.",
    );

  /**
   * The app changes only what it made (AC-01): a server without both labels, or
   * with another environment's key, is refused. A server already gone passes.
   */
  const requireOwned = (operation: string, serverId: number, environmentKey: string) =>
    get(operation, `/servers/${serverId}`, ServerResponse).pipe(
      Effect.flatMap(({ server }) =>
        server.labels?.[CLOUD_LABEL_MANAGED_BY] === CLOUD_LABEL_MANAGED_BY_VALUE &&
        server.labels?.[CLOUD_LABEL_ENVIRONMENT] === environmentKey
          ? Effect.void
          : Effect.fail(
              new CloudProviderError({
                operation,
                detail: `Server ${serverId} does not carry this environment's SpecWithCode labels, so it was left alone.`,
              }),
            ),
      ),
      Effect.catchIf(
        (error) => error.status === 404,
        () => Effect.void,
      ),
    );

  const readServer = (serverId: number): Effect.Effect<CloudServerRef, CloudProviderError> =>
    get("status", `/servers/${serverId}`, ServerResponse).pipe(
      Effect.map(({ server }) => ({ serverId: server.id, status: serverStatus(server.status) })),
      Effect.catchIf(
        (error) => error.status === 404,
        () => Effect.succeed({ serverId, status: "missing" as const }),
      ),
    );

  const createServer = (
    operation: string,
    input: {
      readonly environmentKey: string;
      readonly name: string;
      readonly sizeId: string;
      readonly location: string;
      readonly userData: string;
      readonly image: string | number;
    },
  ) =>
    post(
      operation,
      "/servers",
      {
        name: input.name,
        server_type: input.sizeId,
        location: input.location,
        image: input.image,
        user_data: input.userData,
        labels: hetznerLabels(input.environmentKey),
        start_after_create: true,
        // IPv4 for GitHub and npm egress; the auto-assigned IP is deleted with the server.
        public_net: { enable_ipv4: true, enable_ipv6: true },
      },
      ServerResponse,
    ).pipe(
      Effect.map(({ server }) => ({ serverId: server.id, status: serverStatus(server.status) })),
    );

  const provider: CloudEnvironmentProvider = {
    kind: "hetzner",
    verifyToken: () =>
      // Listing servers needs read access; Read & Write is checked when the first write runs.
      get("verify", "/servers?per_page=1", ServersResponse).pipe(Effect.asVoid),

    listSizes: () =>
      Effect.gen(function* () {
        const [types, locations, pricing] = yield* Effect.all(
          [
            listAll("sizes", "/server_types", ServerTypesResponse, (page) => page.server_types),
            get("locations", "/locations", LocationsResponse),
            get("pricing", "/pricing", PricingResponse),
          ],
          { concurrency: 3 },
        );
        const sizes: ReadonlyArray<CloudSize> = types
          .filter((type) => type.deprecation === undefined || type.deprecation === null)
          .map((type) => ({
            id: type.name,
            description: type.description,
            cores: type.cores,
            memoryGb: type.memory,
            diskGb: type.disk,
            architecture: type.architecture,
            prices: type.prices.map((price) => ({
              location: price.location,
              hourlyNet: toNumber(price.price_hourly.net),
              monthlyNet: toNumber(price.price_monthly.net),
            })),
          }));
        const ipv4 = pricing.pricing.primary_ips.find((entry) => entry.type === "ipv4");
        return {
          sizes,
          locations: locations.locations.map((location) => ({
            id: location.name,
            description: location.description,
            country: location.country,
          })),
          pricing: {
            currency: pricing.pricing.currency,
            snapshotPerGbMonthNet: toNumber(pricing.pricing.image.price_per_gb_month.net),
            ipv4MonthlyNet: (ipv4?.prices ?? []).map((price) => ({
              location: price.location,
              monthlyNet: toNumber(price.price_monthly.net),
            })),
          },
        } satisfies CloudCatalog;
      }),

    create: (input) => createServer("create", { ...input, image: HETZNER_DEFAULT_IMAGE }),

    status: readServer,

    sleep: ({ environmentKey, serverId }) =>
      Effect.gen(function* () {
        yield* requireOwned("sleep", serverId, environmentKey);
        const before = yield* readServer(serverId);
        if (before.status === "missing") {
          return yield* new CloudProviderError({
            operation: "sleep",
            status: 404,
            detail: "The server is already gone, so there is nothing to snapshot.",
          });
        }
        // A graceful shutdown lets the app stop and release its Connect tunnel first.
        if (before.status !== "off") {
          const shutdown = yield* post(
            "sleep",
            `/servers/${serverId}/actions/shutdown`,
            {},
            ActionResponse,
          );
          yield* waitAction("sleep", shutdown.action.id, Duration.minutes(2));
          const stopped = yield* pollUntil(
            "sleep",
            readServer(serverId),
            (server) => server.status === "off",
            shutdownTimeout,
            "timeout",
          ).pipe(
            Effect.as(true),
            Effect.catchIf(
              (error) => error.detail === "timeout",
              () => Effect.succeed(false),
            ),
          );
          if (!stopped) {
            const poweroff = yield* post(
              "sleep",
              `/servers/${serverId}/actions/poweroff`,
              {},
              ActionResponse,
            );
            yield* waitAction("sleep", poweroff.action.id, Duration.minutes(2));
          }
        }
        const created = yield* post(
          "sleep",
          `/servers/${serverId}/actions/create_image`,
          {
            type: "snapshot",
            description: `SpecWithCode ${environmentKey}`,
            labels: hetznerLabels(environmentKey),
          },
          CreateImageResponse,
        );
        const snapshotId = created.image.id;
        yield* waitAction("sleep", created.action.id, snapshotTimeout);
        const snapshot = yield* pollUntil(
          "sleep",
          get("sleep", `/images/${snapshotId}`, ImageResponse),
          ({ image }) =>
            image.status === "available"
              ? true
              : image.status === "unavailable"
                ? {
                    failed: new CloudProviderError({
                      operation: "sleep",
                      detail: "Hetzner marked the snapshot unavailable; the server was kept.",
                    }),
                  }
                : false,
          snapshotTimeout,
          "The snapshot did not become available in time; the server was kept.",
        );
        // Only now, with a confirmed snapshot, is the server deleted.
        yield* del("sleep", `/servers/${serverId}`);
        // Past this point sleep has succeeded: an older snapshot left behind costs
        // cents and goes with the next sleep or destroy, so its cleanup cannot fail it.
        yield* listAll(
          "sleep",
          `/images?type=snapshot&label_selector=${selector(environmentKey)}`,
          ImagesResponse,
          (page) => page.images,
        ).pipe(
          Effect.flatMap((older) =>
            Effect.forEach(
              older.filter((image) => image.id !== snapshotId),
              (image) => del("sleep", `/images/${image.id}`).pipe(Effect.ignore),
              { discard: true },
            ),
          ),
          Effect.ignore,
        );
        return { snapshotId, snapshotGb: snapshot.image.image_size ?? null };
      }),

    deleteServer: (serverId, environmentKey) =>
      requireOwned("delete", serverId, environmentKey).pipe(
        Effect.andThen(del("delete", `/servers/${serverId}`)),
      ),

    wake: (input) => createServer("wake", { ...input, image: input.snapshotId }),

    removeServers: ({ environmentKey }) =>
      listAll(
        "delete",
        `/servers?label_selector=${selector(environmentKey)}`,
        ServersResponse,
        (page) => page.servers,
      ).pipe(
        Effect.flatMap((servers) =>
          Effect.forEach(servers, (server) => del("delete", `/servers/${server.id}`), {
            discard: true,
          }),
        ),
      ),

    destroy: ({ environmentKey }) =>
      Effect.gen(function* () {
        const servers = yield* listAll(
          "destroy",
          `/servers?label_selector=${selector(environmentKey)}`,
          ServersResponse,
          (page) => page.servers,
        );
        yield* Effect.forEach(servers, (server) => del("destroy", `/servers/${server.id}`), {
          discard: true,
        });
        const images = yield* listAll(
          "destroy",
          `/images?type=snapshot&label_selector=${selector(environmentKey)}`,
          ImagesResponse,
          (page) => page.images,
        );
        yield* Effect.forEach(images, (image) => del("destroy", `/images/${image.id}`), {
          discard: true,
        });
        // An IP deleted with its server may still list for a moment; deleting it again is fine.
        const ips = yield* listAll(
          "destroy",
          `/primary_ips?label_selector=${selector(environmentKey)}`,
          PrimaryIpsResponse,
          (page) => page.primary_ips,
        );
        yield* Effect.forEach(ips, (ip) => del("destroy", `/primary_ips/${ip.id}`), {
          discard: true,
        });
        return {
          servers: servers.length,
          snapshots: images.length,
          primaryIps: ips.length,
        };
      }),
  };
  return provider;
});
