// Scores GitHub Actions telemetry. Pure functions over run rows, so the same numbers come out of
// the same file every time: no model, no network. collect.mjs writes the rows, score.mjs prints.
//
// A row is one workflow run: { id, name, path, event, status, conclusion, head_branch, head_sha,
// run_attempt, created_at, run_started_at, updated_at }.

const PR_EVENTS = new Set(["pull_request", "pull_request_target"]);
// A run that was created and did no work: every job was gated off, or GitHub refused to start it.
const EMPTY = new Set(["skipped", "startup_failure"]);
const RAN = new Set(["success", "failure"]);

const seconds = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 1000);

export function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (p / 100) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  return Math.round(sorted[low] + (sorted[high] - sorted[low]) * (rank - low));
}

const ratio = (part, whole) => (whole === 0 ? null : Number((part / whole).toFixed(4)));

// mulberry32: a fixed seed keeps the confidence interval reproducible between runs.
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 95% bootstrap interval of the median; null below 5 samples, where it says nothing. */
export function medianInterval(values, { rounds = 2000, seed = 1902 } = {}) {
  if (values.length < 5) return null;
  const next = random(seed);
  const medians = [];
  for (let round = 0; round < rounds; round += 1) {
    const sample = values.map(() => values[Math.floor(next() * values.length)]);
    medians.push(percentile(sample, 50));
  }
  return [percentile(medians, 2.5), percentile(medians, 97.5)];
}

/** One entry per pull request push (head SHA), with what its runs did. */
export function pushes(rows) {
  const bySha = new Map();
  for (const row of rows) {
    if (!PR_EVENTS.has(row.event)) continue;
    if (!bySha.has(row.head_sha)) bySha.set(row.head_sha, []);
    bySha.get(row.head_sha).push(row);
  }
  return [...bySha.entries()].map(([sha, runs]) => {
    const ran = runs.filter((run) => RAN.has(run.conclusion));
    const last = ran.reduce(
      (latest, run) => (latest && latest.updated_at >= run.updated_at ? latest : run),
      null,
    );
    const first = runs.reduce((min, run) => (run.created_at < min ? run.created_at : min), runs[0].created_at);
    // Settled: nothing still running and nothing cancelled, so the timing is of a whole push.
    const settled = runs.every((run) => RAN.has(run.conclusion) || EMPTY.has(run.conclusion));
    return {
      sha,
      branch: runs[0].head_branch,
      runs: runs.length,
      empty: runs.filter((run) => EMPTY.has(run.conclusion)).length,
      cancelled: runs.filter((run) => run.conclusion === "cancelled").length,
      ran: [...new Set(ran.map((run) => run.name))].sort(),
      settled: settled && ran.length > 0,
      green: settled && ran.length > 0 && ran.every((run) => run.conclusion === "success"),
      rerun: runs.some((run) => (run.run_attempt ?? 1) > 1),
      feedbackSeconds: last ? seconds(first, last.updated_at) : null,
      gate: last ? last.name : null,
    };
  });
}

function perWorkflow(rows) {
  const byName = new Map();
  for (const row of rows) {
    // Keyed by file: a dispatched release names each run after its version.
    const file = (row.path ?? row.name).replace(".github/workflows/", "");
    const key = `${file} [${PR_EVENTS.has(row.event) ? "pr" : row.event}]`;
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(row);
  }
  const table = {};
  for (const [key, runs] of [...byName.entries()].sort()) {
    const count = (conclusion) => runs.filter((run) => run.conclusion === conclusion).length;
    const durations = runs
      .filter((run) => run.conclusion === "success" && (run.run_attempt ?? 1) === 1)
      .map((run) => seconds(run.run_started_at ?? run.created_at, run.updated_at));
    table[key] = {
      runs: runs.length,
      success: count("success"),
      failure: count("failure"),
      cancelled: count("cancelled"),
      skipped: count("skipped"),
      startupFailure: count("startup_failure"),
      failureRate: ratio(count("failure"), count("success") + count("failure")),
      p50Seconds: percentile(durations, 50),
      p95Seconds: percentile(durations, 95),
    };
  }
  return table;
}

// Release workflows name their runs "<workflow> <version>"; the scheduled macOS run carries no
// version, so a release is timed from its versioned runs only.
function releases(rows) {
  const byVersion = new Map();
  for (const row of rows) {
    const match = /^Release (?:npm|Windows and Linux) (\d+\.\d+\.\d+)$/.exec(row.name);
    if (!match) continue;
    if (!byVersion.has(match[1])) byVersion.set(match[1], []);
    byVersion.get(match[1]).push(row);
  }
  return [...byVersion.entries()].map(([version, runs]) => ({
    version,
    runs: runs.length,
    failed: runs.filter((run) => run.conclusion === "failure").length,
    seconds: seconds(
      runs.reduce((min, run) => (run.created_at < min ? run.created_at : min), runs[0].created_at),
      runs.reduce((max, run) => (run.updated_at > max ? run.updated_at : max), runs[0].updated_at),
    ),
  }));
}

