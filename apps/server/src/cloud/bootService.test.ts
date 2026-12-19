import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  HostProcessArchitecture,
  HostProcessExecutablePath,
  HostProcessPlatform,
  HostProcessUserId,
} from "@specweave-studio/shared/hostProcess";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ProcessRunner from "../processRunner.ts";
import * as BootService from "./bootService.ts";
import { pinnedRuntimePaths } from "./pinnedRuntime.ts";
import {
  parseServiceState,
  SERVICE_LAUNCHER_PROTOCOL,
  SERVICE_RESTART_PENDING_FILE,
  serviceStateHasPendingUpdate,
} from "./serviceProtocol.ts";

const INSIDE_SERVICE_CGROUP =
  "0::/user.slice/user-501.slice/user@501.service/app.slice/studio.service\n";

it("tells a process inside the service's unit from one beside it", () => {
  expect(BootService.cgroupIsInsideBootServiceUnit(INSIDE_SERVICE_CGROUP)).toBe(true);
  // cgroup v1 lists one line per controller.
  expect(
    BootService.cgroupIsInsideBootServiceUnit(
      "12:pids:/user.slice/user-501.slice/user@501.service/studio.service\n1:name=systemd:/x\n",
    ),
  ).toBe(true);
  expect(
    BootService.cgroupIsInsideBootServiceUnit(
      "0::/user.slice/user-501.slice/user@501.service/app.slice/studio-restart.service\n",
    ),
  ).toBe(false);
  expect(
    BootService.cgroupIsInsideBootServiceUnit("0::/user.slice/user@501.service/mystudio.service\n"),
  ).toBe(false);
  expect(BootService.cgroupIsInsideBootServiceUnit("")).toBe(false);
});

const linuxRuntime = "/home/dev/.specweave-studio/runtime/versions/1.2.3/specweave-studio";
const linuxPlan = {
  program: [linuxRuntime, "__service-launcher"],
  baseDir: "/home/dev/.specweave-studio",
  logPath: "/home/dev/.specweave-studio/userdata/logs/boot-service.log",
  unitPath: "/home/dev/.config/systemd/user/studio.service",
};

it("runs the pinned runtime's own executable as the systemd launcher", () => {
  const unit = BootService.renderBootServiceUnit(linuxPlan);

  expect(unit).toContain(`ExecStart=${linuxRuntime} __service-launcher`);
  expect(unit).toContain("KillMode=mixed");
  expect(unit).not.toContain("node");
});

it("reads the served Studio home back out of a rendered unit or plist", () => {
  const plan = (baseDir: string) => ({
    program: [`${baseDir}/runtime/versions/1.2.3/specweave-studio`, "__service-launcher"],
    baseDir,
    logPath: `${baseDir}/userdata/logs/boot-service.log`,
    unitPath: "/home/dev/.config/systemd/user/studio.service",
  });

  expect(
    BootService.bootServiceBaseDirOf(
      BootService.renderBootServiceUnit(plan("/home/dev/.specweave-studio")),
    ),
  ).toBe("/home/dev/.specweave-studio");
  // Spaces and specifiers are quoted and escaped on the way in.
  expect(
    BootService.bootServiceBaseDirOf(
      BootService.renderBootServiceUnit(plan("/home/dev/Studio Data/100%")),
    ),
  ).toBe("/home/dev/Studio Data/100%");
  expect(
    BootService.bootServiceBaseDirOf(
      BootService.renderBootServicePlist(plan("/Users/dev/a&b"), {
        homeDir: "/Users/dev",
        environmentPath: "/usr/bin",
      }),
    ),
  ).toBe("/Users/dev/a&b");
  expect(BootService.bootServiceBaseDirOf("[Service]\nExecStart=/x\n")).toBeUndefined();
});

it("survives the kernel OOM-killing a greedy agent child", () => {
  const unit = BootService.renderBootServiceUnit(linuxPlan);

  expect(unit).toContain("OOMPolicy=continue");
});

it("contains a memory overrun inside the service's cgroup", () => {
  const unit = BootService.renderBootServiceUnit(linuxPlan);

  expect(unit).toContain("MemoryMax=75%");
  expect(unit).toContain("MemorySwapMax=1G");
});

it("lets the server divide its cgroup, and adds that to a unit installed before it", () => {
  const unit = BootService.renderBootServiceUnit(linuxPlan);
  expect(unit).toContain("MemorySwapMax=1G\nDelegate=yes\nRestart=always");
  expect(BootService.withUnitDelegation(unit)).toBeUndefined();

  // What an earlier version wrote: the same unit without the line.
  const installed = unit.replace("Delegate=yes\n", "");
  expect(BootService.withUnitDelegation(installed)).toBe(unit);

  // A unit from before the memory limits still gets it, inside [Service].
  const older = installed.replace(/^Memory.*\n/gm, "");
  expect(BootService.withUnitDelegation(older)).toContain("[Service]\nDelegate=yes\nType=simple");
  expect(BootService.withUnitDelegation("[Unit]\nDescription=x\n")).toBeUndefined();
  expect(
    BootService.withUnitDelegation("[Service]\nDelegate=memory\nExecStart=/x\n"),
  ).toBeUndefined();
});

const macRuntime = "/Users/dev/.specweave-studio/runtime/versions/1.2.3/specweave-studio";
const macPlan = {
  program: [macRuntime, "__service-launcher"],
  baseDir: "/Users/dev/.specweave-studio",
  logPath: "/Users/dev/.specweave-studio/userdata/logs/boot-service.log",
  unitPath: "/Users/dev/Library/LaunchAgents/com.specweave.studio.service.plist",
};
const macInstallerPath =
  "/opt/homebrew/bin:/Users/dev/.npm-global/bin:/Users/dev/.nvm/versions/node/v22.16.0/bin:/usr/bin:/bin";
const macRenderOptions = { homeDir: "/Users/dev", environmentPath: macInstallerPath };

it("runs the pinned runtime's own executable as the launch agent", () => {
  const plist = BootService.renderBootServicePlist(macPlan, macRenderOptions);

  expect(plist).toContain(
    `  <array>\n    <string>${macRuntime}</string>\n    <string>__service-launcher</string>\n  </array>`,
  );
  expect(plist).not.toContain("node</string>");
});

it("preserves the installer's provider search path in the launch agent", () => {
  const plist = BootService.renderBootServicePlist(macPlan, macRenderOptions);

  expect(plist).toContain(`    <key>PATH</key>\n    <string>${macInstallerPath}</string>`);
});

it("restarts the launch agent on the systemd cadence", () => {
  const plist = BootService.renderBootServicePlist(macPlan, macRenderOptions);

  expect(plist).toContain("<key>RunAtLoad</key>\n  <true/>");
  expect(plist).toContain("<key>KeepAlive</key>\n  <true/>");
  expect(plist).toContain("<key>ThrottleInterval</key>\n  <integer>5</integer>");
  expect(plist).toContain("<key>ExitTimeOut</key>\n  <integer>90</integer>");
});

it("appends both stdio streams to the boot service log", () => {
  const plist = BootService.renderBootServicePlist(macPlan, macRenderOptions);

  expect(plist).toContain(
    "<key>StandardOutPath</key>\n  <string>/Users/dev/.specweave-studio/userdata/logs/boot-service.log</string>",
  );
  expect(plist).toContain(
    "<key>StandardErrorPath</key>\n  <string>/Users/dev/.specweave-studio/userdata/logs/boot-service.log</string>",
  );
});

it("escapes XML in host paths", () => {
  const plist = BootService.renderBootServicePlist(
    { ...macPlan, baseDir: "/Users/dev/Studio & <Co>" },
    { homeDir: "/Users/dev", environmentPath: "/Users/dev/Tools & <Scripts>:/usr/bin" },
  );

  expect(plist).toContain("<string>/Users/dev/Studio &amp; &lt;Co&gt;</string>");
  expect(plist).toContain("<string>/Users/dev/Tools &amp; &lt;Scripts&gt;:/usr/bin</string>");
});

