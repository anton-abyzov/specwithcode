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
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => null }));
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
          kind: /\.[a-z]+$/.test(path) ? "file" : "directory",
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

it("links a bare name the machine has", async () => {
  await render("See `README.md`.");
  expect(linkNamed("README.md")?.props.href).toBe(`${CWD}/README.md`);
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
  later();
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

it("drops a deleted file named again with a line in another message", async () => {
  await render("See `README.md`.");
  expect(linkNamed("README.md")).toBeDefined();
  await act(async () => renderer?.unmount());
  state.existing.delete(`${CWD}/README.md`);
  state.refreshes = [];
  later();
  await render("Line `README.md:12`.");
  expect(state.refreshes.every(Boolean)).toBe(true);
  expect(links()).toHaveLength(0);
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

it("reuses a recent host listing within the short TTL and drops a deleted file once it expires", async () => {
  await render("See `README.md`.");
  expect(linkNamed("README.md")).toBeDefined();
  expect(state.listEntries).toHaveBeenCalledTimes(1);
  state.existing.delete(`${CWD}/README.md`);

  // Within the 5s TTL, a second message mounting alongside reuses the cached listing.
  const withinTtl = create(
    <ChatMarkdown cwd={CWD} threadRef={threadRef} text="Line `README.md:12`." />,
  );
  await act(async () => {});
  expect(state.listEntries).toHaveBeenCalledTimes(1);
  expect(withinTtl.root.findAllByType("a")).toHaveLength(1);
  await act(async () => withinTtl.unmount());

  // Past the TTL, a fresh host listing runs and drops the deleted file.
  later();
  const afterTtl = create(
    <ChatMarkdown cwd={CWD} threadRef={threadRef} text="Line `README.md:12`." />,
  );
  await act(async () => {});
  expect(state.listEntries).toHaveBeenCalledTimes(2);
  expect(afterTtl.root.findAllByType("a")).toHaveLength(0);
  await act(async () => afterTtl.unmount());
});

it("caches negative host misses within the short TTL and re-checks after expiry", async () => {
  await render("Missing `ghost.txt`.");
  expect(links()).toHaveLength(0);
  const readsAfterFirst = state.reads.length;

  // Another message naming the same missing file within the TTL hits the negative cache.
  const second = create(<ChatMarkdown cwd={CWD} threadRef={threadRef} text="Still `ghost.txt`." />);
  await act(async () => {});
  expect(state.reads).toHaveLength(readsAfterFirst);
  expect(second.root.findAllByType("a")).toHaveLength(0);
  await act(async () => second.unmount());

  // Once the file appears and the TTL expires, the next render links it.
  state.existing.add(`${CWD}/ghost.txt`);
  later();
  const third = create(<ChatMarkdown cwd={CWD} threadRef={threadRef} text="Now `ghost.txt`." />);
  await act(async () => {});
  expect(state.reads.length).toBeGreaterThan(readsAfterFirst);
  expect(third.root.findAllByType("a")).toHaveLength(1);
  await act(async () => third.unmount());
});

it("does not trust a search index that still lists a deleted file", async () => {
  state.existing.delete(`${CWD}/apps/web/src/app.ts`);
  state.indexed.add(`${CWD}/apps/web/src/app.ts`);
  await render("The bug is at `app.ts:12`.");
  expect(links()).toHaveLength(0);
});
