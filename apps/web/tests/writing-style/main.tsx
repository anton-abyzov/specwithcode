// Settings > Persi > Writing style (increment 1903) on invented data: the page
// with the switch off and nothing learned, and the page with an email and a
// chat style learned. Query:
//   ?scene=empty|learned&theme=light|dark
// verify.mjs asserts the text and screenshots each scene. Every example below
// is made up for the fixture; none is real mail.
import type { WritingStyleStatus } from "@specweave-studio/contracts";
import { createRoot } from "react-dom/client";

import { WritingStyleView } from "../../src/components/settings/WritingStyleSettings";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
// The app paints html and body in its chrome color, which headless Chromium kept at the light
// value here; inline styles make both follow the theme's page canvas.
for (const element of [document.documentElement, document.body]) {
  element.style.background = "var(--background)";
}
const scene = params.get("scene") ?? "learned";

const EMPTY: WritingStyleStatus = {
  enabled: false,
  sources: { gmail: true, slack: true },
  learnedAt: null,
  registers: [],
  outcomes: [],
};

const LEARNED: WritingStyleStatus = {
  enabled: true,
  sources: { gmail: true, slack: true },
  learnedAt: "2026-12-16T15:30:00.000Z",
  registers: [
    {
      register: "email",
      source: "gmail",
      sourceLabel: "robin@example.test",
      sourceKey: "account-1",
      sampleCount: 42,
      from: "2026-09-02",
      to: "2026-12-15",
      guide:
        'Emails are short: about 48 words, 3 sentences of 14 words. Opens with "Hi [name]," in 70% of messages and no greeting in 25%. Signs off with "Thanks," in 55% and just the first name in 30%. Uses contractions often. Exclamation marks in 1 of 10 messages. No emoji. Bullets only for lists of three or more.',
      guideEdited: true,
      examples: [
        {
          id: "e1",
          text: "Hi [name],\n\nWorks for me. Let's keep Tuesday and I'll bring the draft.\n\nThanks,\n[me]",
        },
        {
          id: "e2",
          text: "Hi [name], quick one: can you send the numbers by Friday? I'd like to look before the call.",
        },
        {
          id: "e3",
          text: "Thanks for the notes. I've moved the review to next week so we have time to fix the tests.",
        },
      ],
    },
    {
      register: "chat",
      source: "slack",
      sourceLabel: "Northwind",
      sourceKey: "T0001",
      sampleCount: 57,
      from: "2026-10-20",
      to: "2026-12-16",
      guide:
        "Chat messages are very short: about 12 words. Starts lowercase in 60% of messages. No greeting. Asks a question in 1 of 3 messages. Uses an emoji in 1 of 8 messages. Never signs off.",
      guideEdited: false,
      examples: [
        { id: "c1", text: "looks good, merging after lunch" },
        { id: "c2", text: "can someone check the staging build? it hangs on step 3" },
      ],
    },
  ],
  outcomes: [
    { source: "gmail", used: 42, skipped: null },
    { source: "slack", used: 57, skipped: null },
  ],
};

const learned = scene === "learned";
const noop = () => {};

createRoot(document.getElementById("root")!).render(
  <div className="mx-auto max-w-3xl px-4 py-6">
    <WritingStyleView
      status={learned ? LEARNED : EMPTY}
      enabled={learned}
      sources={{ gmail: true, slack: true }}
      canWrite
      connected={learned ? { gmail: true, slack: true } : { gmail: false, slack: true }}
      busy={null}
      error={null}
      loadError={null}
      onEnabledChange={noop}
      onSourceChange={noop}
      onLearn={noop}
      onSaveGuide={noop}
      onRemoveExample={noop}
      onDelete={noop}
      renderLink={(to, children) => (
        <a className="underline underline-offset-2" href={to}>
          {children}
        </a>
      )}
    />
  </div>,
);
