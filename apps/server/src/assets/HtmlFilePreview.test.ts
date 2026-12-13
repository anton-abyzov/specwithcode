// @effect-diagnostics nodeBuiltinImport:off - hashes the same script bytes the browser hashes.
import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vite-plus/test";

import { readHtmlRenderLinkRequest } from "@specweave-studio/shared/htmlRender";

import {
  HTML_FILE_LINK_SCRIPT,
  HTML_FILE_LOCKED_POLICY,
  HTML_FILE_RELAY_SCRIPT,
  htmlFrameMode,
  htmlPreviewPagePath,
  htmlPreviewResponseHeaders,
  htmlPreviewWrapperDocument,
  htmlPreviewWrapperPolicy,
  injectHtmlFileLinkScript,
} from "./HtmlFilePreview.ts";

const TOP_POLICY = "sandbox allow-scripts allow-forms allow-popups";

describe("htmlFrameMode", () => {
  const mode = (search: string, secFetchDest: string | undefined) =>
    htmlFrameMode({ searchParams: new URLSearchParams(search), secFetchDest });

  it("serves the wrapper for the app frame and for an iframe navigation", () => {
    expect(mode("studio-frame=1", "document")).toBe("wrapper");
    expect(mode("studio-frame=1", "iframe")).toBe("wrapper");
    expect(mode("", "iframe")).toBe("wrapper");
  });

  it("locks the inner page even when the destination is a document", () => {
    expect(mode("studio-frame=page", "document")).toBe("locked");
    expect(mode("studio-frame=page", undefined)).toBe("locked");
  });

  it("keeps a top-level document on today's policy", () => {
    expect(mode("", "document")).toBe("top");
    expect(mode("workspace-revision=1", "document")).toBe("top");
  });

  it("locks a fetch and a request with no fetch destination", () => {
    expect(mode("", "empty")).toBe("locked");
    expect(mode("", undefined)).toBe("locked");
    expect(mode("", "script")).toBe("locked");
  });
});

describe("html preview documents", () => {
  it("frames the locked page from a same-origin path", () => {
    const url = new URL("http://127.0.0.1:9/api/assets/token/page.html?workspace-revision=1");
    expect(htmlPreviewPagePath(url)).toBe(
      "/api/assets/token/page.html?workspace-revision=1&studio-frame=page",
    );
    const document = htmlPreviewWrapperDocument(htmlPreviewPagePath(url));
    expect(document).toContain('sandbox="allow-scripts allow-forms"');
    expect(document).not.toContain("allow-popups");
    expect(document).toContain(
      'src="/api/assets/token/page.html?workspace-revision=1&amp;studio-frame=page"',
    );
    expect(document).toContain(HTML_FILE_RELAY_SCRIPT);
    expect(document).not.toContain("data-studio-file-links");
  });

  it("hashes the relay script into the wrapper policy", () => {
    const hash = createHash("sha256").update(HTML_FILE_RELAY_SCRIPT).digest("base64");
    const policy = htmlPreviewWrapperPolicy();
    expect(policy).toBe(
      `sandbox allow-scripts; default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; frame-src 'self'`,
    );
    expect(policy).not.toContain("allow-popups");
    expect(policy).not.toContain("allow-forms");
  });

  it("locks a framed page and leaves a top-level page on today's policy", () => {
    expect(htmlPreviewResponseHeaders("locked", TOP_POLICY)).toMatchObject({
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": HTML_FILE_LOCKED_POLICY,
      Vary: "Sec-Fetch-Dest",
    });
    expect(htmlPreviewResponseHeaders("top", TOP_POLICY)["Content-Security-Policy"]).toBe(
      TOP_POLICY,
    );
    expect(HTML_FILE_LOCKED_POLICY).not.toContain("allow-popups");
    expect(HTML_FILE_LOCKED_POLICY).toContain("connect-src 'none'");
    expect(HTML_FILE_LOCKED_POLICY).toContain("form-action 'none'");
    const linkHash = createHash("sha256").update(HTML_FILE_LINK_SCRIPT).digest("base64");
    expect(HTML_FILE_LOCKED_POLICY).toContain(`script-src 'sha256-${linkHash}'`);
    expect(HTML_FILE_LOCKED_POLICY).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(HTML_FILE_LOCKED_POLICY).not.toMatch(/script-src[^;]*unsafe-eval/);
    expect(HTML_FILE_LOCKED_POLICY).not.toMatch(/script-src[^;]*'self'/);
  });

  it("adds the link script once, before the body end", () => {
    const page = injectHtmlFileLinkScript(
      "<html><body><a href='https://example.com'>x</a></body></html>",
    );
    expect(page).toContain(
      `<script data-studio-file-links>${HTML_FILE_LINK_SCRIPT}</script></body>`,
    );
    expect(injectHtmlFileLinkScript(page)).toBe(page);
    expect(injectHtmlFileLinkScript("<p>no body</p>")).toContain("data-studio-file-links");
  });
});

