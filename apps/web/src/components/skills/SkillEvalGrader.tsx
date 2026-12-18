/** The Grader section of the Evals view: the rules, read only, and near duplicates across the split. */
import type { SkillEvalCase } from "@specweave-studio/contracts";
import { nearDuplicatePairs } from "./SkillEvalsPanel.logic";

export function SkillEvalGrader({ cases }: { cases: ReadonlyArray<SkillEvalCase> }) {
  const exact = cases.filter((c) => c.grader === "exact").length;
  const structured = cases.length - exact;
  const pairs = nearDuplicatePairs(cases);
  const splitDrawn = cases.some((c) => c.split !== null);
  return (
    <section className="space-y-3" aria-label="Grader">
      <h3 className="font-medium">Grader</h3>
      <dl className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1 rounded-md border p-3">
          <dt className="font-medium">
            Exact <span className="text-xs text-muted-foreground">({exact} cases)</span>
          </dt>
          <dd className="text-xs text-muted-foreground">
            The answer must equal the expected answer. Runs of spaces and line breaks count as one
            space and the ends are trimmed first. Case matters.
          </dd>
        </div>
        <div className="space-y-1 rounded-md border p-3">
          <dt className="font-medium">
            Structured <span className="text-xs text-muted-foreground">({structured} cases)</span>
          </dt>
          <dd className="text-xs text-muted-foreground">
            The first JSON block in the answer is read. Each field check must equal its value
            exactly, so 1 does not equal "1". A case needs at least one check.
          </dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground">
        Substring checks are refused. An answer that only mentions the expected text does not pass.
        The grader settings are frozen in the run record before a holdout run.
      </p>
      <div className="space-y-2">
        <h4 className="text-xs font-medium">Near duplicates across the split</h4>
        {!splitDrawn ? (
          <p className="text-xs text-muted-foreground">
            The split is drawn on the first dev run with 15 or more cases. Near duplicates are
            checked then.
          </p>
        ) : pairs.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No dev case is a near duplicate of a holdout case.
          </p>
        ) : (
          <>
            <p className="text-xs text-destructive-foreground" role="alert">
              {pairs.length === 1 ? "1 pair" : `${pairs.length} pairs`} would leak dev answers into
              holdout. A run is refused until you change or regroup them.
            </p>
            <ul className="space-y-2" aria-label="Near duplicate pairs">
              {pairs.map((pair) => (
                <li
                  key={`${pair.dev.id}:${pair.holdout.id}`}
                  className="grid gap-2 rounded-md border p-2 text-xs sm:grid-cols-2"
                >
                  <div className="min-w-0">
                    <p className="text-muted-foreground">
                      Dev <span className="font-mono">{pair.dev.id}</span>
                    </p>
                    <p className="break-words">{pair.dev.prompt}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-muted-foreground">
                      Holdout <span className="font-mono">{pair.holdout.id}</span>
                      {" · "}
                      {pair.identical
                        ? "identical"
                        : `${Math.round(pair.similarity * 100)}% overlap`}
                    </p>
                    <p className="break-words">{pair.holdout.prompt}</p>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
