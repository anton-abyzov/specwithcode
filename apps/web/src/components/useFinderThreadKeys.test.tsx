import { EnvironmentId } from "@specweave-studio/contracts";
import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

// Every server lookup the real useThreadSearch settles on builds one key.
const lookups = vi.hoisted(() => [] as string[]);
vi.mock("@specweave-studio/client-runtime/state/thread-search", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@specweave-studio/client-runtime/state/thread-search")>();
  return {
    ...actual,
    makeThreadSearchKey: (ids: ReadonlyArray<string>, query: string) => {
      lookups.push(query);
      return actual.makeThreadSearchKey(ids as never, query);
    },
  };
});
vi.mock("@effect/atom-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@effect/atom-react")>()),
  useAtomValue: () => ({ matches: [], isLoading: false }),
}));

import { useFinderThreadKeys } from "./useFinderThreadKeys";

const env = EnvironmentId.make("env-a");
const threads = [
  {
    environmentId: env,
    id: "t-fix",
    title: "Fix iPhone notification badge",
    createdAt: "2026-12-02T10:00:00Z",
  },
  { environmentId: env, id: "t-old", title: "Old cleanup", createdAt: "2026-08-04T10:00:00Z" },
];
let keys: ReadonlySet<string> | null = null;
function Probe({ query }: { query: string }) {
  keys = useFinderThreadKeys(threads, query);
  return null;
}

describe("useFinderThreadKeys lookups", () => {
  let renderer: ReactTestRenderer | null = null;
  const render = (query: string) =>
    act(() => {
      const element = <Probe query={query} />;
      if (renderer) renderer.update(element);
      else renderer = create(element);
    });
  beforeEach(() => {
    lookups.length = 0;
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
  });
  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = null;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("asks the server once after phrases settle, not per update", () => {
    for (const query of [
      "where",
      "where we fixed",
      "where we fixed the iphone",
      "where we fixed the iphone notifications",
    ]) {
      render(query);
      act(() => vi.advanceTimersByTime(50));
    }
    expect(lookups).toEqual([]);
    act(() => vi.advanceTimersByTime(200));
    expect(lookups).toEqual(["where we fixed the iphone notifications"]);
  });

  it("asks nothing for one typed word or for filler alone, and keeps no accidental match", () => {
    for (const query of ["fix", "the thread where we", "the one we talked about"]) {
      render(query);
      act(() => vi.advanceTimersByTime(500));
    }
    expect(lookups).toEqual([]);
    expect(keys).toEqual(new Set());
    render("fix");
    expect([...keys!]).toEqual(["env-a\u0000t-fix"]);
  });
});
