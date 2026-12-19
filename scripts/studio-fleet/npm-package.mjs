#!/usr/bin/env node
/**
 * Builds the Persi and legacy npm packages from a published release's runtime
 * archive (`studio-<version>-<sha12>.tar.gz`, the one the fleet installer
 * verifies), so `npm i -g persi` runs the same bytes on Node 22.
 *
 *   node scripts/studio-fleet/npm-package.mjs --archive <runtime.tar.gz> \
 *     --sha256 <hex from SHA256SUMS> --output-dir <new dir> [--package persi|specwithcode]
 *
 * The runtime archive is platform independent apart from its manifest: its
 * native dependencies carry prebuilds for darwin and linux on x64 and arm64.
 * The archive keeps them in pnpm's symlinked store, and npm drops symlinks
 * and nested node_modules when it packs a folder, so this script copies the
 * dependency closure into a flat node_modules and writes the npm tarball
 * itself (`npm publish <tarball>` uploads it byte for byte).
 *
 * Source maps are left out. The manifest is reduced to the fields
 * ServerReleaseManifest reads, so the server reports its source commit.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export function npmBins(packageName) {
  // npm links commands into one shared prefix. Neither package may own the other's links.
  if (packageName === "persi") return ["persi"];
  if (packageName === "specwithcode") return ["specwithcode", "specweave-studio"];
  throw new Error(`Unknown npm package: ${packageName}`);
}

// The server's own range (apps/server/package.json), which its node:sqlite check enforces.
// The runtime archive carries the workspace's pinned build version instead, which is
// stricter than what users need: Node 22.19 printed EBADENGINE on install.
export const NPM_NODE_ENGINES = "^22.16 || ^23.11 || >=24.10";
const EXCLUDED_FILE = /\.map$/;

/** Every package reachable from `roots`, read from pnpm's store beside each package. */
export function dependencyClosure(nodeModules, roots) {
  const packages = new Map(); // "name@version" -> { name, version, dir, parent }
  const queue = roots.map((root) => ({ link: path.join(nodeModules, root), parent: null }));
  while (queue.length > 0) {
    const { link, parent } = queue.shift();
    const dir = fs.realpathSync(link);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    const key = `${manifest.name}@${manifest.version}`;
    if (packages.has(key)) continue;
    packages.set(key, { name: manifest.name, version: manifest.version, dir, parent });
    const store = dir.slice(0, dir.lastIndexOf(`${path.sep}node_modules${path.sep}`) + 14);
    const wanted = { ...manifest.optionalDependencies, ...manifest.dependencies };
    for (const dependency of Object.keys(wanted)) {
      const candidate = path.join(store, dependency);
      // An optional platform package the store never received is simply absent.
      if (fs.existsSync(candidate)) queue.push({ link: candidate, parent: manifest.name });
    }
  }
  return [...packages.values()];
}

/**
 * Hoists each package to node_modules/<name>. The first version reached wins
 * the top level (roots come first); another version of the same name is
 * nested under the package that asked for it.
 */
export function flatLayout(closure) {
  const top = new Map();
  const layout = [];
  for (const entry of closure) {
    const hoisted = top.get(entry.name);
    if (hoisted === undefined) {
      top.set(entry.name, entry.version);
      layout.push({ ...entry, target: path.join("node_modules", entry.name) });
    } else if (hoisted !== entry.version) {
      if (entry.parent === null) throw new Error(`Root ${entry.name} appears in two versions`);
      layout.push({
        ...entry,
        target: path.join("node_modules", entry.parent, "node_modules", entry.name),
      });
    }
  }
  return layout;
}

function copyTree(source, target) {
  fs.mkdirSync(target, { recursive: true });
  for (const item of fs.readdirSync(source, { withFileTypes: true })) {
    if (item.name === "node_modules") continue;
    const from = path.join(source, item.name);
    const to = path.join(target, item.name);
    const stat = fs.statSync(from); // follows links: the copy holds no symlinks
    if (stat.isDirectory()) copyTree(from, to);
    else if (stat.isFile() && !EXCLUDED_FILE.test(item.name)) {
      fs.copyFileSync(from, to);
      fs.chmodSync(to, stat.mode & 0o111 ? 0o755 : 0o644);
    }
  }
}

function readme(version, packageName) {
  const install =
    packageName === "persi"
      ? "Install the CLI and check its version."
      : "This compatibility package keeps existing fleet scripts working. For new installs, use Persi.";
  return `# Persi

Persi runs coding agents across your machines. This package includes the server and CLI (version ${version}) for macOS and Linux. It requires Node.js 22.16 or newer (23.11+ or 24.10+).

${install}

\`\`\`sh
npm i -g persi
persi --version
\`\`\`

To connect this machine over Tailscale, copy the environment ID from Settings > Machines on your main machine. The invite authorizes that machine to manage access here.

\`\`\`sh
persi service install
persi fleet invite --coordinator '<main-machine-environment-id>'
\`\`\`

On your main machine, paste the join line into Settings > Machines > Add a machine, or run
\`persi fleet add <line>\`.

Persi is open source under the MIT License. Third-party code keeps its own license. See THIRD_PARTY_NOTICES.md.
`;
}

