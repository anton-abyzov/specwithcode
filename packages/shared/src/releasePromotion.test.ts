import { describe, expect, it } from "vite-plus/test";

import {
  includePrereleasesFromSettingsText,
  isHeldRelease,
  isPrereleaseBuild,
  mayTakeRelease,
  prereleaseVersionsIn,
  releaseVersionKind,
} from "./releasePromotion.ts";
import { PROMOTION_CASES } from "./releasePromotion.cases.ts";

const HELD = "<!-- release-train: hold: login loops on Windows -->\n**Held:** login loops\n\nNotes";

describe("releaseVersionKind", () => {
  it("tells plain, pre-release and developer versions apart", () => {
    expect(releaseVersionKind("1.2.6")).toBe("plain");
    expect(releaseVersionKind("1.3.0-rc.1")).toBe("prerelease");
    expect(releaseVersionKind("1.3.0-beta.2")).toBe("prerelease");
    expect(releaseVersionKind("1.3.0-nightly.20261217.1")).toBe("developer");
    expect(releaseVersionKind("1.3.0-preview.20261217.1")).toBe("developer");
    expect(releaseVersionKind("not a version")).toBeNull();
  });
});

describe("isHeldRelease", () => {
  it("reads the release train's marker only", () => {
    expect(isHeldRelease(HELD)).toBe(true);
    expect(isHeldRelease("Notes\n" + HELD)).toBe(true);
    expect(isHeldRelease("We hold this release dear")).toBe(false);
    expect(isHeldRelease(null)).toBe(false);
  });
});

describe("mayTakeRelease", () => {
  it.each(PROMOTION_CASES)("$name", (entry) => {
    const subject = {
      version: entry.version,
      draft: entry.draft,
      prerelease: entry.prerelease,
      body: entry.held ? HELD : "Notes",
    };
    expect(mayTakeRelease(subject, { includePrereleases: false })).toBe(entry.stable);
    expect(mayTakeRelease(subject, { includePrereleases: true })).toBe(entry.optedIn);
  });

  it("lets a developer build follow suffixed builds but not an unpromoted plain one", () => {
    const nightly = { includePrereleases: false, developerBuilds: true };
    expect(mayTakeRelease({ version: "1.3.0-nightly.20261217.1" }, nightly)).toBe(true);
    expect(mayTakeRelease({ version: "1.3.0-rc.1", prerelease: true }, nightly)).toBe(true);
    expect(mayTakeRelease({ version: "1.2.6", prerelease: true }, nightly)).toBe(false);
    expect(
      mayTakeRelease(
        { version: "1.2.6", prerelease: true },
        { includePrereleases: true, developerBuilds: true },
      ),
    ).toBe(true);
  });
});

describe("isPrereleaseBuild and prereleaseVersionsIn", () => {
  it("names the builds that are not promoted yet", () => {
    expect(isPrereleaseBuild({ version: "1.2.6", prerelease: true })).toBe(true);
    expect(isPrereleaseBuild({ version: "1.2.6", prerelease: false })).toBe(false);
    expect(isPrereleaseBuild({ version: "0.2.1", prerelease: true })).toBe(false);
    expect(isPrereleaseBuild({ version: "1.3.0-rc.1", prerelease: false })).toBe(true);
    expect(isPrereleaseBuild({ version: "1.3.0-nightly.20261217.1", prerelease: true })).toBe(
      false,
    );
    expect(
      prereleaseVersionsIn([
        { version: "1.2.6", prerelease: true },
        { version: "1.2.6", prerelease: true },
        { version: "1.2.5", prerelease: true, draft: true },
        { version: "1.2.4", prerelease: false },
      ]),
    ).toEqual(["1.2.6"]);
  });
});

describe("includePrereleasesFromSettingsText", () => {
  it("is on only for a literal true", () => {
    expect(includePrereleasesFromSettingsText('{"includePrereleases":true}')).toBe(true);
    expect(includePrereleasesFromSettingsText('{"includePrereleases":"true"}')).toBe(false);
    expect(includePrereleasesFromSettingsText('{"includePrereleases":1}')).toBe(false);
    expect(includePrereleasesFromSettingsText("{}")).toBe(false);
    expect(includePrereleasesFromSettingsText("{broken")).toBe(false);
    expect(includePrereleasesFromSettingsText("[true]")).toBe(false);
    expect(includePrereleasesFromSettingsText(null)).toBe(false);
  });
});
