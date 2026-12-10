/**
 * SpecWithCode Browser service worker.
 *
 * Holds one WebSocket to the SpecWithCode service on this computer
 * (ws://127.0.0.1:<port>/api/browser-relay), proves itself with the pairing
 * token, and then answers allow-listed chrome.* calls through RelayConnection.
 * Reconnects on its own while paired; nothing leaves this computer.
 */

import { PROTOCOL_VERSION, parsePairingCode } from "./pairing.js";
import { RelayConnection } from "./relayConnection.js";
import { badgeFor, titleFor } from "./status.js";
import { AgentTabGroups, cleanupStaleGroups, filterTabsInOurGroups } from "./tabGroup.js";

const KEEPALIVE_MS = 15_000;
/** With a service that answers pings, this many missed pongs in a row means the socket is dead. */
const MISSED_PONGS_LIMIT = 3;
const HANDSHAKE_TIMEOUT_MS = 8_000;
/** Brief reconnects keep showing ON on the badge so transient drops do not flash red OFF. */
const BADGE_GRACE_MS = 5_000;
/** Backoff resets only after a connection stays healthy this long (or receives a pong). */
const STABLE_CONNECTION_MS = 15_000;
const RETRY_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 30_000];
/**
 * A rejected code is retried slowly instead of never: another SpecWithCode server can hold the
 * port for a moment while the real one restarts. The service still checks the token, so a code
 * that was reset keeps being refused.
 */
const REJECTED_RETRY_DELAYS_MS = [30_000, 60_000, 120_000, 300_000];
/** Opening the popup on a disconnected/rejected profile tries once, no faster than this. */
const POPUP_RETRY_MS = 10_000;
const WATCHDOG_ALARM = "specwithcode-reconnect";
/** The service closes with this code when the pairing token is wrong or was reset. */
const CLOSE_REJECTED = 4401;
/** The service closes with this code when it accepts only the Chrome Web Store copy. */
const CLOSE_NOT_ALLOWED = 4403;
/** The service closes with this code when another socket for the same profile took over. */
const CLOSE_REPLACED = 4409;
const REPLACED_WINDOW_MS = 120_000;
const REPLACED_STOP_LIMIT = 2;
const MAX_RECONNECT_LOG = 20;
const PAIR_PAGE = "src/pair.html";

const state = {
  /** "not_paired" | "connecting" | "connected" | "reconnecting" | "disconnected" | "rejected" | "paused" */
  phase: "not_paired",
  message: "",
  machine: "",
  label: "",
  connectedAt: null,
  attachedTabs: 0,
  /** When a welcome last arrived, kept across worker restarts. */
  lastConnectedAt: null,
  /** When the profile stopped being usable after it was connected. */
  disconnectedAt: null,
  /** When the next automatic attempt is due, or null. */
  nextRetryAt: null,
  /** True when repeated 4409 closes stopped automatic retries until the user reconnects. */
  conflictStopped: false,
  /** How many times this browser session reconnected after its first connection. */
  reconnectCount: 0,
};

let socket = null;
let relay = null;
let groups = null;
let keepalive = null;
let retryTimer = null;
let graceTimer = null;
let graceUntil = 0;
let stableTimer = null;
let retryIndex = 0;
let rejectedIndex = 0;
let lastPopupRetryAt = 0;
let connectCount = 0;
let connecting = false;
let serverSupportsLiveRename = false;
/** Browser-session nonce in chrome.storage.session; survives SW restarts, clears on Chrome restart. */
let sessionId = "";
/** Agent tab ids held in our SpecWithCode tab group during this browser session. */
let persistedAgentTabs = new Set();
/** Timestamps of recent 4409 closes within REPLACED_WINDOW_MS. */
let replacedTimestamps = [];
/** Rolling diagnostic log of recent lifecycle transitions (never contains tokens). */
let reconnectLog = [];
/** The phase the badge shows; brief reconnects keep ON during the grace window. */
let shownPhase = "not_paired";
/** Bumped by every teardown; an attempt from an older generation gives up quietly. */
let generation = 0;
/** Tracks in-flight tab-group creation/naming across transient teardowns so reconnect pruning waits for it. */
let pendingGroupWork = Promise.resolve();
const PENDING_GROUP_WAIT_MS = 2_000;

