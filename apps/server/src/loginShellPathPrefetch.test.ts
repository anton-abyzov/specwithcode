import { describe, expect, it } from "vite-plus/test";

import {
  startLoginShellPathPrefetch,
  startsServer,
  takeLoginShellPathPrefetch,
} from "./loginShellPathPrefetch.ts";
import { hydratePosixPath } from "./os-jank.ts";

describe("startsServer", () => {
  it("is true for the commands that run the server", () => {
    expect(startsServer([])).toBe(true);
    expect(startsServer(["serve", "--port", "3773"])).toBe(true);
    expect(startsServer(["start"])).toBe(true);
    expect(startsServer(["--bootstrap-fd", "3"])).toBe(true);
  });

  it("is false for other commands, help and the version", () => {
    expect(startsServer(["db", "query", "select 1"])).toBe(false);
    expect(startsServer(["serve", "--help"])).toBe(false);
    expect(startsServer(["--version"])).toBe(false);
    expect(startsServer(["help"])).toBe(false);
    expect(startsServer(["--completions", "zsh"])).toBe(false);
    expect(startsServer(["--completions=zsh"])).toBe(false);
  });
});

describe("startLoginShellPathPrefetch", () => {
  it("asks the first login shell once and hands the answer out once", async () => {
    const asked: Array<string> = [];
    const read = async (shell: string) => {
      asked.push(shell);
      return { PATH: "/from/shell:/usr/bin" };
    };
    const env = { HOME: "/home/someone", SHELL: "/bin/fish" };

    startLoginShellPathPrefetch(env, "linux", read);
    startLoginShellPathPrefetch(env, "linux", read);

    const prefetch = takeLoginShellPathPrefetch();
    expect(asked).toEqual(["/bin/fish"]);
    expect(prefetch?.shell).toBe("/bin/fish");
    expect(await prefetch?.outcome).toEqual({ status: "read", path: "/from/shell:/usr/bin" });
    expect(takeLoginShellPathPrefetch()).toBeUndefined();
  });

  it("reports a failed shell without rejecting", async () => {
    const failure = new Error("shell failed");
    startLoginShellPathPrefetch({ HOME: "/home/someone", SHELL: "/bin/zsh" }, "darwin", () =>
      Promise.reject(failure),
    );
    expect(await takeLoginShellPathPrefetch()?.outcome).toEqual({
      status: "failed",
      error: failure,
    });
  });

  it("does not start on Windows or without HOME", () => {
    const read = () => Promise.reject(new Error("must not run"));
    startLoginShellPathPrefetch({ HOME: "C:\\Users\\someone" }, "win32", read);
    expect(takeLoginShellPathPrefetch()).toBeUndefined();
    startLoginShellPathPrefetch({ SHELL: "/bin/zsh" }, "darwin", read);
    expect(takeLoginShellPathPrefetch()).toBeUndefined();
  });
});

describe("hydratePosixPath with a prefetched PATH", () => {
  it("uses the prefetched PATH and does not run the shell again", () => {
    const env: NodeJS.ProcessEnv = { SHELL: "/bin/fish", PATH: "/usr/bin" };
    hydratePosixPath(
      env,
      "linux",
      { shell: "/bin/fish", outcome: { status: "read", path: "/from/shell" } },
      () => {
        throw new Error("must not run");
      },
    );
    expect(env.PATH?.split(":").slice(0, 2)).toEqual(["/from/shell", "/usr/bin"]);
  });

  it("moves to the next shell after a failed prefetch, without asking the failed one again", () => {
    const asked: Array<string> = [];
    const env: NodeJS.ProcessEnv = { SHELL: "/bin/slow-shell", PATH: "/usr/bin" };
    hydratePosixPath(
      env,
      "linux",
      { shell: "/bin/slow-shell", outcome: { status: "failed", error: new Error("timed out") } },
      (shell) => {
        asked.push(shell);
        return "/from/fallback";
      },
    );
    expect(asked).not.toContain("/bin/slow-shell");
    expect(asked.length).toBeGreaterThan(0);
    expect(env.PATH?.split(":")[0]).toBe("/from/fallback");
  });

  it("reads the shell itself when the prefetch asked another shell", () => {
    const env: NodeJS.ProcessEnv = { SHELL: "/bin/fish", PATH: "/usr/bin" };
    hydratePosixPath(
      env,
      "linux",
      { shell: "/bin/zsh", outcome: { status: "read", path: "/from/zsh" } },
      () => "/read/now",
    );
    expect(env.PATH?.split(":")[0]).toBe("/read/now");
  });
});
