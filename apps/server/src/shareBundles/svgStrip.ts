import { parseXml, type XmlElement } from "../design/import/xml.ts";
import { escapeHtml } from "./indexPage.ts";

const shapes = new Set(
  "svg g defs symbol use path rect circle ellipse line polyline polygon text tspan image clipPath mask linearGradient radialGradient stop pattern marker".split(
    " ",
  ),
);
const attributes = new Set(
  "id viewBox width height x y x1 y1 x2 y2 cx cy rx ry r fx fy d points transform preserveAspectRatio opacity fill fill-opacity fill-rule stroke stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset stroke-opacity font-family font-size font-weight font-style text-anchor dominant-baseline direction letter-spacing dx dy clip-path clip-rule mask marker-start marker-mid marker-end offset stop-color stop-opacity gradientUnits gradientTransform patternUnits patternTransform".split(
    " ",
  ),
);
const fragment = /^#[a-zA-Z0-9_.:-]+$/;
const image = /^data:image\/(?:png|jpeg|webp|gif|avif);base64,[a-zA-Z0-9+/]+={0,2}$/i;

// Rebuild from a closed vocabulary. Never forward style, namespace declarations,
// CSS escapes, animation, or arbitrary functions from the input document.
function render(node: XmlElement): string {
  if (!shapes.has(node.name)) return "";
  const attrs: string[] = [];
  if (node.name === "svg")
    attrs.push('xmlns="http://www.w3.org/2000/svg"', 'xmlns:xlink="http://www.w3.org/1999/xlink"');
  for (const [key, value] of Object.entries(node.attrs)) {
    if (key === "href" || key === "xlink:href") {
      if (!fragment.test(value) && !(node.name === "image" && image.test(value))) continue;
    } else {
      if (!attributes.has(key)) continue;
      if (
        !/^[\w\s.,%+#'-]*$/.test(value) &&
        !/^url\(#[\w.:-]+\)$/.test(value) &&
        !/^(?:(?:rgb|rgba|translate|scale|rotate|matrix|skewX|skewY)\([\d.,%+ eE-]+\)\s*)+$/.test(
          value,
        )
      )
        continue;
    }
    attrs.push(key + '="' + escapeHtml(value) + '"');
  }
  const text = node.name === "text" || node.name === "tspan" ? escapeHtml(node.text) : "";
  return (
    "<" +
    [node.name, ...attrs].join(" ") +
    ">" +
    text +
    node.children.map(render).join("") +
    "</" +
    node.name +
    ">"
  );
}

export function svgStrip(source: string) {
  const wrapper = parseXml("<drawing>" + source + "</drawing>");
  const root = wrapper.children[0];
  if (wrapper.text.trim() || wrapper.children.length !== 1 || root?.name !== "svg")
    throw new Error("Invalid SVG drawing.");
  return render(root);
}
