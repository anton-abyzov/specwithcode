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
  // Insertion order is arrival order. A client that goes away frees its place.
  const held = new Map<NodeHttp.ServerResponse, NodeHttp.IncomingMessage>();
  const forget = function (this: NodeHttp.ServerResponse): void {
    held.delete(this);
  };
  // Only the response being answered hears its socket close. A request that
  // waits behind it on the same connection is freed by the socket itself.
  const forgetSocket = function (this: NodeHttp.IncomingMessage["socket"]): void {
    for (const [response, request] of held) {
      if (request.socket === this) held.delete(response);
    }
  };
  const hold = (request: NodeHttp.IncomingMessage, response: NodeHttp.ServerResponse): void => {
    if (held.size >= MAX_EARLY_HTTP_REQUESTS) {
      response.writeHead(503, { "Retry-After": "1", Connection: "close" });
      response.end();
      return;
    }
    held.set(response, request);
    response.once("close", forget);
    if (!request.socket.listeners("close").includes(forgetSocket)) {
      request.socket.once("close", forgetSocket);
    }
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
      const waiting = [...held];
      held.clear();
      for (const [response, request] of waiting) {
        response.off("close", forget);
        request.socket.off("close", forgetSocket);
        if (request.destroyed || response.destroyed) continue;
        handler.call(server, request, response);
      }
    });
  };
  server.on("request", hold);
  server.on("newListener", onNewListener);
  // A server that stops before its routes exist answers nobody.
  server.once("close", () => held.clear());
  return server;
}
