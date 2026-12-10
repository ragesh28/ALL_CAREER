export function subWorkflowRecordingUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {}
  throw new Error('Enter a full HTTP or HTTPS recording URL.');
}

export function savedSubWorkflows(workflow) {
  return Array.isArray(workflow?.subWorkflows) ? workflow.subWorkflows : [];
}

// Runs in the tab. Match the exact selected element on the site where it was picked.
export function firstVisibleSubWorkflow(triggers) {
  return triggers.findIndex(({ selector, origin }) => {
    if (location.origin !== origin) return false;
    try {
      return Array.from(document.querySelectorAll(selector)).some(element => {
        const bounds = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return bounds.width > 0 && bounds.height > 0 && style.visibility === 'visible' &&
          style.opacity !== '0' && (element.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? true);
      });
    } catch { return false; }
  });
}
