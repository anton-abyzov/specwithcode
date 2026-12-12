// @effect-diagnostics nodeBuiltinImport:off - Standalone Node CLI reads and writes the ratchet file.
import * as NodeFS from "node:fs";

import {
  promptLayerSizes,
  promptSizeViolations,
  TOOLKIT_MODULES,
  toolSizes,
} from "../src/mcp/promptSize.ts";

function printLine(line: string) {
  process.stdout.write(`${line}\n`);
}

const baselinePath = new URL("../../../scripts/prompt-size.baseline.json", import.meta.url);
const args = new Set(process.argv.slice(2));
const sizes = promptLayerSizes();
const total = Object.values(sizes).reduce((sum, size) => sum + size, 0);

if (args.has("--write")) {
  NodeFS.writeFileSync(baselinePath, `${JSON.stringify(sizes, null, 2)}\n`);
  printLine(`Recorded ${Object.keys(sizes).length} ceilings, total ${total} characters.`);
  process.exit(0);
}

const ceilings: Record<string, number> = JSON.parse(NodeFS.readFileSync(baselinePath, "utf8"));
for (const [layer, size] of Object.entries(sizes)) {
  const ceiling = ceilings[layer];
  const room = ceiling === undefined ? "no ceiling" : `ceiling ${ceiling}`;
  printLine(`${String(size).padStart(7)}  ${layer}  (${room})`);
}
printLine(`${String(total).padStart(7)}  total`);

if (args.has("--tools")) {
  const tools = Object.values(TOOLKIT_MODULES)
    .flatMap((module) => toolSizes(module))
    .toSorted((a, b) => b.description + b.schema - (a.description + a.schema))
    .slice(0, 25);
  printLine("\nLargest tools (description + schema):");
  for (const tool of tools) {
    printLine(
      `${String(tool.description).padStart(7)} + ${String(tool.schema).padStart(6)}  ${tool.name}`,
    );
  }
}

if (args.has("--check")) {
  const violations = promptSizeViolations(sizes, ceilings);
  if (violations.length > 0) {
    process.stderr.write(
      `\nPrompt size grew:\n${violations.map((line) => `  ${line}`).join("\n")}\n` +
        "Cut the text, or run with --write and say why in the commit message.\n",
    );
    process.exitCode = 1;
  }
}
