// Node 22, Chrome, ffmpeg (libx264), git and system zip/unzip.
// node apps/web/tests/shareBundles/run.mjs [absolute evidence directory]
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeStreamPromises from "node:stream/promises";
import * as NodeStream from "node:stream";
import * as NodeURL from "node:url";

const web = NodePath.resolve(import.meta.dirname, "../..");
const server = NodePath.resolve(web, "../server");
const requireServer = NodeModule.createRequire(NodePath.join(server, "package.json"));
const report = NodePath.resolve(
  process.argv[2] ?? NodePath.join(NodeOS.tmpdir(), "reports", "share-bundles-" + Date.now()),
);
if (process.argv[4] === "build") await buildUI(process.argv[3]);
else if (process.argv[4] !== "verify") {
  const scratch = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "course-proof-"));
  try {
    const child = NodeChildProcess.spawnSync(
      process.execPath,
      [
        "--experimental-strip-types",
        "--expose-gc",
        NodeURL.fileURLToPath(import.meta.url),
        report,
        scratch,
        "verify",
      ],
      {
        stdio: "inherit",
        env: {
          ...process.env,
          HOME: scratch,
          GIT_CONFIG_NOSYSTEM: "1",
          PWDEBUG: "0",
          PLAYWRIGHT_HTML_OPEN: "never",
        },
      },
    );
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } finally {
    await NodeFSP.rm(scratch, { recursive: true, force: true });
  }
} else {
  await NodeFSP.mkdir(report, { recursive: true });
  console.log("Evidence", report);
  await main(await NodeFSP.realpath(process.argv[3]));
}

