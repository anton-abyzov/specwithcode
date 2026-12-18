import { expect, it } from "vite-plus/test";
import { svgStrip } from "./svgStrip.ts";

it.each([
  "<script>bad()</script>",
  '<circle onload="bad()"/>',
  "<foreignObject><p>bad</p></foreignObject>",
  '<image href="https://bad.example"/>',
  '<image xlink:href="https://bad.example"/>',
  '<use href="bad.svg#id"/>',
  '<path fill="url(https://bad.example)"/>',
  "<style>path{fill:url(https://bad.example)}</style>",
  '<path style="stroke:url(https://bad.example)"/>',
  '<image href="data:image/svg+xml;base64,bad"/>',
  '<set attributeName="href" to="bad"/>',
  '<path fill="u&#114;l(https://bad.example)"/>',
])("strips %s", (part) => {
  expect(svgStrip("<svg>" + part + "</svg>")).not.toMatch(
    /bad|script|foreignObject|onload|style|<set/,
  );
});
it.each([
  '<!DOCTYPE svg [<!ENTITY a "x"><!ENTITY b "&a;&a;&a;&a;">]><svg>&b;</svg>',
  "<svg><path></svg>",
  "<svg/><svg/>",
  "<svg><g>",
  "<html/>",
])("refuses %s", (s) => expect(() => svgStrip(s)).toThrow());
it("preserves shapes, text, local references and embedded images", () => {
  const output = svgStrip(
    '<svg viewBox="0 0 20 20"><path id="line" d="M1 2 L4 5"/><use href="#line"/><text>A &amp; B</text><image href="data:image/png;base64,YQ=="/></svg>',
  );
  for (const kept of [
    'viewBox="0 0 20 20"',
    'd="M1 2 L4 5"',
    'href="#line"',
    "A &amp; B",
    "data:image/png;base64,YQ==",
  ])
    expect(output).toContain(kept);
});
it.each([
  "<svg/></drawing>garbage<drawing>",
  "<svg/></persiSvgContainer><script>x</script><persiSvgContainer>",
])("refuses an early container close %s", (source) => expect(() => svgStrip(source)).toThrow());
it("preserves interleaved words and safe drawing attributes", () => {
  const svg =
    svgStrip(`<svg><text font-family="&quot;Virgil&quot;, sans-serif">A <tspan>B</tspan> C</text><path id="a:b" fill="url('#a:b')" stroke="hsl(20, 50%, 30%)"/><image href="data:image/png;base64,YQ
=="/></svg>`);
  for (const part of [
    "A <tspan>B</tspan> C",
    "&quot;Virgil&quot;",
    'id="a:b"',
    "url(&#39;#a:b&#39;)",
    "hsl(20, 50%, 30%)",
    "data:image/png;base64,YQ==",
  ])
    expect(svg).toContain(part);
});
it("accepts trailing comments and whitespace in mixed-case embedded raster URLs", () => {
  const result = svgStrip('<svg><image href="DATA:image/png;base64,YQ\n=="/></svg>\n<!-- end -->');
  expect(result).toContain('href="DATA:image/png;base64,YQ=="');
});
