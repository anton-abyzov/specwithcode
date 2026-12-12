// @effect-diagnostics nodeBuiltinImport:off - isolated Copilot fixtures.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import {
  copilotFailureTools,
  copilotRemoteMcpServerNames,
  readCopilotFailures,
  readCopilotSessionSignInFailures,
  updateCopilotFailures,
  withDisabledMcpServers,
} from "./CopilotMcpSignInGuard.ts";

describe("Copilot MCP sign-in guard", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "copilot-mcp-"));
  });
  afterEach(async () => {
    await NodeFSP.rm(dir, { recursive: true, force: true });
  });
  it("discovers remote names across malformed and valid configs and skips Authorization headers", async () => {
    await NodeFSP.mkdir(NodePath.join(dir, ".github"));
    await NodeFSP.writeFile(
      NodePath.join(dir, "mcp-config.json"),
      JSON.stringify({
        mcpServers: {
          one: { type: "http" },
          key: { url: "https://example.test", headers: { aUtHoRiZaTiOn: "key" } },
          local: { command: "local" },
        },
      }),
    );
    await NodeFSP.writeFile(NodePath.join(dir, ".mcp.json"), "{");
    await NodeFSP.writeFile(
      NodePath.join(dir, ".github/mcp.json"),
      JSON.stringify({ mcpServers: { one: { type: "sse" }, two: { url: "url" } } }),
    );
    expect(await copilotRemoteMcpServerNames(dir, dir)).toEqual(["one", "two"]);
    const spawn = {
      command: "copilot",
      args: ["--acp", "--disable-mcp-server", "one", "--disable-mcp-server=three"],
    };
    expect(withDisabledMcpServers(spawn, ["one", "two", "two", "three"]).args).toEqual([
      ...spawn.args,
      "--disable-mcp-server",
      "two",
    ]);
  });
  it("records all three errors only from the matching process log and keeps the reason on one line", async () => {
    const logs = NodePath.join(dir, "logs");
    await NodeFSP.mkdir(logs);
    const lines = [
      "MCP OAuth login did not complete",
      "could not start MCP OAuth login",
      "MCP OAuth authorization failed",
    ].map((msg, i) => msg + " " + JSON.stringify({ server_name: "server" + i, error: "one\ntwo" }));
    await NodeFSP.writeFile(
      NodePath.join(logs, "process-1.log"),
      ["sessionId=session-1", ...lines].join("\n"),
    );
    await NodeFSP.writeFile(
      NodePath.join(logs, "process-2.log"),
      "sessionId=session-10\n" + lines[0]!.replace("server0", "other"),
    );
    const failures = await readCopilotSessionSignInFailures(dir, "session-1", 0);
    expect(Object.keys(failures)).toEqual(["server0", "server1", "server2"]);
    expect(failures.server0?.reason).toBe("one two");
    expect(await readCopilotSessionSignInFailures(dir, "absent", 0)).toEqual({});
  });
  it("serializes records and clears per home across readers", async () => {
    const row = { reason: "Cancelled", failedAt: 123 };
    await Promise.all([
      updateCopilotFailures(dir, "a", { hf: row }),
      updateCopilotFailures(dir, "b", { hf: row }),
      updateCopilotFailures(dir, "a", { second: row }),
    ]);
    const tools = copilotFailureTools(dir);
    const entries = await tools.copilotFailures();
    const selected = entries.find((row) => row.name === "second")!;
    await tools.clearCopilotFailure("hf", selected.homeId);
    expect(await readCopilotFailures(dir, "a")).toEqual({ second: row });
    expect(await readCopilotFailures(dir, "b")).toEqual({ hf: row });
  });
});
