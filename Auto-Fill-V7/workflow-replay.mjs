import { workflowPaths } from './workflow-graph.mjs';

const pageActions = new Set(['click', 'fill', 'set_slider', 'select_option', 'dropdown', 'check', 'checkbox', 'multiple_choice', 'attach_resume', 'file_upload']);
const boundaries = new Set(['open_url', 'loop_start', 'loop_end', 'branch_if', 'skip_job', 'stop', 'full_end']);

export function workflowTargets(step) {
  const target = typeof step.target === 'string' ? { selector: step.target } : step.target || {};
  let selectors = [target.selector, ...(Array.isArray(target.selectors) ? target.selectors : []), step.targetSelector].filter(value => typeof value === 'string' && value.trim());
  // YouTube changes its Skip ID and layout classes between ads. Keep the precise
  // player control, including for workflows saved before stable selectors existed.
  const skipClasses = ['ytp-skip-ad-button', 'ytp-ad-skip-button', 'ytp-ad-skip-button-modern'];
  const youtubeSkip = step.type === 'click' && !target.collectionSelector &&
    (target.fingerprint?.classes?.some(name => skipClasses.includes(name)) ||
      selectors.some(selector => /\.ytp-(?:skip-ad-button|ad-skip-button(?:-modern)?)(?=[.\s#:\[,>]|$)/.test(selector)));
  if (youtubeSkip) selectors = [skipClasses.map(name => '.' + name).join(',')];
  const usable = target.collectionSelector || selectors.length;
  return usable ? { ...target, ...(youtubeSkip ? { site: 'youtube-skip-ad', selector: selectors[0] } : {}),
    selectors, useLoopIndex: target.useLoopIndex || step.useLoopIndex } : null;
}

export function visitEntryStep(workflow) {
  const steps = workflow.steps || [];
  const graph = workflowPaths(steps);
  const index = graph.pathByIndex[graph.first]?.indices.find(index =>
    !steps[index].disabled && (index !== graph.first || steps[index].type !== 'open_url'));
  const step = steps[index];
  if (!step) return null;
  return (pageActions.has(step.type) || step.type === 'loop_start') && workflowTargets(step) ? step : null;
}

export function laterWorkflowSteps(steps, start, last) {
  const graph = workflowPaths(steps);
  const forks = new Set(steps.flatMap(step => step ? [step.thenStepId, step.elseStepId, step.branchStepId].filter(Boolean) : []));
  const candidates = [];
  for (let index = graph.next[start]; index !== undefined && index <= last; index = graph.next[index]) {
    const step = steps[index];
    if (forks.has(step.id)) break;
    if (boundaries.has(step.type) || ['stop', 'skip_job'].includes(step.action)) {
      if (!step.disabled && ['stop', 'full_end', 'loop_end'].includes(step.type) && workflowTargets(step)) candidates.push(index);
      break;
    }
    if (!step.disabled && pageActions.has(step.type) && workflowTargets(step)) candidates.push(index);
    if (!step.disabled && (step.stopAfter || step.connectTo)) break;
  }
  return candidates;
}

// Executes in the page. Use only recorded selectors for recovery and visit matching.
export function checkRecordedTargets(probes, loopIndex, watch) {
  const nodes = [];
  const query = (root, selector) => {
    try { return Array.from(root.querySelectorAll(selector)); }
    catch { return []; }
  };
  const visible = element => {
    const style = getComputedStyle(element);
    return element.getClientRects().length > 0 && style.visibility === 'visible' &&
      (element.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? style.opacity !== '0');
  };
  const scan = () => probes.map(({ target, type, requireEnabled, exactTarget }, index) => {
    nodes[index] = null;
    if (!target) return null;
    if (target.site === 'youtube-skip-ad' && !/(^|\.)youtube(?:-nocookie)?\.com$/i.test(location.hostname)) return false;
    let matches = [];
    if (target.collectionSelector) {
      const items = query(document, target.collectionSelector).filter(visible);
      if (type === 'loop_start') { nodes[index] = items[0] || null; return items.length > 0; }
      const item = items[target.useLoopIndex ? loopIndex : (target.collectionIndex ?? 0)];
      matches = item ? (target.relativeSelector ? query(item, target.relativeSelector) : [item]) : [];
    } else {
      for (const selector of target.selectors) {
        const candidates = query(document, selector);
        // A present but hidden primary target must not match unrelated fallback buttons.
        if (candidates.length || exactTarget) { matches = candidates; break; }
      }
    }
    if (target.allCareerFilterLabel) {
      matches = [...new Set(matches)].filter(element =>
        (element.querySelector('.option-label')?.textContent || '').replace(/\s+/g, ' ').trim() === target.allCareerFilterLabel);
      if (matches.length !== 1) return false;
    }
    const match = matches.find(element => {
      const file = (type === 'attach_resume' || type === 'file_upload') && element.matches('input[type="file"]');
      if (!visible(element) && !(file && Array.from(element.labels || []).some(visible))) return false;
      return !requireEnabled || ['stop', 'full_end', 'loop_end'].includes(type) || (!element.matches(':disabled,[disabled],[aria-disabled="true"],.disabled,.is-disabled') &&
        !element.closest('[inert],[aria-disabled="true"],fieldset:disabled') && getComputedStyle(element).pointerEvents !== 'none');
    });
    nodes[index] = match || null;
    return Boolean(match);
  });
  if (!watch) return scan();
  // A document-scoped observer avoids a permanent service-worker polling loop.
  const previous = globalThis.__autofillWorkflowVisitWatcher;
  previous?.stop();
  const latched = new Map();
  for (const probe of probes) {
    const signature = JSON.stringify(probe);
    const old = previous?.latched.get(probe.id);
    latched.set(probe.id, { signature, ready: old?.signature === signature && old.ready, element: old?.element });
  }
  let timeout;
  let stopped = false;
  const update = () => {
    if (stopped || document.visibilityState !== 'visible') return;
    const results = scan();
    const ready = [];
    results.forEach((value, index) => {
      const item = latched.get(probes[index].id);
      if (!value) item.ready = false;
      else if (!item.ready || (item.element && !item.element.isConnected && item.element !== nodes[index])) {
        item.ready = true;
        ready.push(probes[index].id);
      }
      item.element = nodes[index];
    });
    if (!ready.length) return;
    try {
      chrome.runtime.sendMessage({ action: 'WORKFLOW_VISIT_READY', workflowIds: ready }).then(result => {
        if (!result?.success) for (const id of ready) latched.get(id).ready = false;
      }).catch(() => { for (const id of ready) latched.get(id).ready = false; });
    } catch { stop(); }
  };
  // Coalesce a mutation burst without postponing the scan on every new mutation.
  // Video pages keep changing the DOM even when the recorded button is ready.
  const schedule = () => {
    if (timeout !== undefined) return;
    timeout = setTimeout(() => { timeout = undefined; update(); }, 16);
  };
  const observer = new MutationObserver(records => {
    // A button can be hidden and reused before the next throttled scan.
    if (records.some(record => ['hidden', 'disabled', 'aria-disabled'].includes(record.attributeName))) update();
    else schedule();
  });
  const interval = probes.length ? setInterval(update, 1000) : null;
  function stop() {
    stopped = true;
    observer.disconnect();
    clearTimeout(timeout);
    clearInterval(interval);
    document.removeEventListener('visibilitychange', schedule);
  }
  globalThis.__autofillWorkflowVisitWatcher = { stop, latched };
  if (probes.length) {
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['class', 'style', 'disabled', 'hidden', 'aria-disabled', 'inert'] });
    document.addEventListener('visibilitychange', schedule);
    schedule();
  }
  return scan();
}

export function workflowVisitScope(workflow, pathPrefix = workflow.visit?.pathPrefix) {
  let url;
  try { url = new URL(workflow.startUrl || workflow.steps?.find(step => step.type === 'open_url')?.value); }
  catch { throw new Error('Save a valid HTTP or HTTPS Start URL first.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Save a valid HTTP or HTTPS Start URL first.');
  const path = String(pathPrefix ?? url.pathname).trim() || '/';
  if (!path.startsWith('/') || path.startsWith('//') || /[?#\\]/.test(path)) throw new Error('Enter a path beginning with /, such as /jobs.');
  return { origin: url.origin, pathPrefix: new URL(path, url.origin).pathname.replace(/\/+$/, '') || '/' };
}

export function matchesWorkflowVisit(scope, value) {
  try {
    const url = new URL(value);
    const { origin, pathPrefix } = scope;
    return url.origin === origin && (pathPrefix === '/' || url.pathname === pathPrefix || url.pathname.startsWith(pathPrefix + '/'));
  } catch { return false; }
}

// Visibility in the menu and running are deliberately separate, including for older workflows.
export function isWorkflowVisitActive(workflow) {
  return workflow?.visit?.enabled === true && workflow.visit.active !== false;
}

export function workflowLogoUrl(workflow) {
  const value = String(workflow.logoUrl || '').trim();
  if (value) {
    let url;
    try { url = new URL(value); } catch { throw new Error('Enter a complete HTTP or HTTPS logo URL.'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      throw new Error('Enter a complete HTTP or HTTPS logo URL.');
    return url.href;
  }
  try { return new URL('/favicon.ico', workflowVisitScope(workflow).origin).href; } catch { return ''; }
}
