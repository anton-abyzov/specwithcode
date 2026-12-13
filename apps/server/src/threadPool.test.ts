import { describe, expect, it } from "vite-plus/test";

import { ensureServerThreadPoolSize } from "./threadPool.ts";

describe("ensureServerThreadPoolSize", () => {
  it("does not leave the setting in the environment children inherit", () => {
    const env: NodeJS.ProcessEnv = {};
    expect(ensureServerThreadPoolSize(env, 12)).toBe(12);
    expect(env.UV_THREADPOOL_SIZE).toBeUndefined();
  });

  it("keeps a configured size and the variable that carries it", () => {
    const env: NodeJS.ProcessEnv = { UV_THREADPOOL_SIZE: "6" };
    expect(ensureServerThreadPoolSize(env, 12)).toBeUndefined();
    expect(env.UV_THREADPOOL_SIZE).toBe("6");
  });
});
