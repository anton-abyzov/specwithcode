// @vitest-environment jsdom
import * as Cause from "effect/Cause";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, afterEach, expect, it, vi } from "vite-plus/test";
import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  type SharePreview,
  AuthFilesystemWriteScope,
} from "@specweave-studio/contracts";
import { emptyWhiteboardText } from "@specweave-studio/shared/officeWhiteboard";
import * as NodeBuffer from "node:buffer";
import {
  WHITEBOARD_HOST_PROPERTY,
  type WhiteboardFrameElement,
  type WhiteboardFrameApi,
} from "../office/whiteboard/bridge";
import { whiteboardExports } from "./whiteboardExports";
import { LinkReceipts } from "./LinkGrantDialog";
import { PreviewDetails, ShareDialog, SharePageButton } from "./ShareDialog";

const calls = vi.hoisted(() => ({
  links: false,
  grant: vi.fn(),
  preview: vi.fn(),
  freeze: vi.fn(),
  exportZip: vi.fn(),
  open: vi.fn(),
  readBoard: vi.fn(),
  pick: vi.fn(),
  download: vi.fn(),
  write: true,
  connected: true,
  personal: false,
}));
vi.mock("../../studio/shareBundles", () => ({ shareBundles: calls }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: { label?: string }) =>
    command.label === "share:grant" ? calls.grant : command,
}));
vi.mock("../../state/entities", () => ({
  useThreadShell: () => ({ projectId: "project" }),
  useProject: () => ({ workspaceSettings: { kind: calls.personal ? "personal" : "code" } }),
}));
vi.mock("../../state/session", () => ({
  useEnvironmentSessionState: () => ({ data: { authenticated: true } }),
  useEnvironmentScope: (_: unknown, scope: string) =>
    scope !== AuthFilesystemWriteScope || calls.write,
  usePreparedConnection: () => ({
    _tag: calls.connected ? "Some" : "None",
    value: calls.connected ? {} : undefined,
  }),
  readPreparedConnection: () =>
    calls.connected ? { httpBaseUrl: "https://files.example.test/base" } : null,
}));
vi.mock("../../state/presentation", () => ({
  useEnvironmentPresentation: () => ({ isReady: true }),
}));
vi.mock("../../state/environments", () => ({
  usePrimaryEnvironmentId: () => "primary",
  useEnvironment: () => ({
    connection: { phase: "connected" },
    serverConfig: { settings: { shareWebLinks: calls.links } },
  }),
}));
vi.mock("../../localApi", () => ({
  ensureLocalApi: () => ({
    dialogs: { pickSaveFile: calls.pick, downloadShareZip: calls.download },
  }),
}));
vi.mock("../ui/dialog", () => {
  const part = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return {
    Dialog: ({
      children,
      onOpenChange,
    }: {
      children: ReactNode;
      onOpenChange?: (open: boolean, details: { cancel: () => void }) => void;
    }) => (
      <div>
        <button data-close-parent onClick={() => onOpenChange?.(false, { cancel: () => {} })}>
          Dismiss parent
        </button>
        {children}
      </div>
    ),
    DialogPopup: part,
    DialogHeader: part,
    DialogTitle: part,
    DialogPanel: part,
    DialogFooter: part,
  };
});
const data: SharePreview = {
  digest: "a".repeat(64),
  base: "",
  conflict: null,
  pages: [],
  files: [
    {
      path: "notes.md",
      sourcePath: "docs/notes.md",
      type: "markdown",
      size: 3700,
      scan: "checked",
    },
  ],
  count: 1,
  totalBytes: 3700,
  noImage: ["board.excalidraw"],
  generated: [],
  excluded: [
    { path: "private.md", reason: "token", override: "type-name" },
    { path: "secret.env", reason: "secret-name", override: "never" },
  ],
  findings: [
    {
      path: "private.md",
      finding: "token",
      scan: "checked",
      included: false,
      detail: "GitHub token",
    },
    {
      path: "docs/notes.md",
      finding: "home-path",
      scan: "partly-checked",
      included: true,
      detail: null,
    },
  ],
  scan: { checked: 4, partlyChecked: 3, notCheckedBinary: 2, notCheckedBudget: 1 },
};
const success = (value: unknown) => ({ _tag: "Success", value });
const target = {
  environmentId: EnvironmentId.make("primary"),
  projectId: ProjectId.make("project"),
  workspaceRoot: "/project",
  items: [{ kind: "path", relativePath: "docs/notes.md" }],
  name: "Workshop",
  onClose: vi.fn(),
} as const;
let root: Root, host: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(navigator, "userActivation", {
    configurable: true,
    value: { isActive: true },
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("desktopBridge", { pickSaveFile: calls.pick });
  vi.clearAllMocks();
  calls.links = false;
  calls.write = true;
  calls.connected = true;
  calls.personal = false;
  calls.preview.mockResolvedValue(success(data));
  calls.freeze.mockResolvedValue(success({ manifest: { id: "frozen" } }));
  calls.exportZip.mockResolvedValue(success({}));
  calls.open.mockResolvedValue(
    success({ relativeUrl: "/view/abc/", expiresAt: Date.now() + 60000 }),
  );
  calls.pick.mockResolvedValue("/tmp/a.zip");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "userActivation");
  vi.useRealTimers();
});
const next = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(260);
  });
