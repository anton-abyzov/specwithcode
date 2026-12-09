import { MOBILE_CARRY_FORWARD } from "../../tests/agent-messages/internalReceipts";
import { relayAttentionText } from "./workerMessagePresentation";
import { describe, expect, it } from "vite-plus/test";

import {
  ELLIPSIS,
  formatJsonBlocks,
  workerMessagePresentation,
  workerMessageSizeLabel,
} from "./workerMessagePresentation";

// Synthetic text in the shape of real worker messages: run-together words, a
// routing ID, a tool's options object, bare paths.
const DENSE = `Need exactEXISTINGbackend/canonical ownerbinding, no newworker. Userrequests research/updateALLseason5v5/8v8subtypes+3persistentfamilies; categoryowner thread:delegated-task:example-owner has schema/catalogue readonlyauditsactive. Winter/Fallsuccessor explicitly505ONLY, excludes10canonical1009rows andallnewsubtype/family work. Original0952read-onlydisposition explicitlydoesNOTownhistoryAPI files; do NOTassignthembyassumption.1009threadposition745 canonicalacceptance came frommessage:mcp:0f3c9a1e-5b7d-4c2a-9e81-2d6f4b0a7c55:thread-send:plan-ack-2 but senderisnotverifiedthreadID. Asked1009to identify/forwardexistingcanonicalowner. Please bindexactexistingthreadRef androuteauditfindings for supportedAPI DRYRUNONLY afterschemaresults, preserve10rows exclusivity/awards/title/deductions. Allreleaseholdsunchanged.`;
const LAUNCH = `1040 repository registration now exists at revision20. Latest instruction requires asking you before a new top-level writer. Approve one studio_thread_launch for existing increment1040, native Codex gpt-6-astra, workspaceStrategy {type:'worktree',repository:'7d1e2c40-5b8a-4f3e-9a61-0c2b8e4d9f17',baseRef:'main',branch:'fix/1040-project-attention-counts',startFromOrigin:true}, reportBack:true? Current thread cannot rebind. This writer would own remaining implementation/tests/review/PR; I retain coordination, no duplicate edits. Plan /scratch/atlas/.specweave/increments/1040-fix-project-badges/spec.md; audit /scratch/atlas/evidence/project-attention-1040/audit.md. Preserve 1036 notification repair, 1037 navigation, 1039 review and the 1011 hold. No launch yet.`;

/** Every excerpt piece is cut from the text, never written. */
function expectVerbatim(excerpt: string, text: string) {
  const pieces = excerpt
    .split(new RegExp(`\\s${ELLIPSIS} `))
    .map((piece) => piece.replace(new RegExp(`\\s?${ELLIPSIS}$`), ""));
  for (const piece of pieces) expect(text).toContain(piece);
}

