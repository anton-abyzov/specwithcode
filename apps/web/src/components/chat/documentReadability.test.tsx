import ReactMarkdown from "react-markdown";
import { renderToStaticMarkup } from "react-dom/server";
import rehypeRaw from "rehype-raw";
import remarkGfm from "remark-gfm";
import { describe, expect, it } from "vite-plus/test";

import { remarkDocumentReadability } from "./documentReadability";

const render = (text: string) =>
  renderToStaticMarkup(
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkDocumentReadability]}
      rehypePlugins={[rehypeRaw]}
    >
      {text}
    </ReactMarkdown>,
  );

const COMMIT = "4be1f0c9d2a7e65b31c8f09a7d4e2b6c58a1f3e0";

describe("remarkDocumentReadability", () => {
  it("gives each statement line its own paragraph, as the agent wrote them", () => {
    const html = render(
      [
        "# Release verified",
        `API merged at ${COMMIT}; release successful. Six API pods Ready, zero restarts, exact tag and registry digests verified.`,
        "Coach check at 04:16:13Z: owner report 403, clearance 200, zero rows, zero production mutations.",
        "Private report: /Users/example/Downloads/release/report.html",
      ].join("\n"),
    );
    expect(html.match(/<p>/g)).toHaveLength(3);
    expect(html).toContain(`<code>${COMMIT}</code>`);
    // Shown in full, never shortened to a file-name chip.
    expect(html).toContain("<code>/Users/example/Downloads/release/report.html</code>");
  });

  it("keeps hard-wrapped prose as one paragraph", () => {
    const wrapped = [
      "The import reads every registration export in the folder and keeps the",
      "newest row for each player. Payments that Square reports as refunded are",
      "subtracted once.",
    ].join("\n");
    expect(render(wrapped)).toBe(`<p>${wrapped}</p>`);
  });

  it("finds a line's last word without backtracking on a long blob", () => {
    const blob = `Payload: ${"A".repeat(60_000)}\nNext line.\nLast line.`;
    // A backtracking scan would never return; the test timeout is the bound.
    expect(render(blob)).toContain("Next line.");
  });

  it.each(["Saved to /Users/me/My Documents/report.md today."])(
    "leaves a path it cannot be sure of as plain text: %s",
    (line) => {
      expect(render(line)).not.toContain("<code>");
    },
  );

  it("leaves list items and fenced code untouched", () => {
    const list = "- Done.\n  Next step.";
    expect(render(list)).toBe("<ul>\n<li>Done.\nNext step.</li>\n</ul>");
    const fence = `\`\`\`\n${COMMIT}\n/Users/example/file.md\n\`\`\``;
    expect(render(fence)).toBe(`<pre><code>${COMMIT}\n/Users/example/file.md\n</code></pre>`);
  });
});