async function render(node: ReactNode = <ShareDialog {...target} />) {
  await act(async () => root.render(<LinkReceipts>{node}</LinkReceipts>));
  await next();
}
const buttons = () => Array.from(host.querySelectorAll("button"));
const button = (label: string) => buttons().find((b) => b.textContent === label)!;
const click = (label: string) => act(async () => button(label).click());
const type = (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
it("labels each count, findings and size and requires a case-sensitive name", async () => {
  const restore = vi.fn();
  await render(<PreviewDetails preview={data} remove={() => {}} restore={restore} />);
  for (const value of [
    "4Fully scanned",
    "3Partly checked",
    "2Not checked (binary)",
    "1Not checked (limit)",
  ])
    expect(
      Array.from(host.querySelectorAll("strong")).some(
        (el) => el.parentElement?.textContent === value,
      ),
    ).toBe(true);
  expect(host.textContent).toContain("Included (1) · 3.7 kB");
  for (const label of [
    "Names your home folder",
    "Sensitive name",
    "Token",
    "GitHub token",
    "No image",
    "File partly scanned",
  ])
    expect(host.textContent).toContain(label);
  expect(host.textContent).not.toMatch(/clean|API key/i);
  const input = host.querySelector("input")!;
  expect(button("Include").disabled).toBe(true);
  await type(input, "Private.md");
  expect(button("Include").disabled).toBe(true);
  await type(input, "private.md");
  expect(button("Include").disabled).toBe(false);
  await click("Include");
  expect(restore).toHaveBeenCalledWith(data.excluded[0], "private.md");
});
it("bounds the DOM for 20,000 files", () => {
  const files = Array.from({ length: 20000 }, (_, i) => ({ ...data.files[0]!, path: i + ".md" }));
  const html = renderToStaticMarkup(
    <PreviewDetails
      preview={{ ...data, files, count: files.length }}
      remove={() => {}}
      restore={() => {}}
    />,
  );
  expect(html.match(/Leave out/g)).toHaveLength(200);
  expect(html).toContain("Show more");
  expect(html).toContain("Filter paths");
});
it("orders the channels, cancels before freeze and saves exactly the confirmed preview", async () => {
  await render();
  expect(
    buttons()
      .slice(-4)
      .map((b) => [b.textContent, b.disabled]),
  ).toEqual([
    ["Save as zip", false],
    ["Private link", true],
    ["Public link", true],
    ["Share with a person", true],
  ]);
  calls.pick.mockResolvedValueOnce(null);
  await click("Save as zip");
  expect(calls.freeze).not.toHaveBeenCalled();
  expect(calls.exportZip).not.toHaveBeenCalled();
  await click("Save as zip");
  expect(calls.freeze).toHaveBeenCalledExactlyOnceWith({
    ...calls.preview.mock.calls[0]![0],
    input: { ...calls.preview.mock.calls[0]![0].input, digest: data.digest },
  });
  expect(calls.exportZip).toHaveBeenCalledExactlyOnceWith({
    environmentId: "primary",
    input: { id: "frozen", path: "/tmp/a.zip" },
  });
  expect(calls.freeze).toHaveBeenCalledBefore(calls.exportZip);
});
it.each(["Retry", "Save as zip"])(
  "picks another destination with %s without refreezing",
  async (action) => {
    calls.pick.mockResolvedValueOnce("/tmp/denied.zip").mockResolvedValueOnce("/tmp/another.zip");
    calls.exportZip.mockRejectedValueOnce({ code: "integrity" });
    await render();
    await click("Save as zip");
    expect(host.textContent).toContain("The zip could not be verified.");
    await click(action);
    expect(calls.freeze).toHaveBeenCalledTimes(1);
    expect(calls.exportZip).toHaveBeenCalledTimes(2);
    expect(calls.pick).toHaveBeenCalledTimes(2);
    expect(calls.exportZip.mock.calls.map(([request]) => request.input)).toEqual([
      { id: "frozen", path: "/tmp/denied.zip" },
      { id: "frozen", path: "/tmp/another.zip" },
    ]);
  },
);
it("previews again on a mismatch and waits for fresh consent", async () => {
  calls.freeze.mockRejectedValueOnce({ code: "preview_mismatch" });
  await render();
  const typed = host.querySelector<HTMLInputElement>("details input")!;
  await type(typed, "priv");
  calls.preview.mockResolvedValue(success({ ...data, digest: "b".repeat(64) }));
  await click("Save as zip");
  expect(button("Save as zip").disabled).toBe(true);
  await next();
  expect(host.querySelector("details input")).toBe(typed);
  expect(typed.value).toBe("priv");
  expect(host.textContent).toContain("The files changed. Check the new list and save again.");
  expect(calls.preview).toHaveBeenCalledTimes(2);
  expect(calls.exportZip).not.toHaveBeenCalled();
  await click("Save as zip");
  expect(calls.freeze.mock.calls[1]![0].input.digest).toBe("b".repeat(64));
});
it.each(["primary", "remote"])("opens a separate browser download for %s", async (id) => {
  vi.stubGlobal("desktopBridge", undefined);
  const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    expect(this.href).toBe("https://files.example.test/view/abc/zip");
    expect(this.target).toBe("_blank");
    expect(this.rel).toBe("noopener");
    expect(this.referrerPolicy).toBe("no-referrer");
  });
  await render(<ShareDialog {...target} environmentId={EnvironmentId.make(id)} />);
  await click("Save as zip");
  expect(calls.pick).not.toHaveBeenCalled();
  expect(calls.exportZip).not.toHaveBeenCalled();
  expect(calls.open.mock.calls[0]![0].input).toEqual({ id: "frozen" });
  expect(download).toHaveBeenCalledTimes(1);
  expect(target.onClose).toHaveBeenCalledTimes(1);
});
it.each(["remote", "local-off"])(
  "starts a native download without touching an anchor on desktop %s",
  async (mode) => {
    const anchor = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.stubGlobal("desktopBridge", {
      pickSaveFile: calls.pick,
      downloadShareZip: calls.download,
      getLocalEnvironmentEnabled: () => mode !== "local-off",
    });
    calls.download
      .mockResolvedValueOnce("cancelled")
      .mockResolvedValueOnce("failed")
      .mockResolvedValueOnce("completed");
    await render(
      <ShareDialog
        {...target}
        environmentId={EnvironmentId.make(mode === "remote" ? "remote" : "primary")}
      />,
    );
    await click("Save as zip");
    expect(target.onClose).not.toHaveBeenCalled();
    expect(button("Retry")).toBeUndefined();
    await click("Save as zip");
    expect(target.onClose).not.toHaveBeenCalled();
    await click("Retry");
    expect(anchor).not.toHaveBeenCalled();
    expect(calls.pick).not.toHaveBeenCalled();
    expect(calls.exportZip).not.toHaveBeenCalled();
    expect(calls.freeze).toHaveBeenCalledTimes(1);
    expect(calls.download).toHaveBeenCalledTimes(3);
    expect(calls.download).toHaveBeenCalledWith("https://files.example.test/view/abc/zip");
    expect(target.onClose).toHaveBeenCalledTimes(1);
  },
);
it.each(["remote", "local-off", "no-picker"])(
  "keeps signed URLs out of the system browser on desktop %s",
  async (mode) => {
    if (mode === "local-off")
      vi.stubGlobal("desktopBridge", {
        pickSaveFile: calls.pick,
        getLocalEnvironmentEnabled: () => false,
      });
    if (mode === "no-picker") vi.stubGlobal("desktopBridge", {});
    await render(
      <ShareDialog
        {...target}
        environmentId={EnvironmentId.make(mode === "remote" ? "remote" : "primary")}
      />,
    );
    expect(button("Save as zip").disabled).toBe(true);
    expect(host.textContent).toContain("Open this project in a browser");
    await click("Save as zip");
    expect(calls.open).not.toHaveBeenCalled();
    expect(calls.freeze).not.toHaveBeenCalled();
  },
);
it("requires a prepared connection before freezing", async () => {
  calls.connected = false;
  await render();
  expect(button("Save as zip").disabled).toBe(true);
  await click("Save as zip");
  expect(calls.freeze).not.toHaveBeenCalled();
});
it("does not freeze an unnormalized extension", async () => {
  calls.pick.mockResolvedValueOnce("/tmp/a.ZIP");
  await render();
  await click("Save as zip");
  expect(calls.freeze).not.toHaveBeenCalled();
});
it("explains missing write access", async () => {
  calls.write = false;
  await render();
  expect(button("Save as zip").disabled).toBe(true);
  expect(host.textContent).toContain("Write access is required");
});
it("keeps the inventory while a title is empty", async () => {
  await render();
  await type(host.querySelector("input")!, " ");
  await next();
  expect(host.textContent).toContain("A title is required");
  expect(host.textContent).toContain("notes.md");
  expect(button("Save as zip").disabled).toBe(true);
  expect(calls.preview).toHaveBeenCalledTimes(1);
});
it("shares the owning thread's page and hides personal projects", async () => {
  const node = (
    <SharePageButton
      threadRef={{ environmentId: target.environmentId, threadId: ThreadId.make("thread") }}
      title="Brief"
      attachmentId="sheet"
    />
  );
  calls.personal = true;
  await render(node);
  expect(host.textContent).toBe("");
  calls.personal = false;
  await render(<div>{node}</div>);
  await click("Share…");
  await next();
  expect(calls.preview.mock.calls[0]![0].input.items).toEqual([
    { kind: "html-render", threadId: "thread", attachmentId: "sheet" },
  ]);
});
const board = { ...data.files[0]!, type: "whiteboard" as const, path: "a.excalidraw" };
function drawing(size = 16) {
  vi.stubGlobal("Blob", NodeBuffer.Blob);
  const load = vi.fn();
  vi.spyOn(document.body, "append").mockImplementation((node) => {
    const frame = node as WhiteboardFrameElement;
    frame[WHITEBOARD_HOST_PROPERTY]!.onReady({
      load,
      exportPng: async () =>
        new NodeBuffer.Blob([new Uint8Array([137, 80, 78, 71]), new Uint8Array(size - 4)]),
      exportSvg: async () => "<svg/>",
    } as unknown as WhiteboardFrameApi);
  });
  return load;
}
it("encodes paired drawings and enforces the total byte budget", async () => {
  drawing(4 * 1024 * 1024);
  const exports = await whiteboardExports(
    Array.from({ length: 5 }, (_, i) => ({ ...board, path: i + ".excalidraw" })),
    async () => emptyWhiteboardText(),
    new AbortController().signal,
  );
  expect(exports).toHaveLength(3);
  expect(exports[0]!.pngBase64.startsWith("iVBORw")).toBe(true);
  expect(atob(exports[0]!.svgBase64)).toBe("<svg/>");
});
it("drops a declined pair once and caches the drawing across title edits", async () => {
  const load = drawing();
  calls.readBoard.mockResolvedValue(success({ contents: emptyWhiteboardText() }));
  calls.preview.mockImplementation(async ({ input }) => {
    if (input.whiteboards)
      return { _tag: "Failure", cause: Cause.fail({ code: "invalid", path: board.path }) };
    return success({ ...data, files: [board], noImage: [board.path] });
  });
  await render();
  expect(calls.preview).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain("No image");
  await type(host.querySelector("input")!, "Updated");
  await next();
  expect(load).toHaveBeenCalledTimes(1);
  calls.readBoard.mockResolvedValue(
    success({ contents: emptyWhiteboardText({ source: "edited" }) }),
  );
  await type(host.querySelector("input")!, "Another title");
  await next();
  expect(load).toHaveBeenCalledTimes(2);
});
it("attempts at most twenty boards and omits failed drawings", async () => {
  const files = Array.from({ length: 21 }, (_, i) => ({
    path: i + ".excalidraw",
    sourcePath: "docs/" + i + ".excalidraw",
    size: 1,
    type: "whiteboard" as const,
    scan: "checked" as const,
  }));
  const reads: string[] = [];
  const pairs = await whiteboardExports(
    files,
    async (path) => {
      reads.push(path);
      return "invalid";
    },
    new AbortController().signal,
  );
  expect(reads).toEqual(files.slice(0, 20).map((file) => file.sourcePath));
  expect(pairs).toEqual([]);
});
it("lists a rendered page once and drops its item without removing other files", async () => {
  const page = { kind: "html-render" as const, threadId: ThreadId.make("t"), attachmentId: "page" };
  calls.preview.mockResolvedValueOnce(
    success({
      ...data,
      pages: [{ ...page, size: 2300 }],
      count: 3,
      generated: [
        { path: "page-1.html", role: "view", size: 2300 },
        { path: "index.html", role: "index", size: 100 },
      ],
    }),
  );
  await render(
    <ShareDialog
      {...target}
      items={[...target.items, page]}
      pageTitles={new Map([["page", "Report"]])}
    />,
  );
  expect(host.textContent).toContain("Report · page-1.html");
  expect(host.textContent).toContain("2.3 kB");
  expect(buttons().filter((b) => b.textContent === "Leave out")).toHaveLength(2);
  expect(host.textContent).toContain("Follows the selection");
  await act(async () =>
    buttons()
      .filter((b) => b.textContent === "Leave out")[1]!
      .click(),
  );
  await next();
  expect(calls.preview.mock.calls[1]![0].input.items).toEqual(target.items);
});
it("retries preview separately and never displays raw exceptions", async () => {
  calls.preview.mockRejectedValueOnce(new Error("internal details"));
  await render();
  expect(host.textContent).not.toContain("internal details");
  await click("Retry");
  await next();
  expect(calls.preview).toHaveBeenCalledTimes(2);
  expect(calls.freeze).not.toHaveBeenCalled();
  expect(button("Save as zip").disabled).toBe(false);
});

