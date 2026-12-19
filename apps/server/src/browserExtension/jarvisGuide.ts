import { inkToWire, type ScreenElement } from "@specweave-studio/shared/liveAgent/protocol";
import type { TabCommand } from "./cloudDeleteGuard.ts";
import { BrowserRelayError } from "./relayHub.ts";

const unavailable = () =>
  new BrowserRelayError(
    "element_not_found",
    "Jarvis could not verify one visible, nonprivate control in the selected tab. Stop and ask the user which step to show.",
  );

const notForeground = () =>
  new BrowserRelayError(
    "not_foreground",
    "Chrome did not confirm that the selected tab was in front. No cue was shown. Ask the person to bring the window forward and say “Show me” again.",
  );

// A dedicated world, apart from both page scripts and any approval state. Only the
// geometry of one matching control leaves it. Never collect values or read the page body.
const inspect = String.raw`(url, label) => {
  const sensitive = /password|passcode|passkey|secret|one[\s_-]?time|token|api[\s_-]?key|security[\s_-]?code|card[\s_-]?(?:number|expir)|credit[\s_-]?card|debit[\s_-]?card|payment|checkout|billing|cvv|cvc|(?:^|[^a-z0-9])(?:cc-|otp|iban|sign[\s_-]?in|log[\s_-]?in)|(?:^|\s)expir|routing[\s_-]?number|bank[\s_-]?account|place[\s_-]?order|buy[\s_-]?now|pay[\s_-]?now/i;
  const selector = 'button,a[href],input,select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[role=combobox],[role=textbox]';
  const clean = s => s.replace(/\s+/g, " ").trim().toLowerCase();
  const labelled = el => (el.getAttribute("aria-labelledby") || "").split(/\s+/).map(id => {
    const label = document.getElementById(id);
    return label && !label.matches("input,textarea,select,[contenteditable]") ? label.innerText : "";
  }).join(" ").trim();
  const name = el => clean(el.getAttribute("aria-label") || labelled(el) || el.labels?.[0]?.innerText ||
    el.getAttribute("placeholder") || el.getAttribute("title") ||
    (el.matches("button,a,summary,[role=button],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[role=link]") ? el.innerText : "") || "");
  const safe = el => !el.matches(':disabled,[aria-disabled=true],[type=hidden],[type=password],[type=file]') &&
    !el.closest('[inert],[aria-hidden=true],[contenteditable]') &&
    !sensitive.test(name(el)) &&
    !sensitive.test(["id","name","autocomplete","placeholder","title","aria-label"].map(k => el.getAttribute(k)).join(" "));
  const locate = () => {
    if (location.href !== url || sensitive.test(location.pathname) || sensitive.test(label) ||
        document.querySelector('input[type=password],input[autocomplete^="cc-"],input[autocomplete="one-time-code"],iframe[src*="payment" i],iframe[src*="checkout" i]')) return;
    const matches = Array.from(document.querySelectorAll(selector)).filter(el => safe(el) &&
      el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) && name(el) === clean(label));
    if (matches.length !== 1) return;
    const el = matches[0], r = el.getBoundingClientRect();
    const x = Math.round(r.x + r.width/2), y = Math.round(r.y + r.height/2);
    if (r.width < 4 || r.height < 4 || x < 0 || x >= innerWidth || y < 0 || y >= innerHeight ||
        document.elementFromPoint(x,y)?.closest(selector) !== el) return;
    return { el, r };
  };
  const match = locate();
  if (!match) return null;
  const { el, r } = match;
  const entry = el.matches('textarea,input:not([type=radio],[type=checkbox],[type=button],[type=submit]),[role=textbox]');
  globalThis.persiDraw = (point, cue, waitForDismissal) => {
    delete globalThis.persiDraw;
    const current = locate();
    if (!document.hasFocus() || document.visibilityState !== "visible") return "not_foreground";
    if (current?.el !== el) return false;
    const rect = current.r;
    const stable = () => {
      const now = el.getBoundingClientRect();
      return el.isConnected && el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) && location.href === url && name(el) === clean(label) && safe(el) &&
        now.x === r.x && now.y === r.y && now.width === r.width && now.height === r.height &&
        document.elementFromPoint(point.x,point.y)?.closest(selector) === el;
    };
    if (!stable() || document.querySelector("[data-persi-guide]")) return false;
    const host = document.createElement("div");
    host.dataset.persiGuide = "";
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = "all:initial!important;position:fixed!important;pointer-events:none!important;z-index:2147483647!important;" +
      "left:" + (rect.x-5) + "px!important;top:" + (rect.y-5) + "px!important;width:" + (rect.width+10) +
      "px!important;height:" + (rect.height+10) + "px!important;box-sizing:border-box!important;border:3px solid #087e70!important;" +
      "border-radius:11px!important;box-shadow:0 0 0 2px white,0 0 0 6px #00ac951f!important";
    const root = host.attachShadow({mode:"closed"});
    const pill = document.createElement("span");
    pill.textContent = "Jarvis  ·  " + cue;
    const above = rect.top > 66 && rect.bottom + 66 > innerHeight;
    if (!above && rect.bottom + 60 > innerHeight) return false;
    const cx = Math.max(99,Math.min(innerWidth-99,point.x));
    pill.style.cssText = "position:fixed;pointer-events:none;color:white;background:#075c54;font:600 15px/20px system-ui;" +
      "white-space:nowrap;border-radius:10px;padding:10px 16px;box-shadow:0 4px 14px #092c3e30;transform:translateX(-50%);" +
      "left:" + cx + "px;top:" + (above ? rect.top-58 : rect.bottom+18) + "px";
    const arrow = document.createElement("span");
    arrow.style.cssText = "position:absolute;width:12px;height:12px;transform:rotate(45deg);background:#075c54;" +
      "left:calc(50% + " + (point.x-cx-6) + "px);" + (above ? "bottom" : "top") + ":-5px";
    pill.append(arrow);
    root.append(pill);
    document.documentElement.append(host);
    const events = new AbortController();
    const clear = () => { host.remove(); events.abort(); };
    // Removing the debugger banner can resize the viewport. The geometry check
    // below clears a moved control without dismissing one that stayed in place.
    for (const type of ["keydown","pointerdown","blur","pagehide","visibilitychange","scroll"])
      addEventListener(type,clear,{capture:true,passive:true,signal:events.signal});
    const check = () => {
      if (events.signal.aborted) return;
      if (!stable() || !document.hasFocus() || document.hidden) clear();
      else requestAnimationFrame(check);
    };
    setTimeout(clear,6000);
    requestAnimationFrame(check);
    const box = host.getBoundingClientRect();
    if (!host.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) || !stable() ||
        Math.abs(box.x-rect.x+5)>1 || Math.abs(box.y-rect.y+5)>1) { clear(); return false; }
    // On an agent tab, Chrome's normal automation settings emulate focus.
    // Defer restoring them until the real blur listener is no longer needed.
    return waitForDismissal ? new Promise(resolve => events.signal.addEventListener("abort", () => resolve(true), {once:true})) : true;
  };
  return { x:r.x, y:r.y, w:r.width, h:r.height, width:innerWidth, height:innerHeight, entry };
}`;