/** The scorecard. Lower is better for every number in `metrics`. */
export function score(rows) {
  const all = pushes(rows);
  const settled = all.filter((push) => push.settled);
  const green = settled.filter((push) => push.green && !push.rerun);
  const greenSeconds = green.map((push) => push.feedbackSeconds);
  const prRuns = rows.filter((row) => PR_EVENTS.has(row.event));
  const prRan = prRuns.filter((row) => RAN.has(row.conclusion));
  const mainRuns = rows.filter((row) => !PR_EVENTS.has(row.event) && RAN.has(row.conclusion));
  const gates = {};
  for (const push of green) gates[push.gate] = (gates[push.gate] ?? 0) + 1;
  const shapes = {};
  for (const push of green) {
    const key = push.ran.join(" + ");
    if (!shapes[key]) shapes[key] = [];
    shapes[key].push(push.feedbackSeconds);
  }
  const released = releases(rows);
  const times = rows.map((row) => row.created_at).sort();
  return {
    window: { from: times[0] ?? null, to: times.at(-1) ?? null, runs: rows.length, pushes: all.length },
    metrics: {
      // Headline: first run created to last run finished, on pushes where everything passed.
      mergeReadyP50Seconds: percentile(greenSeconds, 50),
      mergeReadyP95Seconds: percentile(greenSeconds, 95),
      // Runs a push creates that do nothing. Each one is a row in the Actions list to read past.
      emptyRunsPerPush: all.length === 0 ? null : Number((all.reduce((sum, push) => sum + push.empty, 0) / all.length).toFixed(2)),
      startupFailures: rows.filter((row) => row.conclusion === "startup_failure").length,
      prFailureRate: ratio(prRan.filter((row) => row.conclusion === "failure").length, prRan.length),
      prRerunRate: ratio(prRuns.filter((row) => (row.run_attempt ?? 1) > 1).length, prRuns.length),
      mainFailureRate: ratio(mainRuns.filter((row) => row.conclusion === "failure").length, mainRuns.length),
      releaseP50Seconds: percentile(released.map((release) => release.seconds), 50),
      releaseFailedRuns: released.reduce((sum, release) => sum + release.failed, 0),
    },
    mergeReadyInterval: medianInterval(greenSeconds),
    samples: { greenPushes: green.length, settledPushes: settled.length },
    // Not scored: a superseded run is cancelled on purpose. Reported so a jump is visible.
    cancelledShare: ratio(prRuns.filter((row) => row.conclusion === "cancelled").length, prRuns.length),
    gates,
    shapes: Object.fromEntries(
      Object.entries(shapes)
        .sort((a, b) => b[1].length - a[1].length)
        .map(([key, values]) => [key, { pushes: values.length, p50Seconds: percentile(values, 50) }]),
    ),
    // Guardrail: the checks that really ran on a green push. Dropping one needs a reason.
    coverage: [...new Set(green.flatMap((push) => push.ran))].sort(),
    releases: released,
    workflows: perWorkflow(rows),
  };
}

/**
 * Compares a candidate scorecard with a baseline. A metric counts as better or worse only outside
 * `tolerance` (a share of the baseline), and the headline only when its interval clears the
 * baseline's, so run-to-run noise is reported as "same".
 */
export function compare(baseline, candidate, { tolerance = 0.05, allowDropped = [] } = {}) {
  const rows = [];
  for (const [name, before] of Object.entries(baseline.metrics)) {
    const after = candidate.metrics[name];
    let verdict = "same";
    if (before === null || after === null || after === undefined) verdict = "no data";
    else if (after < before - Math.abs(before) * tolerance) verdict = "better";
    else if (after > before + Math.abs(before) * tolerance && after !== before) verdict = "worse";
    if (name === "mergeReadyP50Seconds" && verdict !== "no data") {
      const [, beforeHigh] = baseline.mergeReadyInterval ?? [before, before];
      const [beforeLow] = baseline.mergeReadyInterval ?? [before, before];
      const [afterLow, afterHigh] = candidate.mergeReadyInterval ?? [after, after];
      if (verdict === "better" && afterHigh >= beforeLow) verdict = "same";
      if (verdict === "worse" && afterLow <= beforeHigh) verdict = "same";
    }
    rows.push({ metric: name, before, after: after ?? null, verdict });
  }
  const dropped = baseline.coverage.filter(
    (name) => !candidate.coverage.includes(name) && !allowDropped.includes(name),
  );
  const worse = rows.filter((row) => row.verdict === "worse").map((row) => row.metric);
  return { rows, dropped, worse, pass: dropped.length === 0 && worse.length === 0 };
}
