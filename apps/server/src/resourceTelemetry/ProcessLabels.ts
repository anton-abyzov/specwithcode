import type { MachineResourceProcessRole } from "@specweave-studio/contracts";

/**
 * What a process is, in a few words, for the machine resources lists (1922).
 *
 * A machine running agents shows dozens of rows named `node` or `Persi Helper`. The label says
 * which program a runtime is running ("tsc", "vitest") and what each Persi process does. Raw
 * arguments can hold prompts, URLs and credentials, so only the program's file name is read,
 * and only when it is a plain name. Nothing else from the command line leaves the server.
 */

/** Runtimes whose first argument is the program they run. */
const RUNTIMES = new Set([
  "node",
  "bun",
  "deno",
  "tsx",
  "python",
  "python3",
  "ruby",
  "bash",
  "sh",
  "zsh",
  "java",
]);

/** Arguments whose value is a module or setting, never the program: the value is skipped. */
const VALUE_FLAGS = new Set([
  "-r",
  "--require",
  "--import",
  "--loader",
  "--experimental-loader",
  "--conditions",
  "-W",
  "-X",
  "-cp",
  "-classpath",
  "-C",
]);

/** Arguments known to take no value. Any other argument might, so the label is given up. */
const SWITCH =
  /^(?:--(?:no|experimental|enable|disable|trace|harmony|expose|inspect|watch|preserve|max|stack|test|smol|hot|login|norc|noprofile|posix)[a-z0-9-]*(?:=\S*)?|-[uBOIsSqbdvxlih]+|-jar|-server|-ea|-X[a-z]\S*|-D[A-Za-z0-9._-]+=\S*)$/;

const SCRIPT_FILE = /\.(?:c|m)?[jt]sx?$|\.py$|\.rb$|\.sh$|\.jar$/;
const PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$/;
const PROGRAM_MAX = 40;

const runtimeName = (name: string) => name.toLowerCase().replace(/[\d.]+$/, "");

/** `/a/b/node_modules/typescript/bin/tsc` -> `tsc`; a package's `index.js` takes the package name. */
function programFromPath(path: string): string | undefined {
  const parts = path.split("/").filter((part) => part.length > 0);
  const file = parts.at(-1);
  if (file === undefined) return undefined;
  const stem = file.replace(SCRIPT_FILE, "");
  if (/^(?:index|main|cli|bin|server|start|run|__main__)$/.test(stem)) {
    // Too generic to help: name the package that holds it instead.
    // A folder outside node_modules can be a private project name, so it is not used.
    const modules = parts.lastIndexOf("node_modules");
    const holder =
      modules >= 0 && modules + 1 < parts.length - 1
        ? parts[modules + 1]?.startsWith("@")
          ? parts[modules + 2]
          : parts[modules + 1]
        : undefined;
    return holder !== undefined && PLAIN_NAME.test(holder) ? holder : undefined;
  }
  return PLAIN_NAME.test(stem) ? stem.slice(0, PROGRAM_MAX) : undefined;
}

/**
 * The program a runtime process runs, or undefined when the command does not say plainly.
 * `command` is the collector's command line, cut to 512 characters.
 */
export function runtimeProgram(name: string, command: string | undefined): string | undefined {
  const runtime = runtimeName(name);
  if (command === undefined || !RUNTIMES.has(runtime)) return undefined;
  const tokens = command.split(/\s+/).filter((token) => token.length > 0);
  // The command line arrives joined by spaces, so a folder with a space splits the runtime's own
  // path. Start after the word that ends in the runtime's name; without one, say nothing.
  const runtimeAt = tokens.findIndex(
    (token) => runtimeName(token.slice(token.lastIndexOf("/") + 1)) === runtime,
  );
  if (runtimeAt < 0) return undefined;
  for (let index = runtimeAt + 1; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (token === "-m") {
      // `python -m pytest`: the module is the program.
      const module = tokens[index + 1];
      return module !== undefined && PLAIN_NAME.test(module) ? module : undefined;
    }
    if (VALUE_FLAGS.has(token)) {
      index += 1;
      continue;
    }
    if (token.startsWith("-")) {
      // Inline code (`-e`, `-c`, `-pe`, `--eval=`, `bash -lc`) and any argument not known to be
      // a plain switch: what follows may be code or a value, so no label.
      if (/^--(?:eval|print)(?:=|$)/.test(token) || !SWITCH.test(token)) return undefined;
      continue;
    }
    // A URL or `KEY=value` is not a program. Only a script file, or a file inside node_modules,
    // names one: any other word may be a value, or the first half of a path with a space in it.
    if (token.includes("://") || token.includes("=")) return undefined;
    return SCRIPT_FILE.test(token) || token.includes("/node_modules/")
      ? programFromPath(token)
      : undefined;
  }
  return undefined;
}

/** What a Chromium or Electron child process does, from its `--type` argument. */
function electronHelperKind(command: string | undefined): string | undefined {
  const type = command?.match(/--type=([a-z-]+)/)?.[1];
  if (type === undefined) return undefined;
  if (type === "renderer") return "Window";
  if (type === "gpu-process") return "Graphics";
  if (type === "utility") {
    const service = command?.match(/--utility-sub-type=([A-Za-z0-9._]+)/)?.[1] ?? "";
    if (/network/i.test(service)) return "Network";
    if (/audio/i.test(service)) return "Audio";
    if (/video|media/i.test(service)) return "Media";
    return "Helper service";
  }
  return undefined;
}

/**
 * The short description shown beside a process name, or undefined when the name says enough.
 */
export function processDetailLabel(input: {
  readonly name: string;
  readonly role: MachineResourceProcessRole;
  readonly command: string | undefined;
}): string | undefined {
  const { role, command } = input;
  if (role === "preview-browser" || role === "preview-tab") {
    return command?.includes("--type=gpu-process")
      ? "Preview GPU"
      : command?.includes("--type=renderer")
        ? "Preview renderer"
        : "Preview browser";
  }
  if (role === "agent") return "Agent session";
  if (role === "terminal") return "Terminal";
  if (role === "server") return "Persi server";
  if (role === "window") return "Persi app, main process";
  if (role === "monitor") return "Resource monitor";
  if (role === "helper") return electronHelperKind(command) ?? "Helper";
  const program = runtimeProgram(input.name, command);
  return program === undefined ? electronHelperKind(command) : `runs ${program}`;
}
