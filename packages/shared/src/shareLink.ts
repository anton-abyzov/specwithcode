// Only the plain wrapper URL crosses the app boundary. In particular no frame
// path, unlock, fragment, query, userinfo or normalized dot segment is valid.
export const shareTokenPattern = /^([0-9a-f]{32})\.([0-9a-f]{64})$/;
export function parseShareLink(value: string) {
  const match = /^https:\/\/([a-z0-9.-]+)\/s\/([^/]+)\/$/.exec(value);
  if (!match || !shareTokenPattern.test(match[2]!)) return null;
  try {
    const url = new URL(value);
    if (url.href !== value || url.hostname.endsWith(".")) return null;
    return { origin: url.origin, token: match[2]! };
  } catch {
    return null;
  }
}
export const shareLink = (origin: string, token: string) => origin + "/s/" + token + "/";
