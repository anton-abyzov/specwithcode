// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - Plain guard the icon generator scripts call before any Effect runtime exists.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

// The shipped production icons come from the Persi icon kit, not from the
// SpecWithCode masters in assets/brand. While brand.json carries
// `generatorLock`, the icon generators refuse to write, so nobody draws the
// old mark over the kit by accident.
const BRAND_SETTINGS = NodePath.resolve(import.meta.dirname, "../../assets/brand/brand.json");

export function readBrandGeneratorLock(settingsPath = BRAND_SETTINGS): string | undefined {
  const settings = JSON.parse(NodeFS.readFileSync(settingsPath, "utf8")) as {
    readonly generatorLock?: unknown;
  };
  return typeof settings.generatorLock === "string" && settings.generatorLock.trim() !== ""
    ? settings.generatorLock
    : undefined;
}

export function exitIfBrandGeneratorLocked(script: string): void {
  const lock = readBrandGeneratorLock();
  if (lock === undefined) return;
  console.error(`Refusing to run ${script}: ${lock}`);
  process.exit(1);
}
