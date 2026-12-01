/**
 * Owned-tab registry behind chrome_close_tabs {mine: true}.
 *
 * Entries are scoped to the active relay token and live only in service-worker
 * memory, so an extension restart forgets them.
 */

import { getActiveToken } from '@/common/active-token';

const MAX_OWNED_TABS = 200;

let currentKey = '';
let ownedTabs = new Set<number>();

function resetForNewCaller(): void {
  const token = getActiveToken();
  if (!token || token === currentKey) return;
  currentKey = token;
  ownedTabs = new Set<number>();
}

export function recordOwnedTabs(tabIds: Array<number | undefined>): void {
  resetForNewCaller();
  for (const tabId of tabIds) {
    if (typeof tabId !== 'number') continue;
    ownedTabs.add(tabId);
    if (ownedTabs.size > MAX_OWNED_TABS) {
      const oldest = ownedTabs.values().next();
      if (!oldest.done) ownedTabs.delete(oldest.value);
    }
  }
}

export function getOwnedTabIds(): number[] {
  resetForNewCaller();
  return [...ownedTabs];
}

export function forgetOwnedTab(tabId: number): void {
  ownedTabs.delete(tabId);
}

export function clearOwnedTabs(): void {
  ownedTabs = new Set<number>();
}

if (typeof chrome !== 'undefined' && chrome.tabs?.onRemoved) {
  chrome.tabs.onRemoved.addListener(forgetOwnedTab);
}
