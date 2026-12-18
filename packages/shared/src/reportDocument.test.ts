import { describe, expect, it } from "vite-plus/test";

import {
  frontmatterProperties,
  markdownDocument,
  readableFrontmatterDate,
  isNoBlockerText,
  reportBlocker,
  reportWaitReason,
  reportDocument,
  reportSentences,
} from "./reportDocument.ts";
import { reportFrontmatter, reportSummary, reportTitle } from "./threadReport.ts";
import { parseStudioThreadHref } from "./studioThreadLinks.ts";

const WORKER_REPORT = [
  '**Outcome:** Thread rows now show the harness first, then the model. Native threads read "Claude Code · Opus 5.5".',
  "",
  "**Evidence:** commit `d7c074f0b` on local branch `feat/thread-harness-label`, not pushed. Headless screenshots are at `threads-{light,dark}.png`. `npx vp test run --project unit` on the 6 test files: 262/262 pass. The full suite has 5 failures (in `session-logic`, `coordinatorRecovery`), and the same 5 fail on clean `origin/main`; `tsc` shows the same 2 errors with and without the change.",
  "",
  "**Blockers:** none.",
].join("\n");

describe("reportDocument", () => {
  it("lays out an Outcome/Evidence/Blockers report as lead, list section and property", () => {
    const document = reportDocument(WORKER_REPORT)!;
    expect(document.lead).toBe(
      'Thread rows now show the harness first, then the model. Native threads read "Claude Code · Opus 5.5".',
    );
    expect(document.properties).toEqual([{ label: "Blockers", markdown: "None" }]);
    expect(document.sections).toHaveLength(1);
    expect(document.sections[0]!.label).toBe("Evidence");
    expect(document.sections[0]!.markdown.split("\n")).toEqual([
      "- Commit `d7c074f0b` on local branch `feat/thread-harness-label`, not pushed.",
      "- Headless screenshots are at `threads-{light,dark}.png`.",
      "- `npx vp test run --project unit` on the 6 test files: 262/262 pass.",
      "- The full suite has 5 failures (in `session-logic`, `coordinatorRecovery`), and the same 5 fail on clean `origin/main`",
      "- `tsc` shows the same 2 errors with and without the change.",
    ]);
  });

  it("keeps headings as sections, drops the title heading, and leaves lists as written", () => {
    const document = reportDocument(
      [
        "# Review cycle 2",
        "",
        "No critical findings remain.",
        "",
        "## Fixed",
        "",
        "- A",
        "- B",
      ].join("\n"),
    )!;
    expect(document.lead).toBe("No critical findings remain.");
    expect(document.properties).toEqual([]);
    expect(document.sections).toEqual([{ label: "Fixed", markdown: "- A\n- B" }]);
  });

  it("returns null for a report with no labeled parts", () => {
    expect(reportDocument("Just a long answer.\n\nWith two paragraphs.")).toBeNull();
  });

  it("does not split code fences into blocks", () => {
    const document = reportDocument(
      ["**Outcome:** done.", "", "**Log:**", "```", "a", "", "b", "```"].join("\n"),
    )!;
    expect(document.sections).toEqual([{ label: "Log", markdown: "```\na\n\nb\n```" }]);
  });
});

describe("reportDocument with frontmatter", () => {
  it("shows flat frontmatter as properties, lists as chips, and takes the title from it", () => {
    const text = [
      "---",
      "title: OG monitoring call",
      "date: 2026-10-12",
      "review_cycle: 2",
      "tags: [meeting, datadog]",
      "attendees:",
      "  - Anton",
      '  - "Olli"',
      "---",
      "",
      "# OG monitoring call",
      "",
      "Teams call about the operating model.",
      "",
      "## Covered",
      "",
      "- Why the migration paused",
    ].join("\n");
    expect(reportTitle(text, "Thread")).toBe("OG monitoring call");
    expect(reportSummary(text)).toBe("Teams call about the operating model.");
    expect(reportDocument(text)).toEqual({
      lead: "Teams call about the operating model.",
      properties: [
        { label: "Date", markdown: readableFrontmatterDate("2026-10-12") },
        { label: "Review cycle", markdown: "2" },
        { label: "Tags", markdown: "", chips: ["meeting", "datadog"] },
        { label: "Attendees", markdown: "", chips: ["Anton", "Olli"] },
      ],
      sections: [{ label: "Covered", markdown: "- Why the migration paused" }],
    });
  });

  it("leaves frontmatter it cannot show flat in the body", () => {
    const text = "---\nmeta:\n  nested: 1\n---\n\nBody.";
    expect(reportDocument(text)).toBeNull();
  });
});