it("locks the picker synchronously even before a second click can render", async () => {
  await render();
  const save = button("Save as zip");
  calls.pick.mockImplementationOnce(() => {
    save.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    return Promise.resolve("/tmp/a.zip");
  });
  await click("Save as zip");
  expect(calls.pick).toHaveBeenCalledTimes(1);
  expect(calls.freeze).toHaveBeenCalledTimes(1);
  expect(calls.exportZip).toHaveBeenCalledTimes(1);
});
it.each(["unmount", "environment", "project"])("ignores the picker after %s", async (change) => {
  let finish!: (path: string) => void;
  calls.pick.mockReturnValueOnce(
    new Promise<string>((resolve) => {
      finish = resolve;
    }),
  );
  await render();
  await click("Save as zip");
  expect(calls.pick).toHaveBeenCalledTimes(1);
  await render(
    change === "unmount" ? null : (
      <ShareDialog
        {...target}
        {...(change === "environment"
          ? { environmentId: EnvironmentId.make("other") }
          : { projectId: ProjectId.make("other") })}
      />
    ),
  );
  await act(async () => finish("/tmp/stale.zip"));
  expect(calls.freeze).not.toHaveBeenCalled();
  expect(target.onClose).not.toHaveBeenCalled();
});
it("refuses a non-zip picker result before freeze", async () => {
  calls.pick.mockResolvedValueOnce("/tmp/other.txt");
  await render();
  await click("Save as zip");
  expect(calls.freeze).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Check the selection and zip destination.");
});
it("clears a failed preview retry when the title is erased", async () => {
  calls.preview.mockRejectedValueOnce(new Error());
  await render();
  expect(button("Retry")).toBeTruthy();
  await type(host.querySelector("input")!, "");
  expect(button("Retry")).toBeUndefined();
  expect(host.textContent).toContain("A title is required");
});
it("preserves a partially typed name and closed list during and after refresh", async () => {
  await render();
  const name = host.querySelector("details input")!;
  await type(name as HTMLInputElement, "priv");
  host.querySelector("details")!.open = false;
  await type(host.querySelector("input")!, "New title");
  expect(host.querySelector("details input")).toBe(name);
  await next();
  expect(host.querySelector("details")!.open).toBe(false);
  expect(host.querySelector<HTMLInputElement>("details input")!.value).toBe("priv");
});
it("revokes consent for a flagged generated view without removing the source", async () => {
  const path = "notes.md.html";
  calls.preview
    .mockResolvedValueOnce(
      success({ ...data, excluded: [{ path, reason: "token", override: "type-name" }] }),
    )
    .mockResolvedValueOnce(
      success({ ...data, generated: [{ path, role: "view", size: 10 }], excluded: [] }),
    );
  await render();
  await type(host.querySelector<HTMLInputElement>("details input")!, path);
  await click("Include");
  await next();
  expect(calls.preview.mock.calls[1]![0].input.choices.includeFlagged).toEqual([path]);
  await act(async () =>
    buttons()
      .filter((b) => b.textContent === "Leave out")[1]!
      .click(),
  );
  await next();
  expect(calls.preview.mock.calls[2]![0].input.choices).toEqual({
    remove: [],
    addBack: [],
    includeFlagged: [],
  });
});

