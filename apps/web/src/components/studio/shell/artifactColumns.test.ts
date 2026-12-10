import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_ARTIFACT_COLUMN_WIDTHS,
  clampArtifactColumnWidth,
  parseArtifactColumnWidths,
  serializeArtifactColumnWidths,
  withArtifactColumnWidth,
} from "./artifactColumns";

const parseJson = (text: string) => parseArtifactColumnWidths(JSON.parse(text));

describe("artifact column bounds", () => {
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
});