describe("reportSentences", () => {
  it("does not split inside code spans, links or after abbreviations", () => {
    expect(
      reportSentences("Ran `a. B` and [x. Y](u). Fixed e.g. Foo too. Next step; Done"),
    ).toEqual(["Ran `a. B` and [x. Y](u).", "Fixed e.g. Foo too.", "Next step;", "Done"]);
  });
});

describe("reportBlocker", () => {
  it("returns the blocker a report names, as plain text", () => {
    expect(
      reportBlocker(
        "**Outcome:** built.\n\n**Blockers:** Decision needed: ship `1.0.20` today, or wait for the Windows signer?",
      ),
    ).toBe("Decision needed: ship 1.0.20 today, or wait for the Windows signer?");
    expect(reportBlocker("---\nblockers: [Apple notarization key expired]\n---\n\nBody")).toBe(
      "Apple notarization key expired",
    );
    expect(reportBlocker("## Blocked on\n\n- The staging token")).toBe("The staging token");
  });

  it("reads none, no blockers and missing parts as not blocked", () => {
    for (const text of [
      "**Blockers:** none.",
      "**Blockers:** None. The fixture was stale; I fixed it in the same commit.",
      "Blockers: n/a",
      "**Blockers:** no blockers remain.",
      "**Outcome:** done.",
      "Plain answer.",
      "**Blockers:** None — fixed in the same commit.",
      "**Blockers:** -",
      "Blocked: no.",
    ]) {
      expect(reportBlocker(text)).toBeNull();
    }
  });

  it("reads none with a time or addressee qualifier, then a note, as not blocked", () => {
    for (const text of [
      "**Blockers:** none for now. You'll be asked to approve the report-sharing design when it's ready.",
      "**Blockers:** None at this time.",
      "**Blockers:** none yet; the review is still running.",
      "**Blockers:** Nothing right now.",
      "**Blockers:** not blocked for now. You'll be asked when it's ready.",
      "**Blockers:**\n\n- None for now.\n- None yet.",
      "**Blockers:** none. Files are in the increment:\n- spec.md\n- reports/review-rounds-2-3.md",
      "**Blockers:**\n\n- None for now.\n  - CI is still running.",
      "**Blockers:** none for now. Checked steps\n1. build and\n2. tests; both passed.",
      "**Blockers:** no blockers at the moment, the build is green.",
      "Blockers: none so far",
      "**Blockers:** none currently (CI is running).",
      "**Blockers:** none for you right now. When the new deck ships, I'll ask you for two minutes.",
      "**Blockers:** none that need you. The app updates itself when a machine is idle.",
      "**Blockers:** none today; the scheduled retry is the next step.",
      "**Blockers:**\n  - None for now.\n    - CI is still running.",
      "## Blockers\n  - None for now.\n  - None yet.",
      "**Blockers:** none (CI is running). The next step is the scheduled retry.",
      "**Blockers:** none requiring Anton’s action.",
      "**Blockers:** none requiring Anton's action.",
      "**Blockers:** None requiring your action. I incorrectly described outstanding verification as a blocker.",
      "**Blockers:** none requiring your decision.",
      "**Blockers:** none requiring human action.",
      "**Blockers:** none requiring action from Anton.",
      "**Blockers:** none requiring any decision from you.",
      "**Blockers:** none in this thread. The R1 hold-or-override question is open on the M4 worker's card, not here.",
      "**Blockers:** none on your side.",
      "**Blockers:** none from you right now.",
      "**Blockers:** no blockers requiring Anton’s action.",
      "**Blockers:** no action required from you.",
      "**Blockers:** no human action needed.",
      "**Blockers:** no decision needed right now.",
      "**Blockers:** nothing needs you yet. Two steps will, once the checks pass:\n- On M5: plug the iPhone in.",
      "**Blockers:** nothing requiring Anton’s action.",
      "**Blockers:** No user action needed. Merge and live verification remain pending.",
      "**Blockers:** No user action needed. Merge and live verification remain pending. Continuous camera streaming and independent foreground control remain unsupported.",
    ]) {
      expect(reportBlocker(text), text).toBeNull();
    }
  });

  it("reads none followed by an exception as a blocker", () => {
    for (const text of [
      "**Blockers:** None except the staging token. Can you grant it?",
      "**Blockers:** none for now unless you want the Windows build too",
      "**Blockers:** Nothing until you approve the plan.",
      "**Blockers:** none other than the expired certificate",
      "**Blockers:** no blockers besides the signing key",
      "**Blockers:** none for #913. On M5, if you want to settle it: #937 needs your call.",
      "**Blockers:** none for the fix. The open question is the review requirement.",
      "**Blockers:** Unchanged. Anton needs to unlock the M5.",
      "**Blockers:** none right now, but I need your call on AC-03 before 1646 closes.",
      "**Blockers:** None; however, the release needs your approval.",
      "**Blockers:** none - except the signing key",
      "**Blockers:** none for now (except the staging token).",
      "**Blockers:** none right now (but I need your call on AC-03).",
      "**Blockers:** none (for now), but I need your approval.",
      "**Blockers:** none, yet I need your approval on AC-03.",
      "**Blockers:** None on my side. The locked-phone test still needs you to leave the phone locked.",
      "**Blockers:** None from me. Your only remaining step is to change your password.",
      "**Blockers:** Nothing found. Can you tell me which account holds the certificate?",
      "---\nblockers:\n  - none for now\n  - Approve the payment flow on M5\n---\n\nBody",
      "**Blockers:**\n\n- None for now.\n- On M5: approve the redirect URI.",
      "**Blockers:**\n\n- None for now.\n\n- On M5: approve the redirect URI.",
      "**Blockers:**\n\n1. None for now.\n\n2. On M5: approve the redirect URI.",
      "**Blockers:** Should we ship 1.1.76 without the Windows signer?\n- No (wait for the signer - recommended)\n- N/A (cancel this release)",
      "**Blockers:** On M5: approve the redirect URI before merge. Status by track:\n- None for now (iOS)\n- None yet (Windows)",
      "**Blockers:** none (for now, but I need your call on AC-03).",
      "**Blockers:** none (for now — except the staging token).",
      "**Blockers:**\n  - None for now.\n  - On M5: approve the redirect URI.",
      "## Blockers\n  - None for now.\n  - On M5: approve the redirect URI.",
      "**Blockers:**\n  - None for now.\n\n  - On M5: approve the redirect URI.",
      "**Blockers:** none (CI is running), but I need your approval on AC-03.",
      "**Blockers:** none (for you right now), but I need your call on AC-03.",
      "**Blockers:** none (remaining), except the staging token.",
      "**Blockers:** none (for you right now, but I need your call on AC-03).",
      "**Blockers:** none requiring Anton’s action, except the signing key.",
      "**Blockers:** none requiring your action right now, but I need your call on AC-03.",
      "**Blockers:** none requiring my action. You still need to approve the deploy.",
      "**Blockers:** no action needed from me. You still need to sign in.",
      "**Blockers:** no action needed from CI. Anton needs to sign in on M5.",
      "**Blockers:** none requiring action from agent. You need to approve the deploy.",
      "**Blockers:** no review needed from CI. Waiting on your sign-off.",
      "**Blockers:** no action needed from worker. Please pick Option A or B.",
      "**Blockers:**\n- None for now.\n- On M5, reconnect the Work drive for Unreal Engine testing.",
      "**Blockers:**\n- None for now.\n- Apple notarization key expired.",
      "**Blockers:**\n- None for now.\n- Connect the iPhone and unlock it.",
      "---\nblockers:\n  - none for now\n  - Apple notarization key expired\n---\n\nBody",
      "**Blockers:** none for this check. The thread stays open until Anton answers its approval card.",
      "**Blockers:** none for recording. Two decisions are still Anton's before posting.",
      "**Blockers:** none for the build. The real run needs your answer on the card.",
      "**Blockers:** None for review delivery. Cut selection remains with Anton.",
      "**Blockers:** none new yet. Still open from before: connect the iPhone.",
      "**Blockers:** no new action needed. Still waiting on your approval.",
      "**Blockers:** two decisions are yours, and neither stops current work.",
    ]) {
      expect(reportBlocker(text), text).not.toBeNull();
    }
  });

  it("identifies no-blocker text without suppressing trailing human-action blockers", () => {
    for (const text of [
      "",
      "   ",
      "none requiring Anton’s action.",
      "None requiring your action.",
      "None requiring your action. I incorrectly described outstanding verification as a blocker.",
      "none requiring your decision.",
      "none in this thread.",
      "no action required from you.",
      "nothing needs you yet.",
      "No user action needed. Merge and live verification remain pending.",
      "No user action needed. Merge and live verification remain pending. Continuous camera streaming and independent foreground control remain unsupported.",
    ]) {
      expect(isNoBlockerText(text), text).toBe(true);
    }
    for (const text of [
      "none requiring Anton’s action, except the signing key.",
      "No user action needed, except approving the Stripe live key.",
      "none requiring my action.",
      "None for now. On M5: approve the redirect URI.",
      "None for now. On M5, reconnect the Work drive for Unreal Engine testing.",
      "None for now. Apple notarization key expired.",
      "None for now. Connect the iPhone and unlock it.",
      "none for now; Apple notarization key expired",
      "No user action needed; Apple notarization key expired",
      "No user action needed. On M5, reconnect the Work drive.",
      "No user action needed. On M5: sign in to Apple Developer.",
      "No user action needed. Should we merge PR #1782?",
      "No user action needed. Waiting on your approval for the deploy.",
      "no action needed from CI. Anton needs to sign in on M5.",
      "none requiring action from agent. You need to approve the deploy.",
      "no review needed from CI. Waiting on your sign-off.",
      "two decisions are yours, and neither stops current work.",
      "On M5, reconnect the Work drive for Unreal Engine testing.",
    ]) {
      expect(isNoBlockerText(text), text).toBe(false);
    }
  });

  it("strips negated list items when returning an open multi-item blocker", () => {
    expect(
      reportBlocker(
        "**Blockers:**\n- None for now.\n- On M5, reconnect the Work drive for Unreal Engine testing.",
      ),
    ).toBe("On M5, reconnect the Work drive for Unreal Engine testing.");
    expect(reportBlocker("**Blockers:**\n- None for now.\n- Apple notarization key expired.")).toBe(
      "Apple notarization key expired.",
    );
    expect(
      reportBlocker(
        "---\nblockers:\n  - none for now\n  - Apple notarization key expired\n---\n\nBody",
      ),
    ).toBe("Apple notarization key expired");
  });

  it("reads a blocker that opens with no as a blocker", () => {
    expect(reportBlocker("**Blockers:** No access to the staging token; can you grant it?")).toBe(
      "No access to the staging token; can you grant it?",
    );
    expect(reportBlocker("**Blockers:** Nonexistent signing key. Upload it or skip signing?")).toBe(
      "Nonexistent signing key. Upload it or skip signing?",
    );
  });
});

