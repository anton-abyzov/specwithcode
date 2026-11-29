import { expect, it } from "vite-plus/test";
import type { NativeConnectionsSnapshot } from "@specweave-studio/contracts";

import {
  applyRefusal,
  machineAdd,
  machineRefusal,
  needsSignInStep,
  saveLabel,
  signInCommands,
  toolChoices,
  whereSentence,
  type ServerDraft,
} from "./addServer.logic";

const snapshot = (extra: Partial<NativeConnectionsSnapshot> = {}): NativeConnectionsSnapshot => ({
  observedAt: "2026-11-28T00:00:00Z",
  runtime: "unverified",
  truncated: false,
  sources: [],
  connections: [],
  plugins: [],
  otherTools: [
    { tool: "claude-desktop", status: "read", connections: [] },
    { tool: "gemini", status: "read", connections: [] },
    { tool: "cursor", status: "missing", connections: [] },
  ],
  moreTools: [
    { tool: "antigravity", status: "read", connections: [] },
    { tool: "a-tool-from-the-future", status: "read", connections: [] },
  ],
  ...extra,
});
const web: ServerDraft = {
  name: "higgsfield",
  kind: "http",
  server: { url: "https://mcp.higgsfield.ai/mcp" },
};
const program: ServerDraft = { name: "docs", kind: "stdio", server: { command: "npx" } };

it("pre-ticks every installed tool that takes a web address, Antigravity included", () => {
  expect(toolChoices(snapshot(), "http")).toEqual([
    { tool: "codex", accepted: true },
    { tool: "claude", accepted: true },
    { tool: "claude-desktop", accepted: false },
    { tool: "gemini", accepted: true },
    { tool: "antigravity", accepted: true },
  ]);
  expect(toolChoices(snapshot(), "stdio").every((choice) => choice.accepted)).toBe(true);
});

it("gives the sign-in command per tool from the server's final name", () => {
  expect(signInCommands("my-renamed-server", ["claude", "codex", "gemini", "cursor"]))
    .toMatchInlineSnapshot(`
      [
        {
          "command": "claude mcp login my-renamed-server",
          "tool": "claude",
        },
        {
          "command": "codex mcp login my-renamed-server",
          "tool": "codex",
        },
      ]
    `);
  expect(needsSignInStep(web)).toBe(true);
  expect(needsSignInStep(program)).toBe(false);
  expect(needsSignInStep({ ...web, server: { ...web.server, headers: { A: "b" } } })).toBe(false);
});

it("says why a machine cannot be ticked", () => {
  const facts = {
    label: "Studio",
    connected: true,
    canChange: true,
    snapshot: snapshot(),
    failed: false,
  };
  expect(machineRefusal(facts)).toBeNull();
  expect(machineRefusal({ ...facts, connected: false })?.text).toBe("{machine} is offline");
  expect(machineRefusal({ ...facts, canChange: false })?.text).toBe(
    "This sign-in cannot change files on {machine}",
  );
  expect(machineRefusal({ ...facts, snapshot: null })?.text).toBe("Checking {machine}…");
  expect(machineRefusal({ ...facts, snapshot: null, failed: true })?.text).toBe(
    "{machine} did not answer",
  );
  const { plugins: _plugins, ...legacy } = snapshot();
  expect(machineRefusal({ ...facts, snapshot: legacy })?.text).toBe(
    "Update SpecWithCode on {machine} to add servers from here.",
  );
});

it("sends each machine only the ticked tools it has", () => {
  const bare = snapshot({ otherTools: [], moreTools: [] });
  expect(machineAdd(web, ["claude", "gemini", "antigravity"], bare, "Studio")).toEqual({
    ok: true,
    input: { action: "add", name: "higgsfield", tools: ["claude"], server: web.server },
  });
  expect(machineAdd(web, ["gemini"], bare, "Studio")).toEqual({
    ok: false,
    reason: {
      text: "None of the ticked AI tools is installed on {machine}.",
      values: { machine: "Studio" },
    },
  });
});

it("words a taken name and the places a server goes", () => {
  expect(applyRefusal("exists", "x", "Studio", "higgsfield").text).toContain("will be skipped");
  expect(applyRefusal("write_failed", "No.", "Studio", "a")).toEqual({
    text: "{machine}: {message}",
    values: { machine: "Studio", message: "No." },
  });
  expect(whereSentence("Laptop", [], "en")).toEqual({
    text: "On {machine} only.",
    values: { machine: "Laptop" },
  });
  expect(whereSentence("Laptop", ["Studio", "Mini"], "en").values).toEqual({
    machines: "Laptop, Studio, and Mini",
  });
  expect(saveLabel(["Laptop", "Studio"], "en").values).toEqual({ machines: "Laptop and Studio" });
});
