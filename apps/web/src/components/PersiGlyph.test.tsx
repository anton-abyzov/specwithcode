import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { PersiGlyph } from "./PersiGlyph";

describe("PersiGlyph", () => {
  it("draws the prompt, the ring and the body on the 16 unit grid in each tone", () => {
    for (const tone of ["gold", "lavender", "mono"] as const) {
      const markup = renderToStaticMarkup(<PersiGlyph tone={tone} className="size-4" />);
      expect(markup).toContain('viewBox="0 0 16 16"');
      expect(markup).toContain(`data-persi-glyph="${tone}"`);
      expect(markup).toContain('aria-hidden="true"');
      expect(markup.match(/<circle/g)).toHaveLength(2);
    }
    expect(renderToStaticMarkup(<PersiGlyph />)).toContain("fill-[#FFC24D]");
    expect(renderToStaticMarkup(<PersiGlyph tone="lavender" />)).not.toContain("#FFC24D");
  });

  it("takes only the text colour in mono", () => {
    const markup = renderToStaticMarkup(<PersiGlyph tone="mono" />);
    expect(markup).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(markup).toContain("fill-current");
  });

  it("gives each mark on a page its own mask", () => {
    const markup = renderToStaticMarkup(
      <>
        <PersiGlyph />
        <PersiGlyph />
      </>,
    );
    const ids = [...markup.matchAll(/<mask id="([^"]+)"/g)].map((match) => match[1]);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) expect(markup).toContain(`mask="url(#${id})"`);
  });
});
