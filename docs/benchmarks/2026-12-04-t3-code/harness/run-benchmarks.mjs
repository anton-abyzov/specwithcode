#!/usr/bin/env node
/**
 * Reproducible entry point for SpecWithCode (1.1.28) vs T3 Code (0.1.13) & Claude Code CLI speed benchmarks.
 *
 * Usage:
 *   node run-benchmarks.mjs               # Runs all 3 benchmark suites in sequence and merges into ../raw-results.json
 *   node run-benchmarks.mjs --merge-only  # Rebuilds ../raw-results.json from ../raw/results-*.json
 *
 * Environment overrides:
 *   BENCH_SCRATCH  Working directory containing isolated app builds and fixtures
 *                  (default: <tmp>/specwithcode-speed-bench)
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPORTS_DIR = path.resolve(__dirname, "..");
const RAW_DIR = path.join(REPORTS_DIR, "raw");
const OUT_MERGED = path.join(REPORTS_DIR, "raw-results.json");
const mergeOnly = process.argv.includes("--merge-only");

if (!mergeOnly) {
  const suites = [
    "bench-server-rpc.mjs",
    "bench-ui-chromium.mjs",
    "bench-provider-overhead.mjs",
  ];
  for (const script of suites) {
    console.log(`\n>>> Running ${script}`);
    execFileSync(process.execPath, [path.join(__dirname, script)], {
      stdio: "inherit",
      env: process.env,
    });
  }
}

const srv = JSON.parse(fs.readFileSync(path.join(RAW_DIR, "results-server-rpc.json"), "utf8"));
const ui = JSON.parse(fs.readFileSync(path.join(RAW_DIR, "results-ui-chromium.json"), "utf8"));
const prov = JSON.parse(fs.readFileSync(path.join(RAW_DIR, "results-provider-overhead.json"), "utf8"));

const merged = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  meta: {
    serverSuite: srv.meta,
    uiSuite: ui.meta,
    providerSuite: prov.meta,
  },
  benchmarks: {
    ...srv.benchmarks,
    ...ui.benchmarks,
    B9_provider_turn_overhead_ms: prov.results,
  },
};

fs.writeFileSync(OUT_MERGED, JSON.stringify(merged, null, 2));
console.log(`Merged ${Object.keys(merged.benchmarks).length} benchmark groups into ${OUT_MERGED}`);
