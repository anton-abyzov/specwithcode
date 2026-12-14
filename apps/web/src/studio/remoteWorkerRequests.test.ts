import type { PreparedConnection } from "@specweave-studio/client-runtime/connection";
import { EnvironmentHttpApi, ProjectId } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import { Atom, AtomRegistry } from "effect/reactivity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { makeRemoteWorkerRequests, refreshRemoteWorkersAfterSettled } from "./remoteWorkerRequests";

const local = {} as PreparedConnection;
const remote = {} as PreparedConnection;
const ids = Array.from({ length: 22 }, (_, index) => ProjectId.make(`project-${index}`));

describe("remote worker requests", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] }));
  afterEach(() => vi.useRealTimers());

  it("encodes the first and additional project IDs on the existing GET route", () => {
    const client = HttpApiClient.urlBuilder(EnvironmentHttpApi, { baseUrl: "http://localhost" });
    const url = new URL(
      client.studioFleet.remoteWorkers({
        query: { projectId: ids[0]!, projectIds: ids.slice(1) },
      }),
    );
    expect(url.pathname).toBe("/api/studio/fleet/remote-workers");
    expect(url.searchParams.get("projectId")).toBe(ids[0]);
    expect(url.searchParams.getAll("projectIds")).toEqual(ids.slice(1));
  });

  it("batches 22 simultaneous projects and keeps every connection on one window timer", async () => {
    const queue = makeRemoteWorkerRequests();
    const localRead = vi.fn(async (projects: ReadonlyArray<ProjectId>) =>
      Exit.succeed({
        workers: [],
        projects: projects.map((projectId) => ({ projectId, workers: [] })),
      }),
    );
    const remoteRead = vi.fn(async () => Exit.succeed({ workers: [] }));
    const complete = vi.fn();
    for (const id of ids) queue.enqueue(local, id, localRead, complete);
    queue.enqueue(remote, ids[0]!, remoteRead, complete);

    await vi.advanceTimersByTimeAsync(0);
    expect(localRead).toHaveBeenCalledExactlyOnceWith(ids);
    expect(remoteRead).not.toHaveBeenCalled();
    expect(complete).toHaveBeenCalledTimes(22);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(remoteRead).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(remoteRead).toHaveBeenCalledExactlyOnceWith([ids[0]]);
    expect(complete).toHaveBeenCalledTimes(23);
  });

  it("paces single-project fallback on an older server and drops canceled reads", async () => {
    const queue = makeRemoteWorkerRequests();
    const read = vi.fn(async () => Exit.succeed({ workers: [] }));
    const complete = vi.fn();
    queue.enqueue(local, ids[0]!, read, complete);
    queue.enqueue(local, ids[1]!, read, complete);
    queue.enqueue(local, ids[2]!, read, complete)();

    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledExactlyOnceWith(ids.slice(0, 2));
    expect(complete).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenNthCalledWith(2, [ids[1]]);
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it("does not refresh an atom while its queued read is still waiting", async () => {
    const registry = AtomRegistry.make();
    const settle: Array<() => void> = [];
    const source = Atom.make(
      Effect.callback<void>((resume) => {
        settle.push(() => resume(Effect.void));
      }),
    );
    const view = refreshRemoteWorkersAfterSettled(source);
    const stop = registry.subscribe(view, () => {});
    try {
      registry.get(view);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(settle).toHaveLength(1);
      settle[0]!();
      await vi.advanceTimersByTimeAsync(9_999);
      expect(settle).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(settle).toHaveLength(2);
    } finally {
      stop();
      registry.dispose();
    }
  });
});
