// @effect-diagnostics nodeBuiltinImport:off - plain local servers stand in for LAN services.
import * as NodeChildProcess from "node:child_process";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ThreadId } from "@specweave-studio/contracts";
import { HostProcessEnvironment, HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import {
  HTML_RENDER_MEASURE_FONTS,
  HTML_RENDER_MEASURE_WIDTHS,
  htmlRenderTheme,
} from "@specweave-studio/shared/htmlRender";
import { STUDIO_CODE_DARK_THEME_COLORS } from "@specweave-studio/shared/themePalettes";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as NodeDgram from "node:dgram";
import * as NodeHttp from "node:http";
import * as NodeURL from "node:url";

import { resolveAttachmentPathById } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as HtmlRender from "./HtmlRender.ts";
import * as PreviewBrowser from "../preview/PreviewBrowser.ts";
import * as ProcessOwners from "../resourceTelemetry/ProcessOwners.ts";

// Real-browser tests run only when this names a chrome-headless-shell, for
// example one Studio installed under <Studio home>/tools/chrome-headless-shell.
const TEST_BROWSER_ENV = "STUDIO_TEST_HEADLESS_SHELL";

const layerHtmlRender = (
  executable?: string,
  installed: Effect.Effect<Option.Option<string>> = Effect.succeed(
    Option.fromUndefinedOr(executable),
  ),
) =>
  HtmlRender.layer.pipe(
    Layer.provide(
      Layer.succeed(
        PreviewBrowser.PreviewBrowser,
        PreviewBrowser.PreviewBrowser.of({
          executable:
            executable === undefined
              ? Effect.die("This test has no preview browser.")
              : Effect.succeed(executable),
          installed,
        }),
      ),
    ),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "studio-html-render-" })),
    Layer.provideMerge(NodeServices.layer),
  );