function anchor(href: string, base = "http://127.0.0.1:9/file/page.html") {
  let resolved = href;
  try {
    resolved = new URL(href, base).href;
  } catch {
    // The script reads the raw attribute; an unparsable one keeps its text.
  }
  return { tagName: "A", href: resolved, parentElement: null, getAttribute: () => href };
}

/** A parsed page: its script elements and every element's attribute names. */
interface PageDom {
  readonly readyState?: string;
  readonly scripts?: ReadonlyArray<{ readonly type?: string }>;
  readonly attributes?: ReadonlyArray<ReadonlyArray<string>>;
}

function installLinkScript(top = false, nativePopup: unknown = null, dom: PageDom = {}) {
  const posted: unknown[] = [];
  const timers: Array<() => void> = [];
  const parent = {
    postMessage(data: unknown) {
      posted.push(data);
    },
  };
  const window = {
    location: {
      href: "http://127.0.0.1:9/file/page.html?studio-frame=page",
      host: "127.0.0.1:9",
    },
    parent: top ? (null as unknown) : parent,
  };
  if (top) window.parent = window;
  const listeners = new Map<string, (event: Record<string, unknown>) => void>();
  runInNewContext(HTML_FILE_LINK_SCRIPT, {
    window,
    parent: window.parent,
    location: window.location,
    document: {
      readyState: dom.readyState ?? "interactive",
      querySelector: (selector: string) =>
        selector === "dialog:modal,:popover-open:not([popover=manual])" ? nativePopup : null,
      querySelectorAll: (selector: string) => {
        if (selector === "script:not([data-studio-file-links])") {
          return (dom.scripts ?? []).map((script) => ({
            getAttribute: (name: string) => (name === "type" ? (script.type ?? null) : null),
          }));
        }
        if (selector === "*") {
          // An element has a property for each event handler it knows.
          return (dom.attributes ?? []).map((names) => ({
            onclick: null,
            onload: null,
            attributes: names.map((name) => ({ name })),
          }));
        }
        throw new Error(`unexpected selector ${selector}`);
      },
    },
    setTimeout: (fn: () => void) => timers.push(fn),
    addEventListener: (type: string, fn: (event: Record<string, unknown>) => void) => {
      listeners.set(type, fn);
    },
    URL,
  });
  return {
    posted,
    /** The parser finished the page. */
    loaded() {
      listeners.get("DOMContentLoaded")?.({});
    },
    /** A key press, then the script's deferred check after the page's own handlers. */
    key(key: string, init: Record<string, unknown> = {}) {
      const event = {
        key,
        isTrusted: init.trusted ?? true,
        isComposing: init.isComposing ?? false,
        defaultPrevented: false,
        metaKey: init.metaKey ?? false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
      };
      listeners.get("keydown")?.(event);
      if (init.pageTakesIt === true) event.defaultPrevented = true;
      timers.splice(0).forEach((fn) => fn());
    },
    click(
      target: { tagName: string; href?: string; parentElement: unknown },
      init: Record<string, unknown> = {},
    ) {
      const event = {
        isTrusted: init.trusted ?? true,
        button: init.button ?? 0,
        defaultPrevented: false,
        metaKey: init.metaKey ?? false,
        ctrlKey: init.ctrlKey ?? false,
        shiftKey: init.shiftKey ?? false,
        altKey: init.altKey ?? false,
        target,
        preventDefault() {
          this.defaultPrevented = true;
        },
      };
      listeners.get("click")?.(event);
      return event;
    },
  };
}

const ESCAPE_REPORT = { jsonrpc: "2.0", method: "ui/notifications/report-escape" };

