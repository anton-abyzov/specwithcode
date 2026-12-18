import * as NodeZlib from "node:zlib";
// Node 22.20, installed workspace dependencies, Chrome with PDF support, openssl,
// ffmpeg (libx264), zip and git. No account or external service. STUDIO_CHROME
// selects a local browser. Optional first argument is the evidence directory.
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import * as NodeHttp2 from "node:http2";
import * as NodeCrypto from "node:crypto";
import * as NodeModule from "node:module";
import * as NodeChildProcess from "node:child_process";
import * as NodeURL from "node:url";
import * as NodeTimersPromises from "node:timers/promises";

const web = NodePath.resolve(import.meta.dirname, "../.."),
  server = NodePath.resolve(web, "../server");
const req = NodeModule.createRequire(NodePath.join(server, "package.json"));
const load = (name) => import(NodePath.join(server, "src", name + ".ts"));
const dep = (name) => import(req.resolve(name));
const report = NodePath.resolve(
  process.argv[2] ?? NodePath.join(NodeOS.tmpdir(), "reports", "links-" + Date.now()),
);
const loop = "127.0.0.1",
  host = "sender.example.test",
  origin = "https://" + host;
const MiB = 1024 ** 2;
const results = {};
let stage = "setup";
async function note(name, data) {
  stage = name;
  if (data !== undefined) results[name] = data;
  console.log(name, data ?? "");
  await NodeFSP.writeFile(NodePath.join(report, "results.json"), JSON.stringify(results, null, 2));
}
const shot = (page, name) =>
  page.screenshot({ path: NodePath.join(report, name + ".png"), animations: "disabled" });
const check = async (test, timeout = 10000) => {
  const until = performance.now() + timeout;
  while (!(await test())) {
    NodeAssert.ok(performance.now() < until, "condition timed out");
    await NodeTimersPromises.setTimeout(20);
  }
};
const exec = (cmd, args, opts) =>
  NodeChildProcess.execFileSync(cmd, args, {
    ...opts,
    env: { ...process.env, TZ: "UTC" },
    stdio: "pipe",
  });
