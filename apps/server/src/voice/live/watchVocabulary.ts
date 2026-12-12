// @effect-diagnostics nodeBuiltinImport:off -- Read the local voice editor's atomic file once per Watch call.
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  decodeStoredVocabulary,
  watchLiveEnabled,
  type VocabularyTerm,
} from "@specweave-studio/shared/voiceVocabulary";

const builtins: readonly VocabularyTerm[] = [
  { phrase: "Persi" },
  { phrase: "SpecWeave" },
  { phrase: "GitHub" },
  { phrase: "MCP" },
  { phrase: "TestFlight" },
  { phrase: "Codex" },
  { phrase: "Claude Code" },
  { phrase: "work trees", replacement: "worktrees" },
  { phrase: "spec wave", replacement: "SpecWeave" },
  { phrase: "спек вив", replacement: "SpecWeave" },
  { phrase: "гит хаб", replacement: "GitHub" },
];

interface Phrase {
  readonly next: Map<string, Phrase>;
  written?: string;
}
const root = (): Phrase => ({ next: new Map() });
const key = (word: string) => word.normalize("NFC").toLowerCase();
const word = /[\p{L}\p{N}\p{M}]+/gu;

/** Longest whole phrase, user first on ties. No pattern built from user text,
 * no second pass over replacements and no scan of the list per audio chunk. */
export function watchCorrector(terms: readonly VocabularyTerm[]) {
  const index = root();
  for (const { phrase, replacement, hintOnly } of [...terms, ...builtins]) {
    if (hintOnly || (!replacement && phrase.length < 3)) continue;
    // Only spoken words are keys. Symbols such as C++ belong on the written side.
    if (!/^[\p{L}\p{N}\p{M} ]+$/u.test(phrase)) continue;
    const split = phrase.replace(/([\p{Ll}\p{N}])(?=\p{Lu})/gu, "$1 ");
    for (const form of [phrase, split]) {
      let node = index;
      for (const part of form.split(/ +/)) {
        const name = key(part);
        const child = node.next.get(name) ?? root();
        node.next.set(name, child);
        node = child;
      }
      node.written ??= replacement ?? phrase;
    }
  }
  return (text: string) => {
    if (text.length > 16384) return text;
    const words = Array.from(text.matchAll(word));
    let output = "";
    let cursor = 0;
    for (let i = 0; i < words.length; i++) {
      const start = words[i]!.index;
      if (start && /[._/@+#’'\\-]/.test(text[start - 1]!)) continue;
      let node: Phrase | undefined = index;
      let end = start;
      let written: string | undefined;
      let until = i;
      for (let j = i; j < words.length; j++) {
        const token = words[j]!;
        if (j > i && !/^ +$/.test(text.slice(end, token.index))) break;
        node = node.next.get(key(token[0]));
        if (!node) break;
        end = token.index + token[0].length;
        if (node.written && !/^(?:[_/@+#’'\\-]|\.[\p{L}\p{N}])/u.test(text.slice(end, end + 3))) {
          written = node.written;
          until = j;
        }
      }
      if (written !== undefined) {
        output += text.slice(cursor, start) + written;
        cursor = words[until]!.index + words[until]![0].length;
        i = until;
      }
    }
    const result = output + text.slice(cursor);
    return result.length > 16384 ? text : result;
  };
}

const defaults = watchCorrector([]);
async function readLocalFile(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 1024 * 1024) return "";
    return await file.readFile("utf8");
  } finally {
    await file.close();
  }
}

async function vocabularyJson(baseDir: string) {
  const path = (home: string) => join(home, "voice", "vocabulary.json");
  try {
    return await readLocalFile(path(baseDir));
  } catch (error) {
    // Never bypass a local opt-out, malformed file or permission failure.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return "";
  }
  // Desktop can own the root while a managed service runs in its identity
  // subdirectory. Only its own installation receipt authorizes that layout.
  const parent = dirname(baseDir);
  if (![".specwithcode", ".specweave-studio"].includes(basename(parent))) return "";
  const receipt = JSON.parse(await readLocalFile(join(baseDir, "installation.json")));
  if (
    receipt?.schemaVersion !== 1 ||
    receipt.identity !== basename(baseDir) ||
    receipt.studioHome !== baseDir ||
    receipt.stateDir !== join(baseDir, "userdata")
  )
    return "";
  return readLocalFile(path(parent));
}

export async function readWatchCorrector(baseDir: string) {
  try {
    const json = await vocabularyJson(baseDir);
    if (watchLiveEnabled(json)) return watchCorrector(decodeStoredVocabulary(json));
  } catch {
    // Optional, private data. Missing, damaged or unreadable must never prevent a call.
  }
  return defaults;
}
