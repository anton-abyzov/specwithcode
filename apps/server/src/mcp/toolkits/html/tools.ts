import { OrchestratorMcpFailure } from "@specweave-studio/contracts";
import {
  HTML_RENDER_COLUMN_WIDTH,
  HTML_RENDER_LAYOUT_GUIDE,
  HTML_RENDER_MAX_HEIGHT,
  HTML_RENDER_MAX_TITLE_LENGTH,
  HTML_RENDER_MIN_HEIGHT,
  HTML_RENDER_THEME_GUIDE,
  HTML_RENDER_TOOL_NAME,
  HTML_VISUAL_GUIDE,
  HTML_VISUAL_MAX_CODE_LENGTH,
  HTML_VISUAL_TOOL_NAME,
} from "@specweave-studio/shared/htmlRender";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as HtmlRender from "../../../htmlRender/HtmlRender.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const Html = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512_000)).annotate({
  description: "A complete, self-contained HTML document. Pass this or path.",
});

const PagePath = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4_096)).annotate({
  description:
    "Absolute path to an .html or .htm file of up to 25 MiB to use instead of html, for pages too large to pass inline. Pass this or html.",
});

// Motion presentations: full-size stage, offline libraries, the deck runtime. Full guide:
// docs/studio/motion-pages.md.
const STAGE_PAGES_GUIDE =
  'For a presentation or motion piece, put <meta name="specwithcode-page" content="stage"> in the head: the thread shows a card, and Play gives the page the whole viewer (the whole window when installed) with keyboard focus, fullscreen and sound after the first click. It is never measured, so size it to the viewport. Offline libraries, inlined when published: <script src="specwithcode:three"></script> (three.js r180 as window.THREE) and <script src="specwithcode:motion-deck"></script>. SpecWithCodeDeck.start({title,scenes:[{id,beats:[{dur,notes?}],html?,bed?,post?,transition?,create(ctx)}]}) gives #scene-beat links, keys, a loading bar, a filmic post pass, kinetic text, an odometer and synthesized music; create returns {scene,camera,update(s),beat?(k)}, and s.win(beat,t0,t1,ease) eases a window of a beat. Make every scene a lit, full-frame world, never a dark void: ctx.world(scene,{sun,sunColor,zenith,horizon,fog}) then .sky(), .terrain({height,plateau}), .water(), .field() (thousands of glowing screens on the terrain), .arcs(), .motes(), .slab(); each returns an object with set(). transition: portal, flaps, curl, wash, slam, tear, zoom, iris, wipe or fade. post: {tone:"agx"|"aces",bloom,halation,ca,grain,vignette,contrast,saturation,shadows,highlights}. Headlines: class swc-display (a wide display face) and ctx.type(el,p,{style:rise|blur|track|scatter|drop|type}). The deck sets window.specwithcodeReady; a page without it sets it itself. docs/studio/motion-pages.md has the full API; examples/motion-deck/demo.html is the reference deck. Write large pages to a file and pass path.';

const PAGE_RULES =
  'Write one self-contained document with inline <style> and <script>. Local images written as absolute file paths (src="/abs/shot.png", CSS url(/abs/bg.webp), or a JS string) are inlined automatically; remote http(s) URLs, such as a CDN chart library, load as-is.';

// Desktop powers of a page the reader installed as an app. The desktop shell reads the manifest
// from the published file and decides every request; see apps/desktop/src/artifactApps.
const APP_POWERS_GUIDE =
  'A reader can install a report page as a desktop app. An installed page may use desktop powers it declares in <script type="application/specwithcode-app+json">{"permissions":["notifications","tray","always-on-top","global-shortcuts"]}</script> (list only the ones it uses); the reader is asked once for each version of the page. Ask with window.parent.postMessage({jsonrpc:"2.0",id:1,method:"app/notify",params:{title,body}},"*"); the other methods are app/tray/set {title?,tooltip,items:[{id,label}]}, app/window/always-on-top {on} and app/shortcut/register {accelerator}, where an accelerator has two modifiers and a key, such as CommandOrControl+Shift+B. Each gets a result or an error reply with the same id; a tray click arrives as app/tray/clicked {id} and a shortcut press as app/shortcut/pressed {accelerator}. In the thread and when the reader says no every request is refused, so the page must work without them. A page installed on the machine that published it gets its own app icon from <link rel="apple-touch-icon" data-artifact-icon href="/abs/icon.png"> in the head, a square PNG of 16 to 1024 px and at most 256 KB (inlined when published); without one, or installed from another machine, it shows the first letter of its title.';

const HtmlRenderSuccess = Schema.Struct({
  htmlRender: Schema.Struct({
    attachmentId: Schema.String,
    title: Schema.String,
    height: Schema.Number,
    heights: Schema.optional(Schema.Array(Schema.Tuple([Schema.Int, Schema.Int]))),
    kind: Schema.optional(Schema.Literal("visual")),
    stage: Schema.optional(Schema.Literal(true)),
  }),
  message: Schema.String,
});