function waitForPendingGroupWork(timeoutMs = PENDING_GROUP_WAIT_MS) {
  let timer;
  const settled = pendingGroupWork.then(
    () => true,
    () => true,
  );
  return Promise.race([
    settled,
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function targetTabIdsForCommand(method, args) {
  if (
    method === "chrome.debugger.attach" ||
    method === "chrome.debugger.detach" ||
    method === "chrome.debugger.sendCommand"
  ) {
    const id = args[0]?.tabId;
    return typeof id === "number" ? [id] : [];
  }
  if (method === "chrome.tabs.get" || method === "chrome.tabs.update") {
    return typeof args[0] === "number" ? [args[0]] : [];
  }
  if (method === "chrome.tabs.remove") {
    if (Array.isArray(args[0])) return args[0].filter((id) => typeof id === "number");
    return typeof args[0] === "number" ? [args[0]] : [];
  }
  return [];
}

/** A profile name, trimmed and bounded. Empty means the person has not named it yet. */
function cleanLabel(label) {
  return typeof label === "string" ? label.trim().slice(0, 60) : "";
}

/**
 * A name agents cannot tell apart: none, "Chrome" (the default before 1.0.7, numbered by the
 * service when repeated) or the service's "Unnamed profile". The app's list uses the same rule.
 */
function needsName(label) {
  const name = cleanLabel(label);
  return !name || /^(Chrome|Unnamed profile)( \(\d+\))?$/.test(name);
}

function requireLabel(label) {
  const name = cleanLabel(label);
  if (!name) throw new Error("Give this profile a name first, so agents can tell it apart.");
  if (needsName(name)) throw new Error(`Pick a name agents can tell apart, not "${name}".`);
  return name;
}

let pairTabOpening = null;
/**
 * Shows the extension's own pairing page, keeping one pairing tab: an open one is brought to the
 * front instead of opening another. Claimed before the first await, like connect().
 */
function openPairingPage() {
  if (pairTabOpening) return pairTabOpening;
  pairTabOpening = (async () => {
    const url = chrome.runtime.getURL(PAIR_PAGE);
    const tabs = await chrome.tabs.query({}).catch(() => []);
    // The newest pairing tab stays, the rule keepOnePairingTab follows too.
    const open = tabs
      .filter((tab) => typeof tab.url === "string" && tab.url.startsWith(url))
      .sort((a, b) => b.id - a.id);
    const [keep, ...extra] = open;
    if (extra.length) await chrome.tabs.remove(extra.map((tab) => tab.id)).catch(() => {});
    if (keep) {
      await chrome.tabs.update(keep.id, { active: true }).catch(() => {});
      if (keep.windowId !== undefined)
        await chrome.windows?.update(keep.windowId, { focused: true }).catch(() => {});
      return keep.id;
    }
    const tab = await chrome.tabs.create({ url, active: true });
    return tab?.id;
  })().finally(() => {
    pairTabOpening = null;
  });
  return pairTabOpening;
}

/**
 * A pairing page just loaded: close older pairing tabs, so one stays. Only tabs with a lower id
 * close, so two pages loading together (a restored session) never close each other.
 */
async function keepOnePairingTab(tabId) {
  if (tabId === undefined) return;
  const url = chrome.runtime.getURL(PAIR_PAGE);
  const tabs = await chrome.tabs.query({}).catch(() => []);
  const others = tabs.filter(
    (tab) => tab.id < tabId && typeof tab.url === "string" && tab.url.startsWith(url),
  );
  if (others.length) await chrome.tabs.remove(others.map((tab) => tab.id)).catch(() => {});
}

async function readSettings() {
  const stored = await chrome.storage.local.get(["pairing", "label", "paused", "instanceId"]);
  // Store installs share one extension id across Chrome profiles; this id tells them apart.
  let instanceId = stored.instanceId;
  if (typeof instanceId !== "string" || !instanceId) {
    instanceId = crypto.randomUUID();
    await chrome.storage.local.set({ instanceId });
  }
  return {
    instanceId,
    pairing: stored.pairing ?? null,
    label: cleanLabel(stored.label),
    paused: stored.paused === true,
  };
}

function recordLog(event, extra = {}) {
  reconnectLog.push({ at: Date.now(), event, ...extra });
  if (reconnectLog.length > MAX_RECONNECT_LOG)
    reconnectLog = reconnectLog.slice(reconnectLog.length - MAX_RECONNECT_LOG);
  Promise.resolve(chrome.storage.session?.set({ reconnectLog })).catch(() => {});
}

function persistAgentTabs() {
  Promise.resolve(chrome.storage.session?.set({ agentTabIds: [...persistedAgentTabs] })).catch(
    () => {},
  );
}

async function ensureSessionId() {
  if (sessionId) return sessionId;
  const stored = await Promise.resolve(chrome.storage.session?.get(["sessionId"])).catch(
    () => null,
  );
  if (typeof stored?.sessionId === "string" && stored.sessionId) {
    sessionId = stored.sessionId;
    return sessionId;
  }
  sessionId = crypto.randomUUID();
  await Promise.resolve(chrome.storage.session?.set({ sessionId })).catch(() => {});
  return sessionId;
}

function classifyCloseReason(code, reason) {
  if (reason === "unpaired") return "unpaired";
  if (reason === "paused") return "paused";
  if (reason === "no heartbeat") return "no_heartbeat";
  if (reason === "handshake timeout") return "handshake_timeout";
  if (reason === "reconnect" || reason === "reconnect requested") return "reconnect_requested";
  if (code === CLOSE_REPLACED) return "replaced";
  if (code === CLOSE_REJECTED) return "rejected";
  if (code === CLOSE_NOT_ALLOWED) return "not_allowed";
  if (code === 1000) return "normal";
  if (code === 1001) return "going_away";
  if (code === 1006) return "abnormal";
  return "peer_closed";
}

function persistStatus() {
  const status = {
    phase: state.phase,
    message: state.message,
    lastConnectedAt: state.lastConnectedAt,
    disconnectedAt: state.disconnectedAt,
    nextRetryAt: state.nextRetryAt,
    retryIndex,
    rejectedIndex,
    connectCount,
    reconnectCount: state.reconnectCount,
    replacedTimestamps,
    conflictStopped: state.conflictStopped,
  };
  Promise.resolve(chrome.storage.session?.set({ status })).catch(() => {});
}

function render() {
  const badge = badgeFor(shownPhase);
  chrome.action.setBadgeText({ text: badge.text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color: badge.color }).catch(() => {});
  chrome.action.setTitle({ title: titleFor({ ...state, phase: shownPhase }) }).catch(() => {});
}

function clearGraceTimer() {
  if (graceTimer) clearTimeout(graceTimer);
  graceTimer = null;
  graceUntil = 0;
}

function armGraceWindow() {
  if (graceTimer && Date.now() < graceUntil) return;
  clearGraceTimer();
  graceUntil = Date.now() + BADGE_GRACE_MS;
  graceTimer = setTimeout(() => {
    graceTimer = null;
    graceUntil = 0;
    if (
      state.phase === "reconnecting" ||
      state.phase === "connecting" ||
      state.phase === "disconnected"
    ) {
      shownPhase = "disconnected";
      render();
    }
  }, BADGE_GRACE_MS);
}

function setPhase(phase, message = "") {
  const was = state.phase;
  state.phase = phase;
  state.message = message;
  const inGrace = shownPhase === "connected" && Date.now() < graceUntil;
  if (phase === "connected") {
    clearGraceTimer();
    state.lastConnectedAt = Date.now();
    state.disconnectedAt = null;
    state.nextRetryAt = null;
    state.conflictStopped = false;
    shownPhase = "connected";
  } else if (phase === "reconnecting") {
    if (was === "connected") state.disconnectedAt = Date.now();
    // Brief reconnects keep showing ON on the badge for BADGE_GRACE_MS so quick drops don't flash red OFF.
    if (shownPhase === "connected") {
      armGraceWindow();
    } else {
      shownPhase = "disconnected";
    }
  } else if (phase === "paused" || phase === "not_paired") {
    if (was === "connected") state.disconnectedAt = Date.now();
    clearGraceTimer();
    state.nextRetryAt = null;
    shownPhase = phase;
  } else if (phase === "connecting") {
    if (was === "connected") state.disconnectedAt = Date.now();
    // Keep ON during an active grace window, or keep OFF/! during a retry after failure.
    if (shownPhase === "connected") {
      armGraceWindow();
    } else if (shownPhase !== "disconnected" && shownPhase !== "rejected") {
      shownPhase = "connecting";
    }
  } else if (phase === "disconnected" && !state.conflictStopped && inGrace) {
    // A failed retry inside the 5s grace window keeps ON until the grace deadline expires.
  } else {
    if (was === "connected") state.disconnectedAt = Date.now();
    clearGraceTimer();
    shownPhase = phase;
  }
  render();
  persistStatus();
}

function stopKeepalive() {
  if (keepalive) clearInterval(keepalive);
  keepalive = null;
  if (stableTimer) clearTimeout(stableTimer);
  stableTimer = null;
}

function teardown(reason, { preserveGroups = false } = {}) {
  stopKeepalive();
  generation += 1;
  connecting = false;
  serverSupportsLiveRename = false;
  const current = socket;
  socket = null;
  // Dispose groups BEFORE relay.close() so relay's onTabDetached callbacks during teardown
  // do not ungroup tabs we are preserving across a transient reconnect.
  const currentGroups = groups;
  groups = null;
  if (currentGroups) {
    currentGroups.dispose({ ungroup: !preserveGroups });
    const work = Promise.resolve(currentGroups.whenIdle()).catch(() => {});
    pendingGroupWork = pendingGroupWork.then(
      () => work,
      () => work,
    );
  }
  if (!preserveGroups) {
    persistedAgentTabs.clear();
    persistAgentTabs();
    // Even if groups was null (e.g. paused/unpaired during backoff), clear any preserved SpecWithCode group.
    if (!currentGroups) {
      void cleanupStaleGroups(chrome, []).catch(() => {});
      void pendingGroupWork.then(() => cleanupStaleGroups(chrome, [])).catch(() => {});
    }
  }
  relay?.close(reason);
  relay = null;
  state.attachedTabs = 0;
  state.connectedAt = null;
  if (current && current.readyState <= 1) {
    try {
      current.close(1000, reason);
    } catch {
      // Already closed.
    }
  }
}

function clearRetry() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  state.nextRetryAt = null;
}

function applyJitter(baseMs) {
  // ±20% jitter so competing retries spread out smoothly.
  const factor = 0.8 + Math.random() * 0.4;
  return Math.max(250, Math.round(baseMs * factor));
}

function armRetry(delay) {
  if (retryTimer) clearTimeout(retryTimer);
  state.nextRetryAt = Date.now() + delay;
  // Chrome may stop the worker before a long timer fires; the watchdog alarm then retries.
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void connect();
  }, delay);
  render();
  persistStatus();
}

