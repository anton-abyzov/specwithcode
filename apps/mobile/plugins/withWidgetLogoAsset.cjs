"use strict";

// Ships the Persi mark to the Live Activity / widget extension.
//
// expo-widgets generates ExpoWidgetsTarget without a Resources build phase and
// has no asset support, so this plugin (a) writes two SVG image sets into the
// generated widget asset catalog and (b) wires that catalog into the widget
// target with an actool build phase. StudioMark is the one-colour template the
// Dynamic Island tints; PersiMark is the two-tone mark with the gold planet for
// the lock-screen banner, with a light and a dark appearance. Both SVGs come from
// scripts/brand/persi-mark.mjs.
//
// ORDERING: must be listed BEFORE "expo-widgets" in the plugins array. Expo
// chains same-type mods so the last-registered runs FIRST; registering this
// plugin earlier makes its mods run AFTER expo-widgets' mods. That matters
// twice: expo-widgets' dangerous mod rmSync's ios/ExpoWidgetsTarget/ (deleting
// any catalog written before it), and its xcodeproj mod is what creates the
// widget target. Listed after expo-widgets, both steps silently no-op on a
// fresh prebuild — which is how prod build 8 shipped without the logo.

const path = require("path");
const fs = require("fs");
const { withDangerousMod, withXcodeProject } = require("expo/config-plugins");
const { addWidgetAssetCatalog } = require("./lib/addWidgetAssetCatalog.cjs");

const TARGET_NAME = "ExpoWidgetsTarget";
const CATALOG_NAME = "Assets.xcassets";
const IMAGE_SET = "StudioMark.imageset";
const SVG_NAME = "StudioMark.svg";
const BANNER_IMAGE_SET = "PersiMark.imageset";
const BANNER_LIGHT_SVG = "PersiMark-light.svg";
const BANNER_DARK_SVG = "PersiMark-dark.svg";

const CATALOG_CONTENTS = JSON.stringify({ info: { author: "expo", version: 1 } }, null, 2) + "\n";
const IMAGE_SET_CONTENTS =
  JSON.stringify(
    {
      images: [{ idiom: "universal", filename: SVG_NAME }],
      info: { author: "expo", version: 1 },
      properties: {
        "preserves-vector-representation": true,
        "template-rendering-intent": "template",
      },
    },
    null,
    2,
  ) + "\n";

const BANNER_IMAGE_SET_CONTENTS =
  JSON.stringify(
    {
      images: [
        { idiom: "universal", filename: BANNER_LIGHT_SVG },
        {
          idiom: "universal",
          filename: BANNER_DARK_SVG,
          appearances: [{ appearance: "luminosity", value: "dark" }],
        },
      ],
      info: { author: "expo", version: 1 },
      properties: {
        "preserves-vector-representation": true,
        "template-rendering-intent": "original",
      },
    },
    null,
    2,
  ) + "\n";

function withAssetFiles(config) {
  return withDangerousMod(config, [
    "ios",
    (cfg) => {
      const source = path.join(cfg.modRequest.projectRoot, "assets", "widget", SVG_NAME);
      const catalogDir = path.join(cfg.modRequest.platformProjectRoot, TARGET_NAME, CATALOG_NAME);
      const imageSetDir = path.join(catalogDir, IMAGE_SET);
      fs.mkdirSync(imageSetDir, { recursive: true });
      fs.writeFileSync(path.join(catalogDir, "Contents.json"), CATALOG_CONTENTS);
      fs.writeFileSync(path.join(imageSetDir, "Contents.json"), IMAGE_SET_CONTENTS);
      fs.copyFileSync(source, path.join(imageSetDir, SVG_NAME));
      const widgetAssets = path.join(cfg.modRequest.projectRoot, "assets", "widget");
      const bannerDir = path.join(catalogDir, BANNER_IMAGE_SET);
      fs.mkdirSync(bannerDir, { recursive: true });
      fs.writeFileSync(path.join(bannerDir, "Contents.json"), BANNER_IMAGE_SET_CONTENTS);
      for (const name of [BANNER_LIGHT_SVG, BANNER_DARK_SVG]) {
        fs.copyFileSync(path.join(widgetAssets, name), path.join(bannerDir, name));
      }
      return cfg;
    },
  ]);
}

function withAssetWiring(config) {
  return withXcodeProject(config, (cfg) => {
    addWidgetAssetCatalog(cfg.modResults, { targetName: TARGET_NAME });
    return cfg;
  });
}

module.exports = function withWidgetLogoAsset(config) {
  return withAssetWiring(withAssetFiles(config));
};