/** The script behind `powershell.exe -EncodedCommand`, so tests read what runs. */
function decodePowerShell(args: ReadonlyArray<string>): string {
  const encoded = args[args.indexOf("-EncodedCommand") + 1] ?? "";
  const binary = atob(encoded);
  let script = "";
  for (let index = 0; index < binary.length; index += 2) {
    script += String.fromCharCode(binary.charCodeAt(index) | (binary.charCodeAt(index + 1) << 8));
  }
  return script;
}

const windowsPlan = {
  program: [
    "C:\\Users\\dev\\.specweave-studio\\runtime\\versions\\1.2.3\\specweave-studio.exe",
    "__service-launcher",
  ],
  baseDir: "C:\\Users\\dev\\100% & <Studio>",
  logPath: "C:\\Users\\dev\\.specweave-studio\\userdata\\logs\\boot-service.log",
  unitPath: "C:\\Users\\dev\\AppData\\Local\\SpecWithCode\\studio-service.xml",
};

it("keeps the Windows task alive for the signed-in user without elevation or a window", () => {
  const task = BootService.renderBootServiceTask(windowsPlan, {
    userId: "WORKSTATION\\dev",
    scriptPath: "C:\\Users\\dev\\AppData\\Local\\SpecWithCode\\studio-service.cmd",
    homeDir: "C:\\Users\\dev",
  });

  expect(task).toContain("<LogonType>InteractiveToken</LogonType>");
  expect(task).toContain("<RunLevel>LeastPrivilege</RunLevel>");
  expect(task).toContain("<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>");
  expect(task).toContain("<Interval>PT1M</Interval>");
  expect(task).toContain("<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>");
  expect(task).toContain("<RestartOnFailure>");
  // By absolute path: the task starts in the user's home, where a planted conhost.exe could sit.
  expect(task).toContain("<Command>C:\\Windows\\System32\\conhost.exe</Command>");
  expect(task).toContain('<Arguments>--headless "C:\\Windows\\System32\\cmd.exe" /d /c ');
  expect(task).not.toContain("STUDIO_HOME");
});

it("escapes the Windows launcher script and reads the Studio home back", () => {
  const script = BootService.renderBootServiceTaskScript(windowsPlan);

  expect(script).toContain('set "STUDIO_HOME=C:\\Users\\dev\\100%% & <Studio>"\r\n');
  expect(script.split("\r\n")[1]).toBe("chcp 65001 >nul");
  expect(BootService.bootServiceBaseDirOf(script)).toBe(windowsPlan.baseDir);
});

