import { prosePathMatches } from "@specweave-studio/shared/proseFilePaths";

export { prosePathMatches, type ProsePathMatch } from "@specweave-studio/shared/proseFilePaths";

type MarkdownNode = {
  type?: string;
  value?: string;
  data?: { hProperties?: Record<string, unknown> };
  children?: MarkdownNode[];
};

/** Marks a node the plugin made, so the renderer copies it without backticks. */
export const PROSE_PATH_PROPERTY = "dataProsePath";

/**
 * Splits text nodes around their local paths, each path becoming inline code
 * marked as prose. Text inside links, code and HTML is left alone. Runs before
 * the plugin that tags inline code for file chips.
 */
export function remarkProseFilePaths() {
  return (tree: MarkdownNode) => {
    const visit = (node: MarkdownNode) => {
      if (!node.children || node.type === "link" || node.type === "linkReference") return;
      const next: MarkdownNode[] = [];
      let changed = false;
      for (const child of node.children) {
        if (child.type !== "text" || typeof child.value !== "string") {
          visit(child);
          next.push(child);
          continue;
        }
        const matches = prosePathMatches(child.value);
        if (matches.length === 0) {
          next.push(child);
          continue;
        }
        changed = true;
        let cursor = 0;
        for (const match of matches) {
          if (match.start > cursor)
            next.push({ type: "text", value: child.value.slice(cursor, match.start) });
          next.push({
            type: "inlineCode",
            value: match.path,
            data: { hProperties: { [PROSE_PATH_PROPERTY]: "" } },
          });
          cursor = match.end;
        }
        if (cursor < child.value.length)
          next.push({ type: "text", value: child.value.slice(cursor) });
      }
      if (changed) node.children = next;
    };
    visit(tree);
  };
}