describe("the link script, running", () => {
  it("reports a plain Escape the page left alone, so the viewer can close (1777)", () => {
    const page = installLinkScript();
    page.key("Escape");
    expect(page.posted).toEqual([ESCAPE_REPORT]);
    page.key("Enter");
    page.key("Escape", { trusted: false });
    page.key("Escape", { metaKey: true });
    page.key("Escape", { isComposing: true });
    page.key("Escape", { pageTakesIt: true });
    expect(page.posted).toHaveLength(1);
    // A modal dialog or open popover: the browser closes it on this Escape.
    const modalPage = installLinkScript(false, {});
    modalPage.key("Escape");
    expect(modalPage.posted).toHaveLength(0);
    const top = installLinkScript(true);
    top.key("Escape");
    expect(top.posted).toHaveLength(0);
  });

  it("opens the link the reader clicks and ignores the rest", () => {
    const page = installLinkScript();
    const opened = page.click(anchor("https://example.com/docs"));
    expect(opened.defaultPrevented).toBe(true);
    expect(readHtmlRenderLinkRequest(page.posted[0])?.url).toBe("https://example.com/docs");
    expect(page.posted).toHaveLength(1);

    page.click(anchor("https://example.com/next"));
    expect(readHtmlRenderLinkRequest(page.posted[1])?.id).toBe("studio-file-link-2");

    const before = page.posted.length;
    page.click(anchor("https://phishing.example/"), { trusted: false });
    page.click(anchor("https://phishing.example/"), { metaKey: true });
    page.click(anchor("https://phishing.example/"), { button: 1 });
    page.click(anchor("http://127.0.0.1:9/other.html"));
    page.click(anchor("javascript:alert(1)"));
    page.click({ tagName: "BUTTON", parentElement: null });
    page.click({ tagName: "SPAN", parentElement: anchor("https://example.com/nested") });
    expect(page.posted).toHaveLength(before + 1);
    expect(readHtmlRenderLinkRequest(page.posted.at(-1))?.url).toBe("https://example.com/nested");
  });

  it("asks the app to open a local file link, with the href as written", () => {
    const page = installLinkScript();
    for (const href of [
      "../scripts/b1a/edl.json",
      "posters/b1a.jpg",
      "/Users/me/report.md",
      "file:///Users/me/report.md",
      "C:\\Users\\me\\report.md",
    ]) {
      const event = page.click(anchor(href));
      expect(event.defaultPrevented, href).toBe(true);
      expect(page.posted.at(-1)).toMatchObject({
        jsonrpc: "2.0",
        method: "specwithcode/open-file-link",
        params: { href },
      });
    }
    expect(page.posted).toHaveLength(5);
    // In-page anchors scroll, and other schemes are left alone.
    for (const href of [
      "#b1a",
      "mailto:a@example.com",
      "javascript:alert(1)",
      "data:text/html,x",
    ]) {
      expect(page.click(anchor(href)).defaultPrevented, href).toBe(false);
    }
    page.click(anchor("../scripts/b1a/edl.json"), { trusted: false });
    page.click(anchor("../scripts/b1a/edl.json"), { metaKey: true });
    expect(page.posted).toHaveLength(5);
  });

  it("reports once that the policy blocked the page's scripts (1849)", () => {
    const report = { jsonrpc: "2.0", method: "specwithcode/notifications/page-scripts" };
    for (const scripts of [[{}], [{ type: "module" }], [{ type: " Text/JavaScript " }]]) {
      expect(installLinkScript(false, null, { scripts }).posted, JSON.stringify(scripts)).toEqual([
        report,
      ]);
    }
    const handler = installLinkScript(false, null, { attributes: [["class"], ["id", "onClick"]] });
    expect(handler.posted).toEqual([report]);
    // Data blocks and templates are not scripts, and a plain page has none.
    for (const dom of [
      { scripts: [{ type: "application/ld+json" }, { type: "text/template" }] },
      { attributes: [["class", "online"], ["data-on"]] },
      {},
    ]) {
      expect(installLinkScript(false, null, dom).posted, JSON.stringify(dom)).toEqual([]);
    }
    // Still parsing: it waits for the whole page, then reports once.
    const parsing = installLinkScript(false, null, { readyState: "loading", scripts: [{}] });
    expect(parsing.posted).toEqual([]);
    parsing.loaded();
    parsing.loaded();
    expect(parsing.posted).toEqual([report]);
    expect(installLinkScript(true, null, { scripts: [{}] }).posted).toEqual([]);
  });

  it("does nothing when the page is the top window", () => {
    const page = installLinkScript(true);
    page.click(anchor("https://example.com/docs"));
    expect(page.posted).toHaveLength(0);
  });
});

function installRelay(top = false) {
  const childInbox: unknown[] = [];
  const parentInbox: unknown[] = [];
  const child = {
    postMessage(data: unknown) {
      childInbox.push(data);
    },
  };
  const parent = {
    postMessage(data: unknown) {
      parentInbox.push(data);
    },
  };
  const iframe = { contentWindow: child };
  const window = {
    parent: top ? (null as unknown) : parent,
    document: { querySelector: () => iframe },
  };
  if (top) window.parent = window;
  const listeners = new Map<string, (event: Record<string, unknown>) => void>();
  runInNewContext(HTML_FILE_RELAY_SCRIPT, {
    window,
    parent: window.parent,
    document: window.document,
    addEventListener: (type: string, fn: (event: Record<string, unknown>) => void) => {
      listeners.set(type, fn);
    },
  });
  return {
    childInbox,
    parentInbox,
    send(source: unknown, data: unknown) {
      listeners.get("message")?.({ source, data });
    },
    key(key: string, init: Record<string, unknown> = {}) {
      listeners.get("keydown")?.({
        key,
        isTrusted: init.trusted ?? true,
        isComposing: false,
        metaKey: init.metaKey ?? false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
      });
    },
    child,
    parent,
  };
}

