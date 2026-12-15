import {
  isExtensionlessFileName,
  isInlineCodeFileReference,
} from "@specweave-studio/shared/markdownFilePaths";
import {
  hasLocalMarkdownReference,
  isPortableDestination,
} from "./personalContinuationMarkdown.ts";

/**
 * Plain history is rendered again on the destination. A relative image, a
 * file chip, or a fallback picture in a code span can then open a different
 * file. Check the text after resolving verified attachment chips to names.
 * Do not rewrite it: the message the owner approves must be the one copied.
 */
const entities = new Map([
  ["sol", "/"],
  ["bsol", "\\"],
  ["colon", ":"],
  ["period", "."],
  ["percnt", "%"],
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["lpar", "("],
  ["rpar", ")"],
  ["lbrack", "["],
  ["rbrack", "]"],
  ["lsqb", "["],
  ["rsqb", "]"],
  ["grave", "`"],
  ["quot", '"'],
  ["apos", "'"],
  ["tab", "\t"],
  ["newline", "\n"],
  ["nbsp", " "],
  ["tilde", "~"],
]);

function decodeSyntax(text: string) {
  // Decode the syntax characters even when an adjacent escape is malformed.
  return text
    .replace(/%([\da-f]{2})|&(#x[\da-f]+|#\d+|[a-z]+);/gi, (raw, hex, name) => {
      if (hex) return String.fromCharCode(Number.parseInt(hex, 16));
      if (name[0] !== "#") return entities.get(name.toLowerCase()) ?? raw;
      const code =
        name[1].toLowerCase() === "x"
          ? Number.parseInt(name.slice(2), 16)
          : Number.parseInt(name.slice(1), 10);
      return code <= 0x10ffff ? String.fromCodePoint(code) : raw;
    })
    .replace(/\\([/.:])/g, "$1")
    .replace(/[\u200b\u2060\ufeff\u00ad]/g, "");
}

