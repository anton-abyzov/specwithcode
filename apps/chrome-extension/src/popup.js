import { replacesText, wirePairForm } from "./pair.js";
import { timingText } from "./status.js";

export const PHASE_TEXT = {
  not_paired: "Not paired",
  connecting: "Connecting…",
  reconnecting: "Reconnecting…",
  connected: "Connected: agents can use this profile",
  disconnected: "Not connected: agents cannot use this profile",
  rejected: "Not connected: pairing code not accepted",
  paused: "Paused",
};

const $ = (id) => document.getElementById(id);

function send(message) {
  return chrome.runtime.sendMessage(message);
}

let renaming = false;
let lastPhase = null;
let renameTouched = false;

const form = wirePairForm(document, {
  onPaired: () => refresh(),
});

function syncRenameUi(state, paired) {
  const mustName = paired && state.needsName === true;
  const showForm = mustName || (paired && renaming);
  $("rename-form").hidden = !showForm;
  $("name-needed").hidden = !mustName;
  $("rename-toggle").hidden = !paired || mustName || renaming;
  $("rename-cancel").hidden = mustName;
  if (showForm && !renameTouched) {
    const input = $("rename-input");
    const next = state.needsName ? "" : (state.label ?? "");
    if (input.value !== next) input.value = next;
  }
  $("rename-save").disabled = !$("rename-input").value.trim();
}

function syncRepairDetails(state, paired) {
  const details = $("repair-details");
  const summary = $("repair-summary");
  if (!paired) {
    summary.hidden = true;
    details.open = true;
    return;
  }
  summary.hidden = false;
  if (state.phase === "rejected" && lastPhase !== "rejected") {
    details.open = true;
  } else if (lastPhase === null || lastPhase === "not_paired") {
    details.open = state.phase === "rejected";
  }
}

export function applyState(state) {
  // The popup always shows real connection state (e.g. Reconnecting… during the badge grace window).
  const phase = state.phase ?? "not_paired";
  $("status").textContent = PHASE_TEXT[phase] ?? phase;
  $("status").dataset.phase = phase;
  $("detail").textContent = state.message ?? "";
  $("timing").textContent = timingText(state);
  const paired = phase !== "not_paired";
  $("paired").hidden = !paired;
  $("label-value").textContent = state.label || "No name yet";
  $("machine-value").textContent = state.machine || "This computer";
  $("tabs-value").textContent = String(state.attachedTabs ?? 0);
  $("pause").textContent = phase === "paused" ? "Resume" : "Pause";
  $("pause").dataset.paused = phase === "paused" ? "true" : "false";
  syncRenameUi(state, paired);
  syncRepairDetails(state, paired);
  const replaces = replacesText(state);
  $("replaces").textContent = replaces;
  $("replaces").hidden = !replaces;
  $("pair-button").textContent = paired ? "Pair again" : "Pair this profile";
  form.prefill(state);
  lastPhase = phase;
}

async function refresh() {
  const response = await send({ type: "status" });
  const state = response?.state ?? { phase: "not_paired" };
  applyState(state);
}

$("rename-toggle").addEventListener("click", () => {
  renaming = true;
  renameTouched = false;
  $("rename-error").textContent = "";
  $("rename-form").hidden = false;
  $("rename-toggle").hidden = true;
  $("rename-cancel").hidden = false;
  const current = $("label-value").textContent;
  $("rename-input").value = current === "No name yet" ? "" : current;
  $("rename-save").disabled = !$("rename-input").value.trim();
  $("rename-input").focus();
});

$("rename-cancel").addEventListener("click", () => {
  renaming = false;
  renameTouched = false;
  $("rename-error").textContent = "";
  void refresh();
});

$("rename-input").addEventListener("input", () => {
  renameTouched = true;
  $("rename-save").disabled = !$("rename-input").value.trim();
});

for (const chip of document.querySelectorAll("[data-rename-suggestion]")) {
  chip.addEventListener("click", () => {
    $("rename-input").value = chip.dataset.renameSuggestion;
    renameTouched = true;
    $("rename-save").disabled = false;
    $("rename-save").focus();
  });
}

$("rename-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const label = $("rename-input").value.trim();
  if (!label) return;
  $("rename-error").textContent = "";
  $("rename-save").disabled = true;
  const response = await send({ type: "rename", label }).catch((failure) => ({
    ok: false,
    error: failure?.message,
  }));
  if (!response?.ok) {
    $("rename-error").textContent = response?.error ?? "Could not save name.";
    $("rename-save").disabled = false;
    return;
  }
  renaming = false;
  renameTouched = false;
  await refresh();
});

$("reconnect").addEventListener("click", async () => {
  await send({ type: "reconnect" });
  await refresh();
});

$("pause").addEventListener("click", async () => {
  await send({ type: "pause", paused: $("pause").dataset.paused !== "true" });
  await refresh();
});

$("unpair").addEventListener("click", async () => {
  renaming = false;
  renameTouched = false;
  await send({ type: "unpair" });
  await refresh();
});

void refresh();
setInterval(() => void refresh(), 1_000);
