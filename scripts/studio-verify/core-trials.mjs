// A trial reruns the same seed in a fresh Vitest process. These floors are
// independent of test discovery. A dropped control must never shrink a floor.
export const floors = {
  approvals: 6,
  coordinator: 2,
  recovery: 2,
  send: 5,
  stop: 5,
  routing: 5,
  retry: 5,
  history: 5,
};

export function measure(seed, repeats, run) {
  if (!/^\d+$/.test(seed) || !["1", "3", "5"].includes(repeats)) {
    throw new Error("Use a numeric PERSI_EVAL_SEED and 1, 3 or 5 PERSI_EVAL_REPEATS");
  }
  const trials = [];
  for (let index = 1; index <= Number(repeats); index++) {
    const start = performance.now();
    let status = "incomplete";
    let scores = {};
    try {
      const result = run(seed);
      scores = result.scores;
      const complete =
        result.seed === seed &&
        Object.entries(floors).every(
          ([key, max]) => Number.isInteger(scores[key]) && scores[key] >= 0 && scores[key] <= max,
        );
      if (complete)
        status =
          result.ok && Object.entries(floors).every(([key, max]) => scores[key] === max)
            ? "passed"
            : "failed";
      else scores = {};
    } catch (error) {
      console.error("Trial could not finish", index, error);
      scores = {};
    }
    trials.push({ index, status, scores, durationMs: Math.round(performance.now() - start) });
  }
  const workflows = Object.fromEntries(
    Object.entries(floors).map(([key, baseline]) => {
      const values = trials.map((t) => t.scores[key]);
      const complete = values.every(Number.isInteger);
      return [
        key,
        {
          baseline,
          scores: values.map((x) => x ?? null),
          spreadPoints:
            complete && values.length > 1
              ? (100 * (Math.max(...values) - Math.min(...values))) / baseline
              : null,
        },
      ];
    }),
  );
  return {
    seed,
    modelCalls: 0,
    tokens: 0,
    trials,
    workflows,
    passed: trials.every((t) => t.status === "passed"),
  };
}

export function summary(report) {
  const lines = [
    "### Core outcomes",
    "Seed `" + report.seed + "` · 0 model calls · " + (report.passed ? "passed" : "blocked"),
    "",
    "| Workflow | Required | Trial scores | Spread (pp) |",
    "|---|---:|---|---:|",
  ];
  for (const [name, row] of Object.entries(report.workflows)) {
    lines.push(
      "| " +
        name +
        " | " +
        row.baseline +
        " | " +
        row.scores.map((n) => (n === null ? "missing" : n + "/" + row.baseline)).join(" · ") +
        " | " +
        (row.spreadPoints?.toFixed(1) ?? "unmeasured") +
        " |",
    );
  }
  lines.push(
    "",
    ...report.trials.map(
      (t) => "- Trial " + t.index + " · " + t.status + " · " + t.durationMs + " ms",
    ),
  );
  return lines.join("\n") + "\n";
}
