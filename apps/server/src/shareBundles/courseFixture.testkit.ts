import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { HttpRouter } from "effect/http";
import * as Platform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Secrets from "../auth/ServerSecretStore.ts";
import * as Config from "../config.ts";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import {
  makeSensitivePathGuard,
  SensitivePaths,
  SensitivePathsHomeDirectory,
} from "../workspace/WorkspaceSensitivePaths.ts";
import * as Service from "./BundleService.ts";
import * as Store from "./BundleStore.ts";
import { makeLayer, mintView } from "./BundleViewHttp.ts";

export const projectId = ProjectId.make("synthetic");
export const home = (dir: string, project: string) =>
  Effect.gen(function* () {
    const store = yield* Store.make({ maxBundles: 500, maxStoreBytes: 20 * 1024 ** 3 });
    const config = yield* Config.ServerConfig;
    const service = yield* Service.make({
      identity: { homeDirs: ["/Users/fixture"], userNames: ["fixture"] },
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Secrets.layer,
          Layer.succeed(Store.BundleStore, store),
          Layer.succeed(SensitivePathsHomeDirectory, dir),
          Layer.succeed(
            ProjectStoreV2,
            ProjectStoreV2.of({
              get: (id: ProjectId) =>
                Effect.succeedSome({
                  workspaceRoot: project,
                  id,
                  deletedAt: null,
                  workspaceSettings: { kind: "code" },
                }),
            } as never),
          ),
          Layer.succeed(
            ProjectionStoreV2,
            ProjectionStoreV2.of({
              getThreadShell: () => Effect.die("unexpected thread lookup"),
            } as never),
          ),
          Layer.succeed(
            SensitivePaths,
            makeSensitivePathGuard({ ...config, homeDir: dir, environment: {} }),
          ),
        ),
      ),
    );
    const layer = makeLayer(Effect.sync(Date.now)).pipe(
      Layer.provide(Layer.succeed(Store.BundleStore, store)),
      Layer.provide(Layer.succeed(Config.ServerConfig, config)),
      Layer.provideMerge(Platform.layer),
      Layer.provide(NodeServices.layer),
    );
    const { handler, dispose } = HttpRouter.toWebHandler(layer, { disableLogger: true });
    yield* Effect.addFinalizer(() => Effect.promise(dispose));
    return { service, handler, mintView, storage: config.shareBundlesDir };
  }).pipe(
    Effect.provide(Config.layerTest(project, dir).pipe(Layer.provideMerge(NodeServices.layer))),
  );

