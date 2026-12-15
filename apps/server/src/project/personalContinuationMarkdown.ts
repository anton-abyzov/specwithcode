import {
  isInlineCodeFileReference,
  pathListLines,
} from "@specweave-studio/shared/markdownFilePaths";
import { prosePathMatches } from "@specweave-studio/shared/proseFilePaths";
import type { Nodes } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

// Match chat's CHAT_REMARK_GFM. A single tilde starts a home-relative path.
const parser = unified().use(remarkParse).use(remarkGfm, { singleTilde: false }).freeze();

export function isPortableDestination(target: string): boolean {
  return /^(?:https?:\/\/[^\s/\\<>]|\/\/[\w-]+\.[\w-]+|mailto:|tel:|#)/i.test(target);
}

// Parse only when formatting can change the boundaries of a file reference.
// Bound both document size and syntax density before invoking the parser on
// untrusted peer input. Plain long messages never enter the parser.
function needsParsing(text: string): boolean {
  // A scheme-relative URL can remain prose, including a parenthesized
  // path immediately after it. Inspect the unmasked text on the same nodes.
  if (text.includes("//") && text.includes("(")) return true;
  const possibleTarget = /[/\\%&[<>:]/.test(text) || /`[^`\s]|~~~[^~\s]/.test(text);
  return possibleTarget && /[\\~*_`|&[<>\r\n]/.test(text);
}

function overBudget(text: string): boolean {
  if (text.length > 1024 * 1024) return true;
  // GFM autolinks can retry a long word at many offsets. The total marker
  // count alone does not bound that work (for instance a long run of dots).
  let longWordWork = 0;
  for (const word of text.matchAll(/\S+/g)) {
    const size = word[0].length;
    if (size > 256 && (longWordWork += size * size) > 4096 * 4096) return true;
  }
  let syntax = 0;
  for (const _ of text.matchAll(/[\\~*_`|&[\]<>!#()\r\n]/g)) {
    if (++syntax > 4096) return true;
  }
  return false;
}

/**
 * Raw URL and fallback-media checks alone miss text that begins after a
 * Markdown boundary. The web renderer turns each such text node into file
 * chips independently, even when there is no space in the original message.
 */
export function hasLocalMarkdownReference(
  text: string,
  unsafeText: (value: string) => boolean,
): boolean {
  if (!needsParsing(text)) return false;
  if (overBudget(text)) return true;
  try {
    const pending: { node: Nodes; source: string }[] = [{ node: parser.parse(text), source: text }];
    let recoveryBudget = text.length;
    while (pending.length) {
      const { node, source } = pending.pop()!;
      switch (node.type) {
        case "text": {
          // Chat restores Windows separators that CommonMark considers
          // punctuation escapes. Inspect the original spelling of this node
          // as well as the decoded text, using the same node boundaries.
          const start = node.position?.start.offset;
          const end = node.position?.end.offset;
          const written =
            start === undefined || end === undefined ? node.value : source.slice(start, end);
          if (
            prosePathMatches(node.value).length ||
            (node.value !== text && unsafeText(node.value)) ||
            (written !== node.value && unsafeText(written))
          )
            return true;
          break;
        }
        case "link":
        case "image":
        case "definition":
          // Reference links and images resolve through their definition.
          if (!isPortableDestination(node.url) || unsafeText(node.url)) return true;
          if (node.type === "link") {
            for (const child of node.children) pending.push({ node: child, source });
          } else if (node.type === "image" && node.alt && unsafeText(node.alt)) return true;
          break;
        case "imageReference":
          if (node.alt && unsafeText(node.alt)) return true;
          break;
        case "linkReference":
          for (const child of node.children) pending.push({ node: child, source });
          break;
        case "inlineCode": {
          // Match chat's inline whitespace folding before path classification.
          const span = node.value.replace(/[ \t]*\r?\n[ \t]*/g, " ").trim();
          if (isInlineCodeFileReference(span) || unsafeText("`" + span + "`")) return true;
          break;
        }
        case "code": {
          const paths = pathListLines(node.value, node.lang ?? "");
          if (paths?.some(isInlineCodeFileReference) || unsafeText("```\n" + node.value + "\n```"))
            return true;
          break;
        }
        case "html":
          if (unsafeText(node.value)) return true;
          break;
        default:
          if (!("children" in node)) break;
          for (const child of node.children) {
            pending.push({ node: child, source });
            // Chat reparses an over-indented list item on the marker's line
            // as inline Markdown. Check both forms, limiting the total reparse
            // work to one more copy of the document.
            if (
              node.type === "listItem" &&
              child.type === "code" &&
              child.position?.start.line === node.position?.start.line &&
              /^[ \t]/.test(child.value)
            ) {
              recoveryBudget -= child.value.length;
              if (recoveryBudget < 0) return true;
              const recovered = "studio-markdown-inline-prefix:" + child.value.trim();
              pending.push({ node: parser.parse(recovered), source: recovered });
            }
          }
      }
    }
    return false;
  } catch {
    // No peer input may bypass the check because its Markdown failed to parse.
    return true;
  }
}
