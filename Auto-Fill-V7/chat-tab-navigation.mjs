import { safeTabUrl } from './chat-sessions.mjs';

export function isApplyConfirmation(url) {
  try {
    const { hostname, pathname } = new URL(url);
    return /(?:^|\.)naukri\.com$/i.test(hostname) && /\/showAcp\/?$/i.test(pathname);
  } catch { return false; }
}

export async function moveLinkedNavigation(tabId, before, child, signal, allowedOrigin) {
  signal.throwIfAborted();
  const url = safeTabUrl(child?.url);
  if (!url || child.id === tabId || (allowedOrigin && new URL(url).origin !== allowedOrigin)) return null;
  const source = await chrome.tabs.get(tabId).catch(() => null);
  const liveChild = await chrome.tabs.get(child.id).catch(() => null);
  if (!source || source.pendingUrl || liveChild?.pendingUrl || liveChild?.url !== url || source.url === url ||
      (source.url !== before && !(isApplyConfirmation(source.url) && new URL(source.url).origin === new URL(before).origin))) return null;
  signal.throwIfAborted();
  await chrome.tabs.update(tabId, {url});
  const landed = await settleTaskTab(tabId, signal);
  if (signal.aborted || landed?.status !== 'complete' || !safeTabUrl(landed.url) || landed.url === source.url) return null;
  const duplicate = await chrome.tabs.get(child.id).catch(() => null);
  if (duplicate?.url === url && !duplicate.pendingUrl) await chrome.tabs.remove(child.id).catch(() => {});
  return landed;
}

export async function settleTaskTab(tabId, signal) {
  const deadline = Date.now() + 8000;
  let tab;
  while (!signal.aborted) {
    tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || (!tab.pendingUrl && tab.status !== 'loading') || Date.now() >= deadline) return tab;
    await new Promise(resolve => setTimeout(resolve, 120));
  }
  return tab;
}

