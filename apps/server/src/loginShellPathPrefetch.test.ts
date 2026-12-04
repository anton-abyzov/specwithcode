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
    expect(await prefetch?.path).toBe("/from/shell:/usr/bin");
    expect(takeLoginShellPathPrefetch()).toBeUndefined();
  });

  it("gives no PATH when the shell fails, without rejecting", async () => {
    startLoginShellPathPrefetch({ HOME: "/home/someone", SHELL: "/bin/zsh" }, "darwin", () =>
      Promise.reject(new Error("shell failed")),
    );
    expect(await takeLoginShellPathPrefetch()?.path).toBeUndefined();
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
    hydratePosixPath(env, "linux", { shell: "/bin/fish", path: "/from/shell" }, () => {
      throw new Error("must not run");
    });
    expect(env.PATH?.split(":").slice(0, 2)).toEqual(["/from/shell", "/usr/bin"]);
  });

  it("reads the shell itself when the prefetch got nothing or asked another shell", () => {
    const failed: NodeJS.ProcessEnv = { SHELL: "/bin/fish", PATH: "/usr/bin" };
    hydratePosixPath(failed, "linux", { shell: "/bin/fish", path: undefined }, () => "/read/now");
    expect(failed.PATH?.split(":")[0]).toBe("/read/now");

    const other: NodeJS.ProcessEnv = { SHELL: "/bin/fish", PATH: "/usr/bin" };
    hydratePosixPath(other, "linux", { shell: "/bin/zsh", path: "/from/zsh" }, () => "/read/now");
    expect(other.PATH?.split(":")[0]).toBe("/read/now");
  });
});
