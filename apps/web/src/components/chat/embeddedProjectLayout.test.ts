import { describe, expect, it } from "vite-plus/test";
import { chatUsesPanelSheet } from "./embeddedProjectLayout";
describe("embedded project chat", () => {
  it("uses the actual worker width for sheets, preserving normal viewport behavior", () => {
    expect(chatUsesPanelSheet("embedded", 540, false)).toBe(true);
    expect(chatUsesPanelSheet("embedded", 1100, true)).toBe(false);
    expect(chatUsesPanelSheet("workspace", 540, false)).toBe(false);
    expect(chatUsesPanelSheet("workspace", 1100, true)).toBe(true);
  });
});
