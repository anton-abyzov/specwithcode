import * as NodeFS from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  classifyIgnored,
  isRebuildableBuildOutputDir,
  onlyRebuildableIgnores,
  verifyRebuildableBuildOutput,
} from "./worktreeCleanupWalks.ts";

const tempDirs: Array<string> = [];

async function makeTempDir(): Promise<string> {
  const dir = await NodeFS.mkdtemp(NodePath.join(NodeOS.tmpdir(), "worktree-walks-"));
  tempDirs.push(dir);
  return dir;
}

async function writeFile(root: string, rel: string, content = "x"): Promise<string> {
  const full = NodePath.join(root, rel);
  await NodeFS.mkdir(NodePath.dirname(full), { recursive: true });
  await NodeFS.writeFile(full, content);
  return full;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await NodeFS.chmod(dir, 0o755).catch(() => undefined);
    await NodeFS.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe("isRebuildableBuildOutputDir", () => {
  it("matches strictly allowlisted build output directories only", () => {
    for (const allowed of [
      "dist/",
      "apps/web/dist/",
      "apps/desktop/dist-electron/",
      "docs-site/.astro/",
      ".build/",
      "packages/native/.build/",
      ".generated/",
      "packages/contracts/.generated/",
      "plugins/specweave/lib/",
      "repositories/anton-abyzov/specweave/plugins/specweave/lib/",
    ]) {
      expect(isRebuildableBuildOutputDir(allowed), allowed).toBe(true);
    }

    for (const blocked of [
      "dist",
      "build/",
      "apps/web/build/",
      ".artifacts/",
      "apps/web/.artifacts/",
      "lib/",
      "src/lib/",
      "plugins/a/b/lib/",
      "reports/",
      ".cache/",
      "dist/sub/",
    ]) {
      expect(isRebuildableBuildOutputDir(blocked), blocked).toBe(false);
    }
  });
});

describe("verifyRebuildableBuildOutput & classifyIgnored", () => {
  it("accepts clean build outputs including compiled secret-named assets and relative internal symlinks", async () => {
    const root = await makeTempDir();
    await writeFile(root, "apps/web/dist/index.html", "<html></html>");
    await writeFile(root, "apps/web/dist/assets/useSecretsGate-D8a91c.js", "export {};");
    await writeFile(root, "apps/web/dist/assets/useSecretsGate-D8a91c.js.map", "{}");
    await writeFile(root, "apps/web/dist/assets/credentials-manager.d.ts", "export type X = 1;");
    await writeFile(root, "apps/web/dist/assets/favicon.png", "png");
    await writeFile(root, "apps/web/dist/assets/chime.mp3", "mp3");
    await writeFile(root, "apps/desktop/dist-electron/main.cjs", "module.exports = {};");
    await writeFile(root, "docs/.astro/types.d.ts", "export {};");
    await writeFile(root, ".generated/schema.js", "export {};");
    await writeFile(root, "plugins/specweave/lib/index.js", "export {};");
    await writeFile(root, ".build/arm64-apple-macosx/debug/App", "bin");
    // SwiftPM creates relative internal symlinks inside `.build/`.
    await NodeFS.symlink("arm64-apple-macosx/debug", NodePath.join(root, ".build", "debug"));
    await writeFile(root, "tsconfig.tsbuildinfo", "{}");

    const entries = [
      "apps/web/dist/",
      "apps/desktop/dist-electron/",
      "docs/.astro/",
      ".generated/",
      "plugins/specweave/lib/",
      ".build/",
      "tsconfig.tsbuildinfo",
    ];
    const result = await classifyIgnored(root, entries);
    expect(result).toEqual({ other: [], media: [] });
    expect(await onlyRebuildableIgnores(root, `${entries.join("\0")}\0`)).toBe(true);
  });

  it("fails closed on .env, keys, non-code secret files, nested repos, forbidden subdirs, and bad symlinks", async () => {
    const outside = await makeTempDir();
    const outsideFile = await writeFile(outside, "outside.txt", "keep");

    const cases: ReadonlyArray<{
      readonly name: string;
      readonly setup: (root: string) => Promise<void>;
    }> = [
      {
        name: ".env inside dist",
        setup: async (root) => {
          await writeFile(root, "dist/.env.local", "SECRET=1");
        },
      },
      {
        name: "private key inside dist",
        setup: async (root) => {
          await writeFile(root, "dist/cert.pem", "key");
        },
      },
      {
        name: "non-code secrets.json inside dist",
        setup: async (root) => {
          await writeFile(root, "dist/secrets.json", "{}");
        },
      },
      {
        name: "nested .git dir inside dist",
        setup: async (root) => {
          await writeFile(root, "dist/sub/.git/HEAD", "ref: refs/heads/main");
        },
      },
      {
        name: "nested .git file inside dist",
        setup: async (root) => {
          await writeFile(root, "dist/sub/.git", "gitdir: /tmp/x");
        },
      },
      {
        name: "nested bare repo inside dist",
        setup: async (root) => {
          await writeFile(root, "dist/bare/HEAD", "ref: refs/heads/main");
          await NodeFS.mkdir(NodePath.join(root, "dist/bare/objects"), { recursive: true });
          await NodeFS.mkdir(NodePath.join(root, "dist/bare/refs"), { recursive: true });
        },
      },
      {
        name: "reports subdir inside dist",
        setup: async (root) => {
          await writeFile(root, "dist/reports/out.txt", "report");
        },
      },
      {
        name: ".specweave subdir inside dist",
        setup: async (root) => {
          await writeFile(root, "dist/.specweave/spec.md", "spec");
        },
      },
      {
        name: "escaping relative symlink inside dist",
        setup: async (root) => {
          await writeFile(root, "escape.txt", "keep");
          await NodeFS.mkdir(NodePath.join(root, "dist"), { recursive: true });
          await NodeFS.symlink("../escape.txt", NodePath.join(root, "dist/link.js"));
        },
      },
      {
        name: "absolute symlink inside dist (even pointing inside dist)",
        setup: async (root) => {
          const inner = await writeFile(root, "dist/real.js", "export {};");
          await NodeFS.symlink(inner, NodePath.join(root, "dist/abs.js"));
        },
      },
      {
        name: "broken symlink inside dist",
        setup: async (root) => {
          await NodeFS.mkdir(NodePath.join(root, "dist"), { recursive: true });
          await NodeFS.symlink("missing.js", NodePath.join(root, "dist/dangling.js"));
        },
      },
      {
        name: "symlink replacing dist itself",
        setup: async (root) => {
          await NodeFS.symlink(outside, NodePath.join(root, "dist"));
        },
      },
      {
        name: "symlink to external file inside dist",
        setup: async (root) => {
          await NodeFS.mkdir(NodePath.join(root, "dist"), { recursive: true });
          await NodeFS.symlink(outsideFile, NodePath.join(root, "dist/out.js"));
        },
      },
    ];

    for (const tc of cases) {
      const root = await makeTempDir();
      await tc.setup(root);
      expect(await verifyRebuildableBuildOutput(root, "dist/"), tc.name).toBe(false);
      const classified = await classifyIgnored(root, ["dist/"]);
      expect(classified.other, tc.name).toEqual(["dist"]);
      expect(await onlyRebuildableIgnores(root, "dist/\0"), tc.name).toBe(false);
    }
  });

  it("fails closed when build output exceeds the entry budget", async () => {
    const root = await makeTempDir();
    for (let i = 0; i < 6; i += 1) await writeFile(root, `dist/f${i}.js`, "x");
    expect(await verifyRebuildableBuildOutput(root, "dist/", { remaining: 5 })).toBe(false);
    expect(await classifyIgnored(root, ["dist/"], 5)).toEqual({ other: ["dist"], media: [] });
    expect(await onlyRebuildableIgnores(root, "dist/\0", 5)).toBe(false);
  });

  it("fails closed on unreadable build subdirectories", async () => {
    if (process.getuid?.() === 0) return;
    const root = await makeTempDir();
    const locked = NodePath.join(root, "dist/locked");
    await writeFile(root, "dist/locked/index.js", "x");
    await NodeFS.chmod(locked, 0o000);
    try {
      expect(await verifyRebuildableBuildOutput(root, "dist/")).toBe(false);
      expect(await classifyIgnored(root, ["dist/"])).toEqual({ other: ["dist"], media: [] });
    } finally {
      await NodeFS.chmod(locked, 0o755);
    }
  });

  it("keeps .artifacts, arbitrary lib/, and symlinked *.tsbuildinfo blocked", async () => {
    const root = await makeTempDir();
    await writeFile(root, ".artifacts/data.bin", "x");
    await writeFile(root, "lib/index.js", "x");
    await writeFile(root, "real.txt", "keep");
    await NodeFS.symlink("real.txt", NodePath.join(root, "evil.tsbuildinfo"));

    const classified = await classifyIgnored(root, [".artifacts/", "lib/", "evil.tsbuildinfo"]);
    expect(classified.other).toEqual(["data.bin", "index.js", "evil.tsbuildinfo"]);
    expect(await onlyRebuildableIgnores(root, ".artifacts/\0")).toBe(false);
    expect(await onlyRebuildableIgnores(root, "lib/\0")).toBe(false);
    expect(await onlyRebuildableIgnores(root, "evil.tsbuildinfo\0")).toBe(false);
  });
});