describe("markdownDocument", () => {
  // The opening of a research report as an agent wrote it (October 19, 2026).
  const RESEARCH = [
    "---",
    "title: Project joining, folder handoff and machine pairing",
    "date: October 19, 2026",
    "source: anton-abyzov/specwithcode origin/main 8358add5d9 (read-only checkout ~/Projects/github/studio-live-activity-base)",
    "installed: M4 1.0.54, M3 1.0.53",
    "status: research and design only, nothing implemented",
    "---",
    "",
    "# Project joining, folder handoff and machine pairing",
    "",
    "**Verdict.** Build three things.",
    "",
    "## 1. The session",
    "",
    "| Field | Value |",
    "|---|---|",
    "| App | Claude desktop |",
  ].join("\n");

  it("turns frontmatter into the title and properties and keeps the body as written", () => {
    expect(markdownDocument(RESEARCH)).toEqual({
      title: "Project joining, folder handoff and machine pairing",
      properties: [
        { label: "Date", markdown: "October 19, 2026" },
        {
          label: "Source",
          markdown:
            "anton-abyzov/specwithcode origin/main 8358add5d9 (read-only checkout ~/Projects/github/studio-live-activity-base)",
        },
        { label: "Installed", markdown: "M4 1.0.54, M3 1.0.53" },
        { label: "Status", markdown: "research and design only, nothing implemented" },
      ],
      body: [
        "**Verdict.** Build three things.",
        "",
        "## 1. The session",
        "",
        "| Field | Value |",
        "|---|---|",
        "| App | Claude desktop |",
      ].join("\n"),
    });
  });

  it("names the page from its opening heading and keeps a heading that differs", () => {
    expect(markdownDocument("---\ndate: today\n---\n\n# Notes\n\nBody.")).toMatchObject({
      title: "Notes",
      body: "Body.",
    });
    expect(markdownDocument("---\ntitle: A\n---\n\n# B\n\nBody.")).toMatchObject({
      title: "A",
      properties: [],
      body: "# B\n\nBody.",
    });
  });

  it("shows frontmatter too rich for a table as YAML, never as a rule and a heading", () => {
    expect(markdownDocument("---\nmeta:\n  nested: 1\n---\n\nBody.")).toEqual({
      title: null,
      properties: [],
      body: "~~~~yaml\nmeta:\n  nested: 1\n~~~~\n\nBody.",
    });
  });

  it("leaves rules around prose as written", () => {
    for (const text of [
      "---\n\nNote: draft only\n\n---\n\n# Real\n\nText",
      "---\n\nJust an intro\n\n---",
      "---\nJust an intro\n---\n",
    ]) {
      expect(markdownDocument(text)).toEqual({ title: null, properties: [], body: text });
    }
  });

  it("leaves a file without frontmatter untouched", () => {
    const text = "# Title\n\n---\n\nBody.\n";
    expect(markdownDocument(text)).toEqual({ title: null, properties: [], body: text });
  });
});

