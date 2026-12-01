// Headless check of HTML file pages in the app's frame (1583): a private server built from this
// checkout serves a project's HTML report, minted as the viewer mints it, and the fixture frames
// it with the app's own BrowserDocumentFrame. Never opens a visible browser.
//
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/file-links/vite.config.ts
//   PROJECT_ROOT=<project folder> PAGE=<page path inside it> UI_EVIDENCE_DIR=<new dir> \
//     [CHROME=<Chrome binary; H.264 needs real Chrome>] node apps/web/tests/file-links/check.mjs
//
// PAGE's folder gets `links-check.html`, a page with one link of each kind, which is removed after.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import * as kit from "../design-workspace/live/kit.mjs";

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const site = NodePath.resolve(here, "../../../../.artifacts/file-links/site");
const projectRoot = process.env.PROJECT_ROOT;
const pagePath = NodePath.join(projectRoot, process.env.PAGE);
const out = process.env.UI_EVIDENCE_DIR;
kit.assert(projectRoot && process.env.PAGE && out, "set PROJECT_ROOT, PAGE and UI_EVIDENCE_DIR");
kit.assert(
  NodeFS.existsSync(NodePath.join(site, "index.html")),
  `build the fixture first: ${site}`,
);
NodeFS.mkdirSync(out, { recursive: true });

// kit.requireBuild also wants the app's web build; this check frames its own fixture instead.
if (!NodeFS.existsSync(kit.webIndex)) {
  NodeFS.mkdirSync(NodePath.dirname(kit.webIndex), { recursive: true });
  NodeFS.writeFileSync(kit.webIndex, "<!-- file-links check: the fixture serves the UI -->");
}

const linksPage = NodePath.join(NodePath.dirname(pagePath), "links-check.html");
NodeFS.writeFileSync(
  linksPage,
  `<!doctype html><meta charset=utf-8><body style="font:16px system-ui;padding:24px">
<h2>Links of each kind</h2>
<p><a id=inside href="../scripts/b1a/narration.md">narration.md (inside the reports tree)</a></p>
<p><a id=outside href="../../spec.md">spec.md (above the reports tree)</a></p>
<p><a id=web href="https://example.com/">example.com (a website)</a></p>
<p><a id=anchor href="#end">jump to the end (in-page)</a></p>
<p id=end>end</p>`,
);