it.each([undefined, "other.excalidraw"])("stops on a drawing refusal naming %s", async (path) => {
  drawing();
  calls.readBoard.mockResolvedValue(success({ contents: emptyWhiteboardText() }));
  calls.preview.mockResolvedValueOnce(success({ ...data, files: [board] })).mockResolvedValueOnce({
    _tag: "Failure",
    cause: Cause.fail({ code: "invalid", ...(path ? { path } : {}) }),
  });
  await render();
  expect(calls.preview).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain("Check the selection and zip destination.");
  expect(button("Save as zip").disabled).toBe(true);
});
it("shows files immediately and stops a stalled read at the 30 second deadline", async () => {
  calls.preview.mockResolvedValue(
    success({ ...data, files: [board, ...data.files], noImage: [board.path] }),
  );
  calls.readBoard.mockReturnValueOnce(new Promise(() => {}));
  await render();
  expect(host.textContent).toContain("Drawing…");
  expect(host.textContent).toContain("notes.md");
  expect(button("Save as zip").disabled).toBe(true);
  await act(async () => vi.advanceTimersByTimeAsync(30000));
  expect(host.textContent).toContain("No image");
  expect(button("Save as zip").disabled).toBe(false);
});
it.each(["abort", "timeout"])(
  "clears the local frame on %s and strips element links",
  async (mode) => {
    const controller = new AbortController();
    const pending = whiteboardExports(
      [board],
      async () =>
        JSON.stringify({
          elements: [
            { type: "rectangle", link: "https://example.invalid" },
            { isDeleted: true, x: 20000 },
          ],
        }),
      controller.signal,
    );
    await vi.advanceTimersByTimeAsync(0);
    const frame = document.querySelector("iframe") as WhiteboardFrameElement;
    expect(frame.src.endsWith("whiteboard.html")).toBe(true);
    expect(JSON.parse(frame[WHITEBOARD_HOST_PROPERTY]!.text).elements[0].link).toBeNull();
    if (mode === "abort") controller.abort();
    else await vi.advanceTimersByTimeAsync(15000);
    expect(await pending).toEqual([]);
    expect(frame.isConnected).toBe(false);
  },
);
it.each([
  { files: { image: { dataURL: "https://example.invalid/remote" } } },
  {
    elements: [
      { type: "rectangle", x: 0, y: 0 },
      { type: "rectangle", x: 16000, y: 16000 },
    ],
  },
  { elements: [{ type: "rectangle", width: 6000, height: 6000 }] },
  { elements: [{ type: "rectangle", width: 8200, height: 1 }] },
])("rejects held files and oversized canvases before attaching the frame", async (scene) => {
  const append = vi.spyOn(document.body, "append");
  const result = await whiteboardExports(
    [board],
    async () => JSON.stringify(scene),
    new AbortController().signal,
  );
  expect(result).toEqual([]);
  expect(append).not.toHaveBeenCalled();
});
it("names withheld and included pages in selection order across a numbering gap", async () => {
  const pages = ["a", "b"].map((attachmentId) => ({
    kind: "html-render" as const,
    threadId: ThreadId.make("t"),
    attachmentId,
  }));
  const path = "page-2.html";
  calls.preview.mockResolvedValueOnce(
    success({
      ...data,
      generated: [{ path: "page-3.html", role: "view", size: 16 }],
      pages: [{ ...pages[1], size: 16 }],
      excluded: [{ path, override: "type-name", reason: "token" }],
      findings: [
        { ...data.findings[0], path },
        { ...data.findings[0], path: "page-3.html", included: true },
      ],
    }),
  );
  await render(
    <ShareDialog
      {...target}
      items={pages}
      pageTitles={
        new Map([
          ["a", "Intro"],
          ["b", "Conclusion"],
        ])
      }
    />,
  );
  expect(host.textContent?.match(/Intro · page-2.html/g)).toHaveLength(2);
  expect(host.textContent?.match(/Conclusion · page-3.html/g)).toHaveLength(2);
});
it.each(["Leave out", "Include"])("keeps focus in the dialog after %s", async (label) => {
  await render();
  if (label === "Include")
    await type(host.querySelector<HTMLInputElement>("details input")!, "private.md");
  button(label).focus();
  await click(label);
  expect(document.activeElement).toBe(host.querySelector("input"));
  expect(host.querySelector('[aria-busy="true"]')).toBeTruthy();
  expect(button(label).disabled).toBe(true);
});

