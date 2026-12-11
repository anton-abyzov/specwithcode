import * as Effect from "effect/Effect";
import { HttpClient, HttpClientResponse, type HttpClientRequest } from "effect/http";

/**
 * An in-memory Hetzner Cloud API for contract tests (1648). It keeps servers,
 * snapshots, Primary IPs and actions, checks the bearer token, applies label
 * selectors, and bills like Hetzner: a server bills while it exists, powered
 * off or not; a snapshot and an unassigned Primary IP bill until deleted.
 */
export interface FakeServer {
  id: number;
  name: string;
  status: string;
  labels: Record<string, string>;
  image: string | number;
  userData: string;
  serverType: string;
  location: string;
  primaryIpId: number;
}
export interface FakeImage {
  id: number;
  status: string;
  labels: Record<string, string>;
  fromServer: number;
  size: number;
}
export interface FakePrimaryIp {
  id: number;
  labels: Record<string, string>;
  assignee: number | null;
  autoDelete: boolean;
}

export interface FakeHetznerOptions {
  readonly token?: string;
  /** Snapshots stay `creating` for this many reads before turning `available`. */
  readonly snapshotReadsUntilAvailable?: number;
  /** The snapshot ends `unavailable` instead. */
  readonly snapshotFails?: boolean;
  /** The server ignores the graceful shutdown. */
  readonly ignoresShutdown?: boolean;
  /** Creating a server makes it, then answers 503 (a dropped answer). */
  readonly createAnswerLost?: boolean;
  /** Deleting a snapshot answers 500. */
  readonly imageDeleteFails?: boolean;
}

