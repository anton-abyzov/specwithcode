// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

/** Requests kept while the routes are still being built; later ones get a 503. */
export const MAX_EARLY_HTTP_REQUESTS = 64;

/**
 * The port opens before the routes exist: the HTTP server listens as soon as
 * it is created, and the request handler is attached once every service the
 * routes need has started. A request that arrived in between was read and then
 * never answered, so a browser opened at once waited until its own timeout.
 *
 * This keeps those requests and hands them to the handler when it is attached.
 * The first "request" listener added after this call is taken as that handler.
 * Upgrades are left alone: Node closes an upgrade nobody listens for, and the
 * WebSocket client connects again.
 */
export function holdEarlyHttpRequests<T extends NodeHttp.Server>(server: T): T {
  const held: Array<readonly [NodeHttp.IncomingMessage, NodeHttp.ServerResponse]> = [];
  const hold = (request: NodeHttp.IncomingMessage, response: NodeHttp.ServerResponse): void => {
    if (held.length >= MAX_EARLY_HTTP_REQUESTS) {
      response.writeHead(503, { "Retry-After": "1", Connection: "close" });
      response.end();
      return;
    }
    held.push([request, response]);
  };
  const onNewListener = (event: string | symbol, listener: (...args: Array<never>) => void) => {
    if (event !== "request" || listener === hold) return;
    server.off("newListener", onNewListener);
    server.off("request", hold);
    const handler = listener as unknown as (
      request: NodeHttp.IncomingMessage,
      response: NodeHttp.ServerResponse,
    ) => void;
    // "newListener" fires before the listener is added; answer once it is in place.
    queueMicrotask(() => {
      for (const [request, response] of held.splice(0)) {
        if (request.destroyed || response.destroyed) continue;
        handler.call(server, request, response);
      }
    });
  };
  server.on("request", hold);
  server.on("newListener", onNewListener);
  return server;
}
