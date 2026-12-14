/**
 * Which destinations the preview browser refuses: link-local addresses and
 * cloud instance-metadata endpoints. Loopback, private LAN, carrier-grade NAT
 * (Tailscale), unique-local IPv6 and `.local` names stay reachable, since
 * people preview their own dev servers there.
 *
 * Pure, so the server, the desktop main process and the web renderer can all
 * use it. Addresses come in as text: a URL host, a resolver result, or what a
 * proxy request named.
 */

/** What an agent reads when the preview refuses a destination. */
export const PREVIEW_BLOCKED_DESTINATION_MESSAGE =
  "The preview does not open link-local or cloud metadata addresses.";

// Metadata endpoints outside the link-local ranges, by provider:
// Alibaba Cloud, Azure's platform endpoint (WireServer), Oracle Cloud Classic.
const BLOCKED_IPV4 = new Set(["100.100.100.200", "168.63.129.16", "192.0.0.192"]);

// AWS instance metadata and EKS Pod Identity, Google Cloud metadata, and
// Oracle Cloud metadata, each over IPv6.
const BLOCKED_IPV6 = new Set(
  ["fd00:ec2::254", "fd00:ec2::23", "fd20:ce::254", "fd00:c1::a9fe:a9fe"].map((address) =>
    parseIPv6(address)!.join(","),
  ),
);

// Names that only ever lead to a metadata endpoint. The server also checks
// where every name resolves; this list serves callers that cannot.
const BLOCKED_NAMES = new Set(["metadata.google.internal", "metadata.goog"]);

/** The four bytes of a dotted-decimal IPv4 address, or undefined. */
function parseIPv4(text: string): ReadonlyArray<number> | undefined {
  const parts = text.split(".");
  if (parts.length !== 4) return undefined;
  const bytes = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
  return bytes.every((byte) => byte >= 0 && byte <= 255) ? bytes : undefined;
}

/**
 * The sixteen bytes of an IPv6 address, or undefined. Takes brackets, a zone
 * suffix, and a dotted IPv4 tail.
 */
function parseIPv6(text: string): ReadonlyArray<number> | undefined {
  let bare = text.startsWith("[") && text.endsWith("]") ? text.slice(1, -1) : text;
  bare = bare.split("%", 1)[0]!;
  if (!bare.includes(":")) return undefined;
  let tail: ReadonlyArray<number> = [];
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(bare);
  if (dotted) {
    const ipv4 = parseIPv4(dotted[1]!);
    if (!ipv4) return undefined;
    tail = ipv4;
    // "::ffff:1.2.3.4" leaves "::ffff"; "::1.2.3.4" leaves "::".
    bare = bare.slice(0, dotted.index);
    if (!bare.endsWith(":")) return undefined;
    if (!bare.endsWith("::")) bare = bare.slice(0, -1);
  }
  const halves = bare.split("::");
  if (halves.length > 2) return undefined;
  const groupsOf = (half: string) => (half === "" ? [] : half.split(":"));
  const head = groupsOf(halves[0]!);
  const groupCount = 8 - tail.length / 2;
  let groups = head;
  if (halves.length === 2) {
    const rest = groupsOf(halves[1]!);
    // "::" stands for at least one group of zeros.
    const fill = groupCount - head.length - rest.length;
    if (fill < 1) return undefined;
    groups = [...head, ...Array<string>(fill).fill("0"), ...rest];
  }
  if (groups.length !== groupCount) return undefined;
  const bytes: Array<number> = [];
  for (const group of groups) {
    if (!/^[\da-f]{1,4}$/i.test(group)) return undefined;
    const value = Number.parseInt(group, 16);
    bytes.push(value >> 8, value & 0xff);
  }
  return [...bytes, ...tail];
}

const isBlockedIPv4 = (bytes: ReadonlyArray<number>) =>
  (bytes[0] === 169 && bytes[1] === 254) || BLOCKED_IPV4.has(bytes.join("."));

const startsWith = (bytes: ReadonlyArray<number>, prefix: ReadonlyArray<number>) =>
  prefix.every((byte, index) => bytes[index] === byte);

/**
 * The IPv4 addresses an IPv6 address carries for a translator or tunnel to
 * reach: mapped, compatible and translated forms, NAT64 (the well-known and
 * local-use prefixes), 6to4, and both Teredo addresses.
 */
function embeddedIPv4(bytes: ReadonlyArray<number>): ReadonlyArray<ReadonlyArray<number>> {
  const last = bytes.slice(12);
  const zeros = (count: number) => Array<number>(count).fill(0);
  if (
    startsWith(bytes, [...zeros(10), 0xff, 0xff]) ||
    startsWith(bytes, zeros(12)) ||
    startsWith(bytes, [...zeros(8), 0xff, 0xff, 0, 0]) ||
    startsWith(bytes, [0, 0x64, 0xff, 0x9b, ...zeros(8)]) ||
    startsWith(bytes, [0, 0x64, 0xff, 0x9b, 0, 1])
  ) {
    return [last];
  }
  if (startsWith(bytes, [0x20, 0x02])) return [bytes.slice(2, 6)];
  if (startsWith(bytes, [0x20, 0x01, 0, 0])) {
    return [bytes.slice(4, 8), last.map((byte) => byte ^ 0xff)];
  }
  return [];
}

function isBlockedIPv6(bytes: ReadonlyArray<number>): boolean {
  if (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0x80) return true;
  if (BLOCKED_IPV6.has(bytes.join(","))) return true;
  return embeddedIPv4(bytes).some(isBlockedIPv4);
}

/**
 * Whether the preview refuses an IP address, given as text (dotted IPv4, or
 * IPv6 with or without brackets). Text that is no address is not refused here.
 */
export function isBlockedPreviewAddress(address: string): boolean {
  const ipv4 = parseIPv4(address);
  if (ipv4) return isBlockedIPv4(ipv4);
  const ipv6 = parseIPv6(address);
  return ipv6 !== undefined && isBlockedIPv6(ipv6);
}

/**
 * Whether the preview refuses a URL host as written, without resolving it.
 * Expects a parsed URL's `hostname`, which spells every IPv4 form (decimal,
 * hex, octal, short) as dotted decimal.
 */
export function isBlockedPreviewHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return BLOCKED_NAMES.has(host) || isBlockedPreviewAddress(host);
}

/** Whether the preview refuses a URL by its host as written; unparseable URLs are not refused here. */
export function isBlockedPreviewUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return isBlockedPreviewHost(parsed.hostname);
}