export const makeFakeHetzner = (options: FakeHetznerOptions = {}) => {
  const token = options.token ?? "test-token";
  let nextId = 100;
  const servers = new Map<number, FakeServer>();
  const images = new Map<number, FakeImage>();
  const primaryIps = new Map<number, FakePrimaryIp>();
  const imageReads = new Map<number, number>();
  const requests: Array<{ method: string; path: string; body: unknown; authorization: string }> =
    [];

  const json = (request: HttpClientRequest.HttpClientRequest, status: number, body: unknown) =>
    HttpClientResponse.fromWeb(
      request,
      status === 204 ? new Response(null, { status }) : Response.json(body, { status }),
    );
  const notFound = (request: HttpClientRequest.HttpClientRequest) =>
    json(request, 404, { error: { code: "not_found", message: "not found" } });
  const action = (id = nextId++) => ({ id, status: "success", error: null });

  const matches = (labels: Record<string, string>, selector: string | null) =>
    selector === null ||
    selector.split(",").every((pair) => {
      const [key, value] = pair.split("=");
      return key !== undefined && labels[key] === value;
    });

  const bodyOf = (request: HttpClientRequest.HttpClientRequest): unknown => {
    const body = request.body;
    if (body._tag === "Uint8Array") return JSON.parse(new TextDecoder().decode(body.body));
    return undefined;
  };

  const handle = (request: HttpClientRequest.HttpClientRequest) => {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/v1/, "");
    const body = bodyOf(request);
    const authorization = request.headers.authorization ?? "";
    requests.push({ method: request.method, path: `${path}${url.search}`, body, authorization });
    if (authorization !== `Bearer ${token}`) {
      return json(request, 401, {
        error: { code: "unauthorized", message: "unable to authenticate" },
      });
    }
    const selector = url.searchParams.get("label_selector");
    const segments = path.split("/").filter(Boolean);
    const [root, idText, sub, verb] = segments;
    const id = idText === undefined ? Number.NaN : Number(idText);

    if (request.method === "GET" && root === "server_types") {
      return json(request, 200, {
        server_types: [
          {
            name: "cpx22",
            description: "CPX22",
            cores: 2,
            memory: 4,
            disk: 80,
            architecture: "x86",
            deprecation: null,
            prices: [
              {
                location: "hel1",
                price_hourly: { net: "0.0272", gross: "0.0272" },
                price_monthly: { net: "16.99", gross: "16.99" },
              },
            ],
          },
          {
            name: "cpx02",
            description: "CPX02",
            cores: 1,
            memory: 1,
            disk: 20,
            architecture: "x86",
            deprecation: null,
            prices: [
              {
                location: "hel1",
                price_hourly: { net: "0.0080", gross: "0.0080" },
                price_monthly: { net: "4.99", gross: "4.99" },
              },
            ],
          },
          {
            name: "cx11",
            description: "old",
            cores: 1,
            memory: 2,
            disk: 20,
            architecture: "x86",
            deprecation: { announced: "2024-01-01" },
            prices: [],
          },
        ],
      });
    }
    if (request.method === "GET" && root === "locations") {
      return json(request, 200, {
        locations: [{ name: "hel1", description: "Helsinki DC Park 1", country: "FI" }],
      });
    }
    if (request.method === "GET" && root === "pricing") {
      return json(request, 200, {
        pricing: {
          currency: "EUR",
          image: { price_per_gb_month: { net: "0.0143" } },
          primary_ips: [
            { type: "ipv4", prices: [{ location: "hel1", price_monthly: { net: "0.50" } }] },
          ],
        },
      });
    }
    if (root === "actions" && request.method === "GET") {
      return json(request, 200, { action: action(id) });
    }
    if (root === "servers") {
      if (request.method === "GET" && idText === undefined) {
        const perPage = Number(url.searchParams.get("per_page") ?? "25");
        const page = Number(url.searchParams.get("page") ?? "1");
        return json(request, 200, {
          servers: [...servers.values()]
            .filter((server) => matches(server.labels, selector))
            .slice((page - 1) * perPage, page * perPage)
            .map((server) => ({ id: server.id, status: server.status })),
        });
      }
      if (request.method === "POST" && idText === undefined) {
        const input = body as {
          name: string;
          labels: Record<string, string>;
          image: string | number;
          user_data: string;
          server_type: string;
          location: string;
        };
        if ([...servers.values()].some((server) => server.name === input.name)) {
          return json(request, 409, {
            error: { code: "uniqueness_error", message: "name is already used" },
          });
        }
        if (typeof input.image === "number" && images.get(input.image)?.status !== "available") {
          return json(request, 422, {
            error: { code: "invalid_input", message: "image not available" },
          });
        }
        const ipId = nextId++;
        const serverId = nextId++;
        // Hetzner gives an auto-assigned Primary IP no labels; it is deleted with its server.
        primaryIps.set(ipId, { id: ipId, labels: {}, assignee: serverId, autoDelete: true });
        const server: FakeServer = {
          id: serverId,
          name: input.name,
          status: "initializing",
          labels: input.labels,
          image: input.image,
          userData: input.user_data,
          serverType: input.server_type,
          location: input.location,
          primaryIpId: ipId,
        };
        servers.set(serverId, server);
        if (options.createAnswerLost) return json(request, 503, { error: { code: "unavailable" } });
        return json(request, 201, {
          server: { id: serverId, status: "initializing" },
          action: action(),
        });
      }
      const server = servers.get(id);
      if (server === undefined) return notFound(request);
      if (request.method === "GET") {
        if (server.status === "initializing") server.status = "running";
        return json(request, 200, {
          server: { id: server.id, status: server.status, labels: server.labels },
        });
      }
      if (request.method === "DELETE") {
        servers.delete(id);
        const ip = primaryIps.get(server.primaryIpId);
        if (ip?.autoDelete) primaryIps.delete(ip.id);
        else if (ip) ip.assignee = null;
        return json(request, 200, { action: action() });
      }
      if (request.method === "POST" && sub === "actions") {
        if (verb === "shutdown") {
          if (!options.ignoresShutdown) server.status = "off";
          return json(request, 201, { action: action() });
        }
        if (verb === "poweroff") {
          server.status = "off";
          return json(request, 201, { action: action() });
        }
        if (verb === "create_image") {
          const input = body as { labels: Record<string, string> };
          const imageId = nextId++;
          images.set(imageId, {
            id: imageId,
            status: "creating",
            labels: input.labels,
            fromServer: id,
            size: 3.2,
          });
          return json(request, 201, {
            image: { id: imageId, status: "creating", image_size: null },
            action: action(),
          });
        }
      }
    }
    if (root === "images") {
      if (request.method === "GET" && idText === undefined) {
        return json(request, 200, {
          images: [...images.values()]
            .filter((image) => matches(image.labels, selector))
            .map((image) => ({ id: image.id, status: image.status, image_size: image.size })),
        });
      }
      const image = images.get(id);
      if (image === undefined) return notFound(request);
      if (request.method === "GET") {
        const reads = (imageReads.get(id) ?? 0) + 1;
        imageReads.set(id, reads);
        if (image.status === "creating" && reads >= (options.snapshotReadsUntilAvailable ?? 2)) {
          image.status = options.snapshotFails ? "unavailable" : "available";
        }
        return json(request, 200, {
          image: { id: image.id, status: image.status, image_size: image.size },
        });
      }
      if (request.method === "DELETE") {
        if (options.imageDeleteFails)
          return json(request, 500, { error: { code: "server_error" } });
        images.delete(id);
        return json(request, 204, {});
      }
    }
    if (root === "primary_ips") {
      if (request.method === "GET") {
        return json(request, 200, {
          primary_ips: [...primaryIps.values()]
            .filter((ip) => matches(ip.labels, selector))
            .map((ip) => ({ id: ip.id })),
        });
      }
      if (request.method === "DELETE") {
        primaryIps.delete(id);
        return json(request, 204, {});
      }
    }
    return notFound(request);
  };

  return {
    token,
    servers,
    images,
    primaryIps,
    requests,
    /** A leftover labelled Primary IP, as a user's earlier manual step might leave. */
    addLabelledPrimaryIp: (labels: Record<string, string>) => {
      const ipId = nextId++;
      primaryIps.set(ipId, { id: ipId, labels, assignee: null, autoDelete: false });
      return ipId;
    },
    /** What still bills: every server, every snapshot, and every Primary IP. */
    billable: () => ({
      servers: servers.size,
      snapshots: images.size,
      primaryIps: primaryIps.size,
    }),
    layer: HttpClient.make((request) => Effect.sync(() => handle(request))),
  };
};
