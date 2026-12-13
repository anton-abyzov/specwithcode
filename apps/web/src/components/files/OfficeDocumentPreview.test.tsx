// @vitest-environment jsdom

import {
  DesignError,
  EnvironmentId,
  type DesignPreviewDocumentResult,
  type DesignPreviewWorkbookResult,
} from "@specweave-studio/contracts";
import { Cause } from "effect";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  capabilities: { officeDocumentPreview: true } as Record<string, boolean> | undefined,
  query: { data: null, error: null, failure: null } as {
    data: unknown;
    error: string | null;
    failure: unknown;
  },
  asked: [] as unknown[],
  canWrite: true,
  sheetProps: null as null | {
    text: string;
    onSave?: (text: string) => Promise<boolean | "conflict">;
  },
  saves: [] as unknown[],
  saveResult: { _tag: "Success", value: { revision: "rev-2" } } as unknown,
  refreshed: 0,
}));

vi.mock("~/i18n", () => ({
  useTx: () => (text: string, values?: Record<string, string>) =>
    text.replace(/\{(\w+)\}/g, (match, key: string) => values?.[key] ?? match),
}));
vi.mock("~/hooks/useTheme", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));
vi.mock("~/state/entities", () => ({
  useServerConfigs: () =>
    new Map([["office-host", { environment: { capabilities: state.capabilities } }]]),
}));
vi.mock("~/state/query", () => ({
  useEnvironmentQuery: (atom: unknown) => {
    state.asked.push(atom);
    return atom === null
      ? { data: null, error: null, failure: null, refresh: () => undefined }
      : {
          ...state.query,
          refresh: () => {
            state.refreshed += 1;
          },
        };
  },
}));
vi.mock("~/state/session", () => ({
  useEnvironmentScope: () => state.canWrite,
}));
vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: () => async (request: unknown) => {
    state.saves.push(request);
    return state.saveResult;
  },
}));
vi.mock("~/components/ui/toast", () => ({
  stackedThreadToast: (toast: unknown) => toast,
  toastManager: { add: () => undefined },
}));
vi.mock("~/studio/design", () => ({
  design: {
    previewWorkbook: (target: unknown) => ({ previewWorkbook: target }),
    previewDocument: (target: unknown) => ({ previewDocument: target }),
    saveWorkbook: { saveWorkbook: true },
  },
}));
vi.mock("../office/SheetView", () => ({
  SheetView: (props: {
    text: string;
    mode?: string;
    onSave?: (text: string) => Promise<boolean | "conflict">;
  }) => {
    state.sheetProps = props;
    return (
      <div data-sheet-view={props.mode ?? ""} data-sheet-editable={props.onSave ? "yes" : "no"}>
        {props.text}
      </div>
    );
  },
}));
vi.mock("~/state/session", () => ({
  useEnvironmentScope: () => state.canWrite,
}));
vi.mock("../office/document/HostDocumentEditor", () => ({
  HostDocumentEditor: (props: { path: string; canWrite: boolean }) => (
    <div data-document-editor={props.canWrite ? "edit" : "read"}>{props.path}</div>
  ),
}));
vi.mock("./DeckPreview", () => ({
  FilePreviewCard: (props: { reason: string; name: string }) => (
    <div data-file-card={props.name}>{props.reason}</div>
  ),
}));

import { HostDocumentPreview, HostWorkbookPreview } from "./OfficeDocumentPreview";

const environmentId = EnvironmentId.make("office-host");

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.capabilities = { officeDocumentPreview: true };
  state.query = { data: null, error: null, failure: null };
  state.asked.length = 0;
  state.canWrite = true;
  state.sheetProps = null;
  state.saves.length = 0;
  state.saveResult = { _tag: "Success", value: { revision: "rev-2" } };
  state.refreshed = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
});

