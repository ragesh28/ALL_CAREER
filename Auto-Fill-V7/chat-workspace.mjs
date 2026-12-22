import { newChat, chatTitle, safeTabUrl, restoreChatTabs, createChatRepository } from './chat-sessions.mjs';
import { availableModel, verifiedModels } from './provider-model-results.mjs';
export const icon = (name) => {
  const paths = {
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/>',
    chevron: '<path d="m7 10 5 5 5-5"/>',
    tab: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18M7 6.5h.01"/>',
    search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
    chat: '<path d="M21 11a8 8 0 0 1-8 8H7l-4 3V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M7 8h10M7 12h7"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  };
  return `<svg class="chat-ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.chat}</svg>`;
};
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function modelBrand(model, provider = '') {
  const id = String(model || '').toLowerCase();
  const brands = [
    [/gemini|gemma/, 'Gemini', 'gemini-color', '#a5bdff'],
    [/claude|anthropic/, 'Claude', 'claude-color', '#e9aa92'],
    [/kimi|moonshot|^kmc\//, 'Kimi', 'kimi-color', '#a6b5ff'],
    [/gpt|openai|(?:^|\/)o[134](?:-|$)|codex/, 'OpenAI', 'openai', '#90e1c1'],
    [/glm|z[.-]?ai|zhipu/, 'Z.ai', 'zai', '#c6c8ff'],
    [/deepseek/, 'DeepSeek', 'deepseek-color', '#9cbaff'],
    [/qwen|qwq/, 'Qwen', 'qwen-color', '#c0a9ff'],
    [/llama|meta/, 'Meta', 'meta-color', '#91c5ff'],
    [/grok|xai/, 'Grok', 'grok', '#e5e7eb'],
    [/mistral|codestral|devstral|ministral|magistral/, 'Mistral', 'mistral-color', '#ffbf7e'],
    [/command-r|cohere/, 'Cohere', 'cohere-color', '#a8d9b8'],
  ];
  const found = brands.find(([re]) => re.test(id));
  if (found) return { name: found[1], logo: found[2], color: found[3] };
  const known = { groq: ['Groq', 'groq'], nvidia: ['NVIDIA', 'nvidia-color'], cloudflare: ['Cloudflare', 'cloudflare-color'], huggingface: ['Hugging Face', 'huggingface-color'], ollama: ['Ollama', 'ollama'], openrouter: ['OpenRouter', 'openrouter-color'], gemini: ['Gemini', 'gemini-color'], openai: ['OpenAI', 'openai'], mistral: ['Mistral', 'mistral-color'], cohere: ['Cohere', 'cohere-color'] };
  const fallback = known[provider];
  return { name: fallback?.[0] || 'Custom model', logo: fallback?.[1], color: '#b7c9e2' };
}
export function activeProfile(config) {
  const keys = Array.isArray(config.apiKeys) ? config.apiKeys : [];
  const key = keys.find(k => k.id === config.activeKeyId && k.enabled !== false) || keys.find(k => k.enabled !== false);
  const provider = key?.provider || config.activeProvider || 'omniroute';
  return { key, provider, model: availableModel(key || config[provider], String(key?.model || config[provider]?.model || '')) };
}
const brandMarkup = brand => brand.logo
  ? `<span class="provider-logo"><img src="/provider-logos/${brand.logo}.svg" alt="${escape(brand.name)}" width="22" height="22"></span>`
  : `<span class="provider-logo generic-provider" aria-label="Custom model">${icon('chat')}</span>`;
const friendlyName = model => (model.startsWith('kmc/') || model.startsWith('kimi-coding/') ? 'Kimi ' : '') + model.split('/').at(-1).replace(/[-_]/g, ' ').replace(/\b(gpt|glm|ai)\b/gi, word => word.toUpperCase());

export function createChatWorkspace(hooks) {
  let chat = newChat(), saving = true, modal = null, returnFocus = null, switching = false;
  let respondingModel = null, modelNotice = '', modelNoticeTimer;
  let persistence = Promise.resolve();
  let browserEpoch = '';
  const localStore = createChatRepository(chrome.storage.local);
  const store = async (action, payload) => {
    try {
      const reply = await chrome.runtime.sendMessage({ type: 'AUTOFILL_CHAT_STORE', action, payload });
      if (reply?.ok) return reply.result;
    } catch {}
    return localStore(action, payload);
  };
  function status(text = '') {
    const el = document.getElementById('chat-save-status');
    if (el) el.textContent = text;
  }
  function syncTitle() {
    chat.title = chatTitle(hooks.getMessages(), chat.draft);
    const el = document.getElementById('current-chat-title');
    if (el) el.textContent = chat.title;
  }
  function persist() {
    chat.messages = structuredClone(hooks.getMessages());
    syncTitle();
    const snapshot = structuredClone(chat);
    persistence = persistence.catch(() => {}).then(() => store('save', { chat: snapshot })).then(result => {
      saving = result.saving !== false;
      status(result.deleted ? 'This chat was deleted in another panel. Start a new chat.' : saving ? '' : 'History is off in Studio settings. Chats will not be saved.');
      return true;
    }).catch(error => { status(`Chat not saved: ${error.message}`); return false; });
    return persistence;
  }
  async function recordTab(tab, {makeActive = true} = {}) {
    const url = safeTabUrl(tab?.pendingUrl || tab?.url);
    if (!url || switching) return;
    const old = chat.tabs.find(t => t.id === tab.id && t.epoch === browserEpoch) || chat.tabs.find(t => t.url === url && t.epoch !== browserEpoch);
    const item = { id: tab.id, epoch: browserEpoch, url, title: tab.title || new URL(url).hostname };
    if (old) Object.assign(old, item); else chat.tabs.push(item);
    if (makeActive) chat.activeUrl = url;
    await persist();
  }
  async function init() {
    const session = await chrome.storage.session.get('autofill_chat_browser_epoch').catch(() => ({}));
    browserEpoch = session.autofill_chat_browser_epoch || crypto.randomUUID();
    await chrome.storage.session.set({ autofill_chat_browser_epoch: browserEpoch }).catch(() => {});
    const result = await store('init');
    saving = result.saving;
    // Opening the panel starts a fresh chat; saved chats remain in history.
    chat = newChat();
    hooks.setMessages(chat.messages);
    // Restore context without opening any web page simply because a panel opened.
    if (chat.activeUrl) {
      const tabs = await chrome.tabs.query({ currentWindow: true });
      const target = tabs.find(t => t.url === chat.activeUrl);
      if (target) hooks.setTarget(target);
    }
  }
  function closeModal() {
    if (!modal) return;
    modal.remove(); modal = null;
    document.querySelector('.app-container')?.removeAttribute('inert');
    returnFocus?.focus();
  }
  function openModal(title, content, className = '') {
    closeModal();
    returnFocus = document.activeElement;
    modal = document.createElement('div');
    modal.className = `chat-sheet-backdrop ${className}`;
    modal.innerHTML = `<section class="chat-sheet" role="dialog" aria-modal="true" aria-labelledby="chat-sheet-title"><div class="chat-sheet-heading"><h2 id="chat-sheet-title">${title}</h2><button class="chat-icon-button" data-close aria-label="Close ${title}">${icon('close')}</button></div>${content}</section>`;
    document.body.append(modal);
    document.querySelector('.app-container')?.setAttribute('inert', '');
    modal.querySelector('[data-close]').onclick = closeModal;
    modal.onclick = e => { if (e.target === modal) closeModal(); };
    modal.onkeydown = e => {
      if (e.key === 'Escape') { e.preventDefault(); closeModal(); }
      if (e.key === 'Tab') {
        const all = [...modal.querySelectorAll('button:not(:disabled), input, select, [tabindex="0"]')].filter(el => el.getClientRects().length);
        const first = all[0], last = all.at(-1);
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    (modal.querySelector('input') || modal.querySelector('button')).focus();
    return modal;
  }
  async function startNew() {
    if (hooks.isBusy() || switching) return status('Stop the current task before changing chats.');
    if (!await persist()) return;
    hooks.onChatChange?.();
    chat = newChat();
    hooks.setMessages([]);
    closeModal();
    hooks.render();
    await persist();
    document.getElementById('prompt-input')?.focus();
  }
  async function selectChat(id) {
    if (hooks.isBusy() || switching) return;
    switching = true;
    try {
      if (!await persist()) throw new Error('The current chat could not be saved. Try switching again.');
      const saved = await store('get', { id });
      if (!saved) throw new Error('This chat is no longer available.');
      hooks.onChatChange?.();
      chat = saved;
      hooks.setMessages(chat.messages);
      await store('activate', { id });
      closeModal();
      hooks.render();
      status('Reopening this chat’s tabs…');
      const window = await chrome.windows.getCurrent();
      const restored = await restoreChatTabs(chrome.tabs, chat.tabs, window.id, chat.activeUrl);
      if (restored.target) hooks.setTarget(restored.target);
      // Keep failed URLs for a later retry; fresh IDs replace stale browser IDs.
      chat.tabs = [...restored.tabs.map(t => ({ id: t.id, epoch: browserEpoch, url: t.url || t.pendingUrl, title: t.title || '' })), ...chat.tabs.filter(t => restored.failed.includes(t.url))];
      await persist();
      if (restored.failed.length) status(`${restored.failed.length} saved tab(s) could not be opened. Select the chat to retry.`);
    } catch (error) { status(error.message); }
    finally { switching = false; }
  }
  async function showHistory() {
    const sheet = openModal('Chat history', `<button class="chat-new-button" id="history-new">${icon('plus')} New chat</button><label class="chat-search">${icon('search')}<input id="history-search" type="search" placeholder="Search chats" aria-label="Search chats"></label><div class="chat-history-list"></div><p class="chat-sheet-note">Selecting a chat reopens its saved web tabs in this browser window. Deleting a chat leaves your tabs open.</p>`, 'history-drawer');
    const list = sheet.querySelector('.chat-history-list');
    sheet.querySelector('#history-new').onclick = startNew;
    try {
      await persist();
      let chats = await store('list');
      function draw() {
        const query = sheet.querySelector('input').value.toLowerCase();
        const filtered = chats.filter(c => c.title.toLowerCase().includes(query));
        list.innerHTML = filtered.map(c => `<div class="history-row ${c.id === chat.id ? 'selected' : ''}"><button class="history-open" data-chat="${escape(c.id)}" ${hooks.isBusy() ? 'disabled' : ''} ${c.id === chat.id ? 'aria-current="true"' : ''}>${icon('chat')}<span><strong>${escape(c.title)}</strong><small>${new Date(c.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · ${c.tabs} tab${c.tabs === 1 ? '' : 's'}</small></span></button><button class="chat-icon-button history-delete" data-delete="${escape(c.id)}" aria-label="Delete ${escape(c.title)}" ${hooks.isBusy() ? 'disabled' : ''}>${icon('trash')}</button></div>`).join('') || `<p class="chat-empty">${saving ? 'No chats found.' : 'Chat history is disabled in Studio settings.'}</p>`;
        list.querySelectorAll('[data-chat]').forEach(btn => { btn.onclick = () => selectChat(btn.dataset.chat); });
        list.querySelectorAll('[data-delete]').forEach(btn => { btn.onclick = async () => {
          const id = btn.dataset.delete;
          // Inline two-step confirmation is keyboard accessible and avoids browser alerts.
          if (btn.dataset.confirm !== 'yes') { btn.dataset.confirm = 'yes'; btn.textContent = 'Delete?'; btn.setAttribute('aria-label', 'Confirm delete chat'); return; }
          btn.disabled = true;
          try {
            await persistence;
            await store('delete', { id });
            chats = chats.filter(c => c.id !== id);
            if (chat.id === id) {
              hooks.onChatChange?.(); chat = newChat(); hooks.setMessages([]); hooks.render();
              document.querySelector('.app-container')?.setAttribute('inert', '');
              await persist();
            }
            draw(); sheet.querySelector('input').focus();
          } catch (error) { list.textContent = `Could not delete chat: ${error.message}`; }
        }; });
      }
      sheet.querySelector('input').oninput = draw;
      draw();
    } catch (error) { list.textContent = error.message; }
  }
  function renderModel() {
    const root = document.getElementById('model-picker');
    if (!root) return;
    const profile = respondingModel || activeProfile(hooks.getConfig());
    const brand = modelBrand(profile.model, profile.provider);
    const name = friendlyName(profile.model) || 'Choose model';
    const detail = profile.model || '';
    root.innerHTML = `<button id="model-picker-button" class="model-picker-button" aria-haspopup="dialog" title="${escape(detail)}" aria-label="Choose AI model: ${escape(name)}" style="--provider-color:${brand.color}"><span><strong>${escape(name)}</strong></span>${brandMarkup(brand)}</button>`;
    renderModelNotice();
    const button = root.querySelector('button');
    button.disabled = hooks.isBusy();
    const label = button.querySelector('strong');
    const fit = () => {
      label.style.fontSize = '12px';
      let size = 12;
      while (label.scrollWidth > label.clientWidth && size > 9) label.style.fontSize = `${--size}px`;
    };
    requestAnimationFrame(fit);
    if (root._modelObserver) root._modelObserver.disconnect();
    root._modelObserver = new ResizeObserver(fit);
    root._modelObserver.observe(button);
    root.querySelector('button').onclick = showModels;
  }
  function renderModelNotice() {
    const notice = document.getElementById('model-switch-notice');
    if (notice && notice.innerHTML !== modelNotice) notice.innerHTML = modelNotice;
  }
  function setRespondingModel(model, switchedFrom = null) {
    if (model && model.model === respondingModel?.model && model.provider === respondingModel?.provider && !switchedFrom) return;
    respondingModel = model;
    if (!model || switchedFrom) {
      clearTimeout(modelNoticeTimer);
      modelNotice = '';
      if (model && switchedFrom) {
        const showProviders = model.model === switchedFrom.model;
        const label = entry => `<strong>${escape(friendlyName(entry.model) + (showProviders ? ` (${entry.provider})` : ''))}</strong>`;
        const from = label(switchedFrom);
        const to = label(model);
        modelNotice = switchedFrom.unavailable
          ? `${from} is unavailable. Switching to ${to}.`
          : `Switching from ${from} to ${to}.`;
        modelNoticeTimer = setTimeout(() => {
          modelNotice = '';
          renderModelNotice();
        }, 3000);
      }
    }
    renderModel();
  }
  async function showModels() {
    if (hooks.isBusy()) return status('Stop the current task before choosing a model.');
    const sheet = openModal('Choose model', `<label class="chat-search">${icon('search')}<input type="search" placeholder="Search models" aria-label="Search models or providers"></label><div class="model-choice-layout"><div class="model-connections" role="group" aria-label="AI connections"></div><div class="model-options" role="group" aria-label="Models for selected connection"></div></div><p class="chat-sheet-note">Loading connections…</p>`);
    const note = sheet.querySelector('.chat-sheet-note');
    await hooks.reloadConfig?.();
    if (!sheet.isConnected) return;
    const config = hooks.getConfig();
    const active = activeProfile(config);
    const keys = Array.isArray(config.apiKeys) ? config.apiKeys : [];
    const profiles = keys.filter(key=>key.enabled!==false).map(key=>({key,provider:key.provider,model:availableModel(key,key.model)}));
    if (!keys.length) profiles.push(active);
    profiles.sort((a,b)=>Number(b.provider==='omniroute')-Number(a.provider==='omniroute'));
    let profile = profiles.find(entry=>entry.key?.id===active.key?.id) || profiles[0];
    const connectionList = sheet.querySelector('.model-connections');
    const search = sheet.querySelector('input');
    const list = sheet.querySelector('.model-options');
    const sourceSection = (label, parent) => {
      const section = document.createElement('section');
      section.className = 'model-source-section';
      section.setAttribute('aria-label',label);
      const heading = document.createElement('h3');
      heading.className = 'model-source-heading';
      heading.textContent = label;
      section.append(heading);
      parent.append(section);
      return section;
    };
    const apiList = sourceSection('API key',connectionList);
    const markConnection = button => {
      connectionList.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed','false');
      button.setAttribute('aria-pressed','true');
    };
    const draw = () => {
      search.hidden=false;
      search.closest('.chat-search').hidden=false;
      const query = search.value.toLowerCase();
      const tested = profile && verifiedModels(profile.key || config[profile.provider]);
      const items = (tested || []).filter(m => `${m.id} ${m.name} ${modelBrand(m.id, profile.provider).name}`.toLowerCase().includes(query));
      note.textContent = items.length ? '' : tested ? 'No passing models match. Check the results in AI & API Keys.' : 'Run Test all models in AI & API Keys to list working models.';
      list.innerHTML = items.map(m => {
        const brand = modelBrand(m.id, profile.provider);
        return `<button class="model-option" data-model="${escape(m.id)}" style="--provider-color:${brand.color}" aria-pressed="${m.id === active.model && profile.key?.id === active.key?.id}"><span><strong>${escape(m.name || friendlyName(m.id))}</strong><small>${escape(m.id)}</small></span>${brandMarkup(brand)}</button>`;
      }).join('');
      list.querySelectorAll('button').forEach(btn => { btn.onclick = async () => {
        if (hooks.isBusy()) return;
        try { await hooks.saveModelChoice(profile.provider,profile.key?.id,btn.dataset.model); closeModal(); renderModel(); }
        catch (error) { note.textContent = `Model not saved: ${error.message}`; }
      }; });
    };
    for (const entry of profiles) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'model-connection';
      const provider = entry.provider === 'omniroute' ? 'OmniRoute' : modelBrand('',entry.provider).logo ? modelBrand('',entry.provider).name : entry.provider;
      button.textContent = entry.key?.label && entry.key.label.toLowerCase() !== provider.toLowerCase() ? `${provider} · ${entry.key.label} ›` : `${provider} ›`;
      button.setAttribute('aria-pressed',String(entry===profile));
      const select = () => {
        if (entry === profile) return;
        profile=entry;
        markConnection(button);
        draw();
      };
      button.onclick = select;
      button.onkeydown = event => { if (event.key==='ArrowRight') { event.preventDefault(); select(); list.querySelector('button')?.focus(); } };
      apiList.append(button);
    }
    search.oninput = draw;
    draw();
  }
  async function chooseTab() {
    if (hooks.isBusy() || switching) return status('Stop the current task before choosing another tab.');
    const sheet = openModal('Choose browser tab', '<p class="chat-sheet-note">Select a tab in this browser. To use another browser, open AutoFill there.</p><label class="chat-search">'+icon('search')+'<input type="search" placeholder="Search open tabs" aria-label="Search open tabs"></label><div class="browser-tab-list"></div>');
    const tabs = (await chrome.tabs.query({})).filter(t => safeTabUrl(t.url));
    const list = sheet.querySelector('.browser-tab-list');
    const draw = () => {
      const q = sheet.querySelector('input').value.toLowerCase();
      list.innerHTML = tabs.filter(t => `${t.title} ${t.url}`.toLowerCase().includes(q)).map(t => `<button class="browser-tab-option" data-tab="${t.id}">${icon('tab')}<span><strong>${escape(t.title || 'Untitled tab')}</strong><small>${escape(new URL(t.url).hostname)}</small></span></button>`).join('') || '<p class="chat-empty">No matching web tabs.</p>';
      list.querySelectorAll('button').forEach(btn => { btn.onclick = async () => {
        try {
          const tab = await chrome.tabs.get(Number(btn.dataset.tab));
          await chrome.tabs.update(tab.id, { active: true });
          await chrome.windows.update(tab.windowId, { focused: true });
          hooks.setTarget(tab); await recordTab(tab); closeModal();
        } catch { list.textContent = 'That tab was closed. Reopen the tab chooser to try again.'; }
      }; });
    };
    sheet.querySelector('input').oninput = draw; draw();
  }
  function mount() {
    const tools = document.getElementById('chat-tools');
    if (tools) {
      tools.innerHTML = `<button class="chat-icon-button" id="chat-history-button" aria-label="Chat history" aria-haspopup="dialog">${icon('menu')}</button><span id="current-chat-title" title="Current chat"></span><button class="chat-icon-button" id="new-chat-button" aria-label="New chat" title="New chat">${icon('plus')}</button>`;
      tools.querySelector('#chat-history-button').onclick = showHistory;
      tools.querySelector('#new-chat-button').onclick = startNew;
    }
    const input = document.getElementById('prompt-input');
    if (input) {
      input.value = chat.draft || '';
      input.oninput = () => { chat.draft = input.value; persist(); };
    }
    syncTitle(); renderModel();
    if (!saving) {
      status('History is off in Studio settings. Chats will not be saved.');
      const note = document.querySelector('.chat-welcome > span');
      if (note) note.textContent = 'Chat history is off.';
    }
  }
  return { init, mount, persist, recordTab, chooseTab, renderModel, setRespondingModel, closeModal,
    tracksTab(id) { return chat.tabs.some(t => t.id === id && t.epoch === browserEpoch); },
    clearDraft() { chat.draft = ''; },
    get busy() { return switching; },
    async restoreLastTabs() { if (chat.tabs.length) await selectChat(chat.id); },
  };
}
