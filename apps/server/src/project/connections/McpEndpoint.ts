// @effect-diagnostics-next-line nodeBuiltinImport:off -- Effect's Crypto has no createHmac.
import * as NodeCrypto from "node:crypto";

// Compare only within this server process. A plain hash would allow guessing
// private hosts or paths from a snapshot. No URL or persistent key is needed.
const key = NodeCrypto.randomBytes(32);

/** The same web endpoint across config formats, Claude's list and an add preview. */
export function endpointMatch(raw: unknown): { readonly endpointId?: string } {
  if (typeof raw !== "string") return {};
  const url = URL.parse(raw);
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) return {};
  // The path identifies the service on a shared host. Ignore credentials, query
  // and fragment, which can contain tokens and differ between tools.
  url.hostname = url.hostname.replace(/\.$/u, "");
  const endpoint = url.origin + url.pathname.replace(/\/+$/u, "");
  return { endpointId: NodeCrypto.createHmac("sha256", key).update(endpoint).digest("hex") };
}
