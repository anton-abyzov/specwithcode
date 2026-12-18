// @effect-diagnostics nodeBuiltinImport:off -- hash preview bytes without creating a store or temporary file.
import * as NodeCrypto from "node:crypto";
import {
  SHARE_BUNDLE_LIMITS as limits,
  shareEntryTypeOf,
  type ShareFreezeInput,
  type ShareBundleEntry,
  type SharePreviewInput,
  type SharePreviewPage,
  type SharePreview,
} from "@specweave-studio/contracts";
import { parseForm, FORM_LIMITS, responsesSheetPath } from "@specweave-studio/shared/officeForm";
import {
  parseSheetDocument,
  exportSheetToStandaloneHtml,
  SHEET_LIMITS,
} from "@specweave-studio/shared/officeSheet";
import {
  shareBundlePath,
  shareBundlePathConflict,
  shareBundlePathKey,
} from "@specweave-studio/shared/shareBundlePath";
import { replaceHomePaths } from "../artifactSnapshots/SnapshotService.ts";
import { formView } from "./formView.ts";
import { indexPage, startPage } from "./indexPage.ts";
import { svgStrip } from "./svgStrip.ts";
import { DEFAULT_SCAN_LIMITS } from "./contentScan.ts";
import type { BundleWriter, StoredBlob } from "./BundleStore.ts";
import {
  assemblePreview,
  limitRefusal,
  NO_CHOICES,
  planSelection,
  readSelection,
  SelectionRefusal,
  type SelectionOptions,
  type PlannedFile,
} from "./Selection.ts";

const invalid = (path: string) =>
  new SelectionRefusal("invalid", "Persi could not make a view of " + path + ".", path);
const registry = {
  ".form.json": {
    limit: FORM_LIMITS.bytes,
    view: (text: string, path: string) => {
      const form = parseForm(text);
      if (!form.ok) throw invalid(path);
      return { html: formView(form.document), responses: responsesSheetPath(path, form.document) };
    },
  },
  ".sheet.json": {
    limit: SHEET_LIMITS.bytes,
    view: (text: string, path: string) => {
      const sheet = parseSheetDocument(text);
      if (!sheet.ok) throw invalid(path);
      try {
        return { html: exportSheetToStandaloneHtml(sheet.document), responses: null };
      } catch {
        throw invalid(path);
      }
    },
  },
};
const viewOf = (path: string) =>
  Object.entries(registry).find(([suffix]) => path.toLowerCase().endsWith(suffix))?.[1];

function drawings(input: SharePreviewInput | ShareFreezeInput) {
  const boards = new Map<string, { png: Buffer; svg: string }>();
  let total = 0;
  for (const { path, pngBase64, svgBase64 } of input.whiteboards ?? []) {
    const png = Buffer.from(pngBase64, "base64");
    const svg = Buffer.from(svgBase64, "base64");
    total += png.length + svg.length;
    if (
      boards.has(path) ||
      boards.size >= limits.maxWhiteboards ||
      total > limits.maxWhiteboardBytes ||
      png.length > limits.maxPngBytes ||
      svg.length > limits.maxSvgBytes ||
      png.toString("base64") !== pngBase64 ||
      svg.toString("base64") !== svgBase64 ||
      png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
    )
      throw invalid(path);
    try {
      boards.set(path, {
        png,
        svg: svgStrip(new TextDecoder("utf-8", { fatal: true }).decode(svg)),
      });
    } catch {
      throw invalid(path);
    }
  }
  return boards;
}