describe("the relay, running", () => {
  it("forwards the page's Escape report and reports Escape on the wrapper itself (1777)", () => {
    const relay = installRelay();
    relay.send(relay.child, { jsonrpc: "2.0", method: "ui/notifications/report-escape" });
    expect(relay.parentInbox).toEqual([
      { jsonrpc: "2.0", method: "ui/notifications/report-escape" },
    ]);
    // Only the bare notification: one with an id or from elsewhere is dropped.
    relay.send(relay.child, { jsonrpc: "2.0", id: "x", method: "ui/notifications/report-escape" });
    relay.send({}, { jsonrpc: "2.0", method: "ui/notifications/report-escape" });
    expect(relay.parentInbox).toHaveLength(1);
    relay.key("Escape");
    relay.key("Escape", { trusted: false });
    relay.key("Escape", { metaKey: true });
    relay.key("Enter");
    expect(relay.parentInbox).toHaveLength(2);
    const top = installRelay(true);
    top.send(top.child, { jsonrpc: "2.0", method: "ui/notifications/report-escape" });
    top.key("Escape");
    expect(top.parentInbox).toHaveLength(0);
  });

  it("forwards the page's bare report that its scripts were blocked (1849)", () => {
    const report = { jsonrpc: "2.0", method: "specwithcode/notifications/page-scripts" };
    const relay = installRelay();
    relay.send(relay.child, { ...report, params: { href: "/etc/passwd" } });
    expect(relay.parentInbox).toEqual([report]);
    relay.send(relay.child, { ...report, id: "studio-file-link-1" });
    relay.send({}, report);
    expect(relay.parentInbox).toHaveLength(1);
    const top = installRelay(true);
    top.send(top.child, report);
    expect(top.parentInbox).toHaveLength(0);
  });

  it("forwards a file-link open and drops everything else", () => {
    const relay = installRelay();
    relay.send(relay.child, {
      jsonrpc: "2.0",
      id: "studio-file-link-1",
      method: "ui/open-link",
      params: { url: "https://example.com/docs" },
    });
    expect(relay.parentInbox).toEqual([
      {
        jsonrpc: "2.0",
        id: "studio-file-link-1",
        method: "ui/open-link",
        params: { url: "https://example.com/docs" },
      },
    ]);
    relay.send(relay.child, {
      jsonrpc: "2.0",
      id: "x",
      method: "ui/open-link",
      params: { url: "https://phishing.example/" },
    });
    relay.send(relay.child, {
      jsonrpc: "2.0",
      id: "studio-file-link-2",
      method: "specwithcode/open-file",
      params: { path: "/etc/passwd" },
    });
    relay.send(relay.child, {
      jsonrpc: "2.0",
      id: "studio-file-link-3",
      method: "ui/open-link",
      params: { url: "javascript:alert(1)" },
    });
    expect(relay.parentInbox).toHaveLength(1);
    relay.send(relay.parent, { method: "studio/probe-cmd", params: { action: "form" } });
    expect(relay.childInbox).toEqual([{ method: "studio/probe-cmd", params: { action: "form" } }]);
  });

  it("forwards a local file link's href and nothing else with it", () => {
    const relay = installRelay();
    relay.send(relay.child, {
      jsonrpc: "2.0",
      id: "studio-file-link-4",
      method: "specwithcode/open-file-link",
      params: { href: "../out/b1a/b1a_9x16.mp4", path: "/etc/passwd" },
    });
    expect(relay.parentInbox).toEqual([
      {
        jsonrpc: "2.0",
        id: "studio-file-link-4",
        method: "specwithcode/open-file-link",
        params: { href: "../out/b1a/b1a_9x16.mp4" },
      },
    ]);
    relay.send(relay.child, {
      jsonrpc: "2.0",
      id: "page-own-id",
      method: "specwithcode/open-file-link",
      params: { href: "../x.md" },
    });
    relay.send(relay.child, {
      jsonrpc: "2.0",
      id: "studio-file-link-5",
      method: "specwithcode/open-file-link",
      params: { href: "x".repeat(4097) },
    });
    relay.send(relay.child, {
      jsonrpc: "2.0",
      id: "studio-file-link-6",
      method: "specwithcode/open-file-link",
      params: { href: 42 },
    });
    expect(relay.parentInbox).toHaveLength(1);
  });

  it("does not forward when the wrapper is the top window", () => {
    const relay = installRelay(true);
    relay.send(relay.child, {
      jsonrpc: "2.0",
      id: "studio-file-link-1",
      method: "ui/open-link",
      params: { url: "https://example.com/docs" },
    });
    expect(relay.parentInbox).toHaveLength(0);
  });
});
