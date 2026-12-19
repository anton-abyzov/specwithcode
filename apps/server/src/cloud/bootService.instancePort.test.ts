import { expect, it } from "@effect/vitest";

import * as BootService from "./bootService.ts";

const plan = {
  program: [
    "/home/dev/.specweave-studio/runtime/versions/1.2.3/specweave-studio",
    "__service-launcher",
  ],
  baseDir: "/home/dev/.specweave-studio",
  logPath: "/home/dev/.specweave-studio/userdata/logs/boot-service.log",
  unitPath: "/home/dev/.config/systemd/user/studio.service",
};

it("gives the server a stored port on every service manager, and nothing without one", () => {
  const withPort = { ...plan, port: 4123 };
  expect(BootService.renderBootServiceUnit(withPort)).toContain("Environment=STUDIO_PORT=4123\n");
  expect(
    BootService.renderBootServicePlist(withPort, {
      homeDir: "/home/dev",
      environmentPath: "/usr/bin",
    }),
  ).toContain("<key>STUDIO_PORT</key>\n    <string>4123</string>");
  expect(BootService.renderBootServiceTaskScript(withPort)).toContain('set "STUDIO_PORT=4123"\r\n');

  expect(BootService.renderBootServiceUnit(plan)).not.toContain("STUDIO_PORT");
  expect(
    BootService.renderBootServicePlist(plan, { homeDir: "/home/dev", environmentPath: "/usr/bin" }),
  ).not.toContain("STUDIO_PORT");
  expect(BootService.renderBootServiceTaskScript(plan)).not.toContain("STUDIO_PORT");
});
