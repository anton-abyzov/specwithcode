import { describe, expect, it } from "vite-plus/test";

import { describePreviewError } from "./errorCodeMessages";

describe("describePreviewError", () => {
  it.each([
    ["ERR_NAME_NOT_RESOLVED", "DNS address could not be found"],
    ["ERR_CONNECTION_REFUSED", "Connection refused"],
  ])("maps %s to a friendly message", (code, message) => {
    expect(describePreviewError(code)).toBe(message);
  });

  it.each(["ERR_UNKNOWN_ERROR"])("preserves the unknown description %s", (description) => {
    expect(describePreviewError(description)).toBe(description);
  });

  it("uses a fallback for an empty description", () => {
    expect(describePreviewError("")).toBe("Network error");
  });
});
