// One setting for the extension's built-in AI, shared by popup, Settings and chat.
export const INTERNAL_ACCESS_KEY = 'agentAccessMode';
export const accessMode = value => value === 'full_access' ? 'full_access' : 'ask_approval';
const bindings = new Map();

export function bindInternalAccessToggle(element, storage, onError = () => {}) {
  if (!element) return;
  bindings.get(element.id)?.();
  let active = true;
  let revision = 0;
  const paint = value => {
    element.checked = accessMode(value) === 'full_access';
    element.setAttribute('aria-checked', String(element.checked));
    const status = element.closest('label')?.querySelector('[data-access-status]');
    if (status) status.textContent = element.checked ? 'On' : 'Off';
  };
  element.disabled = true;
  storage.local.get(INTERNAL_ACCESS_KEY).then(data => {
    if (active && revision === 0) paint(data[INTERNAL_ACCESS_KEY]);
  }).catch(onError).finally(() => { if (active) element.disabled = false; });
  const changed = (changes, area) => {
    if (area === 'local' && changes[INTERNAL_ACCESS_KEY]) {
      revision++;
      paint(changes[INTERNAL_ACCESS_KEY].newValue);
    }
  };
  const save = async () => {
    const next = element.checked ? 'full_access' : 'ask_approval';
    element.disabled = true;
    try { await storage.local.set({ [INTERNAL_ACCESS_KEY]: next }); paint(next); }
    catch (error) { paint(next === 'full_access' ? 'ask_approval' : 'full_access'); onError(error); }
    finally { if (active) element.disabled = false; }
  };
  element.addEventListener('change', save);
  storage.onChanged.addListener(changed);
  const dispose = () => {
    active = false;
    storage.onChanged.removeListener(changed);
    element.removeEventListener('change', save);
  };
  bindings.set(element.id, dispose);
  return dispose;
}
