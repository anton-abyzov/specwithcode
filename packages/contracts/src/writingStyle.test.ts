import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_SERVER_SETTINGS, ServerSettingsPatch } from "./settings.ts";
import {
  WRITING_STYLE_EXAMPLE_MAX_CHARS,
  WRITING_STYLE_GUIDE_MAX_CHARS,
  WRITING_STYLE_MAX_EXAMPLES,
  WritingStyleRegisterProfile,
  WritingStyleSettings,
} from "./writingStyle.ts";

const decodeSettings = Schema.decodeUnknownSync(WritingStyleSettings);
const decodePatch = Schema.decodeUnknownSync(ServerSettingsPatch);
const decodeProfile = Schema.decodeUnknownExit(WritingStyleRegisterProfile);

const profile = (overrides: Record<string, unknown> = {}) => ({
  register: "email",
  source: "gmail",
  sourceLabel: "sam@example.org",
  sourceKey: "primary",
  sampleCount: 12,
  from: "2026-01-02",
  to: "2026-03-02",
  guide: "Length: usually about 60 words.",
  guideEdited: false,
  examples: [{ id: "ex-1", text: "Hi [name], thanks." }],
  ...overrides,
});

describe("writing style contracts", () => {
  it("is off by default with both sources ticked, and settings hold no profile", () => {
    expect(decodeSettings({})).toEqual({
      enabled: false,
      sources: { gmail: true, slack: true },
    });
    expect(DEFAULT_SERVER_SETTINGS.writingStyle).toEqual({
      enabled: false,
      sources: { gmail: true, slack: true },
    });
    expect(
      decodePatch({
        writingStyle: { sources: { slack: false } },
      }),
    ).toEqual({ writingStyle: { sources: { slack: false } } });
  });

  it("refuses a stored register past the guide, example and count limits", () => {
    const decode = decodeProfile;
    expect(decode(profile())._tag).toBe("Success");
    expect(decode(profile({ guide: "x".repeat(WRITING_STYLE_GUIDE_MAX_CHARS + 1) }))._tag).toBe(
      "Failure",
    );
    expect(
      decode(
        profile({ examples: [{ id: "a", text: "x".repeat(WRITING_STYLE_EXAMPLE_MAX_CHARS + 1) }] }),
      )._tag,
    ).toBe("Failure");
    const many = Array.from({ length: WRITING_STYLE_MAX_EXAMPLES + 1 }, (_, index) => ({
      id: `ex-${index}`,
      text: "Hi.",
    }));
    expect(decode(profile({ examples: many }))._tag).toBe("Failure");
  });
});
