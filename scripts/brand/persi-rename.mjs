#!/usr/bin/env node
// Renames the product's visible name from SpecWithCode to Persi and lists every mention it saw.
//
//   node scripts/brand/persi-rename.mjs --report [--tsv <file>]   count and list, change nothing
//   node scripts/brand/persi-rename.mjs --write                   rename class (a) in place
//
// Each mention gets one class:
//   a  visible text, renamed
//   b  identifier, path, file name or compared value, kept
//   c  legal or third-party notice, or a record of the past, kept
// Rules are in this file only, so a rebase is a re-run. docs/studio/naming.md explains the kept names.

import { execFileSync } from "node:child_process";
import * as FS from "node:fs";
import * as Path from "node:path";
import { fileURLToPath } from "node:url";

export const OLD_NAME = "SpecWithCode";
/** Other spellings a person could read. None may appear outside notices and past records. */
export const OLD_NAME_SPELLINGS =
  /[Ss]pec[- ][Ww]ith[- ][Cc]ode|(?<![_.A-Z])SPECWITHCODE(?![_A-Z/])|[Ff]ormerly SpecWithCode|原名 SpecWithCode/;
export const NEW_NAME = "Persi";

/** Whole trees that belong to another release, or that tooling owns. First match wins. */
export const FILE_RULES = [
  [
    /^apps\/ios\/(project(-watch)?\.yml|Makefile|Tools\/)/,
    "b",
    "Xcode project, target and scheme names",
  ],
  [/^apps\/ios\/App\/Tests\//, "b", "module name in test imports"],
  [/^apps\/ios\/SWCKit\/(Sources|Tests)\/SWCTransport(Tests)?\/PhoneUserAgent/, "b", "user agent"],
  [
    /^apps\/ios\/SWCKit\/(Sources\/SWCWatchCore\/VoiceText\.swift|Tests\/SWCWatchCoreTests\/VoiceTextTests\.swift|Tests\/SWCVoiceTests\/PercyVoiceControllerTests\.swift)$/,
    "b",
    "speech recognition terms",
  ],
  [
    /^apps\/ios\/SWCKit\/Tests\/SWCSyncTests\/RetiredPhrasesTests\.swift$/,
    "b",
    "retired wording, verbatim",
  ],
  [/^apps\/android\/play\/listing\/[^/]+\/release_notes\/0\./, "c", "past release notes"],
  [
    /^apps\/desktop\/src\/updates\/macRenameDockTiles\.test\.ts$/,
    "b",
    "Dock tile of an earlier install",
  ],
  [/^(THIRD_PARTY_NOTICES\.md|LICENSE|third-party-licenses)/, "c", "notice"],
  [/(^|\/)CHANGELOG\.md$/, "c", "past release notes"],
  [/^docs\/studio\/naming\.md$/, "c", "the naming record itself"],
  [/^docs\/(releases|history|archive)\//, "c", "past record"],
  [/^docs\/benchmarks\//, "c", "dated benchmark record"],
  [/\.ndjson$/, "b", "recorded provider transcript"],
  [/^scripts\/brand\//, "b", "this tool"],
  [/^scripts\/studio-brand-audit\.mjs$/, "b", "the audit names both brands on purpose"],
  [/^\.github\/workflows\//, "b", "release and CI workflow"],
  [
    /^scripts\/(?!install\.sh$|install\.ps1$|build-npm-platform-packages\.ts$)/,
    "b",
    "build, release and fleet tooling",
  ],
  [/^apps\/desktop\/resources\/windows\/installer\.nsh$/, "b", "Windows shortcut names"],
  [/^apps\/desktop\/src\/updates\/macBundleName(\.test)?\.ts$/, "b", "bundle file names"],
  [/^apps\/desktop\/src\/app\/DesktopUserData(\.test)?\.ts$/, "b", "userData folder name"],
  [/^apps\/desktop\/package\.json$/, "b", "productName names the bundle and executable"],
  [/^apps\/desktop\/src\/artifactApps\/ArtifactAppName(\.test)?\.ts$/, "b", "reserved app names"],
  [
    /^apps\/desktop\/resources\/cli\/(persi|specwithcode)(\.cmd)?$|^apps\/desktop\/src\/cli\/commandLine(Tool|Shim)(\.test)?\.ts$/,
    "b",
    "command shim: executable names and the marker lines it wrote into shell startup files",
  ],
  [
    /^apps\/desktop\/src\/voice\/(productVocabulary|vocabulary\.test)\.ts$/,
    "b",
    "speech recognition terms",
  ],
];

/** A line that names something an install depends on. */
export const LINE_RULES = [
  [/SpecWithCode:\/\//, "URL scheme, in another letter case"],
  [
    /open `SpecWithCode\.xcodeproj`|`SpecWithCode` scheme|-scheme SpecWithCode/,
    "Xcode project and scheme names",
  ],
  [
    /contextualStrings|recognizerHints|allowSpeechBeforePersi|SpecWithCode-named build/,
    "speech terms and wording of old builds",
  ],
  [/appName: "SpecWithCode/, "Expo name: it names the native project, target and scheme"],
  [
    /productName|artifactName|PRODUCT_NAME|CFBundleExecutable|executableName/,
    "product or file name",
  ],
  [/Safe Storage|Keychain item|keychain item/, "Keychain item name"],
  [/SpecWithCode Service|BOOT_SERVICE_TASK_NAME|\/TN /, "Windows scheduled task name"],
  [/userData|appDataDirectory|Application Support|AppData|\.config\//, "profile folder"],
  [/\/Applications\/|Contents\/MacOS|Program Files|LOCALAPPDATA|Programs\\\\/, "install path"],
  [
    /user-agent|clientInfo\b(?!\.)|serverInfo\b(?!\.)|user agent|agent_name_hint/i,
    "protocol identity",
  ],
  [
    /["'`]SpecWithCode (Desktop|Web|Mobile|Connect connect|Connect device|Connect voice)["'`]/,
    "session label that saved sessions carry",
  ],
  [/SpecWithCode Display/, "font family name"],
  [/did not allow (Screen Recording|Accessibility) for SpecWithCode/, "wording of old builds"],
  [/SpecWithCode-Page/, "meta tag name, in another letter case"],
  [/SpecWithCode Apps/, "installed pages folder"],
  [/Persi\|SpecWithCode/, "pattern that reads both names"],
  // Code comments and tests that say why an old value is still read. Visible copy never names
  // the earlier brand, so "formerly SpecWithCode" has no rule and fails the audit.
  [
    /^\s*(?:\/\/|\/?\*|#).*\b(?:earlier (?:name|brand|product)\b|earlier "SpecWithCode"|former (?:name|brand)\b)/i,
    "comment on a value kept from the earlier brand",
  ],
  [/\.join\([^)]*["']SpecWithCode["']/, "folder name"],
  [/AGENT_CHROME_PROFILE|keptIn/, "saved or compared value"],
  [/(?:===|!==|startsWith\(|endsWith\()\s*["']SpecWithCode/, "compared value"],
  [/const APP_DISPLAY_NAME = isDevelopment/, "development launcher bundle name"],
  [/persi-rename-keep/, "marked to keep"],
  [/SpecWithCode workers/, "worker grant label that saved sessions carry"],
  [/SpecWithCode commands|Added by SpecWithCode/, "marker line written into shell startup files"],
  [/client_label=SpecWithCode/, "session label that saved sessions carry, URL-encoded"],
  [
    /SpecWithCode is cloning a repository into this folder/,
    "mark file text read back from older builds",
  ],
  [/own SpecWithCode Connect account/, "refusal wording of builds up to 1.0.265"],
  [/Name=SpecWithCode SnapShots/, "KDE desktop entry compared with the installed file"],
  [
    /studio:themes:v1.*<title>SpecWithCode<\/title>|isSpecWithCodeDocument\(.*"SpecWithCode"/,
    "page title of older builds",
  ],
  [/toContain\("SpecWithCode profile"\)/, "the agent's Chrome profile name"],
  [/# SpecWithCode worktree set/, "marker line written into .git/info/exclude"],
  [
    /<Description>SpecWithCode background service/,
    "Windows task XML compared with the installed file",
  ],
  [/@rem SpecWithCode managed command/, "marker line in installed Windows command shims"],
  [/Generated by SpecWithCode\. Do not edit/, "marker line in generated Obsidian notes"],
  [/SpecWithCode (Google OAuth|Hetzner token|voice)/, "Keychain item name"],
  [/SpecWithCode needs (Screen Recording|Accessibility)/, "wording of old builds"],
  [/\(Screen Recording\|Accessibility\)/, "pattern for the wording of old builds"],
  [
    /How SpecWithCode work is organized:|Call the app SpecWithCode, never "Studio"/,
    "retired default compared byte for byte",
  ],
];

// A string escape such as \n before the name ends text, not an identifier.
const TOKEN_BEFORE = /(?<!\\)(?:\\\\)*[A-Za-z0-9_/\\.@#$-]$|(?<!\\)(?:\\\\)*\\[^ntr"'`]$/;
const TOKEN_AFTER =
  /^(?:[A-Za-z0-9_/\\]|\.(?:app|exe|dmg|zip|lnk|icon|desktop|deb|AppImage|com|dev)\b|-(?:[$<{*0-9]|arm64|x64|universal|win|linux|mac|darwin|Setup)| \((?:Nightly|Alpha|Dev)\)\.app)/;

/** The class of the mention of OLD_NAME at `index` in `line` of `file`. */
export function classify(file, line, index) {
  for (const [pattern, kind, reason] of FILE_RULES) {
    if (pattern.test(file)) return { kind, reason };
  }
  const before = line.slice(0, index);
  const after = line.slice(index + OLD_NAME.length);
  if (TOKEN_BEFORE.test(before) || TOKEN_AFTER.test(after)) {
    return { kind: "b", reason: "part of an identifier, path or file name" };
  }
  for (const [pattern, reason] of LINE_RULES) {
    if (pattern.test(line)) return { kind: "b", reason };
  }
  return { kind: "a", reason: "visible text" };
}

export function renameLine(file, line) {
  const mentions = [];
  let out = "";
  let from = 0;
  for (;;) {
    const index = line.indexOf(OLD_NAME, from);
    if (index === -1) break;
    const verdict = classify(file, line, index);
    mentions.push(verdict);
    out += line.slice(from, index) + (verdict.kind === "a" ? NEW_NAME : OLD_NAME);
    from = index + OLD_NAME.length;
  }
  return { text: out + line.slice(from), mentions };
}

const isTestFile = (file) =>
  /(\.test\.|\.browser\.|\.spec\.|\/tests?\/|\/__tests__\/|\/testkit\/|\/fixtures?\/|test-fixtures|\.snap$)/.test(
    file,
  );

const areaOf = (file) => {
  const parts = file.split("/");
  return parts[0] === "apps" || parts[0] === "packages" ? `${parts[0]}/${parts[1]}` : parts[0];
};

/** Every mention in the tracked files under `root`; with `write`, class (a) is renamed in place. */
export function scan(root, write = false) {
  const files = execFileSync("git", ["grep", "-l", "-I", "-z", OLD_NAME], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\0")
    .filter(Boolean);
  const rows = [];
  let changedFiles = 0;
  for (const file of files) {
    const path = Path.join(root, file);
    const lines = FS.readFileSync(path, "utf8").split("\n");
    let changed = false;
    lines.forEach((line, lineIndex) => {
      if (!line.includes(OLD_NAME)) return;
      const { text, mentions } = renameLine(file, line);
      for (const mention of mentions) {
        rows.push([
          file,
          lineIndex + 1,
          mention.kind,
          isTestFile(file) ? "test" : "source",
          mention.reason,
        ]);
      }
      if (text !== line) {
        lines[lineIndex] = text;
        changed = true;
      }
    });
    if (changed) {
      changedFiles += 1;
      if (write) FS.writeFileSync(path, lines.join("\n"));
    }
  }
  return { rows, changedFiles };
}

/**
 * What SI stands for is written as two words, "super intelligence". The single word is another
 * company's pending mark and "personal super intelligence" is another company's phrase.
 */
export const SI_BLOCKED_SPELLINGS = /superintelligen|super-intelligen|personal super ?intelligen/i;

/** Lines that spell SI out in a blocked way. The rule and its tests are the only exceptions. */
export function scanSiSpellings(root) {
  let listed = "";
  try {
    listed = execFileSync("git", ["grep", "-n", "-I", "-i", "-E", SI_BLOCKED_SPELLINGS.source], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    if (error.status !== 1) throw error; // 1 means no match
  }
  return listed
    .split("\n")
    .filter(Boolean)
    .map((row) => /^([^:]+):(\d+):/.exec(row))
    .filter((match) => match && !/^scripts\/(brand\/|studio-brand-audit\.mjs$)/.test(match[1]))
    .map((match) => `${match[1]}:${match[2]}`);
}

/**
 * Lines outside tests, notices and past records that spell the earlier name another way, or
 * present Persi as a renamed product. There is no keep rule for these: reword the line.
 */
export function scanSpellings(root) {
  let listed = "";
  try {
    listed = execFileSync("git", ["grep", "-n", "-I", "-P", OLD_NAME_SPELLINGS.source], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    if (error.status !== 1) throw error; // 1 means no match
  }
  return listed
    .split("\n")
    .filter(Boolean)
    .map((row) => /^([^:]+):(\d+):/.exec(row))
    .filter((match) => match && !isTestFile(match[1]))
    .filter((match) => !FILE_RULES.some(([pattern]) => pattern.test(match[1])))
    .map((match) => `${match[1]}:${match[2]}`);
}

function main(argv) {
  const write = argv.includes("--write");
  const tsvIndex = argv.indexOf("--tsv");
  const tsvPath = tsvIndex === -1 ? null : argv[tsvIndex + 1];
  const root = Path.resolve(Path.dirname(fileURLToPath(import.meta.url)), "../..");
  const { rows, changedFiles } = scan(root, write);
  const counts = new Map();
  for (const [file, , kind, where] of rows) {
    const key = `${areaOf(file)}\t${kind}\t${where}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  if (tsvPath) {
    FS.writeFileSync(
      tsvPath,
      `file\tline\tclass\tkind\treason\n${rows.map((row) => row.join("\t")).join("\n")}\n`,
    );
  }
  const total = (kind, where) =>
    rows.filter((row) => row[2] === kind && (where === undefined || row[3] === where)).length;
  console.log("area\tclass\tkind\tmentions");
  for (const [key, count] of [...counts].sort()) console.log(`${key}\t${count}`);
  console.log(
    `\n(a) visible text: ${total("a", "source")} in source, ${total("a", "test")} in tests` +
      `\n(b) identifier or path: ${total("b")}\n(c) notice or past record: ${total("c")}` +
      `\n(d) another surface: ${total("d")}\nfiles ${write ? "changed" : "to change"}: ${changedFiles}`,
  );
}

if (process.argv[1] && Path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
