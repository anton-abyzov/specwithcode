// @effect-diagnostics nodeBuiltinImport:off - Tests exercise the Node filesystem build boundary.

import * as NodeFSP from "node:fs/promises";
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  fetchWithRetry,
  generateThirdPartyLicenseManifest,
  THIRD_PARTY_LICENSES_FILE_NAME,
  thirdPartyLicensesPlugin,
} from "./third-party-licenses.js";

const tempDirectories: string[] = [];
const REPOSITORY_ROOT = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "../..",
);
const DEVICE_TOOL_VERSIONS = JSON.parse(
  await NodeFSP.readFile(
    NodePath.join(REPOSITORY_ROOT, "apps/server/src/device/deviceToolVersions.json"),
    "utf8",
  ),
) as { readonly "agent-device": string; readonly "expo-device-hub": string };

async function writeJson(path: string, value: unknown): Promise<void> {
  await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
  await NodeFSP.writeFile(path, `${JSON.stringify(value)}\n`, "utf8");
}

async function createFixture(): Promise<{
  readonly appManifest: string;
  readonly configFile: string;
  readonly dependencyRoot: string;
  readonly root: string;
}> {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "studio-licenses-"));
  tempDirectories.push(root);
  const appManifest = NodePath.join(root, "package.json");
  const dependencyRoot = NodePath.join(root, "node_modules", "demo-dependency");
  const configFile = NodePath.join(root, "third-party-licenses.config.json");

  await writeJson(appManifest, {
    name: "fixture-app",
    dependencies: { "demo-dependency": "1.2.3" },
  });
  await writeJson(NodePath.join(dependencyRoot, "package.json"), {
    name: "demo-dependency",
    version: "1.2.3",
    license: "MIT",
    main: "index.js",
    repository: "example/demo-dependency",
  });
  await NodeFSP.writeFile(NodePath.join(dependencyRoot, "index.js"), "export {};\n", "utf8");
  await NodeFSP.writeFile(
    NodePath.join(dependencyRoot, "LICENSE"),
    "Demo MIT license text\n",
    "utf8",
  );
  await NodeFSP.writeFile(NodePath.join(root, "asset-notice.txt"), "Asset notice text\n", "utf8");
  await writeJson(configFile, {
    customNotices: [
      {
        name: "demo-asset",
        license: "CC-BY-4.0",
        noticeFile: "asset-notice.txt",
        bundles: ["assets", "web"],
      },
    ],
    packageOverrides: [],
  });
  return { appManifest, configFile, dependencyRoot, root };
}

afterEach(async () => {
  await Promise.all(
    tempDirectories
      .splice(0)
      .map((directory) => NodeFSP.rm(directory, { force: true, recursive: true })),
  );
});

