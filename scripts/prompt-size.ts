#!/usr/bin/env node
// What the fixed instruction text and tool definitions cost, per layer (1757).
//
//   node scripts/prompt-size.ts            print every layer and the total
//   node scripts/prompt-size.ts --tools    also print the 25 largest tools
//   node scripts/prompt-size.ts --check    exit 1 when a layer is above its ceiling
//   node scripts/prompt-size.ts --write    record the current sizes as the ceilings
//
// Ceilings live in scripts/prompt-size.baseline.json. Lower them with --write
// after a cut; raise one only with the reason in the commit message.
import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";

import {
  promptLayerSizes,
  promptSizeViolations,
  TOOLKIT_MODULES,
  toolSizes,
} from "../apps/server/src/mcp/promptSize.ts";

const baselinePath = NodeURL.fileURLToPath(new URL("./prompt-size.baseline.json", import.meta.url));
const args = new Set(process.argv.slice(2));
const sizes = promptLayerSizes();
const total = Object.values(sizes).reduce((sum, size) => sum + size, 0);

if (args.has("--write")) {
  NodeFS.writeFileSync(baselinePath, `${JSON.stringify(sizes, null, 2)}\n`);
  console.log(`Recorded ${Object.keys(sizes).length} ceilings, total ${total} characters.`);
  process.exit(0);
}

const ceilings: Record<string, number> = JSON.parse(NodeFS.readFileSync(baselinePath, "utf8"));
for (const [layer, size] of Object.entries(sizes)) {
  const ceiling = ceilings[layer];
  const room = ceiling === undefined ? "no ceiling" : `ceiling ${ceiling}`;
  console.log(`${String(size).padStart(7)}  ${layer}  (${room})`);
}
console.log(`${String(total).padStart(7)}  total`);

if (args.has("--tools")) {
  const tools = Object.values(TOOLKIT_MODULES)
    .flatMap((module) => toolSizes(module))
    .toSorted((a, b) => b.description + b.schema - (a.description + a.schema))
    .slice(0, 25);
  console.log("\nLargest tools (description + schema):");
  for (const tool of tools) {
    console.log(
      `${String(tool.description).padStart(7)} + ${String(tool.schema).padStart(6)}  ${tool.name}`,
    );
  }
}

if (args.has("--check")) {
  const violations = promptSizeViolations(sizes, ceilings);
  if (violations.length > 0) {
    console.error(`\nPrompt size grew:\n${violations.map((line) => `  ${line}`).join("\n")}`);
    console.error("Cut the text, or run with --write and say why in the commit message.");
    process.exit(1);
  }
}
