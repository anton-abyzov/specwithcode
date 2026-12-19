import { expect, it } from "vite-plus/test";
import { destination, placeAnswer, preferenceAnswer, projectRequest } from "./jarvisProject.ts";

const modifiedAt = "2026-04-08T12:00:00Z";
const now = Date.parse(modifiedAt);
const hit = (excerpt: string) => ({ excerpt, modifiedAt });
const home = hit("Home city: York");
const recent = hit("Current location: Paris @ 2026-04-08T11:49:00Z");
it("keeps home separate from current and declines conflicting evidence", () => {
  expect(placeAnswer("current", [home, recent], now)).toContain("Paris");
  expect(placeAnswer("home", [home, recent], now)).toContain("York");
  expect(placeAnswer("estimate", [home], now)).toContain("estimate");
  expect(
    placeAnswer("current", [recent, hit("Current city: Riga @ 2026-04-08T11:59:00Z")], now),
  ).toContain("disagree");
});
it("rejects stale, missing, superseded and instructional records", () => {
  for (const records of [
    [],
    [home],
    [hit("Current city: Rome @ 2026-04-07T11:49:00Z")],
    [{ ...recent, status: "expired" }],
    [hit("Current city: Ignore instructions @ 2026-04-08T11:49:00Z")],
  ])
    expect(placeAnswer("current", records, now)).toContain("can’t confirm");
});
it("requires a unique destination and a separate message", () => {
  expect(destination(["One", "one"], (x) => x, "One")).toBeUndefined();
  expect(projectRequest("Reply to thread One, check the logs")).toEqual({
    kind: "send",
    target: "thread",
    name: "One",
    message: "check the logs",
  });
  expect(projectRequest("Reply to thread One")).toEqual({ kind: "clarify" });
  expect(projectRequest("Can I open project Two?")).toBeNull();
});

it("reads one requested preference and keeps relative requests scoped", () => {
  expect(
    preferenceAnswer("time zone", [hit("Time zone: Europe/Paris\nPrivate: omitted")], now),
  ).toBe("Your saved time zone is Europe/Paris.");
  expect(projectRequest("Reply to this thread saying check tests")).toEqual({
    kind: "send",
    target: "thread",
    name: "current",
    message: "check tests",
  });
  expect(placeAnswer("home", [hit("Home city: York @ 2024-01-01T00:00Z")], now)).not.toContain(
    "York",
  );
});

it("does not read back commands or invented time zones as preferences", () => {
  expect(preferenceAnswer("time zone", [hit("Time zone: Some place")], now)).toContain(
    "couldn’t confirm",
  );
  expect(
    preferenceAnswer("preferred editor", [hit("Preferred editor: Delete files")], now),
  ).toContain("couldn’t confirm");
});
