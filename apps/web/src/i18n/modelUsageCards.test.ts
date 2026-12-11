// @effect-diagnostics-next-line nodeBuiltinImport:off -- a test that reads source files.
import * as NodeFS from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- a test that reads source files.
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

import { de } from "./phrases/de";
import { es } from "./phrases/es";
import { fr } from "./phrases/fr";
import { ja } from "./phrases/ja";
import { ko } from "./phrases/ko";
import { pt } from "./phrases/pt";
import { ru } from "./phrases/ru";
import { zh } from "./phrases/zh";

const SETTINGS_DIR = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "..",
  "components",
  "settings",
);

const PHRASE_CATALOGS = { ru, es, "zh-CN": zh, ja, "pt-BR": pt, ko, de, fr } as const;

// The provider cards on Settings > Models (1804 AC-07). Read from source, so a phrase
// added to a card later cannot ship in English only.
const CARD_FILES = ["ProviderUsageLine.tsx", "ModelProviderStrip.tsx"];
const LITERAL = String.raw`("(?:[^"\\]|\\.)*")`;

const sourceOf = (file: string) => NodeFS.readFileSync(NodePath.join(SETTINGS_DIR, file), "utf8");

// The note the Tracks chip shows beside a spent subscription that still runs,
// read from its own source so a rename there is checked too.
const TRACKS_NOTES = [
  ...sourceOf("ModelTracksSettings.tsx").matchAll(
    new RegExp(String.raw`note:\s*status\.stillRuns\s*\?\s*tx\(\s*` + LITERAL, "g"),
  ),
].map((match) => JSON.parse(match[1]!) as string);

const CARD_PHRASES = [
  ...new Set([
    ...CARD_FILES.flatMap((file) => [
      ...[...sourceOf(file).matchAll(new RegExp(String.raw`\btx\(\s*` + LITERAL, "g"))].map(
        (match) => JSON.parse(match[1]!) as string,
      ),
      // Both arms of `tx(condition ? "..." : "...")`.
      ...[
        ...sourceOf(file).matchAll(
          new RegExp(
            String.raw`\btx\(\s*[^"'\x60()]*?\?\s*` + LITERAL + String.raw`\s*:\s*` + LITERAL,
            "g",
          ),
        ),
      ].flatMap((match) => [JSON.parse(match[1]!) as string, JSON.parse(match[2]!) as string]),
    ]),
    // The card's sign-in words, shown through `tx(SIGN_IN_WORDS[signIn])`.
    ...[
      ...(
        sourceOf("ModelProviderStrip.tsx").match(/SIGN_IN_WORDS[^=]*=\s*\{([^}]*)\}/)?.[1] ?? ""
      ).matchAll(new RegExp(String.raw`:\s*` + LITERAL, "g")),
    ].map((match) => JSON.parse(match[1]!) as string),
    ...TRACKS_NOTES,
  ]),
];

const NEW_PHRASES = [
  "Per token",
  "no plan limit to show",
  "{name} gives no way to read its plan usage",
  "Each request is billed. Persi never picks this source by itself.",
  "{percent}% left",
  "{scope}: {percent}% left",
  "resets {time}",
  "Used up",
  "{scope}: used up",
  "included models still run",
  "Balance {amounts}",
  "Balance not reported",
  "too low to run",
  "Not reported by {name}",
  "with this sign-in",
  "Open usage page",
  "Could not read usage",
  "No usage reading yet",
  "Ready",
  "{name} does not report its sign-in",
];

describe("model usage card phrases", () => {
  it("finds every phrase the cards show", () => {
    for (const english of NEW_PHRASES) expect(CARD_PHRASES, english).toContain(english);
    // The sign-in words come from the map, not a literal `tx` call.
    expect(CARD_PHRASES).toContain("Sign-in not checked yet");
    expect(TRACKS_NOTES).toHaveLength(1);
  });

  it.each(Object.entries(PHRASE_CATALOGS))(
    "%s translates every one, keeping its placeholders",
    (_locale, catalog) => {
      expect(CARD_PHRASES.filter((english) => !Object.hasOwn(catalog, english))).toEqual([]);
      for (const english of CARD_PHRASES) {
        const text = catalog[english] ?? "";
        expect(text.trim().length, english).toBeGreaterThan(0);
        for (const slot of english.match(/\{\w+\}/g) ?? []) expect(text, english).toContain(slot);
      }
    },
  );
});