function scheduleRetry() {
  if (retryTimer || state.conflictStopped) return;
  if (state.phase === "rejected") {
    // Step first: armRetry persists rejectedIndex, and a restarted worker resumes from it.
    const step = rejectedIndex++;
    const delays = REJECTED_RETRY_DELAYS_MS;
    const delay = delays[Math.min(step, delays.length - 1)];
    recordLog("retry_scheduled", { phase: "rejected", attempt: step + 1, delayMs: delay });
    return armRetry(delay);
  }
  const step = retryIndex++;
  const base = RETRY_DELAYS_MS[Math.min(step, RETRY_DELAYS_MS.length - 1)];
  const delay = applyJitter(base);
  recordLog("retry_scheduled", { phase: state.phase, attempt: step + 1, delayMs: delay });
  armRetry(delay);
}

/** The service stopped answering pings: drop the socket now instead of waiting for TCP. */
function dropSilentSocket() {
  const durationMs = state.connectedAt ? Math.max(0, Date.now() - state.connectedAt) : 0;
  recordLog("heartbeat_timeout", {
    code: 1000,
    reason: "no heartbeat",
    durationMs,
    missedPongs: MISSED_PONGS_LIMIT,
  });
  teardown("no heartbeat", { preserveGroups: true });
  setPhase("reconnecting", "SpecWithCode stopped answering. Reconnecting…");
  scheduleRetry();
}

