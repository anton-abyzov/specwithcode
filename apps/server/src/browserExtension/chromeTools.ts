// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off -- plain async helpers over the relay hub, driven by tests with a fake extension.
/**
 * What the `chrome_*` tools on studio-code do in a paired Chrome profile.
 * Plain async functions over the relay hub, so tests can drive them with a
 * fake extension. Threads share a profile and each drives only its own tabs;
 * every action lands in the audit list Settings › Machines › Chrome shows.
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  classifyDestructiveCloudClick,
  cloudConsoleOf,
  type HeldCloudClick,
  heldCloudClickMessage,
  withoutHeldMark,
} from "@specweave-studio/shared/destructiveCloudAction";

import {
  BrowserRelayError,
  type BrowserRelayHub,
  OTHER_BROWSERS_LAST,
  type RelayProfile,
  unavailableTab,
} from "./relayHub.ts";
import {
  armCloudGuard,
  guardedDomClick,
  heldByCloudGuard,
  inMainGuardWorld,
  parseApprovedCloudActions,
} from "./cloudDeleteGuard.ts";
import {
  appendChunkScript,
  clearUploadScript,
  describeFocusedScript,
  describeTargetScript,
  type ElementTarget,
  domClickScript,
  findFileInputScript,
  type KeyDefinition,
  keyActivates,
  keyDefinition,
  keySubmits,
  locateScript,
  PAGE_IDENTITY_SCRIPT,
  READY_STATE_SCRIPT,
  setFilesScript,
  snapshotScript,
} from "./pageScripts.ts";
import { showGuide } from "./jarvisGuide.ts";
import type { ChromeJarvisShowInput } from "@specweave-studio/contracts";
import type { UploadPathCheck } from "./uploadPaths.ts";

const LOAD_TIMEOUT_MS = 15_000;
const SETTLE_MS = 300;
const DEFAULT_TEXT_CHARS = 12_000;
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
/** A multiple of 3, so each chunk is valid base64 on its own. */
const UPLOAD_CHUNK_BYTES = 768 * 1024;
const UPLOAD_TYPES: Readonly<Record<string, string>> = {
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".mp4": "video/mp4",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".webm": "video/webm",
  ".webp": "image/webp",
};

interface ChromeTab {
  readonly id?: number;
  readonly openerTabId?: number;
  readonly windowId?: number;
  readonly title?: string;
  readonly url?: string;
  readonly pendingUrl?: string;
  readonly active?: boolean;
}

