import type { Plugin } from "vite-plus";

/** The part of a build chunk this plugin reads. */
export interface PreloadChunk {
  readonly fileName: string;
  readonly imports: ReadonlyArray<string>;
  readonly dynamicImports: ReadonlyArray<string>;
  readonly isEntry: boolean;
  readonly moduleIds: ReadonlyArray<string>;
}

/**
 * Source files whose chunks the first screen always needs but only asks for
 * after its first render: the chat layout and index route. Heavy conversation
 * and onboarding chunks (ChatView, welcome) load on demand when navigated to,
 * avoiding speculative download/compile of ~10 MB JS in every cold window.
 */
export const FIRST_SCREEN_SOURCES = [
  "/src/routes/_chat.tsx",
  "/src/routes/_chat.index.tsx",
] as const;

/**
 * The JavaScript files the first screen loads: everything the entry's own
 * dynamic import (`main`) reaches through static imports, then the same for
 * the chunks holding `firstScreenSources`. Lazy features stay out.
 */
export function firstScreenFiles(
  chunks: ReadonlyArray<PreloadChunk>,
  entryFileName: string,
  firstScreenSources: ReadonlyArray<string> = FIRST_SCREEN_SOURCES,
): ReadonlyArray<string> {
  const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const entry = byFile.get(entryFileName);
  if (entry === undefined) return [];
  const holdsFirstScreenSource = (chunk: PreloadChunk) =>
    chunk.moduleIds.some((id) => {
      const path = id.split("?")[0] ?? id;
      return firstScreenSources.some((source) => path.endsWith(source));
    });
  const roots = [
    ...entry.dynamicImports,
    ...chunks.filter(holdsFirstScreenSource).map((chunk) => chunk.fileName),
  ];
  const seen = new Set<string>([entryFileName]);
  const files: Array<string> = [];
  const pending = [...roots].reverse();
  while (pending.length > 0) {
    const fileName = pending.pop();
    if (fileName === undefined || seen.has(fileName)) continue;
    seen.add(fileName);
    const chunk = byFile.get(fileName);
    if (chunk === undefined) continue;
    files.push(fileName);
    pending.push(...[...chunk.imports].reverse());
  }
  return files;
}

/**
 * A script that asks for `urls` at once, on this machine only. Through a relay
 * or a shared origin the page keeps the browser's own bounded module loading
 * (see `studioModulePreloadDependencies`): hundreds of speculative requests
 * are free on a loopback connection and costly on a metered one.
 */
export function localPreloadScript(urls: ReadonlyArray<string>): string {
  return [
    "if(/^(127\\.0\\.0\\.1|localhost|\\[::1\\])$/.test(location.hostname))",
    `for(const u of ${JSON.stringify(urls)}){`,
    'const l=document.createElement("link");l.rel="modulepreload";l.href=u;document.head.appendChild(l)}',
  ].join("");
}

/**
 * Opened on the machine that serves it, the app used to fetch its startup
 * files in three rounds: the entry, then what the entry imports, then, after
 * the first render, the chat route. Each round waited for the one before.
 * This lists all of those files in the page so a local browser starts them
 * together.
 */
export function localModulePreloadPlugin(): Plugin {
  let base = "/";
  return {
    name: "studio:local-module-preload",
    apply: "build",
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: "post",
      handler(_html, context) {
        if (context.bundle === undefined || context.chunk === undefined) return;
        if (!context.filename.endsWith("index.html")) return;
        const chunks = Object.values(context.bundle).flatMap((output) =>
          output.type === "chunk" ? [output] : [],
        );
        const files = firstScreenFiles(chunks, context.chunk.fileName);
        if (files.length === 0) return;
        return [
          {
            tag: "script",
            children: localPreloadScript(files.map((file) => `${base}${file}`)),
            injectTo: "head",
          },
        ];
      },
    },
  };
}
