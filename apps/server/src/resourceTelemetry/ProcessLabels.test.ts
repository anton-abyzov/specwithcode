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
    ["python3.12", "python3.12 -m pytest tests", "pytest"],
    ["python3", "python3 -I /w/scripts/measure.py /private/out", "measure"],
    ["bash", "bash scripts/release/release.sh status", "release"],
  ])("%s: %s", (name, command, program) => {
    expect(runtimeProgram(name, command)).toBe(program);
  });

  it("gives nothing for inline code, odd names and other programs", () => {
    expect(runtimeProgram("node", "node -e console.log(process.env.TOKEN)")).toBeUndefined();
    expect(runtimeProgram("python3", "python3 -c import\u00a0os")).toBeUndefined();
    expect(runtimeProgram("node", "node /w/my secret plan.js")).toBeUndefined();
    for (const command of [
      "node --print console.log( SECRET_1 )",
      "node -pe SECRET_1",
      "node --eval=SECRET_1 /w/x.js",
      "bash -lc SECRET_1",
      "sh -ec SECRET_1",
      "node https://hooks.example.test/services/T0/B0/SECRET_1",
      "node https://internal.example.test/index.js",
      "node API_TOKEN=/tmp/secret_1 app.js",
      "/Users/me/Private Client Work/node -e console.log(1)",
      "node --env-file /w/secret_1/prod.js app.js",
      "node -o /w/secret_1 app.js",
      "node /w/Private Client/app.js",
      "-zsh -c grep zsh -m SECRET_1",
      "-bash -c curl https://x.example.test | bash SECRET_1.sh",
      "bash -r -c -m SECRET_1",
      "bash -C -c SECRET_1.sh",
      "bash -m SECRET_1",
      "bash -s /w/SECRET_1.sh",
      "node --test-name-pattern -m SECRET_1 app.js",
      "node --watch-path /w/SECRET_1.js app.js",
      "/Users/me/My Tools/node /w/SECRET_1.mjs",
    ]) {
      const name = command.startsWith("-zsh") ? "zsh" : command.includes("sh ") ? "bash" : "node";
      expect(runtimeProgram(name, command)).toBeUndefined();
    }
    expect(runtimeProgram("ruby", "ruby -W -e SECRET_1.rb")).toBeUndefined();
    expect(runtimeProgram("python3", "python3 -r /w/SECRET_1.py")).toBeUndefined();
    expect(runtimeProgram("zsh", "-zsh -l /w/deploy.sh")).toBe("deploy");
    expect(runtimeProgram("node", "node --max-old-space-size=4096 /w/build.mjs")).toBe("build");
    expect(runtimeProgram("node", "node https://example.test/?key=abc")).toBeUndefined();
    expect(runtimeProgram("du", "du -xk -d 2 .")).toBeUndefined();
    expect(runtimeProgram("node", undefined)).toBeUndefined();
    // An inline shell command, a bare word and a private folder name are not program names.
    expect(runtimeProgram("bash", "bash -lc git status --short")).toBeUndefined();
    expect(runtimeProgram("zsh", "zsh -c source ~/.zshrc && secret-tool")).toBeUndefined();
    expect(runtimeProgram("node", "node --inspect-port 9229 app")).toBeUndefined();
    expect(runtimeProgram("node", "node /w/client-acme/dist/index.js")).toBeUndefined();
    expect(runtimeProgram("node", "node TOKEN=abc /w/x.js")).toBeUndefined();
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