const scratch = process.argv[3];
if (!scratch) {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "persi-links-"));
  try {
    const child = NodeChildProcess.spawnSync(
      process.execPath,
      [
        "--experimental-strip-types",
        "--expose-gc",
        NodeURL.fileURLToPath(import.meta.url),
        report,
        dir,
      ],
      {
        stdio: "inherit",
        env: {
          PATH: process.env.PATH,
          HOME: dir,
          GIT_CONFIG_NOSYSTEM: "1",
          PWDEBUG: "0",
          STUDIO_CHROME: process.env.STUDIO_CHROME,
          LANG: "C.UTF-8",
        },
      },
    );
    process.exitCode = child.status ?? 1;
  } finally {
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
} else {
  await NodeFSP.mkdir(report, { recursive: true });
  try {
    await main();
  } catch (error) {
    // Browser errors can include URLs and form fields. Never dump the request.
    const safe = String(error.stack ?? error)
      .replace(/\/s\/[^\s"']+/g, "/s/[redacted]")
      .replace(/\b[0-9a-f]{32,}\b/g, "[redacted]")
      .replace(/.*(?:fill\(|passcode[=:]|cookie[=:]).*/gi, "[redacted]");
    console.error("Failed at", stage, safe.slice(0, 1500));
    process.exitCode = 1;
  }
}
async function main() {
  const E = await dep("effect/Effect"),
    Streams = await dep("effect/Stream"),
    L = await dep("effect/Layer"),
    C = await dep("effect/Context"),
    O = await dep("effect/Option");
  const { HttpRouter, HttpServerRequest } = await dep("effect/http"),
    { SqlClient } = await dep("effect/sql/SqlClient");
  const services = await dep("@effect/platform-node/NodeServices"),
    platform = await dep("@effect/platform-node/NodeHttpPlatform");
  const kit = await load("shareBundles/courseFixture.testkit");
  const config = await load("config"),
    settings = await load("serverSettings"),
    secrets = await load("auth/ServerSecretStore"),
    db = await import("@specweave-studio/shared/nodeSqliteClient"),
    migrate = (await load("persistence/Migrations")).runMigrations({});
  const storeModule = await load("shareBundles/BundleStore");
  const { BundleService } = await load("shareBundles/BundleService"),
    { makeRoutes } = await load("shareBundles/ShareLinkHttp"),
    { makeGrants } = await load("shareBundles/Grants");
  const { linkSigner } = await load("shareBundles/linkSigning"),
    { matchesPasscode } = await load("shareBundles/passcode");
  const ownerDir = NodePath.join(scratch, "owner"),
    receiverDir = NodePath.join(scratch, "recipient"),
    project = NodePath.join(scratch, "project");
  for (const dir of [ownerDir, receiverDir, project, NodePath.join(scratch, "incoming")])
    await NodeFSP.mkdir(dir);
  await note("Building isolated components");
  await buildUI();
  for (const name of ["course-small", "course-large"]) {
    const dir = NodePath.join(project, name);
    await NodeFSP.mkdir(dir);
    await kit.generate(dir, name === "course-large", exec);
  }
  const run = E.runPromise;
  const { Clock: clockTag } = await dep("effect/Clock");
  const state = { run, E, offset: 0, compare: null, stats: null };
  await run(
    E.scoped(
      E.gen(function* () {
        const owner = yield* kit.home(ownerDir, project);
        const recipient = yield* kit.home(receiverDir, receiverDir);
        const memory = yield* L.build(db.layer({ filename: ":memory:" }));
        yield* migrate.pipe(E.provide(memory));
        const layer = settings.layer.pipe(
          L.provideMerge(secrets.layer),
          L.provideMerge(L.succeed(SqlClient, C.get(memory, SqlClient))),
          L.provideMerge(config.layerTest(project, ownerDir)),
          L.provideMerge(services.layer),
        );
        const ctx = yield* L.build(layer);
        const sql = C.get(ctx, SqlClient),
          saved = C.get(ctx, settings.ServerSettingsService),
          secretStore = C.get(ctx, secrets.ServerSecretStore);
        const store = yield* storeModule
          .make({ maxBundles: 500, maxStoreBytes: 20 * 1024 ** 3 })
          .pipe(E.provide(ctx));
        const recipientStore = yield* storeModule
          .make({ maxBundles: 500, maxStoreBytes: 20 * 1024 ** 3 })
          .pipe(E.provide(config.layerTest(receiverDir, receiverDir)), E.provide(services.layer));
        const gate = saved.shareStreamGate;
        const enabled = settings.webLinksEnabled(saved, sql);
        const signer = linkSigner(NodeCrypto.randomBytes(32));
        // Only the Connect lookup is synthetic. Use the real setting, receipt,
        // signing, grant validator, shared stream gate and access tables.
        const sharing = makeGrants(sql, store, {
          gate,
          origin: E.map(enabled, (on) => (on ? origin : null)),
          signer: E.succeed(signer),
        });
        const transfer = gate.transfer;
        gate.transfer = (...args) => {
          const stats = state.stats,
            size = args[5],
            begin = performance.now();
          if (!stats || args[4] !== "file" || !size) return transfer(...args);
          return E.tap(transfer(...args), (lease) =>
            E.gen(function* () {
              const row = {
                size,
                occupied: gate.occupied,
                waiting: gate.waiting,
                waitMs: Math.round(performance.now() - begin),
                admitted: !!lease,
              };
              stats.rows.push(row);
              if (!lease) return;
              const start = performance.now();
              // Observe handoff to the HTTP writer. Chrome and HTTP/2 can
              // buffer more than the browser delivers before cancellation.
              const wrap = lease.wrap;
              row.sent = 0;
              lease.wrap = (body) =>
                Streams.tap(wrap(body), (chunk) =>
                  E.suspend(() => {
                    row.sent += chunk.byteLength;
                    // In the single-response probe simulate the HTTP writer
                    // blocked on its second write until Chrome disconnects.
                    // All gallery probes use the normal writer unchanged.
                    return stats.blockSecond && row.sent > chunk.byteLength ? E.never : E.void;
                  }),
                );
              stats.concurrent = Math.max(stats.concurrent, ++stats.active);
              yield* E.addFinalizer(() =>
                E.sync(() => {
                  stats.active--;
                  row.heldMs = Math.round(performance.now() - start);
                }),
              );
            }),
          );
        };
        const clock = yield* clockTag;
        const routes = L.mergeAll(
          makeRoutes(async (...args) => {
            if (state.compare) await state.compare();
            return matchesPasscode(...args);
          }),
          HttpRouter.middleware(
            (app) =>
              E.flatMap(HttpServerRequest.HttpServerRequest, (r) =>
                app.pipe(
                  E.provideService(
                    HttpServerRequest.HttpServerRequest,
                    r.modify({ remoteAddress: O.some(loop) }),
                  ),
                  E.provideService(clockTag, {
                    __proto__: clock,
                    currentTimeMillis: E.sync(() => Date.now() + state.offset),
                    currentTimeMillisUnsafe: () => Date.now() + state.offset,
                  }),
                ),
              ),
            { global: true },
          ),
        ).pipe(
          L.provide(
            L.mergeAll(
              L.succeed(config.ServerConfig, C.get(ctx, config.ServerConfig)),
              L.succeed(storeModule.BundleStore, store),
              L.mock(BundleService)({ sharing }),
              L.succeed(SqlClient, sql),
              L.succeed(secrets.ServerSecretStore, secretStore),
            ),
          ),
          L.provideMerge(platform.layer),
          L.provide(services.layer),
        );
        const { handler, dispose } = HttpRouter.toWebHandler(routes, { disableLogger: true });
        yield* E.addFinalizer(() => E.promise(dispose));
        Object.assign(state, {
          recipientSharing: makeGrants(sql, recipientStore, {
            gate,
            origin: E.succeed(origin),
            signer: E.succeed(signer),
          }),
          clock,
          clockTag,
          sql,
          store,
          sharing,
          owner: owner.service,
          recipient: recipient.service,
          gate,
          handler,
          enabled,
          project,
          toggle: (value) =>
            run(
              saved
                .updateSettings({ shareWebLinks: value })
                .pipe(E.provideService(settings.WebLinksPerson, true), E.provide(ctx)),
            ),
          freeze: async (title, replaces) => {
            const input = {
              projectId: kit.projectId,
              title,
              items: [{ kind: "path", relativePath: title + "/source" }],
            };
            const preview = await run(owner.service.preview(input));
            const { manifest } = await run(
              owner.service.freeze({ ...input, digest: preview.digest, replaces }),
            );
            await run(sharing.audit("made", manifest.id));
            return manifest;
          },
        });
        yield* E.promise(() => exercise(state));
      }),
    ),
  );
}

// Use the production panels. Replace only the desktop/atom transport, machine
// presentation and navigation. The bridge is installed only on the UI pages.
async function buildUI() {
  const { build } = await import("vite"),
    { default: react } = await import("@vitejs/plugin-react"),
    { default: tailwind } = await import("@tailwindcss/vite");
  const adapter = NodePath.join(scratch, "adapter.ts");
  await NodeFSP.symlink(
    NodePath.join(web, "node_modules"),
    NodePath.join(scratch, "node_modules"),
    "dir",
  );
  await NodeFSP.symlink(NodePath.join(web, "src"), NodePath.join(scratch, "src"), "dir");
  await NodeFSP.writeFile(
    NodePath.join(scratch, "index.html"),
    '<main id="app" style="max-width:940px;margin:auto;padding:32px"></main><script type="module" src="/main.tsx"></script>',
  );
  await NodeFSP.writeFile(
    NodePath.join(scratch, "main.tsx"),
    `
 import "./src/index.css";
 import {createRoot} from "react-dom/client";
 import {SharingSettings} from "./src/components/shareBundles/SharingSettings";
 window.desktopBridge={getPathForFile:()=>""};
 Object.defineProperty(navigator,"clipboard",{value:{writeText:v=>window.copyInMemory(v)}});
 createRoot(document.getElementById("app")).render(<SharingSettings/>);
 `,
  );
  await NodeFSP.writeFile(
    adapter,
    `
 import {useState,useEffect,useCallback} from "react";
 const environmentId="fixture";
 export const connectionAtomRuntime={},serverEnvironment={updateSettings:"toggle"},shareBundles={list:()=>["list"],delete:"delete"};
 export const createEnvironmentRpcCommand=(_,opts)=>opts.label,createEnvironmentGuardedRpcQueryAtomFamily=(_,opts)=>({input})=>[opts.label,input];
 export const squashAtomCommandFailure=r=>r.error,isAtomCommandInterrupted=()=>false;
 async function send(tag,{input}){
 const r=await window.rpc(tag,input);
 if(tag==="toggle")window.dispatchEvent(new Event("saved"));
 return r;
 }
 export const useAtomCommand=tag=>value=>send(tag,value),runAtomCommand=(_,tag,value)=>send(tag,value);
 export const usePrimaryCloudLinkState=()=>({target:{environmentId},data:{linked:true,managedTunnelActive:true}});
 export const usePrimaryEnvironmentId=()=>environmentId,useEnvironmentScope=()=>true,useEnvironmentScopeAccess=()=>"granted",useProjects=()=>[],useNavigate=()=>()=>{};
 export const useSettingsScope=()=>({environment:{environmentId}}),IntegrationsMachineState=({children})=>children, IntegrationsTabPanel=IntegrationsMachineState;
 export const formatLibrarySize=n=>n>=1048576?Math.round(n/1048576)+" MB":n+" bytes";
 export function useEnvironment(){
 const [settings,set]=useState({shareWebLinks:false});
 useEffect(()=>{const load=()=>window.rpc("settings").then(r=>set(r.value));load();window.addEventListener("saved",load);return()=>window.removeEventListener("saved",load)},[]);
 return {connection:{phase:"connected"},serverConfig:{settings}};
 }
 export function useEnvironmentQuery(query){
 const key=JSON.stringify(query),[data,set]=useState();
 const refresh=useCallback(()=>{const [tag,input]=JSON.parse(key);window.rpc(tag,input).then(r=>set(r.value))},[key]);
 useEffect(refresh,[refresh]);
 return {data,refresh};
 }
 `,
  );
  await build({
    root: scratch,
    configFile: false,
    logLevel: "error",
    resolve: { dedupe: ["react", "react-dom"], alias: { "~": NodePath.join(web, "src") } },
    plugins: [
      {
        name: "link-transport",
        enforce: "pre",
        resolveId(id, from) {
          if (
            from?.includes("/components/shareBundles/") &&
            /state\/|connection\/runtime|\/studio\/|cloud\/primaryCloudLinkState|SettingsScopeContext|IntegrationsTabStrip|@tanstack\/react-router/.test(
              id,
            )
          )
            return adapter;
        },
      },
      react(),
      tailwind(),
    ],
    build: { outDir: "site", target: "esnext", minify: false },
  });
}
async function listen(server) {
  await new Promise((ok, fail) => server.once("error", fail).listen(0, loop, ok));
  return server.address().port;
}
async function exercise(s) {
  const { run } = s;
  const small = await s.freeze("course-small"),
    large = await s.freeze("course-large");
  await note(
    "Signed courses",
    [small, large].map((m) => ({
      title: m.title,
      count: m.entries.length,
      bytes: m.entries.reduce((a, e) => a + e.size, 0),
      page: m.entries.find((e) => e.path.endsWith("pages/1.html"))?.path,
    })),
  );
  Object.assign(s, {
    small,
    large,
    seen: [],
    grants: [],
    sessions: new Set(),
    visitor: "192.0.2.10",
  });
  const cert = NodePath.join(scratch, "cert.pem"),
    key = NodePath.join(scratch, "key.pem");
  exec("openssl", [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "1",
    "-subj",
    "/CN=" + host,
    "-addext",
    "subjectAltName=DNS:" + host,
    "-keyout",
    key,
    "-out",
    cert,
  ]);
  s.ca = await NodeFSP.readFile(cert);
  const edge = NodeHttp2.createSecureServer(
    { allowHTTP1: true, cert: s.ca, key: await NodeFSP.readFile(key) },
    (request, response) => {
      void forward(s, request, response).catch(() => response.destroy());
    },
  );
  edge.on("session", (session) => {
    s.sessions.add(session);
    session.once("close", () => s.sessions.delete(session));
    session.on("error", () => {});
  });
  const local = NodeHttp.createServer(async (req, res) => {
    const path = req.url.split("?")[0];
    if (path === "/blank") {
      res.setHeader("content-type", "text/html");
      res.end("<title>External origin</title>");
      return;
    }
    if (path !== "/" && !/^\/assets\/[\w.-]+$/.test(path)) {
      if (path === "/sink") s.sinkHits++;
      res.writeHead(404).end();
      return;
    }
    const file = NodePath.join(scratch, "site", path === "/" ? "index.html" : path);
    try {
      const bytes = await NodeFSP.readFile(file);
      res.setHeader(
        "content-type",
        path.endsWith(".js")
          ? "application/javascript"
          : path.endsWith(".css")
            ? "text/css"
            : "text/html",
      );
      res.end(bytes);
    } catch {
      res.writeHead(404).end();
    }
  });
  s.sinkHits = 0;
  let browser;
  try {
    s.port = await listen(edge);
    s.site = "http://" + loop + ":" + (await listen(local));
    const { chromium } = req("playwright-core");
    browser = await chromium.launch({
      headless: true,
      ...(process.env.STUDIO_CHROME
        ? { executablePath: process.env.STUDIO_CHROME }
        : { channel: "chrome" }),
      args: [
        "--no-proxy-server",
        "--disable-background-networking",
        "--disable-component-update",
        "--host-resolver-rules=MAP " +
          host +
          " " +
          loop +
          ":" +
          s.port +
          ", MAP * ~NOTFOUND, EXCLUDE " +
          loop,
      ],
    });
    s.browser = browser;
    await note("Chrome", browser.version());
    s.ownerPage = await ui(s, false);
    NodeAssert.equal(await run(s.enabled), false);
    const unknown = origin + "/s/" + "0".repeat(32) + "." + "0".repeat(64) + "/";
    NodeAssert.equal((await probe(s, unknown)).status, 404);
    const toggle = s.ownerPage.getByRole("switch");
    await toggle.click();
    await note("Toggle clicked");
    await check(() => run(s.enabled));
    await shot(s.ownerPage, "enabled");
    NodeAssert.equal((await probe(s, unknown)).status, 404);
    await note("Unknown link", { off: 404, on: 404 });
    await create(s, "Private link", "course-large", true);
    s.private = s.grants.at(-1);
    await create(s, "Public link", "course-small", false);
    s.view = s.grants.at(-1);
    await note("Created in UI", {
      privateCopy: !!s.private.passcode,
      publicView: !s.view.passcode,
    });
    await scenarios(s);
  } finally {
    await browser?.close();
    for (const session of s.sessions) session.destroy();
    for (const server of [edge, local]) {
      server.close();
      server.closeAllConnections?.();
    }
  }
}
async function forward(s, request, res) {
  const url = request.url;
  const headers = new Headers({
    host,
    "cf-connecting-ip": request.headers["x-fixture-recipient"] ?? s.visitor,
    "x-forwarded-proto": "https",
  });
  for (const name of [
    "range",
    "if-range",
    "cookie",
    "content-type",
    "content-length",
    "sec-fetch-dest",
    "origin",
  ]) {
    if (request.headers[name]) headers.set(name, request.headers[name]);
  }
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const controller = new AbortController();
  let reader;
  res.on("error", () => {});
  res.once("close", () => {
    if (!res.writableEnded) {
      controller.abort();
      void reader?.cancel().catch(() => {});
    }
  });
  const response = await s.handler(
    new Request(origin + url, {
      method: request.method,
      headers,
      signal: controller.signal,
      ...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
    }),
  );
  const event = {
    method: request.method,
    resource: url.replace(/^\/s\/[^/]+\/(u\/[^/]+\/)?/, "/").split("?")[0],
    status: response.status,
    bytes: 0,
    range: headers.get("range"),
    retry: response.headers.get("retry-after"),
  };
  s.seen.push(event);
  const out = Object.fromEntries(response.headers);
  delete out["transfer-encoding"];
  delete out.connection;
  res.writeHead(response.status, out);
  if (!response.body) return res.end();
  reader = response.body.getReader();
  try {
    while (!res.destroyed) {
      const { done, value } = await reader.read();
      if (done) {
        res.end();
        break;
      }
      if (s.pace && event.resource.endsWith(".png")) await s.pace(value.length);
      if (res.destroyed) break;
      event.bytes += value.length;
      if (!res.write(value))
        await new Promise((resolve) => {
          const release = () => {
            res.off("drain", release);
            res.off("close", release);
            resolve();
          };
          res.once("drain", release);
          res.once("close", release);
        });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
function dial(s, path, headers = {}, method = "GET", onResponse) {
  return NodeHttps.request(
    {
      hostname: loop,
      port: s.port,
      servername: host,
      ca: s.ca,
      agent: false,
      path,
      headers: { host, ...headers },
      method,
    },
    onResponse,
  );
}
function probe(s, url, headers = {}, method = "GET", body) {
  NodeAssert.equal(new URL(url).origin, origin);
  return new Promise((ok, fail) => {
    const r = dial(s, new URL(url).pathname, headers, method, (res) => {
      let bytes = 0;
      res.on("data", (part) => {
        bytes += part.length;
      });
      res.on("error", fail);
      res.on("end", () => ok({ status: res.statusCode, bytes, headers: res.headers }));
    });
    r.on("error", fail);
    r.end(body);
  });
}
function button(page, name) {
  return page.getByRole("button", { name, exact: true });
}
async function newPage(s) {
  const page = await s.browser.newPage({
    viewport: { width: 1170, height: 820 },
    ignoreHTTPSErrors: true,
  });
  page.setDefaultTimeout(12000);
  page.on("pageerror", (e) =>
    console.warn("Page error", e.name, e.message.replace(/https?:[^ ]+/g, "[url]").slice(0, 115)),
  );
  return page;
}
async function ui(s, recipient) {
  const page = await newPage(s);
  const service = recipient ? s.recipient : s.owner;
  await page.exposeFunction("copyInMemory", (value) => {
    s.copied = value;
  });
  await page.exposeFunction("rpc", async (tag, input) => {
    const { run, sharing } = s;
    try {
      const execute = async () => {
        switch (tag) {
          case "list":
            return run(service.list);
          case "settings":
            return { shareWebLinks: !recipient && (await run(s.enabled)) };
          case "toggle":
            NodeAssert.ok(!recipient);
            await s.toggle(input.patch.shareWebLinks);
            return { shareWebLinks: await run(s.enabled) };
          case "share:grants":
            return recipient ? { grants: [] } : run(sharing.grants());
          case "share:events":
            return run(sharing.events(input));
          case "share:grant": {
            NodeAssert.ok(!recipient);
            const issued = await run(sharing.grant(input));
            s.grants.push(issued);
            return issued;
          }
          case "share:revoke":
            NodeAssert.ok(!recipient);
            return run(sharing.revoke(input.grantId));
          case "share:receiveLink":
            NodeAssert.ok(recipient);
            return receive(s, input);
          default:
            throw new Error("unexpected UI action");
        }
      };
      return { _tag: "Success", value: await execute() };
    } catch (e) {
      return {
        _tag: "Failure",
        error: { code: e.code, message: e._tag === "ShareBundleError" ? e.message : "Failed" },
      };
    }
  });
  await page.goto(s.site);
  await page.getByText("Web links", { exact: true }).waitFor();
  return page;
}
async function create(s, channel, title, copy) {
  const page = s.ownerPage,
    row = page.locator("li").filter({ has: page.getByText(title, { exact: true }) });
  await button(row, channel).click();
  const dialog = page.getByRole("dialog");
  if (copy) await dialog.locator("select").first().selectOption("copy");
  if (channel === "Public link") {
    NodeAssert.ok(await button(dialog, "Create link").isDisabled());
    await dialog.locator("input").fill(title);
  }
  await shot(page, copy ? "private-confirm" : "public-confirm");
  await button(dialog, "Create link").click();
  await button(page, "Copy link").waitFor();
  const issued = s.grants.at(-1);
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);
  await dialog.getByText("Link created").waitFor();
  for (const [label, expected] of [
    ["Copy link", issued.url],
    ["Copy passcode", issued.passcode],
  ]) {
    if (!expected) continue;
    const field = dialog.getByRole("textbox", {
      name: label === "Copy link" ? "Share link" : "Passcode",
      exact: true,
    });
    NodeAssert.ok(
      await field.evaluate(
        (element, value) => element.readOnly && element.value === value,
        expected,
      ),
      "missing selectable receipt",
    );
    await button(page, label).click();
    await check(() => s.copied === expected);
    s.copied = null;
  }
  if (issued.passcode)
    await page.screenshot({
      path: NodePath.join(report, "one-time.png"),
      mask: [dialog.locator("textarea")],
      animations: "disabled",
    });
  await button(dialog, "Close").first().click();
  await dialog.waitFor({ state: "hidden" });
  NodeAssert.equal(await button(page, "Copy passcode").count(), 0);
}
async function scenarios(s) {
  const page = await newPage(s);
  const initial = await page.goto(s.private.url);
  NodeAssert.equal(initial.status(), 200);
  await shot(page, "unlock");
  await page.locator("input").fill(s.private.passcode);
  await button(page, "Open bundle").click();
  await page.locator("iframe").waitFor();
  NodeAssert.ok(page.url() === s.private.url);
  await note("Unlocked");
  await viewer(s, page, true);
  const other = await newPage(s);
  await other.goto(s.view.url);
  await viewer(s, other, false);
  await isolation(s);
  await slotChecks(s);
  await deleteRace(s);
  s.receiver = await ui(s, true);
  await receiveTests(s);
  await locks(s);
  await measurements(s);
  await stops(s);
  await NodeFSP.writeFile(NodePath.join(report, "requests.json"), JSON.stringify(s.seen, null, 2));
  await note("Complete", true);
}

function target(m) {
  return { bundleId: m.id, rootHash: m.rootHash, confirmedTitle: m.title };
}
function issue(s, m, permission = "copy", channel = "public-link") {
  return s.run(s.sharing.grant({ ...target(m), permission, channel }));
}
// Hold real gate leases without moving data. The wrapper still traverses
// the HTTP router, even with both pools full. No browser timing sets the order.
async function slotChecks(s) {
  const { gate, run, E } = s;
  const Scope = await dep("effect/Scope"),
    Exit = await dep("effect/Exit");
  const first = await issue(s, s.small),
    second = await issue(s, s.small);
  const scopes = new Set(),
    order = [],
    pending = [];
  // Observe rejections immediately, even if an earlier assertion fails.
  // The original promise still throws when its admission is awaited.
  function queue(...args) {
    const job = hold(...args);
    pending.push(job);
    void job.catch(() => {});
    return job;
  }
  async function hold({ grant }, visitor, size, label) {
    const scope = Scope.makeUnsafe();
    scopes.add(scope);
    const lease = await run(
      E.gen(function* () {
        const ticket = yield* gate.register(grant.grantId);
        return yield* gate.transfer(
          ticket,
          grant,
          s.sharing.access,
          () => visitor.toString(16).padStart(16, "0"),
          "file",
          size,
          E.succeed(true),
        );
      }).pipe(Scope.provide(scope)),
    );
    NodeAssert.ok(lease, "expected admission");
    if (label) order.push(label);
    return async () => {
      await run(Scope.close(scope, Exit.void));
      scopes.delete(scope);
    };
  }
  try {
    await check(() => !gate.occupied && !gate.smallOccupied && !gate.waiting);
    const releaseSmall = await hold(first, 0, MiB);
    for (let i = 1; i < 128; i++) await hold(first, i % 4, MiB);
    const smallPerGrant = gate.smallOccupied;
    NodeAssert.equal(smallPerGrant, 128);
    const overflow = queue(first, 4, MiB);
    await check(() => gate.waiting === 1);
    for (let i = 0; i < 128; i++) await hold(second, i % 4, MiB);
    NodeAssert.equal(gate.smallOccupied, 256);
    await releaseSmall();
    await overflow;
    NodeAssert.equal(gate.smallOccupied, 256);
    const release = await hold(first, 5, 3 * MiB);
    for (let i = 0; i < 7; i++) await hold(i < 4 ? first : second, i % 3, 3 * MiB);
    NodeAssert.equal(gate.occupied, 8);
    const wrapper = await probe(s, first.url);
    NodeAssert.equal(wrapper.status, 200);
    NodeAssert.equal(gate.waiting, 0);
    // After release the first grant holds 4, the second 3. An idle
    // visitor on the second grant outranks both earlier arrivals.
    const active = queue(first, 0, 3 * MiB, "active");
    await check(() => gate.waiting === 1);
    const idle = queue(first, 6, 3 * MiB, "idle");
    await check(() => gate.waiting === 2);
    const other = queue(second, 7, 3 * MiB, "idle below half");
    await check(() => gate.waiting === 3);
    await release();
    for (const admission of [other, idle, active]) {
      const end = await admission;
      await end();
    }
    NodeAssert.deepEqual(order, ["idle below half", "idle", "active"]);

    NodeAssert.equal(gate.waiting, 0);
    await note("Slot checks", {
      smallPerGrant,
      smallTotal: gate.smallOccupied,
      wrapper: wrapper.status,
      order,
    });
  } finally {
    for (const { grant } of [first, second]) gate.invalidate(grant.grantId);
    await Promise.allSettled(pending);
    for (const scope of scopes) await run(Scope.close(scope, Exit.void));
  }
  NodeAssert.deepEqual([gate.occupied, gate.smallOccupied, gate.waiting], [0, 0, 0]);
}
async function tally(s, issued) {
  const [row] = await s.run(
    s.sql`SELECT coalesce(sum(opens),0) opens,coalesce(sum(files),0) files,coalesce(sum(zip_starts),0) zips, coalesce(sum(bytes_sent),0) bytes FROM share_access_rollup WHERE grant_id=${issued.grant.grantId}`,
  );
  return row;
}
// Exact wire size, valid 1x1 PNG. Put padding in an ancillary chunk before IDAT.
function png(bytes) {
  const chunk = (type, data) => {
    const part = Buffer.alloc(data.length + 12);
    part.writeUInt32BE(data.length);
    part.write(type, 4);
    data.copy(part, 8);
    part.writeUInt32BE(NodeZlib.crc32(part.subarray(4, -4)), part.length - 4);
    return part;
  };
  const header = Buffer.from(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489",
    "hex",
  );
  const pixels = chunk("IDAT", NodeZlib.deflateSync(Buffer.from([0, 120, 93, 199, 255])));
  const end = chunk("IEND", Buffer.alloc(0));
  return Buffer.concat([
    header,
    chunk("paDd", Buffer.alloc(bytes - header.length - pixels.length - end.length - 12)),
    pixels,
    end,
  ]);
}
async function makePage(s, count, size) {
  const name = "gallery-" + count + "-" + size;
  const dir = NodePath.join(s.project, name, "source");
  await NodeFSP.mkdir(dir, { recursive: true });
  const image = png(size);
  let html =
    "<style>body{font:20px system-ui}img{margin:4px;width:100px;height:80px}</style><p>Gallery</p>";
  for (let i = 0; i < count; i++) {
    await NodeFSP.writeFile(NodePath.join(dir, i + ".png"), image);
    html += '<img data-src="' + i + '.png">';
  }
  await NodeFSP.writeFile(NodePath.join(dir, "index.html"), html);
  const m = await s.freeze(name);
  NodeAssert.equal(
    m.entries.filter((e) => e.path.endsWith(".png") && e.size === size).length,
    count,
  );
  return m;
}
async function gallery(s, m, count, mode) {
  const issued = await issue(s, m),
    page = await newPage(s);
  await page.goto(issued.url, { waitUntil: "domcontentloaded" });
  const frame = page.frameLocator("iframe");
  await frame.locator("img").first().waitFor({ state: "attached" });
  const content = page.frames().find((f) => f.url().endsWith("/f/index.html"));
  const cdp = await page.context().newCDPSession(content);
  const rate = 1250000;
  const before = await tally(s, issued);
  const stats = { rows: [], active: 0, concurrent: 0 };
  s.stats = stats;
  const first = s.seen.length;
  let received = 0;
  const urls = new Set();
  cdp.on("Network.responseReceived", ({ requestId, response }) => {
    if (response.url.endsWith(".png")) urls.add(requestId);
  });
  cdp.on("Network.dataReceived", ({ requestId, dataLength }) => {
    if (urls.has(requestId)) received += dataLength;
  });
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 0,
    downloadThroughput: rate,
    uploadThroughput: rate,
  });
  // Diagnostic repeat with bounded buffering. Meter reads from the actual
  // response stream, across the whole page, before handing data to HTTP/2.
  let next = 0;
  if (mode.startsWith("paced"))
    s.pace = async (bytes) => {
      next = Math.max(next, performance.now()) + (1000 * bytes) / rate;
      await NodeTimersPromises.setTimeout(Math.max(0, next - performance.now()));
    };
  const begin = performance.now();
  try {
    stats.blockSecond = count === 1 && mode === "cancel";
    await content.evaluate(() => {
      for (const img of document.images) img.src = img.dataset.src;
    });
    if (mode === "cancel") {
      await check(() => received >= 65536);
      await page.goto("about:blank");
    } else {
      await frame
        .locator("img")
        .first()
        .evaluate(
          async (el) => {
            const images = [...el.ownerDocument.images];
            await Promise.allSettled(images.map((img) => img.decode()));
          },
          undefined,
          { timeout: 120000 },
        );
      const loaded = await frame
        .locator("img")
        .evaluateAll((images) => images.filter((img) => img.naturalWidth).length);
      const failed = s.seen.slice(first).filter((e) => e.status === 429);
      NodeAssert.equal(loaded + failed.length, count);
      await shot(page, "gallery-" + count + "-" + mode);
    }
  } finally {
    await page.close();
    s.pace = null;
    await check(
      () => stats.active === 0 && !s.gate.occupied && !s.gate.smallOccupied && !s.gate.waiting,
    );
    s.stats = null;
  }
  const rows = s.seen.slice(first).filter((e) => e.resource.endsWith(".png"));
  const rejected = rows.filter((r) => r.status === 429);
  NodeAssert.ok(rejected.every((r) => r.retry === "15"));
  const totals = await tally(s, issued);
  const data = {
    count,
    mode,
    requested: rows.length,
    slot429: rejected.length,
    peakConcurrent: stats.concurrent,
    writerBytes: stats.rows.reduce((n, r) => n + (r.sent ?? 0), 0),
    browserBytes: received,
    edgeBytes: rows.reduce((a, e) => a + e.bytes, 0),
    recordedAssetBytes: totals.bytes - before.bytes,
    ms: Math.round(performance.now() - begin),
    waitTimeouts: stats.rows.filter((r) => !r.admitted && r.waitMs >= 14900).length,
  };
  NodeAssert.ok(stats.concurrent <= (count === 40 ? 64 : 3));
  NodeAssert.equal(data.slot429, 0);
  NodeAssert.equal(data.writerBytes, data.recordedAssetBytes);
  if (count === 1) {
    NodeAssert.ok(received > 0 && data.recordedAssetBytes < MiB);
    NodeAssert.ok(
      data.recordedAssetBytes >= received && data.recordedAssetBytes <= received + 65536,
    );
  }
  if (mode !== "cancel") {
    NodeAssert.equal(data.edgeBytes, data.recordedAssetBytes);
    NodeAssert.equal(data.edgeBytes, received);
    NodeAssert.ok(data.ms >= (0.95 * received * 1000) / rate, "browser throttle inactive");
  }
  await NodeFSP.writeFile(
    NodePath.join(report, "gallery-" + count + "-" + mode + ".json"),
    JSON.stringify({ data, requests: rows, admissions: stats.rows }, null, 2),
  );
  await note("Gallery " + count + " " + mode, data);
}
async function measurements(s) {
  await note("Browser throttle");
  await gallery(s, await makePage(s, 1, MiB), 1, "cancel");
  for (const n of [6, 12, 24, 40]) {
    const m = await makePage(s, n, n === 40 ? 128 * 1024 : 3 * MiB);
    await gallery(s, m, n, "browser");
    if (n === 12) for (let trial = 1; trial <= 3; trial++) await gallery(s, m, n, "paced-" + trial);
    if (n === 24) await gallery(s, m, n, "paced-1");
    if (n === 24 || n === 40) await gallery(s, m, n, "cancel");
  }
}

async function viewer(s, page, copy) {
  const since = s.seen.length;
  const label = copy ? "private" : "public",
    content = page.frameLocator("iframe");
  const select = (name) => page.locator("nav").getByText(name, { exact: true }).click();
  await page.locator("iframe").waitFor();
  for (const name of ["Download zip", "Open in Persi"])
    NodeAssert.equal(await page.getByText(name, { exact: true }).count(), Number(copy));
  await shot(page, label + "-wrapper");
  await select("1.html");
  await content.getByText("Which trail is shorter?").waitFor();
  const frame = page.frames().find((f) => f.url().includes("/f/pages/"));
  await content.locator("video").evaluate((v) => {
    v.currentTime = 2;
  });
  await frame.waitForFunction(() => {
    const v = document.querySelector("video");
    return v && !v.seeking && v.videoWidth > 0 && v.currentTime >= 1.9;
  });
  NodeAssert.ok(
    s.seen.slice(since).some((r) => r.resource.endsWith(".mp4") && r.range && r.status === 206),
  );
  await shot(page, label + "-quiz");
  const sinks = [s.site + "/sink", "/api/test-only", s.view.url + "f/guide1.pdf"];
  if (copy) {
    const hits = s.sinkHits,
      begin = s.seen.length;
    NodeAssert.deepEqual(
      await frame.evaluate(
        (paths) =>
          Promise.all(
            paths.map((path) =>
              fetch(path, { mode: "no-cors" }).then(
                () => true,
                () => false,
              ),
            ),
          ),
        sinks,
      ),
      [false, false, false],
    );
    NodeAssert.equal(s.sinkHits, hits);
    NodeAssert.ok(!s.seen.slice(begin).some((e) => /test-only|guide1.pdf/.test(e.resource)));
  }
  const next = copy ? 2 : 1;
  await content.getByText("Next trail").click();
  await frame.waitForURL((u) =>
    u.href.endsWith("/pages/" + next + ".html?chapter=" + next + "#route"),
  );
  await content.getByText("Trail map " + next, { exact: true }).waitFor();
  await content.getByText("Field guide").click();
  const pdf = (f) => f.url().startsWith("chrome-extension:");
  const extension = page.frames().find(pdf) ?? (await page.waitForEvent("framenavigated", pdf));
  await extension.waitForFunction(() => {
    const v = document.querySelector("pdf-viewer");
    return v?.loadState_ === "success" && v.documentDimensions?.pageDimensions.length === 1;
  });
  await shot(page, label + "-pdf");
  await select("map.svg");
  await content.getByText("Static map").waitFor();
  await shot(page, label + "-svg");
  await page.close();
  await note(label + " viewer", {
    quiz: true,
    chapter: next,
    seek: true,
    pdfPages: 1,
    svg: "static",
    copy,
  });
}

// Vite, both services and the TLS adapter share one process. RSS can
// retain free pages. Sample live JS plus external memory (includes buffers)
// after collection at range boundaries on the interrupted receive only.
function liveBytes() {
  globalThis.gc();
  globalThis.gc();
  const { heapUsed, external } = process.memoryUsage();
  return heapUsed + external;
}
async function receive(s, input) {
  const { guardedClient } = await load("network/publicHttpsGet"),
    { receiveLink } = await load("shareBundles/ReceiveLink");
  const transport = guardedClient(
    async (name) => {
      NodeAssert.equal(name, host);
      return ["8.8.8.8"];
    },
    (options, reply) => {
      NodeAssert.equal(options.servername, host);
      return NodeHttps.request(
        {
          ...options,
          hostname: loop,
          port: s.port,
          ca: s.ca,
          headers: { ...options.headers, "x-fixture-recipient": s.readerIp },
        },
        (res) => {
          if (options.headers.range) {
            const drop = s.mode === "resume" && s.trace.length === 1;
            s.trace.push({
              range: options.headers.range,
              matched: options.headers["if-range"] === s.tag,
              status: res.statusCode,
              drop,
              rssMiB: Math.round(process.memoryUsage.rss() / MiB),
            });
            s.tag ??= res.headers.etag;
            if (drop) res.once("data", () => res.destroy());
          }
          reply(res);
        },
      );
    },
  );
  const client = async (...args) => {
    const bytes = await transport(...args);
    if (s.mode === "resume" && args[1].range && s.trace.length % 3 === 1)
      s.trace.at(-1).liveMiB = Math.round(liveBytes() / MiB);
    if (s.mode === "move" && s.trace.length === 1)
      await s.run(
        s.sharing.moveGrant({ grantId: s.moving.grant.grantId, ...target(s.replacement) }),
      );
    return bytes;
  };
  const temp = NodePath.join(scratch, "incoming");
  try {
    const result = await s.run(
      receiveLink(input, s.recipient.importZip, { client, temp }).pipe(
        s.E.tapError((error) =>
          s.E.sync(() => {
            if (s.mode === "busy" || s.mode === "locked") {
              const expected =
                s.mode === "busy"
                  ? "This share is busy. Try again later."
                  : "Too many attempts. Try again later.";
              NodeAssert.ok(error.message === expected, "unexpected receiver refusal");
              s.receiverMessage = expected;
            }
          }),
        ),
      ),
    );
    if (input.step === "fetch") s.imported = result;
    return result;
  } finally {
    NodeAssert.deepEqual(await NodeFSP.readdir(temp), []);
  }
}
async function dialog(s, issued, mode, message = "Bundle imported") {
  const page = s.receiver,
    dialog = page.getByRole("dialog");
  const first = s.seen.length;
  Object.assign(s, { mode, receiverMessage: null, trace: [], tag: null, imported: null });
  await button(page, "Receive from a link").click();
  await dialog.locator("input").fill(issued.url);
  await button(page, "Check host").click();
  await dialog.getByText(host, { exact: true }).waitFor();
  NodeAssert.equal(s.seen.length, first);
  await shot(page, mode + "-host");
  if (issued.passcode) await dialog.locator("input").fill(issued.passcode);
  const start = performance.now();
  const retained = liveBytes();
  const baseline = process.memoryUsage.rss();
  let peak = baseline;
  const timer = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage.rss());
  }, 10);
  try {
    await button(page, "Download bundle").click();
    await dialog
      .getByText(/imported|again|Could not|passcode\.|large|full|verified/)
      .first()
      .waitFor({ timeout: 120000 });
  } finally {
    clearInterval(timer);
  }
  await shot(page, mode + "-result");
  NodeAssert.ok(
    await dialog.getByText(message, { exact: true }).count(),
    "unexpected receive result",
  );
  const elapsed = Math.round(performance.now() - start);
  await button(dialog, message === "Bundle imported" ? "Close" : "Cancel")
    .first()
    .click();
  await dialog.waitFor({ state: "hidden" });
  NodeAssert.ok(s.trace.every((r, i) => i === 0 || r.matched));
  if (s.imported) NodeAssert.equal(s.imported.manifest.rootHash, issued.grant.rootHash);
  const growthMiB = Math.max(
    0,
    ...s.trace.map((r) => (r.liveMiB ?? 0) - Math.round(retained / MiB)),
  );
  if (mode === "resume") {
    NodeAssert.ok(s.trace.filter((r) => r.liveMiB).length >= 5);
    NodeAssert.ok(growthMiB < 64, "more than four ranges retained");
  }
  await note(mode, {
    ...(mode === "resume" ? { growthMiB } : {}),
    elapsed,
    baselineMiB: Math.round(baseline / MiB),
    peakMiB: Math.round(peak / MiB),
    host,
    requestsBeforeConfirmation: 0,
    message,
    receiverMessage: s.receiverMessage,
    ranges: s.trace.length,
    requests: s.seen
      .slice(first)
      .filter((r) => r.method === "POST")
      .map((r) => [r.status, r.retry]),
  });
  await NodeFSP.writeFile(NodePath.join(report, mode + ".json"), JSON.stringify(s.trace, null, 2));
}
async function receiveTests(s) {
  s.readerIp = "192.0.2.20";
  await note("Private receive");
  await dialog(s, s.private, "resume");
  const imported = (await s.run(s.recipient.list)).bundles.find(
    (b) => b.id === s.imported.manifest.id,
  );
  NodeAssert.equal(imported.origin, "received");
  const refusal = await s.run(
    s.E.flip(
      s.recipientSharing.grant({
        ...target(s.imported.manifest),
        channel: "public-link",
        permission: "view",
      }),
    ),
  );
  NodeAssert.equal(refusal.message, "A received bundle cannot be shared onward.");
  NodeAssert.equal(s.trace[1].range, s.trace[2].range);
  NodeAssert.ok(s.trace[1].drop && s.trace.every((r) => r.status === 206));
  s.moving = await issue(s, s.large);
  s.replacement = await s.freeze("course-small", s.large.id);
  await dialog(s, s.moving, "move", "The share changed. Start again.");
  NodeAssert.deepEqual(
    s.trace.map((r) => r.status),
    [206, 200],
  );
  const proof = await probe(s, s.moving.url + "f/guide1.pdf", { "sec-fetch-dest": "iframe" });
  NodeAssert.equal(proof.status, 200);
  NodeAssert.equal(
    (await probe(s, s.moving.url + "f/pages/2.html", { "sec-fetch-dest": "iframe" })).status,
    404,
  );
  const moved = await s.run(s.sharing.get(s.moving.grant.grantId));
  NodeAssert.equal(moved.rootHash, s.replacement.rootHash);
  await dialog(s, { url: s.moving.url, grant: moved }, "reconfirmed");
  const clean = await issue(s, await s.freeze("course-large"));
  const start = performance.now();
  await dialog(s, clean, "clean");
  const counts = await tally(s, clean);
  let spare = 0;
  while (spare <= 120) {
    const { status } = await probe(s, clean.url, {}, "HEAD");
    if (status === 429) break;
    NodeAssert.equal(status, 200);
    spare++;
  }
  NodeAssert.ok(performance.now() - start < 60000 && spare <= 120);
  NodeAssert.equal(spare, 119);
  NodeAssert.equal(counts.zips, 1);
  await note("Start budget", { ...counts, consumed: 120 - spare, spare });
}
async function locks(s) {
  const link = s.private;
  const post = (ip, code) =>
    probe(
      s,
      link.url,
      { "x-fixture-recipient": ip, "content-type": "application/x-www-form-urlencoded" },
      "POST",
      new URLSearchParams({ passcode: code }).toString(),
    );
  const message = "This share is busy. Try again in a moment.";
  s.readerIp = "192.0.2.21";
  const both = Promise.withResolvers(),
    release = Promise.withResolvers();
  let occupied = 0;
  s.compare = async () => {
    if (++occupied === 2) both.resolve();
    await release.promise;
  };
  const jobs = [post("192.0.2.22", "wrong"), post("192.0.2.23", "wrong")];
  try {
    await both.promise;
    const browser = await newPage(s);
    try {
      await browser.goto(link.url);
      await browser.locator("input").fill("synthetic");
      await button(browser, "Open bundle").click();
      await browser.getByText("This share is busy. Try again later.", { exact: true }).waitFor();
      await shot(browser, "passcode-busy");
    } finally {
      await browser.close();
    }
    await dialog(s, link, "busy", message);
  } finally {
    release.resolve();
    s.compare = null;
    await Promise.all(jobs);
  }
  for (let i = 0; i < 5; i++)
    NodeAssert.equal((await post(s.readerIp, "wrong")).status, i === 4 ? 429 : 403);
  NodeAssert.equal((await probe(s, link.url, { "x-fixture-recipient": s.readerIp })).status, 429);
  NodeAssert.equal((await probe(s, link.url)).status, 200);
  const lockedPage = await newPage(s);
  try {
    await lockedPage.setExtraHTTPHeaders({ "x-fixture-recipient": s.readerIp });
    NodeAssert.equal((await lockedPage.goto(link.url)).status(), 429);
    await lockedPage.getByText("Too many attempts. Try again later.", { exact: true }).waitFor();
    await shot(lockedPage, "passcode-locked");
  } finally {
    await lockedPage.close();
  }
  await dialog(s, link, "locked", "Too many attempts. Try again later.");
  NodeAssert.deepEqual(
    results.busy.requests,
    Array.from({ length: 3 }, () => [503, "1"]),
  );
  NodeAssert.deepEqual(results.locked.requests, [[429, null]]);
  NodeAssert.equal(results.busy.receiverMessage, "This share is busy. Try again later.");
  NodeAssert.equal(results.locked.receiverMessage, "Too many attempts. Try again later.");
  await note("Five misses", { locked: 429, otherClient: 200 });
}
async function cut(s, issued, name, act, cookie) {
  await note("Start " + name);
  const req = dial(s, new URL(issued.url).pathname + "zip", cookie ? { cookie } : {});
  const ready = Promise.withResolvers(),
    closed = Promise.withResolvers();
  req.on("error", ready.reject);
  req.on("response", ready.resolve);
  req.end();
  const res = await ready.promise;
  NodeAssert.equal(res.statusCode, 200);
  const total = Number(res.headers["content-length"]);
  let bytes = 0;
  res.on("error", () => {});
  res.on("close", closed.resolve);
  await new Promise((ok) =>
    res.on("data", (part) => {
      if (!bytes) {
        res.pause();
        ok();
      }
      bytes += part.length;
    }),
  );
  NodeAssert.equal(s.gate.occupied, 1);
  await act();
  res.resume();
  await closed.promise;
  NodeAssert.ok(!res.complete && bytes > 0 && bytes < total);
  await check(() => s.gate.occupied === 0);
  NodeAssert.equal((await probe(s, issued.url)).status, 404);
  await note(name, { bytes, total, next: 404, slots: s.gate.occupied });
}
async function stops(s) {
  const page = s.ownerPage;
  await page.reload();
  const row = page
    .locator("li")
    .filter({ has: page.getByText("course-large", { exact: true }) })
    .filter({ has: page.getByText(/Private link · Copies allowed/) });
  const revoke = row.getByRole("button", { name: /^Revoke · course-large · Private link/ });
  await revoke.waitFor();
  await revoke.scrollIntoViewIfNeeded();
  await shot(page, "grants");
  const auth = await probe(
    s,
    s.private.url,
    { "content-type": "application/x-www-form-urlencoded" },
    "POST",
    new URLSearchParams({ passcode: s.private.passcode }).toString(),
  );
  await revoke.click();
  await cut(
    s,
    s.private,
    "revoke",
    async () => {
      await button(page.getByRole("dialog"), "Revoke").click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    },
    auth.headers["set-cookie"][0].split(";")[0],
  );
  const expiring = await s.run(
    s.sharing.grant({
      ...target(s.large),
      permission: "copy",
      channel: "public-link",
      expiresInSeconds: 3600,
    }),
  );
  await cut(s, expiring, "expiry", async () => {
    s.offset = 3600001;
  });
  await s.run(
    s.sharing.sweep.pipe(
      s.E.provideService(s.clockTag, {
        __proto__: s.clock,
        currentTimeMillis: s.E.sync(() => Date.now() + s.offset),
      }),
    ),
  );
  s.offset = 0;
  NodeAssert.equal((await probe(s, s.view.url)).status, 200);
  const active = await issue(s, s.large);
  await cut(s, active, "off", async () => {
    await page.getByRole("switch").click();
    await check(async () => !(await s.run(s.enabled)));
  });
  NodeAssert.equal((await probe(s, s.view.url)).status, 404);
  await button(page, "Activity").first().click();
  const history = page.getByRole("dialog");
  for (const text of ["Access revoked", "Access expired", "Web links off", "Passcode locked"])
    await history.getByText(text, { exact: false }).first().waitFor();
  await shot(page, "events");
  await note("Audit", (await s.run(s.sharing.events({}))).events.map((e) => e.kind).slice(0, 20));
}

