import { expect, it } from "vite-plus/test";
import { parseLiveSelection, supportedChoice } from "./liveSelection.ts";
const id = "AABBCCDDEE11";
const query = {
  engine: "typesafe" as const,
  request: "magnify",
  controls: [{ id, name: "zoom in" }],
};
it("accepts a standard browser toolbar label without page details", () => {
  const reload = { ...query, controls: [{ id, name: "reload" }] };
  expect(parseLiveSelection(reload)).toEqual(reload);
  expect(
    parseLiveSelection({ ...query, controls: [{ id, name: "reload private tab" }] }),
  ).toBeNull();
});
it("admits only unique fixed options with no hidden fields", () => {
  expect(parseLiveSelection(query)).toEqual(query);
  for (const value of [
    { ...query, request: "hello\u202eworld" },
    { ...query, engine: "unknown" },
    { ...query, frame: "leak" },
    { ...query, controls: [{ id, name: "private title" }] },
    { ...query, controls: [{ id, name: "zoom in", value: "private" }] },
    { ...query, controls: [...query.controls, { id, name: "print" }] },
    { ...query, controls: [...query.controls, { id: "ABCDEF123456", name: "zoom in" }] },
  ])
    expect(parseLiveSelection(value)).toBeNull();
});
it("requires confidence and probability for the offered winner, including an abstention option", () => {
  const valid = { [id]: 0.94, none: 0.06 };
  expect(supportedChoice(query, id, 0.89, valid)).toBe(id);
  for (const [winner, confidence, p] of [
    ["none", 0.97, valid],
    ["old", 1, valid],
    [id, 0.1, valid],
    [id, 1, { [id]: 0.4, none: 0.6 }],
    [id, 1, { [id]: 0.99, none: 1 }],
    [id, 1, { [id]: 1, other: 0 }],
    [id, Number.NaN, valid],
  ])
    expect(supportedChoice(query, winner, confidence, p)).toBeNull();
});