const results = [];
const check = kit.checker(results);
const home = NodePath.join(NodePath.dirname(out), `server-home-${Date.now()}`);
const server = await kit.startServer({
  home,
  logFile: NodePath.join(out, "server.log"),
  label: "file-links check",
});
const static_ = NodeHttp.createServer((request, response) => {
  const url = new URL(request.url, "http://x");
  const file = NodePath.join(site, url.pathname === "/" ? "index.html" : url.pathname);
  if (!file.startsWith(site) || !NodeFS.existsSync(file)) {
    response.writeHead(404).end();
    return;
  }
  const type = file.endsWith(".js")
    ? "text/javascript"
    : file.endsWith(".css")
      ? "text/css"
      : "text/html";
  response.writeHead(200, { "Content-Type": type }).end(NodeFS.readFileSync(file));
});
await new Promise((done) => static_.listen(0, "127.0.0.1", done));
const fixtureOrigin = `http://127.0.0.1:${static_.address().port}`;
const browser = await (
  await kit.loadPlaywright()
).chromium.launch({
  headless: true,
  ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
});
const errors = [];
try {
  const projectId = "file-links";
  const threadId = "file-links-thread";
  await server.rpc("projects.mutate", {
    type: "project.create",
    commandId: `${projectId}-create`,
    projectId,
    title: "File links",
    workspaceRoot: projectRoot,
  });
  await server.rpc("orchestration.dispatchCommand", {
    type: "thread.create",
    commandId: `${threadId}-create`,
    threadId,
    projectId,
    title: "File links",
    createdBy: "user",
    creationSource: "web",
    modelSelection: { instanceId: "codex", model: "gpt-6.1-sol" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
  });
  // The viewer opens a page inside the project as a workspace file (FilePreviewPanel, ThreadArtifacts).
  const mint = async (path) =>
    (await server.rpc("assets.createUrl", { resource: { _tag: "workspace-file", threadId, path } }))
      .relativeUrl;
  const page = await browser.newPage({ viewport: { width: 1280, height: 980 } });
  kit.watchErrors(page, "fixture", errors);
  const open = async (path) => {
    const src = `${server.origin}${await mint(path)}`;
    const query = new URLSearchParams({ src, path, cwd: projectRoot });
    await page.goto(`${fixtureOrigin}/?${query}`);
    try {
      return await kit.waitFor(
        () => page.frames().find((frame) => frame.url().includes("studio-frame=page")),
        15000,
        "the locked page",
      );
    } catch (error) {
      await page.screenshot({ path: NodePath.join(out, "no-locked-page.png") });
      throw new Error(
        `${error.message}; frames: ${page
          .frames()
          .map((frame) => frame.url())
          .join(" | ")}; errors: ${errors.join(" | ")}`,
      );
    }
  };

  const gallery = await open(pagePath);
  await check("gallery media loads and plays", async () => {
    await gallery.waitForLoadState("load");
    const media = await gallery.evaluate(async () => {
      const videos = [...document.querySelectorAll("video")];
      await Promise.all(
        videos.map(
          (video) =>
            new Promise((done) => {
              if (video.readyState >= 1) return done();
              video.addEventListener("loadedmetadata", done, { once: true });
              video.addEventListener("error", done, { once: true });
              setTimeout(done, 8000);
            }),
        ),
      );
      const first = videos[0];
      first.muted = true;
      await first.play();
      await new Promise((done) => setTimeout(done, 1500));
      const images = [...document.querySelectorAll("img")];
      return {
        videos: videos.length,
        videosWithMetadata: videos.filter((video) => video.readyState >= 1).length,
        firstVideoTime: first.currentTime,
        images: images.length,
        imagesLoaded: images.filter((image) => image.complete && image.naturalWidth > 0).length,
        unsignedParentReferences:
          document.documentElement.outerHTML.match(/(?:src|poster)=["']\.\.\//g)?.length ?? 0,
      };
    });
    kit.assert(
      media.videos > 0 && media.videosWithMetadata === media.videos,
      JSON.stringify(media),
    );
    kit.assert(media.firstVideoTime > 0.5, `the first clip did not play: ${JSON.stringify(media)}`);
    kit.assert(media.images === media.imagesLoaded, `broken images: ${JSON.stringify(media)}`);
    kit.assert(media.unsignedParentReferences === 0, JSON.stringify(media));
    await page.screenshot({ path: NodePath.join(out, "1-gallery-plays.png") });
    return media;
  });

  await check("a script link opens in the viewer", async () => {
    await gallery.click("a[href$='edl.json'] >> nth=0");
    const opened = await kit.waitFor(
      () => page.evaluate(() => window.__opened?.at(-1)?.path ?? null),
      5000,
      "a viewer open",
    );
    kit.assert(opened.endsWith("/reports/scripts/b1a/edl.json"), opened);
    await page.locator("[data-testid=opened]").scrollIntoViewIfNeeded();
    await page.screenshot({ path: NodePath.join(out, "2-script-link-opened.png") });
    return { opened };
  });

  const links = await open(linksPage);
  await check("each kind of link does the right thing", async () => {
    const popup = [];
    page.context().on("page", (opened) => popup.push(opened.url()));
    await links.click("#inside");
    await kit.sleep(500);
    const inside = await page.evaluate(() => window.__opened?.at(-1)?.path ?? null);
    kit.assert(inside?.endsWith("/reports/scripts/b1a/narration.md"), `inside: ${inside}`);
    await kit.sleep(500);
    await links.click("#outside");
    await page.getByText("Not opened: the link leads outside this page's folder").waitFor({
      timeout: 5000,
    });
    const count = await page.evaluate(() => window.__opened?.length ?? 0);
    kit.assert(count === 1, `the outside link opened something: ${count}`);
    await kit.sleep(500);
    await links.click("#web");
    await kit.waitFor(() => popup.length > 0, 5000, "the website to open");
    await kit.sleep(300);
    await links.click("#anchor");
    await kit.sleep(300);
    const hash = await links.evaluate(() => location.hash);
    kit.assert(hash === "#end", `the in-page link did not scroll: ${hash}`);
    await page.screenshot({ path: NodePath.join(out, "3-links-of-each-kind.png") });
    return { inside, web: popup[0] };
  });
} finally {
  await browser.close();
  static_.close();
  results.push({ name: "server stopped", ok: true, detail: await server.stop() });
  NodeFS.rmSync(linksPage, { force: true });
  NodeFS.writeFileSync(
    NodePath.join(out, "receipt.json"),
    JSON.stringify({ head: kit.gitHead(), results, errors }, null, 2),
  );
}
const failed = results.filter((result) => !result.ok);
console.log(
  failed.length === 0 ? "file-links: all checks passed" : `file-links: ${failed.length} failed`,
);
process.exit(failed.length === 0 ? 0 : 1);
