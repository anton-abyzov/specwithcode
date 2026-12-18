import { expect, it } from "@effect/vitest";
import { byteRange } from "./rangeStream.ts";
it("checks single ranges at and beyond 4 GiB with exclusive ends", () => {
  const size = 2 ** 32 + 1;
  for (const range of ["bytes=4294967296-", "bytes=-1", "bytes=4294967296-99999999999999999999999"])
    expect(byteRange(size, { range }, "")).toEqual({ status: 206, start: size - 1, end: size });
  expect(byteRange(size, { range: "bytes=-999999999999999999999" }, "")).toEqual({
    status: 206,
    start: 0,
    end: size,
  });
  expect(() => byteRange(Number.MAX_SAFE_INTEGER + 1, {}, "")).toThrow(RangeError);
});
it("ignores malformed, unsupported and multiple ranges, honors strong If-Range", () => {
  for (const range of [
    "items=1-2",
    "bytes=9007199254740993-9007199254740992",
    "bytes=4-3",
    "bytes=1-2,4-5",
    "bytes=-",
    "garbage",
    "bytes=0-2x",
  ])
    expect(byteRange(7, { range }, "")).toEqual({ status: 200, start: 0, end: 7 });
  for (const range of ["bytes=-0", "bytes=7-", "bytes=" + "1".repeat(200) + "-"])
    expect(byteRange(7, { range }, "")).toEqual({ status: 416, start: 0, end: 0 });
  expect(byteRange(0, { range: "bytes=0-" }, "").status).toBe(416);
  expect(byteRange(7, { range: "bytes=1-2", "if-range": 'W/"a"' }, '"a"')).toEqual({
    status: 200,
    start: 0,
    end: 7,
  });
});
