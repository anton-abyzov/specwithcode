import { describe, expect, it } from "vite-plus/test";

import { processDetailLabel, runtimeProgram } from "./ProcessLabels.ts";

describe("runtimeProgram", () => {
  it.each([
    ["node", "node /w/node_modules/typescript/bin/tsc --noEmit -p apps/web", "tsc"],
    [
      "node",
      "/usr/local/bin/node --max-old-space-size=8192 /w/node_modules/vite-plus/bin/vp test",
      "vp",
    ],
    ["node", "node --require /w/hook.cjs /w/node_modules/vitest/dist/cli.js run", "vitest"],
    ["node", "node /w/node_modules/@scope/tool/bin/index.mjs", "tool"],
    ["node", "node /w/apps/server/dist/index.js", "server"],
    ["python3.12", "python3.12 -m pytest tests", "pytest"],
    ["python3", "python3 -I /w/scripts/measure.py /private/out", "measure"],
    ["bash", "bash scripts/release/release.sh status", "release"],
  ])("%s: %s", (name, command, program) => {
    expect(runtimeProgram(name, command)).toBe(program);
  });

  it("gives nothing for inline code, odd names and other programs", () => {
    expect(runtimeProgram("node", "node -e console.log(process.env.TOKEN)")).toBeUndefined();
    expect(runtimeProgram("python3", "python3 -c import\u00a0os")).toBeUndefined();
    expect(runtimeProgram("node", "node /w/my secret plan.js")).toBe("my");
    expect(runtimeProgram("node", "node https://example.test/?key=abc")).toBeUndefined();
    expect(runtimeProgram("du", "du -xk -d 2 .")).toBeUndefined();
    expect(runtimeProgram("node", undefined)).toBeUndefined();
  });
});

describe("processDetailLabel", () => {
  it("names Persi's own processes by what they do", () => {
    const label = (role: Parameters<typeof processDetailLabel>[0]["role"], command?: string) =>
      processDetailLabel({ name: "Persi Helper", role, command });
    expect(label("server")).toBe("Persi server");
    expect(label("window")).toBe("Persi app, main process");
    expect(label("monitor")).toBe("Resource monitor");
    expect(label("helper", "Persi Helper (Renderer) --type=renderer --lang=en")).toBe("Window");
    expect(label("helper", "Persi Helper (GPU) --type=gpu-process")).toBe("Graphics");
    expect(
      label(
        "helper",
        "Persi Helper --type=utility --utility-sub-type=network.mojom.NetworkService",
      ),
    ).toBe("Network");
    expect(label("helper", "cloudflared tunnel run")).toBe("Helper");
  });

  it("keeps the existing agent, terminal and preview words", () => {
    expect(processDetailLabel({ name: "claude", role: "agent", command: "claude --secret" })).toBe(
      "Agent session",
    );
    expect(processDetailLabel({ name: "zsh", role: "terminal", command: "zsh -l" })).toBe(
      "Terminal",
    );
    expect(
      processDetailLabel({
        name: "chrome-headless-shell",
        role: "preview-browser",
        command: "chrome-headless-shell --type=gpu-process",
      }),
    ).toBe("Preview GPU");
  });

  it("says which program a runtime runs and stays quiet otherwise", () => {
    expect(
      processDetailLabel({ name: "node", role: "other", command: "node /w/node_modules/.bin/tsc" }),
    ).toBe("runs tsc");
    expect(processDetailLabel({ name: "du", role: "other", command: "du -xk ." })).toBeUndefined();
  });
});
