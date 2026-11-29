// The measurements of the layout gate. `auditLayout` runs inside the page, so it
// uses nothing from this module's scope; `keyboardAudit` drives the keys from outside.

/** Returns one line per layout defect in the page, popups included. */
export function auditLayout() {
  const found = [];
  const name = (element) => {
    const text = (
      element.getAttribute("aria-label") ||
      element.textContent ||
      element.getAttribute("placeholder") ||
      ""
    )
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 50);
    const id = element.dataset?.testid ? `[${element.dataset.testid}]` : "";
    return `${element.tagName.toLowerCase()}${id} "${text}"`;
  };
  const style = (element, pseudo) => getComputedStyle(element, pseudo);
  const shown = (element) => {
    if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const box = element.getBoundingClientRect();
    return box.width > 1 && box.height > 1;
  };
  /** Text kept for screen readers only is not laid out for the eye. */
  const readerOnly = (element) => element.closest(".sr-only") !== null;
  const CONTROL =
    "button, a[href], input, select, textarea, summary, [role=button], [role=switch], [role=checkbox], [role=radio], [role=tab], [role=combobox], [role=menuitem], [role=menuitemradio], [role=option]";
  /**
   * The only exemption from the contrast check: the text of a control that is off, and
   * the label of such a control. Off means the native disabled state, `aria-disabled`
   * on a built control (the keyboard pass proves it takes no key), or a control inside
   * an inert region. Ordinary text in an inert region is still read, so it is measured.
   */
  const off = (element) => {
    // The mark has to be on the control itself: a marked wrapper proves nothing about
    // a button inside it.
    const isOff = (control) =>
      control.matches(":disabled") ||
      control.getAttribute("aria-disabled") === "true" ||
      control.closest("[inert]") !== null;
    const control = element.closest(CONTROL);
    if (control && isOff(control)) return true;
    const labelled = element.closest("label")?.control;
    return Boolean(labelled && isOff(labelled));
  };

  // Colours come back in any CSS notation. Painting one over black and over white
  // gives it as three channels already multiplied by its alpha, plus the alpha, with
  // no loss for a faint tint.
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const colours = new Map();
  const painted = (colour, ground) => {
    context.fillStyle = ground;
    context.fillRect(0, 0, 1, 1);
    context.fillStyle = "rgba(0, 0, 0, 0)";
    context.fillStyle = colour;
    context.fillRect(0, 0, 1, 1);
    return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3));
  };
  const rgba = (colour) => {
    if (!colours.has(colour)) {
      const dark = painted(colour, "#000");
      const light = painted(colour, "#fff");
      const alpha = 1 - (light[0] - dark[0] + light[1] - dark[1] + light[2] - dark[2]) / 765;
      colours.set(colour, [...dark, Math.min(1, Math.max(0, alpha))]);
    }
    return colours.get(colour);
  };
  /** One colour, channels already multiplied by its alpha, painted over an opaque one. */
  const over = (top, bottom) =>
    [0, 1, 2].map((index) => top[index] + bottom[index] * (1 - top[3])).concat(1);
  const mix = (from, to, amount) =>
    [0, 1, 2].map((index) => from[index] * (1 - amount) + to[index] * amount).concat(1);
  const luminance = (colour) => {
    const [r, g, b] = colour.slice(0, 3).map((value) => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  /**
   * What the eye gets at one point of an element: every ancestor paints its fill over
   * what is behind it, and an ancestor's opacity fades its whole group, fill and text
   * alike, into what was behind. `ink` is the text colour, or null for the backdrop.
   * Returns null where a fill is an image or a gradient, which one pixel cannot stand for.
   */
  const rendered = (element, ink) => {
    const chain = [];
    for (let at = element; at; at = at.parentElement) chain.unshift(at);
    let pictured = false;
    const paint = (index, behind) => {
      const css = style(chain[index]);
      if (css.backgroundImage !== "none") pictured = true;
      const fill = over(rgba(css.backgroundColor), behind);
      const inside =
        index === chain.length - 1 ? (ink ? over(ink, fill) : fill) : paint(index + 1, fill);
      return mix(behind, inside, Number(css.opacity));
    };
    const colour = paint(0, [255, 255, 255, 1]);
    return pictured ? null : colour;
  };
  const contrast = (element, ink, what) => {
    const text = rendered(element, ink);
    const behind = rendered(element, null);
    if (!text || !behind) {
      found.push(`contrast not measurable over an image or gradient: ${what}`);
      return;
    }
    const [light, dark] = [luminance(text), luminance(behind)].sort((a, b) => b - a);
    const ratio = (light + 0.05) / (dark + 0.05);
    if (ratio < 4.5) found.push(`contrast ${ratio.toFixed(2)}: ${what}`);
  };

  if (document.documentElement.scrollWidth > window.innerWidth)
    found.push(`the page scrolls sideways (${document.documentElement.scrollWidth} px)`);

  for (const element of document.body.querySelectorAll("*")) {
    // The parts of a drawing are judged by the drawing's own box.
    if (element.ownerSVGElement || element.matches("script, style, canvas")) continue;
    if (!shown(element) || readerOnly(element)) continue;
    const box = element.getBoundingClientRect();
    const css = style(element);

    // Wider than its container: past the window, or past the box that holds it.
    if (box.right > window.innerWidth + 1 || box.left < -1)
      found.push(`wider than the window: ${name(element)}`);
    const placed = css.position === "absolute" || css.position === "fixed";
    let holder = css.position === "absolute" ? element.offsetParent : element.parentElement;
    // A slot that only wraps one icon has no room of its own; the icon sits in the
    // box around the slot.
    while (
      holder?.parentElement &&
      holder.getAttribute("aria-hidden") === "true" &&
      holder.childElementCount === 1 &&
      holder.textContent.trim() === ""
    )
      holder = holder.parentElement;
    if (
      holder &&
      holder !== document.body &&
      css.position !== "fixed" &&
      (placed || style(holder).overflowX === "visible")
    ) {
      const outer = holder.getBoundingClientRect();
      if (outer.width > 1 && box.width > outer.width + 1)
        found.push(`wider than its container: ${name(element)}`);
    }

    // A clipped label: text cut by its own box in either direction, with or without an ellipsis.
    const ownText = Array.from(element.childNodes).some(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== "",
    );
    if (css.overflowX !== "visible" && element.scrollWidth > element.clientWidth + 1) {
      if (css.overflowX === "hidden" || css.overflowX === "clip")
        found.push(`clipped: ${name(element)}`);
      else if (!element.matches("pre, code, [data-scrolls-sideways]"))
        found.push(`scrolls sideways inside: ${name(element)}`);
    }
    if (
      (css.overflowY === "hidden" || css.overflowY === "clip") &&
      element.scrollHeight > element.clientHeight + 1 &&
      (ownText || element.querySelector("*") === null || css.webkitLineClamp !== "none")
    )
      found.push(`clipped from below: ${name(element)}`);

    if (ownText) {
      const size = Number.parseFloat(css.fontSize);
      if (size < 11.99) found.push(`text at ${size} px: ${name(element)}`);
      if (!off(element)) contrast(element, rgba(css.color), name(element));
    }

    // What a field shows: its value, or its placeholder while it is empty.
    if (element.matches("textarea, input:not([type=checkbox], [type=radio], [type=hidden])")) {
      const typed = element.value !== "";
      const words = typed ? element.value : (element.getAttribute("placeholder") ?? "");
      if (words !== "") {
        const what = `${typed ? "value" : "placeholder"} of ${name(element)}`;
        const size = Number.parseFloat(css.fontSize);
        if (size < 11.99) found.push(`text at ${size} px: ${what}`);
        if (!off(element))
          contrast(element, rgba(typed ? css.color : style(element, "::placeholder").color), what);
        if (element.matches("input")) {
          context.font = css.font;
          const room =
            element.clientWidth -
            Number.parseFloat(css.paddingLeft) -
            Number.parseFloat(css.paddingRight);
          if (context.measureText(words).width > room + 1) found.push(`clipped: ${what}`);
        } else if (!typed && element.scrollHeight > element.clientHeight + 1)
          found.push(`clipped from below: ${what}`);
      }
    }

    // Buttons and links: at least 32 px tall. Switches and tick boxes have their own size.
    if (
      element.matches("button, a[href], [role=button]") &&
      !element.matches("[role=switch], [role=checkbox], [role=radio]") &&
      box.height < 31.99
    )
      found.push(`${Math.round(box.height * 100) / 100} px tall: ${name(element)}`);
  }
  return found;
}

const CONTROLS =
  "button, a[href], input, select, textarea, summary, [role=button], [role=switch], [role=checkbox], [role=radio], [role=tab], [role=combobox], [tabindex]";
const GROUPS = "[role=tablist], [role=radiogroup], [role=menu], [role=toolbar], [role=listbox]";

/**
 * Walks the page with Tab, then presses Enter and Space on every control it reached.
 * Clicks are counted and stopped before the page sees them, so nothing changes while
 * the keys are tried. Reports a control the keys cannot reach, one that ignores them,
 * and one that says it is disabled and still answers.
 */
export async function keyboardAudit(page) {
  const found = [];
  await page.evaluate((selector) => {
    let next = 0;
    for (const element of document.querySelectorAll(selector))
      element.dataset.layoutControl = String(next++);
    document.activeElement?.blur?.();
    // Only an event on the control under test counts for it.
    const keys = { held: false, clicks: 0, handled: 0, target: null };
    window.layoutKeys = keys;
    window.addEventListener(
      "click",
      (event) => {
        if (!keys.held) return;
        if (keys.target?.contains(event.target)) keys.clicks += 1;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true,
    );
    // A control may act on the key itself; a handler that took the key says so.
    for (const type of ["keydown", "keyup"])
      window.addEventListener(type, (event) => {
        if (keys.held && event.defaultPrevented && keys.target?.contains(event.target))
          keys.handled += 1;
      });
  }, CONTROLS);

  // Focus leaves the page once per lap; the walk ends when a lap adds nothing new.
  const reached = [];
  let fresh = 0;
  let laps = 0;
  for (let step = 0; step < 600 && laps < 3; step += 1) {
    await page.keyboard.press("Tab");
    const at = await page.evaluate(
      () => document.activeElement?.closest("[data-layout-control]")?.dataset.layoutControl ?? null,
    );
    if (at !== null && !reached.includes(at)) {
      reached.push(at);
      fresh += 1;
    } else if (at === null) {
      if (fresh === 0 && laps > 0) break;
      laps += 1;
      fresh = 0;
    }
  }

  /** Focuses one control and says which keys it has to answer, or null when it is gone. */
  const aim = (id) =>
    page.evaluate((id) => {
      const element = document.querySelector(`[data-layout-control="${id}"]`);
      if (!element?.isConnected) return null;
      element.focus();
      const keys = window.layoutKeys;
      keys.held = true;
      keys.target = element;
      keys.clicks = keys.handled = 0;
      const label = `${element.tagName.toLowerCase()} "${(
        element.getAttribute("aria-label") ??
        element.textContent ??
        ""
      )
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, 50)}"`;
      // Fields take typing, and a list opens by its own keys: the browser gives them those.
      const typed = element.matches(
        "textarea, select, input:not([type=checkbox], [type=radio], [type=button], [type=submit])",
      );
      const wanted = typed
        ? []
        : element.matches("a[href]")
          ? ["Enter"]
          : element.matches("input")
            ? ["Space"]
            : ["Enter", "Space"];
      // A key that only reaches the browser's own click proves nothing: something
      // has to listen. React keeps an element's handlers on the element.
      const props = element[Object.keys(element).find((key) => key.startsWith("__reactProps$"))];
      const wired =
        element.matches("a[href], summary, input, select, textarea") ||
        (element.matches("button") && element.type !== "button" && element.form !== null) ||
        typeof element.onclick === "function" ||
        Object.entries(props ?? {}).some(
          ([prop, value]) =>
            /^on(Click|MouseDown|PointerDown|KeyDown|KeyUp|Change)$/.test(prop) &&
            typeof value === "function",
        );
      return { label, wanted, wired, focused: document.activeElement === element };
    }, id);
  const answered = () =>
    page.evaluate(() => {
      const keys = window.layoutKeys;
      const count = keys.clicks + keys.handled;
      keys.clicks = keys.handled = 0;
      return count;
    });
  const release = () =>
    page.evaluate(() => {
      window.layoutKeys.held = false;
    });

  for (const id of reached) {
    const target = await aim(id);
    if (!target) continue;
    if (!target.wired) found.push(`nothing listens on: ${target.label}`);
    for (const key of target.wanted) {
      await page.keyboard.press(key);
      if ((await answered()) === 0) found.push(`${key} does nothing on: ${target.label}`);
      await aim(id);
    }
    await release();
  }

  // A built control that says it is disabled must take no focus and no key.
  const marked = await page.evaluate(
    (selector) =>
      Array.from(document.querySelectorAll("[aria-disabled=true], [data-disabled]"))
        .filter(
          (element) =>
            element.matches(selector) &&
            !element.matches(":disabled") &&
            !element.closest("[inert]") &&
            element.checkVisibility(),
        )
        .map((element) => element.dataset.layoutControl),
    CONTROLS,
  );
  for (const id of marked) {
    const target = await aim(id);
    if (!target) continue;
    let acted = reached.includes(id);
    if (target.focused)
      for (const key of ["Enter", "Space"]) {
        await page.keyboard.press(key);
        if ((await answered()) > 0) acted = true;
      }
    await release();
    if (acted) found.push(`marked disabled but still takes keys: ${target.label}`);
  }

  const { missed, groups } = await page.evaluate(
    ({ selector, groupSelector, reached, marked }) => {
      const missed = [];
      const groups = [];
      const name = (element) =>
        `${element.tagName.toLowerCase()} "${(element.getAttribute("aria-label") ?? element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 50)}"`;
      const got = new Set(reached);
      const offByMark = new Set(marked);
      const native = "button, a[href], input, select, textarea, summary";
      const built =
        "[role=tab], [role=switch], [role=checkbox], [role=radio], [role=combobox], [role=button]";
      for (const element of document.querySelectorAll(selector)) {
        if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
        const box = element.getBoundingClientRect();
        // The hidden input behind a built switch or tick box: no size, or kept from the eye.
        if (
          element.matches("input") &&
          (element.getAttribute("aria-hidden") === "true" ||
            box.width <= 1 ||
            box.height <= 1 ||
            element.closest(".sr-only"))
        )
          continue;
        if (element.closest(".sr-only") && !element.matches("input")) continue;
        if (element.matches(":disabled") || element.closest("[inert]")) continue;
        // Proven above to take no key.
        if (offByMark.has(element.dataset.layoutControl)) continue;
        if (element.getAttribute("tabindex") === "-1" && !element.matches(`${native}, [role]`))
          continue;
        if (got.has(element.dataset.layoutControl)) {
          // A control built from a plain element has to say what it is.
          if (!element.matches(native) && !element.matches(built))
            missed.push(`takes focus but is not a control: ${name(element)}`);
          continue;
        }
        // One stop per group: the arrow keys move inside it, which is tried next.
        const group = element.closest(groupSelector);
        const entry =
          group &&
          Array.from(group.querySelectorAll("[data-layout-control]")).find((peer) =>
            got.has(peer.dataset.layoutControl),
          );
        if (entry) {
          if (!groups.some((known) => known.entry === entry.dataset.layoutControl))
            groups.push({ entry: entry.dataset.layoutControl, label: name(group) });
          continue;
        }
        // A wrapper around a control that was reached is reached with it.
        if (
          Array.from(element.querySelectorAll("[data-layout-control]")).some((inner) =>
            got.has(inner.dataset.layoutControl),
          )
        )
          continue;
        missed.push(`Tab never reaches: ${name(element)}`);
      }
      return { missed, groups };
    },
    { selector: CONTROLS, groupSelector: GROUPS, reached, marked },
  );
  found.push(...missed);

  // Inside a group the arrows must reach every member Tab did not. The tab strip
  // changes the page as it moves, so groups are tried from the bottom of the page up.
  for (const group of groups.reverse()) {
    const visited = new Set();
    for (const key of ["ArrowRight", "ArrowDown"]) {
      const size = await page.evaluate(
        ({ id, groupSelector }) => {
          const entry = document.querySelector(`[data-layout-control="${id}"]`);
          entry?.focus();
          return document.activeElement === entry
            ? entry.closest(groupSelector).querySelectorAll("[data-layout-control]").length
            : 0;
        },
        { id: group.entry, groupSelector: GROUPS },
      );
      for (let step = 0; step < size; step += 1) {
        await page.keyboard.press(key);
        const at = await page.evaluate(
          ({ id, groupSelector }) => {
            const home = document
              .querySelector(`[data-layout-control="${id}"]`)
              ?.closest(groupSelector);
            const now = document.activeElement?.closest("[data-layout-control]");
            return now && home && now.closest(groupSelector) === home
              ? now.dataset.layoutControl
              : null;
          },
          { id: group.entry, groupSelector: GROUPS },
        );
        if (at === null) break;
        if (at !== group.entry) visited.add(at);
      }
    }
    const left = await page.evaluate(
      ({ id, groupSelector, seen }) => {
        const home = document
          .querySelector(`[data-layout-control="${id}"]`)
          ?.closest(groupSelector);
        return Array.from(home?.querySelectorAll("[data-layout-control]") ?? [])
          .filter(
            (member) =>
              !seen.includes(member.dataset.layoutControl) &&
              member.checkVisibility() &&
              !member.matches(":disabled") &&
              member.getAttribute("aria-disabled") !== "true",
          )
          .map(
            (member) =>
              `${member.tagName.toLowerCase()} "${(member.getAttribute("aria-label") ?? member.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 50)}"`,
          );
      },
      { id: group.entry, groupSelector: GROUPS, seen: [...visited, ...reached] },
    );
    if (visited.size === 0) found.push(`arrow keys do not move inside: ${group.label}`);
    else for (const member of left) found.push(`arrow keys never reach: ${member}`);
  }
  return found;
}

const ITEMS = "[role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option]";

/**
 * The keys of one open menu or list. The arrows must reach every row that is not off;
 * every such row must have a handler of its own and answer Enter. The choice is stopped
 * before the page sees it; where Enter closes the popup anyway, `reopen` opens it again
 * for the next row.
 */
export async function popupAudit(page, reopen) {
  const found = [];
  const mark = () =>
    page.evaluate((items) => {
      if (!window.layoutKeys) {
        // Only an event on the row under test counts for it: a click on that row, or
        // a key the popup took while that row was the highlighted one.
        const keys = { held: true, clicks: 0, handled: 0, target: null };
        window.layoutKeys = keys;
        window.addEventListener(
          "click",
          (event) => {
            if (!keys.held) return;
            if (keys.target?.contains(event.target)) keys.clicks += 1;
            event.preventDefault();
            event.stopImmediatePropagation();
          },
          true,
        );
        window.addEventListener("keydown", (event) => {
          const row = keys.target;
          if (
            event.key === "Enter" &&
            event.defaultPrevented &&
            row &&
            (row.contains(event.target) || row.hasAttribute("data-highlighted"))
          )
            keys.handled += 1;
        });
      }
      const popup = document.querySelector("[role=menu], [role=listbox]");
      return Array.from(popup?.querySelectorAll(items) ?? [], (row, index) => {
        row.dataset.layoutRow = String(index);
        const props = row[Object.keys(row).find((key) => key.startsWith("__reactProps$"))];
        return {
          id: String(index),
          label: `"${(row.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 50)}"`,
          off: row.getAttribute("aria-disabled") === "true" || row.hasAttribute("data-disabled"),
          wired:
            typeof row.onclick === "function" ||
            Object.entries(props ?? {}).some(
              ([prop, value]) =>
                /^on(Click|MouseUp|MouseDown|PointerUp|PointerDown|KeyDown|KeyUp)$/.test(prop) &&
                typeof value === "function",
            ),
        };
      });
    }, ITEMS);
  // The highlight follows a key a frame or two later.
  const where = () =>
    page.evaluate(async () => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const row =
        document.activeElement?.closest("[data-layout-row]") ??
        document.querySelector("[data-layout-row][data-highlighted]");
      return row?.dataset.layoutRow ?? null;
    });
  /** Moves to one row with the arrows: down from where the popup opened, then up. */
  const reach = async (id, count) => {
    if ((await where()) === id) return true;
    for (const key of ["ArrowDown", "ArrowUp"])
      for (let step = 0; step <= count; step += 1) {
        await page.keyboard.press(key);
        if ((await where()) === id) return true;
      }
    return false;
  };

  let rows = await mark();
  if (rows.length === 0) return ["the popup has no rows"];
  for (const row of rows.filter((entry) => !entry.off)) {
    if (!row.wired) found.push(`nothing listens on the row: ${row.label}`);
    if (!(await reach(row.id, rows.length))) {
      found.push(`arrow keys never reach the row: ${row.label}`);
      continue;
    }
    await page.evaluate((id) => {
      const keys = window.layoutKeys;
      keys.target = document.querySelector(`[data-layout-row="${id}"]`);
      keys.clicks = keys.handled = 0;
    }, row.id);
    await page.keyboard.press("Enter");
    const acted = await page.evaluate(() => window.layoutKeys.clicks + window.layoutKeys.handled);
    if (acted === 0) found.push(`Enter does nothing on the row: ${row.label}`);
    // Enter may have closed the popup on its own key; the next row needs it open.
    await page.evaluate(async () => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      await Promise.allSettled(document.getAnimations().map((animation) => animation.finished));
    });
    if ((await page.locator("[role=menu], [role=listbox]").count()) === 0) {
      await page.evaluate(() => {
        window.layoutKeys.held = false;
      });
      await reopen(page);
      await page.evaluate(async () => {
        window.layoutKeys.held = true;
        await Promise.allSettled(document.getAnimations().map((animation) => animation.finished));
      });
      rows = await mark();
    }
  }
  return found;
}