// A tab number alone survives navigation and can be reused in another browser.
// Bind the listing to its live connection, window, page and calling thread.
function guideTarget(profile: RelayProfile, threadId: string, tab: ChromeTab) {
  if (!profile.jarvisGuide || !tab.url || tab.pendingUrl || !/^https?:\/\//i.test(tab.url))
    return undefined;
  return NodeCrypto.createHash("sha256")
    .update(
      JSON.stringify([
        profile.id,
        profile.connectedAt,
        threadId,
        tab.windowId,
        tab.id,
        tab.url,
        tab.title,
      ]),
    )
    .digest("hex")
    .slice(0, 24);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Agents may only load web pages, never chrome://, file:// or javascript: URLs. */
/**
 * Says which profile went away and when, so an agent waits for the extension's own reconnect
 * instead of reaching for a different, unnamed browser.
 */
export function noProfileHint(
  last: { readonly label: string; readonly at: number; readonly reason: string } | null,
  now: number,
): string {
  if (!last)
    return `No Chrome profile is connected. Stop and ask the user to pair: Settings › Machines › Chrome has the pairing code, which they paste into the Persi popup in the Chrome profile they want agents to use (installing the extension first if it is missing). Then call chrome_profiles again. ${OTHER_BROWSERS_LAST}`;
  const minutes = Math.max(0, Math.round((now - last.at) / 60_000));
  const gone = `No Chrome profile is connected. "${last.label}" disconnected ${minutes} min ago (${new Date(last.at).toISOString()}): ${last.reason.replace(/\.$/, "")}.`;
  const next = last.reason.startsWith("pairing code reset")
    ? " The pairing code was reset: ask the user to paste the new code from Settings › Machines › Chrome into that profile's Persi popup."
    : " Its extension reconnects on its own; try again in a minute. If it is still missing, ask the user to click the Persi icon in that Chrome profile (it shows OFF or !) and press Reconnect, or paste the code from Settings › Machines › Chrome if it says Not paired.";
  return `${gone}${next} ${OTHER_BROWSERS_LAST}`;
}

export function checkUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new BrowserRelayError("invalid_request", `Not an absolute URL: ${url}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:" && parsed.href !== "about:blank")
    throw new BrowserRelayError(
      "invalid_request",
      "Only http and https pages can be opened in the user's Chrome.",
    );
  return parsed.href;
}

const ENTER = keyDefinition("Enter")!;

/** Fails with the hold for the first described control that needs the person's approval. */
function refuseHeld(
  url: string,
  items: ReadonlyArray<unknown>,
  approvedCloudAction: string | undefined,
  via: NonNullable<HeldCloudClick["via"]>,
) {
  const approved = new Set(parseApprovedCloudActions(approvedCloudAction));
  for (const item of items) {
    if (typeof item !== "object" || item === null) continue;
    const { label, context } = item as { label?: unknown; context?: unknown };
    if (typeof label !== "string") continue;
    const held = classifyDestructiveCloudClick({
      url,
      label,
      context: typeof context === "string" ? context : "",
    });
    if (held === null || approved.has(held.key)) continue;
    throw new BrowserRelayError(
      "needs_approval",
      heldCloudClickMessage({ ...held, label, ...(via === "click" ? {} : { via }) }),
    );
  }
}

/**
 * Checks every path before the page gets anything. Only absolute paths are
 * taken, so nothing depends on the server's own folder. The app's credential
 * stores are refused, and what is read later is the link-resolved path that
 * was checked, never the spelling given.
 */
async function uploadFiles(paths: ReadonlyArray<string>, check: UploadPathCheck | undefined) {
  for (const path of paths)
    if (!NodePath.isAbsolute(path))
      throw new BrowserRelayError("invalid_request", `Not an absolute path: ${path}`);
  if (check === undefined)
    throw new BrowserRelayError("invalid_request", "chrome_upload is not set up on this machine.");
  const checked = await check(paths).catch(() => ({
    refusal: "The upload paths could not be checked, so nothing was uploaded.",
  }));
  if ("refusal" in checked) throw new BrowserRelayError("invalid_request", checked.refusal);
  let total = 0;
  const files = [];
  for (const [index, path] of paths.entries()) {
    const real = checked.paths[index];
    const info = real === undefined ? null : await NodeFSP.lstat(real).catch(() => null);
    if (real === undefined || !info?.isFile())
      throw new BrowserRelayError("invalid_request", `Not a file: ${path}`);
    total += info.size;
    files.push({
      path: real,
      dev: info.dev,
      ino: info.ino,
      size: info.size,
      name: NodePath.basename(path),
      type: UPLOAD_TYPES[NodePath.extname(path).toLowerCase()] ?? "application/octet-stream",
    });
  }
  if (total > MAX_UPLOAD_BYTES)
    throw new BrowserRelayError("invalid_request", "One upload can carry 100 MiB at most.");
  return files;
}

export class ChromeTools {
  private readonly hub: BrowserRelayHub;
  private readonly realFocus = new WeakMap<RelayProfile, Set<number>>();
  private readonly captureQueue = new WeakMap<RelayProfile, Promise<void>>();
  constructor(hub: BrowserRelayHub) {
    this.hub = hub;
  }

  private cdp(profile: RelayProfile, tabId: number, method: string, params: object = {}) {
    return this.hub.call(profile.id, "chrome.debugger.sendCommand", [{ tabId }, method, params]);
  }

  private async attach(profile: RelayProfile, tabId: number) {
    // Guide leaves focus real while the cue is visible. Restore automation
    // only when a regular operation has reclaimed and checked this tab.
    const paused = this.realFocus.get(profile);
    if (profile.attachedTabs.has(tabId)) {
      if (paused?.has(tabId)) {
        await this.cdp(profile, tabId, "Emulation.setFocusEmulationEnabled", { enabled: true });
        paused.delete(tabId);
      }
      return;
    }
    paused?.delete(tabId);
    try {
      await this.hub.call(profile.id, "chrome.debugger.attach", [{ tabId }, "1.3"]);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Another debugger (DevTools, another extension) already holds the tab.
      if (!/already attached/i.test(message)) throw error;
    }
    profile.attachedTabs.add(tabId);
    // Page events carry JavaScript dialogs, which the hub answers.
    await this.cdp(profile, tabId, "Page.enable").catch(() => {});
    // Several threads keep tabs side by side, so most sit in the background:
    // let each page behave as if it had focus.
    await this.cdp(profile, tabId, "Emulation.setFocusEmulationEnabled", { enabled: true }).catch(
      () => {},
    );
  }

  private async evaluate<T>(profile: RelayProfile, tabId: number, expression: string): Promise<T> {
    const response = (await this.cdp(profile, tabId, "Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    })) as {
      result?: { value?: unknown };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    };
    if (response?.exceptionDetails) {
      const details = response.exceptionDetails;
      throw new BrowserRelayError(
        "page_error",
        withoutHeldMark(
          (details.exception?.description ?? details.text ?? "The page threw an error.").slice(
            0,
            500,
          ),
        ),
      );
    }
    return response?.result?.value as T;
  }

  private async waitForLoad(profile: RelayProfile, tabId: number) {
    const deadline = Date.now() + LOAD_TIMEOUT_MS;
    await sleep(SETTLE_MS);
    while (Date.now() < deadline) {
      try {
        const state = await this.evaluate<string>(profile, tabId, READY_STATE_SCRIPT);
        if (state === "complete") return;
        if (state === "interactive" && Date.now() > deadline - LOAD_TIMEOUT_MS / 2) return;
      } catch {
        // Mid-navigation the context is gone; try again.
      }
      await sleep(250);
    }
  }

  /** The tab a call targets: the one given, or this thread's last tab in that profile. */
  private async useTab(
    profile: RelayProfile,
    threadId: string,
    tabId: number | undefined,
  ): Promise<number> {
    return (await this.useTabAt(profile, threadId, tabId)).tabId;
  }

  /** {@link useTab}, with the address Chrome reports for the tab ("" when it gives none). */
  private async useTabAt(
    profile: RelayProfile,
    threadId: string,
    tabId: number | undefined,
  ): Promise<{ readonly tabId: number; readonly url: string }> {
    const target = tabId ?? profile.lastTabByThread.get(threadId);
    if (target === undefined)
      throw new BrowserRelayError(
        "tab_not_found",
        "No tab chosen yet. Open one with chrome_open, or pass tabId from chrome_tabs.",
      );
    try {
      this.hub.claimTab(profile, threadId, target);
    } catch (error) {
      // Another thread took this tab over after this one went quiet.
      if (profile.lastTabByThread.get(threadId) === target)
        profile.lastTabByThread.delete(threadId);
      throw error;
    }
    let found: ChromeTab | undefined;
    try {
      found = (await this.hub.call(profile.id, "chrome.tabs.get", [target], 5_000)) as ChromeTab;
    } catch (error) {
      if (error instanceof BrowserRelayError && error.code === "tab_in_use") throw error;
      profile.lastTabByThread.delete(threadId);
      this.hub.releaseTab(profile, target);
      throw new BrowserRelayError(
        "tab_not_found",
        `Tab ${target} is closed. Call chrome_tabs for current tabs.`,
      );
    }
    const holder =
      found?.openerTabId === undefined ? undefined : profile.personTabs.get(found.openerTabId);
    if (holder !== undefined) {
      this.hub.holdForPerson(profile, target, holder, found!.openerTabId);
      throw unavailableTab(target);
    }
    await this.attach(profile, target);
    profile.agentTabs.add(target);
    profile.lastTabByThread.set(threadId, target);
    return { tabId: target, url: found?.url || found?.pendingUrl || "" };
  }

  private begin(profileName: string | undefined, threadId: string, tool: string, url?: string) {
    const profile = this.hub.resolveProfile(profileName);
    this.hub.record(profile, threadId, tool, url);
    return profile;
  }

  private takeDialog(profile: RelayProfile, tabId: number) {
    const dialog = profile.dialogs.get(tabId);
    if (!dialog) return {};
    profile.dialogs.delete(tabId);
    const answer =
      dialog.type === "alert" || dialog.type === "beforeunload" ? "accepted" : "dismissed";
    return { dialog: `A ${dialog.type} dialog was ${answer}: ${dialog.message}` };
  }

  private async page(profile: RelayProfile, tabId: number) {
    const identity = await this.evaluate<{ title: string; url: string }>(
      profile,
      tabId,
      PAGE_IDENTITY_SCRIPT,
    ).catch(() => ({ title: "", url: "" }));
    return {
      profile: profile.label,
      tabId,
      title: identity?.title ?? "",
      url: identity?.url ?? "",
      ...this.takeDialog(profile, tabId),
    };
  }

  profiles(threadId: string) {
    const profiles = this.hub.profiles().map((profile) => ({
      name: profile.label,
      browser: profile.browser,
      agentTabs: profile.agentTabs.size,
      inUseByAnotherThread: this.hub.threadsUsing(profile).some((use) => use.threadId !== threadId),
    }));
    const shared =
      " Other threads may use the same profile at the same time; each thread works in its own tabs.";
    return {
      profiles,
      hint:
        profiles.length === 0
          ? noProfileHint(this.hub.lastDisconnected(), Date.now())
          : profiles.length === 1
            ? `One profile is connected; the other chrome_* tools use it when profile is omitted.${shared}`
            : `Pass profile with one of these names to the other chrome_* tools.${shared}`,
    };
  }

  async tabs(threadId: string, profileName: string | undefined) {
    const profile = this.hub.resolveProfile(profileName);
    const tabs = (await this.hub.call(profile.id, "chrome.tabs.query", [{}])) as ChromeTab[];
    // A tab a held tab opened is held too, even when its creation was never reported (1488).
    for (const tab of Array.isArray(tabs) ? tabs : []) {
      const holder =
        tab.openerTabId === undefined ? undefined : profile.personTabs.get(tab.openerTabId);
      if (tab.id !== undefined && holder !== undefined)
        this.hub.holdForPerson(profile, tab.id, holder, tab.openerTabId);
    }
    return {
      profile: profile.label,
      tabs: (Array.isArray(tabs) ? tabs : []).flatMap((tab) => {
        // A tab held for the owner's sign-in is invisible to threads (1488).
        if (tab.id === undefined || this.hub.heldForPerson(profile, tab.id)) return [];
        const ownership = this.ownership(profile, threadId, tab.id);
        return [
          {
            tabId: tab.id,
            title: (tab.title ?? "").slice(0, 200),
            url: (tab.url || tab.pendingUrl || "").slice(0, 500),
            active: tab.active === true,
            guideTarget: ownership.anotherThread ? undefined : guideTarget(profile, threadId, tab),
            agentTab: profile.agentTabs.has(tab.id) || profile.attachedTabs.has(tab.id),
            ...ownership,
          },
        ];
      }),
    };
  }

  /** Guide does not change the current automation tab, grant close rights or dispatch input. */
  async showJarvis(threadId: string, input: ChromeJarvisShowInput, allowed: () => boolean) {
    let focusStarted = false;
    try {
      return await this.pointToControl(threadId, input, allowed, () => {
        focusStarted = true;
      });
    } catch (error) {
      // Only an explicit refusal before focus can restore a step. A lost
      // response, timeout or exception after focus may already have shown it.
      if (
        !focusStarted &&
        error instanceof BrowserRelayError &&
        (error.code === "choose_profile" ||
          error.code === "tab_not_found" ||
          error.code === "element_not_found")
      )
        return { shown: false as const, miss: error.code };
      throw error;
    }
  }

  private async pointToControl(
    threadId: string,
    input: ChromeJarvisShowInput,
    allowed: () => boolean,
    onFocus: () => void,
  ) {
    const { tabId, control } = input;
    const profiles = this.hub.profiles().filter((p) => p.label === input.profile);
    const profile = profiles[0];
    if (!profile || profiles.length !== 1)
      throw new BrowserRelayError(
        "choose_profile",
        "Select one exact connected Chrome profile for Jarvis.",
      );
    if (!profile.jarvisGuide)
      throw new BrowserRelayError(
        "page_error",
        "Update the paired Persi extension to use Jarvis Guide.",
      );
    const changed = () =>
      new BrowserRelayError(
        "tab_not_found",
        "The Jarvis target changed or is ambiguous. Stop and confirm the tab with the user.",
      );
    const tabs = (await this.tabs(threadId, profile.label)).tabs;
    const tab = tabs.find((item) => item.tabId === tabId);
    if (
      !tab ||
      tab.anotherThread ||
      !tab.guideTarget ||
      tab.guideTarget !== input.guideTarget ||
      tabs.some(
        (other) => other.tabId !== tabId && other.url === tab.url && other.title === tab.title,
      )
    )
      throw changed();
    const current = async () => {
      const found = (await this.hub.call(profile.id, "chrome.tabs.get", [tabId])) as ChromeTab;
      if (
        !allowed() ||
        !found.url ||
        found.id !== tabId ||
        guideTarget(profile, threadId, found) !== input.guideTarget ||
        (found.openerTabId !== undefined && this.hub.heldForPerson(profile, found.openerTabId))
      )
        throw changed();
      return { tabId, windowId: found.windowId, title: found.title, url: found.url };
    };
    const target = await current();
    const guideCall = async (method: "persi.guideAttach" | "persi.guideFocus") => {
      try {
        return await this.hub.call(profile.id, method, [target]);
      } catch (error) {
        if (error instanceof BrowserRelayError && error.message === `Unknown method: ${method}`)
          throw new BrowserRelayError(
            "page_error",
            "Update the paired Persi extension to use Jarvis Guide.",
          );
        throw error;
      }
    };
    const prior = this.hub.tabOwner(profile, tabId);
    this.hub.claimTab(profile, threadId, tabId);
    this.hub.record(profile, threadId, "chrome_jarvis_show");
    const held = () =>
      allowed() &&
      this.hub.tabOwner(profile, tabId) === threadId &&
      !this.hub.heldForPerson(profile, tabId);
    const attached = profile.attachedTabs.has(tabId);
    let temporary = false;
    try {
      // No Page.enable (automatic dialog answers), synthetic user gesture or focus emulation.
      if (!attached) {
        await guideCall("persi.guideAttach");
        temporary = true;
        profile.attachedTabs.add(tabId);
      } else {
        await this.cdp(profile, tabId, "Emulation.setFocusEmulationEnabled", { enabled: false });
        const paused = this.realFocus.get(profile) ?? new Set<number>();
        for (const id of paused) if (!profile.attachedTabs.has(id)) paused.delete(id);
        paused.add(tabId);
        this.realFocus.set(profile, paused);
      }
      await showGuide(
        async (method, params) => {
          if (method === "Page.bringToFront") await current();
          if (!held() || !profile.attachedTabs.has(tabId)) throw changed();
          if (method === "Page.bringToFront") onFocus();
          return this.cdp(profile, tabId, method, params);
        },
        target.url,
        control,
        async () => {
          if (!held() || !profile.attachedTabs.has(tabId)) return false;
          const window = (await guideCall("persi.guideFocus")) as { focused?: boolean };
          if (!window?.focused) return false;
          // Give the window manager time to update lastFocusedWindow. Never
          // request focus a second time if the person chose another window.
          await sleep(SETTLE_MS);
          if (!held() || !profile.attachedTabs.has(tabId)) return false;
          const focused = (await this.hub.call(profile.id, "chrome.tabs.query", [
            { active: true, lastFocusedWindow: true },
          ])) as ChromeTab[];
          return (
            focused.length === 1 &&
            focused[0]?.id === tabId &&
            guideTarget(profile, threadId, focused[0]) === input.guideTarget
          );
        },
      );
      return { profile: profile.label, tabId, shown: true as const };
    } finally {
      if (
        temporary &&
        (this.hub.tabOwner(profile, tabId) === threadId || !this.hub.tabOwner(profile, tabId))
      ) {
        await this.hub
          .call(profile.id, "chrome.debugger.detach", [{ tabId }], 5000)
          .catch(() => {});
        profile.attachedTabs.delete(tabId);
      }
      if (!prior && this.hub.tabOwner(profile, tabId) === threadId)
        this.hub.releaseTab(profile, tabId);
    }
  }

  private ownership(profile: RelayProfile, threadId: string, tabId: number) {
    const owner = this.hub.tabOwner(profile, tabId);
    return owner === null
      ? {}
      : owner === threadId
        ? { thisThread: true }
        : { anotherThread: true };
  }

  async open(threadId: string, input: { url: string; profile?: string | undefined }) {
    const url = checkUrl(input.url);
    const profile = this.begin(input.profile, threadId, "chrome_open", url);
    const tab = (await this.hub.call(profile.id, "chrome.tabs.create", [
      { url: "about:blank", active: true },
    ])) as ChromeTab;
    if (tab?.id === undefined) throw new BrowserRelayError("page_error", "Chrome opened no tab.");
    this.hub.claimTab(profile, threadId, tab.id);
    profile.agentTabs.add(tab.id);
    profile.lastTabByThread.set(threadId, tab.id);
    await this.attach(profile, tab.id);
    try {
      await this.cdp(profile, tab.id, "Page.navigate", { url });
    } catch (error) {
      // Persi 1.0.1 drops the debugger from a tab while it adds
      // the tab to the agent tab group. Attach once more for those installs.
      if (!/not attached/i.test(error instanceof Error ? error.message : String(error)))
        throw error;
      profile.attachedTabs.delete(tab.id);
      await this.attach(profile, tab.id);
      await this.cdp(profile, tab.id, "Page.navigate", { url });
    }
    await this.waitForLoad(profile, tab.id);
    return this.page(profile, tab.id);
  }

  async navigate(
    threadId: string,
    input: {
      url?: string | undefined;
      action?: "back" | "forward" | "reload" | undefined;
      tabId?: number | undefined;
      profile?: string | undefined;
    },
  ) {
    if (!input.url && !input.action)
      throw new BrowserRelayError(
        "invalid_request",
        "Pass url, or action back, forward or reload.",
      );
    const url = input.url ? checkUrl(input.url) : undefined;
    const profile = this.begin(input.profile, threadId, "chrome_navigate", url ?? input.action);
    const tabId = await this.useTab(profile, threadId, input.tabId);
    if (url) await this.cdp(profile, tabId, "Page.navigate", { url });
    else if (input.action === "reload") await this.cdp(profile, tabId, "Page.reload", {});
    else
      await this.evaluate(
        profile,
        tabId,
        input.action === "back" ? "history.back()" : "history.forward()",
      );
    await this.waitForLoad(profile, tabId);
    return this.page(profile, tabId);
  }

  async snapshot(
    threadId: string,
    input: {
      tabId?: number | undefined;
      profile?: string | undefined;
      maxTextChars?: number | undefined;
    },
  ) {
    const profile = this.begin(input.profile, threadId, "chrome_snapshot");
    const tabId = await this.useTab(profile, threadId, input.tabId);
    const budget = Math.min(60_000, Math.max(1_000, input.maxTextChars ?? DEFAULT_TEXT_CHARS));
    const result = await this.evaluate<{
      title: string;
      url: string;
      text: string;
      textTruncated: boolean;
      elements: Array<Record<string, unknown>>;
    }>(profile, tabId, snapshotScript(budget));
    return {
      profile: profile.label,
      tabId,
      title: result?.title ?? "",
      url: result?.url ?? "",
      text: result?.text ?? "",
      textTruncated: result?.textTruncated === true,
      elements: (result?.elements ?? []) as never,
      ...this.takeDialog(profile, tabId),
    };
  }

  private async locate(
    profile: RelayProfile,
    tabId: number,
    target: ElementTarget,
    options: { focus?: boolean; clear?: boolean } = {},
  ) {
    if (!target.ref && !target.selector)
      throw new BrowserRelayError("invalid_request", "Pass ref from chrome_snapshot, or selector.");
    const found = await this.evaluate<{
      found: boolean;
      error?: string;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
    }>(profile, tabId, locateScript(target, options));
    if (!found?.found)
      throw new BrowserRelayError(
        found?.error ? "invalid_request" : "element_not_found",
        (found?.error === undefined ? undefined : withoutHeldMark(found.error)) ??
          `No element ${target.ref ? `with ref ${target.ref}` : `matches ${target.selector}`}. Take a new chrome_snapshot; refs change when the page changes.`,
      );
    return found as { x: number; y: number; width: number; height: number };
  }

  /**
   * Refuses a click that deletes or shuts down a cloud project, account,
   * billing account, organization, domain or OAuth app, unless the person
   * allowed that very action on a card (1679). It runs here, on the machine
   * with the Chrome, so a lent Chrome is held too. A page that cannot be read
   * is not held: the guard is a net under the rule agents are given, not the rule.
   */
  /**
   * Runs a guard inspection script in the main frame's isolated guard world
   * when available so page-world prototype overrides cannot hide a target,
   * falling back to the page's world only when isolated worlds are unavailable.
   */
  private async inspectInGuardWorld<T>(
    profile: RelayProfile,
    tabId: number,
    expression: string,
  ): Promise<T | null> {
    const isolated = await inMainGuardWorld<T>(
      (method, params) => this.cdp(profile, tabId, method, params),
      expression,
    );
    if (isolated.available) return isolated.value;
    return this.evaluate<T>(profile, tabId, expression).catch(() => null);
  }

  private async holdCloudDelete(
    profile: RelayProfile,
    tabId: number,
    url: string,
    target: ElementTarget,
    approvedCloudAction: string | undefined,
  ) {
    const expression = describeTargetScript(target);
    const described =
      url === "" || cloudConsoleOf(url) !== null
        ? await this.inspectInGuardWorld<{
            label?: unknown;
            context?: unknown;
            url?: unknown;
          } | null>(profile, tabId, expression)
        : await this.evaluate<{
            label?: unknown;
            context?: unknown;
            url?: unknown;
          } | null>(profile, tabId, expression).catch(() => null);
    if (described === null || typeof described !== "object" || typeof described.url !== "string")
      return;
    refuseHeld(described.url, [described], approvedCloudAction, "click");
  }

  /**
   * The same hold for a key that presses the focused control (Enter, Space),
   * and for Enter in a field, the form's default button or enclosing dialog
   * action it submits. Only a guarded console page, or one whose address
   * Chrome did not give, pays for the look at the page; every other key passes
   * untouched.
   */
  private async holdKeyPress(
    profile: RelayProfile,
    tabId: number,
    url: string,
    key: KeyDefinition,
    approvedCloudAction: string | undefined,
  ) {
    if (!keyActivates(key) || (url !== "" && cloudConsoleOf(url) === null)) return;
    const described = await this.inspectInGuardWorld<{ url?: unknown; items?: unknown } | null>(
      profile,
      tabId,
      describeFocusedScript(keySubmits(key)),
    );
    if (
      described === null ||
      typeof described !== "object" ||
      typeof described.url !== "string" ||
      !Array.isArray(described.items)
    )
      return;
    refuseHeld(described.url, described.items, approvedCloudAction, "key");
  }

  async click(
    threadId: string,
    input: ElementTarget & { tabId?: number | undefined; profile?: string | undefined },
    options: { readonly approvedCloudAction?: string | undefined } = {},
  ) {
    const profile = this.begin(input.profile, threadId, "chrome_click");
    const { tabId, url } = await this.useTabAt(profile, threadId, input.tabId);
    const box = await this.locate(profile, tabId, input);
    await this.holdCloudDelete(profile, tabId, url, input, options.approvedCloudAction);
    if (box.width > 0 && box.height > 0) {
      const at = { x: box.x, y: box.y };
      await this.cdp(profile, tabId, "Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
      await this.cdp(profile, tabId, "Input.dispatchMouseEvent", {
        type: "mousePressed",
        button: "left",
        clickCount: 1,
        ...at,
      });
      await this.cdp(profile, tabId, "Input.dispatchMouseEvent", {
        type: "mouseReleased",
        button: "left",
        clickCount: 1,
        ...at,
      });
    } else {
      // A console page with the script guard refuses a scripted click: click
      // from the guard's own world, which lets this one through after the hold above.
      const clicked =
        url === "" || cloudConsoleOf(url) !== null
          ? await guardedDomClick(
              (method, params) => this.cdp(profile, tabId, method, params),
              input,
            )
          : null;
      if (clicked === null) await this.evaluate(profile, tabId, domClickScript(input));
    }
    await this.waitForLoad(profile, tabId);
    return this.page(profile, tabId);
  }

  async type(
    threadId: string,
    input: ElementTarget & {
      text: string;
      clear?: boolean | undefined;
      submit?: boolean | undefined;
      tabId?: number | undefined;
      profile?: string | undefined;
    },
    options: { readonly approvedCloudAction?: string | undefined } = {},
  ) {
    const profile = this.begin(input.profile, threadId, "chrome_type");
    const { tabId, url } = await this.useTabAt(profile, threadId, input.tabId);
    await this.locate(profile, tabId, input, { focus: true, clear: input.clear !== false });
    // Held before any text goes in, so the approved retry types it once.
    if (input.submit === true)
      await this.holdKeyPress(profile, tabId, url, ENTER, options.approvedCloudAction);
    await this.cdp(profile, tabId, "Input.insertText", { text: input.text });
    if (input.submit === true) {
      const command = (method: string, params?: object) => this.cdp(profile, tabId, method, params);
      const guarded =
        url === "" || cloudConsoleOf(url) !== null
          ? await armCloudGuard(command, options.approvedCloudAction)
          : [];
      await this.pressKey(profile, tabId, "Enter");
      const held = await heldByCloudGuard(command, guarded, options.approvedCloudAction);
      if (held !== null) throw new BrowserRelayError("needs_approval", heldCloudClickMessage(held));
      await this.waitForLoad(profile, tabId);
    }
    return this.page(profile, tabId);
  }

  private async pressKey(profile: RelayProfile, tabId: number, name: string) {
    const key = keyDefinition(name);
    if (!key) throw new BrowserRelayError("invalid_request", `Unknown key: ${name}`);
    const base = {
      key: key.key,
      code: key.code,
      windowsVirtualKeyCode: key.keyCode,
      nativeVirtualKeyCode: key.keyCode,
    };
    await this.cdp(profile, tabId, "Input.dispatchKeyEvent", {
      type: key.text ? "keyDown" : "rawKeyDown",
      ...base,
      ...(key.text ? { text: key.text, unmodifiedText: key.text } : {}),
    });
    await this.cdp(profile, tabId, "Input.dispatchKeyEvent", { type: "keyUp", ...base });
  }

  async press(
    threadId: string,
    input: { key: string; tabId?: number | undefined; profile?: string | undefined },
    options: { readonly approvedCloudAction?: string | undefined } = {},
  ) {
    const profile = this.begin(input.profile, threadId, "chrome_press");
    const { tabId, url } = await this.useTabAt(profile, threadId, input.tabId);
    const key = keyDefinition(input.key);
    if (key !== null)
      await this.holdKeyPress(profile, tabId, url, key, options.approvedCloudAction);
    const command = (method: string, params?: object) => this.cdp(profile, tabId, method, params);
    const guarded =
      url === "" || cloudConsoleOf(url) !== null
        ? await armCloudGuard(command, options.approvedCloudAction)
        : [];
    await this.pressKey(profile, tabId, input.key);
    const held = await heldByCloudGuard(command, guarded, options.approvedCloudAction);
    if (held !== null) throw new BrowserRelayError("needs_approval", heldCloudClickMessage(held));
    await sleep(SETTLE_MS);
    return this.page(profile, tabId);
  }

  async upload(
    threadId: string,
    input: ElementTarget & {
      paths: ReadonlyArray<string>;
      tabId?: number | undefined;
      profile?: string | undefined;
    },
  ) {
    const profile = this.begin(input.profile, threadId, "chrome_upload");
    const tabId = await this.useTab(profile, threadId, input.tabId);
    const files = await uploadFiles(input.paths, this.hub.uploadPathCheck);
    const refused = (found: { missing?: boolean; error?: string | null } | undefined) =>
      found?.missing
        ? new BrowserRelayError(
            "element_not_found",
            "That element is gone. Take a new snapshot and try again.",
          )
        : found?.error
          ? new BrowserRelayError("invalid_request", found.error)
          : null;
    const usable = await this.evaluate<{ missing?: boolean; error?: string; href?: string }>(
      profile,
      tabId,
      findFileInputScript(input, files.length),
    );
    const notUsable = refused(usable);
    if (notUsable) throw notUsable;
    const href = usable?.href ?? "";
    const uploadId = NodeCrypto.randomUUID();
    let set: { missing?: boolean; error?: string; given?: number } | undefined;
    try {
      for (const [index, file] of files.entries()) {
        // The checked path has no link left in it: a link put there since is
        // not followed, and O_NONBLOCK avoids hanging if a FIFO replaced it.
        const handle = await NodeFSP.open(
          file.path,
          NodeFSP.constants.O_RDONLY |
            (NodeFSP.constants.O_NOFOLLOW ?? 0) |
            (NodeFSP.constants.O_NONBLOCK ?? 0),
        ).catch(() => {
          throw new BrowserRelayError("invalid_request", `${file.name} could not be read.`);
        });
        try {
          // And it is still the regular file that was checked.
          const opened = await handle.stat();
          if (!opened.isFile() || opened.dev !== file.dev || opened.ino !== file.ino)
            throw new BrowserRelayError(
              "invalid_request",
              `${file.name} changed while it was being uploaded. Try again once it is complete.`,
            );
          // Never send more than the size that passed the checks: a file that
          // grows or shrinks while it is read is refused before it is attached.
          const buffer = Buffer.alloc(UPLOAD_CHUNK_BYTES);
          let sent = 0;
          while (sent < file.size) {
            const want = Math.min(UPLOAD_CHUNK_BYTES, file.size - sent);
            const { bytesRead } = await handle.read(buffer, 0, want, sent);
            if (bytesRead === 0) break;
            const base64 = buffer.subarray(0, bytesRead).toString("base64");
            await this.evaluate(profile, tabId, appendChunkScript(uploadId, index, base64, href));
            sent += bytesRead;
          }
          const { bytesRead: extra } = await handle.read(buffer, 0, 1, sent);
          if (sent !== file.size || extra !== 0)
            throw new BrowserRelayError(
              "invalid_request",
              `${file.name} changed while it was being uploaded. Try again once it is complete.`,
            );
        } finally {
          await handle.close();
        }
      }
      set = await this.evaluate(
        profile,
        tabId,
        setFilesScript(
          uploadId,
          input,
          files.map(({ name, type, size }) => ({ name, type, size })),
          href,
        ),
      );
    } catch (error) {
      await this.evaluate(profile, tabId, clearUploadScript(uploadId)).catch(() => {});
      throw error;
    }
    const notSet = refused(set);
    if (notSet) throw notSet;
    if (set?.given !== files.length)
      throw new BrowserRelayError(
        "page_error",
        `The page took ${set?.given ?? 0} of ${files.length} files.`,
      );
    await this.waitForLoad(profile, tabId);
    return this.page(profile, tabId);
  }

  async screenshot(
    threadId: string,
    input: {
      tabId?: number | undefined;
      profile?: string | undefined;
      fullPage?: boolean | undefined;
    },
  ) {
    const profile = this.begin(input.profile, threadId, "chrome_screenshot");
    const tabId = await this.useTab(profile, threadId, input.tabId);
    return this.oneAtATime(profile, () => this.capture(profile, tabId, input.fullPage === true));
  }

  /**
   * Chrome paints only the tab in front, so a capture brings its tab forward
   * first. Captures in one profile take turns, or two threads would keep
   * pulling their tabs in front of each other mid-capture.
   */
  private oneAtATime<T>(profile: RelayProfile, task: () => Promise<T>): Promise<T> {
    const previous = this.captureQueue.get(profile) ?? Promise.resolve();
    const next = previous.then(task, task);
    this.captureQueue.set(
      profile,
      next.then(
        () => {},
        () => {},
      ),
    );
    return next;
  }

  private async capture(profile: RelayProfile, tabId: number, fullPage: boolean) {
    const tab = (await this.hub
      .call(profile.id, "chrome.tabs.get", [tabId], 5_000)
      .catch(() => null)) as ChromeTab | null;
    if (tab && tab.active !== true) {
      await this.cdp(profile, tabId, "Page.bringToFront").catch(() => {});
      await sleep(SETTLE_MS);
    }
    let params: object = { format: "png" };
    if (fullPage) {
      const metrics = (await this.cdp(profile, tabId, "Page.getLayoutMetrics")) as {
        cssContentSize?: { width: number; height: number };
      };
      const size = metrics?.cssContentSize;
      if (size)
        params = {
          format: "png",
          captureBeyondViewport: true,
          clip: {
            x: 0,
            y: 0,
            width: Math.ceil(size.width),
            height: Math.min(Math.ceil(size.height), 16_000),
            scale: 1,
          },
        };
    }
    const shot = (await this.cdp(profile, tabId, "Page.captureScreenshot", params)) as {
      data?: string;
    };
    if (!shot?.data) throw new BrowserRelayError("page_error", "Chrome returned no screenshot.");
    const png = Buffer.from(shot.data, "base64");
    const identity = await this.page(profile, tabId);
    return {
      profile: profile.label,
      tabId,
      url: identity.url,
      screenshot: {
        mimeType: "image/png" as const,
        data: shot.data,
        width: png.length >= 24 ? png.readUInt32BE(16) : 0,
        height: png.length >= 24 ? png.readUInt32BE(20) : 0,
      },
    };
  }

  /**
   * On a guarded console page the script runs under the guard in
   * `cloudDeleteGuard.ts`: a click it makes on a control that deletes or shuts
   * down a guarded resource is stopped, and the call fails with the same hold
   * as a click, even when the script itself failed. The rest of the script
   * has run by then; an approved retry runs all of it again.
   */
  async evaluateExpression(
    threadId: string,
    input: { expression: string; tabId?: number | undefined; profile?: string | undefined },
    options: { readonly approvedCloudAction?: string | undefined } = {},
  ) {
    const profile = this.begin(input.profile, threadId, "chrome_evaluate");
    const { tabId, url } = await this.useTabAt(profile, threadId, input.tabId);
    const approved = options.approvedCloudAction;
    const command = (method: string, params?: object) => this.cdp(profile, tabId, method, params);
    const guarded =
      url === "" || cloudConsoleOf(url) !== null ? await armCloudGuard(command, approved) : [];
    let value: unknown;
    let failure: unknown;
    let failed = false;
    try {
      value = await this.evaluate<unknown>(profile, tabId, input.expression);
    } catch (error) {
      failed = true;
      failure = error;
    }
    const held = await heldByCloudGuard(command, guarded, approved);
    if (held !== null) throw new BrowserRelayError("needs_approval", heldCloudClickMessage(held));
    if (failed) throw failure;
    return { profile: profile.label, tabId, value: value ?? null };
  }

  /** Closes only tabs agents opened or used; the user's own tabs stay. */
  async close(
    threadId: string,
    input: { tabId?: number | undefined; profile?: string | undefined },
  ) {
    const profile = this.begin(input.profile, threadId, "chrome_close");
    const tabId = input.tabId ?? profile.lastTabByThread.get(threadId);
    if (tabId === undefined || !profile.agentTabs.has(tabId))
      throw new BrowserRelayError(
        "tab_not_found",
        "Only tabs an agent opened or used can be closed. Pass tabId from chrome_tabs.",
      );
    this.hub.claimTab(profile, threadId, tabId);
    await this.hub.call(profile.id, "chrome.tabs.remove", [tabId]).catch(() => {});
    profile.agentTabs.delete(tabId);
    profile.attachedTabs.delete(tabId);
    this.hub.releaseTab(profile, tabId);
    if (profile.lastTabByThread.get(threadId) === tabId) profile.lastTabByThread.delete(threadId);
    return { profile: profile.label, closed: tabId };
  }
}
