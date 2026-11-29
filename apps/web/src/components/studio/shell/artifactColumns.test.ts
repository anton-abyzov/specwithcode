// @effect-diagnostics-next-line nodeBuiltinImport:off -- a test that reads the stylesheet.
import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

import {
  ARTIFACT_ACTIONS_WIDTH,
  ARTIFACT_COLUMNS,
  ARTIFACT_COLUMN_LARGE_STEP,
  ARTIFACT_COLUMN_STEP,
  ARTIFACT_NAME_MIN_WIDTH,
  ARTIFACT_NARROW_MAX_WIDTH,
  ARTIFACT_RESIZABLE_COLUMNS,
  ARTIFACT_ROW_CHROME,
  ARTIFACT_WIDE_MIN_WIDTH,
  DEFAULT_ARTIFACT_COLUMN_WIDTHS,
  artifactColumnStyle,
  artifactColumnTemplate,
  artifactColumnUpperBound,
  boundArtifactColumnWidth,
  clampArtifactColumnWidth,
  nextArtifactColumnWidth,
  parseArtifactColumnWidths,
  serializeArtifactColumnWidths,
  withArtifactColumnWidth,
} from "./artifactColumns";

const parseJson = (text: string) => parseArtifactColumnWidths(JSON.parse(text));

describe("artifact column bounds", () => {
  it("fits every minimum, Name's and Actions in the narrowest wide layout", () => {
    const mins = ARTIFACT_RESIZABLE_COLUMNS.reduce((sum, c) => sum + ARTIFACT_COLUMNS[c].min, 0);
    expect(ARTIFACT_NAME_MIN_WIDTH + mins + ARTIFACT_ACTIONS_WIDTH + ARTIFACT_ROW_CHROME).toBe(
      ARTIFACT_WIDE_MIN_WIDTH,
    );
    expect(ARTIFACT_WIDE_MIN_WIDTH).toBeLessThanOrEqual(ARTIFACT_NARROW_MAX_WIDTH + 1);
  });

  it("keeps each default between its minimum and maximum", () => {
    for (const column of ARTIFACT_RESIZABLE_COLUMNS) {
      const spec = ARTIFACT_COLUMNS[column];
      expect(spec.min).toBeLessThanOrEqual(spec.defaultWidth);
      expect(spec.defaultWidth).toBeLessThanOrEqual(spec.max);
    }
  });

  it("matches the grid template and table minimum in artifacts.css", () => {
    const css = NodeFS.readFileSync(
      NodeURL.fileURLToPath(new URL("./artifacts.css", import.meta.url)),
      "utf8",
    ).replace(/\s+/g, " ");
    expect(css).toContain(`grid-template-columns: ${artifactColumnTemplate()};`);
    expect(css).toContain(`.sws-artifact-table { min-width: ${ARTIFACT_WIDE_MIN_WIDTH}px; }`);
    // The wide rule comes before the narrow one, which has to win at 560px and below.
    expect(css.indexOf(artifactColumnTemplate())).toBeLessThan(
      css.indexOf("grid-template-columns: minmax(0, 1fr) 44px 56px;"),
    );
  });

  it("clamps, rounds and refuses non-finite widths", () => {
    expect(clampArtifactColumnWidth("thread", 10)).toBe(96);
    expect(clampArtifactColumnWidth("thread", 99999)).toBe(360);
    expect(clampArtifactColumnWidth("thread", 150.7)).toBe(151);
    expect(clampArtifactColumnWidth("size", Number.NaN)).toBe(64);
    expect(clampArtifactColumnWidth("size", Number.POSITIVE_INFINITY)).toBe(64);
  });
});

describe("parseArtifactColumnWidths", () => {
  it("falls back to the defaults for anything that is not a plain object", () => {
    for (const value of [null, undefined, [], [200], 5, "x", true]) {
      expect(parseArtifactColumnWidths(value)).toEqual(DEFAULT_ARTIFACT_COLUMN_WIDTHS);
    }
    expect(parseJson("{}")).toEqual(DEFAULT_ARTIFACT_COLUMN_WIDTHS);
    expect(parseJson("null")).toEqual(DEFAULT_ARTIFACT_COLUMN_WIDTHS);
    expect(parseJson("[]")).toEqual(DEFAULT_ARTIFACT_COLUMN_WIDTHS);
  });

  it("keeps the good columns and defaults each bad one on its own", () => {
    expect(parseJson('{"thread":220}')).toEqual({ thread: 220, modified: 96, size: 64 });
    expect(parseJson('{"thread":"x","size":90}')).toEqual({ thread: 150, modified: 96, size: 90 });
    expect(parseJson('{"thread":"200"}').thread).toBe(150);
    expect(parseJson('{"thread":true}').thread).toBe(150);
    // JSON.stringify writes NaN as null.
    expect(parseJson('{"thread":null}').thread).toBe(150);
  });

  it("clamps finite numbers and defaults non-finite ones", () => {
    expect(parseJson('{"thread":1e9}').thread).toBe(360);
    expect(parseJson('{"thread":1e309}').thread).toBe(150);
    expect(parseJson('{"thread":-50}').thread).toBe(96);
    expect(parseJson('{"thread":0}').thread).toBe(96);
    expect(parseJson('{"modified":99999}').modified).toBe(240);
    expect(parseJson('{"size":150.7}').size).toBe(140);
    expect(parseJson('{"thread":150.7}').thread).toBe(151);
  });

  it("ignores unknown keys and never reads the prototype", () => {
    const widths = parseJson('{"name":400,"actions":10,"__proto__":{"thread":300},"size":80}');
    expect(widths).toEqual({ thread: 150, modified: 96, size: 80 });
    expect(Object.keys(widths).sort()).toEqual(["modified", "size", "thread"]);
    expect(({} as Record<string, unknown>).thread).toBeUndefined();
  });
});

