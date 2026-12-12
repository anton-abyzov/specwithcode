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
//
// Keep the typed CLI inside the server project. A static import here would
// include the server's source tree in the composite scripts project.
await import(new URL("../apps/server/scripts/prompt-size.ts", import.meta.url).href);