describe("third-party license generation", () => {
  it("generates mobile notices without scripts workspace dependency links", async () => {
    const fixture = await createFixture();
    const generatorPath = NodePath.join(fixture.root, "scripts/lib/third-party-licenses.ts");
    const versionsPath = NodePath.join(
      fixture.root,
      "apps/server/src/device/deviceToolVersions.json",
    );
    await Promise.all([
      NodeFSP.mkdir(NodePath.dirname(generatorPath), { recursive: true }),
      NodeFSP.mkdir(NodePath.dirname(versionsPath), { recursive: true }),
    ]);
    await Promise.all([
      writeJson(NodePath.join(fixture.root, "scripts/package.json"), { type: "module" }),
      NodeFSP.copyFile(
        NodePath.join(REPOSITORY_ROOT, "scripts/lib/third-party-licenses.ts"),
        generatorPath,
      ),
      NodeFSP.copyFile(
        NodePath.join(REPOSITORY_ROOT, "apps/server/src/device/deviceToolVersions.json"),
        versionsPath,
      ),
      writeJson(fixture.configFile, {
        customNotices: Object.keys(DEVICE_TOOL_VERSIONS).map((name) => ({
          name,
          license: "MIT",
          noticeFile: "asset-notice.txt",
          bundles: ["device-tools"],
          includeInBundles: ["mobile", "web"],
        })),
      }),
    ]);

    const output = NodeChildProcess.execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `
          import { pathToFileURL } from "node:url";
          const { generateThirdPartyLicenseManifest } = await import(
            pathToFileURL(process.argv[1]).href + "?version=1"
          );
          const manifest = await generateThirdPartyLicenseManifest({
            configFile: process.argv[2],
            packageManifests: [{ bundle: "mobile", path: process.argv[3] }],
          });
          process.stdout.write(JSON.stringify(manifest));
        `,
        generatorPath,
        fixture.configFile,
        fixture.appManifest,
      ],
      { cwd: fixture.root, encoding: "utf8" },
    );
    const manifest = JSON.parse(output) as {
      entries: ReadonlyArray<{ name: string; version: string }>;
    };
    expect(manifest.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "agent-device",
          version: DEVICE_TOOL_VERSIONS["agent-device"],
        }),
        expect.objectContaining({
          name: "expo-device-hub",
          version: DEVICE_TOOL_VERSIONS["expo-device-hub"],
        }),
      ]),
    );
  });

  it.each(["web", "mobile"])(
    "uses installer pins for device tool notices in the %s manifest",
    async (bundle) => {
      const fixture = await createFixture();
      await writeJson(fixture.configFile, {
        customNotices: [
          {
            name: "agent-device",
            license: "MIT",
            noticeFile: "asset-notice.txt",
            bundles: ["device-tools"],
            includeInBundles: ["web", "mobile"],
          },
          {
            name: "expo-device-hub",
            license: "MIT",
            noticeFile: "asset-notice.txt",
            version: "0.0.0",
            bundles: ["device-tools"],
            includeInBundles: ["web", "mobile"],
          },
          {
            name: "vendored-asset",
            license: "MIT",
            noticeFile: "asset-notice.txt",
            version: "1.2.3",
            bundles: ["web", "mobile"],
          },
        ],
      });

      const manifest = await generateThirdPartyLicenseManifest({
        configFile: fixture.configFile,
        packageManifests: [{ bundle, path: fixture.appManifest }],
      });

      expect(manifest.entries.find((entry) => entry.name === "agent-device")).toMatchObject({
        version: DEVICE_TOOL_VERSIONS["agent-device"],
        bundles: ["device-tools"],
      });
      expect(manifest.entries.find((entry) => entry.name === "expo-device-hub")).toMatchObject({
        version: DEVICE_TOOL_VERSIONS["expo-device-hub"],
        bundles: ["device-tools"],
      });
      expect(manifest.entries.find((entry) => entry.name === "vendored-asset")?.version).toBe(
        "1.2.3",
      );
    },
  );

  it("keeps the GhosttyKit notice pinned to the vendored framework revision", async () => {
    const [config, revision] = await Promise.all([
      NodeFSP.readFile(NodePath.join(REPOSITORY_ROOT, "third-party-licenses.config.json"), "utf8"),
      NodeFSP.readFile(
        NodePath.join(
          REPOSITORY_ROOT,
          "apps/mobile/modules/studio-terminal/Vendor/libghostty/VERSION",
        ),
        "utf8",
      ),
    ]);

    expect(config).toContain(revision.trim());
    expect(config).toContain(
      "https://github.com/Yash-Singh1/ghostty/tree/cf8edc23f3a6a87a96e41a90013e89e987d34980",
    );
  });

  it("collects production packages and custom asset notices", async () => {
    const fixture = await createFixture();
    const manifest = await generateThirdPartyLicenseManifest({
      configFile: fixture.configFile,
      packageManifests: [{ bundle: "web", path: fixture.appManifest }],
    });

    expect(manifest).toEqual({
      schemaVersion: 1,
      entries: [
        {
          bundles: ["assets", "web"],
          kind: "custom",
          license: "CC-BY-4.0",
          name: "demo-asset",
          noticeText: "Asset notice text",
          sourceUrl: null,
          version: null,
        },
        {
          bundles: ["web"],
          kind: "package",
          license: "MIT",
          name: "demo-dependency",
          noticeText: "Demo MIT license text",
          sourceUrl: "https://github.com/example/demo-dependency",
          version: "1.2.3",
        },
      ],
    });
  });

  it("renders generated notices from the ignored SPDX cache", async () => {
    const fixture = await createFixture();
    await writeJson(
      NodePath.join(fixture.root, ".generated/third-party-licenses/spdx/v3.28.0/MIT.json"),
      {
        licenseId: "MIT",
        licenseText: "MIT License\n\nCopyright (c) <year> <copyright holders>\n\nPermission text",
      },
    );
    await writeJson(fixture.configFile, {
      customNotices: [
        {
          name: "generated-asset",
          license: "MIT",
          generatedNotices: [
            {
              licenseId: "MIT",
              copyrights: ["Copyright (c) 2026 Example Author"],
              preamble: ["Adapted for SpecWithCode."],
            },
          ],
          bundles: ["assets", "web"],
        },
      ],
      packageOverrides: [],
    });

    const manifest = await generateThirdPartyLicenseManifest({
      configFile: fixture.configFile,
      packageManifests: [{ bundle: "web", path: fixture.appManifest }],
    });

    expect(manifest.entries.find((entry) => entry.name === "generated-asset")?.noticeText).toBe(
      "Adapted for SpecWithCode.\n\nMIT License\n\nCopyright (c) 2026 Example Author\n\nPermission text",
    );
  });

  it("omits generated rows without a cache during optional development", async () => {
    const fixture = await createFixture();
    await writeJson(fixture.configFile, {
      customNotices: [
        {
          name: "generated-asset",
          license: "MIT",
          generatedNotices: [{ licenseId: "MIT" }],
          bundles: ["assets", "web"],
        },
      ],
      packageOverrides: [],
    });

    const manifest = await generateThirdPartyLicenseManifest({
      configFile: fixture.configFile,
      packageManifests: [{ bundle: "web", path: fixture.appManifest }],
      allowMissingGeneratedNotices: true,
    });

    expect(manifest.entries.some((entry) => entry.name === "generated-asset")).toBe(false);
  });

  it("finds packages whose exports hide both their manifest and entry point", async () => {
    const fixture = await createFixture();
    await writeJson(NodePath.join(fixture.dependencyRoot, "package.json"), {
      name: "demo-dependency",
      version: "1.2.3",
      license: "MIT",
      exports: {},
      repository: "example/demo-dependency",
    });

    const manifest = await generateThirdPartyLicenseManifest({
      configFile: fixture.configFile,
      packageManifests: [{ bundle: "web", path: fixture.appManifest }],
    });

    expect(manifest.entries.some((entry) => entry.name === "demo-dependency")).toBe(true);
  });

  it("skips a declared dependency named like a Node builtin that is not installed", async () => {
    // pptxgenjs declares `https`; with that edge cut by an override, resolving
    // the name returns the builtin "https", which once made the walk loop forever.
    const fixture = await createFixture();
    await writeJson(fixture.appManifest, {
      name: "fixture-app",
      dependencies: { "demo-dependency": "1.2.3", https: "^1.0.0", "node:fs": "*" },
    });

    const manifest = await generateThirdPartyLicenseManifest({
      configFile: fixture.configFile,
      packageManifests: [{ bundle: "web", path: fixture.appManifest }],
    });

    expect(manifest.entries.map((entry) => entry.name)).toEqual(["demo-asset", "demo-dependency"]);
  }, 10_000);

  it("includes custom notices selected by the dev server bundle", async () => {
    const fixture = await createFixture();
    await writeJson(fixture.configFile, {
      customNotices: [
        {
          name: "desktop-only-asset",
          license: "CC-BY-4.0",
          noticeFile: "asset-notice.txt",
          bundles: ["assets"],
          includeInBundles: ["desktop"],
        },
      ],
      packageOverrides: [],
    });

    const plugin = thirdPartyLicensesPlugin({
      bundleName: "desktop",
      configFile: fixture.configFile,
      packageManifests: [{ bundle: "web", path: fixture.appManifest }],
    });
    let middleware:
      | ((
          request: { readonly url: string },
          response: {
            statusCode: number;
            setHeader(name: string, value: string): void;
            end(body: string): void;
          },
          next: (error?: Error) => void,
        ) => void)
      | undefined;
    if (typeof plugin.configureServer !== "function") {
      throw new Error("Expected the license plugin to define a configureServer hook.");
    }
    plugin.configureServer.call(
      {} as never,
      {
        middlewares: {
          use(handler: typeof middleware) {
            middleware = handler;
          },
        },
      } as never,
    );
    if (!middleware) throw new Error("Expected the license plugin to register middleware.");

    const responseBody = await new Promise<string>((resolve, reject) => {
      middleware!(
        { url: `/${THIRD_PARTY_LICENSES_FILE_NAME}` },
        {
          statusCode: 0,
          setHeader() {},
          end: resolve,
        },
        (error) => reject(error ?? new Error("License middleware skipped the request.")),
      );
    });
    const manifest = JSON.parse(responseBody) as { entries: ReadonlyArray<{ name: string }> };

    expect(manifest.entries.some((entry) => entry.name === "desktop-only-asset")).toBe(true);
  });

  it("fails when a production package has no distributable notice text", async () => {
    const fixture = await createFixture();
    await NodeFSP.rm(NodePath.join(fixture.dependencyRoot, "LICENSE"));

    await expect(
      generateThirdPartyLicenseManifest({
        configFile: fixture.configFile,
        packageManifests: [{ bundle: "web", path: fixture.appManifest }],
      }),
    ).rejects.toThrow("does not include a license or notice file");
  });

  it("collects nested notices even when a package also has a root license", async () => {
    const fixture = await createFixture();
    await NodeFSP.mkdir(NodePath.join(fixture.dependencyRoot, "dist", "third-party"), {
      recursive: true,
    });
    await NodeFSP.mkdir(NodePath.join(fixture.dependencyRoot, "lib"), { recursive: true });
    await NodeFSP.writeFile(
      NodePath.join(fixture.dependencyRoot, "dist", "third-party", "NOTICE.txt"),
      "Nested notice\n",
      "utf8",
    );
    await NodeFSP.writeFile(
      NodePath.join(fixture.dependencyRoot, "lib", "license_header.js"),
      "require('not-a-license');\n",
      "utf8",
    );

    const manifest = await generateThirdPartyLicenseManifest({
      configFile: fixture.configFile,
      packageManifests: [{ bundle: "web", path: fixture.appManifest }],
    });

    expect(manifest.entries.find((entry) => entry.name === "demo-dependency")?.noticeText).toBe(
      "dist/third-party/NOTICE.txt\n\nNested notice\n\n---\n\nLICENSE\n\nDemo MIT license text",
    );
  });

  it("uses package overrides for notices published outside the npm archive", async () => {
    const fixture = await createFixture();
    await NodeFSP.rm(NodePath.join(fixture.dependencyRoot, "LICENSE"));
    await NodeFSP.writeFile(NodePath.join(fixture.root, "override.txt"), "Override text\n", "utf8");
    await writeJson(fixture.configFile, {
      customNotices: [],
      packageOverrides: [
        {
          name: "demo-dependency",
          noticeFile: "override.txt",
        },
      ],
    });

    const manifest = await generateThirdPartyLicenseManifest({
      configFile: fixture.configFile,
      packageManifests: [{ bundle: "web", path: fixture.appManifest }],
    });

    expect(manifest.entries[0]?.noticeText).toBe("Override text");
  });

  it("keeps all licenses and attributions in a package with multiple generated notices", async () => {
    const fixture = await createFixture();
    await NodeFSP.rm(NodePath.join(fixture.dependencyRoot, "LICENSE"));
    for (const licenseId of ["Apache-2.0", "BSD-3-Clause"]) {
      await writeJson(
        NodePath.join(
          fixture.root,
          `.generated/third-party-licenses/spdx/v3.28.0/${licenseId}.json`,
        ),
        { licenseId, licenseText: `${licenseId} terms` },
      );
    }
    await writeJson(fixture.configFile, {
      packageOverrides: [
        {
          name: "demo-dependency",
          license: "(Apache-2.0 AND BSD-3-Clause)",
          generatedNotices: [
            { licenseId: "Apache-2.0", copyrights: ["Copyright primary author"] },
            { licenseId: "BSD-3-Clause", copyrights: ["Copyright vendored author"] },
          ],
        },
      ],
    });
    const manifest = await generateThirdPartyLicenseManifest({
      configFile: fixture.configFile,
      packageManifests: [{ bundle: "web", path: fixture.appManifest }],
    });
    expect(manifest.entries[0]?.license).toBe("(Apache-2.0 AND BSD-3-Clause)");
    expect(manifest.entries[0]?.noticeText).toBe(
      "Copyright primary author\n\nApache-2.0 terms\n\n---\n\nCopyright vendored author\n\nBSD-3-Clause terms",
    );
  });

  it("rejects conflicting package notice sources", async () => {
    const fixture = await createFixture();
    await writeJson(fixture.configFile, {
      packageOverrides: [
        {
          name: "demo-dependency",
          generatedNotice: { licenseId: "MIT" },
          generatedNotices: [{ licenseId: "BSD-3-Clause" }],
        },
      ],
    });
    await expect(
      generateThirdPartyLicenseManifest({
        configFile: fixture.configFile,
        packageManifests: [{ bundle: "web", path: fixture.appManifest }],
      }),
    ).rejects.toThrow("can define only one");
  });

  it("applies repository overrides across monorepo packages", async () => {
    const fixture = await createFixture();
    await NodeFSP.rm(NodePath.join(fixture.dependencyRoot, "LICENSE"));
    await NodeFSP.writeFile(
      NodePath.join(fixture.root, "override.txt"),
      "Repository text\n",
      "utf8",
    );
    await writeJson(fixture.configFile, {
      customNotices: [],
      packageOverrides: [
        {
          repositoryUrl: "https://github.com/example/demo-dependency",
          noticeFile: "override.txt",
        },
      ],
    });

    const manifest = await generateThirdPartyLicenseManifest({
      configFile: fixture.configFile,
      packageManifests: [{ bundle: "web", path: fixture.appManifest }],
    });

    expect(manifest.entries[0]?.noticeText).toBe("Repository text");
  });

  it("reuses a repository license for packages from the same monorepo", async () => {
    const fixture = await createFixture();
    const siblingRoot = NodePath.join(fixture.root, "node_modules", "demo-sibling");
    await writeJson(fixture.appManifest, {
      name: "fixture-app",
      dependencies: { "demo-dependency": "1.2.3", "demo-sibling": "2.0.0" },
    });
    await writeJson(NodePath.join(siblingRoot, "package.json"), {
      name: "demo-sibling",
      version: "2.0.0",
      license: "MIT",
      main: "index.js",
      repository: "https://github.com/example/demo-dependency.git#main",
    });
    await NodeFSP.writeFile(NodePath.join(siblingRoot, "index.js"), "export {};\n", "utf8");

    const manifest = await generateThirdPartyLicenseManifest({
      configFile: fixture.configFile,
      packageManifests: [{ bundle: "web", path: fixture.appManifest }],
    });

    expect(manifest.entries.find((entry) => entry.name === "demo-sibling")?.noticeText).toBe(
      "Demo MIT license text",
    );
  });

  it("prefers version-specific repository overrides", async () => {
    const fixture = await createFixture();
    await NodeFSP.writeFile(NodePath.join(fixture.root, "generic.txt"), "Generic text\n", "utf8");
    await NodeFSP.writeFile(NodePath.join(fixture.root, "exact.txt"), "Exact text\n", "utf8");
    await writeJson(fixture.configFile, {
      customNotices: [],
      packageOverrides: [
        {
          repositoryUrl: "https://github.com/example/demo-dependency",
          noticeFile: "generic.txt",
        },
        {
          repositoryUrl: "https://github.com/example/demo-dependency",
          version: "1.2.3",
          noticeFile: "exact.txt",
        },
      ],
    });

    const manifest = await generateThirdPartyLicenseManifest({
      configFile: fixture.configFile,
      packageManifests: [{ bundle: "web", path: fixture.appManifest }],
    });

    expect(manifest.entries[0]?.noticeText).toBe("Exact text");
  });

  it("omits custom notices for other bundles", async () => {
    const fixture = await createFixture();
    await writeJson(fixture.configFile, {
      customNotices: [
        {
          name: "web-only-asset",
          license: "MIT",
          noticeFile: "asset-notice.txt",
          bundles: ["assets", "web"],
        },
      ],
      packageOverrides: [],
    });

    const manifest = await generateThirdPartyLicenseManifest({
      configFile: fixture.configFile,
      packageManifests: [{ bundle: "mobile", path: fixture.appManifest }],
    });

    expect(manifest.entries.some((entry) => entry.name === "web-only-asset")).toBe(false);
  });

  it("can show a multi-file notice under a label that differs from its client manifests", async () => {
    const fixture = await createFixture();
    await NodeFSP.writeFile(
      NodePath.join(fixture.root, "tool-license.txt"),
      "Tool license\n",
      "utf8",
    );
    await NodeFSP.writeFile(
      NodePath.join(fixture.root, "vendor-notice.txt"),
      "Vendor notice\n",
      "utf8",
    );
    await writeJson(fixture.configFile, {
      customNotices: [
        {
          name: "optional-tool",
          license: "MIT AND Apache-2.0",
          noticeFiles: ["tool-license.txt", "vendor-notice.txt"],
          bundles: ["device-tools"],
          includeInBundles: ["mobile", "web"],
        },
      ],
      packageOverrides: [],
    });

    const manifest = await generateThirdPartyLicenseManifest({
      configFile: fixture.configFile,
      packageManifests: [{ bundle: "mobile", path: fixture.appManifest }],
    });

    expect(manifest.entries.find((entry) => entry.name === "optional-tool")).toMatchObject({
      bundles: ["device-tools"],
      noticeText: "Tool license\n\n---\n\nVendor notice",
    });
  });

  it("fails when a custom notice file is empty", async () => {
    const fixture = await createFixture();
    await NodeFSP.writeFile(NodePath.join(fixture.root, "asset-notice.txt"), "\n", "utf8");

    await expect(
      generateThirdPartyLicenseManifest({
        configFile: fixture.configFile,
        packageManifests: [{ bundle: "web", path: fixture.appManifest }],
      }),
    ).rejects.toThrow('Custom third-party notice "demo-asset" is empty');
  });

  it("fails generation when custom notices produce duplicate navigation keys", async () => {
    const fixture = await createFixture();
    await writeJson(fixture.configFile, {
      customNotices: [
        {
          name: "duplicate-asset",
          license: "MIT",
          noticeFile: "asset-notice.txt",
          bundles: ["assets", "web"],
        },
        {
          name: "duplicate-asset",
          license: "CC0-1.0",
          noticeFile: "asset-notice.txt",
          bundles: ["assets", "web"],
        },
      ],
      packageOverrides: [],
    });

    await expect(
      generateThirdPartyLicenseManifest({
        configFile: fixture.configFile,
        packageManifests: [{ bundle: "web", path: fixture.appManifest }],
      }),
    ).rejects.toThrow("duplicate custom notice for duplicate-asset");
  });
});

