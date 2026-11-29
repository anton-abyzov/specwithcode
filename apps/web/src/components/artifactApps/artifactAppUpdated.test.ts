import { describe, expect, it } from "vite-plus/test";

import { artifactAppPageAnswers, noteArtifactAppVersionShown } from "./artifactAppUpdated";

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

describe("artifactAppPageAnswers", () => {
  const answering =
    (status: number): typeof fetch =>
    async () =>
      new Response(status === 204 ? null : "<p>x</p>", { status });

  it("counts only a successful answer as the page", async () => {
    const signal = new AbortController().signal;
    expect(await artifactAppPageAnswers("http://h/page", signal, answering(200))).toBe(true);
    expect(await artifactAppPageAnswers("http://h/page", signal, answering(206))).toBe(true);
    expect(await artifactAppPageAnswers("http://h/page", signal, answering(404))).toBe(false);
    expect(await artifactAppPageAnswers("http://h/page", signal, answering(500))).toBe(false);
    const unreachable: typeof fetch = async () => {
      throw new TypeError("Failed to fetch");
    };
    expect(await artifactAppPageAnswers("http://h/page", signal, unreachable)).toBe(false);
  });

  it("asks past any cache, with no header that needs a preflight", async () => {
    let asked: RequestInit | undefined;
    const request: typeof fetch = async (_url, init) => {
      asked = init;
      return new Response("x", { status: 206 });
    };
    await artifactAppPageAnswers("http://h/page", new AbortController().signal, request);
    expect(asked?.headers).toBeUndefined();
    expect(asked?.cache).toBe("no-store");
  });
});
