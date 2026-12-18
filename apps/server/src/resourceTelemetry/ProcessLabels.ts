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

/** Arguments of these runtimes that take a value, so the value is not the program. */
const VALUE_FLAGS = new Set([
  "-r",
  "--require",
  "--import",
  "--loader",
  "--experimental-loader",
  "-m",
  "-c",
  "-e",
  "--eval",
  "-p",
  "--print",
  "-W",
  "-X",
  "-cp",
  "-classpath",
  "--conditions",
  "-C",
]);

const PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$/;
const PROGRAM_MAX = 40;

const runtimeName = (name: string) => name.toLowerCase().replace(/[\d.]+$/, "");

/** `/a/b/node_modules/typescript/bin/tsc` -> `tsc`; a package's `index.js` takes the package name. */
function programFromPath(path: string): string | undefined {
  const parts = path.split("/").filter((part) => part.length > 0);
  const file = parts.at(-1);
  if (file === undefined) return undefined;
  const stem = file.replace(/\.(?:c|m)?[jt]sx?$|\.py$|\.rb$|\.sh$|\.jar$/, "");
  if (/^(?:index|main|cli|bin|server|start|run|__main__)$/.test(stem)) {
    // Too generic to help: name the package or folder that holds it instead.
    const modules = parts.lastIndexOf("node_modules");
    const holder =
      modules >= 0 && modules + 1 < parts.length - 1
        ? parts[modules + 1]?.startsWith("@")
          ? parts[modules + 2]
          : parts[modules + 1]
        : parts.findLast(
            (part, index) =>
              index < parts.length - 1 && !/^(?:bin|dist|build|lib|src|out|scripts)$/.test(part),
          );
    return holder !== undefined && PLAIN_NAME.test(holder) ? holder : undefined;
  }
  return PLAIN_NAME.test(stem) ? stem.slice(0, PROGRAM_MAX) : undefined;
}

/**
 * The program a runtime process runs, or undefined when the command does not say plainly.
 * `command` is the collector's command line, cut to 512 characters.
 */
export function runtimeProgram(name: string, command: string | undefined): string | undefined {
  if (command === undefined || !RUNTIMES.has(runtimeName(name))) return undefined;
  const tokens = command.split(/\s+/).filter((token) => token.length > 0);
  for (let index = 1; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (VALUE_FLAGS.has(token)) {
      // `python -m pytest` and `node -r x app.js`: a module name is the program; other values are skipped.
      if (token === "-m") {
        const module = tokens[index + 1];
        return module !== undefined && PLAIN_NAME.test(module) ? module : undefined;
      }
      // Inline code is not a program name.
      if (token === "-c" || token === "-e" || token === "--eval" || token === "-p")
        return undefined;
      index += 1;
      continue;
    }
    if (token.startsWith("-")) continue;
    return programFromPath(token);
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