// Link destinations are an allowlist: even a bare word can name a file.
// Inspect the written target too. An encoded "https:" prefix can itself be
// read as a relative file by a renderer that classifies before decoding.
function unsafeDestination(text: string) {
  // Inline links/images and reference definitions, including angle brackets
  // and destinations on the following line. Quoted HTML attributes are distinct.
  const starts =
    /\]\s*\(\s*<?|\]:\s*<?|(?:^|[\s/"'])(?:href|(?:data-local-)?src|poster|datalocalsrc|xlink:href)\s*=\s*["']?/gi;
  for (const match of text.matchAll(starts)) {
    const target = text.slice(match.index + match[0].length).trimStart();
    if (!isPortableDestination(target)) return true;
  }
  return /(?:^|[\s/])srcset\s*=|:codex-(?:file-citation|artifact-template)\b/i.test(text);
}

const hostScheme =
  /\b(?:file|filesystem|blob|sandbox|attachments?|assets?|media-file|(?:studio|swc|persi|specwithcode|local|app)(?:-[\w-]{1,48})?|x-apple\.systempreferences):(?=\S)/i;
// CommonMark may split off a link's closing delimiter and turn the next
// text node into a file chip. Keep markup and its neighbours intact. Never
// decode the path/query of a remote URL into new words like "photos/file.jpg".
// Scheme-relative URLs require an explicit domain. Leave "// comment" alone.
// Keep parenthesized words and array query keys inside the URL. A closing
// Markdown delimiter or the start of a new link ends it.
const externalUrl =
  /(?:\bhttps?:|(?<![\w.:/\\])(?=\/\/[\w%[-]))\/\/(?:\[[^\]\s<>()"'`\\]*\])?(?:[^\s<>()[\]"'`\\]|\([^()\s<>"'`\\[\]]*\)|\[\d*\](?==)|'(?=[\w%]))*/gi;

function remoteUrl(value: string): boolean {
  if (!isPortableDestination(value)) return false;
  try {
    const url = new URL(value, "https://example.invalid");
    if (url.username || url.password || url.hostname.length > 254) return false;
    // The URL parser canonicalizes encoded, integer, octal and abbreviated
    // IPv4 hosts and compressed IPv6 literals before this check.
    const host = url.hostname.replace(/[.,;:!?_*~]+$/, "");
    return (
      host.length > 0 &&
      !/(?:^|\.)localhost$|^127\.|^0\.0\.0\.0$|^\[::(?:1|ffff:(?:7f[\da-f]{2}:[\da-f]+|0:0))?\]$/i.test(
        host,
      )
    );
  } catch {
    return false;
  }
}

function maskRemoteUrls(text: string): string | null {
  if (!text.includes("//")) return text;
  let safe = true;
  const masked = text.replace(externalUrl, (url) => {
    if (!remoteUrl(url)) safe = false;
    return "https://example.invalid";
  });
  return safe ? masked : null;
}

// Absolute, home-relative, explicit relative, drive, UNC and prose paths.
// Leave dates, fractions and standalone slash commands such as /compact alone.
const localPath =
  /(?:^|[\s([{"'`<>=:«“‘*_|@])(?:[a-z]:[\\/]|\\\\|(?:~|\.{1,2})[\\/]|\/(?!\/)[^\s`/<>]*(?:\/|\.[\w-]))/iu;
// In prose the client turns example.com/guide.pdf into an external link.
// An explicit Markdown target still needs a web scheme above.
const webDomain =
  /^[a-z0-9.-]+\.(?:com|org|net|io|dev|ai|app|co|sh|so|gg|me|xyz|tech|cloud|site|page|run|ly)$/i;
function relativeFile(text: string) {
  const candidates =
    /(?:^|[\s([{"'`<>=:«“‘*|@])([\p{L}\p{M}\p{N}._%+-]+)[\\/][^\s([{"'`<>=:«“‘*|@]*\.[a-z]/giu;
  for (const match of text.matchAll(candidates)) {
    if (!webDomain.test(match[1]!)) return true;
  }
  return false;
}

const documentName =
  /^[\w*?{}.,-]+\.(?:mdx?|txt|pdf|html?|csv|log|png|jpe?g|gif|webp|svg|ico|icns|mp4|mov|webm|mp3|wav|m4a|zip|tgz|gz|dmg|pkg|crx|docx|xlsx|pptx)(?:$|[:#?])/i;
function codeReference(text: string) {
  // A backticked absolute path also triggers the media fallback, including
  // names with spaces. Bare names are file chips in code, not in prose.
  const block = text.includes("```") || text.includes("~~~");
  if (!block && !text.includes("`") && !/^(?: {4}|\t)/m.test(text)) return false;
  const words = block
    ? /(?:`\s*|^[ \t]*(?:>[ \t]*)*)([^\s`]+)/gm
    : /(?:`\s*|^(?: {4}|\t)[ \t]*)([^\s`]+)/gm;
  for (const match of text.matchAll(words)) {
    const word = match[1]!;
    if (
      isPortableDestination(word) ||
      (/^\/[a-z][\w-]*$/i.test(word) &&
        !isExtensionlessFileName(word.slice(1)) &&
        text[match.index + match[0].length] === "`")
    )
      continue;
    if (
      word.length > 4096 ||
      isInlineCodeFileReference(word) ||
      word.startsWith("/") ||
      word.endsWith("/") ||
      documentName.test(word) ||
      ((word.includes("/") || word.includes("\\")) && /\.[\w-]+(?::\d+)?$/.test(word)) ||
      (word.includes("{") && word.includes("}") && word.includes(".")) ||
      isExtensionlessFileName(word.split(":", 1)[0]!) ||
      (/[\\/]/.test(word) && /:\d+/.test(word)) ||
      /^[\w.-]+\.\w+:\d+/.test(word)
    )
      return true;
  }
  return false;
}

// Chat preserves drive separators before punctuation. Standard GFM can
// instead erase both separators and turn the entire path into a mail link.
// A drive-qualified backslash path is local regardless of Markdown boundaries.
const windowsDrive = /[a-z]:\\/i;

function unsafeText(text: string): boolean {
  // CommonMark and the URL/file resolvers decode at different stages.
  // Bound the passes and fail closed on deeper layers of escaping.
  for (let depth = 0; depth < 4; depth++) {
    // A drive prefix can begin directly against a URL. The backslash
    // terminates the URL, so check the prefix before masking any part of it.
    if (windowsDrive.test(text)) return true;
    const masked = maskRemoteUrls(text);
    if (masked === null) return true;
    text = masked;
    if (
      unsafeDestination(text) ||
      hostScheme.test(text) ||
      localPath.test(text) ||
      relativeFile(text) ||
      codeReference(text)
    )
      return true;
    const decoded = decodeSyntax(text);
    if (decoded === text) return false;
    text = decoded;
  }
  return true;
}

export function hasLocalContinuationReference(text: string): boolean {
  return unsafeText(text) || hasLocalMarkdownReference(text, unsafeText);
}