/** Preview and freeze use the same generator. Only freeze has a blob writer. */
export function generator(
  input: SharePreviewInput | ShareFreezeInput,
  options: SelectionOptions,
  writer?: BundleWriter,
) {
  const entries: ShareBundleEntry[] = [];
  const pages: SharePreviewPage[] = [];
  const noImage: string[] = [];
  const boards = drawings(input);
  const responses = new Set<string>();
  let totalBytes = 0;
  const account = (size: number) => {
    totalBytes += size;
    const over = limitRefusal({ entries: entries.length + 1, bytes: totalBytes }, options.limits);
    if (over) throw over;
  };
  const metadata = (path: string, role: ShareBundleEntry["role"], blob: StoredBlob) => {
    entries.push({ path, role, type: shareEntryTypeOf(path), ...blob });
  };
  const generate = async (
    path: string,
    role: "view" | "export" | "index",
    content: string | Uint8Array,
  ) => {
    if (!shareBundlePath(path).ok)
      throw new SelectionRefusal("path_conflict", "Invalid generated name.", path);
    const data =
      typeof content === "string"
        ? Buffer.from(replaceHomePaths(content, options.identity.homeDirs).html)
        : content;
    account(data.length);
    if (!writer) {
      metadata(path, role, {
        sha256: NodeCrypto.createHash("sha256").update(data).digest("hex"),
        size: data.length,
        crc32: "",
      });
      return;
    }
    const sink = await writer.openBlob();
    try {
      await sink.write(data);
      metadata(path, role, await sink.commit());
    } catch (error) {
      await sink.discard();
      throw error;
    }
  };
  const page = async (info: SharePreviewPage, bytes: Uint8Array) => {
    await generate("page-" + (pages.length + 1) + ".html", "view", bytes);
    pages.push(info);
  };
  const finish = async (root: string) => {
    const choices = input.choices ?? NO_CHOICES;
    const plan = await planSelection(
      root,
      input.items,
      {
        ...choices,
        addBack: choices.addBack.filter((p) => !p.toLowerCase().endsWith("-responses.sheet.json")),
      },
      // A custom responses sheet may be larger than the entire bundle.
      // Enforce the byte limit after resolving form links, before reading the remaining files.
      {
        ...options,
        limits: {
          maxEntries: options.limits?.maxEntries ?? limits.maxEntries,
          maxBytes: Number.MAX_SAFE_INTEGER,
        },
      },
    );
    const excluded = new Map(plan.excluded);
    const openSink = async (file: PlannedFile) => {
      const path = file.path;
      const sink = await writer?.openBlob();
      const hash = sink ? null : NodeCrypto.createHash("sha256");
      const view = viewOf(path);
      const chunks: Buffer[] = [];
      return {
        write: async (chunk: Uint8Array) => {
          hash?.update(chunk);
          if (view && file.identity.size <= view.limit) chunks.push(Buffer.from(chunk));
          await sink?.write(chunk);
        },
        discard: async () => {
          await sink?.discard();
        },
        commit: async () => {
          const blob = sink
            ? await sink.commit()
            : { sha256: hash!.digest("hex"), crc32: "", size: file.identity.size };
          account(blob.size);
          metadata(path, "original", blob);
          if (view) {
            if (file.identity.size > view.limit) throw invalid(path);
            const result = view.view(
              Buffer.concat(chunks)
                .toString("utf8")
                .replace(/^\uFEFF/, ""),
              path,
            );
            if (result.responses) responses.add(shareBundlePathKey(result.responses));
            await generate(path + ".html", "view", result.html);
          }
          if (shareEntryTypeOf(path) === "whiteboard") {
            const board = boards.get(path);
            if (board) {
              boards.delete(path);
              await generate(path + ".png", "export", board.png);
              await generate(path + ".svg", "export", board.svg);
            } else noImage.push(path);
          }
          return blob;
        },
      };
    };
    const forms: PlannedFile[] = [];
    const others: PlannedFile[] = [];
    for (const file of plan.files)
      (shareEntryTypeOf(file.path) === "form" ? forms : others).push(file);
    const readGroup = (files: PlannedFile[], settings: SelectionOptions) => {
      const over = limitRefusal(
        {
          entries: entries.length + files.length,
          bytes: files.reduce((sum, file) => sum + file.identity.size, totalBytes),
        },
        options.limits,
      );
      if (over) throw over;
      return readSelection<StoredBlob>({ ...plan, files }, choices, settings, openSink);
    };
    // Resolve links before opening any sheet. Carry the same scan budget into the second group.
    const formReadings = forms.length ? await readGroup(forms, options) : [];
    const scanLimits = options.scanLimits ?? DEFAULT_SCAN_LIMITS;
    let remaining = scanLimits.maxTotalBytes;
    for (const { scan, file } of formReadings) {
      if (scan?.state === "checked" || scan?.state === "partly-checked")
        remaining -= Math.min(file.identity.size, scanLimits.maxFileBytes);
    }
    const files = others.filter((file) => {
      if (!responses.has(shareBundlePathKey(file.path))) return true;
      excluded.set(file.sourcePath, "form-responses");
      return false;
    });
    const rest = await readGroup(files, {
      ...options,
      scanLimits: { ...scanLimits, maxTotalBytes: remaining },
    });
    const readings = [...formReadings, ...rest].sort((a, b) =>
      a.file.path < b.file.path ? -1 : a.file.path > b.file.path ? 1 : 0,
    );
    if (boards.size)
      throw new SelectionRefusal("invalid", "An image does not match a selected whiteboard.");
    const base = assemblePreview({
      projectId: input.projectId,
      items: input.items,
      choices,
      plan: { ...plan, excluded },
      readings,
      pages,
    });
    const digest = NodeCrypto.createHash("sha256").update(base.digest);
    for (const entry of entries)
      if (entry.role === "view") digest.update(JSON.stringify([entry.path, entry.sha256]));
    // The index is a deterministic function of these source hashes, the title and exports.
    // A preview may omit either input until the save dialog has produced it. A supplied
    // value (including an explicit empty drawing list) must match at freeze.
    const sourceDigest = digest.digest("hex");
    const exports = entries.filter((e) => e.role === "export").map((e) => [e.path, e.sha256]);
    const confirm = (title: string | undefined, withDrawings: boolean) =>
      NodeCrypto.createHash("sha256")
        .update(JSON.stringify([sourceDigest, title?.trim(), withDrawings ? exports : null]))
        .digest("hex");
    const confirmed = confirm(input.title, input.whiteboards !== undefined);
    const matches = (expected: string) =>
      expected === confirmed ||
      expected === confirm(undefined, input.whiteboards !== undefined) ||
      expected === confirm(input.title, false) ||
      expected === confirm(undefined, false);
    if (entries.length) {
      const html = indexPage(input.title?.trim() || "Persi", entries);
      if (html !== null) await generate("index.html", "index", html);
    }
    const preview: SharePreview = {
      ...base,
      digest: confirmed,
      count: entries.length,
      totalBytes,
      noImage,
      excluded: base.excluded.map((e) =>
        e.reason === "form-responses" ? { ...e, override: "never" } : e,
      ),
      generated: entries.flatMap(({ path, size, role }) =>
        role === "original" ? [] : [{ path, size, role }],
      ),
      conflict: shareBundlePathConflict(entries.map((e) => e.path)),
    };
    return { preview, entries, startPage: startPage(entries), matches };
  };
  return { page, finish };
}