/** How the unit quotes a path: a Windows temp folder has backslashes, a POSIX one none. */
const systemdQuoted = (value: string) =>
  /[\s"'\\]/.test(value) ? `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"` : value;

const WINDOWS_SYSTEM_TOOL =
  /^C:\\Windows\\System32\\(?:WindowsPowerShell\\v1\.0\\)?(powershell\.exe|schtasks\.exe)$/i;

const makeHarness = Effect.fn("test.make_boot_service_harness")(function* (
  platform: NodeJS.Platform = "linux",
  installerPath = macInstallerPath,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.makeTempDirectoryScoped({ prefix: "studio-boot-service-test-" });
  const baseDir = path.join(home, ".specweave-studio");
  const statePath = path.join(baseDir, "runtime", "service-state.json");
  // A complete pinned runtime is already present, so install only validates
  // it and never downloads a release archive.
  const runtime = pinnedRuntimePaths(path, baseDir, "1.2.3", platform);
  yield* fs.makeDirectory(path.dirname(runtime.entryPath), { recursive: true });
  yield* fs.writeFileString(runtime.entryPath, "#!/bin/sh\n");
  yield* fs.writeFileString(runtime.sentinelPath, "1.2.3\n");

  // This process's cgroup as the service reads it; a test inside the unit rewrites it.
  const cgroupPath = path.join(home, "cgroup");
  yield* fs.writeFileString(
    cgroupPath,
    "0::/user.slice/user-501.slice/user@501.service/app.slice/app-terminal.scope\n",
  );

  const commands: string[] = [];
  const windowsPrograms: string[] = [];
  const timeouts = new Map<string, unknown>();
  const envs = new Map<string, NodeJS.ProcessEnv | undefined>();
  const control: {
    failCommand: string | undefined;
    stateAfterStop?: string;
    linger: string;
    enabled: boolean;
    active: boolean;
    taskState: string | undefined;
  } = {
    failCommand: undefined,
    linger: "yes",
    enabled: true,
    active: true,
    taskState: "Running",
  };
  const runner = ProcessRunner.ProcessRunner.of({
    run: Effect.fn("test.run_boot_service_command")(function* (
      input: ProcessRunner.ProcessRunInput,
    ) {
      // Windows system tools run by their System32 path; the log names the tool.
      const systemTool = WINDOWS_SYSTEM_TOOL.exec(input.command)?.[1];
      if (platform === "win32") windowsPrograms.push(input.command);
      const tool = systemTool ?? input.command;
      const command =
        tool === "powershell.exe"
          ? `powershell.exe ${decodePowerShell(input.args)}`
          : `${tool} ${input.args.join(" ")}`;
      commands.push(command);
      timeouts.set(command, input.timeout);
      envs.set(command, input.env);
      const failed = command === control.failCommand;
      if (!failed && command === "loginctl enable-linger --no-ask-password 501")
        control.linger = "yes";
      if (!failed && command === "systemctl --user enable studio.service") control.enabled = true;
      if (!failed && command === "systemctl --user restart studio.service") control.active = true;
      if (
        control.stateAfterStop !== undefined &&
        (command === "systemctl --user stop studio.service" ||
          command.startsWith("launchctl bootout --wait ") ||
          command.includes("taskkill.exe"))
      ) {
        yield* fs.writeFileString(statePath, control.stateAfterStop).pipe(Effect.orDie);
      }
      return {
        stdout: command.includes("Get-ScheduledTask")
          ? `${control.taskState ?? ""}\r\n`
          : input.args[0] === "--version"
            ? // The runtime under test reports the version of the directory it
              // was launched from, like the real executable.
              `specweave-studio v${/versions[\\/]([^\\/]+)[\\/]/.exec(input.command)?.[1] ?? "1.2.3"}\n`
            : input.command === "loginctl" && input.args[0] === "show-user"
              ? `${control.linger}\n`
              : input.args[1] === "is-enabled"
                ? control.enabled
                  ? "enabled\n"
                  : "disabled\n"
                : "",
        stderr: "",
        code: ChildProcessSpawner.ExitCode(
          failed ||
            (input.args[1] === "is-active" && !control.active) ||
            (command.includes("Get-ScheduledTask") && control.taskState === undefined)
            ? 1
            : 0,
        ),
        timedOut: false,
        stdoutTruncated: false,
        stderrTruncated: false,
        stdoutInvalidUtf8: false,
        stderrInvalidUtf8: false,
      };
    }),
  });
  const makeService = (
    environmentPath: string | undefined = installerPath,
    cliVersion = "1.2.3",
    serviceBaseDir = baseDir,
    extraEnv: Record<string, string> = {},
  ) =>
    Effect.gen(function* () {
      // Every version the tests install is present and verified on disk, so
      // install never downloads.
      const paths = pinnedRuntimePaths(path, serviceBaseDir, cliVersion, platform);
      yield* fs.makeDirectory(path.dirname(paths.entryPath), { recursive: true });
      yield* fs.writeFileString(paths.entryPath, "#!/bin/sh\n");
      yield* fs.writeFileString(paths.sentinelPath, `${cliVersion}\n`);
      return yield* BootService.make({
        baseDir: serviceBaseDir,
        logsDir: path.join(serviceBaseDir, "userdata", "logs"),
        cliVersion,
        host: { execPath: "/usr/bin/specweave-studio", cgroupPath },
      });
    }).pipe(
      Effect.provideService(ProcessRunner.ProcessRunner, runner),
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(HostProcessPlatform, platform),
          Layer.succeed(HostProcessUserId, 501),
          Layer.succeed(HostProcessExecutablePath, "/usr/bin/specweave-studio"),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make(() => Effect.die("no release download expected")),
          ),
          ConfigProvider.layer(
            ConfigProvider.fromEnv({
              env: {
                ...(platform === "win32"
                  ? { USERPROFILE: home, USERNAME: "dev", USERDOMAIN: "WORKSTATION" }
                  : { HOME: home }),
                ...extraEnv,
                ...(environmentPath === undefined || environmentPath === ""
                  ? {}
                  : { PATH: environmentPath }),
              },
            }),
          ),
        ),
      ),
    );
  const service = yield* makeService();
  return {
    service,
    makeService,
    fs,
    statePath,
    commands,
    windowsPrograms,
    timeouts,
    envs,
    control,
    runtime,
    cgroupPath,
  };
});

it.layer(NodeServices.layer)("boot service install", (it) => {
  it.effect(
    "fails before installing files or validating a runtime when lingering needs an administrator",
    () =>
      Effect.gen(function* () {
        const { service, fs, statePath, commands, control, runtime } = yield* makeHarness();
        const before = yield* service.status;
        control.linger = "no";
        control.failCommand = "loginctl enable-linger --no-ask-password 501";
        yield* fs.remove(runtime.sentinelPath);

        const error = yield* service.install().pipe(Effect.flip);

        expect(error).toMatchObject({
          _tag: "BootServicePrerequisiteError",
          problem: "linger-disabled",
        });
        expect(error.message).toContain('sudo loginctl enable-linger "$(id -un)"');
        expect(error.message).toContain("last login session ends");
        expect(yield* fs.exists(before.unitPath)).toBe(false);
        expect(yield* fs.exists(statePath)).toBe(false);
        expect(commands.some((command) => command.includes("--version"))).toBe(false);
        expect(
          commands.some(
            (command) => command.includes("daemon-reload") || command.includes("restart"),
          ),
        ).toBe(false);
        expect(yield* fs.readFileString(before.logPath)).toContain("[linger-disabled]");
      }),
  );

  it.effect(
    "detects a partial install and preserves the running service when repair lacks permission",
    () =>
      Effect.gen(function* () {
        const { service, fs, statePath, commands, control } = yield* makeHarness();
        const plan = yield* service.install();
        const before = yield* fs.readFileString(statePath);
        const unit = yield* fs.readFileString(plan.unitPath);
        control.linger = "no";
        control.failCommand = "loginctl enable-linger --no-ask-password 501";

        expect(yield* service.status).toMatchObject({
          current: false,
          problems: ["linger-disabled"],
        });
        commands.length = 0;
        expect((yield* service.install().pipe(Effect.flip))._tag).toBe(
          "BootServicePrerequisiteError",
        );
        expect(yield* fs.readFileString(statePath)).toBe(before);
        expect(yield* fs.readFileString(plan.unitPath)).toBe(unit);
        expect(commands).not.toContain("systemctl --user stop studio.service");
      }),
  );

  it.effect("enables lingering before installing and repairs stopped or disabled services", () =>
    Effect.gen(function* () {
      const { service, commands, control } = yield* makeHarness();
      control.linger = "no";
      yield* service.install();
      expect(control.linger).toBe("yes");
      expect(commands.indexOf("loginctl enable-linger --no-ask-password 501")).toBeLessThan(
        commands.indexOf("systemctl --user daemon-reload"),
      );

      control.enabled = false;
      control.active = false;
      expect(yield* service.status).toMatchObject({
        current: false,
        problems: ["service-disabled", "service-stopped"],
      });
      yield* service.install();
      expect((yield* service.status).current).toBe(true);
    }),
  );

  it.effect("tightens existing base, state and log folders to 700 and the log to 600", () =>
    Effect.gen(function* () {
      const { service, fs } = yield* makeHarness();
      const path = yield* Path.Path;
      const { logPath } = yield* service.status;
      const logsDir = path.dirname(logPath);
      const folders = [path.dirname(path.dirname(logsDir)), path.dirname(logsDir)];
      yield* fs.makeDirectory(logsDir, { recursive: true });
      for (const folder of [...folders, logsDir]) yield* fs.chmod(folder, 0o755);
      yield* fs.writeFileString(logPath, "earlier\n", { mode: 0o644 });
      yield* fs.chmod(logPath, 0o644);
      yield* service.install();
      for (const folder of [...folders, logsDir])
        expect(((yield* fs.stat(folder)).mode & 0o777).toString(8)).toBe("700");
      expect(((yield* fs.stat(logPath)).mode & 0o777).toString(8)).toBe("600");
      expect(yield* fs.readFileString(logPath)).toBe("earlier\n");
    }),
  );

  it.effect(
    "replaces a log others can read only with a restart, never on a declined one (AC-11)",
    () =>
      Effect.gen(function* () {
        const { service, fs, commands, makeService } = yield* makeHarness();
        yield* service.install();
        const { logPath } = yield* service.status;
        yield* fs.writeFileString(logPath, "earlier\n");
        yield* fs.chmod(logPath, 0o644);
        const before = (yield* fs.stat(logPath)).ino;
        const lifecycle = () =>
          commands.filter((command) => / (stop|restart) studio\.service$/.test(command));
        commands.length = 0;

        // The user declined the restart: nothing stops, and the log is left for later.
        yield* (yield* makeService(undefined, "1.2.4")).install({ start: false });
        expect(lifecycle()).toEqual([]);
        expect((yield* fs.stat(logPath)).ino).toEqual(before);
        expect(((yield* fs.stat(logPath)).mode & 0o777).toString(8)).toBe("644");

        // The next install that restarts swaps it while the service is stopped.
        const newer = yield* makeService(undefined, "1.2.5");
        yield* newer.install();
        expect(lifecycle()).toEqual([
          "systemctl --user stop studio.service",
          "systemctl --user restart studio.service",
        ]);
        // A new inode: a descriptor opened on the old log receives nothing more.
        expect((yield* fs.stat(logPath)).ino).not.toEqual(before);
        expect(((yield* fs.stat(logPath)).mode & 0o777).toString(8)).toBe("600");
        expect(yield* fs.readFileString(logPath)).toBe("earlier\n");
        expect((yield* newer.status).problems).not.toContain("restart-pending");
      }),
  );

  it.effect("gives systemctl and loginctl the user bus an `env -i` launcher dropped", () =>
    Effect.gen(function* () {
      const { makeService, fs, envs } = yield* makeHarness();
      const runtimeDir = yield* fs.makeTempDirectoryScoped({ prefix: "studio-user-bus-" });
      yield* fs.writeFileString(`${runtimeDir}/bus`, "");
      const service = yield* makeService(macInstallerPath, "1.2.3", undefined, {
        XDG_RUNTIME_DIR: runtimeDir,
      });
      yield* service.install();
      yield* service.status;
      const bus = { DBUS_SESSION_BUS_ADDRESS: `unix:path=${runtimeDir}/bus` };
      for (const command of [
        "systemctl --user show-environment",
        "loginctl show-user 501 --property=Linger --value",
        "systemctl --user restart studio.service",
        "systemctl --user is-active studio.service",
      ])
        expect(envs.get(command)).toEqual(bus);
      for (const [command, env] of envs)
        if (!/^(systemctl|loginctl) /u.test(command)) expect(env).toBeUndefined();
    }),
  );

  it.effect.each([
    { command: "systemctl --user show-environment", problem: "user-manager-unavailable" },
    { command: "loginctl show-user 501 --property=Linger --value", problem: "linger-unavailable" },
  ])("reports failed prerequisite probes without installing: $command", ({ command, problem }) =>
    Effect.gen(function* () {
      const { service, fs, statePath, control } = yield* makeHarness();
      control.failCommand = command;
      expect(yield* service.install().pipe(Effect.flip)).toMatchObject({
        _tag: "BootServicePrerequisiteError",
        problem,
      });
      expect(yield* fs.exists(statePath)).toBe(false);
    }),
  );

  it.effect("writes the stored port into the unit and keeps it through a flagless reinstall", () =>
    Effect.gen(function* () {
      const { service, makeService, fs, statePath } = yield* makeHarness();
      const settingsPath = `${statePath.replace(/runtime\/service-state\.json$/, "")}instance-settings.json`;
      yield* fs.writeFileString(settingsPath, '{"port":4123}\n');
      const plan = yield* service.install();
      expect(plan.port).toBe(4123);
      expect(yield* fs.readFileString(plan.unitPath)).toContain("Environment=STUDIO_PORT=4123\n");
      expect((yield* service.status).current).toBe(true);
      // A new port makes the installed unit stale, so `service install` rewrites it.
      yield* fs.writeFileString(settingsPath, '{"port":4124}\n');
      expect((yield* service.status).current).toBe(false);
      // `specweave-studio update` builds a fresh service and installs without flags.
      yield* (yield* makeService()).install();
      expect(yield* fs.readFileString(plan.unitPath)).toContain("Environment=STUDIO_PORT=4124\n");
      expect((yield* service.status).current).toBe(true);
    }),
  );

  it.effect("installs, reports current state, and uninstalls", () =>
    Effect.gen(function* () {
      const { service, fs, statePath, timeouts, runtime } = yield* makeHarness();
      const plan = yield* service.install();

      expect(parseServiceState(yield* fs.readFileString(statePath))).toEqual({
        protocol: SERVICE_LAUNCHER_PROTOCOL,
        activeVersion: "1.2.3",
      });
      expect(plan.program).toEqual([runtime.entryPath, "__service-launcher"]);
      expect(yield* fs.readFileString(plan.unitPath)).toContain(
        `ExecStart=${systemdQuoted(runtime.entryPath)} __service-launcher`,
      );
      expect(yield* service.status).toMatchObject({
        current: true,
        installedVersion: "1.2.3",
      });
      const pendingState = JSON.stringify({
        protocol: SERVICE_LAUNCHER_PROTOCOL,
        activeVersion: "1.2.3",
        update: {
          id: "u",
          fromVersion: "1.2.3",
          targetVersion: "1.2.4",
          dbPath: "/tmp/state.sqlite",
          status: "pending",
        },
      });
      yield* fs.writeFileString(statePath, pendingState);
      expect((yield* service.status).current).toBe(false);
      expect(yield* service.uninstall).toBe(true);
      expect((yield* service.status).installed).toBe(false);
      // The stop can block up to systemd's 90s TimeoutStopSec; the runner's
      // 60s default would cancel it mid-shutdown.
      expect(timeouts.get("systemctl --user disable --now studio.service")).toEqual(
        Duration.seconds(120),
      );
    }),
  );

  it.effect.each(["linux", "darwin", "win32"] as const)(
    "reports the installed version across launcher protocols on %s",
    (platform) =>
      Effect.gen(function* () {
        const { service, fs, statePath } = yield* makeHarness(platform);
        yield* service.install();

        for (const protocol of [SERVICE_LAUNCHER_PROTOCOL - 1, SERVICE_LAUNCHER_PROTOCOL + 1]) {
          yield* fs.writeFileString(
            statePath,
            `{"protocol":${protocol},"activeVersion":"1.2.4-nightly.1","update":{"status":"unknown"}}`,
          );
          expect(yield* service.status).toMatchObject({
            current: false,
            installedVersion: "1.2.4-nightly.1",
          });
        }
      }),
  );

  it.effect("reports an unknown version for invalid service state", () =>
    Effect.gen(function* () {
      const { service, fs, statePath } = yield* makeHarness();
      yield* service.install();

      for (const stateText of [
        "{",
        '{"activeVersion":"latest"}',
        '{"activeVersion":"1.2"}',
        '{"activeVersion":123}',
      ]) {
        yield* fs.writeFileString(statePath, stateText);
        const status = yield* service.status;
        expect(status.current).toBe(false);
        expect(status.installedVersion).toBeUndefined();
      }
    }),
  );

  it.effect.each(["linux", "darwin", "win32"] as const)(
    "preserves a newer version that finishes updating during stop on %s",
    (platform) =>
      Effect.gen(function* () {
        const { service, fs, statePath, commands, control } = yield* makeHarness(platform);
        const plan = yield* service.install();
        const unit = yield* fs.readFileString(plan.unitPath);
        control.stateAfterStop = `{"protocol":${SERVICE_LAUNCHER_PROTOCOL + 1},"activeVersion":"1.2.4"}`;
        commands.length = 0;

        const error = yield* service.install().pipe(Effect.flip);

        expect(error).toMatchObject({
          _tag: "BootServiceDowngradeRefusedError",
          installedVersion: "1.2.4",
          targetVersion: "1.2.3",
        });
        expect(yield* fs.readFileString(statePath)).toBe(control.stateAfterStop);
        expect(yield* fs.readFileString(plan.unitPath)).toBe(unit);
        expect(
          commands.filter(
            (command) =>
              command.startsWith(
                platform === "linux"
                  ? "systemctl "
                  : platform === "win32"
                    ? "schtasks.exe "
                    : "launchctl ",
              ) && !command.includes("show-environment"),
          ),
        ).toEqual(
          platform === "linux"
            ? ["systemctl --user stop studio.service", "systemctl --user restart studio.service"]
            : platform === "win32"
              ? [
                  "schtasks.exe /Change /TN SpecWithCode Service - dev /DISABLE",
                  "schtasks.exe /Change /TN SpecWithCode Service - dev /ENABLE",
                  "schtasks.exe /Run /TN SpecWithCode Service - dev",
                ]
              : [
                  "launchctl bootout --wait gui/501/com.specweave.studio.service",
                  `launchctl bootstrap gui/501 ${plan.unitPath}`,
                ],
        );
      }),
  );

  it.effect("allows an explicit downgrade", () =>
    Effect.gen(function* () {
      const { service, fs, statePath } = yield* makeHarness();
      yield* service.install();
      yield* fs.writeFileString(
        statePath,
        `{"protocol":${SERVICE_LAUNCHER_PROTOCOL},"activeVersion":"1.2.4"}`,
      );

      yield* service.install({ allowDowngrade: true });

      expect(parseServiceState(yield* fs.readFileString(statePath))?.activeVersion).toBe("1.2.3");
      expect((yield* service.status).current).toBe(true);
    }),
  );

  it.effect("repairs versions with equal SemVer precedence without an override", () =>
    Effect.gen(function* () {
      const { service, fs, statePath } = yield* makeHarness();
      yield* service.install();
      yield* fs.writeFileString(
        statePath,
        `{"protocol":${SERVICE_LAUNCHER_PROTOCOL},"activeVersion":"1.2.3+previous-build"}`,
      );

      yield* service.install();

      expect((yield* service.status).current).toBe(true);
    }),
  );

  it.effect("install with start=false rewrites the files and marks a restart pending", () =>
    Effect.gen(function* () {
      const { service, fs, statePath, commands, makeService } = yield* makeHarness();
      yield* service.install();
      commands.length = 0;

      const newer = yield* makeService(undefined, "1.2.4");
      const plan = yield* newer.install({ start: false });

      expect(parseServiceState(yield* fs.readFileString(statePath))).toEqual({
        protocol: SERVICE_LAUNCHER_PROTOCOL,
        activeVersion: "1.2.4",
      });
      const path = yield* Path.Path;
      const newerRuntime = pinnedRuntimePaths(
        path,
        path.dirname(path.dirname(statePath)),
        "1.2.4",
        "linux",
      );
      expect(yield* fs.readFileString(plan.unitPath)).toContain(
        `ExecStart=${systemdQuoted(newerRuntime.entryPath)} __service-launcher`,
      );
      expect(
        commands.filter(
          (command) => command.startsWith("systemctl ") && !command.includes("show-environment"),
        ),
      ).toEqual([]);
      // The files say 1.2.4 but the process is still 1.2.3: not current, and
      // the reason is named so `specweave-studio service status` can point at restart.
      const status = yield* newer.status;
      expect(status.current).toBe(false);
      expect(status.problems).toContain("restart-pending");

      commands.length = 0;
      expect(yield* newer.restart).toBe(true);
      expect((yield* newer.status).problems).not.toContain("restart-pending");
      expect((yield* newer.status).current).toBe(true);
    }),
  );

  it.effect("install with start=false keeps the marker when a later write fails", () =>
    Effect.gen(function* () {
      const { service, fs, statePath, makeService } = yield* makeHarness();
      const path = yield* Path.Path;
      yield* service.install();
      const newer = yield* makeService(undefined, "1.2.4");
      // A non-empty directory in the unit's place: it still counts as an
      // installed unit, and the rename that writes the new unit fails.
      const unitPath = (yield* service.status).unitPath;
      yield* fs.remove(unitPath);
      yield* fs.makeDirectory(unitPath);
      yield* fs.writeFileString(path.join(unitPath, "occupied"), "");

      const error = yield* newer.install({ start: false }).pipe(Effect.flip);
      expect(error._tag).toBe("BootServiceInstallError");
      expect(
        yield* fs.exists(path.join(path.dirname(statePath), SERVICE_RESTART_PENDING_FILE)),
      ).toBe(true);
    }),
  );

  it.effect("install with start=false refuses while a remote update is pending", () =>
    Effect.gen(function* () {
      const { service, fs, statePath } = yield* makeHarness();
      yield* service.install();
      const pendingState = JSON.stringify({
        protocol: SERVICE_LAUNCHER_PROTOCOL,
        activeVersion: "1.2.3",
        update: {
          id: "u",
          fromVersion: "1.2.3",
          targetVersion: "1.2.4",
          dbPath: "/tmp/state.sqlite",
          status: "pending",
        },
      });
      yield* fs.writeFileString(statePath, pendingState);

      const error = yield* service.install({ start: false }).pipe(Effect.flip);
      expect(error._tag).toBe("BootServiceUpdatePendingError");
      expect(yield* fs.readFileString(statePath)).toBe(pendingState);
    }),
  );

  it.effect("restart stops and starts an installed service, and is a no-op otherwise", () =>
    Effect.gen(function* () {
      const { service, commands } = yield* makeHarness();
      expect(yield* service.restart).toBe(false);
      yield* service.install();
      commands.length = 0;

      expect(yield* service.restart).toBe(true);
      expect(
        commands.filter(
          (command) => command.startsWith("systemctl ") && !command.includes("show-environment"),
        ),
      ).toEqual([
        "systemctl --user stop studio.service",
        "systemctl --user daemon-reload",
        "systemctl --user enable studio.service",
        "systemctl --user restart studio.service",
      ]);
    }),
  );

  it.effect(
    "restart from inside the service hands the start to systemd instead of stopping itself",
    () =>
      Effect.gen(function* () {
        const { service, fs, commands, makeService, cgroupPath } = yield* makeHarness();
        yield* service.install();
        yield* fs.writeFileString(cgroupPath, INSIDE_SERVICE_CGROUP);
        const inside = yield* makeService();
        commands.length = 0;

        expect(yield* inside.restart).toBe(true);
        expect(
          commands.filter(
            (command) =>
              (command.startsWith("systemctl ") || command.startsWith("systemd-run ")) &&
              !command.includes("show-environment"),
          ),
        ).toEqual([
          "systemctl --user daemon-reload",
          "systemctl --user enable studio.service",
          "systemd-run --user --collect --quiet --unit=studio-restart systemctl --user restart studio.service",
        ]);
      }),
  );

  it.effect(
    "an update from inside the service writes its files while it runs and hands off the restart",
    () =>
      Effect.gen(function* () {
        const { service, fs, statePath, commands, makeService, cgroupPath } = yield* makeHarness();
        yield* service.install();
        yield* fs.writeFileString(cgroupPath, INSIDE_SERVICE_CGROUP);
        const inside = yield* makeService(undefined, "1.2.4");
        commands.length = 0;

        yield* inside.install({ start: true });
        const systemCommands = commands.filter(
          (command) =>
            (command.startsWith("systemctl ") || command.startsWith("systemd-run ")) &&
            !command.includes("show-environment") &&
            !command.includes(" is-"),
        );
        expect(systemCommands).not.toContain("systemctl --user stop studio.service");
        expect(systemCommands.at(-1)).toBe(
          "systemd-run --user --collect --quiet --unit=studio-restart systemctl --user restart studio.service",
        );
        expect(parseServiceState(yield* fs.readFileString(statePath))?.activeVersion).toBe("1.2.4");
        const path = yield* Path.Path;
        // The launcher that starts on 1.2.4 clears this; until then the service is known to be behind.
        expect(
          (yield* fs.readFileString(
            path.join(path.dirname(statePath), SERVICE_RESTART_PENDING_FILE),
          )).trim(),
        ).toBe("1.2.4");
      }),
  );

  it.effect("a failed hand-off leaves the running service alone", () =>
    Effect.gen(function* () {
      const { service, fs, commands, control, makeService, cgroupPath } = yield* makeHarness();
      yield* service.install();
      yield* fs.writeFileString(cgroupPath, INSIDE_SERVICE_CGROUP);
      const inside = yield* makeService(undefined, "1.2.4");
      commands.length = 0;
      control.failCommand =
        "systemd-run --user --collect --quiet --unit=studio-restart systemctl --user restart studio.service";

      const error = yield* inside.install({ start: true }).pipe(Effect.flip);
      expect(error._tag).toBe("BootServiceCommandError");
      expect(commands).not.toContain("systemctl --user stop studio.service");
      expect(commands).not.toContain("systemctl --user restart studio.service");
    }),
  );

  it.effect("restart leaves a service that serves another Studio home alone", () =>
    Effect.gen(function* () {
      const { service, fs, commands, makeService } = yield* makeHarness();
      yield* service.install();
      commands.length = 0;
      const path = yield* Path.Path;
      const otherHome = yield* fs.makeTempDirectoryScoped({ prefix: "studio-other-home-" });

      const other = yield* makeService(
        undefined,
        "1.2.3",
        path.join(otherHome, ".specweave-studio"),
      );
      expect(yield* other.restart).toBe(false);
      expect(commands.filter((command) => command.startsWith("systemctl "))).toEqual([]);
    }),
  );

  it.effect("restart brings the service back when activation fails", () =>
    Effect.gen(function* () {
      const { service, commands, control } = yield* makeHarness();
      yield* service.install();
      commands.length = 0;
      control.failCommand = "systemctl --user daemon-reload";

      const error = yield* service.restart.pipe(Effect.flip);
      expect(error._tag).toBe("BootServiceCommandError");
      expect(
        commands.filter(
          (command) => command.startsWith("systemctl ") && !command.includes("show-environment"),
        ),
      ).toEqual([
        "systemctl --user stop studio.service",
        "systemctl --user daemon-reload",
        "systemctl --user restart studio.service",
      ]);
    }),
  );

  it.effect("restarts an installed service when repair fails", () =>
    Effect.gen(function* () {
      const { service, commands, control } = yield* makeHarness();
      yield* service.install();
      commands.length = 0;
      control.failCommand = "systemctl --user daemon-reload";

      const error = yield* service.install().pipe(Effect.flip);
      expect(error._tag).toBe("BootServiceCommandError");
      expect(
        commands.filter(
          (command) => command.startsWith("systemctl ") && !command.includes("show-environment"),
        ),
      ).toEqual([
        "systemctl --user stop studio.service",
        "systemctl --user daemon-reload",
        "systemctl --user restart studio.service",
      ]);
    }),
  );

  it.effect("restarts without overwriting a pending remote update", () =>
    Effect.gen(function* () {
      const { service, fs, statePath, commands } = yield* makeHarness();
      yield* service.install();
      const pendingState = JSON.stringify({
        protocol: SERVICE_LAUNCHER_PROTOCOL - 1,
        activeVersion: "1.2.3",
        update: {
          id: "remote-update",
          fromVersion: "1.2.3",
          targetVersion: "1.2.4",
          status: "pending",
        },
      });
      yield* fs.writeFileString(statePath, pendingState);
      for (const allowDowngrade of [false, true]) {
        commands.length = 0;

        expect((yield* service.install({ allowDowngrade }).pipe(Effect.flip))._tag).toBe(
          "BootServiceUpdatePendingError",
        );
        expect(serviceStateHasPendingUpdate(yield* fs.readFileString(statePath))).toBe(true);
        expect(
          commands.filter(
            (command) => command.startsWith("systemctl ") && !command.includes("show-environment"),
          ),
        ).toEqual([
          "systemctl --user stop studio.service",
          "systemctl --user restart studio.service",
        ]);
      }
    }),
  );

  it.effect(
    "rechecks the restart lease before stop and leaves the service unchanged on refusal",
    () =>
      Effect.gen(function* () {
        const { service, fs, statePath, commands } = yield* makeHarness();
        const plan = yield* service.install();
        const state = yield* fs.readFileString(statePath);
        const unit = yield* fs.readFileString(plan.unitPath);
        commands.length = 0;
        const error = yield* service
          .install({
            beforeStop: Effect.fail(
              new BootService.BootServiceRestartRefusedError({ reason: "expired lease" }),
            ),
          })
          .pipe(Effect.flip);
        expect(error._tag).toBe("BootServiceRestartRefusedError");
        expect(error.message).toContain("was not restarted");
        expect(commands.some((command) => /systemctl --user (stop|restart)/.test(command))).toBe(
          false,
        );
        expect(yield* fs.readFileString(statePath)).toBe(state);
        expect(yield* fs.readFileString(plan.unitPath)).toBe(unit);

        commands.length = 0;
        yield* service.install({
          beforeStop: Effect.sync(() => {
            commands.push("lease-confirmed");
          }),
        });
        const stop = commands.indexOf("systemctl --user stop studio.service");
        expect(stop).toBeGreaterThan(0);
        expect(commands[stop - 1]).toBe("lease-confirmed");
      }),
  );

  it.effect("installs, reports current state, and uninstalls on Windows", () =>
    Effect.gen(function* () {
      const { service, fs, statePath, commands, timeouts, runtime, control, windowsPrograms } =
        yield* makeHarness("win32");
      const path = yield* Path.Path;
      const plan = yield* service.install();
      const directory = path.dirname(plan.unitPath);
      const scriptPath = path.join(directory, "studio-service.cmd");
      const taskName = "SpecWithCode Service - dev";

      expect(
        plan.unitPath.endsWith(path.join("AppData", "Local", "SpecWithCode", "studio-service.xml")),
      ).toBe(true);
      const task = yield* fs.readFileString(plan.unitPath);
      expect(task).toContain("<UserId>WORKSTATION\\dev</UserId>");
      expect(task).toContain(`System32\\cmd.exe" /d /c "${scriptPath}"`);
      const script = yield* fs.readFileString(scriptPath);
      expect(script).toContain(
        `"${runtime.entryPath}" "__service-launcher" >>"${plan.logPath}" 2>&1`,
      );
      expect(BootService.bootServiceBaseDirOf(script)).toBe(plan.baseDir);
      expect(parseServiceState(yield* fs.readFileString(statePath))).toMatchObject({
        activeVersion: "1.2.3",
      });
      // A bare name would be looked up in the current folder first.
      expect(
        windowsPrograms.filter((program) => !program.endsWith("specweave-studio.exe")),
      ).toEqual(windowsPrograms.filter((program) => WINDOWS_SYSTEM_TOOL.test(program)));
      expect(windowsPrograms.some((program) => WINDOWS_SYSTEM_TOOL.test(program))).toBe(true);
      // Nothing was installed before, so nothing is stopped first.
      expect(commands.filter((command) => !command.includes("--version"))).toEqual([
        `powershell.exe $ErrorActionPreference = 'Stop'\n$xml = [System.IO.File]::ReadAllText('${plan.unitPath}')\nRegister-ScheduledTask -TaskName '${taskName}' -Xml $xml -Force | Out-Null`,
        `schtasks.exe /Run /TN ${taskName}`,
      ]);

      expect(yield* service.status).toMatchObject({
        current: true,
        installedVersion: "1.2.3",
        installedBaseDir: plan.baseDir,
        problems: [],
      });
      control.taskState = "Ready";
      expect(yield* service.status).toMatchObject({
        current: false,
        problems: ["service-stopped"],
      });
      control.taskState = "Disabled";
      expect((yield* service.status).problems).toEqual(["service-disabled", "service-stopped"]);
      control.taskState = undefined;
      expect((yield* service.status).problems).toEqual(["service-disabled", "service-stopped"]);
      control.taskState = "Running";

      // A changed launcher script is a repair, like a changed unit.
      yield* fs.writeFileString(scriptPath, "@echo off\r\n");
      expect((yield* service.status).current).toBe(false);
      yield* service.install();
      expect((yield* service.status).current).toBe(true);

      commands.length = 0;
      expect(yield* service.uninstall).toBe(true);
      expect(yield* fs.exists(scriptPath)).toBe(false);
      expect((yield* service.status).installed).toBe(false);
      expect(commands[0]).toBe(`schtasks.exe /Delete /TN ${taskName} /F`);
      expect(commands[1]).toContain("System32\\taskkill.exe' /F /T /PID");
      expect(commands.some((command) => command.startsWith("systemctl "))).toBe(false);
      expect(timeouts.get(commands[1]!)).toEqual(Duration.seconds(120));
    }),
  );

  it.effect("stops the whole launcher tree before replacing the Windows task", () =>
    Effect.gen(function* () {
      const { service, commands } = yield* makeHarness("win32");
      const path = yield* Path.Path;
      const plan = yield* service.install();
      commands.length = 0;

      expect(yield* service.restart).toBe(true);
      const taskName = "SpecWithCode Service - dev";
      expect(commands[0]).toBe(`schtasks.exe /Change /TN ${taskName} /DISABLE`);
      // Only launchers that run from this home's pinned runtimes are ended.
      const versionsDir = path.join(plan.baseDir, "runtime", "versions");
      expect(commands[1]).toContain(`$root = '${versionsDir}\\'`);
      expect(commands[1]).toContain("-like '*__service-launcher*'");
      expect(commands[1]).toContain("System32\\taskkill.exe' /F /T /PID $_.ProcessId");
      expect(commands[1]).toContain(`System32\\schtasks.exe' /End /TN '${taskName}'`);
      expect(commands[2]).toContain("Register-ScheduledTask");
      expect(commands[3]).toBe(`schtasks.exe /Run /TN ${taskName}`);
    }),
  );

  it.effect("re-enables and starts the Windows task when repair fails", () =>
    Effect.gen(function* () {
      const { service, commands, control } = yield* makeHarness("win32");
      const plan = yield* service.install();
      const taskName = "SpecWithCode Service - dev";
      control.failCommand = `powershell.exe $ErrorActionPreference = 'Stop'\n$xml = [System.IO.File]::ReadAllText('${plan.unitPath}')\nRegister-ScheduledTask -TaskName '${taskName}' -Xml $xml -Force | Out-Null`;
      commands.length = 0;

      const error = yield* service.install().pipe(Effect.flip);

      expect(error._tag).toBe("BootServiceCommandError");
      expect(commands.filter((command) => command.startsWith("schtasks.exe "))).toEqual([
        `schtasks.exe /Change /TN ${taskName} /DISABLE`,
        `schtasks.exe /Change /TN ${taskName} /ENABLE`,
        `schtasks.exe /Run /TN ${taskName}`,
      ]);
    }),
  );

  it.effect("is unsupported on Windows without a user name", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "studio-boot-service-test-" });
      const service = yield* BootService.make({
        baseDir: `${home}/.specweave-studio`,
        logsDir: `${home}/.specweave-studio/userdata/logs`,
        cliVersion: "1.2.3",
        host: { execPath: "C:/specweave-studio.exe" },
        npmPackage: null,
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(
              ProcessRunner.ProcessRunner,
              ProcessRunner.ProcessRunner.of({
                run: () => Effect.die("no command expected"),
              }),
            ),
            Layer.succeed(HostProcessPlatform, "win32"),
            Layer.succeed(HostProcessUserId, undefined),
            Layer.succeed(HostProcessExecutablePath, "C:/specweave-studio.exe"),
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make(() => Effect.die("no download")),
            ),
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: { USERPROFILE: home } })),
          ),
        ),
      );
      expect((yield* service.status).supported).toBe(false);
      expect((yield* service.install().pipe(Effect.flip))._tag).toBe("BootServiceUnsupportedError");
    }),
  );

  it.effect("installs, reports current state, and uninstalls on macOS", () =>
    Effect.gen(function* () {
      const { service, fs, statePath, commands, timeouts, runtime } = yield* makeHarness("darwin");
      const path = yield* Path.Path;
      const plan = yield* service.install();

      expect(
        plan.unitPath.endsWith(
          path.join("Library", "LaunchAgents", "com.specweave.studio.service.plist"),
        ),
      ).toBe(true);
      expect(yield* fs.readFileString(plan.unitPath)).toContain(
        `    <key>PATH</key>\n    <string>${macInstallerPath}:/usr/local/bin:/usr/sbin:/sbin</string>`,
      );
      expect(parseServiceState(yield* fs.readFileString(statePath))).toEqual({
        protocol: SERVICE_LAUNCHER_PROTOCOL,
        activeVersion: "1.2.3",
      });
      expect(yield* fs.readFileString(plan.unitPath)).toContain(
        `    <string>${runtime.entryPath}</string>\n    <string>__service-launcher</string>`,
      );
      expect(yield* service.status).toMatchObject({
        current: true,
        installedVersion: "1.2.3",
      });
      expect(yield* service.uninstall).toBe(true);
      expect((yield* service.status).installed).toBe(false);
      expect(commands.some((command) => command.startsWith("systemctl "))).toBe(false);
      // A bootout can block up to the plist's 90s ExitTimeOut; the runner's
      // 60s default would cancel it and let bootstrap race a loaded job.
      expect(timeouts.get("launchctl bootout --wait gui/501/com.specweave.studio.service")).toEqual(
        Duration.seconds(120),
      );
    }),
  );

  it.effect("restarts the launch agent when repair fails", () =>
    Effect.gen(function* () {
      const { service, commands, control } = yield* makeHarness("darwin");
      yield* service.install();
      const plistPath = (yield* service.status).unitPath;
      commands.length = 0;
      control.failCommand = `launchctl bootstrap gui/501 ${plistPath}`;

      const error = yield* service.install().pipe(Effect.flip);
      expect(error._tag).toBe("BootServiceCommandError");
      expect(commands.filter((command) => command.startsWith("launchctl "))).toEqual([
        "launchctl bootout --wait gui/501/com.specweave.studio.service",
        "launchctl enable gui/501/com.specweave.studio.service",
        `launchctl bootstrap gui/501 ${plistPath}`,
        `launchctl bootstrap gui/501 ${plistPath}`,
      ]);
    }),
  );

  it.effect("reconstructs a launch agent search path when the installer has no PATH", () =>
    Effect.gen(function* () {
      const { service, fs } = yield* makeHarness("darwin", "");
      const plan = yield* service.install();

      expect(yield* fs.readFileString(plan.unitPath)).toContain(
        "    <key>PATH</key>\n    <string>/usr/bin:/opt/homebrew/bin:/usr/local/bin:/bin:/usr/sbin:/sbin</string>",
      );
      expect((yield* service.status).current).toBe(true);
    }),
  );

  it.effect("adds missing provider directories to a minimal installer PATH", () =>
    Effect.gen(function* () {
      const { service, fs } = yield* makeHarness("darwin", "/usr/bin:/bin");
      const plan = yield* service.install();

      expect(yield* fs.readFileString(plan.unitPath)).toContain(
        "    <key>PATH</key>\n    <string>/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin:/usr/sbin:/sbin</string>",
      );
      expect((yield* service.status).current).toBe(true);
    }),
  );

  it.effect("keeps an installed launch agent current when the process PATH changes", () =>
    Effect.gen(function* () {
      const { service, makeService } = yield* makeHarness("darwin");
      yield* service.install();

      const restartedService = yield* makeService("/usr/local/bin:/usr/bin:/bin");
      expect((yield* restartedService.status).current).toBe(true);
    }),
  );

  it.effect("drops PATH directories that cannot be represented in a launch agent plist", () =>
    Effect.gen(function* () {
      const { service, fs } = yield* makeHarness(
        "darwin",
        "/opt/homebrew/bin:/Users/dev/\u0001invalid:/usr/bin",
      );
      const plan = yield* service.install();
      const plist = yield* fs.readFileString(plan.unitPath);

      expect(plist).toContain(
        "    <key>PATH</key>\n    <string>/opt/homebrew/bin:/usr/bin:/usr/local/bin:/bin:/usr/sbin:/sbin</string>",
      );
      expect(plist).not.toContain("\u0001");
      expect((yield* service.status).current).toBe(true);
    }),
  );

  it.effect("ignores a bootout for an agent that is not loaded", () =>
    Effect.gen(function* () {
      const { service, control } = yield* makeHarness("darwin");
      yield* service.install();
      control.failCommand = "launchctl bootout --wait gui/501/com.specweave.studio.service";

      yield* service.install();
      expect((yield* service.status).current).toBe(true);
    }),
  );

  it.effect("restarts without overwriting a pending remote update on macOS", () =>
    Effect.gen(function* () {
      const { service, fs, statePath, commands } = yield* makeHarness("darwin");
      yield* service.install();
      const plistPath = (yield* service.status).unitPath;
      const pendingState = JSON.stringify({
        protocol: SERVICE_LAUNCHER_PROTOCOL - 1,
        activeVersion: "1.2.3",
        update: {
          id: "remote-update",
          fromVersion: "1.2.3",
          targetVersion: "1.2.4",
          status: "pending",
        },
      });
      yield* fs.writeFileString(statePath, pendingState);
      for (const allowDowngrade of [false, true]) {
        commands.length = 0;

        expect((yield* service.install({ allowDowngrade }).pipe(Effect.flip))._tag).toBe(
          "BootServiceUpdatePendingError",
        );
        expect(serviceStateHasPendingUpdate(yield* fs.readFileString(statePath))).toBe(true);
        expect(commands.filter((command) => command.startsWith("launchctl "))).toEqual([
          "launchctl bootout --wait gui/501/com.specweave.studio.service",
          `launchctl bootstrap gui/501 ${plistPath}`,
        ]);
      }
    }),
  );
});

