import { describe, expect, it, vi } from "vite-plus/test";

import { ensureServerThreadPoolSize, serverThreadPoolSize } from "./threadPool.ts";

describe("serverThreadPoolSize", () => {
  it("leaves an explicit UV_THREADPOOL_SIZE alone", () => {
    expect(serverThreadPoolSize("4", 16)).toBeUndefined();
    expect(serverThreadPoolSize("64", 16)).toBeUndefined();
    expect(serverThreadPoolSize("  ", 16)).toBe(16);
  });
});

describe("ensureServerThreadPoolSize", () => {
  it("does not leave the setting in the environment children inherit", () => {
    const env: NodeJS.ProcessEnv = {};
    expect(ensureServerThreadPoolSize(env, 12)).toBe(12);
    expect(env.UV_THREADPOOL_SIZE).toBeUndefined();
  });

  it("runs from a working directory that has been deleted", () => {
    const cwd = vi.spyOn(process, "cwd").mockImplementation(() => {
      throw Object.assign(new Error("ENOENT: no such file or directory, uv_cwd"), {
        code: "ENOENT",
      });
    });
    try {
      const env: NodeJS.ProcessEnv = {};
      expect(ensureServerThreadPoolSize(env, 12)).toBe(12);
      expect(env.UV_THREADPOOL_SIZE).toBeUndefined();
    } finally {
      cwd.mockRestore();
    }
  });

  it("keeps a configured size and the variable that carries it", () => {
    const env: NodeJS.ProcessEnv = { UV_THREADPOOL_SIZE: "6" };
    expect(ensureServerThreadPoolSize(env, 12)).toBeUndefined();
    expect(env.UV_THREADPOOL_SIZE).toBe("6");
  });
});
