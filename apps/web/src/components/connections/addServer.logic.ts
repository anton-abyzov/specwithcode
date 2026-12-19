/**
 * Decisions behind the guided add: which tools get a server, which machines
 * may be asked, what each machine is sent, the words for a refusal and the
 * sign-in command per tool. Pure, so the rules are tested without a page.
 */
import {
  nativeListedTools,
  nativeToolAccepts,
  type NativeConnectionApplyInput,
  type NativeConnectionsSnapshot,
  type NativeServerInput,
  type NativeServerKind,
  type NativeTool,
} from "@specweave-studio/contracts";

import { elsewhere } from "./mcpSignIn.logic";
import type { BuiltInToolId } from "./builtInTools";
import type { CatalogEntry } from "./serverCatalog";
import type { PastedServer, Phrase } from "./serverPaste";

/** The server a person is about to add, as the summary shows it. */
export interface ServerDraft {
  readonly name: string;
  readonly kind: NativeServerKind;
  readonly server: NativeServerInput;
  /** Set when it came from the bundled catalog. */
  readonly catalog?: CatalogEntry;
}

export const draftFromPaste = (pasted: PastedServer): ServerDraft => ({
  name: pasted.name,
  kind: pasted.kind,
  server: pasted.server,
});

export const draftFromCatalog = (entry: CatalogEntry): ServerDraft => ({
  name: entry.id,
  kind: "http",
  server: {
    url: entry.url,
    ...(entry.token ? { headers: { [entry.token.header]: "" } } : {}),
  },
  catalog: entry,
});

/** The server as it is sent: a catalog token gets the prefix its header needs. */
export function draftServer(draft: ServerDraft): NativeServerInput {
  const token = draft.catalog?.token;
  const value = token ? (draft.server.headers?.[token.header] ?? "").trim() : "";
  if (!token || value === "" || value.toLowerCase().startsWith(token.prefix.toLowerCase()))
    return draft.server;
  return {
    ...draft.server,
    headers: { ...draft.server.headers, [token.header]: `${token.prefix}${value}` },
  };
}

/** Secret values still empty, by the name the summary shows for them. */
export function missingSecrets(draft: ServerDraft): ReadonlyArray<string> {
  return [...Object.entries(draft.server.env ?? {}), ...Object.entries(draft.server.headers ?? {})]
    .filter(([, value]) => value.trim() === "")
    .map(([key]) => key);
}

export interface ToolChoice {
  readonly tool: NativeTool;
  /** False when Persi cannot write this kind of server for the tool. */
  readonly accepted: boolean;
}

/** The AI tools on a machine: Codex and Claude Code, then the others installed there. */
export function machineTools(snapshot: NativeConnectionsSnapshot): ReadonlyArray<NativeTool> {
  return [
    "codex",
    "claude",
    ...nativeListedTools(snapshot)
      .filter((inventory) => inventory.status !== "missing")
      .map((inventory) => inventory.tool),
  ];
}

/** Every tool on the machine, and whether it can take a server of this kind. */
export const toolChoices = (
  snapshot: NativeConnectionsSnapshot,
  kind: NativeServerKind,
): ReadonlyArray<ToolChoice> =>
  machineTools(snapshot).map((tool) => ({ tool, accepted: nativeToolAccepts(tool, kind) }));

/** A machine that predates the review step writes at once, so it is never sent an add. */
export const canPreview = (snapshot: NativeConnectionsSnapshot): boolean =>
  snapshot.plugins !== undefined;

export interface MachineFacts {
  readonly label: string;
  readonly connected: boolean;
  /** This sign-in may write files and operate the terminal there. */
  readonly canChange: boolean;
  readonly snapshot: NativeConnectionsSnapshot | null;
  readonly failed: boolean;
}

/** Why a machine cannot be ticked under "Also add on", or null when it can. */
export function machineRefusal(facts: MachineFacts): Phrase | null {
  const values = { machine: facts.label };
  if (!facts.connected) return { text: "{machine} is offline", values };
  if (!facts.canChange) return { text: "This sign-in cannot change files on {machine}", values };
  if (facts.failed) return { text: "{machine} did not answer", values };
  if (facts.snapshot === null) return { text: "Checking {machine}…", values };
  if (!canPreview(facts.snapshot))
    return { text: "Update Persi on {machine} to add servers from here.", values };
  return null;
}

/** What one machine is asked to add: the ticked tools it has, or why it gets nothing. */
export function machineAdd(
  draft: ServerDraft,
  ticked: ReadonlyArray<NativeTool>,
  snapshot: NativeConnectionsSnapshot,
  machine: string,
):
  | { readonly ok: true; readonly input: NativeConnectionApplyInput }
  | { readonly ok: false; readonly reason: Phrase } {
  const here = new Set(
    toolChoices(snapshot, draft.kind)
      .filter((choice) => choice.accepted)
      .map((choice) => choice.tool),
  );
  const tools = ticked.filter((tool) => here.has(tool));
  if (tools.length === 0)
    return {
      ok: false,
      reason: {
        text: "None of the ticked AI tools is installed on {machine}.",
        values: { machine },
      },
    };
  return {
    ok: true,
    input: { action: "add", name: draft.name, tools, server: draftServer(draft) },
  };
}

