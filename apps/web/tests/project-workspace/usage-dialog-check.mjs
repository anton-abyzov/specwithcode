// Run in the headless workspace fixture with Project settings > Usage open.
// Centering an offscreen control used to scroll the popup as well as the body.
export async function checkUsageDialog() {
  const dialog = document.querySelector('[role="dialog"]');
  const surface = dialog.querySelector(".project-settings-dialog");
  const body = dialog.querySelector(".project-settings-body");
  const report = body.querySelector(".project-usage-insights");
  const title = dialog.querySelector('[data-slot="dialog-title"]');
  const close = dialog.querySelector('[data-slot="dialog-close"]');
  const nav = dialog.querySelector("nav");
  const refresh = report
    .querySelector("#project-usage-heading")
    .parentElement.querySelector("button");
  const rect = (e) => e.getBoundingClientRect();
  const assert = (ok, message) => {
    if (!ok) throw new Error(message);
  };
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const until = async (test, message) => {
    for (let i = 0; i < 120; i++) {
      if (test()) return;
      await frame();
    }
    throw new Error(message);
  };
  const checkFrame = () => {
    assert(
      dialog.scrollTop === 0 && dialog.scrollHeight <= dialog.clientHeight + 1,
      "Outer dialog scrolls",
    );
    assert(
      surface.scrollTop === 0 && surface.scrollHeight <= surface.clientHeight + 1,
      "Settings surface scrolls",
    );
    assert(
      rect(dialog).top >= 0 && rect(dialog).bottom <= innerHeight + 1,
      "Dialog exceeds window",
    );
    assert(Math.abs(rect(body).bottom - rect(dialog).bottom) < 2, "Body stops above dialog bottom");
    assert(body.scrollWidth <= body.clientWidth + 1, "Pane scrolls horizontally");
    for (const control of [title, close, nav]) {
      assert(
        rect(control).top >= rect(dialog).top && rect(control).bottom <= rect(dialog).bottom,
        "Lost dialog controls",
      );
    }
  };
  const select = async (label, value) => {
    const trigger = report.querySelector(`[aria-label="${label}"]`);
    trigger.click();
    const option = () =>
      [...document.querySelectorAll('[role="option"]')].find((el) => el.textContent === value);
    await until(option, "Missing option " + value);
    option().click();
    await until(
      () => trigger.textContent === value && trigger.getAttribute("aria-expanded") === "false",
      "Cannot select " + value,
    );
  };
  await document.fonts.ready;
  await Promise.all(dialog.getAnimations().map((a) => a.finished));
  window.setUsagePhase("loading");
  await until(() => refresh.disabled && !report.querySelector("dl"), "No initial read");
  refresh.scrollIntoView({ block: "center" });
  checkFrame();
  const blocks = report.querySelectorAll(".sws-hl-block");
  assert(
    blocks.length === 4 && report.querySelector(".sws-hl-window-blocked"),
    "Missing machine cases",
  );
  for (const el of report.querySelectorAll(
    ".sws-hl-block, .sws-hl-identity, .sws-hl-shared span, .sws-hl-window > span",
  )) {
    assert(el.scrollWidth <= el.clientWidth + 1, "Clipped " + el.textContent);
  }
  assert(
    report.querySelector('[aria-busy="true"] [data-slot="skeleton"]'),
    "Missing busy placeholder",
  );
  const started = performance.now();
  window.setUsagePhase("ready");
  await until(() => report.querySelector("dl") && !refresh.disabled, "Report did not load");
  const transitionMs = Math.round(performance.now() - started);
  checkFrame();
  const scale = report.querySelectorAll(".project-usage-trend-grid small:not(:empty)");
  assert(scale.length > 0, "No daily scale");
  for (const tick of scale) {
    assert(
      tick.offsetHeight <= parseFloat(getComputedStyle(tick).lineHeight) + 1,
      "Split axis value",
    );
    assert(rect(tick).left >= rect(body).left, "Axis value outside the pane");
  }
  const totals = report.querySelector("dl").innerText;
  refresh.click();
  await until(() => refresh.disabled, "Duplicate refresh possible");
  assert(report.querySelector("dl")?.innerText === totals, "Refresh removed the last good totals");
  window.setUsagePhase("stale");
  await until(() => report.querySelector('[role="alert"]'), "Refresh failed silently");
  assert(report.querySelector("dl")?.innerText === totals, "Failed refresh discarded the report");
  window.setUsagePhase("failed");
  await until(() => !report.querySelector("dl") && !refresh.disabled, "No retry");
  refresh.click();
  await until(() => refresh.disabled, "Retry did not start");
  window.setUsagePhase("empty");
  await until(
    () => !refresh.disabled && report.innerText.includes("No usage recorded"),
    "No empty state",
  );
  assert(!report.querySelector('[role="alert"]'), "Error persisted after success");
  window.setUsagePhase("ready");
  await until(() => report.querySelector("table"), "No populated report");
  const last = [...report.querySelectorAll("button")].at(-1);
  last.scrollIntoView({ block: "center" });
  await frame();
  checkFrame();
  assert(
    rect(last).bottom <= rect(body).bottom + 1 && rect(last).top >= rect(body).top,
    "Last action is unreachable",
  );
  assert(
    body.scrollTop > 0 && body.scrollTop + body.clientHeight >= body.scrollHeight - 1,
    "Did not reach the end",
  );
  const scrolled = Math.round(body.scrollTop);
  await select("Show limits for", "Pooled across machines");
  const pooled = report.querySelector(".sws-usage-summary");
  assert(pooled?.querySelector(".sws-usage-window-blocked"), "Missing pooled reset");
  pooled.scrollIntoView({ block: "center" });
  checkFrame();
  for (const el of pooled.querySelectorAll(
    ".sws-usage-provider, .sws-usage-window > span, .sws-usage-plan, footer > *",
  )) {
    assert(el.scrollWidth <= el.clientWidth + 1, "Clipped pooled " + el.textContent);
  }
  // A new report may contain only idle workers. A previous source filter must
  // not turn those threads into an empty project with no way to see them.
  await select("Filter by source", "Coordinator");
  window.setUsagePhase("idle");
  await until(() => !report.querySelector(".project-usage-filters"), "Old report persisted");
  assert(report.querySelector("button.project-text-link"), "Idle worker lost after refresh");
  body.scrollTop = body.scrollHeight;
  assert(body.scrollTop > 0, "Section switch must start with a scrolled pane");
  dialog.querySelector('[data-tab="general"]').click();
  await until(() => body.querySelector("#project-settings-name"), "Cannot leave Usage");
  assert(body.scrollTop === 0, "Section reused the Usage offset");
  dialog.querySelector('[data-tab="usage"]').click();
  await until(() => body.querySelector("#project-usage-heading"), "Cannot reopen Usage");
  return { width: innerWidth, height: innerHeight, scrolled, transitionMs };
}
