/* `?artifacts`: the project's Library lists output files in three of its own
   increments, four of them logs, data or code so the shelf shows fewer than the
   tab counts, and five files of two increments only Tidebreak Run's threads
   worked on. Synthetic; the ownership rules are covered by
   apps/server/src/project/ProjectOutputOwners.test.ts. */
import {
  ProjectId,
  type ProjectLibraryOtherOutput,
  type ProjectLibraryOutput,
  type ProjectLibrarySnapshot,
} from "@specweave-studio/contracts";

import { project } from "./mockData";

export const artifactsFixture = new URLSearchParams(window.location.search).has("artifacts");

// Ages count from load, so the shelf and the Recent chip read them as recent.
const loadedAt = Date.now();
const output = (
  increment: string,
  name: string,
  minutesAgo: number,
  byteLength: number,
): ProjectLibraryOutput => ({
  path: `.specweave/increments/${increment}/reports/${name}`,
  byteLength,
  modifiedAt: new Date(loadedAt - minutesAgo * 60_000).toISOString(),
  increment,
});

const HOUR = 60;
const DAY = 24 * HOUR;
const tidebreak = { projectId: ProjectId.make("tidebreak"), title: "Tidebreak Run" };
const other = (
  increment: string,
  name: string,
  minutesAgo: number,
  byteLength: number,
): ProjectLibraryOtherOutput => ({
  ...output(increment, name, minutesAgo, byteLength),
  project: tidebreak,
});

/** One object for the page's life: a fresh one per render would rerun every effect reading it. */
export const artifactsLibrary: ProjectLibrarySnapshot | undefined = artifactsFixture
  ? {
      workspaceRoot: project.workspaceRoot,
      specweave: true,
      hub: null,
      hubProblem: null,
      artifacts: [],
      folders: [],
      reports: [],
      outputs: [
        output("0975-variance-export", "variance-chart.png", 5, 184_320),
        output("0975-variance-export", "variance-walkthrough.html", 20, 42_118),
        output("0975-variance-export", "review-cycle-1.md", 45, 6_204),
        output("0975-variance-export", "export-sample.json", HOUR, 12_880),
        output("0975-variance-export", "export-run.log", 1.5 * HOUR, 30_441),
        output("0973-budget-vs-actuals", "budget-summary.png", 3 * HOUR, 221_904),
        output("0973-budget-vs-actuals", "budget-report.pdf", 5 * HOUR, 318_552),
        output("0973-budget-vs-actuals", "acceptance.md", 8 * HOUR, 3_870),
        output("0973-budget-vs-actuals", "totals-check.py", 10 * HOUR, 2_416),
        output("0973-budget-vs-actuals", "test-output.txt", 12 * HOUR, 9_731),
        output("0971-ledger-import", "import-flow.png", DAY, 156_007),
        output("0971-ledger-import", "ledger-dashboard.html", 2 * DAY, 58_342),
        output("0971-ledger-import", "import-summary.md", 3 * DAY, 4_588),
        output("0971-ledger-import", "ledger-mapping.pdf", 4 * DAY, 264_190),
      ],
      otherOutputs: [
        other("1832-tidebreak-levels", "level-map.png", 30, 402_118),
        other("1832-tidebreak-levels", "playtest-notes.md", 2 * HOUR, 7_322),
        other("1832-tidebreak-levels", "boss-arena.html", 6 * HOUR, 71_904),
        other("1899-tidebreak-audio", "mix-review.md", DAY, 5_016),
        other("1899-tidebreak-audio", "waveform.png", 2 * DAY, 133_760),
      ],
    }
  : undefined;

/** What the shelf's previews read for a file of the Library: a short page per format. */
export const artifactFileContents = (relativePath: string): string => {
  const name = relativePath.split("/").pop() ?? relativePath;
  if (name.endsWith(".html"))
    return `<!DOCTYPE html><html><body><h1>${name}</h1><p>Synthetic page.</p></body></html>`;
  if (name.endsWith(".md")) return `# ${name}\n\nSynthetic notes for the fixture.\n`;
  return `${name}: synthetic contents\n`;
};