const layerTest = layerHtmlRender();

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe("HtmlRender", () => {
  it.effect("inlines local images by absolute path and leaves URLs and relative paths alone", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const directory = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-html-images-",
      });
      const png = path.join(directory, "shot.png");
      const svg = path.join(directory, "logo.svg");
      yield* fileSystem.writeFile(png, PNG_BYTES);
      yield* fileSystem.writeFileString(svg, "<svg/>");
      const kept = [
        "https://example.com/a.png",
        "//cdn.example.com/b.png",
        "./c.png",
        "data:image/png;base64,AAAA",
      ];

      const prepared = yield* htmlRender.prepare(
        [
          "<!doctype html><html><head><title>Shots</title></head><body>",
          `<img src="${png}"><div style="background:url(${svg})"></div>`,
          `<script>const shots = ['${png}', \`${svg}\`];</script>`,
          ...kept.map((src) => `<img src="${src}">`),
          "</body></html>",
        ].join(""),
      );

      const pngUri = `data:image/png;base64,${Base64.encode(PNG_BYTES)}`;
      const svgUri = `data:image/svg+xml;base64,${Base64.encode("<svg/>")}`;
      expect(prepared).toContain(`<img src="${pngUri}">`);
      expect(prepared).toContain(`url(${svgUri})`);
      expect(prepared).toContain(`['${pngUri}', \`${svgUri}\`]`);
      expect(prepared).not.toContain(directory);
      for (const src of kept) expect(prepared).toContain(`<img src="${src}">`);
      // The theme bootstrap opens the head, ahead of the page's own markup.
      expect(prepared.indexOf("<head>")).toBeLessThan(
        prepared.indexOf('<style id="studio-theme">'),
      );
      expect(prepared.indexOf('<style id="studio-theme">')).toBeLessThan(
        prepared.indexOf("<title>"),
      );
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("inlines an SVG behind processing instructions and a doctype subset", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const directory = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-html-images-",
      });
      const svg = path.join(directory, "styled.svg");
      const source = [
        '<?xml version="1.0"?>',
        '<?xml-stylesheet href="theme.css"?>',
        '<!DOCTYPE svg [ <!ENTITY fill "red"> ]>',
        '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"/>',
      ].join("\n");
      yield* fileSystem.writeFileString(svg, source);

      const prepared = yield* htmlRender.prepare(`<img src="${svg}">`);

      expect(prepared).toContain(`data:image/svg+xml;base64,${Base64.encode(source)}`);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("lists every local image it cannot read", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const directory = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-html-images-",
      });
      const folder = path.join(directory, "folder.png");
      yield* fileSystem.makeDirectory(folder);
      const missing = path.join(directory, "missing.jpg");
      // Named like an image, but a symlink or renamed file must not carry other data.
      const secret = path.join(directory, "secret.png");
      yield* fileSystem.writeFileString(secret, "API_KEY=abc123");
      const report = path.join(directory, "report.svg");
      yield* fileSystem.writeFileString(report, "<!doctype html><body><svg></svg>API_KEY=abc123");
      // An <svg> inside a quoted entity, and a prolog shaped to stall a backtracking matcher.
      const config = path.join(directory, "config.svg");
      yield* fileSystem.writeFileString(
        config,
        '<!DOCTYPE config [<!ENTITY a "a"><!ENTITY b "]><svg/>">]><config>API_KEY=abc123</config>',
      );
      const stalling = path.join(directory, "stalling.svg");
      yield* fileSystem.writeFileString(stalling, `${"<?p?>".repeat(40)}<config><svg/></config>`);
      const unclosed = path.join(directory, "unclosed.svg");
      yield* fileSystem.writeFileString(unclosed, '<!DOCTYPE svg [<!ENTITY a "x><svg/>');
      // Roots named SVG or svgé are other elements.
      const upper = path.join(directory, "upper.svg");
      yield* fileSystem.writeFileString(upper, "<SVG/>API_KEY=abc123");
      const longer = path.join(directory, "longer.svg");
      yield* fileSystem.writeFileString(longer, "<svg\u00e9/>API_KEY=abc123");

      const error = yield* htmlRender
        .prepare(
          `<img src="${missing}"><img src='${folder}'><img src="C:\\nope\\shot.webp"><img src="${secret}"><img src="${report}"><img src="${config}"><img src="${stalling}"><img src="${unclosed}"><img src="${upper}"><img src="${longer}">`,
        )
        .pipe(Effect.flip);

      expect(error).toBeInstanceOf(HtmlRender.HtmlRenderImagesNotFoundError);
      expect(error._tag === "HtmlRenderImagesNotFoundError" && error.paths).toEqual([
        missing,
        folder,
        "C:\\nope\\shot.webp",
        secret,
        report,
        config,
        stalling,
        unclosed,
        upper,
        longer,
      ]);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("never inlines the app's credential stores, even image bytes behind a link", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const htmlRender = yield* HtmlRender.HtmlRender;
      // PNG bytes, so only the credential store check can keep these out.
      yield* fileSystem.makeDirectory(config.secretsDir, { recursive: true });
      const secret = path.join(config.secretsDir, "signing-key.png");
      yield* fileSystem.writeFile(secret, PNG_BYTES);
      const directory = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-html-images-",
      });
      const link = path.join(directory, "shot.png");
      yield* fileSystem.symlink(path.join(config.secretsDir, "signing-key.png"), link);
      const ordinary = path.join(directory, "ordinary.png");
      yield* fileSystem.writeFile(ordinary, PNG_BYTES);

      const error = yield* htmlRender
        .prepare(`<img src="${secret}"><img src="${link}"><img src="${ordinary}">`)
        .pipe(Effect.flip);
      expect(error._tag === "HtmlRenderImagesNotFoundError" && error.paths).toEqual([secret, link]);

      const prepared = yield* htmlRender.prepare(`<img src="${ordinary}">`);
      expect(prepared).toContain(`data:image/png;base64,${Base64.encode(PNG_BYTES)}`);
      expect(prepared).not.toContain(ordinary);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("publishes the prepared page as an html thread attachment", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const config = yield* ServerConfig.ServerConfig;
      const htmlRender = yield* HtmlRender.HtmlRender;

      const reference = yield* htmlRender.publish({
        threadId: ThreadId.make("thread-html-render"),
        html: "<p>Quarterly revenue</p>",
        title: "  Revenue  ",
        height: 9_000,
      });

      // Without an installed preview browser the page publishes unmeasured.
      expect(reference).toEqual({
        attachmentId: expect.any(String),
        title: "Revenue",
        height: 2_000,
      });
      const stored = resolveAttachmentPathById({
        attachmentsDir: config.attachmentsDir,
        attachmentId: reference.attachmentId,
      });
      expect(stored?.endsWith(".html")).toBe(true);
      const html = yield* fileSystem.readFileString(stored ?? "");
      expect(html).toContain('<style id="studio-theme">');
      expect(html).toContain("<p>Quarterly revenue</p>");
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("publishes a stage page flagged and never measures it", () =>
    Effect.gen(function* () {
      const htmlRender = yield* HtmlRender.HtmlRender;
      const reference = yield* htmlRender.publish({
        threadId: ThreadId.make("thread-html-stage"),
        html: '<!doctype html><html><head><meta name="specwithcode-page" content="stage"></head><body><canvas></canvas></body></html>',
        title: "Deck",
        height: 600,
      });
      expect(reference).toEqual({
        attachmentId: expect.any(String),
        title: "Deck",
        height: 600,
        stage: true,
      });
      // A report still goes to the measuring browser, which this layer refuses.
      const report = yield* htmlRender
        .publish({
          threadId: ThreadId.make("thread-html-stage"),
          html: "<p>report</p>",
          title: "Report",
          height: 600,
        })
        .pipe(Effect.exit);
      expect(report._tag).toBe("Failure");
    }).pipe(
      Effect.provide(layerHtmlRender(undefined, Effect.die("A stage page must not be measured."))),
    ),
  );

  it.effect("inlines Persi libraries and refuses unknown ones", () =>
    Effect.gen(function* () {
      const htmlRender = yield* HtmlRender.HtmlRender;
      const prepared = yield* htmlRender.prepare(
        '<script src="specwithcode:three"></script><script src="specwithcode:three"></script><p>x</p>',
      );
      expect(prepared).toContain('<script data-local-artifact-lib="three">');
      expect(prepared).toContain("window.THREE=module.exports");
      expect(prepared).toContain("MIT License");
      expect(prepared).not.toContain('src="specwithcode:three"');

      const error = yield* htmlRender
        .prepare('<script src="specwithcode:gsap"></script>')
        .pipe(Effect.flip);
      expect(error._tag).toBe("HtmlRenderLibraryError");
      expect(error.message).toContain("specwithcode:gsap is not a Persi library");
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("reads a page from an absolute .html path the agent may read", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "studio-html-file-" });
      const page = path.join(directory, "deck.html");
      yield* fileSystem.writeFileString(page, "<p>large deck</p>");
      expect(yield* htmlRender.readPageFile(page)).toBe("<p>large deck</p>");

      const notes = path.join(directory, "notes.txt");
      yield* fileSystem.writeFileString(notes, "x");
      yield* fileSystem.makeDirectory(config.secretsDir, { recursive: true });
      const secret = path.join(config.secretsDir, "keys.html");
      yield* fileSystem.writeFileString(secret, "<p>secret</p>");
      // A link named *.html to the secret, and a path that goes back up through a link.
      const linked = path.join(directory, "linked.html");
      yield* fileSystem.symlink(secret, linked);
      const nested = path.join(config.secretsDir, "nested");
      yield* fileSystem.makeDirectory(nested, { recursive: true });
      const hop = path.join(directory, "hop");
      yield* fileSystem.symlink(nested, hop);
      const throughLink = `${hop}/../keys.html`;
      const large = path.join(directory, "large.html");
      yield* fileSystem.writeFile(large, new Uint8Array(25 * 1024 * 1024 + 1));
      const folder = path.join(directory, "folder.html");
      yield* fileSystem.makeDirectory(folder);
      const reasons = yield* Effect.forEach(
        [
          "deck.html",
          notes,
          secret,
          path.join(directory, "missing.html"),
          linked,
          throughLink,
          large,
          folder,
        ],
        (candidate) =>
          htmlRender.readPageFile(candidate).pipe(
            Effect.flip,
            Effect.map((error) => error.reason),
          ),
      );
      expect(reasons).toEqual([
        "the path must be absolute.",
        "only .html and .htm files can be shown.",
        "Persi keeps this path away from agents.",
        "the file does not exist or cannot be read.",
        "Persi keeps this path away from agents.",
        "the path must not have . or .. parts.",
        "it is 26214401 bytes, over the 25.0 MiB limit.",
        "it is not a file.",
      ]);
      // A pipe is refused at once instead of waiting for a writer.
      if (HostProcessPlatform.defaultValue() !== "win32") {
        const pipe = path.join(directory, "pipe.html");
        NodeChildProcess.execFileSync("mkfifo", [pipe]);
        const error = yield* htmlRender.readPageFile(pipe).pipe(Effect.flip);
        expect(error.reason).toBe("it is not a file.");
      }
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );

  it.effect("removes the page when publishing is interrupted", () =>
    Effect.gen(function* () {
      const measuring = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const config = yield* ServerConfig.ServerConfig;
        const htmlRender = yield* HtmlRender.HtmlRender;
        const storedPages = fileSystem
          .readDirectory(config.attachmentsDir, { recursive: true })
          .pipe(Effect.map((names) => names.filter((name) => name.endsWith(".html"))));

        const publishing = yield* htmlRender
          .publish({
            threadId: ThreadId.make("thread-html-cancel"),
            html: "<p>x</p>",
            title: "X",
            height: 200,
          })
          .pipe(Effect.forkChild);
        yield* Deferred.await(measuring);
        expect(yield* storedPages).toHaveLength(1);
        yield* Fiber.interrupt(publishing);
        expect(yield* storedPages).toEqual([]);
      }).pipe(
        Effect.provide(
          layerHtmlRender(
            undefined,
            Deferred.succeed(measuring, undefined).pipe(Effect.andThen(Effect.never)),
          ),
        ),
      );
    }),
  );

  // A stand-in launcher, a shell script, that prints what the bundled shell
  // prints when it cannot start, then exits; no real browser starts.
  const withShell = it.live.skipIf(HostProcessPlatform.defaultValue() === "win32");
  const crashingBrowser = (stderr: string) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-html-crash-",
      });
      const executable = path.join(directory, "chrome-headless-shell");
      yield* fileSystem.writeFileString(
        executable,
        `#!/bin/sh\ncat >&2 <<'EOF'\n${stderr}\nEOF\nexit 133\n`,
      );
      yield* fileSystem.chmod(executable, 0o755);
      return executable;
    });

  withShell(
    "fails within seconds with the next step when the GPU process cannot start",
    () =>
      Effect.gen(function* () {
        const executable = yield* crashingBrowser(
          [
            "sandbox initialization failed: Operation not permitted",
            "[1024/083358.532672:ERROR:content/browser/gpu/gpu_process_host.cc:1130] GPU process exited unexpectedly: exit_code=5",
            "[1024/083358.532723:FATAL:content/browser/gpu/gpu_data_manager_impl_private.cc:417] GPU process isn't usable. Goodbye.",
          ].join("\n"),
        );
        const startedAt = yield* Clock.currentTimeMillis;
        const error = yield* Effect.gen(function* () {
          const htmlRender = yield* HtmlRender.HtmlRender;
          return yield* htmlRender
            .capture({ html: "<p>x</p>", width: 100, height: 100, scale: 1, format: "pdf" })
            .pipe(Effect.flip);
        }).pipe(Effect.provide(layerHtmlRender(executable)));

        expect((yield* Clock.currentTimeMillis) - startedAt).toBeLessThan(5_000);
        expect(error._tag).toBe("PreviewBrowserGpuError");
        expect(error.message).toContain(`(Chrome: "GPU process isn't usable. Goodbye.")`);
        expect(error.message).toContain("STUDIO_SERVER_BROWSER_SANDBOX=0");
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    15_000,
  );

  withShell(
    "names the browser's last error when a launch crash has no known cause",
    () =>
      Effect.gen(function* () {
        const executable = yield* crashingBrowser(
          "[1024/083358.532672:ERROR:chrome/app/main.cc:12] Something else broke",
        );
        const error = yield* Effect.gen(function* () {
          const htmlRender = yield* HtmlRender.HtmlRender;
          return yield* htmlRender
            .capture({ html: "<p>x</p>", width: 100, height: 100, scale: 1, format: "png" })
            .pipe(Effect.flip);
        }).pipe(Effect.provide(layerHtmlRender(executable)));

        expect(error.message).toBe(
          'Headless Chrome could not render the page: the browser exited unexpectedly. Its last error: "Something else broke"',
        );
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    15_000,
  );

  withShell(
    "counts a published page's measuring browser toward its thread on the leaderboard (1904)",
    () =>
      Effect.gen(function* () {
        const executable = yield* crashingBrowser("[1024/083358.532672:ERROR:x.cc:1] gone");
        const registered: Array<ProcessOwners.ProcessOwnerRootInput> = [];
        const registry = Layer.succeed(ProcessOwners.ProcessOwnerRegistry, {
          registerRoot: (input) => Effect.sync(() => void registered.push(input)),
          unregister: () => Effect.void,
          setPreviewRoots: () => Effect.void,
          roots: Effect.succeed([]),
          reconcile: () => Effect.void,
        });
        yield* Effect.gen(function* () {
          const htmlRender = yield* HtmlRender.HtmlRender;
          // The stand-in browser exits at once, so the page publishes unmeasured.
          yield* htmlRender.publish({
            threadId: ThreadId.make("thread-html-owner"),
            html: "<p>x</p>",
            title: "Owner",
            height: 200,
          });
        }).pipe(Effect.provide(layerHtmlRender(executable).pipe(Layer.provide(registry))));

        expect(registered.length).toBeGreaterThan(0);
        expect(registered[0]!.owner).toEqual({
          kind: "thread",
          threadId: "thread-html-owner",
          role: "helper",
          detail: "HTML render",
        });
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    15_000,
  );

  // A stand-in browser that answers CDP until the page is requested, then
  // stops reading its command pipe, so the page body stays unread in it.
  const stallingBrowser = Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fileSystem.makeTempDirectoryScoped({
      prefix: "studio-html-stall-",
    });
    const script = path.join(directory, "browser.mjs");
    yield* fileSystem.writeFileString(
      script,
      [
        'import * as Net from "node:net";',
        "const input = new Net.Socket({ fd: 3, readable: true, writable: false });",
        "const output = new Net.Socket({ fd: 4, readable: false, writable: true });",
        'let buffered = "";',
        'input.on("data", (chunk) => {',
        "  buffered += chunk;",
        '  for (let end = buffered.indexOf("\\0"); end !== -1; end = buffered.indexOf("\\0")) {',
        "    const { id, method } = JSON.parse(buffered.slice(0, end));",
        "    buffered = buffered.slice(end + 1);",
        "    const result =",
        '      method === "Target.createTarget" ? { targetId: "T" }',
        '      : method === "Target.attachToTarget" ? { sessionId: "S" }',
        "      : {};",
        '    output.write(JSON.stringify({ id, result }) + "\\0");',
        '    if (method === "Page.navigate") {',
        "      input.pause();",
        "      setInterval(() => {}, 1_000);",
        "      output.write(JSON.stringify({",
        '        method: "Fetch.requestPaused",',
        '        sessionId: "S",',
        '        params: { requestId: "R", request: { url: "http://studio-page.localhost/page.html" } },',
        '      }) + "\\0");',
        "    }",
        "  }",
        "});",
      ].join("\n"),
    );
    const executable = path.join(directory, "chrome-headless-shell");
    yield* fileSystem.writeFileString(
      executable,
      `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(script)}\n`,
    );
    yield* fileSystem.chmod(executable, 0o755);
    return executable;
  });

  withShell(
    "handles the command pipe's error when the browser is stopped with commands unread",
    () =>
      Effect.gen(function* () {
        const executable = yield* stallingBrowser;
        const uncaught: Array<unknown> = [];
        const onUncaught = (error: unknown) => uncaught.push(error);
        process.on("uncaughtException", onUncaught);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => process.off("uncaughtException", onUncaught)),
        );

        // Far larger than the pipe's buffer, so the write is still pending when
        // the capture gives up and stopping the browser fails it with EPIPE. On
        // Linux the unread bytes also fail the pipe's read with ECONNRESET.
        // Either error arrives after the capture has stopped writing.
        const html = `<p>${"x".repeat(8 * 1024 * 1024)}</p>`;
        const exit = yield* Effect.gen(function* () {
          const htmlRender = yield* HtmlRender.HtmlRender;
          return yield* htmlRender.capture({
            html,
            width: 100,
            height: 100,
            scale: 1,
            format: "pdf",
          });
        }).pipe(
          Effect.provide(layerHtmlRender(executable)),
          Effect.timeout("1 second"),
          Effect.exit,
        );
        yield* Effect.sleep("500 millis");

        expect(exit._tag).toBe("Failure");
        expect(uncaught).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    15_000,
  );

  it.live(
    "screenshots the page in headless Chrome with the requested theme and every console level",
    (ctx) =>
      Effect.gen(function* () {
        const executable = (yield* HostProcessEnvironment)[TEST_BROWSER_ENV];
        if (!executable) return ctx.skip(`Set ${TEST_BROWSER_ENV} to run this test.`);
        yield* Effect.gen(function* () {
          const htmlRender = yield* HtmlRender.HtmlRender;
          const preview = yield* htmlRender.preview({
            html: [
              '<!doctype html><html><head></head><body><div style="height:300px;background:var(--accent)"></div>',
              '<img src="/nonexistent/studio-missing.png" hidden>',
              "<script>",
              "const root = getComputedStyle(document.documentElement);",
              'console.log("ready", 3); console.info(root.getPropertyValue("--font-sans"));',
              'console.warn(root.getPropertyValue("--background")); console.error("boom");',
              "</script>",
              '<script>throw new Error("broken chart");</script>',
              "</body></html>",
            ].join(""),
            width: 400,
            appearance: "dark",
          });

          const png = Buffer.from(preview.png, "base64");
          expect(png.readUInt32BE(0)).toBe(0x89504e47);
          expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([400, 300]);
          expect(preview).toMatchObject({
            width: 400,
            contentHeight: 300,
            capturedHeight: 300,
            missingImages: ["/nonexistent/studio-missing.png"],
          });
          // Headless Chrome prefers light, so a dark background proves the theme fragment applied.
          expect(preview.consoleMessages).toEqual(
            expect.arrayContaining([
              { level: "log", text: "ready 3" },
              { level: "info", text: HTML_RENDER_MEASURE_FONTS.sans },
              {
                level: "warning",
                text: htmlRenderTheme(STUDIO_CODE_DARK_THEME_COLORS, "dark").variables[
                  "--background"
                ],
              },
              { level: "error", text: "boom" },
              {
                level: "error",
                text: expect.stringMatching(/^Error: broken chart\n\s+at page\.html:\d+:\d+$/),
              },
            ]),
          );
        }).pipe(Effect.provide(layerHtmlRender(executable)));
      }),
    30_000,
  );

  it.live(
    "captures a stage page at 16:9 once it says it is ready",
    (ctx) =>
      Effect.gen(function* () {
        const executable = (yield* HostProcessEnvironment)[TEST_BROWSER_ENV];
        if (!executable) return ctx.skip(`Set ${TEST_BROWSER_ENV} to run this test.`);
        yield* Effect.gen(function* () {
          const htmlRender = yield* HtmlRender.HtmlRender;
          const preview = yield* htmlRender.preview({
            html: [
              '<meta name="specwithcode-page" content="stage">',
              '<body style="margin:0;background:#000"><p id="p">loading</p>',
              '<script>setTimeout(() => { p.textContent = "ready at " + location.hash.length; ',
              'console.log("hash:" + location.hash); window.specwithcodeReady = true; }, 400);</script>',
            ].join(""),
          });
          expect(preview.width).toBe(1_280);
          expect(preview.capturedHeight).toBe(720);
          const texts = preview.consoleMessages.map((message) => message.text);
          // Ready was seen (no warning), and the theme fragment did not stay in the page's hash.
          expect(texts).toContain("hash:");
          expect(texts.join(" ")).not.toContain("specwithcodeReady");
        }).pipe(Effect.provide(layerHtmlRender(executable)));
      }),
    60_000,
  );

  it.live(
    "stops waiting for a stage page as soon as it shows its error",
    (ctx) =>
      Effect.gen(function* () {
        const executable = (yield* HostProcessEnvironment)[TEST_BROWSER_ENV];
        if (!executable) return ctx.skip(`Set ${TEST_BROWSER_ENV} to run this test.`);
        yield* Effect.gen(function* () {
          const htmlRender = yield* HtmlRender.HtmlRender;
          const started = yield* Clock.currentTimeMillis;
          const preview = yield* htmlRender.preview({
            html: [
              '<meta name="specwithcode-page" content="stage">',
              '<body><script>setTimeout(() => { const e = document.createElement("div");',
              'e.className = "swc-error"; e.textContent = "no WebGL 2"; document.body.append(e);',
              'window.specwithcodeFailed = "no WebGL 2"; }, 200);</script>',
            ].join(""),
          });
          expect((yield* Clock.currentTimeMillis) - started).toBeLessThan(30_000);
          expect(preview.consoleMessages.map((message) => message.text).join(" ")).toContain(
            "showed its error instead of becoming ready",
          );
        }).pipe(Effect.provide(layerHtmlRender(executable)));
      }),
    60_000,
  );

  it.live(
    "keeps every local file but the page itself out of the browser",
    (ctx) =>
      Effect.gen(function* () {
        const executable = (yield* HostProcessEnvironment)[TEST_BROWSER_ENV];
        if (!executable) return ctx.skip(`Set ${TEST_BROWSER_ENV} to run this test.`);
        yield* Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const htmlRender = yield* HtmlRender.HtmlRender;
          const directory = yield* fileSystem.makeTempDirectoryScoped({
            prefix: "studio-html-files-",
          });
          const secret = path.join(directory, "secret.js");
          yield* fileSystem.writeFileString(secret, 'window.secret = "abc123";');
          const secretUrl = NodeURL.pathToFileURL(secret).href;

          const preview = yield* htmlRender.preview({
            html: [
              `<script src="${secretUrl}"></script>`,
              `<iframe src="${secretUrl}" onload="console.log('frame loaded')"></iframe>`,
              '<script>addEventListener("load", () => console.log("secret:", window.secret ?? "none"));</script>',
            ].join(""),
          });

          const texts = preview.consoleMessages.map((message) => message.text);
          expect(texts).toContain("secret: none");
          expect(texts.join(" ")).not.toContain("abc123");
        }).pipe(Effect.scoped, Effect.provide(layerHtmlRender(executable)));
      }),
    30_000,
  );

  it.live(
    "keeps the page off this machine's local network",
    (ctx) =>
      Effect.gen(function* () {
        const executable = (yield* HostProcessEnvironment)[TEST_BROWSER_ENV];
        if (!executable) return ctx.skip(`Set ${TEST_BROWSER_ENV} to run this test.`);
        // The page's connections go through a proxy that only reaches public
        // addresses, and WebRTC is gone. Each line below is a way out that
        // Chrome's own Local Network Access does not stop on its own.
        const requests: Array<string> = [];
        const server = yield* Effect.acquireRelease(
          Effect.callback<NodeHttp.Server>((resume) => {
            const listening = NodeHttp.createServer((request, response) => {
              requests.push(`${request.url} ${request.headers["sec-purpose"] ?? ""}`);
              response.end("<p>LOCAL</p>");
            });
            listening.listen(0, "127.0.0.1", () => resume(Effect.succeed(listening)));
          }),
          (listening) =>
            Effect.callback<void>((resume) => {
              listening.close(() => resume(Effect.void));
            }),
        );
        const datagrams: Array<string> = [];
        const udp = yield* Effect.acquireRelease(
          Effect.callback<NodeDgram.Socket>((resume) => {
            const socket = NodeDgram.createSocket("udp4");
            socket.on("message", (message) => datagrams.push(message.toString("hex")));
            socket.bind(0, "127.0.0.1", () => resume(Effect.succeed(socket)));
          }),
          (socket) =>
            Effect.callback<void>((resume) => {
              socket.close(() => resume(Effect.void));
            }),
        );
        const address = server.address();
        const origin = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
        const stun = `stun:127.0.0.1:${udp.address().port}`;
        yield* Effect.gen(function* () {
          const htmlRender = yield* HtmlRender.HtmlRender;
          yield* htmlRender.preview({
            html: [
              `<img src="${origin}/x.png"><iframe src="${origin}/"></iframe>`,
              `<script type="speculationrules">{"prefetch":[{"source":"list","urls":["${origin}/prefetch"]}]}</script>`,
              `<script>fetch("${origin}/").catch(() => {}); new WebSocket("ws${origin.slice(4)}/socket");`,
              `try { const peer = new RTCPeerConnection({ iceServers: [{ urls: "${stun}" }] });`,
              `peer.createDataChannel("x"); peer.createOffer().then((offer) => peer.setLocalDescription(offer));`,
              `} catch {}`,
              `window.open("${origin}/popup"); location.href = "${origin}/navigate";</script>`,
            ].join(""),
          });
        }).pipe(Effect.provide(layerHtmlRender(executable)));
        expect(requests).toEqual([]);
        expect(datagrams).toEqual([]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "measures a published page at every client width with a fresh load each",
    (ctx) =>
      Effect.gen(function* () {
        const executable = (yield* HostProcessEnvironment)[TEST_BROWSER_ENV];
        if (!executable) return ctx.skip(`Set ${TEST_BROWSER_ENV} to run this test.`);
        yield* Effect.gen(function* () {
          const htmlRender = yield* HtmlRender.HtmlRender;
          // Like a D3 chart, the page sizes itself from the width once, at load.
          const reference = yield* htmlRender.publish({
            threadId: ThreadId.make("thread-html-measure"),
            html: '<div id="chart"></div><script>document.getElementById("chart").style.height = innerWidth / 2 + "px";</script>',
            title: "Chart",
            height: 600,
          });

          expect(reference.heights).toEqual(
            HTML_RENDER_MEASURE_WIDTHS.map((width) => [width, Math.ceil(width / 2)]),
          );
        }).pipe(Effect.provide(layerHtmlRender(executable)));
      }),
    30_000,
  );
});