export const HtmlPreviewTool = Tool.make("html_preview", {
  description: `Render an HTML page in SpecWithCode's headless browser and get back a PNG screenshot, contentHeight (the height the page needs at this width), and its console output: log, info, warning, error, and uncaught exceptions, with stack traces pointing into page.html. console.log is a fine way to report your own checks. Use it to check and iterate on a page before html_render. The first preview on a machine can report that SpecWithCode is still installing its preview browser; call again a minute later. A stage page is captured in 16:9 (1280 wide unless width is given) after it sets window.specwithcodeReady, on software WebGL, so allow up to two minutes. ${PAGE_RULES} The page gets the theme variables and layout described in html_render.`,
  parameters: Schema.Struct({
    html: Schema.optional(Html),
    path: Schema.optional(PagePath),
    width: Schema.optional(
      Schema.Int.annotate({
        description: `Viewport width in CSS pixels, 240-1600. Defaults to ${HTML_RENDER_COLUMN_WIDTH}, the reply column; use about 390 to check phones.`,
      }),
    ),
    appearance: Schema.optional(
      Schema.Literals(["dark", "light"]).annotate({
        description: "Theme to preview. Defaults to dark.",
      }),
    ),
  }),
  success: Schema.Struct({
    width: Schema.Int,
    contentHeight: Schema.Int,
    capturedHeight: Schema.Int,
    consoleMessages: Schema.Array(
      Schema.Struct({
        level: Schema.Literals(["log", "info", "warning", "error"]),
        text: Schema.String,
      }),
    ),
    missingImages: Schema.optional(Schema.Array(Schema.String)),
    screenshot: Schema.Struct({
      mimeType: Schema.Literal("image/png"),
      data: Schema.String,
      width: Schema.Int,
      height: Schema.Int,
    }),
  }),
  failure: OrchestratorMcpFailure,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    HtmlRender.HtmlRender,
  ],
})
  .annotate(Tool.Title, "Preview HTML")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

// Read-only in the MCP sense: it shows a page in the caller's own thread and
// touches no workspace, so plan mode and read-only sandboxes can use it.
// Open-world, since the page may load remote resources, as in a preview.
const HtmlRenderTool = Tool.make(HTML_RENDER_TOOL_NAME, {
  description: `Show a finished HTML page (chart, table, diagram, collage, mockup) inline in this thread, above your final text reply; call it before writing that reply. Use it only when prose cannot carry the result, or when the user asks for a page; a result that fits in a few lines stays a plain message. The reader already sees the page, so the reply should not announce it, say where it is, or restate it: add only what the page doesn't say. Preview with html_preview first. To revise a page, publish it again with the same title: the thread then shows the earlier one as an earlier version, so do not publish drafts. SpecWithCode fits the frame to the page's height at each reader's width. A height below the page's contentHeight caps the frame there, and the rest scrolls inside it. ${PAGE_RULES} ${HTML_RENDER_LAYOUT_GUIDE} ${HTML_RENDER_THEME_GUIDE} ${APP_POWERS_GUIDE} ${STAGE_PAGES_GUIDE}`,
  parameters: Schema.Struct({
    html: Schema.optional(Html),
    path: Schema.optional(PagePath),
    title: Schema.String.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(HTML_RENDER_MAX_TITLE_LENGTH),
    ).annotate({ description: "Short name for the page." }),
    height: Schema.Int.annotate({
      description: `The frame height in CSS pixels, ${HTML_RENDER_MIN_HEIGHT}-${HTML_RENDER_MAX_HEIGHT}. Use html_preview's contentHeight, or less to make long content scroll inside the frame.`,
    }),
  }),
  success: HtmlRenderSuccess,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    HtmlRender.HtmlRender,
  ],
})
  .annotate(Tool.Title, "Render HTML")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true);

// A diagram or chart written as a fragment, shown in full in the reply with no
// preview round trip: the server supplies the page, theme and classes.
const ShowVisualTool = Tool.make(HTML_VISUAL_TOOL_NAME, {
  description: `Show a quick visual inline in this thread, above your final text reply: a diagram, flowchart, architecture sketch, chart or small interactive widget, drawn as SVG or an HTML fragment. It appears in full under a collapsible "Made a visual" header and follows the reader's light or dark theme. Use it when a picture explains the answer better than prose; a long report with evidence belongs in html_render. Call it before writing your reply, and don't describe the visual in the reply. ${HTML_VISUAL_GUIDE}`,
  parameters: Schema.Struct({
    title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)).annotate({
      description:
        "Short snake_case name for this visual, specific enough to tell it apart from others in the thread (oauth_login_flow, not diagram).",
    }),
    widget_code: Schema.String.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(HTML_VISUAL_MAX_CODE_LENGTH),
    ).annotate({
      description:
        "SVG starting with <svg>, or an HTML fragment without DOCTYPE, html, head or body tags.",
    }),
  }),
  success: HtmlRenderSuccess,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    HtmlRender.HtmlRender,
  ],
})
  .annotate(Tool.Title, "Show visual")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true);

export const HtmlPreviewToolkit = Toolkit.make(HtmlPreviewTool);

export const HtmlRenderToolkit = Toolkit.make(HtmlRenderTool, ShowVisualTool);

export const HtmlToolkit = Toolkit.make(HtmlPreviewTool, HtmlRenderTool, ShowVisualTool);
