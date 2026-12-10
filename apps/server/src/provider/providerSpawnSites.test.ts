// @effect-diagnostics nodeBuiltinImport:off - a structural test that reads server source files.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { describe, expect, it } from "vite-plus/test";

import {
  NON_AGENT_PROVIDER_SPAWNS,
  PROCESS_SPAWN_PATTERN,
  PROVIDER_PROCESS_SPAWN_SITES,
  PROVIDER_SPAWN_SCAN_DIRECTORIES,
  SPECWEAVE_AGENT_ENVIRONMENT_ADAPTERS,
} from "./providerSpawnSites.ts";

const sourceRoot = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const read = (path: string) => NodeFS.readFileSync(NodePath.join(sourceRoot, path), "utf8");
const isProductionSource = (path: string) =>
  /\.(?:[cm]?[jt]s)$/.test(path) &&
  !/\.test\.|\.testkit\.|\.fixture\.|\.testFixtures\.|\/testing\/|\/testkit\//.test(path);

function listSources(directory: string): Array<string> {
  return NodeFS.readdirSync(NodePath.join(sourceRoot, directory), { withFileTypes: true }).flatMap(
    (entry) => {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) return listSources(path);
      return isProductionSource(path) ? [path] : [];
    },
  );
}

describe("provider spawn sites", () => {
  it("classify every process spawn in the provider directories", () => {
    // A new spawn fails here until it is listed as a provider spawn site
    // (and applies the helper) or as a probe that runs no agent.
    const classified = new Set([
      ...Object.keys(PROVIDER_PROCESS_SPAWN_SITES),
      ...Object.keys(NON_AGENT_PROVIDER_SPAWNS),
    ]);
    const spawning = PROVIDER_SPAWN_SCAN_DIRECTORIES.flatMap(listSources).filter((path) =>
      PROCESS_SPAWN_PATTERN.test(read(path)),
    );
    expect(spawning.filter((path) => !classified.has(path))).toEqual([]);
    // Stale entries would hide a removed or renamed site.
    expect([...classified].filter((path) => !spawning.includes(path))).toEqual([]);
  });

  it("give every per-thread agent process SpecWeave's thread environment", () => {
    // A new adapter fails here until it applies the variables or is listed
    // as an exception with the reason it has no process of its own.
    const adapters = listSources("orchestration-v2/Adapters").filter((path) =>
      path.endsWith("AdapterV2.ts"),
    );
    expect(Object.keys(SPECWEAVE_AGENT_ENVIRONMENT_ADAPTERS).toSorted()).toEqual(
      [...adapters, "provider/Drivers/MuseDriver.ts"].toSorted(),
    );
    const missing = Object.entries(SPECWEAVE_AGENT_ENVIRONMENT_ADAPTERS).flatMap(
      ([adapter, entry]) =>
        entry.site === null || read(entry.site).includes(entry.marker) ? [] : [adapter],
    );
    expect(missing).toEqual([]);
    const exceptions = Object.entries(SPECWEAVE_AGENT_ENVIRONMENT_ADAPTERS)
      .filter(([, entry]) => entry.site === null)
      .map(([adapter]) => adapter);
    expect(exceptions.toSorted()).toEqual([
      "orchestration-v2/Adapters/CursorAdapterV2.ts",
      "orchestration-v2/Adapters/OpenCode2AdapterV2.ts",
    ]);
  });

  it("set SpecWeave's thread variables only through the helper", () => {
    const handSet = PROVIDER_SPAWN_SCAN_DIRECTORIES.flatMap(listSources).filter(
      (path) =>
        path !== "provider/RuntimeInstructions.ts" &&
        /\bSPECWEAVE_(?:STUDIO_THREAD_ID|TOOL|MODEL)\s*:/.test(read(path)),
    );
    expect(handSet).toEqual([]);
  });
});