async function connect() {
  // Startup, the watchdog and the popup can all call this at once. Claim the attempt before the
  // first await, or each caller opens its own socket and the service replaces one with another.
  if (connecting || socket) return;
  connecting = true;
  clearRetry();
  const run = generation;
  const settings = await readSettings().catch(() => null);
  if (run !== generation) return;
  if (!settings) {
    connecting = false;
    setPhase("disconnected", "Could not read this profile's settings.");
    return scheduleRetry();
  }
  state.label = settings.label;
  state.machine = settings.pairing?.machine ?? "";
  if (!settings.pairing) {
    connecting = false;
    void cleanupStaleGroups(chrome, [], () => run === generation);
    return setPhase("not_paired");
  }
  if (settings.paused) {
    connecting = false;
    void cleanupStaleGroups(chrome, [], () => run === generation);
    return setPhase("paused", "Paused. Agents cannot use this profile.");
  }
  state.machine = settings.pairing.machine ?? "";
  setPhase("connecting");
  const currentSessionId = await ensureSessionId();
  if (run !== generation) return;
  // Wait (bounded) for any in-flight tab-group naming from a prior transient disconnect before pruning.
  const groupWorkSettled = await waitForPendingGroupWork();
  if (run !== generation) return;
  // Prune any tab the user closed or dragged out of our SpecWithCode group while disconnected.
  // If group naming is still in flight after the bounded wait, keep tabs still inside an unnamed
  // group so hello preserves ownership while still pruning closed/ungrouped/moved tabs.
  if (persistedAgentTabs.size > 0) {
    const valid = await filterTabsInOurGroups(chrome, [...persistedAgentTabs], {
      allowPendingUnnamed: !groupWorkSettled,
    });
    if (run !== generation) return;
    if (valid.length !== persistedAgentTabs.size) {
      persistedAgentTabs = new Set(valid);
      persistAgentTabs();
    }
  }
  let ws;
  try {
    ws = new WebSocket(settings.pairing.relayUrl);
  } catch (error) {
    connecting = false;
    setPhase("disconnected", error?.message ?? "Could not open the connection.");
    return scheduleRetry();
  }
  socket = ws;
  let welcomed = false;
  /** The service answers pings (it said so in welcome); older services never do. */
  let heartbeat = false;
  let awaitingPong = false;
  let missedPongs = 0;
  let lastTickAt = 0;
  /** A socket a teardown replaced must not touch the state of the one that followed it. */
  const stale = () => socket !== ws;
  const handshakeTimer = setTimeout(() => {
    if (!welcomed) ws.close(1000, "handshake timeout");
  }, HANDSHAKE_TIMEOUT_MS);

  ws.addEventListener("open", () => {
    if (stale()) return;
    ws.send(
      JSON.stringify({
        method: "hello",
        params: {
          protocol: PROTOCOL_VERSION,
          token: settings.pairing.token,
          label: settings.label,
          extensionVersion: chrome.runtime.getManifest().version,
          extensionId: chrome.runtime.id,
          instanceId: settings.instanceId,
          sessionId: currentSessionId,
          agentTabs: [...persistedAgentTabs],
          userAgent: navigator.userAgent,
        },
      }),
    );
  });

  ws.addEventListener("message", (event) => {
    if (stale()) return;
    let message;
    try {
      message = JSON.parse(String(event.data));
    } catch {
      return;
    }
    // Any message proves the service is alive.
    awaitingPong = false;
    missedPongs = 0;
    if (message?.method === "pong") {
      if (retryIndex > 0) {
        retryIndex = 0;
        persistStatus();
      }
      return;
    }
    if (message?.method === "welcome" && !welcomed) {
      welcomed = true;
      clearTimeout(handshakeTimer);
      connecting = false;
      rejectedIndex = 0;
      heartbeat = message.params?.heartbeat === true;
      serverSupportsLiveRename = message.params?.liveRename === true;
      if (typeof message.params?.machine === "string" && message.params.machine)
        state.machine = message.params.machine;
      state.connectedAt = Date.now();
      connectCount += 1;
      const isReconnect = connectCount > 1;
      if (isReconnect) state.reconnectCount += 1;
      // Reset retryIndex only once the connection stays healthy so rapid 4409 churn cannot zero backoff.
      if (stableTimer) clearTimeout(stableTimer);
      stableTimer = setTimeout(() => {
        stableTimer = null;
        if (state.phase === "connected" && retryIndex > 0) {
          retryIndex = 0;
          persistStatus();
        }
      }, STABLE_CONNECTION_MS);
      const keptAgentTabs = Array.isArray(message.params?.keptAgentTabs)
        ? message.params.keptAgentTabs.filter((id) => Number.isInteger(id) && id > 0)
        : [];
      persistedAgentTabs = new Set(keptAgentTabs);
      persistAgentTabs();
      const pendingRestored = new Set(keptAgentTabs);
      const rejectedRestored = new Set();
      let reconcileDone = Promise.resolve();
      groups = new AgentTabGroups({
        label: settings.label,
        onTabReleased: (tabId) => {
          if (pendingRestored.has(tabId)) rejectedRestored.add(tabId);
          persistedAgentTabs.delete(tabId);
          persistAgentTabs();
          relay?.detachTab(tabId);
        },
      });
      if (keptAgentTabs.length) groups.adopt(keptAgentTabs);
      // Ungroup any leftover SpecWithCode group tabs the service did not keep (e.g. after server
      // restart). Use a live ownership predicate + socket check so tabs attached while group
      // membership queries are pending are never ungrouped.
      const isKeptLive = (id) => persistedAgentTabs.has(id);
      const isCurrentSocket = () => socket === ws;
      void cleanupStaleGroups(chrome, isKeptLive, isCurrentSocket).catch(() => {});
      relay = new RelayConnection(ws, {
        beforeCommand: async (method, args) => {
          const tabIds = targetTabIdsForCommand(method, args);
          if (!tabIds.length) return;
          if (tabIds.some((id) => pendingRestored.has(id))) await reconcileDone;
          if (stale()) throw new Error("Connection closed.");
          if (tabIds.some((id) => rejectedRestored.has(id))) {
            throw new Error("Tab was removed from the SpecWithCode group.");
          }
        },
        onTabAttached: (tabId) => {
          state.attachedTabs = relay?.attachedTabs.size ?? 0;
          persistedAgentTabs.add(tabId);
          persistAgentTabs();
          void groups?.add(tabId);
        },
        onTabDetached: (tabId) => {
          state.attachedTabs = relay?.attachedTabs.size ?? 0;
          // Ignore detach callbacks emitted during transient teardown (groups is already null).
          if (groups) {
            persistedAgentTabs.delete(tabId);
            persistAgentTabs();
            groups.remove(tabId);
          }
        },
      });
      // Reconcile restored tabs after listeners are installed: if the user dragged a tab out or
      // closed it during the WebSocket handshake, release it on the service immediately and block
      // any command targeting it while the check is in flight. Fail closed on error.
      const currentRelay = relay;
      const currentGroups = groups;
      const releaseInvalid = (validSet, targets = keptAgentTabs) => {
        if (socket !== ws || relay !== currentRelay) return;
        let changed = false;
        for (const tabId of targets) {
          if (!validSet.has(tabId)) {
            changed = true;
            rejectedRestored.add(tabId);
            persistedAgentTabs.delete(tabId);
            // Tab is no longer in our SpecWithCode group; release ownership without ungrouping
            // so we never pull a tab out of a user's own tab group.
            currentGroups.remove(tabId, { ungroup: false });
            currentRelay.detachTab(tabId);
          }
        }
        if (changed) persistAgentTabs();
      };
      if (keptAgentTabs.length) {
        reconcileDone = waitForPendingGroupWork()
          .then((settled) =>
            filterTabsInOurGroups(chrome, keptAgentTabs, { allowPendingUnnamed: !settled }),
          )
          .then((stillInGroup) => releaseInvalid(new Set(stillInGroup)))
          .catch(() => releaseInvalid(new Set()))
          .finally(() => {
            pendingRestored.clear();
          });
      }
      // Once any in-flight group naming from a prior disconnect truly settles, strictly verify
      // provisionally kept tabs (requiring our group title) and clean up any orphaned groups.
      void pendingGroupWork
        .then(async () => {
          if (!isCurrentSocket()) return;
          if (!groupWorkSettled && keptAgentTabs.length) {
            const remaining = keptAgentTabs.filter((id) => persistedAgentTabs.has(id));
            if (remaining.length) {
              try {
                const titled = await filterTabsInOurGroups(chrome, remaining);
                releaseInvalid(new Set(titled), remaining);
              } catch {
                releaseInvalid(new Set(), remaining);
              }
            }
          }
          if (!isCurrentSocket()) return;
          await cleanupStaleGroups(chrome, isKeptLive, isCurrentSocket);
        })
        .catch(() => {});
      // A live socket with traffic every 15s stays well inside MV3's 30s idle cutoff.
      lastTickAt = Date.now();
      keepalive = setInterval(() => {
        if (ws.readyState !== 1) return;
        const now = Date.now();
        // A long gap means the computer slept: ask again instead of judging pings sent before it.
        if (now - lastTickAt > KEEPALIVE_MS * 2) {
          awaitingPong = false;
          missedPongs = 0;
        }
        lastTickAt = now;
        if (heartbeat && awaitingPong) {
          missedPongs += 1;
          if (missedPongs >= MISSED_PONGS_LIMIT) return dropSilentSocket();
        }
        ws.send(JSON.stringify({ method: "ping" }));
        if (heartbeat) awaitingPong = true;
      }, KEEPALIVE_MS);
      recordLog(isReconnect ? "reconnected" : "connected", {
        keptAgentTabs: keptAgentTabs.length,
        reconnectCount: state.reconnectCount,
      });
      setPhase("connected");
      return;
    }
    if (message?.method === "release_tabs" && Array.isArray(message.params?.tabIds)) {
      let changed = false;
      for (const tabId of message.params.tabIds) {
        if (!Number.isInteger(tabId)) continue;
        if (persistedAgentTabs.delete(tabId)) changed = true;
        groups?.remove(tabId);
      }
      if (changed) persistAgentTabs();
      return;
    }
    if (message?.method === "renamed" && typeof message.params?.label === "string") {
      const confirmed = cleanLabel(message.params.label);
      if (confirmed && confirmed !== state.label) {
        state.label = confirmed;
        void chrome.storage.local.set({ label: confirmed });
        void groups?.setLabel(confirmed);
        render();
        persistStatus();
      }
      return;
    }
    if (message?.method === "reconnect") {
      const durationMs = state.connectedAt ? Math.max(0, Date.now() - state.connectedAt) : 0;
      recordLog("reconnect_requested", { code: 1000, reason: "reconnect_requested", durationMs });
      teardown("reconnect requested", { preserveGroups: true });
      retryIndex = 0;
      void connect();
    }
  });

  ws.addEventListener("close", (event) => {
    clearTimeout(handshakeTimer);
    if (stale()) return;
    const wasWelcomed = welcomed;
    const durationMs = state.connectedAt ? Math.max(0, Date.now() - state.connectedAt) : 0;
    const preserveGroups = event.code !== CLOSE_REJECTED && event.code !== CLOSE_NOT_ALLOWED;
    teardown("socket closed", { preserveGroups });
    recordLog("closed", {
      code: event.code ?? 0,
      reason: classifyCloseReason(event.code, event.reason),
      durationMs,
    });
    if (event.code === CLOSE_NOT_ALLOWED) {
      setPhase(
        "rejected",
        "SpecWithCode accepts only the extension from the Chrome Web Store. Install it from there, or turn on the developer switch in Settings > Machines > Chrome for a copy you loaded by hand.",
      );
      return scheduleRetry();
    }
    if (event.code === CLOSE_REJECTED) {
      setPhase(
        "rejected",
        "SpecWithCode did not accept this pairing code. Trying again on its own; if it keeps failing, copy the code again from SpecWithCode: first-run setup, or Settings > Machines > Chrome.",
      );
      return scheduleRetry();
    }
    if (event.code === CLOSE_REPLACED) {
      const now = Date.now();
      replacedTimestamps = replacedTimestamps.filter((t) => now - t < REPLACED_WINDOW_MS);
      replacedTimestamps.push(now);
      if (replacedTimestamps.length >= REPLACED_STOP_LIMIT) {
        state.conflictStopped = true;
        clearRetry();
        setPhase("disconnected", "Another copy of this profile is connected.");
        return;
      }
      // Escalate backoff without resetting retryIndex so two copies never fight in a tight loop.
      retryIndex = Math.max(retryIndex, 1);
      setPhase("reconnecting", "Connection replaced. Reconnecting…");
      return scheduleRetry();
    }
    const run = generation;
    void readSettings().then((current) => {
      // A reconnect, pair or pause started while settings were read; it owns the state now.
      if (run !== generation || socket || connecting) return;
      if (!current.pairing) return setPhase("not_paired");
      if (current.paused) return setPhase("paused", "Paused. Agents cannot use this profile.");
      if (wasWelcomed) {
        setPhase("reconnecting", "The connection to SpecWithCode closed. Reconnecting…");
      } else {
        setPhase(
          "disconnected",
          "SpecWithCode is not reachable. Is the app running on this computer?",
        );
      }
      scheduleRetry();
    });
  });
}