describe("serializeArtifactColumnWidths", () => {
  it("stores only the columns that differ from their default", () => {
    expect(serializeArtifactColumnWidths(DEFAULT_ARTIFACT_COLUMN_WIDTHS)).toBeNull();
    expect(
      serializeArtifactColumnWidths(
        withArtifactColumnWidth(DEFAULT_ARTIFACT_COLUMN_WIDTHS, "size", 90),
      ),
    ).toEqual({ size: 90 });
  });

  it("restores a default when a column is reset", () => {
    const wide = withArtifactColumnWidth(DEFAULT_ARTIFACT_COLUMN_WIDTHS, "thread", 300);
    expect(withArtifactColumnWidth(wide, "thread", null)).toEqual(DEFAULT_ARTIFACT_COLUMN_WIDTHS);
    expect(withArtifactColumnWidth(wide, "size", 10).size).toBe(56);
  });

  it("round-trips through JSON", () => {
    const widths = { thread: 210, modified: 96, size: 72 };
    expect(parseJson(JSON.stringify(serializeArtifactColumnWidths(widths)))).toEqual(widths);
  });
});

describe("artifactColumnStyle", () => {
  it("writes whole pixels from clamped values only", () => {
    expect(artifactColumnStyle({ thread: 150.4, modified: Number.NaN, size: 1e9 })).toEqual({
      "--sws-artifact-col-thread": "150px",
      "--sws-artifact-col-modified": "96px",
      "--sws-artifact-col-size": "140px",
    });
  });
});

describe("nextArtifactColumnWidth", () => {
  it("widens toward the handle's side and narrows away from it", () => {
    expect(nextArtifactColumnWidth("ArrowLeft", false, "ltr", 150)).toBe(
      150 + ARTIFACT_COLUMN_STEP,
    );
    expect(nextArtifactColumnWidth("ArrowRight", false, "ltr", 150)).toBe(
      150 - ARTIFACT_COLUMN_STEP,
    );
    expect(nextArtifactColumnWidth("ArrowRight", false, "rtl", 150)).toBe(
      150 + ARTIFACT_COLUMN_STEP,
    );
    expect(nextArtifactColumnWidth("ArrowLeft", true, "ltr", 150)).toBe(
      150 + ARTIFACT_COLUMN_LARGE_STEP,
    );
  });

  it("leaves every other key alone", () => {
    for (const key of ["ArrowUp", "ArrowDown", "Home", "End", "Escape", "a"]) {
      expect(nextArtifactColumnWidth(key, false, "ltr", 150)).toBeNull();
    }
  });
});

describe("artifactColumnUpperBound", () => {
  const unmeasured = { renderedWidth: null, nameWidth: null, rowWidth: null };

  it("is the column maximum when nothing could be measured", () => {
    expect(artifactColumnUpperBound("thread", unmeasured)).toBe(360);
  });

  it("stops where Name reaches its minimum", () => {
    expect(
      artifactColumnUpperBound("thread", { renderedWidth: 150, nameWidth: 200, rowWidth: null }),
    ).toBe(190);
    expect(
      artifactColumnUpperBound("thread", { renderedWidth: 120, nameWidth: 160, rowWidth: null }),
    ).toBe(120);
  });

  it("holds a width past the default to the column's share of the row", () => {
    expect(
      artifactColumnUpperBound("thread", { renderedWidth: 150, nameWidth: 900, rowWidth: 1000 }),
    ).toBe(300);
    // Never below the default, so the default layout is unchanged in a small pane.
    expect(
      artifactColumnUpperBound("thread", { renderedWidth: 150, nameWidth: 400, rowWidth: 300 }),
    ).toBe(150);
  });

  it("never drops below the minimum", () => {
    expect(
      artifactColumnUpperBound("size", { renderedWidth: 40, nameWidth: 100, rowWidth: 100 }),
    ).toBe(56);
  });

  it("bounds a requested width between the minimum and what fits", () => {
    expect(boundArtifactColumnWidth("thread", 500.4, 220)).toBe(220);
    expect(boundArtifactColumnWidth("thread", 20, 220)).toBe(96);
    expect(boundArtifactColumnWidth("thread", 170.6, 220)).toBe(171);
  });
});
