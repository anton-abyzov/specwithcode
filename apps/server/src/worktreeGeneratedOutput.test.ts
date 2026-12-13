import * as NodeServices from "@effect/platform-node/NodeServices";
import * as EffectVitest from "@effect/vitest";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  generatedOutputDir,
  generatedOutputHoldsMedia,
  isGeneratedInfoPlist,
} from "./worktreeGeneratedOutput.ts";
import { classifyIgnored, isRebuildableBuildOutputDir } from "./worktreeCleanupWalks.ts";

/** A temporary member folder with the given files, and what classifyIgnored says of `entries`. */
const classify = (
  files: ReadonlyArray<string>,
  entries: ReadonlyArray<string>,
  buildMaxEntries?: number,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "worktree-generated-" });
      for (const file of files) {
        yield* fs.makeDirectory(path.dirname(path.join(root, file)), { recursive: true });
        yield* fs.writeFileString(path.join(root, file), "x");
      }
      return yield* Effect.promise(() => classifyIgnored(root, entries, buildMaxEntries));
    }),
  ).pipe(Effect.provide(NodeServices.layer));

describe("generated output names", () => {
  it("matches regenerable folders and nothing protected", () => {
    for (const [entry, kind] of [
      ["DerivedData/", "opaque"],
      ["ios/DerivedData/", "opaque"],
      [".gradle/", "checked"],
      ["android/.gradle/", "checked"],
      ["App.xcodeproj/", "checked"],
      ["ios/Generated/", "checked"],
      ["apps/web/.next/", "checked"],
      [".turbo/", "checked"],
      [".vite/", "checked"],
      [".cache/", "checked"],
      ["build/", "checked"],
      ["apps/web/build/", "checked"],
    ] as const)
      expect(generatedOutputDir(entry), entry).toBe(kind);
    for (const entry of [
      "build",
      "builds/",
      "generated/",
      "reports/build/",
      ".specweave/build/",
      ".artifacts/DerivedData/",
      ".env/build/",
      "a\\build/",
      "../build/",
      "src/",
    ])
      expect(generatedOutputDir(entry), entry).toBe(null);
    // The orphan sweep's allowlist stays as narrow as it was.
    expect(isRebuildableBuildOutputDir("build/")).toBe(false);
    expect(isRebuildableBuildOutputDir("DerivedData/")).toBe(false);
  });

  it("finds media and test results outside subtrees a build fills by itself", () => {
    expect(generatedOutputHoldsMedia("build/", "evidence.png", false)).toBe(true);
    expect(generatedOutputHoldsMedia("build/", "runs/demo.mp4", false)).toBe(true);
    expect(generatedOutputHoldsMedia("build/", "Run.xcresult", true)).toBe(true);
    expect(generatedOutputHoldsMedia("build/", "Logs/Test/Run.xcresult", true)).toBe(true);
    expect(generatedOutputHoldsMedia("build/", "Release/App.o", false)).toBe(false);
    expect(generatedOutputHoldsMedia("build/", "DerivedData/App/Assets/icon.png", false)).toBe(
      false,
    );
    expect(generatedOutputHoldsMedia("build/", "DerivedData/Logs/Test/Run.xcresult", true)).toBe(
      false,
    );
    // xcodebuild -derivedDataPath build, Android app/build and Next.js output.
    for (const [folder, relative] of [
      ["build/", "Build/Products/Debug-iphonesimulator/App.app/AppIcon60x60@2x.png"],
      ["build/", "Build/Intermediates.noindex/App.build/icon.png"],
      ["Generated/", "Preview.app/icon.png"],
      ["app/build/", "intermediates/merged_res/debug/drawable/logo.png"],
      ["app/build/", "generated/res/pngs/debug/drawable/logo.png"],
      ["apps/web/.next/", "static/media/hero.4f2a.png"],
    ] as const)
      expect(generatedOutputHoldsMedia(folder, relative, false), relative).toBe(false);
    // The same names elsewhere still count as evidence.
    expect(generatedOutputHoldsMedia(".cache/", "intermediates/shot.png", false)).toBe(true);
    expect(generatedOutputHoldsMedia("apps/web/.next/", "media/shot.png", false)).toBe(true);
  });

  it("allows an Info.plist only beside a generated project", () => {
    const ignored = ["ios/App.xcodeproj/", "ios/App/Info.plist"];
    expect(isGeneratedInfoPlist("ios/App/Info.plist", ignored)).toBe(true);
    expect(isGeneratedInfoPlist("ios/Info.plist", ignored)).toBe(true);
    expect(isGeneratedInfoPlist("other/Info.plist", ignored)).toBe(false);
    expect(isGeneratedInfoPlist("ios/App/Secrets.plist", ignored)).toBe(false);
    expect(isGeneratedInfoPlist("Info.plist", ["Info.plist"])).toBe(false);
    // A root project allows a plist beside it or one folder down, not deeper.
    const root = ["App.xcodeproj/"];
    expect(isGeneratedInfoPlist("Info.plist", root)).toBe(true);
    expect(isGeneratedInfoPlist("App/Info.plist", root)).toBe(true);
    expect(isGeneratedInfoPlist("Config/Secrets/Info.plist", root)).toBe(false);
    expect(isGeneratedInfoPlist("ios/App/Deep/Info.plist", ignored)).toBe(false);
  });
});

describe("classifyIgnored with generated output", () => {
  const ios = [
    "DerivedData/App/Build/Products/App.app/App",
    "DerivedData/App/Index/icon.png",
    "Generated/Strings.swift",
    "App.xcodeproj/project.pbxproj",
    "Info.plist",
    "build/Release/App.o",
    "build/DerivedData/Logs/Test/Run.xcresult/Info.plist",
  ];
  const entries = ["DerivedData/", "Generated/", "App.xcodeproj/", "Info.plist", "build/"];

  EffectVitest.it.effect("lets generated iOS output go and keeps media in build/", () =>
    Effect.gen(function* () {
      expect(yield* classify(ios, entries)).toEqual({ other: [], media: [] });
      expect(yield* classify([...ios, "build/evidence.png"], entries)).toEqual({
        other: [],
        media: [],
        generatedWithMedia: ["build/"],
      });
      expect(yield* classify([...ios, "build/Run.xcresult/data.0"], entries)).toEqual({
        other: [],
        media: [],
        generatedWithMedia: ["build/"],
      });
    }),
  );

  EffectVitest.it.effect("keeps a secret, a nested repository or a walk past its limit", () =>
    Effect.gen(function* () {
      for (const extra of [
        "DerivedData/App/.env",
        "Generated/service-account-credentials.json",
        "build/keys/release.p12",
        ".gradle/checkout/.git/HEAD",
      ]) {
        const result = yield* classify([...ios, extra], [...entries, ".gradle/"]);
        expect(result.other.length, extra).toBeGreaterThan(0);
      }
      const limited = yield* classify(ios, entries, 3);
      expect(limited.other.length).toBeGreaterThan(0);
    }),
  );
});
