/**
 * Copyright (c) Microsoft Corporation.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * Modified for SpecWithCode: derived from packages/extension/src/connectedTabGroup.ts
 * in https://github.com/microsoft/playwright. Changes: plain JavaScript, one
 * group per window titled after the paired profile, and no connect page. See NOTICE.
 */

export const GROUP_TITLE_PREFIX = "SpecWithCode";

export function groupTitle(label) {
  return label ? `${GROUP_TITLE_PREFIX} · ${label}` : GROUP_TITLE_PREFIX;
}

const isOurTitle = (title) =>
  title === GROUP_TITLE_PREFIX || (title ?? "").startsWith(`${GROUP_TITLE_PREFIX} · `);

/**
 * Tracks tabs whose newly created SpecWithCode group is still awaiting its initial
 * `chrome.tabGroups.update({ title })` call (tabId -> groupId). Lets reconnect pruning
 * preserve that exact tab/group pair without accepting unrelated user unnamed groups.
 */
const pendingNamingByTab = new Map();

/**
 * Keeps every tab an agent controls in one visible tab group per window, so
 * the user always sees which tabs agents are using. Dragging a tab out of the
 * group hands it back to the user: the agent's debugger detaches from it.
 */
export class AgentTabGroups {
  constructor({ chrome: chromeApi = globalThis.chrome, label, onTabReleased } = {}) {
    this._chrome = chromeApi;
    this._label = label;
    this._onTabReleased = onTabReleased;
    this._tabs = new Set();
    /** Tabs being grouped now; their group may not carry its title yet. */
    this._adding = new Set();
    /** Adds run one at a time, so tabs opened together share one group per window. */
    this._queue = Promise.resolve();
    this._disposed = false;
    this._ungroupOnDispose = false;
    this._onUpdated = (tabId, changeInfo) => {
      if (this._disposed || !this._tabs.has(tabId) || changeInfo.groupId === undefined) return;
      if (this._adding.has(tabId)) return;
      void this._checkStillGrouped(tabId, changeInfo.groupId);
    };
    this._onRemoved = (tabId) => {
      if (this._disposed || !this._tabs.delete(tabId)) return;
      this._onTabReleased?.(tabId);
    };
    this._chrome.tabs.onUpdated.addListener(this._onUpdated);
    this._chrome.tabs.onRemoved?.addListener(this._onRemoved);
  }

  /** Resolves once all queued grouping/ungrouping operations have settled. */
  whenIdle() {
    return this._queue;
  }

  dispose({ ungroup = true } = {}) {
    this._disposed = true;
    this._ungroupOnDispose = ungroup === true;
    this._chrome.tabs.onUpdated.removeListener(this._onUpdated);
    this._chrome.tabs.onRemoved?.removeListener(this._onRemoved);
    const tabs = [...this._tabs];
    this._tabs.clear();
    if (ungroup && tabs.length) {
      // Wait for any in-flight _group() call before ungrouping so a late add() cannot re-group a tab.
      const run = () => Promise.resolve(this._chrome.tabs.ungroup(tabs)).catch(() => {});
      this._queue = this._queue.then(run, run);
    }
  }

  /** Adopt agent tabs restored by the service on reconnect without re-creating their group. */
  adopt(tabIds) {
    if (this._disposed) return;
    for (const tabId of tabIds) this._tabs.add(tabId);
  }

  /** Update the visible group title in place when the profile is renamed live. */
  async setLabel(label) {
    if (this._disposed) return;
    const prevTitle = groupTitle(this._label);
    this._label = label;
    const nextTitle = groupTitle(label);
    if (prevTitle === nextTitle) return;
    try {
      const all = await this._chrome.tabGroups.query({});
      const ours = all.filter((g) => g.title === prevTitle || isOurTitle(g.title));
      await Promise.all(ours.map((g) => this._chrome.tabGroups.update(g.id, { title: nextTitle })));
    } catch {
      // Updating group titles is best-effort.
    }
  }

  add(tabId) {
    if (this._disposed) return Promise.resolve();
    this._tabs.add(tabId);
    this._adding.add(tabId);
    const run = () => this._group(tabId).finally(() => this._adding.delete(tabId));
    const next = this._queue.then(run, run);
    this._queue = next.catch(() => {});
    return next;
  }

  async _group(tabId) {
    if (this._disposed || !this._tabs.has(tabId)) return;
    try {
      const tab = await this._chrome.tabs.get(tabId);
      if (this._disposed || !this._tabs.has(tabId)) return;
      const existing = await this._chrome.tabGroups.query({
        windowId: tab.windowId,
        title: groupTitle(this._label),
      });
      if (this._disposed || !this._tabs.has(tabId)) return;
      const groupId = await this._chrome.tabs.group(
        existing[0]
          ? { tabIds: [tabId], groupId: existing[0].id }
          : { tabIds: [tabId], createProperties: { windowId: tab.windowId } },
      );
      if (this._disposed) {
        if (this._ungroupOnDispose) {
          Promise.resolve(this._chrome.tabs.ungroup([tabId])).catch(() => {});
          return;
        }
        // Transient disconnect preserving groups: finish naming the newly created group.
        if (!existing[0]) {
          await this._nameGroup(tabId, groupId);
        }
        return;
      }
      if (!this._tabs.has(tabId)) {
        Promise.resolve(this._chrome.tabs.ungroup([tabId])).catch(() => {});
        return;
      }
      if (!existing[0]) await this._nameGroup(tabId, groupId);
    } catch {
      // Tab groups are a courtesy; a tab that cannot be grouped is still controlled.
    }
  }