export function watchClickNavigation(tabId, sourceUrl, signal, trace) {
  signal.throwIfAborted();
  const {tabs, webNavigation} = chrome;
  const opened = new Map();
  const failedTabs = new Set();
  const closed = new Set();
  let changed = false;
  const tracks = id => id === tabId || opened.has(id);
  const rememberTab = (id, url) => {
    if (id !== tabId && !closed.has(id) && (opened.has(id) || opened.size < 8)) {
      opened.set(id, opened.get(id) || safeTabUrl(url));
    }
  };
  const created = tab => {
    if (tab.openerTabId === tabId || opened.has(tab.openerTabId)) rememberTab(tab.id, tab.pendingUrl || tab.url);
  };
  const removed = id => {
    if (opened.delete(id)) {
      closed.add(id);
      trace?.('tab_closed', id);
    }
  };
  const createdTarget = event => {
    if (!tracks(event.sourceTabId)) return;
    rememberTab(event.tabId, event.url);
    trace?.('new_tab', event.tabId, event.url, { opener_tab_id: event.sourceTabId });
  };
  const requested = event => {
    if (event.frameId === 0 && tracks(event.tabId)) trace('navigation_requested', event.tabId, event.url);
  };
  const committed = event => {
    if (event.frameId !== 0 || !safeTabUrl(event.url)) return;
    if (tracks(event.tabId)) trace?.('navigation_committed', event.tabId, event.url, {
      transition: event.transitionType, qualifiers: event.transitionQualifiers,
    });
    failedTabs.delete(event.tabId);
    if (event.tabId === tabId) changed = true;
  };
  const updated = (id, change, tab) => {
    if (opened.has(id)) rememberTab(id, change.url || tab.pendingUrl || tab.url);
    if (id === tabId && change.url && safeTabUrl(change.url) && change.url !== sourceUrl) changed = true;
  };
  const failed = event => {
    if (event.frameId !== 0 || !tracks(event.tabId) || !safeTabUrl(event.url)) return;
    trace?.('navigation_error', event.tabId, event.url, { error: event.error });
    if (event.error !== 'net::ERR_ABORTED') failedTabs.add(event.tabId);
  };
  const historyChanged = event => {
    if (event.url !== sourceUrl) committed(event);
  };
  tabs.onCreated.addListener(created);
  tabs.onRemoved.addListener(removed);
  tabs.onUpdated.addListener(updated);
  if (trace) webNavigation?.onBeforeNavigate.addListener(requested);
  webNavigation?.onCreatedNavigationTarget.addListener(createdTarget);
  webNavigation?.onCommitted.addListener(committed);
  webNavigation?.onHistoryStateUpdated.addListener(historyChanged);
  webNavigation?.onReferenceFragmentUpdated.addListener(historyChanged);
  webNavigation?.onErrorOccurred.addListener(failed);
  const close = () => {
    tabs.onCreated.removeListener(created);
    tabs.onRemoved.removeListener(removed);
    tabs.onUpdated.removeListener(updated);
    if (trace) webNavigation?.onBeforeNavigate.removeListener(requested);
    webNavigation?.onCreatedNavigationTarget.removeListener(createdTarget);
    webNavigation?.onCommitted.removeListener(committed);
    webNavigation?.onHistoryStateUpdated.removeListener(historyChanged);
    webNavigation?.onReferenceFragmentUpdated.removeListener(historyChanged);
    webNavigation?.onErrorOccurred.removeListener(failed);
    signal.removeEventListener('abort', close);
  };
  signal.addEventListener('abort', close, {once:true});

  return {
    close,
    sourceFailed: () => failedTabs.has(tabId),
    async result({expectNavigation = false, targetUrl = '', clickSucceeded = true, preferSource = false,
      followApplication = false, checkCancelled = () => {}} = {}) {
      const clickedAt = Date.now();
      const discoverUntil = clickedAt + (!clickSucceeded ? 500 : expectNavigation ? 4500 : 1400);
      const finishBy = clickedAt + 12000;
      const sourceOrigin = safeTabUrl(sourceUrl) ? new URL(sourceUrl).origin : null;
      let applicationUntil = 0;
      let source = null;
      let destinations = [];
      while (!signal.aborted) {
        checkCancelled();
        [source, destinations] = await Promise.all([
          tabs.get(tabId).catch(() => null),
          Promise.all([...opened].map(async ([id, firstUrl]) => {
            const tab = await tabs.get(id).catch(() => null);
            const url = safeTabUrl(tab?.url) || safeTabUrl(tab?.pendingUrl);
            return url && {tab, url, firstUrl};
          })).then(results => results.filter(Boolean)),
        ]);
        const now = Date.now();
        const target = safeTabUrl(targetUrl);
        const confirmation = followApplication && [source?.url, source?.pendingUrl, ...destinations.map(item => item.url)].some(isApplyConfirmation);
        if (confirmation && !applicationUntil) applicationUntil = Math.min(finishBy, now + 4500);
        const eligible = confirmation
          ? destinations.filter(item => !isApplyConfirmation(item.url) && new URL(item.url).origin !== sourceOrigin)
          : destinations;
        const matching = target ? eligible.filter(item => item.firstUrl === target || item.url === target) : [];
        const matched = matching.length === 1;
        const next = matched ? matching[0] : eligible.length === 1 && (confirmation || opened.size === 1) ? eligible[0] : null;
        const moved = changed || (!!safeTabUrl(source?.url) && source.url !== sourceUrl);
        const pending = source?.status === 'loading' || Boolean(source?.pendingUrl);
        if (next && (confirmation || !preferSource || (!moved && (!pending || now >= finishBy))) && now - clickedAt >= 250 &&
            (!next.tab.pendingUrl && next.tab.status !== 'loading' || now >= finishBy)) {
          const failedUrl = failedTabs.has(next.tab.id);
          return {source, destination:failedUrl ? null : next.tab, opened:destinations.map(item => item.tab), moved:false, failed:failedUrl,
            linked:matched || confirmation || opened.size === 1};
        }
        if (moved && (!pending || now >= finishBy) &&
            (confirmation ? now >= applicationUntil : preferSource || !opened.size || now >= discoverUntil)) {
          const failedUrl = failedTabs.has(tabId);
          return {source, destination:failedUrl ? null : source, opened:destinations.map(item => item.tab), moved:true,linked:true,failed:failedUrl};
        }
        if (now >= finishBy || (!pending && now >= (applicationUntil || discoverUntil) &&
            (!opened.size || (confirmation || opened.size > 1) && !next))) break;
        await new Promise(resolve => setTimeout(resolve, 120));
      }
      return {source, destination:null, opened:destinations.map(item => item.tab), moved:false,failed:failedTabs.size > 0};
    },
  };
}