interface Match extends Pick<ScreenElement, "x" | "y" | "w" | "h"> {
  width: number;
  height: number;
  entry: boolean;
}

/** Jarvis Guide's pointElement on a paired tab. No model, screenshots, page actions or user gestures. */
export async function showGuide(
  cdp: TabCommand,
  url: string,
  control: string,
  foreground: () => Promise<boolean>,
  waitForDismissal = false,
) {
  if (!control.trim() || control.length > 80 || /[\r\n]/.test(control)) throw unavailable();
  const tree = (await cdp("Page.getFrameTree")) as { frameTree?: { frame?: { id?: string } } };
  const frameId = tree?.frameTree?.frame?.id;
  if (!frameId) throw unavailable();
  const world = (await cdp("Page.createIsolatedWorld", {
    frameId,
    worldName: "persi-jarvis-guide",
  })) as { executionContextId?: number };
  const contextId = world?.executionContextId;
  if (typeof contextId !== "number") throw unavailable();
  const evaluate = async (expression: string) => {
    const reply = (await cdp("Runtime.evaluate", {
      expression,
      contextId,
      awaitPromise: true,
      returnByValue: true,
      userGesture: false,
    })) as { result?: { value?: unknown }; exceptionDetails?: unknown };
    if (!reply || reply.exceptionDetails) throw unavailable();
    return reply.result?.value;
  };
  const box = (await evaluate(
    `(${inspect})(${JSON.stringify(url)},${JSON.stringify(control)})`,
  )) as Match | null;
  if (!box) throw unavailable();
  const ink = inkToWire(
    { shape: "pointElement", n: 1, label: box.entry ? "Enter here" : "This control" },
    [{ n: 1, name: control, role: box.entry ? "textbox" : "control", ...box }],
    box,
  );
  if (ink?.shape !== "point") throw unavailable();
  await cdp("Page.bringToFront");
  if (!(await foreground())) throw notForeground();
  const draw = `globalThis.persiDraw(${JSON.stringify(ink.geometry)},${JSON.stringify(ink.label)},${waitForDismissal})`;
  const result = await evaluate(draw);
  if (result === "not_foreground") throw notForeground();
  if (result !== true) throw unavailable();
}
