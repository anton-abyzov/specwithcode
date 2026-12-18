// @effect-diagnostics nodeBuiltinImport:off - reads the server's layer graph source.
import * as NodeFS from "node:fs";

import { describe, expect, it } from "@effect/vitest";

/**
 * The owner registry is a `Context.Reference` with a silent no-op default, and the thread index
 * degrades to bare ids without its sources. A wiring mistake in server.ts therefore fails no
 * test and shows no error: the leaderboard just loses its threads. These checks pin the places.
 */
const read = (relative: string) => NodeFS.readFileSync(new URL(relative, import.meta.url), "utf8");
const server = read("../server.ts");

/** The text from `start` to the first `end` after it. */
const block = (source: string, start: string, end: string) => {
  const from = source.indexOf(start);
  expect(from, `missing ${start}`).toBeGreaterThanOrEqual(0);
  const to = source.indexOf(end, from + start.length);
  expect(to, `missing ${end} after ${start}`).toBeGreaterThan(from);
  return source.slice(from, to);
};

describe("machine resource wiring in server.ts (1904)", () => {
  it("provides one owner registry beneath the runtime services and the routes", () => {
    expect(server.split("ProcessOwners.layer").length - 1).toBe(1);
    const application = block(server, "return layerServerApplication.pipe(", "\n    );\n");
    const runtime = application.indexOf("Layer.provideMerge(layerRuntimeServices)");
    const registry = application.indexOf("Layer.provide(ProcessOwners.layer)");
    expect(runtime).toBeGreaterThanOrEqual(0);
    // Later in the pipe is further down the graph: every layer above sees it.
    expect(registry).toBeGreaterThan(runtime);
  });

  it("builds the thread index with its thread source and serves the leaderboard above the preview browser", () => {
    const machineResources = block(server, "const layerMachineResources =", ");\n");
    expect(machineResources).toContain("ThreadOwnerIndex.layer.pipe(");
    expect(machineResources).toContain("Layer.provide(ThreadManagementService.layer)");
    expect(machineResources).toContain("Layer.provide(ProjectStore.layer)");
    expect(machineResources).toContain("Layer.provideMerge(MachineResources.layer)");
    // A second desktop telemetry receiver would open a second reader on its fd.
    expect(machineResources).not.toContain("DesktopTelemetryReceiver");

    const routes = block(server, "const layerMakeRoutes = ", "\n);\n");
    const leaderboard = routes.indexOf("layerMachineResources,");
    const browser = routes.indexOf("ServerBrowser.layer");
    expect(leaderboard).toBeGreaterThanOrEqual(0);
    // `PreviewProcessOwners` comes from the browser layer, provided further down the pipe.
    expect(browser).toBeGreaterThan(leaderboard);
  });

  it("keeps process ownership on replacement ACP, Pi fork and dedicated OpenCode launches", () => {
    const adapter = (name: string) => read(`../orchestration-v2/Adapters/${name}AdapterV2.ts`);
    expect(adapter("Acp").match(/provideService\(\s*CurrentProviderProcessOwner,/g)).toHaveLength(
      2,
    );
    expect(adapter("Pi")).toMatch(
      /CurrentProviderProcessOwner,\s*\{\s*threadId: forkInput.targetThreadId/,
    );
    expect(adapter("OpenCode")).toMatch(
      /connectToOpenCodeServer\([\s\S]*?CurrentProviderProcessOwner,\s*\{\s*threadId: input.threadId/,
    );
    expect(read("../provider/opencodeRuntime.ts")).toMatch(
      /superviseProviderProcess\(\s*Number\(child.pid\),\s*yield\* CurrentProviderProcessOwner/,
    );
  });

  it("serves the real handlers on the WebSocket", () => {
    const ws = read("../ws.ts");
    expect(ws).toContain("Layer.merge(MachineResourcesRpc.layerRpcHandlers)");
    expect(ws).not.toContain("is not implemented yet");
    expect(ws).toContain("Layer.succeed(MachineResources.MachineResources, machineResources)");
    expect(ws).toMatch(
      /Layer\.succeed\(\s*MachineResourceActions\.MachineResourceActions,\s*machineResourceActions/,
    );
    expect(server).toContain("Layer.merge(layerServerSettings, layerNativeTelemetry)");
    expect(server).not.toContain(
      "ServerEnvironment.layer.pipe(Layer.provideMerge(ServerSecretStore.layer))",
    );
  });
});
