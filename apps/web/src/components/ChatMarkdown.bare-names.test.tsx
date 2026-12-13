import { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import { AsyncResult } from "effect/reactivity";
import { act, type ComponentProps, type ReactNode } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  openInEditor: vi.fn(),
  listEntries: vi.fn(),
  existing: new Set<string>(),
  openFile: vi.fn(),
  mint: vi.fn(),
  toast: vi.fn(),
  environments: [] as string[],
  refreshes: [] as boolean[],
  reads: [] as string[],
  indexed: new Set<string>(),
  directories: new Set<string>(),
  generation: 1,
  pending: undefined as Promise<void> | undefined,
}));
vi.mock("./ui/toast", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ui/toast")>();
  return { ...actual, toastManager: { ...actual.toastManager, add: state.toast } };
});
vi.mock("../rightPanelStore", () => ({
  useRightPanelStore: { getState: () => ({ openFile: state.openFile }) },
}));
vi.mock("./chat/MarkdownDocumentReader", () => ({
  MARKDOWN_DOCUMENT_PATTERN: /\.(?:md|mdx|markdown)$/i,
  MarkdownDocumentReader: (props: { target: { path: string } }) => (
    <div data-document-reader={props.target.path} />
  ),
}));
// The overlay viewer, reduced to what it was asked to open.
vi.mock("./chat/ThreadArtifacts", () => ({
  MessageFileViewer: (props: {
    target: { filePath: string; line?: number };
    links: ReadonlyArray<{ filePath: string }>;
  }) => (
    <div
      data-file-viewer={props.target.filePath}
      data-line={props.target.line}
      data-links={props.links.map((link) => link.filePath).join(",")}
    />
  ),
}));
vi.mock("../connection/catalog", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../connection/catalog")>();
  return {
    ...actual,
    environmentCatalog: { ...actual.environmentCatalog, sessionGenerationAtom: () => "generation" },
  };
});
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: unknown) => (atom === "generation" ? state.generation : null),
}));
vi.mock("./chat/fileMachines", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./chat/fileMachines")>()),
  useMachineName: () => "Studio Mac",
}));
vi.mock("../hooks/useTheme", () => ({ useTheme: () => ({ resolvedTheme: "dark" }) }));
vi.mock("../hooks/useSettings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../hooks/useSettings")>();
  const settings = actual.getClientSettings();
  return {
    ...actual,
    useClientSettings: (select: (value: typeof settings) => unknown) => select(settings),
  };
});
vi.mock("./ui/tooltip", async () => {
  const { cloneElement, isValidElement } = await import("react");
  return {
    Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
    TooltipTrigger({
      render,
      children,
    }: ComponentProps<typeof import("./ui/tooltip").TooltipTrigger>) {
      if (!isValidElement(render)) return <>{children}</>;
      return children === undefined ? render : cloneElement(render, undefined, children);
    },
    TooltipPopup: () => null,
  };
});
vi.mock("../state/use-atom-query-runner", () => ({ useAtomQueryRunner: () => state.mint }));
vi.mock("../state/use-atom-command", () => ({ useAtomCommand: () => state.openInEditor }));
vi.mock("../state/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/session")>()),
  readEnvironmentScope: () => true,
  useEnvironmentScope: () => false,
  usePreparedConnection: () => ({ _tag: "Some", value: { httpBaseUrl: "https://host.test" } }),
}));
vi.mock("../state/projects", () => ({
  projectEnvironment: {
    searchEntries: (request: object) => ({ ...request, search: true }),
    listEntries: (request: object) => request,
  },
}));
vi.mock("@specweave-studio/client-runtime/state/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@specweave-studio/client-runtime/state/runtime")>()),
  executeAtomQuery: async (
    _registry: unknown,
    request: { search?: true; environmentId?: string; input: { cwd: string; query?: string } },
    options?: { refresh?: boolean },
  ) => {
    state.refreshes.push(options?.refresh === true);
    state.reads.push(`${request.search ? "search" : "list"} ${request.input.cwd}`);
    if (request.environmentId) state.environments.push(request.environmentId);
    if (state.pending) await state.pending;
    const prefix = `${request.input.cwd}/`;
    if (request.search) {
      // The file index: every file under the root whose name is the query.
      return AsyncResult.success({
        truncated: false,
        entries: [...new Set([...state.existing, ...state.indexed])]
          .filter(
            (path) => path.startsWith(prefix) && path.split("/").at(-1) === request.input.query,
          )
          .map((path) => ({ path: path.slice(prefix.length), kind: "file" })),
      });
    }
    state.listEntries(request.input.cwd);
    return AsyncResult.success({
      truncated: false,
      entries: [...state.existing]
        .filter((path) => path.startsWith(prefix) && !path.slice(prefix.length).includes("/"))
        .map((path) => ({
          path: path.slice(prefix.length),
          kind:
            state.directories.has(path) ||
            [...state.existing].some((file) => file.startsWith(path + "/"))
              ? "directory"
              : "file",
        })),
    });
  },
}));
vi.mock("../state/entities", () => ({
  readEnvironmentSupportsServerBrowser: () => false,
  readThreadShell: () => null,
  useProjects: () => [],
  useServerConfigs: () => new Map(),
}));
vi.mock("../remoteOpen", () => ({
  useRemoteOpenResolution: () => ({ state: { mode: "local-exec" }, isResolved: true }),
}));
vi.mock("../editorPreferences", () => ({
  useOpenInPreferredEditor: () => vi.fn(),
  usePreferredEditor: () => [null, vi.fn()],
}));
vi.mock("~/lib/openPullRequestLink", () => ({
  findProjectForChangeRequest: () => undefined,
  matchesLinkedPullRequestUrl: () => false,
  parseChangeRequestUrl: () => null,
  useOpenChangeRequestLink: () => vi.fn(),
}));