async function isolation(s) {
  const url = s.view.url,
    dest = { "sec-fetch-dest": "iframe" };
  const denied = await s.run(
    s.E.flip(s.sharing.grant({ ...target(s.small), channel: "account", permission: "copy" })),
  );
  NodeAssert.equal(denied.code, "not-available");
  for (const [path, status] of [
    ["zip", 403],
    ["f/notes.docx", 403],
    ["f/guide3.pdf", 404],
    ["f/.env", 404],
    ["f/outside", 404],
    ["f/hard", 404],
  ])
    NodeAssert.equal((await probe(s, url + path, dest)).status, status);
  const page = await newPage(s);
  await page.goto(s.site + "/blank");
  const path = url + "f/pages/1.html";
  const response = page.waitForResponse((r) => r.url() === path);
  await page.evaluate(
    (src) =>
      new Promise((resolve) => {
        const frame = document.createElement("iframe");
        frame.addEventListener("load", () => resolve(true), { once: true });
        frame.src = src;
        document.body.append(frame);
      }),
    path,
  );
  NodeAssert.equal((await response).status(), 200);
  NodeAssert.ok(!page.frames().some((f) => f.url() === path));
  await page.goto(path);
  NodeAssert.ok(page.url() === url + "?open=pages/1.html");
  await page.frameLocator("iframe").getByText("Which trail is shorter?").waitFor();
  await page.close();
  await note("Isolation", {
    account: denied.code,
    viewZip: 403,
    attachment: 403,
    siblingOnly: 404,
    externalFrame: "blocked",
    topLevel: "wrapper",
    sinkHits: s.sinkHits,
  });
}

