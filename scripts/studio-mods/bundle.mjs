// Regenerate after updating a starter. Keep both files as text, never import mod code.
import { readFileSync, writeFileSync } from "node:fs";

const names = ["quota-gauge", "needs-me", "pr-radar", "headroom", "morning-brief", "focus-timer"];
const starters = names.map((name) => {
  const folder = new URL("../../examples/mods/" + name + "/", import.meta.url);
  return {
    manifest: readFileSync(new URL("mod.json", folder), "utf8"),
    source: readFileSync(new URL("register.js", folder), "utf8"),
  };
});
writeFileSync(
  new URL("../../apps/server/src/mods/starters.json", import.meta.url),
  JSON.stringify(starters, null, 2) + "\n",
);
