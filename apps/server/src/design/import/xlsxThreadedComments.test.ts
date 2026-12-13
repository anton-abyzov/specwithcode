// @effect-diagnostics nodeBuiltinImport:off - Reads the fixture with node:fs and repacks it with Buffer.
/**
 * A save rebuilds the workbook from sheet data, so threaded comments (Excel 365)
 * are lost. The loss list must name them, or the editor opens a commented file
 * ready to save over it without a word. The fixture is a real Excel 365 file
 * (see fixtures/threaded-comments.NOTICE.md); the variants repack its own parts.
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it } from "@effect/vitest";

import { openOoxmlArchive } from "./ooxmlZip.ts";
import { storedZip } from "./pptxImport.testkit.ts";
import { readXlsxWorkbook } from "./xlsxImport.ts";

const FIXTURE = NodePath.join(import.meta.dirname, "fixtures", "threaded-comments.xlsx");
const THREADED = "Threaded comments";
const LEGACY = "Cell comments";

const excelFile = (): Uint8Array => new Uint8Array(NodeFS.readFileSync(FIXTURE));

/** The Excel file's parts, minus `drop`, with each text part passed through `edit`. */
async function repack(
  drop: RegExp | null,
  edit: (part: string, text: string) => string = (_part, text) => text,
  rename: (part: string) => string = (part) => part,
): Promise<Uint8Array> {
  const archive = await openOoxmlArchive(excelFile());
  const files: Array<readonly [string, string | Buffer]> = [];
  for (const [part, bytes] of archive.entries) {
    if (drop?.test(part)) continue;
    const text = /\.(xml|rels|vml)$/i.test(part) ? Buffer.from(bytes).toString("utf8") : null;
    files.push([rename(part), text === null ? Buffer.from(bytes) : edit(part, text)]);
  }
  return new Uint8Array(storedZip(files));
}

/** Drops the relationships and content types of parts a variant removed. */
const withoutReferences = (gone: RegExp) => (part: string, text: string) =>
  part.endsWith(".rels") || part === "[Content_Types].xml"
    ? text.replace(/<(Relationship|Override)\b[^>]*\/>/g, (tag) => (gone.test(tag) ? "" : tag))
    : part.endsWith("sheet1.xml")
      ? text.replace(/<legacyDrawing\b[^>]*\/>/g, "")
      : text;

describe("threaded comments in the xlsx loss list", () => {
  it("names threaded comments in a workbook saved by Excel 365", async () => {
    const archive = await openOoxmlArchive(excelFile());
    // The fixture is what Excel writes: threads, persons and the legacy placeholder.
    expect(archive.hasPart("xl/threadedComments/threadedComment1.xml")).toBe(true);
    expect(archive.hasPart("xl/persons/person.xml")).toBe(true);
    expect(archive.hasPart("xl/comments1.xml")).toBe(true);

    const result = await readXlsxWorkbook(excelFile(), "threaded-comments");
    expect(result.unsupportedFeatures).toContain(THREADED);
    expect(result.unsupportedFeatures).toContain(LEGACY);
  });

  it("warns about a workbook whose only comments are threaded", async () => {
    const legacy = /comments1\.xml|vmlDrawing1\.vml/;
    const bytes = await repack(
      /^xl\/(comments1\.xml|drawings\/vmlDrawing1\.vml)$/,
      withoutReferences(legacy),
    );
    const archive = await openOoxmlArchive(bytes);
    expect(archive.hasPart("xl/comments1.xml")).toBe(false);
    expect(archive.hasPart("xl/threadedComments/threadedComment1.xml")).toBe(true);

    const result = await readXlsxWorkbook(bytes, "threaded-only");
    expect(result.unsupportedFeatures).not.toContain(LEGACY);
    expect(result.unsupportedFeatures).toEqual([THREADED]);
  });

  it("adds nothing for a persons part with no comments, or for a workbook without comments", async () => {
    const comments = /comments1\.xml|vmlDrawing1\.vml|threadedComment1\.xml/;
    const dropComments =
      /^xl\/(comments1\.xml|drawings\/vmlDrawing1\.vml|threadedComments\/threadedComment1\.xml)$/;
    const personsOnly = await readXlsxWorkbook(
      await repack(dropComments, withoutReferences(comments)),
      "persons-only",
    );
    expect(personsOnly.unsupportedFeatures).toEqual([]);

    const plain = await readXlsxWorkbook(
      await repack(
        /^xl\/(comments1\.xml|drawings\/vmlDrawing1\.vml|threadedComments\/threadedComment1\.xml|persons\/person\.xml)$/,
        withoutReferences(/comments1\.xml|vmlDrawing1\.vml|threadedComment1\.xml|person\.xml/),
      ),
      "plain",
    );
    expect(plain.unsupportedFeatures).toEqual([]);
  });
});