describe("workerMessagePresentation", () => {
  it("folds a dense wall to its opening sentences, words exactly as sent", () => {
    const presentation = workerMessagePresentation(DENSE);
    expect(presentation.excerpt).not.toBeNull();
    const excerpt = presentation.excerpt!;
    expect(
      excerpt.startsWith("Need exactEXISTINGbackend/canonical ownerbinding, no newworker."),
    ).toBe(true);
    // The ellipsis keeps to the line of the word before it.
    expect(excerpt.endsWith(`\u00A0${ELLIPSIS}`)).toBe(true);
    expect(excerpt.length).toBeLessThanOrEqual(300);
    expect(excerpt).not.toContain("message:mcp:");
    expectVerbatim(excerpt, DENSE);
    expect(presentation.characters).toBe(Array.from(DENSE).length);
    expect(presentation.lines).toBe(1);
  });

  it("keeps the question that asks for a decision, and the options object as written", () => {
    const excerpt = workerMessagePresentation(LAUNCH).excerpt!;
    expect(excerpt).toContain("1040 repository registration now exists at revision20.");
    expect(excerpt).toContain(
      "Approve one studio_thread_launch for existing increment1040, native Codex gpt-6-astra, workspaceStrategy {type:'worktree',",
    );
    expect(excerpt).toContain("reportBack:true?");
    expect(excerpt).not.toContain("Current thread cannot rebind");
    expectVerbatim(excerpt, LAUNCH);
  });

  it("prefers a Blockers line over an earlier question", () => {
    const text = [
      "Release check ran on the release branch and stopped at the feed signature step, after every other gate passed in order.",
      "The run log, the manifests and both key fingerprints are saved next to the receipt. ".repeat(
        4,
      ),
      "",
      "Should I wait for the key owner?",
      "",
      "**Blockers:** approve re-signing with the release key, or keep the hold until the key owner checks it (recommended). Nothing else changed.",
    ].join("\n");
    const excerpt = workerMessagePresentation(text).excerpt!;
    expect(excerpt).toContain(
      "**Blockers:** approve re-signing with the release key, or keep the hold until the key owner checks it (recommended).",
    );
    expect(excerpt).not.toContain("Should I wait");
    expectVerbatim(excerpt, text);
  });

  it("never cuts inside a link or code span", () => {
    const link = "[Record the tutorials](studio://thread/thread%3Adelegated-task%3Aexample)";
    const text = `${"word ".repeat(44)}${link} ${"tail ".repeat(140)}`;
    const excerpt = workerMessagePresentation(text).excerpt!;
    expect(excerpt.endsWith(ELLIPSIS)).toBe(true);
    expect(excerpt.includes("[Record") === excerpt.includes(link)).toBe(true);
    expectVerbatim(excerpt, text);
  });

  it("leads with prose, not a heading, code fence or JSON line", () => {
    const text = [
      "## Release check",
      "",
      "```text",
      "ok    lint         0.8s",
      "```",
      '{"status":"pass","checks":12}',
      "",
      `The release check passed on the exact head. ${"Every gate ran in order. ".repeat(30)}`,
    ].join("\n");
    const excerpt = workerMessagePresentation(text).excerpt!;
    expect(excerpt.startsWith("The release check passed on the exact head.")).toBe(true);
  });

  it("shows whole when the excerpt would already be most of it", () => {
    const list = Array.from({ length: 9 }, (_, index) => `- check ${index + 1} ok`).join("\n");
    expect(workerMessagePresentation(list).excerpt).toBeNull();
  });
});

describe("formatJsonBlocks", () => {
  it("shows a block that parses as JSON as code, bytes unchanged", () => {
    const json = '{"status":"pass","checks":12,"failed":0}';
    const text = ["Summary the checker wrote:", "", json, "", "Done."].join("\n");
    const formatted = formatJsonBlocks(text);
    expect(formatted).toBe(
      ["Summary the checker wrote:", "", "```json", json, "```", "", "Done."].join("\n"),
    );
    expect(formatted.replace("```json\n", "").replace("\n```", "")).toBe(text);
  });

  it("leaves object-like prose, inline JSON and existing fences alone", () => {
    for (const text of [
      "Options as the tool takes them: {mode:'async', retries:2}.",
      "{mode:'async', retries:2}",
      'Inline {"a":1} stays prose.',
      ["```text", '{"a":1}', "```"].join("\n"),
      "[1, 2",
      "null",
    ])
      expect(formatJsonBlocks(text)).toBe(text);
  });
});