import ChatMarkdown from "./ChatMarkdown";
import { clearSettledFileLinkCache } from "./chat/useExistingFileLinks";

// November 24, 2026 on M5: a coordinator reply wrote `llms.txt` for the web
// convention, a file nobody had made. It linked, and the click said
// "llms.txt was not found". A bare name names no place: it links only once
// the thread's own machine has the file.
const CWD = "/Users/me/Projects/umbrella";
const threadRef = {
  environmentId: EnvironmentId.make("bare-environment"),
  threadId: ThreadId.make("bare-thread"),
};

let renderer: ReactTestRenderer | undefined;
beforeEach(() => {
  clearSettledFileLinkCache();
  clock = 0;
  const start = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => start + clock);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.openInEditor.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.openFile.mockReset();
  state.toast.mockReset();
  state.listEntries.mockReset();
  state.environments = [];
  state.refreshes = [];
  state.reads = [];
  state.indexed = new Set();
  state.directories = new Set();
  state.generation = 1;
  state.pending = undefined;
  state.existing = new Set([CWD, `${CWD}/README.md`, `${CWD}/apps/web/src/app.ts`]);
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function render(text: string, ref = threadRef) {
  await act(async () => {
    renderer = create(<ChatMarkdown cwd={CWD} threadRef={ref} text={text} />);
  });
}

let clock = 0;
/** Past the moment in which a fresh host read is shared. */
function later() {
  clock += 10_000;
}

function links() {
  return renderer!.root.findAllByType("a");
}

function linkNamed(label: string) {
  return links().find((node) => node.findAll((child) => child.children.includes(label)).length > 0);
}

function codeNamed(text: string) {
  return renderer!.root.findAll((node) => node.type === "code" && node.children.includes(text));
}

it("leaves a bare name the machine does not have as plain code", async () => {
  await render("Next we could add an `llms.txt` for agents.");
  expect(linkNamed("llms.txt")).toBeUndefined();
  expect(codeNamed("llms.txt")).toHaveLength(1);
  expect(state.toast).not.toHaveBeenCalled();
});

it("links a bare name with a line once search finds the one file, keeping the line", async () => {
  await render("The bug is at `app.ts:12`.");
  const link = links()[0];
  expect(link?.props.href).toBe(`${CWD}/apps/web/src/app.ts:12`);
});

it("keeps a missing path with a folder as a link that says where it looked", async () => {
  await render("The page is `docs/llms.txt`.");
  const link = linkNamed("llms.txt");
  expect(link).toBeDefined();
  await act(async () => {
    link!.props.onClick({ preventDefault: vi.fn(), stopPropagation: vi.fn() });
  });
  expect(state.toast).toHaveBeenCalledWith(
    expect.objectContaining({
      title: "File not found on Studio Mac",
      description: expect.stringContaining("llms.txt"),
    }),
  );
});

it("asks the thread's own machine", async () => {
  const remote = { ...threadRef, environmentId: EnvironmentId.make("remote-environment") };
  await render("See `README.md`.", remote);
  expect(state.environments).toContain("remote-environment");
  expect(state.environments).not.toContain("bare-environment");
});

it("waits for the machine on every mount, and links a file made since", async () => {
  await render("See `README.md` and `llms.txt`.");
  await act(async () => renderer?.unmount());
  state.existing.delete(`${CWD}/README.md`);
  state.existing.add(`${CWD}/llms.txt`);
  // The first render, before the machine answers: nothing links yet.
  act(() => {
    renderer = create(
      <ChatMarkdown cwd={CWD} threadRef={threadRef} text="See `README.md` and `llms.txt`." />,
    );
  });
  expect(links()).toHaveLength(0);
  await act(async () => {});
  expect(linkNamed("README.md")).toBeUndefined();
  expect(linkNamed("llms.txt")?.props.href).toBe(`${CWD}/llms.txt`);
});

it("drops a confirmed chip once the file is deleted", async () => {
  await render("See `README.md`.");
  expect(linkNamed("README.md")).toBeDefined();
  await act(async () => renderer?.unmount());
  later();
  state.existing.delete(`${CWD}/README.md`);
  state.refreshes = [];
  await render("See `README.md`.");
  // Other parts of the app cache listings, so chat always reads fresh.
  expect(state.refreshes.every(Boolean)).toBe(true);
  expect(linkNamed("README.md")).toBeUndefined();
  expect(codeNamed("README.md")).toHaveLength(1);
});

it("links a bare name whose inline code wraps onto the next line", async () => {
  await render("See `README.md\n` for setup.");
  expect(linkNamed("README.md")?.props.href).toBe(`${CWD}/README.md`);
});

it("never shows the file a span named under its previous folder", async () => {
  const OTHER = "/Users/me/Projects/other";
  state.existing.add(OTHER).add(`${OTHER}/notes`).add(`${OTHER}/notes/README.md`);
  await render(`Built in \`${OTHER}/notes/\`. See \`README.md\`.`);
  expect(linkNamed("README.md")?.props.href).toBe(`${OTHER}/notes/README.md`);
  state.existing.delete(`${CWD}/README.md`);
  await act(async () => {
    renderer!.update(<ChatMarkdown cwd={CWD} threadRef={threadRef} text="See `README.md`." />);
  });
  expect(linkNamed("README.md")).toBeUndefined();
});

it("lists a folder once per pass however many of its files a message names", async () => {
  state.existing.add(`${CWD}/a.md`).add(`${CWD}/b.md`);
  const text = "Files: `README.md`, `a.md`, `b.md`.";
  await render(text);
  await act(async () => renderer?.unmount());
  later();
  state.reads = [];
  await render(text);
  expect(state.reads.filter((read) => read === `list ${CWD}`)).toHaveLength(1);
  expect(links()).toHaveLength(3);
});

it("shares in-flight checks across messages, and keeps the short cache for explicit paths", async () => {
  state.existing.add(`${CWD}/docs`).add(`${CWD}/docs/notes.md`);
  await act(async () => {
    renderer = create(
      <>
        <ChatMarkdown cwd={CWD} threadRef={threadRef} text="See `README.md`." />
        <ChatMarkdown cwd={CWD} threadRef={threadRef} text="See `README.md:12`." />
      </>,
    );
  });
  expect(links()).toHaveLength(2);
  expect(state.listEntries).toHaveBeenCalledTimes(1);
  await act(async () => renderer?.unmount());
  await render("Read `docs/notes.md`.");
  await act(async () => renderer?.unmount());
  await render("Read `docs/notes.md`.");
  expect(state.listEntries).toHaveBeenCalledTimes(2);
  later();
  await act(async () => renderer?.unmount());
  await render("Read `docs/notes.md`.");
  expect(state.listEntries).toHaveBeenCalledTimes(3);
});

it("does not trust a search index that still lists a deleted file", async () => {
  state.existing.delete(`${CWD}/apps/web/src/app.ts`);
  state.indexed.add(`${CWD}/apps/web/src/app.ts`);
  await render("The bug is at `app.ts:12`.");
  expect(links()).toHaveLength(0);
});

it("keeps repeated line suffixes attached to their own files", async () => {
  state.existing.add(`${CWD}/notes.md`);
  await render("See `README.md` `:12` and `notes.md` `:12`.");
  expect(links().map((link) => link.props.href)).toEqual([
    `${CWD}/README.md`,
    `${CWD}/README.md:12`,
    `${CWD}/notes.md`,
    `${CWD}/notes.md:12`,
  ]);
});

it("does not confirm a bare name or its line with a directory", async () => {
  state.directories.add(`${CWD}/README.md`);
  await render("See `README.md` and `:12`.");
  expect(links()).toHaveLength(0);
});

it("opens a Markdown line in the file reader at the confirmed path", async () => {
  await render("See `README.md:12`.");
  await act(async () => {
    links()[0]!.props.onClick({ preventDefault: vi.fn(), stopPropagation: vi.fn() });
  });
  expect(state.openFile).toHaveBeenCalledWith(threadRef, "README.md", 12);
});

it("uses the nearest named folder for each occurrence of the same file", async () => {
  const first = `${CWD}/docs/old`;
  const second = `${CWD}/docs/new`;
  state.existing.add(first).add(second).add(`${first}/README.md`).add(`${second}/README.md`);
  await render(`Old: \`${first}\` \`README.md\`. New: \`${second}\` \`README.md\`.`);
  expect(
    links()
      .map((link) => link.props.href)
      .filter((path: string) => path.endsWith("README.md")),
  ).toEqual([`${first}/README.md`, `${second}/README.md`]);
});

it("links a confirmed Makefile but leaves arbitrary identifiers alone", async () => {
  state.existing.add(`${CWD}/Makefile`).add(`${CWD}/build`);
  await render("Run `build` from `Makefile`.");
  expect(links().map((link) => link.props.href)).toEqual([`${CWD}/Makefile`]);
});

it("hides old chips during reconnect and asks the new session for both hits and misses", async () => {
  const text = "See `README.md` and `llms.txt`.";
  await render(text);
  expect(linkNamed("README.md")).toBeDefined();
  state.existing.delete(`${CWD}/README.md`);
  state.existing.add(`${CWD}/llms.txt`);
  let reply!: () => void;
  state.pending = new Promise<void>((resolve) => {
    reply = resolve;
  });
  state.generation++;
  await act(async () => {
    renderer!.update(<ChatMarkdown cwd={CWD} threadRef={{ ...threadRef }} text={text} />);
  });
  expect(links()).toHaveLength(0);
  await act(async () => reply());
  expect(links().map((link) => link.props.href)).toEqual([`${CWD}/llms.txt`]);
});

it("tries a named workspace folder before same-named files elsewhere", async () => {
  state.existing.add(`${CWD}/docs`).add(`${CWD}/docs/README.md`);
  await render("In `docs/` read `README.md` and `:12`.");
  expect(links().map((link) => link.props.href)).toEqual([
    `${CWD}/docs`,
    `${CWD}/docs/README.md`,
    `${CWD}/docs/README.md:12`,
  ]);
});

it("keeps one host read when a streaming reply appends prose after a file", async () => {
  const message = (tail: string) => (
    <ChatMarkdown
      isStreaming
      cwd={CWD}
      threadRef={threadRef}
      text={"```ts\nconst hidden = `notes.md`;\n```\n\nSee `README.md`" + tail}
    />
  );
  await act(async () => {
    renderer = create(message(""));
  });
  await act(async () => renderer!.update(message(" for details.")));
  expect(links().map((link) => link.props.href)).toEqual([`${CWD}/README.md`]);
  expect(state.reads).toEqual([`list ${CWD}`]);
});

it("keeps recovered list spans separate from one another and from the document", async () => {
  state.existing.add(`${CWD}/docs/notes.md`).add(`${CWD}/notes.md`);
  // The document's first code and each recovered 'Check' span have offset 36
  // in their respective parses. They must never share a host answer.
  await render(
    [
      "First line has paddings before this `README.md`.",
      "",
      "-       Check `llms.txt`.",
      "-       Check `foo`.",
      "-       Check `docs/notes.md`.",
      "-       Check `notes.md` `:12`.",
      "-       See `README.md`.",
    ].join("\n"),
  );
  expect(links().map((link) => link.props.href)).toEqual([
    `${CWD}/README.md`,
    `${CWD}/docs/notes.md`,
    `${CWD}/notes.md`,
    `${CWD}/notes.md:12`,
    `${CWD}/README.md`,
  ]);
  expect(codeNamed("llms.txt")).toHaveLength(1);
  expect(codeNamed("foo")).toHaveLength(1);
});

it("does not suppress a recovered explicit path when an unrelated bare name is missing", async () => {
  await render("First line has paddings before this `llms.txt`.\n\n-       Check `docs/notes.md`.");
  expect(links().map((link) => link.props.href)).toEqual([`${CWD}/docs/notes.md`]);
});

it("opens each confirmed bare brace expansion at its own Markdown line", async () => {
  state.existing.add(`${CWD}/README-1.md`).add(`${CWD}/README-2.md`);
  await render("See `README-{1,2}.md:12`.");
  expect(links()).toHaveLength(2);
  for (const link of links()) {
    await act(async () => {
      link.props.onClick({ preventDefault: vi.fn(), stopPropagation: vi.fn() });
    });
  }
  expect(state.openFile.mock.calls).toEqual([
    [threadRef, "README-1.md", 12],
    [threadRef, "README-2.md", 12],
  ]);
});

it("expands a bare pattern only in the named folder", async () => {
  state.existing.add(`${CWD}/docs`).add(`${CWD}/docs/findings-1.md`).add(`${CWD}/findings-2.md`);
  await render("In `docs/` see `findings-*.md`.");
  expect(links().map((link) => link.props.href)).toEqual([
    `${CWD}/docs`,
    `${CWD}/docs/findings-1.md`,
  ]);
});

it("keeps repeated recovered names in their folders as a streaming message grows", async () => {
  state.existing
    .add(`${CWD}/one`)
    .add(`${CWD}/one/README.md`)
    .add(`${CWD}/two`)
    .add(`${CWD}/two/README.md`);
  const message = (tail: string) => (
    <ChatMarkdown
      isStreaming
      cwd={CWD}
      threadRef={threadRef}
      text={
        "~~~ts\nconst hidden = `llms.txt`;\n~~~\n\n-       `one/` see `README.md`\n-       `two/` see `README.md`" +
        tail
      }
    />
  );
  await act(async () => {
    renderer = create(message(""));
  });
  const targets = () => links().map((link) => link.props.href);
  const expected = [`${CWD}/one`, `${CWD}/one/README.md`, `${CWD}/two`, `${CWD}/two/README.md`];
  expect(targets()).toEqual(expected);
  const reads = [...state.reads];
  await act(async () => renderer!.update(message(" for details.")));
  expect(targets()).toEqual(expected);
  expect(state.reads).toEqual(reads);
});

it("keeps the line when a relative folder supplies the matching Markdown file", async () => {
  state.existing.add(`${CWD}/docs`).add(`${CWD}/docs/findings-1.md`);
  await render("In `docs/` see `findings-?.md:12`.");
  const link = links()[1];
  expect(link?.props.href).toBe(`${CWD}/docs/findings-1.md:12`);
  await act(async () => {
    link!.props.onClick({ preventDefault: vi.fn(), stopPropagation: vi.fn() });
  });
  expect(state.openFile).toHaveBeenCalledWith(threadRef, "docs/findings-1.md", 12);
});

it("keeps bare names in reading order with authored links in the file viewer", async () => {
  state.existing.add(`${CWD}/first.txt`).add(`${CWD}/second.txt`).add(`${CWD}/third.txt`);
  await render("See [first.txt](first.txt) and then `second.txt`.\n\n-       Check `third.txt`.");
  const link = linkNamed("second.txt");
  expect(link).toBeDefined();
  await act(async () => {
    link!.props.onClick({ preventDefault: vi.fn(), stopPropagation: vi.fn() });
  });
  const viewer = renderer!.root.findByProps({ "data-file-viewer": `${CWD}/second.txt` });
  expect(viewer.props["data-links"]).toBe(`${CWD}/first.txt,${CWD}/second.txt,${CWD}/third.txt`);
});
