// @effect-diagnostics nodeBuiltinImport:off -- the start moves real folders in a temp directory.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import * as Effect from "effect/Effect";

import * as ServerConfig from "../config.ts";
import { MANAGED_WORKSPACES_ENV } from "./ManagedWorkspacesRoot.ts";
import { start } from "./ManagedWorkspaceStartup.ts";

let dir: string;
const previous = process.env[MANAGED_WORKSPACES_ENV];
beforeEach(() => {
  dir = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "persi-start-")));
  process.env[MANAGED_WORKSPACES_ENV] = NodePath.join(dir, "Persi", "Projects");
});
afterEach(() => {
  if (previous === undefined) delete process.env[MANAGED_WORKSPACES_ENV];
  else process.env[MANAGED_WORKSPACES_ENV] = previous;
  NodeFS.rmSync(dir, { recursive: true, force: true });
});

const run = (stateFolder: string) => {
  const baseDir = NodePath.join(dir, ".specwithcode");
  const config = ServerConfig.ServerConfig.of({
    baseDir,
    stateDir: NodePath.join(baseDir, stateFolder),
  } as never);
  return Effect.runPromise(start.pipe(Effect.provideService(ServerConfig.ServerConfig, config)));
};

it("moves workspaces only for the installed app's database, never a dev server's (1729)", async () => {
  const old = NodePath.join(dir, ".specwithcode", "project-workspaces", "p1");
  NodeFS.mkdirSync(old, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(old, "a.txt"), "a");
  await run("dev");
  expect(NodeFS.lstatSync(old).isDirectory()).toBe(true);
  expect(NodeFS.existsSync(NodePath.join(dir, "Persi"))).toBe(false);
  await run("userdata");
  expect(NodeFS.lstatSync(old).isSymbolicLink()).toBe(true);
  expect(NodeFS.readFileSync(NodePath.join(dir, "Persi", "Projects", "p1", "a.txt"), "utf8")).toBe(
    "a",
  );
});
