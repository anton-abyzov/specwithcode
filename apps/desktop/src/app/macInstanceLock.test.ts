import { describe, expect, it, vi } from "vite-plus/test";

import {
  holdsInstanceLock,
  macHandsOverAfterInstall,
  macInstanceLockTiming,
  macPrimaryBeforeReady,
} from "./macInstanceLock.ts";

const mac = (execPath: string) =>
  macInstanceLockTiming({ platform: "darwin", isPackaged: true, execPath });

describe("macInstanceLockTiming", () => {
  it("takes the lock before ready for an installed Mac app", () => {
    expect(mac("/Applications/Persi.app/Contents/MacOS/Persi")).toBe("early");
    expect(mac("/Users/me/Applications/Persi.app/Contents/MacOS/Persi")).toBe("early");
    // A copy left in Downloads is installed too: its second launch must fold as well.
    expect(mac("/Users/me/Downloads/Persi.app/Contents/MacOS/Persi")).toBe("early");
  });

  it("waits for the install step when Persi runs from the disk image or a translocated copy", () => {
    expect(mac("/Volumes/Persi/Persi.app/Contents/MacOS/Persi")).toBe("after-install");
    expect(
      mac("/private/var/folders/xy/T/AppTranslocation/ABC-123/d/Persi.app/Contents/MacOS/Persi"),
    ).toBe("after-install");
  });

  it("leaves Windows, Linux and development builds to the Clerk bridge", () => {
    const execPath = "/Applications/Persi.app/Contents/MacOS/Persi";
    expect(macInstanceLockTiming({ platform: "linux", isPackaged: true, execPath })).toBe("skip");
    expect(macInstanceLockTiming({ platform: "win32", isPackaged: true, execPath })).toBe("skip");
    expect(macInstanceLockTiming({ platform: "darwin", isPackaged: false, execPath })).toBe("skip");
    expect(mac("/usr/local/bin/node")).toBe("skip");
  });
});

describe("holdsInstanceLock", () => {
  it("asks for the lock only when this process does not hold it yet", () => {
    const requestSingleInstanceLock = vi.fn(() => true);
    expect(
      holdsInstanceLock({ hasSingleInstanceLock: () => true, requestSingleInstanceLock }),
    ).toBe(true);
    expect(requestSingleInstanceLock).not.toHaveBeenCalled();

    expect(
      holdsInstanceLock({ hasSingleInstanceLock: () => false, requestSingleInstanceLock }),
    ).toBe(true);
    expect(requestSingleInstanceLock).toHaveBeenCalledTimes(1);
  });

  it("reports a second launch when another Persi holds the lock", () => {
    expect(
      holdsInstanceLock({
        hasSingleInstanceLock: () => false,
        requestSingleInstanceLock: () => false,
      }),
    ).toBe(false);
  });
});

const lockApp = (granted: boolean) => ({
  hasSingleInstanceLock: () => false,
  requestSingleInstanceLock: vi.fn(() => granted),
});

describe("macPrimaryBeforeReady", () => {
  it("asks for the lock only for an installed Mac app", () => {
    const refused = lockApp(false);
    expect(macPrimaryBeforeReady("early", refused)).toBe(false);
    expect(macPrimaryBeforeReady("early", lockApp(true))).toBe(true);
    const untouched = lockApp(false);
    expect(macPrimaryBeforeReady("after-install", untouched)).toBe(true);
    expect(macPrimaryBeforeReady("skip", untouched)).toBe(true);
    expect(untouched.requestSingleInstanceLock).not.toHaveBeenCalled();
  });
});

describe("macHandsOverAfterInstall", () => {
  it("hands a disk-image copy over to a Persi that already holds the profile", () => {
    expect(macHandsOverAfterInstall("after-install", lockApp(false))).toBe(true);
    expect(macHandsOverAfterInstall("after-install", lockApp(true))).toBe(false);
  });

  it("does nothing for installed apps and other platforms", () => {
    const untouched = lockApp(false);
    expect(macHandsOverAfterInstall("early", untouched)).toBe(false);
    expect(macHandsOverAfterInstall("skip", untouched)).toBe(false);
    expect(untouched.requestSingleInstanceLock).not.toHaveBeenCalled();
  });
});
