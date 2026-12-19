// @effect-diagnostics globalDate:off -- Test fixtures format a fixed clock.
import { describe, expect, it } from "vite-plus/test";

import { frontAppAnswer, quickAnswer } from "./quickAnswers.ts";

const now = new Date(2026, 11, 17, 14, 5, 0);
const answer = (text: string) => quickAnswer(text, now);

describe("quick answers", () => {
  it("answers the time and the date from this Mac's clock", () => {
    for (const text of [
      "what time is it",
      "What's the time?",
      "Persi, what time is it now",
      "can you tell me the time",
    ])
      expect(answer(text)).toEqual({ kind: "clock", text: "It's 2:05 PM." });
    for (const text of ["what day is it today", "what's today's date", "What is the date?"])
      expect(answer(text)).toEqual({ kind: "date", text: "Today is Thursday, December 17, 2026." });
  });

  it("answers a mic check alone, and leaves a request that only starts like one (M3-12)", () => {
    for (const text of [
      "Can you hear me?",
      "can you hear me now",
      "Hey Persi, do you hear me?",
      "do you hear me",
      "is the mic working",
      "Is the microphone on?",
      "are you there",
      "Are you listening?",
    ])
      expect(answer(text), text).toEqual({ kind: "hearing", text: "Yes, I can hear you." });
    for (const text of [
      "hear me",
      "please hear me",
      "can you hear me out on this email",
      "open hear",
      "is the mic app open",
      "are you there yet with the build",
      "can you hear the video",
    ])
      expect(answer(text), text).toBeNull();
  });

  it("does arithmetic without eval", () => {
    expect(answer("what is 15% of 80")?.text).toBe("15% of 80 is 12.");
    expect(answer("what's 1284 times 37")?.text).toBe("1284 times 37 is 47,508.");
    expect(answer("what's 100 divided by 8")?.text).toBe("100 divided by 8 is 12.5.");
    expect(answer("what is the square root of 144")?.text).toBe("the square root of 144 is 12.");
    expect(answer("calculate (2 + 3) * 4")?.text).toBe("(2 + 3) * 4 is 20.");
    expect(answer("12 * 7")?.text).toBe("12 * 7 is 84.");
    expect(answer("what is 2 to the power of 10")?.kind).toBe("math");
    // Division by zero and broken expressions are not answered.
    expect(answer("what is 5 divided by 0")).toBeNull();
    expect(answer("what is 5 plus")).toBeNull();
  });

  it("converts a few units", () => {
    expect(answer("convert 10 miles to kilometers")?.text).toBe(
      "10 miles is about 16.09 kilometers.",
    );
    expect(answer("how many km is 5 miles")?.text).toBe("5 miles is about 8.05 kilometers.");
    expect(answer("what is 100 fahrenheit in celsius")?.text).toBe(
      "100 degrees Fahrenheit is about 37.78 degrees Celsius.",
    );
    expect(answer("convert 10 miles to kilograms")).toBeNull();
  });

  it("asks the caller for the front app's name", () => {
    expect(answer("what app is in front")).toEqual({ kind: "frontApp", text: "" });
    expect(answer("which app am I using?")?.kind).toBe("frontApp");
    expect(frontAppAnswer("Google Chrome")).toBe("Google Chrome is in front.");
    // A question about something inside an app, or about another time, goes to the planner.
    for (const text of [
      "which app is open in Chrome",
      "what app is this button from",
      "what time is it in Tokyo",
      "what's the date on this invoice",
      "type 2 times 3",
    ])
      expect(answer(text), text).toBeNull();
  });

  it("leaves requests that act or need the screen alone", () => {
    for (const text of [
      "what is this",
      "what does this page say about pricing",
      "what's the weather in Miami",
      "scroll down 5 times",
      "press tab 3 times",
      "open the calculator and compute 12 times 7",
      "type 15% of 80",
      "what is going on here",
      "how many tabs are open",
      "time to go to the next tab",
    ])
      expect(answer(text), text).toBeNull();
  });
});
