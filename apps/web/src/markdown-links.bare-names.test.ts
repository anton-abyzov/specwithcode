import { describe, expect, it } from "vite-plus/test";

import {
  confirmedFileLink,
  confirmedFileLinks,
  isBareFileNameSpan,
  resolveInlineCodeFileLinks,
} from "./markdown-links";

const CWD = "/Users/me/Projects/umbrella";

describe("bare file names", () => {
  it("knows a bare name from a path", () => {
    expect(isBareFileNameSpan("llms.txt")).toBe(true);
    expect(isBareFileNameSpan("app.ts:12")).toBe(true);
    expect(isBareFileNameSpan("docs/llms.txt")).toBe(false);
    expect(isBareFileNameSpan("~/notes.md")).toBe(false);
    expect(isBareFileNameSpan("C:\\notes.md")).toBe(false);
  });

  it("holds a bare name, and a line after it, until the host confirms it", () => {
    const links = resolveInlineCodeFileLinks(["llms.txt", ":12", "docs/page.md"], CWD);
    expect(links.get("llms.txt")?.requiresHost).toBe(true);
    expect(links.get(":12")?.requiresHost).toBe(true);
    expect(links.get("docs/page.md")?.requiresHost).toBeUndefined();
    expect([...confirmedFileLinks(links).keys()]).toEqual(["docs/page.md"]);
  });

  it("keeps only the confirmed files of shorthand", () => {
    const links = resolveInlineCodeFileLinks(["findings-{B,C}.md"], CWD);
    const shorthand = links.get("findings-{B,C}.md")!;
    expect(confirmedFileLink(shorthand)?.expansions).toEqual([]);
  });
});

describe("inline code spans", () => {
  it("reads code as Markdown does", async () => {
    const { inlineCodeSpans } = await import("./markdown-links");
    expect(inlineCodeSpans("A literal \\`, then see `README.md`.")).toEqual(["README.md"]);
    expect(inlineCodeSpans("Drive `C:\\` and `README.md`.")).toEqual(["C:\\", "README.md"]);
    expect(inlineCodeSpans("See `README.md\n` here.")).toEqual(["README.md\n"]);
    // A blank line ends the paragraph: the opener in the first one stays text.
    expect(inlineCodeSpans("Open `a\n\nb` later `c.md`.")).toEqual([" later "]);
    expect(inlineCodeSpans("Fence ``a `b` c`` done.")).toEqual(["a `b` c"]);
    expect(inlineCodeSpans("Slash \\\\`README.md`.")).toEqual(["README.md"]);
  });
});

describe("file reference spans", () => {
  it("reads ``` inside a sentence as inline code, not a fence", async () => {
    const { fileReferenceSpans } = await import("./markdown-links");
    expect(fileReferenceSpans("See ```README.md``` here.")).toEqual(["README.md"]);
    expect(fileReferenceSpans("```README.md``` is the file.")).toEqual(["README.md"]);
    expect(fileReferenceSpans("```\n`a.md`\n````\nSee `README.md`.")).toEqual(["README.md"]);
    expect(fileReferenceSpans("````\n```\n`a.md`\n````\nSee `b.md`.")).toEqual(["b.md"]);
    expect(fileReferenceSpans("```ts\nconst a = `x.md`;\n```\nSee `y.md`.")).toEqual(["y.md"]);
    expect(fileReferenceSpans("Run:\n```\n`a.md`\n```\nthen `b.md`.")).toEqual(["b.md"]);
  });

  it("reads a fence on a list item's line and a message with CRLF line ends", async () => {
    const { fileReferenceSpans } = await import("./markdown-links");
    expect(fileReferenceSpans("- ```bash\n  npm i `a.md`\n  ```\n\nSee `README.md`.")).toEqual([
      "README.md",
    ]);
    expect(fileReferenceSpans("1. ```\n   `a.md`\n   ```\n2. `b.md`")).toEqual(["b.md"]);
    // The item ends with its fence still open: what follows is not code.
    expect(fileReferenceSpans("- ```\n  `a.md`\n\nSee `README.md`.")).toEqual(["README.md"]);
    expect(fileReferenceSpans("Run:\r\n```\r\n`a.md`\r\n```\r\nSee `README.md`.\r\n")).toEqual([
      "README.md",
    ]);
    expect(fileReferenceSpans("```\n`a.md`\n  - x\nstill `b.md`")).toEqual([]);
  });

  it("never pairs a stray backtick with another block's", async () => {
    const { inlineCodeSpans } = await import("./markdown-links");
    expect(inlineCodeSpans("- press ` key\n- see `README.md`\n")).toEqual(["README.md"]);
    expect(inlineCodeSpans("## The ` key\nSee `README.md`.")).toEqual(["README.md"]);
    expect(inlineCodeSpans("| ` | x |\n| `README.md` | y |")).toEqual(["README.md"]);
    expect(inlineCodeSpans("A ` key.\r\n\r\nSee `README.md`.")).toEqual(["README.md"]);
  });
});
