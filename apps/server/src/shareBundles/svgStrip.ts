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
  if (node.name === textNode) return escapeHtml(node.text);
  if (!shapes.has(node.name)) return "";
  const attrs: string[] = [];
  if (node.name === "svg")
    attrs.push('xmlns="http://www.w3.org/2000/svg"', 'xmlns:xlink="http://www.w3.org/1999/xlink"');
  for (const [key, raw] of Object.entries(node.attrs)) {
    let value = raw;
    if (key === "href" || key === "xlink:href") {
      if (node.name === "image" && /^data:/i.test(value)) value = value.replace(/[ \r\n\t]/g, "");
      if (!fragment.test(value) && !(node.name === "image" && image.test(value))) continue;
    } else {
      if (!attributes.has(key)) continue;
      if (
        !(key === "id" && fragment.test("#" + value)) &&
        !/^[\w\s.,%+#"'-]*$/.test(value) &&
        !/^url\((['"]?)#[\w.:-]+\1\)$/.test(value) &&
        !/^(?:(?:rgba?|hsla?|translate|scale|rotate|matrix|skewX|skewY)\([\d.,%+\seE-]+\)\s*)+$/.test(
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
    node.children
      .filter((child) => child.name !== textNode || node.name === "text" || node.name === "tspan")
      .map(render)
      .join("") +
    "</" +
    node.name +
    ">"
  );
}

// The Office reader combines direct text into one string. Mark text runs in
// document order before parsing, so a tspan stays between its surrounding words.
// Both internal names are forbidden in the source, including closing tags.
const container = "persiSvgContainer";
const textNode = "persiSvgText";
function drawingDocument(source: string) {
  if (source.includes(container) || source.includes(textNode))
    throw new Error("Reserved SVG name.");
  const token =
    /<!--([\s\S]*?)-->|<\?[^?]*\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(?:"[^"<]*"|'[^'<]*'|[^<>"'])+>|[^<]+/gy;
  const parts = ["<" + container + ">"];
  let position = 0;
  let depth = 0;
  while (position < source.length) {
    const match = token.exec(source);
    if (!match) throw new Error("Malformed SVG.");
    position = token.lastIndex;
    const [raw, comment, cdata] = match;
    if (comment !== undefined) {
      if (comment.includes("--")) throw new Error("Invalid SVG comment.");
      continue;
    }
    if (raw.startsWith("<?")) {
      if (!raw.endsWith("?>")) throw new Error("Invalid processing instruction.");
      continue;
    }
    if (cdata !== undefined)
      parts.push("<" + textNode + ">", escapeHtml(cdata), "</" + textNode + ">");
    else if (raw.startsWith("<")) {
      if (raw.startsWith("</")) depth--;
      else if (!raw.endsWith("/>")) depth++;
      parts.push(raw);
    } else if (!raw.trim() && depth === 0) continue;
    else parts.push("<" + textNode + ">", raw, "</" + textNode + ">");
  }
  parts.push("</" + container + ">");
  return parts.join("");
}

export function svgStrip(source: string) {
  const wrapper = parseXml(drawingDocument(source));
  const root = wrapper.children[0];
  if (wrapper.text.trim() || wrapper.children.length !== 1 || root?.name !== "svg")
    throw new Error("Invalid SVG drawing.");
  return render(root);
}