function pdf(n: number) {
  const stream = "BT /F1 26 Tf 36 700 Td (Field guide " + n + ") Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream",
  ];
  let text = "%PDF-1.4\n%\x80\x81\x82\x83\n",
    xref = "xref\n0 6\n0000000000 65535 f \n";
  objects.forEach((obj, i) => {
    xref += String(text.length).padStart(10, "0") + " 00000 n \n";
    text += i + 1 + " 0 obj\n" + obj + "\nendobj\n";
  });
  return Buffer.from(
    text + xref + "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" + text.length + "\n%%EOF\n",
    "latin1",
  );
}
// The runner owns and removes the disposable parent. Create a fresh source
// directory and keep the outside link target beside it until verification ends.
export function generate(
  parent: string,
  large: boolean,
  exec: (tool: string, args: string[], options?: { cwd: string }) => Buffer,
  seed = 1930,
) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;

      const root = path.join(parent, "source");
      yield* fs.makeDirectory(root);
      const originals: string[] = [];
      const put = Effect.fn(function* (name: string, data: string | Buffer) {
        yield* fs.writeFile(
          path.join(root, name),
          typeof data === "string" ? Buffer.from(data) : data,
        );
        originals.push(name);
      });
      const pages = large ? 40 : 1;
      yield* fs.makeDirectory(path.join(root, "pages"));
      for (let n = 1; n <= pages; n++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        yield* put(
          "pages/" + n + ".html",
          `<!doctype html><meta charset=utf-8><style>body{font:18px system-ui;color:#25344e;padding:24px}a{color:#365bbb}video{display:block;margin-top:18px;width:min(100%,400px)}</style>
 <h1 id="route">Trail map ${n}</h1><p>Checkpoint ${seed % 1000}</p>
 <a href="../pages/${(n % pages) + 1}.html?chapter=${(n % pages) + 1}#route">Next trail</a> · <a href="../guide1.pdf">Field guide</a>
 <p id="status">Static quiz</p><script src="../quiz.js"></script><script type="module" src="../module.mjs"></script><video controls preload="metadata" src="../clip1.mp4"></video>`,
        );
      }
      yield* put("quiz.js", "window.quiz=true");
      yield* put(
        "module.mjs",
        'fetch("../quiz.json").then(r=>r.json()).then(q=>{if(window.quiz)document.querySelector("#status").textContent=q.question})',
      );
      yield* put("quiz.json", '{"question":"Which trail is shorter?"}');
      for (let i = 1; i <= (large ? 3 : 1); i++) yield* put("guide" + i + ".pdf", pdf(i));
      yield* put(
        "map.svg",
        '<svg xmlns="http://www.w3.org/2000/svg"><text x="5" y="30">Static map</text><script>document.querySelector("text").textContent="Executed"</script></svg>',
      );
      yield* put(
        "data.sheet.json",
        large
          ? '{"title":"Distances","tabs":[{"name":"Trails","cells":{"A1":"/Users/fixture/Documents"}}]}'
          : '{"title":"Distances","tabs":[{"name":"Trails","cells":{"A1":"North"}}]}',
      );
      yield* put(
        "poll.form.json",
        '{"v":1,"kind":"form","title":"Poll","items":[],"responses":{"sheet":"poll-responses.sheet.json"}}',
      );
      yield* fs.writeFileString(
        path.join(root, "poll-responses.sheet.json"),
        '{"private":"withheld"}',
      );
      yield* put(
        "board.excalidraw",
        large
          ? '{"type":"excalidraw","version":2,"elements":[{"id":"trail","type":"rectangle","x":0,"y":0,"width":240,"height":100,"strokeColor":"#334455","backgroundColor":"#99ccff","fillStyle":"solid","link":"https://fixture.invalid"}],"appState":{},"files":{}}'
          : '{"type":"excalidraw","version":2,"elements":[],"appState":{},"files":{}}',
      );
      const doc = yield* fs.makeTempDirectoryScoped({ directory: parent, prefix: "doc-" });
      yield* fs.makeDirectory(path.join(doc, "word"));
      yield* fs.makeDirectory(path.join(doc, "_rels"));
      yield* fs.writeFileString(
        path.join(doc, "[Content_Types].xml"),
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      );
      yield* fs.writeFileString(
        path.join(doc, "_rels/.rels"),
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      );
      yield* fs.writeFileString(
        path.join(doc, "word/document.xml"),
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Trail notes</w:t></w:r></w:p></w:body></w:document>',
      );
      for (const f of ["word/document.xml", "_rels/.rels", "[Content_Types].xml"])
        yield* fs.utimes(path.join(doc, f), 946684800, 946684800);
      exec(
        "zip",
        [
          "-Xq",
          path.join(root, "notes.docx"),
          "word/document.xml",
          "_rels/.rels",
          "[Content_Types].xml",
        ],
        { cwd: doc },
      );
      originals.push("notes.docx");
      if (large) {
        const git = (...args: string[]) => exec("git", args, { cwd: root });
        git("init", "-q");
        yield* fs.makeDirectory(path.join(root, "nested/.GIT"), { recursive: true });
        yield* fs.writeFileString(path.join(root, "nested/.GIT/config"), "private");
        yield* fs.makeDirectory(path.join(root, "build"));
        yield* fs.writeFileString(path.join(root, "build/output.txt"), "private");
        yield* fs.writeFileString(path.join(root, ".env"), "PRIVATE=withheld");
        const token = "ghp_" + "a1".repeat(18);
        yield* fs.writeFileString(path.join(root, "tracked.txt"), token);
        git("add", "tracked.txt");
        yield* fs.writeFileString(
          path.join(root, "late.txt"),
          " ".repeat(270000) + "\ntoken = " + token,
        );
        const outside = path.join(parent, "outside.txt");
        yield* fs.writeFileString(outside, "private", { flag: "wx" });
        yield* fs.symlink(outside, path.join(root, "outside"));
        yield* fs.symlink(".env", path.join(root, "alias"));
        yield* fs.link(outside, path.join(root, "hard"));
        yield* put("AGENTS.md", "Synthetic settings");
        for (let i = 0; i < 33; i++)
          yield* put("zz" + String(i).padStart(2, "0") + ".txt", " ".repeat(2097153) + i);
      }
      const video = exec("ffmpeg", [
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=320x180:rate=12",
        "-t",
        "4",
        "-threads",
        "1",
        "-c:v",
        "libx264",
        "-movflags",
        "frag_keyframe+empty_moov",
        "-f",
        "mp4",
        "pipe:1",
      ]);
      const sizes = yield* Effect.forEach(originals, (f) =>
        fs.stat(path.join(root, f)).pipe(Effect.map((info) => Number(info.size))),
      );
      let remaining = 300_000_000 - sizes.reduce((a, b) => a + b, 0);
      for (let i = 1; i <= (large ? 4 : 1); i++) {
        const name = "clip" + i + ".mp4";
        yield* put(name, video);
        if (large) {
          // MP4 free-space boxes keep the clips playable without a giant in-memory fixture.
          const size = Math.floor(remaining / (5 - i));
          remaining -= size;
          const box = Buffer.alloc(8);
          box.writeUInt32BE(size - video.length);
          box.write("free", 4);
          yield* fs.writeFile(path.join(root, name), box, { flag: "a" });
          yield* fs.truncate(path.join(root, name), size);
        }
      }
      return originals;
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
}
