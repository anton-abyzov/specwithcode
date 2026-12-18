// See assets/readme/README.md for the separate capture of the interactive example.
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const sharp = createRequire(import.meta.url)("sharp");
const assets = new URL("../../assets/", import.meta.url);
const args = process.argv.slice(2);
const unknown = args.filter((arg) => arg.startsWith("-") && arg !== "--check");
if (unknown.length) {
  console.error("Unknown option: " + unknown.join(" ") + "\nUsage: persi-readme.mjs [--check] [wordmark-kit]");
  process.exit(2);
}
const checking = args.includes("--check");
const kit = args.find((arg) => !arg.startsWith("-"));

async function output(name, bytes) {
  const target = new URL("readme/" + name, assets);
  if (!checking) return writeFile(target, bytes);
  const current = await readFile(target).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (current === null) {
    console.error("Missing GitHub image: " + fileURLToPath(target));
    process.exitCode = 1;
  } else if (!current.equals(bytes)) {
    console.error("Stale GitHub image: " + fileURLToPath(target));
    process.exitCode = 1;
  }
}

for (const theme of ["light", "dark"]) {
  const mark = await readFile(new URL(`brand/persi-jarvis/mark-${theme}.svg`, assets));
  await output(`persi-jarvis-mark-${theme}.png`, await sharp(mark, { density: 576 }).png().toBuffer());

  // The wordmark kit also supplies the site's social image. Keep its exact rasterization.
  if (kit) {
    const stem = `persi-lockup-${theme}`;
    const master = await readFile(new URL(`brand/${stem}.svg`, assets));
    if (!master.equals(await readFile(join(kit, "lockup", stem + ".svg")))) {
      throw new Error(`The wordmark kit does not match assets/brand/${stem}.svg`);
    }
    await output(stem + ".png", await readFile(join(kit, "lockup", stem + "@2x.png")));
  }
}