// The shape of the October 25, 2026 coordinator screenshot: one paragraph of
// run-together words, long absolute paths and a disk error, about 1,400 characters.
const ENOSPC_REPORT = `Exactspec /Users/fixture/Projects/atlas/.worktrees/format-clarity-20261023/console-ui/e2e/control-desk-0611.spec.ts:74. OnlyWebKit1440/light retry0failed fullpagescreenshot with exactError: ENOSPC: no space left on device, write; precedingbehavior/overflow/errors assertionsPASS.35passed/1failed. NoE2Especeditjustified. Needownercheck instead for /Users/fixture/Projects/atlas/.worktrees/format-clarity-20261023/console-ui/scripts/ci/e2e-runtime.mjs (postverifiedrestore redundant same-runarchivecleanup+freebytes/inodes evidence) and/or /Users/fixture/Projects/atlas/.worktrees/format-clarity-20261023/console-ui/.github/workflows/e2e.yml. Exactstorageconsumerunproven; don't claimarchivecausedit. RetainedJSON /Volumes/Work/atlas-code/1018-runtime/followup489/layout-diagnosis/playwright-report/control-desk/results.json andoriginalartifactzip. Unitfailurecurrentoffsetreadcontractconfirmed; boundedSeptemberclockpinvalid/testonly, historicaleventoffsetannotation boundedonly. Nosourceedit, no newworkerlaunch, nofreshCI. Remaining: owner reviewofruntimecleanup, exactstorageconsumer, rerunafterbytesfreed. Keepreleaseholds; nopublish, nodeploy. Evidence /Users/fixture/.local/share/atlas/incident-repair-receipts/20261024T230931Z-arena-acceptance/pr373-runtime-source-contract.md and /Users/fixture/.local/share/atlas/incident-repair-receipts/20261024T230931Z-arena-acceptance/pr374-about-correction.md retained.`;

describe("workerMessagePresentation by timeline detail (1068)", () => {
  it("folds sooner in Concise: over 280 characters or 3 lines", () => {
    const short = "Done. The PR is green and the review is clear. ".repeat(5).trim();
    expect(Array.from(short).length).toBeLessThanOrEqual(280);
    expect(workerMessagePresentation(short, short, "concise").excerpt).toBeNull();
    const longer = `${short} The release waits on CI, and nothing else is pending today.`;
    expect(workerMessagePresentation(longer, longer, "normal").excerpt).toBeNull();
    expect(workerMessagePresentation(longer, longer, "concise").excerpt).not.toBeNull();
    const fourLines = [
      "Checked the release branch.",
      "Every gate passed in order except the feed signature step at the end of the run.",
      "The run log, both manifests and the key fingerprints are saved beside the receipt.",
      "Nothing was published, and the release holds stay in place until the owner decides.",
    ].join("\n");
    expect(workerMessagePresentation(fourLines, fourLines, "concise").excerpt).not.toBeNull();
  });

  it("cuts a first sentence longer than the Concise lead at a space, never inside a word", () => {
    const sentence = `${"Thereleaseworker checked every gate on the branch ".repeat(6)}and stopped.`;
    const text = `${sentence} Then it waited for CI to start on the exact head.`;
    const excerpt = workerMessagePresentation(text, text, "concise").excerpt!;
    expect(excerpt.endsWith(ELLIPSIS)).toBe(true);
    const shown = excerpt.slice(0, -ELLIPSIS.length);
    expect(shown.length).toBeLessThanOrEqual(160);
    expect(text.startsWith(shown)).toBe(true);
    expect(text[shown.length]).toBe(" ");
  });

  it("still shows the sentence that asks for a decision in Concise", () => {
    const text = `${ENOSPC_REPORT}\n\n**Blockers:** free 20 GB on the work volume, or move the archive? Recommended: free space first.`;
    const excerpt = workerMessagePresentation(text, text, "concise").excerpt!;
    expect(excerpt).toContain("**Blockers:** free 20 GB on the work volume, or move the archive?");
    expectVerbatim(excerpt, text);
  });

  it("clips a long message with no opening to cut, and names its whole size", () => {
    const fence = [
      "```text",
      ...Array.from({ length: 40 }, (_, i) => `ok    gate-${i}    unit and headless 0.${i}s`),
      "```",
    ].join("\n");
    const json = JSON.stringify(
      { status: "pass", checks: Array.from({ length: 40 }, (_, i) => `gate-${i}-passed`) },
      null,
      2,
    );
    for (const text of [fence, json])
      for (const detail of ["concise", "normal"] as const) {
        const presentation = workerMessagePresentation(text, text, detail);
        expect(presentation.excerpt).toBeNull();
        expect(presentation.clamp).toBe(true);
        expect(workerMessageSizeLabel(presentation)).toBe(
          `${Array.from(text).length.toLocaleString("en-US")} characters`,
        );
      }
    // A short one, or one whose excerpt would be most of it, shows whole: no clip.
    expect(workerMessagePresentation("Done. The PR is green.").clamp).toBe(false);
    expect(workerMessagePresentation(DENSE).clamp).toBe(false);
    // Small JSON over the line budget only stays whole: 1043's Normal, and Concise too.
    const small = JSON.stringify({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7 }, null, 2);
    expect(small.split("\n").length).toBeGreaterThan(8);
    for (const detail of ["concise", "normal"] as const)
      expect(workerMessagePresentation(small, small, detail)).toMatchObject({
        excerpt: null,
        clamp: false,
      });
  });

  it("keeps a short labeled receipt whole in Concise: blank lines do not count", () => {
    for (const text of [
      "**Outcome:** merged #702.\n\n**Evidence:** CI green on 57c282f4f2.\n\n**Blockers:** none.",
      "Merged #702.\n\nCI green on f047ca4.\n\nNothing deployed.",
      "Done.\n\nPR: https://github.com/a/b/pull/702\n\nNothing deployed; release holds stay.",
    ])
      expect(workerMessagePresentation(text, text, "concise").excerpt).toBeNull();
  });

  it("never cuts inside bold text", () => {
    const text = `Every gate passed in order except the feed signature step, **which stopped on a key mismatch and left the run log and both manifests beside the receipt for the owner to read before anything else**. ${ENOSPC_REPORT}`;
    const excerpt = workerMessagePresentation(text, text, "concise").excerpt!;
    const shown = excerpt.replace(new RegExp(`\\s?${ELLIPSIS}$`), "");
    expect((shown.match(/\*\*/g) ?? []).length % 2).toBe(0);
    expectVerbatim(excerpt, text);
    // Underscores inside a word are not bold, so they do not hold the cut back.
    const snake = `Checked the gate__runner log line by line and found that every step after the restore ran in order and passed, except the last one, which waited on the signing key from the release owner. ${ENOSPC_REPORT}`;
    expect(workerMessagePresentation(snake, snake, "concise").excerpt!.length).toBeGreaterThan(120);
  });
});

