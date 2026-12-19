import {
  BrowserExtensionToolError,
  ChromeJarvisShowInput,
  ChromeJarvisShowResult,
  ChromeClickInput,
  ChromeCloseInput,
  ChromeCloseResult,
  ChromeEvaluateInput,
  ChromeEvaluateResult,
  ChromeNavigateInput,
  ChromeOpenInput,
  ChromePageResult,
  ChromePeerInput,
  ChromePeerResult,
  ChromePressInput,
  ChromeProfilesInput,
  ChromeProfilesResult,
  ChromeScreenshotInput,
  ChromeScreenshotResult,
  ChromeSignInNeededInput,
  ChromeSignInNeededResult,
  ChromeSnapshotInput,
  ChromeSnapshotResult,
  ChromeTabsInput,
  ChromeTabsResult,
  ChromeTypeInput,
  ChromeUploadInput,
  OrchestratorMcpFailure,
} from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as BrowserExtension from "../../../browserExtension/BrowserExtension.ts";
import * as ServerEnvironment from "../../../environment/ServerEnvironment.ts";
import * as RemoteWorkers from "../../../fleet/RemoteWorkers.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  BrowserExtension.BrowserExtension,
  // A thread here may use Chrome paired on another machine in the fleet.
  RemoteWorkers.RemoteWorkers,
  ServerEnvironment.ServerEnvironment,
];

const ChromeToolFailure = Schema.Union([BrowserExtensionToolError, OrchestratorMcpFailure]);

/**
 * The user's own Chrome, through the Persi browser extension. Unlike
 * preview_* (a headless browser with no logins), these act in a real Chrome
 * profile with the user's sessions, so they are for tasks the user asked for.
 */
const USER_CHROME =
  "Acts in the user's real, signed-in Chrome profile through the Persi browser extension; use preview_* for testing your own app.";

const make = <
  const Name extends string,
  P extends Schema.Struct<Schema.Struct.Fields>,
  S extends Schema.Top,
>(
  name: Name,
  title: string,
  description: string,
  parameters: P,
  success: S,
  flags: { readonly readonly: boolean; readonly destructive: boolean },
) =>
  Tool.make(name, {
    description: `${description} ${USER_CHROME}`,
    parameters,
    success,
    failure: ChromeToolFailure,
    dependencies,
  })
    .annotate(Tool.Title, title)
    .annotate(Tool.Readonly, flags.readonly)
    .annotate(Tool.Destructive, flags.destructive)
    .annotate(Tool.Idempotent, flags.readonly)
    .annotate(Tool.OpenWorld, true);

const READ = { readonly: true, destructive: false } as const;
const ACT = { readonly: false, destructive: false } as const;

