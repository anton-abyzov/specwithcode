import { describe, expect, it } from "vite-plus/test";

import { ProviderInstanceId } from "@specweave-studio/contracts";

import {
  describeProviderUpdateResult,
  describeProviderVersionChange,
  summarizeProviderUpdateBatch,
} from "./ProviderUpdatesAction.logic";

describe("provider update version line", () => {
  it("never draws an arrow down to an older registry version (Grok 2.0.5 on m4)", () => {
    expect(describeProviderVersionChange("2.0.5", "1.0.100")).toBe(
      "v2.0.5 · Ahead of stable (v1.0.100)",
    );
  });

  it("compares numerically, not as text, and shows the arrow only when behind", () => {
    expect(describeProviderVersionChange("1.0.78", "1.0.100")).toBe("v1.0.78 → v1.0.100");
    expect(describeProviderVersionChange("v1.0.100", "1.0.100")).toBe("v1.0.100 · Up to date");
  });

  it("says what is unknown instead of Unknown → Unknown", () => {
    expect(describeProviderVersionChange(null, null)).toBe("Version not detected");
    expect(describeProviderVersionChange(null, "1.0.100")).toBe(
      "Version not detected · latest v1.0.100",
    );
  });
});

describe("provider update batch summary", () => {
  it("answers every click", () => {
    expect(summarizeProviderUpdateBatch([])).toBeNull();
    expect(summarizeProviderUpdateBatch([{ text: "Updated", tone: "success" }])).toEqual({
      text: "Updated 1 machine.",
      allUpdated: true,
    });
    expect(summarizeProviderUpdateBatch([{ text: "nothing changed", tone: "warning" }])).toEqual({
      text: "0 of 1 updated · 1 needs attention. See the row for why.",
      allUpdated: false,
    });
  });
});

describe("provider update rows", () => {
  const row = (key: string, reason: string | null, version: string | null, status?: string) =>
    ({
      key,
      machineLabel: key,
      reason,
      provider: { version, versionAdvisory: { status, latestVersion: "1.0.100" } },
    }) as never;

  it("puts machines that can update first and folds the rest into one line", async () => {
    const { sortProviderUpdateRows, describeQuietProviderRows, providerUpdateRowGroup } =
      await import("./ProviderUpdatesAction.logic");
    const rows = [
      row("m4", "Already up to date.", "2.0.5", "current"),
      row("linux-mini", "Provider is disabled or not installed.", null),
      row("win", "Offline. Connect this machine and retry.", "1.0.78", "behind_latest"),
      row("m1", null, "1.0.78", "behind_latest"),
    ];
    expect(sortProviderUpdateRows(rows).map((r) => (r as { key: string }).key)).toEqual([
      "m1",
      "win",
      "m4",
      "linux-mini",
    ]);
    const quiet = rows.filter((r) => providerUpdateRowGroup(r) === "quiet");
    expect(describeQuietProviderRows(quiet)).toBe(
      "2 other machines (1 ahead of stable, 1 not installed or turned off)",
    );
  });
});

describe("provider update result line", () => {
  it("shows the server's success line, which names the version and the binary checked", () => {
    const instanceId = ProviderInstanceId.make("grok");
    const row = describeProviderUpdateResult(
      {
        _tag: "Success",
        value: {
          providers: [
            {
              instanceId,
              version: "1.0.100",
              updateState: {
                status: "succeeded",
                message: "Provider updated to 1.0.100. Checked /Users/me/.grok/bin/grok.",
              },
            },
          ],
        },
      } as never,
      instanceId,
    );
    expect(row).toMatchObject({
      text: "Provider updated to 1.0.100. Checked /Users/me/.grok/bin/grok.",
      tone: "success",
    });
  });
});