async function hash(file) {
  const h = NodeCrypto.createHash("sha256");
  for await (const part of NodeFS.createReadStream(file)) h.update(part);
  return h.digest("hex");
}
async function measure(action) {
  global.gc();
  const baseline = process.memoryUsage.rss();
  let peak = baseline;
  const sample = () => {
    peak = Math.max(peak, process.memoryUsage.rss());
  };
  let samples = 0;
  const timer = setInterval(() => {
    samples++;
    sample();
  }, 5);
  try {
    await action();
    sample();
  } finally {
    clearInterval(timer);
  }
  const growth = peak - baseline;
  console.log({ baseline, peak, growth });
  return { baseline, peak, growth, samples };
}
async function verifyTree(dir, entries, extra = []) {
  const names = await NodeFSP.readdir(dir, { recursive: true, withFileTypes: true });
  const files = names
    .filter((e) => !e.isDirectory())
    .map((e) => NodePath.join(e.parentPath, e.name).slice(dir.length + 1));
  NodeAssert.deepEqual(files.sort(), [...entries.map((e) => e.path), ...extra].sort());
  for (const entry of entries)
    NodeAssert.equal(await hash(NodePath.join(dir, entry.path)), entry.sha256, entry.path);
}
function inspect(preview, originals, large) {
  const excluded = {
    "poll-responses.sheet.json": "form-responses",
    ...(large && {
      ".env": "secret-name",
      ".git": "version-control",
      "nested/.GIT": "version-control",
      alias: "link",
      outside: "link",
      hard: "hard-link",
      build: "rebuildable",
      "tracked.txt": "token",
      "late.txt": "token",
    }),
  };
  NodeAssert.deepEqual(
    preview.excluded.map((e) => [e.path, e.reason]).sort(),
    Object.entries(excluded).sort(),
  );
  NodeAssert.deepEqual(
    preview.findings.map((f) => [f.path, f.finding, f.included]).sort(),
    large
      ? [
          ["home.txt", "home-path", true],
          ["home.txt", "user-name", true],
          ["late.txt", "token", false],
          ["tracked.txt", "token", false],
        ]
      : [],
  );
  NodeAssert.deepEqual(preview.files.map((f) => f.path).sort(), [...originals].sort());
  for (const file of preview.files) {
    const expected = /\.(pdf|mp4|docx)$/.test(file.path)
      ? "not-checked-binary"
      : file.path.startsWith("zz")
        ? file.path < "zz31"
          ? "partly-checked"
          : "not-checked-budget"
        : "checked";
    NodeAssert.equal(file.scan, expected, file.path);
  }
  NodeAssert.deepEqual(
    preview.scan,
    large
      ? { checked: 48, partlyChecked: 31, notCheckedBinary: 8, notCheckedBudget: 2 }
      : { checked: 8, partlyChecked: 0, notCheckedBinary: 3, notCheckedBudget: 0 },
  );
  NodeAssert.deepEqual(preview.generated.map((e) => e.path).sort(), [
    "data.sheet.json.html",
    "index.html",
    "poll.form.json.html",
  ]);
}
async function main(scratch) {
  const E = await import(requireServer.resolve("effect/Effect"));
  const { generate, home, projectId } = await import(
    NodePath.join(server, "src/shareBundles/courseFixture.testkit.ts")
  );
  const { checkLinks } = await import("./linkCheck.mjs");
  const results = [];
  NodeChildProcess.execFileSync(
    process.execPath,
    [NodeURL.fileURLToPath(import.meta.url), report, scratch, "build"],
    {
      stdio: "inherit",
    },
  );
  const site = NodePath.join(scratch, "site");
  for (const large of [false, true]) {
    const title = large ? "course-large" : "course-small";
    const dir = NodePath.join(scratch, title),
      project = NodePath.join(dir, "source"),
      target = NodePath.join(dir, "recipient");
    for (const path of [project, target]) await NodeFSP.mkdir(path, { recursive: true });
    const originals = await generate(project, large, (tool, args, options) =>
      NodeChildProcess.execFileSync(tool, args, { ...options, env: { ...process.env, TZ: "UTC" } }),
    );
    if (!large)
      NodeAssert.equal(
        (await NodeFSP.readdir(project, { recursive: true, withFileTypes: true })).filter((x) =>
          x.isFile(),
        ).length,
        12,
      );
    const run = E.runPromise;
    await run(
      E.scoped(
        E.gen(function* () {
          const owner = yield* home(NodePath.join(dir, "owner-home"), project);
          const recipient = yield* home(NodePath.join(dir, "recipient-home"), target);
          yield* E.promise(async () => {
            const service = owner.service;
            const input = { projectId, title, items: [{ kind: "path", relativePath: "." }] };
            const preview = await run(service.preview(input));
            inspect(preview, originals, large);
            const bytes = preview.files.reduce((n, f) => n + f.size, 0);
            if (large) NodeAssert.equal(bytes, 300_000_000);
            const { manifest } = await run(service.freeze({ ...input, digest: preview.digest }));
            const { id, entries } = manifest;
            NodeAssert.equal(preview.count, entries.length);
            NodeAssert.equal(
              preview.totalBytes,
              entries.reduce((n, e) => n + e.size, 0),
            );
            NodeAssert.deepEqual(
              entries.map((e) => [e.path, e.size, e.role]).sort(),
              [
                ...preview.files.map((f) => [f.path, f.size, "original"]),
                ...preview.generated.map((f) => [f.path, f.size, f.role]),
              ].sort(),
            );
            const zip = NodePath.join(dir, "course.zip"),
              second = NodePath.join(dir, "second.zip");
            const write = (path) => run(service.exportZip({ id, path }));
            const memory = await measure(() => write(zip));
            await write(second);
            const digest = await hash(zip);
            NodeAssert.equal(await hash(second), digest);
            const unpacked = NodePath.join(dir, "unpacked");
            NodeChildProcess.execFileSync("unzip", ["-q", zip, "-d", unpacked]);
            NodeAssert.deepEqual(await NodeFSP.readdir(unpacked), [title]);
            const root = NodePath.join(unpacked, title);
            const signed = JSON.parse(
              await NodeFSP.readFile(NodePath.join(root, "persi-share.json"), "utf8"),
            );
            NodeAssert.deepEqual(signed.entries, entries);
            await verifyTree(root, entries, ["persi-share.json"]);
            for (const e of entries)
              if (e.role === "original")
                NodeAssert.equal(await hash(NodePath.join(project, e.path)), e.sha256);
            const links = await checkLinks(root, entries);
            NodeAssert.equal(links.chapters, large ? 40 : 1);
            const result = {
              title,
              bytes,
              totalBytes: preview.totalBytes,
              zipBytes: (await NodeFSP.stat(zip)).size,
              digest,
              entries: entries.length,
              originals: originals.length,
              scan: preview.scan,
              excluded: preview.excluded,
              findings: preview.findings,
              links,
              memory,
            };
            results.push(result);
            console.log(title, links);
            await NodeFSP.writeFile(
              NodePath.join(report, "results.json"),
              JSON.stringify(results, null, 2),
            );
            NodeAssert.equal((await run(recipient.service.list)).bundles.length, 0);
            await exercise({ recipient, run, zip, title, site, manifest, preview, result, dir });
            const copied = entries.filter((e) => ["original", "export"].includes(e.role));
            await verifyTree(NodePath.join(target, "Lessons"), copied);
            result.copied = copied.length;
            await NodeFSP.writeFile(
              NodePath.join(report, "results.json"),
              JSON.stringify(results, null, 2),
            );
          });
        }),
      ),
    );
  }
  const large = results.at(-1);
  for (const phase of ["memory", "download"]) {
    NodeAssert.ok(large[phase].samples > 0, "no RSS samples");
    NodeAssert.ok(large[phase].growth < 64 * 1024 ** 2, phase + " RSS growth >=64 MiB");
  }
  console.log("PASS both synthetic courses");
}