const ChromeProfilesTool = make(
  "chrome_profiles",
  "List Chrome profiles",
  "List the Chrome profiles paired with Persi on this machine and on the other machines it is connected to. Call first when you do not know the profile names. Several threads can use one profile at the same time, each in its own tabs. These profiles are the one route to the user's signed-in Chrome, ahead of Claude in Chrome and other browser tools. When none is connected, ask the user to pair as the hint says; use another browser only when the user asks for it, pairing is not possible or the extension has a real fault.",
  ChromeProfilesInput,
  ChromeProfilesResult,
  READ,
);
const ChromeTabsTool = make(
  "chrome_tabs",
  "List Chrome tabs",
  "List open tabs in a paired Chrome profile, with ids for the other chrome_* tools. Tabs marked anotherThread belong to another thread; leave them alone.",
  ChromeTabsInput,
  ChromeTabsResult,
  READ,
);
const ChromeJarvisShowTool = make(
  "chrome_jarvis_show",
  "Show one step with Persi Jarvis",
  "Only after the user asks for on-screen guidance. Bring forward one verified tab and point, never click or type. Pass the exact machine id (or local), profile, tabId and guideTarget from chrome_tabs, and the exact public control label. No values, secrets or payments. If unclear, ask. Wait for the user after each step.",
  ChromeJarvisShowInput,
  ChromeJarvisShowResult,
  ACT,
);
const ChromeOpenTool = make(
  "chrome_open",
  "Open Chrome tab",
  "Open a URL in a new tab in the user's Chrome. The tab joins the blue Persi tab group and becomes this thread's own current tab, which other threads cannot drive.",
  ChromeOpenInput,
  ChromePageResult,
  ACT,
);
const ChromeNavigateTool = make(
  "chrome_navigate",
  "Navigate Chrome tab",
  "Load a URL in a tab, or go back, forward or reload.",
  ChromeNavigateInput,
  ChromePageResult,
  ACT,
);
const ChromeSnapshotTool = make(
  "chrome_snapshot",
  "Read Chrome page",
  "Read a tab's visible text and its interactive elements; each element has a ref for chrome_click and chrome_type.",
  ChromeSnapshotInput,
  ChromeSnapshotResult,
  READ,
);
const ChromeClickTool = make(
  "chrome_click",
  "Click in Chrome",
  "Click an element by ref from chrome_snapshot, or by CSS selector. Never click to delete, shut down or close a cloud project, account, billing account, organization, domain or OAuth app without the user's approval; on a known cloud console the app holds such a click and shows the user a confirm card, and you repeat the click after they allow it.",
  ChromeClickInput,
  ChromePageResult,
  ACT,
);
const ChromeTypeTool = make(
  "chrome_type",
  "Type in Chrome",
  "Type text into an input, textarea or editable element by ref or selector. Never type passwords or payment details unless the user gave them to you for this.",
  ChromeTypeInput,
  ChromePageResult,
  ACT,
);
const ChromePressTool = make(
  "chrome_press",
  "Press key in Chrome",
  "Press one key in a tab, such as Enter, Escape or ArrowDown.",
  ChromePressInput,
  ChromePageResult,
  ACT,
);
const ChromeUploadTool = make(
  "chrome_upload",
  "Upload files in Chrome",
  "Give files on this machine to a page's file input, as a person choosing them would. Several paths on one input make a carousel or album. Click the page's upload button first if it has no file input yet; the input may be hidden, so omit ref and selector when the page has one. Only upload files the user asked for. Works with this machine's Chrome only.",
  ChromeUploadInput,
  ChromePageResult,
  ACT,
);
export const ChromeScreenshotTool = make(
  "chrome_screenshot",
  "Screenshot Chrome tab",
  "Capture a tab as a PNG image.",
  ChromeScreenshotInput,
  ChromeScreenshotResult,
  READ,
);
const ChromeEvaluateTool = make(
  "chrome_evaluate",
  "Run JavaScript in Chrome",
  "Evaluate a JavaScript expression in a tab and return its JSON value. Prefer chrome_snapshot for reading pages.",
  ChromeEvaluateInput,
  ChromeEvaluateResult,
  ACT,
);
const ChromeCloseTool = make(
  "chrome_close",
  "Close Chrome tab",
  "Close a tab an agent opened or used. The user's other tabs are never closed.",
  ChromeCloseInput,
  ChromeCloseResult,
  { readonly: false, destructive: true },
);

const ChromePeerTool = make(
  "chrome_peer",
  "Chrome for another machine",
  "Used by other Persi machines in the owner's fleet to run a chrome_* call here for one of their threads. Agents never call it; use the chrome_* tools.",
  ChromePeerInput,
  ChromePeerResult,
  ACT,
);

/** Raises a card in the caller's thread, so it also needs the orchestrator. */
const ChromeSignInNeededTool = Tool.make("chrome_sign_in_needed", {
  description: `Ask the user to sign in to a site themselves, in this machine's Chrome, when a page you need asks for a password, a code or a passkey. A card in this thread opens a live view of a new tab that only the user can see and type into, from any of their devices; you cannot see or use that tab, and you never get the password. The call waits up to 4 minutes and returns done, cancelled, timed_out, tab_closed, declined, expired, or signing_in (call again with the same clientRequestId to keep waiting). Never type a password yourself, read one from a file, or ask for one in chat. ${USER_CHROME}`,
  parameters: ChromeSignInNeededInput,
  success: ChromeSignInNeededResult,
  failure: ChromeToolFailure,
  dependencies: [...dependencies, OrchestratorMcpService.OrchestratorMcpService],
})
  .annotate(Tool.Title, "Ask the user to sign in")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

export const ChromeStandardToolkit = Toolkit.make(
  ChromeProfilesTool,
  ChromeTabsTool,
  ChromeJarvisShowTool,
  ChromeOpenTool,
  ChromeNavigateTool,
  ChromeSnapshotTool,
  ChromeClickTool,
  ChromeTypeTool,
  ChromePressTool,
  ChromeUploadTool,
  ChromeEvaluateTool,
  ChromeCloseTool,
  ChromeSignInNeededTool,
  ChromePeerTool,
);

export const ChromeScreenshotToolkit = Toolkit.make(ChromeScreenshotTool);

export const ChromeToolkit = Toolkit.make(
  ChromeProfilesTool,
  ChromeTabsTool,
  ChromeJarvisShowTool,
  ChromeOpenTool,
  ChromeNavigateTool,
  ChromeSnapshotTool,
  ChromeClickTool,
  ChromeTypeTool,
  ChromePressTool,
  ChromeUploadTool,
  ChromeScreenshotTool,
  ChromeEvaluateTool,
  ChromeCloseTool,
  ChromeSignInNeededTool,
  ChromePeerTool,
);