  async _nameGroup(tabId, groupId) {
    pendingNamingByTab.set(tabId, groupId);
    try {
      await this._chrome.tabGroups.update(groupId, {
        title: groupTitle(this._label),
        color: "blue",
      });
    } finally {
      if (pendingNamingByTab.get(tabId) === groupId) pendingNamingByTab.delete(tabId);
    }
  }

  remove(tabId, { ungroup = true } = {}) {
    if (!this._tabs.delete(tabId)) return;
    if (ungroup) Promise.resolve(this._chrome.tabs.ungroup([tabId])).catch(() => {});
  }

  async _checkStillGrouped(tabId, groupId) {
    if (this._disposed) return;
    if (groupId !== -1) {
      try {
        const group = await this._chrome.tabGroups.get(groupId);
        if (isOurTitle(group.title)) return;
      } catch {
        return;
      }
    }
    if (this._disposed || !this._tabs.has(tabId)) return;
    this._tabs.delete(tabId);
    this._onTabReleased?.(tabId);
  }
}

/**
 * Keep only tab ids that still exist and still belong to a SpecWithCode tab group.
 * When `allowPendingUnnamed` is true, tabs still inside the specific unnamed group created by
 * this extension's in-flight naming call are provisionally kept while closed, ungrouped, or
 * moved-to-user-group tabs (including separate unnamed user groups) are pruned.
 */
export async function filterTabsInOurGroups(
  chromeApi = globalThis.chrome,
  tabIds = [],
  { allowPendingUnnamed = false } = {},
) {
  if (!tabIds.length) return [];
  try {
    // Snapshot pending (tabId -> groupId) pairs before querying groups so a naming call that
    // finishes between tabGroups.query() and tabs.get() is rechecked against its live group title.
    const pendingSnapshot = allowPendingUnnamed ? new Map(pendingNamingByTab) : null;
    const groups = await chromeApi.tabGroups.query({});
    const ourGroupIds = new Set(groups.filter((g) => isOurTitle(g.title)).map((g) => g.id));
    if (!ourGroupIds.size && !(pendingSnapshot && pendingSnapshot.size > 0)) return [];
    const kept = [];
    for (const tabId of tabIds) {
      try {
        const tab = await chromeApi.tabs.get(tabId);
        if (!tab) continue;
        if (ourGroupIds.has(tab.groupId)) {
          kept.push(tabId);
          continue;
        }
        if (allowPendingUnnamed && tab.groupId !== -1) {
          if (pendingNamingByTab.get(tabId) === tab.groupId) {
            kept.push(tabId);
          } else if (pendingSnapshot?.get(tabId) === tab.groupId) {
            try {
              const liveGroup =
                typeof chromeApi.tabGroups.get === "function"
                  ? await chromeApi.tabGroups.get(tab.groupId)
                  : (await chromeApi.tabGroups.query({})).find((g) => g.id === tab.groupId);
              if (liveGroup && isOurTitle(liveGroup.title)) kept.push(tabId);
            } catch {
              // Group no longer exists.
            }
          }
        }
      } catch {
        // Tab no longer exists.
      }
    }
    return kept;
  } catch {
    return [];
  }
}

/**
 * Ungroup agent groups a previous service worker left behind, keeping any ids in `keepTabIds`
 * (an iterable or a live `(tabId) => boolean` predicate checked right before ungrouping).
 */
export async function cleanupStaleGroups(
  chromeApi = globalThis.chrome,
  keepTabIds = [],
  shouldContinue = () => true,
) {
  try {
    const isKept =
      typeof keepTabIds === "function"
        ? keepTabIds
        : (() => {
            const keep = new Set(keepTabIds);
            return (id) => keep.has(id);
          })();
    if (!shouldContinue()) return;
    const groups = await chromeApi.tabGroups.query({});
    if (!shouldContinue()) return;
    const stale = groups.filter((group) => isOurTitle(group.title));
    const queried = (
      await Promise.all(stale.map((group) => chromeApi.tabs.query({ groupId: group.id })))
    ).flat();
    if (!shouldContinue()) return;
    const tabs = queried.map((tab) => tab.id).filter((id) => id !== undefined && !isKept(id));
    if (tabs.length) await chromeApi.tabs.ungroup(tabs);
  } catch {
    // Nothing to clean.
  }
}