it("keeps a delayed cross-origin download in the dialog for an explicit click", async () => {
  vi.stubGlobal("desktopBridge", undefined);
  const anchor = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  calls.open.mockImplementationOnce(async () => {
    Object.defineProperty(navigator, "userActivation", {
      configurable: true,
      value: { isActive: false },
    });
    return success({ relativeUrl: "/view/abc/", expiresAt: Date.now() + 60000 });
  });
  await render();
  await click("Save as zip");
  expect(anchor).not.toHaveBeenCalled();
  expect(target.onClose).not.toHaveBeenCalled();
  await click("Download zip");
  expect(anchor).toHaveBeenCalledTimes(1);
  expect(anchor.mock.contexts[0]).toMatchObject({
    href: "https://files.example.test/view/abc/zip",
    target: "_blank",
    rel: "noopener",
    referrerPolicy: "no-referrer",
  });
  expect(calls.freeze).toHaveBeenCalledTimes(1);
  expect(calls.open).toHaveBeenCalledTimes(1);
  expect(target.onClose).not.toHaveBeenCalled();
  await type(host.querySelector("input")!, "Updated");
  expect(button("Download zip")).toBeUndefined();
});
it("removes the frame immediately if the ready callback cannot load the scene", async () => {
  const pending = whiteboardExports(
    [board],
    async () => emptyWhiteboardText(),
    new AbortController().signal,
  );
  await vi.advanceTimersByTimeAsync(0);
  const frame = document.querySelector("iframe") as WhiteboardFrameElement;
  const load = vi.fn(() => {
    throw new Error("bad scene");
  });
  frame[WHITEBOARD_HOST_PROPERTY]!.onReady({ load } as unknown as WhiteboardFrameApi);
  expect(await pending).toEqual([]);
  expect(load).toHaveBeenCalledOnce();
  expect(frame.isConnected).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

vi.mock("../../cloud/primaryCloudLinkState", () => ({
  usePrimaryCloudLinkState: () => ({
    target: { environmentId: "primary" },
    data: { linked: true },
  }),
}));
it("freezes one reviewed bundle and grants its exact root hash", async () => {
  calls.links = true;
  calls.freeze.mockResolvedValueOnce(success({ manifest: { id: "frozen", rootHash: "reviewed" } }));
  calls.grant.mockResolvedValueOnce(success({ url: "example", passcode: "words" }));
  await render();
  await click("Private link");
  await click("Create link");
  expect(calls.freeze).toHaveBeenCalledOnce();
  expect(calls.grant).toHaveBeenCalledOnce();
  await act(async () => host.querySelector<HTMLButtonElement>("[data-close-parent]")!.click());
  expect(target.onClose).toHaveBeenCalledOnce();
  await render(null);
  expect(host.textContent).not.toContain("Share files");
  expect(
    Array.from(
      host.querySelectorAll("textarea[readonly]"),
      (f) => (f as HTMLTextAreaElement).value,
    ),
  ).toEqual(["example", "words"]);
  expect(calls.grant.mock.calls[0]![0].input).toMatchObject({
    bundleId: "frozen",
    rootHash: "reviewed",
  });
});
it("blocks link creation on a preview conflict", async () => {
  calls.links = true;
  calls.preview.mockResolvedValue(
    success({ ...data, conflict: { kind: "same-name", first: "x", second: "X" } }),
  );
  await render();
  expect(button("Private link").disabled).toBe(true);
  await click("Private link");
  expect(button("Create link")).toBeUndefined();
  expect(calls.freeze).not.toHaveBeenCalled();
  expect(calls.grant).not.toHaveBeenCalled();
});

it.each([
  ["not_found", "A selected item is missing."],
  ["quota", "Bundle storage is full."],
  ["too_large", "The bundle exceeds 4 GB."],
  ["too_many_entries", "Choose fewer files."],
  ["changed", "A file changed while being read. Try again."],
  ["path_conflict", "Resolve conflicting file names."],
  ["person_only", "Open Persi on this computer to save the zip."],
])("explains a %s freeze failure before making a link", async (code, message) => {
  calls.links = true;
  calls.freeze.mockRejectedValueOnce({ code });
  await render();
  await click("Private link");
  await click("Create link");
  expect(host.textContent).toContain(message);
  expect(calls.grant).not.toHaveBeenCalled();
});

it("closes the stale link form and shows the changed-files alert on the new preview", async () => {
  calls.links = true;
  calls.freeze.mockRejectedValueOnce({ code: "preview_mismatch" });
  await render();
  await click("Private link");
  await click("Create link");
  await next();
  expect(button("Create link")).toBeUndefined();
  expect(host.textContent).toContain("The files changed. Check the new list and save again.");
  expect(calls.preview).toHaveBeenCalledTimes(2);
  expect(calls.grant).not.toHaveBeenCalled();
});

it("freezes again if the bundle was removed before the grant", async () => {
  calls.links = true;
  calls.grant.mockRejectedValueOnce({ code: "not_found" });
  calls.grant.mockResolvedValueOnce(success({ url: "example", passcode: "words" }));
  await render();
  await click("Private link");
  await click("Create link");
  expect(host.textContent).toContain("This bundle no longer exists.");
  await click("Create link");
  expect(calls.freeze).toHaveBeenCalledTimes(2);
  expect(calls.grant).toHaveBeenCalledTimes(2);
});

it("requires a new freeze after a grant mismatch and clears the notice on success", async () => {
  calls.links = true;
  calls.grant.mockRejectedValueOnce({ code: "preview_mismatch" });
  calls.grant.mockResolvedValueOnce(success({ url: "example", passcode: "words" }));
  await render();
  await click("Private link");
  await click("Create link");
  await next();
  expect(button("Create link")).toBeUndefined();
  expect(calls.preview).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain("The files changed.");
  await click("Private link");
  await click("Create link");
  expect(calls.freeze).toHaveBeenCalledTimes(2);
  expect(host.textContent).not.toContain("The files changed.");
});

it("freezes again when a saved bundle has been deleted", async () => {
  calls.exportZip.mockRejectedValueOnce({ code: "not_found" });
  await render();
  await click("Save as zip");
  await click("Retry");
  expect(calls.freeze).toHaveBeenCalledTimes(2);
  expect(calls.exportZip).toHaveBeenCalledTimes(2);
});