/**
 * Why a machine's preview, save or undo was refused, in words that say what
 * to do. `message` is what the machine said; without one, `silent` names the
 * step it did not answer.
 */
export function applyRefusal(
  code: string | undefined,
  message: string | null,
  machine: string,
  name: string,
  silent: "confirm" | "show" = "confirm",
): Phrase {
  if (code === "exists")
    return {
      text: "A tool on {machine} already has a server named {name}. {machine} will be skipped. Rename this one or remove that one to include it.",
      values: { machine, name },
    };
  if (message === null)
    return {
      text:
        silent === "show"
          ? "The machine did not show the change."
          : "The machine did not confirm the change.",
    };
  return { text: "{machine}: {message}", values: { machine, message } };
}

export interface SignInCommand {
  readonly tool: NativeTool;
  /** Copilot prompts on first use. */
  readonly command: string | null;
}

/** Never turn a masked display name or shell syntax into a pasteable command. */
export function signInCommands(
  name: string,
  tools: ReadonlyArray<NativeTool>,
): ReadonlyArray<SignInCommand> {
  const safe =
    /^[a-zA-Z0-9_][a-zA-Z0-9_.:@ -]*$/u.test(name) && !/^Connection [a-f0-9]{8}$/u.test(name);
  const argument = name.includes(" ") ? `"${name}"` : name;
  return tools.flatMap<SignInCommand>((tool) => {
    if (tool === "copilot") return [{ tool, command: null }];
    if (!safe) return [];
    if (tool === "claude") return [{ tool, command: `claude mcp login ${argument} --no-browser` }];
    if (tool === "codex") return [{ tool, command: `codex mcp login ${argument}` }];
    const hint = elsewhere(tool, argument);
    return hint?.kind === "command" ? [{ tool, command: hint.text }] : [];
  });
}

/** Whether the "sign in once" step is worth showing for this server. */
export const needsSignInStep = (draft: ServerDraft): boolean =>
  draft.kind === "http" &&
  (draft.catalog ? draft.catalog.signInKind === "browser" : missingOrNoHeaders(draft));
const missingOrNoHeaders = (draft: ServerDraft) =>
  Object.keys(draft.server.headers ?? {}).length === 0;

export interface BuiltInOverlap {
  readonly tool: BuiltInToolId;
  /** What the built-in tool already does. */
  readonly does: string;
  /** What the server adds beyond it. */
  readonly adds: string;
}

const OVERLAPS: ReadonlyArray<{ readonly match: RegExp; readonly overlap: BuiltInOverlap }> = [
  {
    match: /chrome[-_]?devtools/i,
    overlap: {
      tool: "chrome",
      does: "Agents here already browse and click in your signed-in Chrome.",
      adds: "This server adds Chrome's developer tools, such as performance traces and network logs.",
    },
  },
  {
    match: /playwright|puppeteer|browser[-_]?mcp|browser[-_]?use|browserbase/i,
    overlap: {
      tool: "in-app-browser",
      does: "Agents here already open pages, click and take screenshots in the in-app browser.",
      adds: "This server adds a separate browser that it starts itself.",
    },
  },
  {
    match: /computer[-_]?use|desktop[-_]?automation/i,
    overlap: {
      tool: "computer-use",
      does: "Agents here already see the screen, click and type in Mac apps.",
      adds: "This server adds its own way of controlling the screen.",
    },
  },
  {
    match: /ios[-_]?simulator|mobile[-_]?mcp|android[-_]?emulator|xcodebuild/i,
    overlap: {
      tool: "simulators",
      does: "Agents here already open the iOS Simulator and the Android Emulator.",
      adds: "This server adds its own simulator commands.",
    },
  },
];

/** The built-in tool a server duplicates, judged by its name and how it is started. */
export function builtInOverlap(draft: ServerDraft): BuiltInOverlap | null {
  const subject = [
    draft.name,
    draft.server.url ?? "",
    draft.server.command ?? "",
    ...(draft.server.args ?? []),
  ].join(" ");
  return OVERLAPS.find((rule) => rule.match.test(subject))?.overlap ?? null;
}

/** "On Laptop only." or "On Laptop and Studio.", with the list joined the way the language does. */
export function whereSentence(home: string, others: ReadonlyArray<string>, locale: string): Phrase {
  if (others.length === 0) return { text: "On {machine} only.", values: { machine: home } };
  const machines = new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format([
    home,
    ...others,
  ]);
  return { text: "On {machines}.", values: { machines } };
}

/** The Save button's words: every machine that will be written to. */
export function saveLabel(machines: ReadonlyArray<string>, locale: string): Phrase {
  return {
    text: "Save on {machines}",
    values: {
      machines: new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(
        machines,
      ),
    },
  };
}
