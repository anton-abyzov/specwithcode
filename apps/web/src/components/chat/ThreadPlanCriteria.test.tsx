import type { ThreadIncrementCriterion } from "@specweave-studio/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import {
  criteriaSummary,
  criterionState,
  ThreadPlanCriteria,
  verifiedCriteriaCount,
} from "./ThreadPlanCriteria";

const CRITERIA: ThreadIncrementCriterion[] = [
  { id: "AC-01", text: "Search", met: true, state: "verified", tasks: ["T-01"], story: "US-001" },
  { id: "AC-02", text: "Pages", met: true, state: "declared", tasks: ["T-02"], story: "US-001" },
  { id: "AC-03", text: "Filter", met: false, state: "open", tasks: ["T-01", "T-03"] },
  { id: "AC-04", text: "Counts", met: false, state: "uncovered", tasks: [] },
];

const visibleText = (html: string) => html.replace(/<[^>]*>/g, "");

describe("ThreadPlanCriteria", () => {
  it("counts only verified criteria for the card's AC count", () => {
    expect(verifiedCriteriaCount(CRITERIA)).toEqual({ verified: 1, total: 4 });
    expect(verifiedCriteriaCount([])).toEqual({ verified: 0, total: 0 });
    // A declared tick, evidence without verify and a waiver never count as proof.
    expect(
      verifiedCriteriaCount([
        { id: "AC-01", text: "x", met: true },
        { id: "AC-02", text: "y", met: true, state: "evidenced" },
        { id: "AC-03", text: "z", met: true, state: "verified", acceptance: "mixed" },
        { id: "AC-04", text: "w", met: true, state: "verified" },
      ]),
    ).toEqual({ verified: 1, total: 4 });
  });

  it("reads an older server's bare met flag as declared, never verified", () => {
    expect(criterionState({ id: "AC-01", text: "x", met: true })).toBe("declared");
    expect(criterionState({ id: "AC-01", text: "x", met: false })).toBe("open");
    expect(
      visibleText(
        renderToStaticMarkup(
          <ThreadPlanCriteria criteria={[{ id: "AC-01", text: "x", met: true }]} />,
        ),
      ),
    ).not.toContain("No story");
  });
});

it("shows accepted-skip provenance and mixed acceptance without verified icons or ordinary skip promotion", () => {
  const waiver = {
    check: "wonder-full-shown-when-entitled",
    reason: "No Wonder Full license",
    acceptedBy: "Anton",
    acceptedAt: "2026-10-27T12:00:00Z",
    authorization: "User: keep and accept it as it is",
    by: "worker",
    at: "2026-10-27T12:01:00Z",
  };
  const criteria: ThreadIncrementCriterion[] = [
    {
      id: "AC-01",
      text: "Observed Accept",
      met: true,
      state: "verified",
      acceptance: "met",
      waivers: [],
    },
    { id: "AC-02", text: "Unobserved Decline", met: true, state: "evidenced", waivers: [] },
    {
      id: "AC-03",
      text: "Wonder Full",
      met: true,
      state: "evidenced",
      acceptance: "mixed",
      waivers: [waiver],
    },
    {
      id: "AC-04",
      text: "Only waived",
      met: false,
      state: "skipped",
      acceptance: "skipped-accepted",
      waivers: [waiver],
    },
    {
      id: "AC-05",
      text: "Other work pending",
      met: false,
      state: "open",
      acceptance: "open",
      waivers: [waiver],
    },
    { id: "AC-06", text: "Ordinary skip", met: true, state: "skipped", waivers: [] },
  ];
  const html = renderToStaticMarkup(<ThreadPlanCriteria criteria={criteria} />);
  const text = visibleText(html);
  expect(html.match(/lucide-shield-check/g)).toHaveLength(1);
  expect(text).toContain("Mixed acceptance");
  expect(text).toContain("Skipped (accepted)");
  expect(text).toContain("Accepted by Anton");
  expect(text).toContain("October 27, 2026");
  expect(text).toContain(waiver.authorization);
  expect(text).toContain("other requirements remain open");
  expect(criterionState(criteria[5]!)).toBe("skipped");
  expect(criterionState({ ...criteria[4]!, acceptance: "mixed" })).toBe("open");
  expect(criteriaSummary(criteria)).toContain("1 verified");
});
