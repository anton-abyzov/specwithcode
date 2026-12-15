import type { Nodes } from "mdast";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { describe, expect, it } from "vite-plus/test";

import { CHAT_REMARK_GFM } from "./markdown-gfm";
import { remarkNormalizeListItemIndentation } from "./markdown-list-indentation";
import { remarkPreserveWindowsPathText } from "./markdown-windows-paths";
import { prosePathMatches, remarkProseFilePaths } from "./proseFilePaths";

const paths = (text: string) => prosePathMatches(text).map((match) => match.path);

describe("prosePathMatches", () => {
  it("finds absolute, home and Windows paths written as prose", () => {
    expect(
      paths(
        "Open /Users/me/umb/.specweave/increments/1581/reports/gallery/index.html on M5, " +
          "the clip is ~/Movies/b1a_9x16.mp4. Notes: C:\\Users\\me\\notes.txt",
      ),
    ).toEqual([
      "/Users/me/umb/.specweave/increments/1581/reports/gallery/index.html",
      "~/Movies/b1a_9x16.mp4",
      "C:\\Users\\me\\notes.txt",
    ]);
  });

  it("drops sentence punctuation and keeps folders that end in a slash", () => {
    expect(paths("See (/tmp/out/report.md), then ~/Downloads/cws/.")).toEqual([
      "/tmp/out/report.md",
      "~/Downloads/cws/",
    ]);
    expect(paths("He wrote “/Users/me/a.json”.")).toEqual(["/Users/me/a.json"]);
    // Straight quotes are attribute or directive syntax, not prose.
    expect(paths(':codex-file-citation{path="/tmp/project/a.xlsx"}')).toEqual([]);
  });

  it("leaves URLs, fractions, API routes and hidden files as prose", () => {
    for (const text of [
      "https://example.com/docs/page.html",
      "and/or 24/7",
      "the /api/v1 route",
      "a bare / here",
      "file.ts:12",
      "~/.zshrc",
      "/etc/hosts",
      "x/Users/me/a.md",
      "GET /api/v1/schema.json?format=compact",
      "/tmp/a.md#section",
      "/tmp/notes/a.b c.md",
      "/tmp/notes/a.b c final.md",
      "/tmp/notes/a.b  c.md",
    ]) {
      expect(paths(text), text).toEqual([]);
    }
  });
});

describe("remarkProseFilePaths", () => {
  it.each([
    {
      source: "~~/tmp/itinerary.png~~[link](https://persi.dev)/tmp/after.png",
      expected: ["/tmp/itinerary.png", "/tmp/after.png"],
    },
    { source: "~~C:\\+photos\\@today.png~~", expected: ["C:\\+photos\\@today.png"] },
    { source: "-       ~~/tmp/booking.png~~", expected: ["/tmp/booking.png"] },
  ])("turns the rendered text nodes of $source into file chips", ({ source, expected }) => {
    const parser = unified()
      .use(remarkParse)
      .use([
        CHAT_REMARK_GFM,
        remarkPreserveWindowsPathText,
        remarkNormalizeListItemIndentation,
        remarkProseFilePaths,
      ]);
    const found: string[] = [];
    const collect = (node: Nodes) => {
      if (node.type === "inlineCode") found.push(node.value);
      if ("children" in node) node.children.forEach(collect);
    };
    const tree = parser.parse(source);
    parser.runSync(tree, source);
    collect(tree);
    expect(found).toEqual(expected);
  });

  it("turns prose paths into marked inline code and leaves links and code alone", () => {
    const tree = {
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [
            { type: "text", value: "Saved to /Users/me/out/a.png and " },
            { type: "inlineCode", value: "/Users/me/b.png" },
            {
              type: "link",
              children: [{ type: "text", value: "/Users/me/c.png" }],
            },
            { type: "strong", children: [{ type: "text", value: "~/d/e.md" }] },
          ],
        },
      ],
    };
    remarkProseFilePaths()(tree);
    const paragraph = tree.children[0]!;
    expect(paragraph.children).toEqual([
      { type: "text", value: "Saved to " },
      {
        type: "inlineCode",
        value: "/Users/me/out/a.png",
        data: { hProperties: { dataProsePath: "" } },
      },
      { type: "text", value: " and " },
      { type: "inlineCode", value: "/Users/me/b.png" },
      { type: "link", children: [{ type: "text", value: "/Users/me/c.png" }] },
      {
        type: "strong",
        children: [
          { type: "inlineCode", value: "~/d/e.md", data: { hProperties: { dataProsePath: "" } } },
        ],
      },
    ]);
  });
});