it.layer(NodeServices.layer)("boot service install from the npm package", (it) => {
  // Runs the generated POSIX shell launcher for real; Windows never pins the npm package.
  it.effect.skipIf(process.platform === "win32")(
    "pins the installed npm package on macOS and downloads nothing (specwithcode@1.0.43 regression)",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "studio-boot-service-npm-" });
        const baseDir = path.join(home, ".specwithcode");
        // What `npm i -g specwithcode` leaves on disk, reduced to what the service needs.
        const npmDir = path.join(home, "npm", "lib", "node_modules", "specwithcode");
        yield* fs.makeDirectory(path.join(npmDir, "node_modules", "dep"), { recursive: true });
        yield* fs.writeFileString(
          path.join(npmDir, "bin.mjs"),
          "console.log(`${process.env.STUDIO_CLI_NAME} v1.2.3`);\n",
        );
        yield* fs.writeFileString(path.join(npmDir, "node_modules", "dep", "index.js"), "");
        const commands: string[] = [];
        const requests: string[] = [];
        const runner = ProcessRunner.ProcessRunner.of({
          run: (input) =>
            Effect.gen(function* () {
              commands.push(`${input.command} ${input.args.join(" ")}`);
              // Run the generated launcher for real; launchctl stays a fake.
              const stdout =
                input.command === "launchctl"
                  ? ""
                  : yield* Effect.promise(async () => {
                      const { execFileSync } = await import("node:child_process");
                      return execFileSync(input.command, [...input.args], { encoding: "utf8" });
                    });
              return {
                stdout,
                stderr: "",
                code: ChildProcessSpawner.ExitCode(0),
                timedOut: false,
                stdoutTruncated: false,
                stderrTruncated: false,
                stdoutInvalidUtf8: false,
                stderrInvalidUtf8: false,
              };
            }),
        });
        const service = yield* BootService.make({
          baseDir,
          logsDir: path.join(baseDir, "userdata", "logs"),
          cliVersion: "1.2.3",
          host: { execPath: process.execPath },
          npmPackage: { dir: npmDir, version: "1.2.3" },
        }).pipe(
          Effect.provideService(ProcessRunner.ProcessRunner, runner),
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(HostProcessPlatform, "darwin"),
              Layer.succeed(HostProcessArchitecture, "arm64"),
              Layer.succeed(HostProcessUserId, 501),
              Layer.succeed(HostProcessExecutablePath, process.execPath),
              // 1.0.43 fetched updates.studio.invalid here; this install must not download a release.
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make((request) => {
                  requests.push(request.url);
                  return Effect.die("no release download expected");
                }),
              ),
              ConfigProvider.layer(
                ConfigProvider.fromEnv({ env: { HOME: home, PATH: "/usr/bin" } }),
              ),
            ),
          ),
        );

        const plan = yield* service.install();

        const runtime = pinnedRuntimePaths(path, baseDir, "1.2.3", "darwin");
        expect(requests).toEqual([]);
        expect(plan.program).toEqual([runtime.entryPath, "__service-launcher"]);
        const plist = yield* fs.readFileString(plan.unitPath);
        expect(plist).toContain(`<string>${runtime.entryPath}</string>`);
        expect(yield* fs.readFileString(runtime.sentinelPath)).toBe("1.2.3\n");
        expect(
          yield* fs.exists(path.join(runtime.versionDir, "node_modules", "dep", "index.js")),
        ).toBe(true);
        expect(commands).toContain(`launchctl bootstrap gui/501 ${plan.unitPath}`);
        // The pinned copy keeps working after npm replaces or removes the package.
        yield* fs.remove(npmDir, { recursive: true });
        const output = yield* Effect.promise(async () => {
          const { execFileSync } = await import("node:child_process");
          return execFileSync(runtime.entryPath, ["--version"], { encoding: "utf8" });
        });
        expect(output.trim()).toBe("specweave-studio v1.2.3");
        expect((yield* service.status).current).toBe(true);
      }),
  );

  it.effect("ignores an npm package of another version and falls back to the release", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "studio-boot-service-npm-old-" });
      const requests: string[] = [];
      const service = yield* BootService.make({
        baseDir: path.join(home, ".specwithcode"),
        logsDir: path.join(home, ".specwithcode", "userdata", "logs"),
        cliVersion: "1.2.4",
        npmPackage: { dir: path.join(home, "npm"), version: "1.2.3" },
      }).pipe(
        Effect.provideService(
          ProcessRunner.ProcessRunner,
          ProcessRunner.ProcessRunner.of({ run: () => Effect.die("no command expected") }),
        ),
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(HostProcessPlatform, "darwin"),
            Layer.succeed(HostProcessArchitecture, "arm64"),
            Layer.succeed(HostProcessUserId, 501),
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make((request) => {
                requests.push(request.url);
                return Effect.succeed(
                  HttpClientResponse.fromWeb(request, new Response("", { status: 404 })),
                );
              }),
            ),
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: { HOME: home } })),
          ),
        ),
      );

      const error = yield* service.install().pipe(Effect.flip);

      expect(error.message).toContain("downloading the specweave-studio release checksums");
      expect(requests).toEqual([
        "https://github.com/anton-abyzov/persi/releases/download/v1.2.4/SHA256SUMS",
      ]);
    }),
  );
  it.effect("pins the release executable on Windows, never the npm package's shell launcher", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "studio-boot-service-npm-win-" });
      const npmDir = path.join(home, "npm");
      yield* fs.makeDirectory(npmDir, { recursive: true });
      yield* fs.writeFileString(path.join(npmDir, "bin.mjs"), "");
      const requests: string[] = [];
      const service = yield* BootService.make({
        baseDir: path.join(home, ".specwithcode"),
        logsDir: path.join(home, ".specwithcode", "userdata", "logs"),
        cliVersion: "1.2.3",
        npmPackage: { dir: npmDir, version: "1.2.3" },
      }).pipe(
        Effect.provideService(
          ProcessRunner.ProcessRunner,
          ProcessRunner.ProcessRunner.of({ run: () => Effect.die("no command expected") }),
        ),
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(HostProcessPlatform, "win32"),
            Layer.succeed(HostProcessArchitecture, "x64"),
            Layer.succeed(HostProcessUserId, undefined),
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make((request) => {
                requests.push(request.url);
                return Effect.succeed(
                  HttpClientResponse.fromWeb(request, new Response("", { status: 404 })),
                );
              }),
            ),
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: { USERPROFILE: home, USERNAME: "dev", USERDOMAIN: "WORKSTATION" },
              }),
            ),
          ),
        ),
      );

      const error = yield* service.install().pipe(Effect.flip);

      expect(error.message).toContain("downloading the specweave-studio release checksums");
      expect(requests).toEqual([
        "https://github.com/anton-abyzov/persi/releases/download/v1.2.3/SHA256SUMS",
      ]);
    }),
  );
  it.effect("does not pin from the pinned copy the CLI itself runs from", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "studio-boot-service-npm-pin-" });
      const baseDir = path.join(home, ".specwithcode");
      // installFromLocalBundle copied the npm manifest, so the pin looks like the npm package.
      const runtime = pinnedRuntimePaths(path, baseDir, "1.2.3", "darwin");
      yield* fs.makeDirectory(runtime.versionDir, { recursive: true });
      yield* fs.writeFileString(path.join(runtime.versionDir, "bin.mjs"), "");
      const requests: string[] = [];
      const service = yield* BootService.make({
        baseDir,
        logsDir: path.join(baseDir, "userdata", "logs"),
        cliVersion: "1.2.3",
        npmPackage: { dir: runtime.versionDir, version: "1.2.3" },
      }).pipe(
        Effect.provideService(
          ProcessRunner.ProcessRunner,
          ProcessRunner.ProcessRunner.of({ run: () => Effect.die("no command expected") }),
        ),
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(HostProcessPlatform, "darwin"),
            Layer.succeed(HostProcessArchitecture, "arm64"),
            Layer.succeed(HostProcessUserId, 501),
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make((request) => {
                requests.push(request.url);
                return Effect.succeed(
                  HttpClientResponse.fromWeb(request, new Response("", { status: 404 })),
                );
              }),
            ),
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: { HOME: home } })),
          ),
        ),
      );

      const error = yield* service.install().pipe(Effect.flip);

      // The pin is treated as the install target and the release is fetched instead.
      expect(error.message).toContain("downloading the specweave-studio release checksums");
      expect(requests).toEqual([
        "https://github.com/anton-abyzov/persi/releases/download/v1.2.3/SHA256SUMS",
      ]);
    }),
  );
});
