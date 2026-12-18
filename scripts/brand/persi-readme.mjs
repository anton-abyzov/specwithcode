// See assets/readme/README.md for the separate capture of the interactive example.
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const sharp = createRequire(import.meta.url)("sharp");
const assets = new URL("../../assets/", import.meta.url);
const checking = process.argv.includes("--check");
const kit = process.argv.slice(2).find((arg) => !arg.startsWith("-"));

async function output(name, bytes) {
  const target = new URL("readme/" + name, assets);
  if (!checking) return writeFile(target, bytes);
  if (!(await readFile(target)).equals(bytes)) {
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