/** A person asked (Reconnect, Pair, opening the popup): try now, ignoring the backoff. */
function reconnectNow() {
  clearRetry();
  retryIndex = 0;
  rejectedIndex = 0;
  replacedTimestamps = [];
  state.conflictStopped = false;
  teardown("reconnect", { preserveGroups: true });
  return connect();
}

/** Status kept in chrome.storage.session, so a restarted worker still tells the truth. */
async function restoreStatus() {
  const stored = await Promise.resolve(
    chrome.storage.session?.get(["status", "sessionId", "agentTabIds", "reconnectLog"]),
  ).catch(() => null);
  if (typeof stored?.sessionId === "string" && stored.sessionId) sessionId = stored.sessionId;
  if (Array.isArray(stored?.agentTabIds))
    persistedAgentTabs = new Set(stored.agentTabIds.filter((id) => Number.isInteger(id) && id > 0));
  if (Array.isArray(stored?.reconnectLog))
    reconnectLog = stored.reconnectLog.slice(-MAX_RECONNECT_LOG);
  const status = stored?.status;
  if (!status || typeof status !== "object") return false;
  state.lastConnectedAt = status.lastConnectedAt ?? null;
  // The worker stopped while connected: the connection ended with it.
  state.disconnectedAt =
    status.phase === "connected" ? Date.now() : (status.disconnectedAt ?? null);
  retryIndex = Number.isInteger(status.retryIndex) ? status.retryIndex : 0;
  rejectedIndex = Number.isInteger(status.rejectedIndex) ? status.rejectedIndex : 0;
  connectCount = Number.isInteger(status.connectCount) ? status.connectCount : 0;
  state.reconnectCount = Number.isInteger(status.reconnectCount) ? status.reconnectCount : 0;
  replacedTimestamps = Array.isArray(status.replacedTimestamps) ? status.replacedTimestamps : [];
  state.conflictStopped = status.conflictStopped === true;
  if (state.conflictStopped) {
    setPhase("disconnected", status.message || "Another copy of this profile is connected.");
    return true;
  }
  if (status.phase === "rejected" && status.nextRetryAt > Date.now()) {
    // Still inside a rejected backoff: wait for it instead of trying on every worker start.
    setPhase("rejected", status.message ?? "");
    armRetry(status.nextRetryAt - Date.now());
    return true;
  }
  if (
    (status.phase === "reconnecting" || status.phase === "disconnected") &&
    status.nextRetryAt > Date.now()
  ) {
    setPhase(status.phase, status.message ?? "");
    armRetry(status.nextRetryAt - Date.now());
    return true;
  }
  return false;
}

