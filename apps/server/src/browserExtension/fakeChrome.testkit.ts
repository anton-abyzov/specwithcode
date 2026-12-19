// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off -- a fake extension for the plain relay hub.
/** A paired Chrome profile that answers the way the Persi Browser extension would. */
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { classifyDestructiveCloudClick } from "@specweave-studio/shared/destructiveCloudAction";

import { agentProtectedPathsForConfig } from "../provider/AgentProtectedPaths.ts";
import { makeBrowserExtension } from "./BrowserExtension.ts";
import type { RelaySession, RelaySocket } from "./relayHub.ts";
import { makeUploadPathCheck } from "./uploadPaths.ts";

export const PNG_1x1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

export interface FakeChrome {
  readonly calls: Array<{ method: string; params: unknown[] }>;
  readonly closed: Array<{ code: number; reason: string }>;
  /** Messages from the service without an id: welcome, pong, reconnect. */
  readonly notifications: Array<{ method: string; params?: unknown }>;
  readonly session: RelaySession;
  /** CDP method -> error the next call to it fails with, once. */
  readonly failNext: Map<string, string>;
  /** Open tabs by id; tests add popups or change a tab's address here. */
  readonly tabs: Map<number, FakeTab>;
  /** CDP method -> runs before the fake answers it, with the tab it targets. */
  readonly before: Map<string, (tab: FakeTab | undefined) => void>;
  /** What the element a click targets reads as; null is an element the guard ignores. */
  paymentProbe?: unknown;
  target: { label: string; context: string; url: string } | null;
  /** The size of the element a click aims at; 0 by 0 makes the click a DOM click. */
  box: { width: number; height: number };
  /** What a key press on the focused element would press; null is a page that cannot be read. */
  focused: { url: string; items: Array<{ label: string; context: string }> } | null;
  /**
   * A control the next agent script clicks, which the page's cloud guard stops
   * when it reads as guarded and its key is not allowed.
   */
  scriptClick: { label: string; context: string; url: string } | null;
  /** Optional list of controls the next agent script clicks, checked in order. */
  scriptClicks: Array<{ label: string; context: string; url: string }>;
  /** The cloud guard in the page: whether it is set up, what it lets through, what it stopped. */
  readonly guard: { installed: boolean; allowed: string[]; refused: Array<object> };
}

export interface FakeTab {
  id: number;
  url: string;
  title: string;
  active: boolean;
  openerTabId?: number;
  /** Navigation entry id; every navigation makes a new one. */
  entry?: number;
}

