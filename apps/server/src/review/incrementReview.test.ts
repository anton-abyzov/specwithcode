// @effect-diagnostics nodeBuiltinImport:off - A test that writes an increment folder.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  readIncrementReview,
  readIncrementReviewPolicy,
  readIncrementReviewRounds,
  readIncrementReviews,
} from "./incrementReview.ts";

let folder: string;
const SPEC =
  "# 1324 Demo\n\n## Review\n- Reviewer: openai (gpt-6.1-sol)\n- Depth: deep\n- Required: yes\n\n## Tasks\n";
const LEDGER =
  '{"t":"T-01","e":"done","by":"claude@m4","at":"2026-11-13T20:00:00Z","evidence":"abc"}\n';

function report(rel: string, text: string, mtime: number) {
  const path = NodePath.join(folder, "reports", rel);
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  NodeFS.writeFileSync(path, text);
  NodeFS.utimesSync(path, mtime / 1000, mtime / 1000);
  return path;
}

beforeEach(() => {
  folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "inc-review-"));
  NodeFS.writeFileSync(NodePath.join(folder, "spec.md"), SPEC);
});
afterEach(() => NodeFS.rmSync(folder, { recursive: true, force: true }));

describe("readIncrementReview", () => {
  it("says the required OpenAI review is missing when only a Claude review is on file", async () => {
    report(
      "review.md",
      "# Review: 1324\nVerdict: ship · risk: low\n",
      Date.parse("2026-11-13T20:30:00Z"),
    );
    const review = await readIncrementReview({ incrementPath: folder, spec: SPEC, ledger: LEDGER });
    expect(review).toMatchObject({
      policy: { family: "openai", model: "gpt-6.1-sol", depth: "deep", required: true },
      latest: { model: null, family: "unknown", head: null, verdict: "ship" },
      authorFamily: "claude",
      policySatisfied: false,
    });
  });

  it("shows the newest record and counts a ship review by the policy's model", async () => {
    report(
      "reviews/review-gpt-6.1-sol-1.md",
      "<!-- specweave review: reviewer=gpt-6.1-sol model=gpt-6.1-sol family=openai author=claude depth=deep repo=repositories/acme/app head=3f9a2c1d00 at=2026-11-13T21:00:00Z -->\n# Review: 1324\nVerdict: ship\n",
      Date.parse("2026-11-13T21:00:00Z"),
    );
    const sonnet = report(
      "reviews/review-claude-sonnet-5-5-1.md",
      "<!-- specweave review: reviewer=claude-sonnet-5-5 model=claude-sonnet-5-5 family=claude author=claude head=4444444 at=2026-11-13T21:10:00Z -->\n# Review: 1324\nVerdict: fix first\n",
      Date.parse("2026-11-13T21:10:00Z"),
    );
    const review = await readIncrementReview({ incrementPath: folder, spec: SPEC, ledger: LEDGER });
    expect(review?.latest).toMatchObject({
      model: "claude-sonnet-5-5",
      family: "claude",
      head: "4444444",
      verdict: "fix first",
      reportPath: sonnet,
    });
    expect(review?.policySatisfied).toBe(true);
  });

  it("orders records by their own time, so an older ship never hides a newer fix first", async () => {
    const checkout = Date.parse("2026-11-13T12:00:00Z");
    const header = (at: string) =>
      `<!-- specweave review: reviewer=gpt-6.1-sol model=gpt-6.1-sol family=openai author=claude depth=deep head=3f9a2c1d00 at=${at} -->\n# Review: 1324\n`;
    report(
      "reviews/review-gpt-6.1-sol-1.md",
      `${header("2026-11-13T09:00:00Z")}Verdict: ship\n`,
      checkout,
    );
    const second = report(
      "reviews/review-gpt-6.1-sol-2.md",
      `${header("2026-11-13T10:00:00Z")}Verdict: fix first\n`,
      checkout,
    );
    const review = await readIncrementReview({ incrementPath: folder, spec: SPEC, ledger: LEDGER });
    expect(review?.latest).toMatchObject({ verdict: "fix first", reportPath: second });
    expect(review?.policySatisfied).toBe(false);
  });

  it("applies the project's review config under the spec", async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "inc-root-"));
    try {
      const increment = NodePath.join(root, ".specweave", "increments", "1324-demo");
      NodeFS.mkdirSync(increment, { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(root, ".specweave", "config.json"),
        JSON.stringify({ review: { policy: { reviewer: "openai", required: true } } }),
      );
      NodeFS.writeFileSync(
        NodePath.join(increment, "spec.md"),
        "# 1324\n\n## Review\n- Depth: deep\n",
      );
      expect(await readIncrementReviewPolicy(NodePath.join(increment, "spec.md"))).toEqual({
        family: "openai",
        depth: "deep",
        required: true,
      });
      const review = await readIncrementReview({
        incrementPath: increment,
        spec: "# 1324\n\n## Review\n- Depth: deep\n",
        ledger: LEDGER,
      });
      expect(review?.policy).toEqual({
        family: "openai",
        model: null,
        depth: "deep",
        required: true,
      });
      expect(review?.policySatisfied).toBe(false);
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });

  it("takes the repositories from a legacy tasks.md when there is one (Sol round 3)", async () => {
    report(
      "reviews/review-gpt-6.1-sol-1.md",
      "<!-- specweave review: reviewer=gpt-6.1-sol model=gpt-6.1-sol family=openai author=claude depth=deep repo=repositories/acme/api head=3f9a2c1d00 at=2026-11-13T21:00:00Z -->\n# Review: 1324\nVerdict: ship\n",
      Date.parse("2026-11-13T21:00:00Z"),
    );
    const tasks =
      "### T-01 API\n- AC: AC-01 | Files: repositories/acme/api/a.ts | Test: t\n\n### T-02 App\n- AC: AC-01 | Files: repositories/acme/app/b.ts | Test: t\n";
    const withLegacy = await readIncrementReview({
      incrementPath: folder,
      spec: SPEC,
      ledger: LEDGER,
      tasks,
    });
    expect(withLegacy?.policySatisfied).toBe(false);
    const apiOnly = await readIncrementReview({
      incrementPath: folder,
      spec: SPEC,
      ledger: LEDGER,
      tasks: "### T-01 API\n- AC: AC-01 | Files: repositories/acme/api/a.ts | Test: t\n",
    });
    expect(apiOnly?.policySatisfied).toBe(true);
  });

  it("is null with no policy and no review, and reads the policy alone", async () => {
    expect(
      await readIncrementReview({ incrementPath: folder, spec: "# T\n", ledger: null }),
    ).toBeNull();
    expect(await readIncrementReviewPolicy(NodePath.join(folder, "spec.md"))).toEqual({
      family: "openai",
      model: "gpt-6.1-sol",
      depth: "deep",
      required: true,
    });
    expect(await readIncrementReviewPolicy(NodePath.join(folder, "missing.md"))).toBeNull();
  });
});