describe("explicit dependency reports", () => {
  it.each([
    ["Now waiting on CI for #886, #198 and #890; I'll merge each once green.", "Waiting for CI"],
    ["**Blockers:** Waiting for a fresh review of #899.", "Waiting for review"],
    ["Waiting for PR #899 to merge.", "Waiting for PR merge"],
    ["Waiting for subagents to finish.", "Waiting for subagents"],
  ])("classifies %s", (text, reason) => expect(reportWaitReason(text)).toBe(reason));
  it.each([
    "Waiting for CI. Can you approve the deployment?",
    "Waiting for your review",
    "Waiting for a license",
    "CI passed. Nothing is waiting.",
    "> Waiting for CI",
    "Waiting for CI\n\nAll checks passed; completed.",
    "Waiting for CI\n\n**Blockers:** none.",
  ])("does not turn a user request or old wait into a dependency: %s", (text) =>
    expect(reportWaitReason(text)).toBeNull(),
  );
});

describe("saved report frontmatter", () => {
  const SAVED = [
    "---",
    "title: Review of PR 877",
    "thread: thread:delegated-task:command%3Amcp%3Aa1%3Areview-pr877",
    "threadTitle: Review PR 877 suggestion clipboard",
    "savedAt: 2026-11-24T16:16:00.739Z",
    "headSHA: afa86003",
    "review_cycle: 2",
    "date: 2026-11-24",
    "---",
    "",
    "Body.",
  ].join("\n");

  it("shows the thread as one link named by its title, and dates in words", () => {
    const parts = frontmatterProperties(reportFrontmatter(SAVED).fields.slice(1), {
      locale: "en-US",
      timeZone: "UTC",
    });
    expect(parts.map((part) => part.label)).toEqual([
      "Thread",
      "Saved at",
      "Head SHA",
      "Review cycle",
      "Date",
    ]);
    const link = /^\[([^\]]+)\]\((studio:\/\/thread\/[^)\s]+)\)$/.exec(parts[0]!.markdown);
    expect(link?.[1]).toBe("Review PR 877 suggestion clipboard");
    expect(parseStudioThreadHref(link![2]!)).toContain(
      "thread:delegated-task:command%3Amcp%3Aa1%3Areview-pr877",
    );
    expect(parts[1]!.markdown).toBe("November 24, 2026 at 4:16 PM");
    expect(parts[4]!.markdown).toBe("November 24, 2026");
  });

  it("links a thread continued on another machine", () => {
    const [part] = frontmatterProperties([
      { label: "Thread", value: "handoff:9f2c41d07ab3" },
      { label: "Thread title", value: "Ship build 57" },
    ]);
    const link = /^\[([^\]]+)\]\((studio:\/\/thread\/[^)\s]+)\)$/.exec(part!.markdown);
    expect(link?.[1]).toBe("Ship build 57");
    expect(parseStudioThreadHref(link![2]!)).toContain("handoff:9f2c41d07ab3");
  });

  it("links a thread with no title and leaves a sentence called thread alone", () => {
    const uuid = "0f9c2b9e-5a51-4c55-9d1e-7b2f1d1e2a3b";
    const [bare] = frontmatterProperties([{ label: "Thread", value: uuid }]);
    expect(bare!.markdown).toBe(`[Open thread](studio://thread/${uuid})`);
    for (const value of [
      "the review one",
      "general-discussion",
      "1498-iphone-rendering",
      "https://example.com/t/1",
    ]) {
      expect(frontmatterProperties([{ label: "Thread", value }])[0]!.markdown).toBe(value);
    }
  });
});