describe("fetchWithRetry", () => {
  const network = (answers: ReadonlyArray<number | "drop">) => {
    const waits: number[] = [];
    let calls = 0;
    return {
      waits,
      calls: () => calls,
      options: {
        firstWaitMs: 10,
        sleep: async (ms: number) => {
          waits.push(ms);
        },
        fetch: async () => {
          const answer = answers[Math.min(calls, answers.length - 1)] ?? 200;
          calls += 1;
          if (answer === "drop") throw new TypeError("fetch failed");
          return new Response("{}", { status: answer });
        },
      },
    };
  };

  it("tries again after dropped connections and server errors, waiting longer each time", async () => {
    const net = network(["drop", 503, "drop", 200]);
    const response = await fetchWithRetry("https://example.test/a.json", net.options);
    expect(response.status).toBe(200);
    expect(net.calls()).toBe(4);
    expect(net.waits).toEqual([10, 20, 40]);
  });

  it("returns a 4xx answer at once", async () => {
    const net = network([404]);
    expect((await fetchWithRetry("https://example.test/a.json", net.options)).status).toBe(404);
    expect(net.calls()).toBe(1);
  });

  it("gives up after the last try and keeps the last failure as the cause", async () => {
    const net = network(["drop"]);
    const failure = await fetchWithRetry("https://example.test/a.json", {
      ...net.options,
      attempts: 3,
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe(
      "Could not fetch https://example.test/a.json after 3 tries.",
    );
    expect((failure as Error).cause).toBeInstanceOf(TypeError);
    expect(net.calls()).toBe(3);
    expect(net.waits).toEqual([10, 20]);
  });
});