// Replay the exact callbacks from a browser load, delaying their writes
// until the real grant stamp is committed. Only the store failure is injected.
async function deleteRace(s) {
  const m = await s.freeze("course-small"),
    issued = await issue(s, m),
    access = s.sharing.access;
  const original = access.recordAccess,
    calls = [];
  access.recordAccess = (...args) => {
    if (args[0].grantId === issued.grant.grantId) calls.push(args);
    return original(...args);
  };
  const page = await newPage(s);
  try {
    await page.goto(issued.url);
    await page.frameLocator("iframe").locator("body").waitFor();
  } finally {
    await page.close();
    access.recordAccess = original;
  }
  const before = await tally(s, issued);
  NodeAssert.ok(before.opens && before.files);
  const failure = await s.run(
    s.E.flip(
      s.sharing.remove(m.id, () =>
        s.E.gen(function* () {
          for (const args of calls) yield* original(...args);
          return yield* s.E.fail({ code: "failed" });
        }),
      ),
    ),
  );
  NodeAssert.equal(failure.code, "failed");
  const after = await tally(s, issued);
  NodeAssert.equal(after.bytes, 2 * before.bytes);
  NodeAssert.equal(after.opens, 2 * before.opens);
  NodeAssert.equal(after.files, 2 * before.files);
  NodeAssert.ok(calls.some((a) => a[3] === "open") && calls.some((a) => a[3] === "file"));
  await note("Failed delete", { before, during: calls.map((a) => a[3]), after });
}
