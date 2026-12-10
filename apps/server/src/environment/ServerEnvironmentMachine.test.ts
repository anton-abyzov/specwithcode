import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { vi } from "vite-plus/test";

import * as ProcessRunner from "../processRunner.ts";
import {
  detectServerEnvironmentMachineKind,
  machineKindFromAppleProductName,
} from "./ServerEnvironmentMachine.ts";

const runMock = vi.fn<ProcessRunner.ProcessRunner["Service"]["run"]>();

const layerProcessRunnerTest = Layer.succeed(
  ProcessRunner.ProcessRunner,
  ProcessRunner.ProcessRunner.of({ run: (input) => runMock(input) }),
);

const processOutput = (stdout: string, code = 0) =>
  Effect.succeed({
    stdout,
    stderr: "",
    code: ChildProcessSpawner.ExitCode(code),
    timedOut: false,
    stdoutTruncated: false,
    stderrTruncated: false,
    stdoutInvalidUtf8: false,
    stderrInvalidUtf8: false,
  });

const layerDmiFileSystem = (files: Readonly<Record<string, string>>) =>
  FileSystem.layerNoop({
    readFileString: (path) => {
      const name = path.slice(path.lastIndexOf("/") + 1);
      return name in files
        ? Effect.succeed(files[name]!)
        : Effect.fail(
            PlatformError.systemError({
              _tag: "NotFound",
              module: "FileSystem",
              method: "readFileString",
              pathOrDescriptor: path,
              cause: new Error("ENOENT"),
            }),
          );
    },
  });

const withPlatform = (platform: NodeJS.Platform, fileSystem = FileSystem.layerNoop({})) =>
  Layer.mergeAll(layerProcessRunnerTest, fileSystem, Layer.succeed(HostProcessPlatform, platform));

afterEach(() => {
  runMock.mockReset();
});

describe("machineKindFromAppleProductName", () => {
  it("maps marketing names and model identifiers", () => {
    expect(machineKindFromAppleProductName("Mac mini (2024)")).toBe("mac-mini");
    expect(machineKindFromAppleProductName("Macmini8,1")).toBe("mac-mini");
    expect(machineKindFromAppleProductName("Mac Studio (2023)")).toBe("mac-studio");
    expect(machineKindFromAppleProductName("MacBook Pro (14-inch, 2024)")).toBe("laptop");
    expect(machineKindFromAppleProductName("MacBookAir10,1")).toBe("laptop");
    expect(machineKindFromAppleProductName("iMac (24-inch, 2024)")).toBe("desktop");
    expect(machineKindFromAppleProductName("Mac Pro (2023)")).toBe("desktop");
  });
});

describe("detectServerEnvironmentMachineKind", () => {
  it.effect("reads the IOKit product name on macOS", () =>
    Effect.gen(function* () {
      runMock.mockReturnValueOnce(
        processOutput(
          '+-o product  <class IOPlatformDevice>\n    {\n      "product-name" = <"Mac mini (2024)">\n    }\n',
        ),
      );

      const result = yield* detectServerEnvironmentMachineKind().pipe(
        Effect.provide(withPlatform("darwin")),
      );

      expect(result).toBe("mac-mini");
      expect(runMock).toHaveBeenCalledTimes(1);
      expect(runMock).toHaveBeenCalledWith(
        expect.objectContaining({ command: "ioreg", args: ["-rd1", "-n", "product"] }),
      );
    }),
  );

  it.effect("returns null when both macOS probes fail", () =>
    Effect.gen(function* () {
      runMock.mockImplementation((input) =>
        Effect.fail(
          new ProcessRunner.ProcessSpawnError({
            command: input.command,
            argumentCount: input.args.length,
            cause: new Error("ENOENT"),
          }),
        ),
      );

      const result = yield* detectServerEnvironmentMachineKind().pipe(
        Effect.provide(withPlatform("darwin")),
      );

      expect(result).toBeNull();
      expect(runMock).toHaveBeenCalledTimes(2);
    }),
  );

  it.effect("reads DMI on Linux", () =>
    Effect.gen(function* () {
      const result = yield* detectServerEnvironmentMachineKind().pipe(
        Effect.provide(
          withPlatform(
            "linux",
            layerDmiFileSystem({
              chassis_type: "3\n",
              sys_vendor: "GMKtec\n",
              product_name: "NucBox K8 Plus\n",
            }),
          ),
        ),
      );

      expect(result).toBe("desktop");
      expect(runMock).not.toHaveBeenCalled();
    }),
  );

  it.effect("returns null on Linux without DMI (containers, ARM boards)", () =>
    Effect.gen(function* () {
      const result = yield* detectServerEnvironmentMachineKind().pipe(
        Effect.provide(withPlatform("linux", layerDmiFileSystem({}))),
      );

      expect(result).toBeNull();
    }),
  );
});
