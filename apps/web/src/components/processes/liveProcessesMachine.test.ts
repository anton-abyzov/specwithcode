import { describe, expect, it } from "vite-plus/test";

import { resolveLiveProcessesMachine } from "./liveProcessesMachine";

const machine = (environmentId: string, connected = true) => ({
  environmentId,
  connection: { phase: connected ? "connected" : "connecting" },
  serverConfig: connected ? {} : null,
});

describe("resolveLiveProcessesMachine", () => {
  const a = machine("a");
  const b = machine("b");
  const offline = machine("offline", false);

  it.each([
    ["this window's machine", [a, b], undefined, "b", "b", ["a", "b"], false],
    [
      "first connected when the window has none (hosted)",
      [offline, a, b],
      undefined,
      null,
      "a",
      ["a", "b"],
      false,
    ],
    [
      "an offline ?machine stays named in the picker",
      [a, b, offline],
      "offline",
      "a",
      "offline",
      ["a", "b", "offline"],
      false,
    ],
    [
      "an unknown ?machine shows nothing but keeps the picker",
      [a, b],
      "gone",
      "a",
      null,
      ["a", "b"],
      true,
    ],
  ] as const)("%s", (_name, environments, requested, primary, shown, picker, unknown) => {
    const result = resolveLiveProcessesMachine(environments, requested, primary);
    expect(result.environment?.environmentId ?? null).toBe(shown);
    expect(result.picker.map((entry) => entry.environmentId)).toEqual(picker);
    expect(result.unknown).toBe(unknown);
  });
});