/** A paired profile that answers chrome.* calls the way the extension would. */
export function connectFake(
  extension: ReturnType<typeof makeBrowserExtension>,
  token: string,
  label = "Personal",
  page: { url: string; title: string } = { url: "https://example.com/", title: "Example" },
  instanceId?: string,
): FakeChrome {
  const calls: FakeChrome["calls"] = [];
  const closed: FakeChrome["closed"] = [];
  const notifications: FakeChrome["notifications"] = [];
  const failNext: FakeChrome["failNext"] = new Map();
  const before: FakeChrome["before"] = new Map();
  let nextTab = 100;
  const tabs = new Map<number, FakeTab>([
    [1, { id: 1, url: "https://mail.example.com/", title: "Mail", active: true }],
  ]);
  const fake: Omit<FakeChrome, "session"> & { session?: RelaySession } = {
    calls,
    closed,
    notifications,
    failNext,
    tabs,
    before,
    target: null,
    box: { width: 5, height: 5 },
    focused: null,
    scriptClick: null,
    scriptClicks: [],
    guard: { installed: false, allowed: [], refused: [] },
  };
  const reply = (id: number, body: { result?: unknown; error?: string }) =>
    queueMicrotask(() => session.receive(JSON.stringify({ id, ...body })));
  const socket: RelaySocket = {
    send(text) {
      const message = JSON.parse(text);
      if (typeof message.id !== "number") {
        notifications.push(message);
        return;
      }
      const params = message.params as unknown[];
      calls.push({ method: message.method, params });
      // failNext also takes chrome.tabs.* names, for one failed call each.
      const tabsFailure = message.method.startsWith("chrome.tabs.")
        ? failNext.get(message.method)
        : undefined;
      if (tabsFailure !== undefined) {
        failNext.delete(message.method);
        return reply(message.id, { error: tabsFailure });
      }
      switch (message.method) {
        case "chrome.tabs.query":
          return reply(message.id, { result: [...tabs.values()] });
        case "chrome.tabs.get": {
          const tab = tabs.get(params[0] as number);
          return reply(message.id, tab ? { result: tab } : { error: "No tab with id" });
        }
        case "chrome.tabs.create": {
          const tab = { id: nextTab++, url: "about:blank", title: "", active: true };
          for (const other of tabs.values()) other.active = false;
          tabs.set(tab.id, tab);
          return reply(message.id, { result: tab });
        }
        case "chrome.tabs.remove":
          tabs.delete(params[0] as number);
          return reply(message.id, { result: {} });
        case "persi.guideFocus":
          return reply(message.id, { result: { focused: true } });
        case "persi.guideAttach":
        case "chrome.debugger.attach":
        case "chrome.debugger.detach":
          return reply(message.id, { result: {} });
        case "chrome.debugger.sendCommand": {
          const [target, method, args] = params as [
            { tabId?: number } | undefined,
            string,
            Record<string, unknown>,
          ];
          before.get(method)?.(target?.tabId === undefined ? undefined : tabs.get(target.tabId));
          const failure = failNext.get(method);
          if (failure !== undefined) {
            failNext.delete(method);
            return reply(message.id, { error: failure });
          }
          if (method === "Runtime.evaluate" && typeof args.contextId === "number") {
            // The cloud guard's own script world.
            const expression = String(args.expression);
            const guard = fake.guard;
            if (expression.includes("swc-cloud-guard-arm")) {
              const allowed = /const ALLOWED = (\[[^\n]*\]);/.exec(expression)?.[1] ?? "[]";
              guard.allowed = JSON.parse(allowed) as string[];
              guard.refused.length = 0;
              const value = guard.installed ? "present" : "installed";
              guard.installed = true;
              return reply(message.id, { result: { result: { value } } });
            }
            if (expression.includes("swc-cloud-guard-take")) {
              guard.allowed = [];
              return reply(message.id, {
                result: { result: { value: guard.refused.splice(0, guard.refused.length) } },
              });
            }
            if (expression.includes("swc-cloud-guard-click"))
              return reply(message.id, { result: { result: { value: true } } });
            if (expression.includes("swc-describe-target"))
              return reply(message.id, { result: { result: { value: fake.target } } });
            if (expression.includes("swc-describe-focused"))
              return reply(message.id, { result: { result: { value: fake.focused } } });
            return reply(message.id, { result: { result: { value: null } } });
          }
          if (method === "Runtime.evaluate") {
            const expression = String(args.expression);
            if (expression.includes("swc-payment-check"))
              return reply(message.id, {
                result: {
                  result: {
                    value:
                      fake.paymentProbe === undefined
                        ? { origin: "https://example.com", documentId: 1, payment: false }
                        : fake.paymentProbe,
                  },
                },
              });
            if (expression === "document.readyState")
              return reply(message.id, { result: { result: { value: "complete" } } });
            if (expression === "({ title: document.title, url: location.href })")
              return reply(message.id, { result: { result: { value: page } } });
            if (expression.includes("data-swc-ref") && expression.includes("elements"))
              return reply(message.id, {
                result: {
                  result: {
                    value: {
                      ...page,
                      text: "Hello",
                      textTruncated: false,
                      elements: [{ ref: "e1", role: "button", name: "Send" }],
                    },
                  },
                },
              });
            if (expression.includes("swc-describe-target"))
              return reply(message.id, { result: { result: { value: fake.target } } });
            if (expression.includes("swc-describe-focused"))
              return reply(message.id, { result: { result: { value: fake.focused } } });
            if (expression.includes("scrollIntoView"))
              return reply(message.id, {
                result: { result: { value: { found: true, x: 10, y: 20, ...fake.box } } },
              });
            if (expression.includes("new DataTransfer"))
              return reply(message.id, {
                result: { result: { value: { given: expression.match(/"name":/g)?.length ?? 0 } } },
              });
            const scriptTargets = [
              ...(fake.scriptClick === null ? [] : [fake.scriptClick]),
              ...fake.scriptClicks,
            ];
            if (scriptTargets.length > 0 && !expression.includes("swc-") && fake.guard.installed) {
              // The page's guard stops every script click it reads as guarded and unapproved.
              for (const click of scriptTargets) {
                const held = classifyDestructiveCloudClick(click);
                if (held !== null && !fake.guard.allowed.includes(held.key))
                  fake.guard.refused.push(click);
              }
            }
            if (expression === "throw" || expression.startsWith("throw "))
              return reply(message.id, {
                result: {
                  exceptionDetails: {
                    text: "Uncaught",
                    exception: {
                      description: expression === "throw" ? "Boom" : expression.slice(6),
                    },
                  },
                },
              });
            return reply(message.id, { result: { result: { value: 42 } } });
          }
          if (method === "Page.captureScreenshot")
            return reply(message.id, { result: { data: PNG_1x1 } });
          const tabId = (params[0] as { tabId?: number } | undefined)?.tabId;
          const tab = tabId === undefined ? undefined : tabs.get(tabId);
          if (method === "Page.navigate" && tab) {
            tab.url = String(args.url);
            tab.entry = (tab.entry ?? 0) + 1;
          }
          if (method === "Page.getNavigationHistory")
            return reply(message.id, {
              result: {
                currentIndex: 0,
                entries: [{ id: tab?.entry ?? 0, url: tab?.url ?? "", title: tab?.title ?? "" }],
              },
            });
          if (method === "Page.getFrameTree")
            return reply(message.id, { result: { frameTree: { frame: { id: "main" } } } });
          if (method === "Page.createIsolatedWorld")
            return reply(message.id, { result: { executionContextId: 7 } });
          if (method === "Page.getLayoutMetrics")
            return reply(message.id, {
              result: {
                cssVisualViewport: { clientWidth: 800, clientHeight: 600, pageX: 0, pageY: 0 },
              },
            });
          return reply(message.id, { result: {} });
        }
      }
      reply(message.id, { error: `Unknown method: ${message.method}` });
    },
    close(code, reason) {
      closed.push({ code, reason });
    },
  };
  const session = extension.hub.open(socket);
  session.receive(
    JSON.stringify({
      method: "hello",
      params: {
        protocol: 1,
        token,
        label,
        extensionVersion: "1.0.0",
        jarvisGuide: true,
        extensionId: `ext-${label}`,
        ...(instanceId === undefined ? {} : { instanceId }),
        userAgent: "Mozilla/5.0 Chrome/141.0.0.0 Safari/537.36",
      },
    }),
  );
  fake.session = session;
  return fake as FakeChrome;
}

/** A data home laid out like the server's: `baseDir` holds the fleet file, `stateDir` the stores. */
export function dataHome(stateDir: string) {
  const config = {
    baseDir: NodePath.dirname(stateDir),
    stateDir,
    secretsDir: NodePath.join(stateDir, "secrets"),
  };
  return { config, protectedPaths: agentProtectedPathsForConfig(config, NodePath) };
}

const fileSystem = Effect.runSync(Effect.provide(FileSystem.FileSystem, NodeFileSystem.layer));

export function setup() {
  const baseDir = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "swc-browser-")),
  );
  const stateDir = NodePath.join(baseDir, "userdata");
  NodeFS.mkdirSync(stateDir);
  const extension = makeBrowserExtension({
    stateDir,
    port: 8319,
    machineName: "mac",
    uploadPathCheck: makeUploadPathCheck(fileSystem, dataHome(stateDir).protectedPaths),
  });
  const code = extension.pairing(false).pairingCode;
  const json = JSON.parse(
    Buffer.from(code.slice("swc-chrome:1:".length), "base64url").toString("utf8"),
  );
  return { stateDir, extension, token: json.t as string, json };
}