/** owner/name, as GITHUB_REPOSITORY gives it. npm refuses a trusted publish whose package.json
 * names another repository than the one the run is in, so the workflow passes its own. */
const DEFAULT_REPOSITORY = "anton-abyzov/persi";

export function build({
  archive,
  sha256,
  outputDir,
  repository = DEFAULT_REPOSITORY,
  packageName = "persi",
  legacyDeprecated = false,
}) {
  const bins = npmBins(packageName);
  if (!/^[\w.-]+\/[\w.-]+$/u.test(repository))
    throw new Error(`--repository must be owner/name, not ${JSON.stringify(repository)}`);
  const digest = createHash("sha256").update(fs.readFileSync(archive)).digest("hex");
  if (digest !== sha256.toLowerCase())
    throw new Error(`${archive} does not match the given SHA-256`);
  if (fs.existsSync(outputDir)) throw new Error(`${outputDir} already exists`);
  const work = path.join(outputDir, "extract");
  const pkg = path.join(outputDir, "package");
  fs.mkdirSync(work, { recursive: true });
  execFileSync("tar", ["-xzf", archive, "-C", work]);
  const release = JSON.parse(fs.readFileSync(path.join(work, "studio-manifest.json"), "utf8"));
  const runtime = JSON.parse(fs.readFileSync(path.join(work, "package.json"), "utf8"));

  fs.mkdirSync(pkg);
  for (const item of fs.readdirSync(work, { withFileTypes: true })) {
    if (["node_modules", "package.json", "studio-manifest.json"].includes(item.name)) continue;
    const from = path.join(work, item.name);
    if (item.isDirectory()) copyTree(from, path.join(pkg, item.name));
    else if (item.isFile() && !EXCLUDED_FILE.test(item.name)) {
      fs.copyFileSync(from, path.join(pkg, item.name));
    }
  }
  fs.chmodSync(path.join(pkg, "bin.mjs"), 0o755);
  const layout = flatLayout(
    dependencyClosure(path.join(work, "node_modules"), release.runtimeRoots),
  );
  for (const entry of layout) copyTree(entry.dir, path.join(pkg, entry.target));

  fs.writeFileSync(
    path.join(pkg, "studio-manifest.json"),
    `${JSON.stringify({ schemaVersion: 1, product: release.product, version: release.version, sourceCommit: release.sourceCommit, distribution: "npm" }, null, 2)}\n`,
  );
  fs.writeFileSync(path.join(pkg, "README.md"), readme(release.version, packageName));
  const manifest = {
    name: packageName,
    version: release.version,
    description: "Run coding agents across your machines with the Persi server and CLI.",
    license: "MIT",
    type: "module",
    homepage: "https://persi.dev",
    repository: { type: "git", url: `git+https://github.com/${repository}.git` },
    bin: Object.fromEntries(bins.map((bin) => [bin, "bin.mjs"])),
    engines: { node: NPM_NODE_ENGINES },
    os: ["darwin", "linux"],
    cpu: ["x64", "arm64"],
  };
  // npm deprecation applies to versions already published. Carry it forward only after cutover.
  if (packageName === "specwithcode" && legacyDeprecated) {
    manifest.deprecated = "Use 'persi' instead: npm i -g persi";
  }
  if (runtime.version !== release.version) throw new Error("Runtime package and manifest disagree");
  fs.writeFileSync(path.join(pkg, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  fs.rmSync(work, { recursive: true, force: true });

  const tarball = path.join(outputDir, `${packageName}-${release.version}.tgz`);
  // --owner/--group, unlike bsdtar's --uid/--gid, are also understood by GNU tar on Linux.
  execFileSync(
    "tar",
    ["-czf", tarball, "--owner", "0", "--group", "0", "-C", outputDir, "package"],
    {
      env: { ...process.env, COPYFILE_DISABLE: "1" },
    },
  );
  return { tarball, packageDir: pkg, version: release.version, packages: layout.length };
}

// The real path: reached through a link (macOS /tmp), a plain comparison never matched and the
// command exited 0 without building anything.
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      package: { type: "string" },
      "legacy-deprecated": { type: "boolean" },
      archive: { type: "string" },
      sha256: { type: "string" },
      "output-dir": { type: "string" },
      repository: { type: "string" },
    },
  });
  if (!values.archive || !values.sha256 || !values["output-dir"]) {
    console.error(
      "usage: npm-package.mjs --archive <runtime.tar.gz> --sha256 <hex> --output-dir <new dir> [--package persi|specwithcode] [--legacy-deprecated] [--repository <owner/name>]",
    );
    process.exit(2);
  }
  const result = build({
    packageName: values.package,
    legacyDeprecated: values["legacy-deprecated"],
    archive: values.archive,
    sha256: values.sha256,
    outputDir: path.resolve(values["output-dir"]),
    ...(values.repository ? { repository: values.repository } : {}),
  });
  console.log(JSON.stringify(result, null, 2));
}