describe("folded relay attention", () => {
  it.each(["## Approve deployment?", "Deployment failed. Please log in to continue."])(
    "preserves requests regardless of Markdown: %s",
    (text) => expect(relayAttentionText(text)).toBe(text),
  );
  it("keeps the actual request without its internal receipt lead", () => {
    expect(
      relayAttentionText(
        "CI passed at 8b9b6da6ceccdca502e74454143d114324b36421. Approve deployment?",
      ),
    ).toBe("Approve deployment?");
    expect(relayAttentionText("No blockers. Receipt: /scratch/checks.json")).toBeNull();
    expect(relayAttentionText("**Blockers:** none. CI passed.")).toBeNull();
  });
  it("never lifts a pasted script or a split abbreviation out of a brief", () => {
    const script = `(()=>{ const a=r=>r?r.x:null; return a(1)||'started' })()`;
    expect(relayAttentionText(`Run this in the tab:\n${script}\nThen report.`)).toBeNull();
    expect(relayAttentionText("That includes the Acme, Inc. confirm messages.")).toBeNull();
  });
  it("keeps a question that quotes a command in a code span", () => {
    const text = "Should I run `npm test && npm run build` next?";
    expect(relayAttentionText(text)).toBe(text);
  });
  it("does not promote code or JSON log questions into requests", () => {
    expect(relayAttentionText('```sh\necho "Approve?"\n```')).toBeNull();
    expect(relayAttentionText('{"log":"Approve?"}')).toBeNull();
  });
});

describe("0957 carry-forward presentation", () => {
  it("keeps operational transport words folded", () => {
    expect(relayAttentionText(MOBILE_CARRY_FORWARD)).toBeNull();
    expect(
      relayAttentionText("No user action required. No need to retry. Do not retry the held run."),
    ).toBeNull();
  });
  it.each(["Please reconnect the machine.", "Permission denied. Grant access before continuing."])(
    "retains user action: %s",
    (text) => expect(relayAttentionText(text)).toBe(text),
  );
});
