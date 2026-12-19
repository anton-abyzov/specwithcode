/**
 * What the two screen sharing windows on the viewed machine say (1490): the
 * prompt and the banner. Plain strings in, a static page out. The pages run no
 * script of their own; their one preload wires the buttons and the clock.
 *
 * Every name on them came from another device or another machine's records,
 * so everything is escaped. A colour reaches a page only as one of this app's
 * own hex values, never as text from outside.
 */
import type { ScreenShareBannerView, ScreenSharePromptView } from "./screenShareSession.logic.ts";
import {
  bannerClaimText,
  machineColorHex,
  type NamedViewer,
} from "./screenShareViewerName.logic.ts";

export const SCREEN_SHARE_PROMPT_SIZE = { width: 460, height: 268 } as const;
/** 1958: the control prompt also carries the Can unlock box and its sentence. */
export const SCREEN_SHARE_CONTROL_PROMPT_SIZE = { width: 460, height: 372 } as const;
/** The prompt window is reused for both kinds, so its size follows the kind it shows. */
export const promptSize = (kind: ScreenSharePromptView["kind"]) =>
  kind === "control" ? SCREEN_SHARE_CONTROL_PROMPT_SIZE : SCREEN_SHARE_PROMPT_SIZE;
/**
 * 1958 (AC-76): what Can unlock means, word for word in the consent prompt and
 * in Settings. A literal, never escaped: it holds no text from outside.
 */
export const SCREEN_SHARE_UNLOCK_SENTENCE =
  "It can also type this Mac's login password at the lock screen to unlock it. That password also opens the keychain and FileVault. Persi never keeps it.";
/** Wide enough for a machine's name with its fleet label and ID; a longer line ends in an ellipsis. */
export const SCREEN_SHARE_BANNER_SIZE = { width: 620, height: 44 } as const;

export const escapeHtml = (value: string): string =>
  value.replace(/[&<>"'`]/g, (character) => `&#${character.charCodeAt(0)};`);

/** A name from another device: one line, no control characters, not too long. */
export const displayName = (value: string): string => {
  const cleaned = value.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, " ");
  const single = cleaned.replace(/\s+/g, " ").trim();
  return single.length > 60 ? `${single.slice(0, 59)}…` : single || "Unnamed device";
};

/**
 * Who the device is, as HTML for a heading or the banner: a small square of
 * the machine's colour, then "M5 (Office Mac, ID Q4MX)" for a device linked to
 * one of the owner's machines, or "Name (ID Q4MX)" as it was approved.
 */
export const viewerHtml = (viewer: NamedViewer, bannerClaim?: string): string => {
  const { name, id } = viewerHtmlParts(viewer, bannerClaim);
  return `${name}${id}`;
};

/**
 * `viewerHtml` in two parts for the banner (1519 AC-52): `name`, the names from outside (the
 * approved name or the machine's, its detail, the device's claim), which may be cut short with
 * an ellipsis; and `id`, the verified short ID, which always stays visible.
 */
export const viewerHtmlParts = (
  viewer: NamedViewer,
  bannerClaim?: string,
): { readonly name: string; readonly id: string } => {
  const id = `ID ${escapeHtml(viewer.shortId)}`;
  const machine = viewer.machine;
  if (machine === undefined) {
    const shown = bannerClaimText(bannerClaim);
    const claim = shown === undefined ? "" : `, calls itself "${escapeHtml(displayName(shown))}"`;
    return { name: `${escapeHtml(displayName(viewer.label))}${claim}`, id: ` (${id})` };
  }
  const hex = machineColorHex(machine.color);
  const dot = hex === undefined ? "" : `<span class="dot" style="background:${hex}"></span>`;
  const named = `${dot}${escapeHtml(displayName(machine.name))}`;
  return machine.detail === undefined
    ? { name: named, id: ` (${id})` }
    : { name: `${named} (${escapeHtml(displayName(machine.detail))},`, id: ` ${id})` };
};

/**
 * What the device calls itself, when that is worth a line: never when it is
 * the name or the detail already shown.
 */
const claimedHtml = (view: ScreenSharePromptView): string => {
  const claimed = view.claimedLabel === undefined ? undefined : displayName(view.claimedLabel);
  if (claimed === undefined) return "";
  const machine = view.machine;
  if (machine === undefined)
    return `<p class="soft">It now calls itself "${escapeHtml(claimed)}". The name above is the one you approved.</p>`;
  const shown = [machine.name, machine.detail ?? ""].map(displayName);
  return shown.includes(claimed)
    ? ""
    : `<p class="soft">It calls itself "${escapeHtml(claimed)}". The name above is this Mac's own name for that machine.</p>`;
};

const DOT_STYLE = `.dot { display: inline-block; width: 9px; height: 9px; border-radius: 3px; margin-right: 7px; vertical-align: 1px; box-shadow: 0 0 0 1px rgba(255,255,255,.55); }
`;

/** "482913" as "482 913". */
export const formatCode = (code: string): string =>
  code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;

const PAGE_STYLE = `
:root { color-scheme: light dark; --base: #fff; --row: #e7e7e7; --text: #292929; --soft: #6b6b6b; --line: #e3e3e3; --accent: #007aff; --warn: #d92d20; }
@media (prefers-color-scheme: dark) { :root { --base: #242424; --row: #383838; --text: #f5f5f5; --soft: #a8a8a8; --line: #484848; --warn: #ff6b5e; } }
* { box-sizing: border-box; }
html, body { margin: 0; background: transparent; }
body { color: var(--text); font: 14px/20px -apple-system, BlinkMacSystemFont, sans-serif; user-select: none; -webkit-app-region: no-drag; }
button { font: inherit; color: inherit; border: 0; border-radius: 8px; padding: 6px 12px; background: var(--row); cursor: pointer; }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
`;

const page = (title: string, style: string, body: string, data: Record<string, string>) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escapeHtml(title)}</title><style>${PAGE_STYLE}${style}</style></head>
<body ${Object.entries(data)
    .map(([name, value]) => `data-${name}="${escapeHtml(value)}"`)
    .join(" ")}>${body}</body></html>`;

export const promptHtml = (view: ScreenSharePromptView): string => {
  const who = viewerHtml(view);
  const claimed = claimedHtml(view);
  const code =
    view.code === undefined
      ? ""
      : `<p class="soft">${view.stage === "code" ? "Type this code on that device:" : "First time from this device. After you allow, type this code on it:"}</p>
