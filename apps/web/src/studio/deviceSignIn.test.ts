import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../lib/runtime", () => ({ runPrimaryHttp: vi.fn() }));
vi.mock("../rpc/atomRegistry", () => ({ appAtomRegistry: {} }));
vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../state/session", () => ({ readPreparedConnection: () => null }));

import {
  formatDeviceSignInCode,
  isCompleteDeviceSignInCode,
  submitDeviceSignInCode,
} from "./deviceSignIn";

describe("device sign-in helpers", () => {
  it("splits the six-character code for reading aloud", () => {
    expect(formatDeviceSignInCode("K7F3QX")).toBe("K7F-3QX");
    expect(formatDeviceSignInCode("ODD")).toBe("ODD");
  });

  it("accepts a typed code only once it has six code characters", () => {
    expect(isCompleteDeviceSignInCode("k7f-3qx")).toBe(true);
    expect(isCompleteDeviceSignInCode("K7F 3QX")).toBe(true);
    expect(isCompleteDeviceSignInCode("K7F3Q")).toBe(false);
    expect(isCompleteDeviceSignInCode("K7F3Q0")).toBe(false);
  });

  it("asks nothing of a machine that is not connected", async () => {
    await expect(submitDeviceSignInCode("env" as never, "K7F3QX", false)).rejects.toThrow(
      "This machine is not connected.",
    );
  });
});
