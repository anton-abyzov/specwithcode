import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { parseStudioProjectFile, StudioProjectFileFromJson } from "./studioProjectFile.ts";

const decodeJson = Schema.decodeUnknownSync(StudioProjectFileFromJson);

describe("StudioProjectFileFromJson", () => {
  it("decodes lenient JSONC with comments and trailing commas", () => {
    const decoded = decodeJson(`{
      // team scripts
      "iconPath": "assets/logo.svg",
      "scripts": [
        { "name": "Dev", "command": "pnpm dev", },
      ],
    }`);

    expect(decoded.iconPath).toBe("assets/logo.svg");
    expect(decoded.scripts?.[0]).toEqual({ name: "Dev", command: "pnpm dev" });
  });
});

describe("parseStudioProjectFile", () => {
  it("returns the decoded file for valid contents", () => {
    expect(parseStudioProjectFile('{ "defaultThreadEnvMode": "worktree" }')).toEqual({
      defaultThreadEnvMode: "worktree",
    });
  });

  it("returns null for malformed or invalid contents", () => {
    expect(parseStudioProjectFile("{ not json")).toBeNull();
    expect(parseStudioProjectFile('{ "defaultThreadEnvMode": "spaceship" }')).toBeNull();
  });
});