// Only bridge, session and navigation are adapters. Use the production dialogs,
// viewer, coordinator handoff and draft consumer with an allowlisted local RPC.
async function buildUI(scratch) {
  const { build } = await import("vite");
  const { default: react } = await import("@vitejs/plugin-react");
  const { default: tailwind } = await import("@tailwindcss/vite");
  const site = NodePath.join(scratch, "site"),
    mock = NodePath.join(scratch, "adapter.ts");
  await NodeFSP.symlink(
    NodePath.join(web, "node_modules"),
    NodePath.join(scratch, "node_modules"),
    "dir",
  );
  await NodeFSP.symlink(NodePath.join(web, "src"), NodePath.join(scratch, "src"), "dir");
  await NodeFSP.writeFile(
    NodePath.join(scratch, "index.html"),
    '<div id="root"></div><script type="module" src="/main.tsx"></script>',
  );
  await NodeFSP.writeFile(
    NodePath.join(scratch, "main.tsx"),
    `
 import {createRoot} from "react-dom/client";
 import {useState} from "react";
 import {ImportBundleDialog} from "./src/components/shareBundles/ImportBundleDialog";
 import {BundleViewer} from "./src/components/shareBundles/BundleViewer";
 import {TooltipProvider} from "./src/components/ui/tooltip";
 import {useProjectCoordinatorDraft} from "./src/studio/projectCoordinatorDraft";
 import "./src/index.css";
 window.desktopBridge={getPathForFile:file=>file.name==="course.zip"?window.chosen:null};
 function Receiver(){
 useProjectCoordinatorDraft("local","synthetic",text=>{window.draft=text});
 return null;
 }
 function App(){
 const [id,setId]=useState(null),[receiving,show]=useState(false);
 window.receive=()=>show(true);const [revision,reopen]=useState(0);window.reopen=()=>reopen(v=>v+1);
 return <TooltipProvider><main style={{display:"flex",height:"100vh",flexDirection:"column"}}>
 {receiving&&<Receiver/>}
 {id?<BundleViewer key={revision} environmentId="local" id={id}/>:<ImportBundleDialog environmentId="local" onImported={()=>{}} onView={setId}/>}
 </main></TooltipProvider>
 }
 createRoot(document.querySelector("#root")).render(<App/>);`,
  );
  await NodeFSP.writeFile(
    mock,
    `
import {useState,useEffect} from "react";
export const usePrimaryEnvironmentId=()=>"local",useEnvironmentScope=()=>true,useEnvironmentScopeAccess=()=>"granted",usePreparedConnection=()=>({_tag:"Some",value:session});
export const useProjects=()=>[{environmentId:"local",id:"synthetic",workspaceRoot:"/projects/workshop",title:"Training materials",workspaceSettings:{kind:"code"}}];
export const useComposerDraftStore={getState:()=>({getComposerDraft:()=>null,setPrompt:(id,prompt)=>{window.draft={id,prompt}}})};
export const useNewThreadHandler=()=>async ref=>{window.newRef=ref;return {draftId:"pending"}};
export const useAtomCommand=x=>x;
const rpc=name=>async({input})=>({_tag:"Success",value:await window.action(name,input)});
export const shareBundles={list:()=>["list",{}],get:({input})=>["get",input],open:rpc("open"),importZip:rpc("importZip"),addToProject:rpc("addToProject")};
export function useEnvironmentQuery([name,input]){
 const [data,setData]=useState(null);
 const refresh=()=>window.action(name,input).then(setData);
 useEffect(()=>{refresh()},[name,input.id]);
 return {data,refresh};
}
export const readProjects=useProjects,useServerConfigs=()=>new Map([["local",{scratchWorkspaceRoot:"/scratch"}]]);
export const useAtomValue=useServerConfigs,environmentServerConfigsAtom={},projectEnvironment={update:()=>{throw Error("unexpected update")}};
export const useLegacySidebarEnabled=()=>false,useClientSettings=()=>({sidebarProjectGroupingMode:"separate",sidebarProjectGroupingOverrides:{}});
export const useMachineNicknames=()=>()=>"Local",toastManager={add:()=>{}};
export const useRouter=()=>({navigate:async ({search})=>{window.checkout=search.checkout;window.navigations=(window.navigations??0)+1;window.receive()}});
export const composerDraftHasUserContent=()=>false;
const session={httpBaseUrl:location.origin};
export const useEnvironment=()=>({connection:{phase:"connected"}}),readPreparedConnection=()=>session,readEnvironmentScopeAccess=()=>"granted";
 `,
  );
  await build({
    root: scratch,
    configFile: false,
    logLevel: "error",
    resolve: { alias: { "~": NodePath.join(web, "src") } },
    plugins: [
      {
        name: "course-adapter",
        enforce: "pre",
        resolveId(id, importer) {
          if (!importer || id.startsWith("@specweave-studio")) return;
          if (
            importer.endsWith("useProjectCoordinatorHandoff.ts") &&
            /state\/|@effect|useSettings|machineNickname|ui\/toast|@tanstack/.test(id)
          )
            return mock;
          if (
            /(BundleViewer|ImportBundleDialog|AddToProjectDialog)\.tsx$/.test(importer) &&
            /state\/|studio\/shareBundles|composerDraftStore|useHandleNewThread|useSettings|@tanstack\/react-router/.test(
              id,
            )
          )
            return mock;
        },
      },
      react(),
      tailwind(),
    ],
    build: { target: "esnext", outDir: site },
  });
  return site;
}
async function exercise({ recipient, run, zip, title, site, manifest, preview, result, dir }) {
  const { chromium } = requireServer("playwright-core");
  const errors = [],
    opens = [],
    ranges = [],
    blocked = [];
  const http = NodeHttp.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, origin);
      if (url.pathname.startsWith("/api/share-bundles/view/")) {
        const response = await recipient.handler(new Request(url, { headers: req.headers }));
        if (response.status === 206) ranges.push(response.headers.get("content-range"));
        res.writeHead(response.status, Object.fromEntries(response.headers));
        if (!response.body) return res.end();
        await NodeStreamPromises.pipeline(NodeStream.Readable.fromWeb(response.body), res);
        return;
      }
      const name = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      if (!/^([\w.-]+\/)*[\w.-]+$/.test(name) || name.includes(".."))
        return res.writeHead(404).end();
      const type = name.endsWith(".js")
        ? "text/javascript"
        : name.endsWith(".css")
          ? "text/css"
          : "text/html";
      const body = await NodeFSP.readFile(NodePath.join(site, name));
      res.writeHead(200, { "content-type": type });
      res.end(body);
    } catch {
      if (!res.headersSent) res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => http.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + http.address().port;
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      ...(process.env.STUDIO_CHROME
        ? { executablePath: process.env.STUDIO_CHROME }
        : { channel: "chrome" }),
    });
    const page = await browser.newPage({ viewport: { width: 1160, height: 800 } });
    page.setDefaultTimeout(15000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route(/^https?:/, (route) => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      blocked.push(route.request().resourceType());
      return route.abort();
    });
    const service = recipient.service;
    await page.exposeBinding("action", async ({ frame }, method, input) => {
      NodeAssert.equal(frame, page.mainFrame());
      NodeAssert.ok(["get", "open", "importZip", "addToProject"].includes(method));
      if (method === "importZip") NodeAssert.equal(input.path, zip);
      else NodeAssert.equal(input.id, manifest.id);
      if (method === "open") {
        const { manifest: received, local } = await run(service.get(input));
        NodeAssert.equal(local.origin, "received");
        NodeAssert.deepEqual(received.entries, manifest.entries);
        const view = recipient.mintView(received, local.origin, input.runScripts, Date.now());
        opens.push(view);
        return view;
      }
      return run(service[method](input));
    });
    await page.goto(origin);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const shot = (name) =>
      page.screenshot({
        path: NodePath.join(report, title + "-" + name + ".png"),
        animations: "disabled",
      });
    await page.evaluate((path) => (window.chosen = path), zip);
    const pick = page.waitForEvent("filechooser");
    await button("Import zip").click();
    await (await pick).setFiles(zip);
    await page.getByText("Bundle imported").waitFor();
    await shot("import");
    await button("Open bundle").click();
    const wrapper = page.frameLocator("iframe").first(),
      content = wrapper.frameLocator("iframe");
    const select = (name) => wrapper.getByText(name, { exact: true }).click();
    await select("1.html");
    await content.getByText("Static quiz").waitFor();
    NodeAssert.equal(opens[0].scripts, false);
    await shot("static");
    await content.getByText("Next trail").click();
    await content
      .getByText("Trail map " + (title === "course-small" ? 1 : 2), { exact: true })
      .waitFor();
    await button("Run scripts").click();
    await select("1.html");
    await content.getByText("Which trail is shorter?").waitFor();
    const video = content.locator("video");
    await video.evaluate((v) => {
      v.currentTime = 2;
    });
    await content.locator("video").evaluate((v) => {
      if (v.error) throw Error("media error");
    });
    const clip = page.frames().find((f) => f.url().includes("/f/pages/"));
    await clip.waitForFunction(() => {
      const v = document.querySelector("video");
      return v && !v.seeking && v.currentTime >= 1.9 && v.videoWidth > 0;
    });
    NodeAssert.ok(ranges.length > 0, "Chrome never requested a media range");
    await shot("quiz");
    await content.getByText("Field guide").click();
    const pdfFrame =
      page.frames().find((f) => f.url().startsWith("chrome-extension:")) ??
      (await page.waitForEvent("framenavigated", (f) => f.url().startsWith("chrome-extension:")));
    await pdfFrame.locator("pdf-viewer").waitFor({ state: "attached" });
    // Chrome uses an out-of-process PDF viewer. A 200 alone does not prove it rendered.
    await pdfFrame.waitForFunction(() => {
      const viewer = document.querySelector("pdf-viewer");
      return (
        viewer?.loadState_ === "success" && viewer.documentDimensions?.pageDimensions.length === 1
      );
    });
    await shot("pdf");
    await select("map.svg");
    await content.getByText("Static map").waitFor();
    await page.evaluate(() => window.reopen());
    await button("Run scripts").waitFor();
    await select("1.html");
    await content.getByText("Static quiz").waitFor();
    NodeAssert.deepEqual(
      opens.map((v) => v.scripts),
      [false, true, false],
    );
    const base = origin + opens[0].relativeUrl;
    for (const file of ["quiz.js", "module.mjs"]) {
      const denied = await fetch(base + "f/" + file, { headers: { "sec-fetch-dest": "script" } });
      NodeAssert.equal(denied.status, 403);
      await denied.body?.cancel();
    }
    const withheld = preview.excluded.map((e) => e.path);
    if (title === "course-large")
      withheld.push(".git/config", "nested/.GIT/config", "build/output.txt", "outside.txt");
    for (const view of opens)
      for (const path of withheld) {
        const resp = await fetch(origin + view.relativeUrl + "f/" + path, {
          headers: { "sec-fetch-dest": "iframe" },
          redirect: "manual",
        });
        NodeAssert.equal(resp.status, 404, path);
        await resp.body?.cancel();
      }
    const range = await fetch(base + "f/clip1.mp4", {
      headers: { "sec-fetch-dest": "video", Range: "bytes=100-199" },
      redirect: "manual",
    });
    NodeAssert.equal(range.status, 206);
    NodeAssert.equal((await range.arrayBuffer()).byteLength, 100);
    const download = NodePath.join(dir, "download.zip");
    result.download = await measure(async () => {
      const resp = await fetch(base + "zip");
      NodeAssert.equal(resp.status, 200);
      await NodeStreamPromises.pipeline(
        NodeStream.Readable.fromWeb(resp.body),
        NodeFS.createWriteStream(download),
      );
    });
    NodeAssert.equal(await hash(download), result.digest);
    await button("Add to project").click();
    await page.locator("select").selectOption("synthetic");
    await page.getByLabel("New folder name").fill("Lessons");
    await button("Review files").click();
    await page.getByRole("dialog").getByRole("button", { name: "Add to project" }).waitFor();
    await shot("review");
    await page.getByRole("dialog").getByRole("button", { name: "Add to project" }).click();
    await button("Draft a request in the coordinator").waitFor();
    await shot("draft");
    await button("Draft a request in the coordinator").click();
    await page.waitForFunction(() => window.draft);
    const draft = await page.evaluate(() => [window.draft, window.checkout, window.navigations]);
    NodeAssert.ok(
      draft[0].includes(title) &&
        draft[0].includes("Lessons") &&
        draft[0].includes("Do not run scripts"),
    );
    NodeAssert.deepEqual(draft.slice(1), ["local:synthetic", 1]);
    NodeAssert.deepEqual(errors, []);
    NodeAssert.deepEqual(blocked, []);
    result.ui = {
      externalRequests: blocked.length,
      omissions404: withheld.length * opens.length,
      pdfPages: 1,
      seekSeconds: 2,
      svg: "static",
      opens: opens.map((o) => o.scripts),
      ranges: ranges.length,
      draft: "unsent",
      picker: "synthetic path bridge",
    };
  } finally {
    await browser?.close();
    http.closeAllConnections();
    http.close();
  }
}