<p id="code" aria-label="Code ${escapeHtml(view.code.split("").join(" "))}">${escapeHtml(formatCode(view.code))}</p>`;
  if (view.kind === "control") return controlPromptHtml(view, who, claimed);
  const actions =
    view.stage === "ask"
      ? `<div id="actions"><button id="deny">Deny</button><span class="gap"></span><button id="once">Allow once</button><button id="always" class="primary">Always allow this device</button></div>
<p class="soft small">Allowing asks for Touch ID or your password. <span id="left"></span></p>`
      : `<div id="actions"><button id="deny">Cancel</button><span class="gap"></span></div>
<p class="soft small">Waiting for the code. <span id="left"></span></p>`;
  return page(
    "Screen sharing request",
    `
#panel { margin: 2px; padding: 18px 20px; height: ${SCREEN_SHARE_PROMPT_SIZE.height - 4}px; border: 1px solid var(--line); border-radius: 16px; background: var(--base); display: flex; flex-direction: column; gap: 6px; }
h1 { margin: 0; font-size: 15px; line-height: 22px; font-weight: 600; }
p { margin: 0; }
.soft { color: var(--soft); }
.small { font-size: 12px; line-height: 16px; }
#code { font: 600 28px/36px ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: 2px; }
#actions { display: flex; gap: 8px; margin-top: auto; }
.gap { flex: 1; }
.primary { background: var(--accent); color: #fff; }
${DOT_STYLE}`,
    `<main id="panel" role="alertdialog" aria-labelledby="title">
<h1 id="title">${who} wants to view this Mac's screen</h1>
<p class="soft">View only. A banner stays on screen while it is viewing, with Stop.</p>
${claimed}${code}${actions}
</main>`,
    { window: "prompt", sid: view.sid, expires: String(view.expiresAt) },
  );
};

const CONTROL_PROMPT_STYLE = `
#panel { overflow: auto; overflow-wrap: anywhere; margin: 2px; padding: 18px 20px; height: ${SCREEN_SHARE_CONTROL_PROMPT_SIZE.height - 4}px; border: 1px solid var(--line); border-radius: 16px; background: var(--base); display: flex; flex-direction: column; gap: 6px; }
h1 { margin: 0; font-size: 15px; line-height: 22px; font-weight: 600; }
p { margin: 0; }
.soft { color: var(--soft); }
.small { font-size: 12px; line-height: 16px; }
#actions { display: flex; gap: 8px; margin-top: auto; }
.gap { flex: 1; }
.primary { background: var(--accent); color: #fff; }
.check { display: flex; align-items: center; gap: 8px; margin-top: 4px; font-weight: 500; }
.check input { margin: 0; width: 14px; height: 14px; accent-color: var(--accent); }
${DOT_STYLE}`;

/**
 * 1519: a device that views this screen asks to control it. Deny, or allow for good with
 * authentication. 1958: with a "Can unlock this Mac" box, ticked by default; the preload reads it
 * when Always allow is clicked, and the same Touch ID approves both.
 */
const controlPromptHtml = (view: ScreenSharePromptView, who: string, claimed: string): string =>
  page(
    "Screen control request",
    CONTROL_PROMPT_STYLE,
    `<main id="panel" role="alertdialog" aria-labelledby="title">
<h1 id="title">${who} wants to control this Mac</h1>
<p class="soft">It could click, scroll and press keys here, now and later, with nobody at this Mac. It can type anywhere, password fields included. A banner stays on screen while it controls, with Stop.</p>
${claimed}<label class="check"><input type="checkbox" id="canUnlock" checked aria-describedby="canUnlockNote"> Can unlock this Mac</label>
<p class="soft small" id="canUnlockNote">${SCREEN_SHARE_UNLOCK_SENTENCE}</p>
<div id="actions"><button id="deny">Deny</button><span class="gap"></span><button id="always" class="primary">Always allow control</button></div>
<p class="soft small">Allowing asks for Touch ID or your password. <span id="left"></span></p>
</main>`,
    { window: "prompt", sid: view.sid, expires: String(view.expiresAt), kind: "control" },
  );

/**
 * The banner is one line. The verified ID and whether the device is viewing or controlling never
 * shrink; only the names before them end in an ellipsis, however long a claim is.
 */
export const bannerHtml = (view: ScreenShareBannerView): string => {
  const banner = viewerHtmlParts(view, view.claimedLabel);
  return page(
    "Screen sharing",
    `
#bar { margin: 2px; height: ${SCREEN_SHARE_BANNER_SIZE.height - 4}px; padding: 0 8px 0 14px; border-radius: 20px; background: var(--warn); color: #fff; display: flex; align-items: center; gap: 10px; white-space: nowrap; -webkit-app-region: drag; }
#who { display: flex; min-width: 0; font-weight: 600; }
#name { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
#fixed { flex-shrink: 0; white-space: pre; }
#elapsed, #stop { flex-shrink: 0; }
#elapsed { font-variant-numeric: tabular-nums; }
.gap { flex: 1; }
#stop { background: #fff; color: #1a1a1a; font-weight: 600; padding: 4px 14px; -webkit-app-region: no-drag; }
${DOT_STYLE}`,
    `<main id="bar" role="status">
<span id="who"><span id="name">${banner.name}</span><span id="fixed">${banner.id} ${view.unlocked && view.controlling ? "unlocked this Mac and is controlling it" : view.controlling ? "is controlling this screen" : "is viewing this screen"}</span></span>
<span id="elapsed">00:00</span><span class="gap"></span><button id="stop">Stop</button>
</main>`,
    { window: "banner", started: String(view.startedAt) },
  );
};

export type ScreenShareWindowAction =
  | {
      readonly window: "prompt";
      readonly sid: string;
      readonly answer: "deny" | "once" | "always";
      /** 1958: Can unlock was ticked when Always allow was clicked. Only ever with `always`. */
      readonly unlock?: true;
    }
  | { readonly window: "banner"; readonly action: "stop" }
  /** 1519 security review: the banner's page is loaded and its Stop button is wired. */
  | { readonly window: "banner"; readonly action: "ready" };

/** What a window's preload may send. Anything else is dropped. */
export const parseWindowAction = (value: unknown): ScreenShareWindowAction | null => {
  if (typeof value !== "object" || value === null) return null;
  const message = value as Record<string, unknown>;
  if (message.window === "banner" && message.action === "stop")
    return { window: "banner", action: "stop" };
  if (message.window === "banner" && message.action === "ready")
    return { window: "banner", action: "ready" };
  if (
    message.window === "prompt" &&
    typeof message.sid === "string" &&
    (message.answer === "deny" || message.answer === "once" || message.answer === "always")
  )
    // 1958: unlock rides only on Always allow and only as `true`; anything else is no unlock,
    // and the answer itself still counts.
    return message.answer === "always" && message.unlock === true
      ? { window: "prompt", sid: message.sid, answer: "always", unlock: true }
      : { window: "prompt", sid: message.sid, answer: message.answer };
  return null;
};

/** "02:13", or "1:02:13" past the hour. */
export const formatElapsed = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const two = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const rest = `${two(Math.floor((total % 3600) / 60))}:${two(total % 60)}`;
  return hours > 0 ? `${hours}:${rest}` : rest;
};

/** Top centre of the display's work area, below the menu bar. */
export const bannerPosition = (
  workArea: { readonly x: number; readonly y: number; readonly width: number },
  size: { readonly width: number },
): { readonly x: number; readonly y: number } => ({
  x: Math.round(workArea.x + (workArea.width - size.width) / 2),
  y: workArea.y + 8,
});