describe("readIncrementReviews", () => {
  const header = (fields: string) => `<!-- specweave review: ${fields} -->\n# Review: 1324\n`;

  it("lists every recorded review newest first, with canonical families", async () => {
    report(
      "reviews/review-gpt-6.1-sol-1.md",
      `${header("reviewer=gpt-6.1-sol model=gpt-6.1-sol family=OpenAI author=anthropic at=2026-11-13T21:00:00Z")}Verdict: fix first\n`,
      Date.parse("2026-11-13T21:00:00Z"),
    );
    report(
      "reviews/review-muse-wonder-full-1.0-1.md",
      `${header("reviewer=muse-wonder-full-1.0 model=muse-wonder-full-1.0 family=meta at=2026-11-13T22:00:00Z")}Verdict: ship\n`,
      Date.parse("2026-11-13T22:00:00Z"),
    );
    // A report no record was made from still lists; one whose text a record
    // holds is that record (1398 AC-26), so this one says something of its own.
    report(
      "review.md",
      "# Review: 1324 by hand\nVerdict: ship\n",
      Date.parse("2026-11-13T20:00:00Z"),
    );
    // Not a review record: ignored.
    report("notes.md", "Verdict: ship\n", Date.parse("2026-11-13T23:00:00Z"));

    expect(await readIncrementReviews(folder, "claude")).toEqual([
      {
        model: "muse-wonder-full-1.0",
        family: "meta",
        author: "claude",
        verdict: "ship",
        at: "2026-11-13T22:00:00Z",
      },
      {
        model: "gpt-6.1-sol",
        family: "openai",
        author: "claude",
        verdict: "fix first",
        at: "2026-11-13T21:00:00Z",
      },
      {
        model: null,
        family: "unknown",
        author: "claude",
        verdict: "ship",
        at: "2026-11-13T20:00:00.000Z",
      },
    ]);
  });

  it("reads again when a review is added or changed, and lists at most ten", async () => {
    const at = (minute: number) => `2026-11-13T21:${String(minute).padStart(2, "0")}:00Z`;
    const write = (index: number, verdict: string) =>
      report(
        `reviews/review-gpt-6.1-sol-${index}.md`,
        `${header(`reviewer=gpt-6.1-sol family=openai author=claude at=${at(index)}`)}Verdict: ${verdict}\n`,
        Date.parse(at(index)),
      );
    write(1, "fix first");
    expect((await readIncrementReviews(folder, null)).map((review) => review.verdict)).toEqual([
      "fix first",
    ]);
    write(2, "ship");
    expect((await readIncrementReviews(folder, null)).map((review) => review.verdict)).toEqual([
      "ship",
      "fix first",
    ]);
    // Same file, new content and size.
    write(1, "ship");
    expect((await readIncrementReviews(folder, null)).map((review) => review.verdict)).toEqual([
      "ship",
      "ship",
    ]);
    for (let index = 3; index <= 12; index++) write(index, "ship");
    const reviews = await readIncrementReviews(folder, null);
    expect(reviews).toHaveLength(10);
    expect(reviews[0]?.at).toBe(at(12));
  });

  // 1398 AC-26: the released run's files. `specweave review --record` stamps
  // the closer's raw `review.md` into `reviews/review-<model>-N.md` and keeps a
  // copy at `review-<model>.md`; the raw report stays beside them.
  const raw = (head: string, title: string) =>
    `---\nincrement: 0001-dark-mode-switch\nreviewer: claude-opus-5-5 (fresh context, sw-closer)\nhead: ${head}\nverdict: ship\n---\n\n# ${title}\n\nVerdict: ship. No critical or high findings.\n`;
  const stamp = (head: string, at: string) =>
    `<!-- specweave review: reviewer=claude-opus-5-5 model=claude-opus-5-5 family=claude author=claude depth=standard repo=. head=${head} at=${at} -->\n`;
  const FIRST = "183ee77be654c6d8beb0a43e450662abeca6152d";
  const SECOND = "744a8d086929f5b27bc89643f779a312f002b5a2";
  const note = (head: string, at: string, n: number) =>
    `${JSON.stringify({ t: "*", e: "note", by: "claude@m4", at, note: `review by claude-opus-5-5 (claude) at ${head.slice(0, 12)}: ship · reports/reviews/review-claude-opus-5-5-${n}.md` })}\n`;

  it("lists one recorded review once, not its copy and raw report too", async () => {
    const at = "2026-11-19T06:16:28.260Z";
    const record = stamp(FIRST, at) + raw(FIRST, "Review: 0001 Dark mode switch");
    report("review.md", raw(FIRST, "Review: 0001 Dark mode switch"), Date.parse(at) - 30_000);
    report("reviews/review-claude-opus-5-5-1.md", record, Date.parse(at));
    report("review-claude-opus-5-5.md", record, Date.parse(at) + 1_000);
    NodeFS.writeFileSync(NodePath.join(folder, "ledger.jsonl"), LEDGER + note(FIRST, at, 1));

    expect(await readIncrementReviews(folder, "claude")).toEqual([
      {
        repo: ".",
        model: "claude-opus-5-5",
        family: "claude",
        author: "claude",
        verdict: "ship",
        at,
      },
    ]);
    const review = await readIncrementReview({ incrementPath: folder, spec: SPEC, ledger: LEDGER });
    expect(review?.latest).toMatchObject({ model: "claude-opus-5-5", head: FIRST });
    expect((await readIncrementReviewRounds(NodePath.join(folder, "spec.md"))).rounds).toBe(1);
  });

  it("keeps two recorded rounds as two", async () => {
    const first = "2026-11-19T06:16:28.260Z";
    const second = "2026-11-19T06:17:39.371Z";
    const round1 = raw(FIRST, "Review: 0001 Dark mode switch");
    const round2 = raw(SECOND, "Re-review: fix commit 744a8d0");
    report("review.md", round1, Date.parse(first) - 30_000);
    report("reviews/review-claude-opus-5-5-1.md", stamp(FIRST, first) + round1, Date.parse(first));
    report("review-fix-744a8d0.md", round2, Date.parse(second) - 20_000);
    report("reviews/review-claude-opus-5-5-2.md", stamp(SECOND, second) + round2, Date.parse(second));
    report("review-claude-opus-5-5.md", stamp(SECOND, second) + round2, Date.parse(second));
    NodeFS.writeFileSync(
      NodePath.join(folder, "ledger.jsonl"),
      LEDGER + note(FIRST, first, 1) + note(SECOND, second, 2),
    );

    expect((await readIncrementReviews(folder, "claude")).map((review) => review.at)).toEqual([
      second,
      first,
    ]);
    expect((await readIncrementReviewRounds(NodePath.join(folder, "spec.md"))).rounds).toBe(2);
  });
});
