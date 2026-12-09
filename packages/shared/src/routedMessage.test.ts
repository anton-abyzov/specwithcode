import { describe, expect, it } from "vite-plus/test";
import { parseRoutedMessage, routedMessageText } from "./routedMessage.ts";

describe("routed messages", () => {
  const origin = {
    assistantTitle: "Persi",
    threadId: "project-coordinator:aide",
    messageId: "m:1",
  };

  it("round-trips the user's words unchanged", () => {
    const words = 'Audit EasyChamp\'s signup flow.\n\nKeep the "beta" label.';
    const parsed = parseRoutedMessage(routedMessageText(origin, words));
    expect(parsed).toEqual({ ...origin, words });
  });

  it("cannot be broken by quotes in the assistant's name", () => {
    const parsed = parseRoutedMessage(
      routedMessageText({ ...origin, assistantTitle: 'My "Persi"' }, "w"),
    );
    expect(parsed?.assistantTitle).toBe("My 'Persi'");
  });

  it("ignores text without the header, including a user quoting it mid-message", () => {
    expect(parseRoutedMessage("Just do it")).toBeNull();
    expect(parseRoutedMessage(`Look: ${routedMessageText(origin, "nested")}`)).toBeNull();
  });
});