/** The stored name and pairing, read once when the worker starts. */
const loaded = Promise.resolve(chrome.storage.local.get(["pairing", "label", "paused"]))
  .then((stored) => {
    if (!state.label) state.label = cleanLabel(stored.label);
    if (!state.machine) state.machine = stored.pairing?.machine ?? "";
    // Paired but not yet trying: say so, instead of "not paired", until connect() takes over.
    if (stored.pairing && stored.paused !== true && state.phase === "not_paired")
      setPhase("connecting");
  })
  .catch(() => {});

const ready = restoreStatus()
  .catch(() => false)
  .then((waiting) => {
    if (!waiting) void connect();
  });

/** Answers the popup and the pairing page; wakes disconnected/rejected profiles without touching reconnecting backoff. */
function answerStatus(sendResponse) {
  if (
    (state.phase === "disconnected" || state.phase === "rejected") &&
    !state.conflictStopped &&
    replacedTimestamps.length === 0 &&
    !socket &&
    !connecting &&
    Date.now() - lastPopupRetryAt >= POPUP_RETRY_MS
  ) {
    lastPopupRetryAt = Date.now();
    clearRetry();
    void connect();
  }
  sendResponse({
    ok: true,
    state: {
      ...state,
      shownPhase,
      needsName: needsName(state.label),
      reconnectLog: [...reconnectLog],
      now: Date.now(),
    },
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const respond = (promise) => {
    promise.then(
      (value) => sendResponse({ ok: true, ...value }),
      (error) => sendResponse({ ok: false, error: error?.message ?? String(error) }),
    );
    return true;
  };
  switch (message?.type) {
    case "status":
      // A cold worker reads this profile's settings first, so the name and pairing are true.
      void loaded.then(() => answerStatus(sendResponse));
      return true;
    case "pair":
      return respond(
        (async () => {
          const label = requireLabel(message.label);
          const pairing = parsePairingCode(message.code);
          await chrome.storage.local.set({ pairing, label, paused: false });
          await reconnectNow();
          return {};
        })(),
      );
    case "rename":
      return respond(
        (async () => {
          const label = requireLabel(message.label);
          await chrome.storage.local.set({ label });
          state.label = label;
          void groups?.setLabel(label);
          if (
            socket &&
            socket.readyState === 1 &&
            state.phase === "connected" &&
            serverSupportsLiveRename
          ) {
            socket.send(JSON.stringify({ method: "rename", params: { label } }));
            render();
            persistStatus();
            return { label };
          }
          await reconnectNow();
          return { label };
        })(),
      );
    case "pause":
      return respond(
        (async () => {
          await chrome.storage.local.set({ paused: message.paused === true });
          if (message.paused === true) {
            const durationMs = state.connectedAt ? Math.max(0, Date.now() - state.connectedAt) : 0;
            recordLog("paused", { code: 1000, reason: "paused", durationMs });
            clearRetry();
            teardown("paused", { preserveGroups: false });
            setPhase("paused", "Paused. Agents cannot use this profile.");
            return {};
          }
          recordLog("resumed");
          await reconnectNow();
          return {};
        })(),
      );
    case "unpair":
      return respond(
        (async () => {
          const durationMs = state.connectedAt ? Math.max(0, Date.now() - state.connectedAt) : 0;
          recordLog("unpaired", { code: 1000, reason: "unpaired", durationMs });
          await chrome.storage.local.remove(["pairing"]);
          clearRetry();
          replacedTimestamps = [];
          state.conflictStopped = false;
          teardown("unpaired", { preserveGroups: false });
          setPhase("not_paired");
          return {};
        })(),
      );
    case "reconnect": {
      const durationMs = state.connectedAt ? Math.max(0, Date.now() - state.connectedAt) : 0;
      recordLog("manual_reconnect", { code: 1000, reason: "reconnecting", durationMs });
      return respond(reconnectNow().then(() => ({})));
    }
    case "pairPageOpened":
      return respond(keepOnePairingTab(sender?.tab?.id).then(() => ({})));
  }
  return false;
});

chrome.alarms.create(WATCHDOG_ALARM, { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== WATCHDOG_ALARM) return;
  void ready.then(() => {
    if (socket || connecting || state.conflictStopped) return;
    if (state.nextRetryAt && Date.now() < state.nextRetryAt) return;
    void connect();
  });
});
chrome.runtime.onStartup.addListener(() => void ready.then(() => connect()));
chrome.runtime.onInstalled.addListener((details) => {
  // Only a first install opens the pairing page; an update or a Chrome update never does.
  if (details?.reason === "install") void openPairingPage().catch(() => {});
  void ready.then(() => connect());
});