describe("HostWorkbookPreview", () => {
  const WORKBOOK: DesignPreviewWorkbookResult = {
    sheetJson:
      '{"v":1,"kind":"sheet","title":"Budget","tabs":[{"name":"Q1","cells":{"A1":"Rev"}}]}',
    sheetCount: 1,
    truncatedSheets: 0,
    unsupportedFeatures: [],
    revision: "rev-1",
  };
  const renderWorkbook = async (preview: DesignPreviewWorkbookResult) => {
    state.capabilities = { officeDocumentPreview: true, officeWorkbookEdit: true };
    state.query = { data: preview, error: null, failure: null };
    await act(() =>
      root.render(
        <HostWorkbookPreview
          environmentId={environmentId}
          name="budget.xlsx"
          path="/repo/budget.xlsx"
        />,
      ),
    );
  };
  const editable = () =>
    container.querySelector("[data-sheet-view]")?.getAttribute("data-sheet-editable");

  it("saves edits back to the same .xlsx at the revision it read, then at the new one", async () => {
    await renderWorkbook(WORKBOOK);
    expect(editable()).toBe("yes");
    expect(container.textContent).toContain("Edits save to budget.xlsx.");
    let outcome: unknown;
    await act(async () => {
      outcome = await state.sheetProps!.onSave!('{"edited":1}');
    });
    expect(outcome).toBe(true);
    expect(state.saves[0]).toEqual({
      environmentId,
      input: { path: "/repo/budget.xlsx", sheetJson: '{"edited":1}', expectedRevision: "rev-1" },
    });
    expect(container.querySelector("[data-sheet-view]")?.textContent).toBe('{"edited":1}');
    state.saveResult = { _tag: "Success", value: { revision: "rev-3" } };
    await act(async () => {
      await state.sheetProps!.onSave!('{"edited":2}');
    });
    expect((state.saves[1] as { input: { expectedRevision: string } }).input.expectedRevision).toBe(
      "rev-2",
    );
  });

  it("reports a conflict and reloads when the workbook changed on disk", async () => {
    await renderWorkbook(WORKBOOK);
    state.saveResult = {
      _tag: "Failure",
      cause: Cause.fail(new DesignError({ code: "conflict", detail: "changed" })),
    };
    let outcome: unknown;
    await act(async () => {
      outcome = await state.sheetProps!.onSave!("{}");
    });
    expect(outcome).toBe("conflict");
    expect(state.refreshed).toBe(1);
  });

  it("asks before saving a workbook with parts the editor drops", async () => {
    await renderWorkbook({ ...WORKBOOK, unsupportedFeatures: ["Charts"] });
    expect(editable()).toBe("no");
    expect(container.textContent).toContain("Saving here rewrites the file without: Charts.");
    const accept = container.querySelector<HTMLButtonElement>("[data-xlsx-accept-loss]");
    await act(async () => accept!.click());
    expect(editable()).toBe("yes");
  });

  it("stays read-only when truncated, without write access, or on an older server", async () => {
    await renderWorkbook({ ...WORKBOOK, truncatedSheets: 1 });
    expect(editable()).toBe("no");
    state.canWrite = false;
    await renderWorkbook(WORKBOOK);
    expect(editable()).toBe("no");
    state.canWrite = true;
    state.capabilities = { officeDocumentPreview: true };
    await act(() =>
      root.render(
        <HostWorkbookPreview
          environmentId={environmentId}
          name="budget.xlsx"
          path="/repo/budget.xlsx"
        />,
      ),
    );
    expect(editable()).toBe("no");
  });

  it("shows fallback card when host lacks officeDocumentPreview capability", async () => {
    state.capabilities = { officeDocumentPreview: false };

    await act(() =>
      root.render(
        <HostWorkbookPreview
          environmentId={environmentId}
          name="budget.xlsx"
          path="/repo/budget.xlsx"
        />,
      ),
    );

    expect(state.asked[0]).toBeNull();
    expect(container.querySelector("[data-file-card='budget.xlsx']")).not.toBeNull();
  });
});

describe("HostDocumentPreview & DocxDocumentView", () => {
  it("renders headings, styled runs, lists, tables, images, and fragment anchors", async () => {
    const doc: DesignPreviewDocumentResult = {
      blocks: [
        { type: "heading", level: 1, id: "intro", runs: [{ text: "Executive Summary" }] },
        {
          type: "paragraph",
          runs: [
            { text: "Growth hit " },
            { text: "42%", bold: true, italic: true },
            { text: " — see " },
            { text: "Appendix", anchor: "appendix" },
          ],
        },
        {
          type: "list",
          ordered: true,
          items: [{ runs: [{ text: "Step one" }] }, { runs: [{ text: "Step two" }] }],
        },
        {
          type: "table",
          rows: [
            { cells: [{ header: true, runs: [{ text: "Region" }] }] },
            { cells: [{ runs: [{ text: "EMEA" }] }] },
          ],
        },
        { type: "image", asset: "img_1", alt: "Chart" },
        { type: "paragraph", id: "appendix", runs: [{ text: "Appendix text" }] },
      ],
      images: { img_1: "data:image/png;base64,AAAA" },
      imagesOmitted: 0,
      truncated: false,
      unsupportedFeatures: ["Comments"],
    };
    state.query = { data: doc, error: null, failure: null };

    await act(() =>
      root.render(
        <HostDocumentPreview
          environmentId={environmentId}
          name="brief.docx"
          path="/repo/brief.docx"
        />,
      ),
    );

    // A link scrolls to its bookmark inside the preview and leaves the address alone.
    const link = container.querySelector<HTMLAnchorElement>("a[data-docx-link='appendix']")!;
    expect(link.textContent).toBe("Appendix");
    expect(link.getAttribute("href")).toBe("#docx-appendix");
    const target = container.querySelector<HTMLElement>("#docx-appendix")!;
    expect(target.textContent).toBe("Appendix text");
    let scrolled = 0;
    target.scrollIntoView = () => {
      scrolled += 1;
    };
    const before = window.location.hash;
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    await act(async () => {
      link.dispatchEvent(click);
    });
    expect(click.defaultPrevented).toBe(true);
    expect(scrolled).toBe(1);
    expect(window.location.hash).toBe(before);
  });
});

describe("HostDocumentPreview with the Word editor", () => {
  it("opens the editor when the machine edits documents, read only without write access", async () => {
    state.capabilities = { officeDocumentPreview: true, officeDocumentEditing: true };
    await act(async () => {
      root.render(
        <HostDocumentPreview environmentId={environmentId} path="/p/a.docx" name="a.docx" />,
      );
    });
    expect(
      container.querySelector("[data-document-editor]")?.getAttribute("data-document-editor"),
    ).toBe("edit");
    // The editor opens the file itself; the preview query is never asked.
    expect(state.asked.every((atom) => atom === null)).toBe(true);

    state.canWrite = false;
    await act(async () => {
      root.render(
        <HostDocumentPreview environmentId={environmentId} path="/p/b.docx" name="b.docx" />,
      );
    });
    expect(
      container.querySelector("[data-document-editor]")?.getAttribute("data-document-editor"),
    ).toBe("read");
  });

  it("keeps the preview on a machine that cannot edit documents", async () => {
    state.capabilities = { officeDocumentPreview: true };
    await act(async () => {
      root.render(
        <HostDocumentPreview environmentId={environmentId} path="/p/a.docx" name="a.docx" />,
      );
    });
    expect(container.querySelector("[data-document-editor]")).toBeNull();
    expect(state.asked.some((atom) => atom !== null)).toBe(true);
  });
});
