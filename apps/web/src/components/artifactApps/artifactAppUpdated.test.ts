import { describe, expect, it } from "vite-plus/test";

import { noteArtifactAppVersionShown } from "./artifactAppUpdated";

const memory = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
};

describe("noteArtifactAppVersionShown", () => {
  it("says updated only when a different version was shown before", () => {
    const storage = memory();
    // The first version a window ever shows is not an update.
    expect(noteArtifactAppVersionShown(storage, "install-a", "v1")).toBe(false);
    expect(noteArtifactAppVersionShown(storage, "install-a", "v1")).toBe(false);
    expect(noteArtifactAppVersionShown(storage, "install-a", "v2")).toBe(true);
    // Reopened on the same newer version: no notice again.
    expect(noteArtifactAppVersionShown(storage, "install-a", "v2")).toBe(false);
  });

  it("keeps each install apart", () => {
    const storage = memory();
    noteArtifactAppVersionShown(storage, "install-a", "v1");
    expect(noteArtifactAppVersionShown(storage, "install-b", "v9")).toBe(false);
    expect(noteArtifactAppVersionShown(storage, "install-a", "v2")).toBe(true);
  });

  it("answers false when storage is missing or throws", () => {
    expect(noteArtifactAppVersionShown(null, "install-a", "v1")).toBe(false);
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => undefined,
    };
    expect(noteArtifactAppVersionShown(broken, "install-a", "v1")).toBe(false);
  });
});
