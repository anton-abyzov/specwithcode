// @effect-diagnostics globalFetch:off -- The provider fetch itself, wrapped with a connection pool; see LiveAgentFetch.
/**
 * Fix 9: the planner and the risk check reuse their connections to the provider. Node's own fetch
 * keeps an idle connection for about 4 s, so a request after a short pause paid a new TCP and TLS
 * handshake (100 to 200 ms, about 1 s on the first call after launch). This fetch sends every call
 * through one connection pool that keeps idle connections for `KEEP_ALIVE_MS`.
 *
 * Node's fetch is undici, but undici is not a dependency of this package: the pool is made with
 * the constructor of Node's own global dispatcher. Without it calls go through the plain fetch
 * unchanged. Nothing is sent ahead of a request: no warm-up call, no other host.
 */

/** How long an idle provider connection stays open. Below the usual 60 s proxy idle limit. */
export const KEEP_ALIVE_MS = 55_000;
/** The longest a server's own keep-alive hint may stretch it. */
export const KEEP_ALIVE_MAX_MS = 10 * 60_000;

const GLOBAL_DISPATCHER = Symbol.for("undici.globalDispatcher.1");

type Dispatcher = object;
type DispatcherClass = new (options: {
  readonly keepAliveTimeout: number;
  readonly keepAliveMaxTimeout: number;
}) => Dispatcher;

/** The pool's class, read from Node's own fetch dispatcher once it exists. */
function nodeDispatcherClass(): DispatcherClass | null {
  // Node 22 loads undici lazily. Reading the Request constructor loads it without opening a
  // socket, so even the first request can use the same pool as the next one.
  if (!(GLOBAL_DISPATCHER in globalThis)) void globalThis.Request;
  const current = (globalThis as Record<symbol, unknown>)[GLOBAL_DISPATCHER];
  if (typeof current !== "object" || current === null) return null;
  const made = (current as { constructor?: unknown }).constructor;
  // Only the plain pool: a proxy dispatcher (NODE_USE_ENV_PROXY, a corporate proxy) stays in charge.
  return typeof made === "function" && made.name === "Agent" ? (made as DispatcherClass) : null;
}

/** A fetch that sends every call through one long-lived pool, once the pool can be made. */
export function keptAlive(
  base: typeof fetch,
  dispatcherClass: () => DispatcherClass | null = nodeDispatcherClass,
): typeof fetch {
  let pool: Dispatcher | null = null;
  let failed = false;
  const send = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    // A caller's dispatcher or a proxy installed after the first call still takes precedence.
    if (failed || (init as { dispatcher?: unknown } | undefined)?.dispatcher !== undefined)
      return base(input, init);
    const Made = dispatcherClass();
    if (Made === null) return base(input, init);
    if (pool === null) {
      try {
        pool = new Made({
          keepAliveTimeout: KEEP_ALIVE_MS,
          keepAliveMaxTimeout: KEEP_ALIVE_MAX_MS,
        });
      } catch {
        failed = true;
        return base(input, init);
      }
    }
    return base(input, { ...init, dispatcher: pool } as RequestInit);
  };
  return send as typeof fetch;
}

/** The fetch the planner and the risk check use by default. */
export const keptAliveFetch: typeof fetch = keptAlive((input, init) =>
  globalThis.fetch(input, init),
);
