// The measurements of the layout gate. `auditLayout` runs inside the page, so it
// uses nothing from this module's scope; `tabOrder` drives the keyboard from outside.

/** Returns one line per defect in the open tab panel and the tab strip above it. */
export function auditLayout() {
  const found = [];
  const scope = document.getElementById("root");
  const name = (element) => {
    const text = (element.getAttribute("aria-label") ?? element.textContent ?? "")
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 50);
    const id = element.dataset.testid ? `[${element.dataset.testid}]` : "";
    return `${element.tagName.toLowerCase()}${id} "${text}"`;
  };
  const style = (element) => getComputedStyle(element);
  const shown = (element) => {
    if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const box = element.getBoundingClientRect();
    return box.width > 1 && box.height > 1;
  };
  /** Text kept for screen readers only is not laid out for the eye. */
  const readerOnly = (element) => element.closest(".sr-only") !== null;
  /**
   * The real disabled state, the only exemption: a native control that is disabled, an
   * inert region, or a built control that says it is disabled and takes no focus. None
   * of them can receive Enter or Space.
   */
  const disabled = (element) => {
    if (
      element.closest(
        "button:disabled, input:disabled, select:disabled, textarea:disabled, fieldset:disabled, [inert]",
      )
    )
      return true;
    const marked = element.closest("[aria-disabled=true]");
    return marked !== null && marked.tabIndex < 0;
  };

  // Colours come back in any CSS notation; one canvas pixel turns each into numbers.
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const colours = new Map();
  const rgba = (colour) => {
    if (!colours.has(colour)) {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = "#000";
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      colours.set(colour, a === 0 ? [0, 0, 0, 0] : [r, g, b, a / 255]);
    }
    return colours.get(colour);
  };
  const over = (top, bottom) => {
    const a = top[3];
    return [0, 1, 2].map((index) => top[index] * a + bottom[index] * (1 - a)).concat(1);
  };
  const luminance = (colour) => {
    const [r, g, b] = colour.slice(0, 3).map((value) => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  /** The colour behind an element: its ancestors' fills, nearest on top, over the page. */
  const backdrop = (element) => {
    const layers = [];
    for (let at = element; at; at = at.parentElement) {
      const fill = rgba(style(at).backgroundColor);
      if (fill[3] > 0) layers.push(fill);
      if (fill[3] === 1) break;
    }
    let colour = [255, 255, 255, 1];
    for (const layer of layers.reverse()) colour = over(layer, colour);
    return colour;
  };

  if (document.documentElement.scrollWidth > window.innerWidth)
    found.push(`the page scrolls sideways (${document.documentElement.scrollWidth} px)`);

  const seenText = new Set();
  for (const element of scope.querySelectorAll("*")) {
    if (!shown(element) || readerOnly(element)) continue;
    const box = element.getBoundingClientRect();
    const css = style(element);

    // Wider than its container: past the window, or past the box that holds it.
    if (box.right > window.innerWidth + 1 || box.left < -1)
      found.push(`wider than the window: ${name(element)}`);
    const holder = element.parentElement;
    // An icon may hang over the edge of the box that places it; it carries no text.
    if (
      holder &&
      holder !== document.body &&
      !element.closest("svg") &&
      style(holder).overflowX === "visible"
    ) {
      const outer = holder.getBoundingClientRect();
      if (box.width > outer.width + 1 && css.position !== "absolute" && css.position !== "fixed")
        found.push(`wider than its container: ${name(element)}`);
    }

    // A clipped label: text cut by its own box, with or without an ellipsis.
    const ownText = Array.from(element.childNodes).some(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== "",
    );
    if (css.overflowX !== "visible" && element.scrollWidth > element.clientWidth + 1) {
      if (css.overflowX === "hidden" || css.overflowX === "clip")
        found.push(`clipped: ${name(element)}`);
      else if (!element.matches("pre, code, [data-scrolls-sideways]"))
        found.push(`scrolls sideways inside: ${name(element)}`);
    }

    if (ownText && !seenText.has(element)) {
      seenText.add(element);
      const size = Number.parseFloat(css.fontSize);
      if (size < 12) found.push(`text at ${size} px: ${name(element)}`);
      if (!disabled(element)) {
        let colour = rgba(css.color);
        let opacity = 1;
        for (let at = element; at; at = at.parentElement) opacity *= Number(style(at).opacity);
        const behind = backdrop(element);
        colour = over([colour[0], colour[1], colour[2], colour[3] * opacity], behind);
        const [light, dark] = [luminance(colour), luminance(behind)].sort((a, b) => b - a);
        const ratio = (light + 0.05) / (dark + 0.05);
        if (ratio < 4.5) found.push(`contrast ${ratio.toFixed(2)}: ${name(element)}`);
      }
    }

    // Buttons and links: at least 32 px tall. Switches and tick boxes have their own size.
    if (
      element.matches("button, a[href], [role=button]") &&
      !element.matches("[role=switch], [role=checkbox], [role=radio]") &&
      box.height < 31.5
    )
      found.push(`${Math.round(box.height)} px tall: ${name(element)}`);

    // Looking disabled without being disabled leaves Enter and Space live.
    if (
      (element.getAttribute("aria-disabled") === "true" || element.hasAttribute("data-disabled")) &&
      element.matches("button, a, input, [role=button], [role=switch], [role=checkbox]") &&
      !disabled(element)
    )
      found.push(`marked disabled but still takes keys: ${name(element)}`);
  }
  return found;
}

const CONTROLS =
  "button, a[href], input, select, textarea, summary, [role=button], [role=switch], [role=checkbox], [role=radio], [role=tab], [role=combobox], [tabindex]";
const NATIVE = "button, a[href], input, select, textarea, summary";

/** Walks the page with Tab and reports each control the keyboard cannot reach or work. */
export async function tabOrder(page) {
  await page.evaluate((selector) => {
    let next = 0;
    for (const element of document.querySelectorAll(selector))
      element.dataset.layoutControl = String(next++);
    document.activeElement?.blur?.();
  }, CONTROLS);
  // Focus leaves the page once per lap; the walk ends when a lap adds nothing new.
  const reached = new Set();
  let fresh = 0;
  let laps = 0;
  for (let step = 0; step < 600 && laps < 3; step += 1) {
    await page.keyboard.press("Tab");
    const at = await page.evaluate(
      () => document.activeElement?.closest("[data-layout-control]")?.dataset.layoutControl ?? null,
    );
    if (at !== null && !reached.has(at)) {
      reached.add(at);
      fresh += 1;
    } else if (at === null || fresh === 0) {
      if (at === null) {
        if (fresh === 0 && laps > 0) break;
        laps += 1;
        fresh = 0;
      }
    }
  }
  return page.evaluate(
    ({ selector, native, reached }) => {
      const found = [];
      const name = (element) =>
        `${element.tagName.toLowerCase()} "${(element.getAttribute("aria-label") ?? element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 50)}"`;
      const got = new Set(reached);
      for (const element of document.querySelectorAll(selector)) {
        if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
        if (element.closest(".sr-only") && !element.matches("input")) continue;
        // The hidden input behind a built switch or tick box; its visible part is the control.
        if (element.matches("input[aria-hidden=true], input[tabindex='-1']")) continue;
        const marked = element.closest("[aria-disabled=true]");
        if (marked && marked.tabIndex < 0) continue;
        if (element.matches(":disabled") || element.closest("[inert], fieldset:disabled")) continue;
        if (element.getAttribute("tabindex") === "-1" && !element.matches(native + ", [role]"))
          continue;
        if (got.has(element.dataset.layoutControl)) {
          // A control built from a plain element has to bring its own keys.
          if (
            !element.matches(native) &&
            !element.matches(
              "[role=tab], [role=switch], [role=checkbox], [role=radio], [role=combobox], [role=button]",
            )
          )
            found.push(`takes focus but is not a control: ${name(element)}`);
          continue;
        }
        // One stop per group: arrows move inside a tab strip, a radio group or a menu.
        const group = element.closest(
          "[role=tablist], [role=radiogroup], [role=menu], [role=toolbar], [role=listbox]",
        );
        if (
          group &&
          Array.from(group.querySelectorAll("[data-layout-control]")).some((peer) =>
            got.has(peer.dataset.layoutControl),
          )
        )
          continue;
        // A wrapper around a control that was reached is reached with it.
        if (
          Array.from(element.querySelectorAll("[data-layout-control]")).some((inner) =>
            got.has(inner.dataset.layoutControl),
          )
        )
          continue;
        found.push(`Tab never reaches: ${name(element)}`);
      }
      return found;
    },
    { selector: CONTROLS, native: NATIVE, reached: [...reached] },
  );
}
