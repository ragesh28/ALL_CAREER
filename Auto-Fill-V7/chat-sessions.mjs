// Conversation storage is separate from provider credentials and workflow data.
export const CHAT_PREFIX = 'autofill_chat_v1:';
export const ACTIVE_CHAT = 'autofill_active_chat_v1';
const MIGRATED = 'autofill_chat_migrated_v1';
export function safeTabUrl(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.href;
  } catch { return null; }
}
export function newChat() {
  return { id: crypto.randomUUID(), title: 'New chat', messages: [], tabs: [], draft: '', createdAt: Date.now(), updatedAt: Date.now() };
}
export function chatTitle(messages, draft = '') {
  return (messages.find(m => m.role === 'user')?.content || draft).replace(/\s+/g, ' ').trim().slice(0, 80) || 'New chat';
}
const hasUserContent = chat => Boolean(chat?.draft?.trim() || chat?.messages?.some(m => m.role === 'user' && String(m.content || '').trim()));
export function createChatRepository(storage) {
  let queue = Promise.resolve();
  async function perform(action, payload = {}) {
    const settings = await storage.get('historyRetentionDays');
    const days = settings.historyRetentionDays;
    if (action === 'clear') {
      const data = await storage.get(null);
      const deleted = Object.fromEntries(Object.entries(data).filter(([key]) => key.startsWith(CHAT_PREFIX))
        .map(([key, value]) => [key, { id: value.id, deleted: true }]));
      await storage.set(deleted);
      await storage.remove(ACTIVE_CHAT);
      return true;
    }
    if (action === 'init') {
      const data = await storage.get([MIGRATED, 'byok_chat_history', ACTIVE_CHAT]);
      if (!data[MIGRATED]) {
        const legacy = data.byok_chat_history;
        if (days !== 0 && Array.isArray(legacy) && legacy.length) {
          const chat = { ...newChat(), messages: legacy };
          chat.title = chatTitle(legacy);
          await storage.set({ [CHAT_PREFIX + chat.id]: chat, [ACTIVE_CHAT]: chat.id });
        }
        await storage.set({ [MIGRATED]: true });
      }
      const active = await storage.get(ACTIVE_CHAT);
      return { chat: active[ACTIVE_CHAT] ? await perform('get', { id: active[ACTIVE_CHAT] }) : null, saving: days !== 0 };
    }
    if (action === 'get') {
      if (days === 0) return null;
      const data = await storage.get(CHAT_PREFIX + payload.id);
      const chat = data[CHAT_PREFIX + payload.id];
      if (!chat || chat.deleted) return null;
      if (days > 0 && chat.updatedAt < Date.now() - days * 86400000) return null;
      return chat;
    }
    if (action === 'list') {
      if (days === 0) return [];
      const data = await storage.get(null);
      return Object.entries(data).filter(([key, c]) => key.startsWith(CHAT_PREFIX) && c && !c.deleted && hasUserContent(c) &&
        !(days > 0 && c.updatedAt < Date.now() - days * 86400000))
        .map(([, c]) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt, count: c.messages.length, tabs: c.tabs.length }))
        .sort((a, b) => b.updatedAt - a.updatedAt);
    }
    if (action === 'save') {
      if (days === 0) return { saving: false };
      const chat = structuredClone(payload.chat);
      if (!chat?.id || !Array.isArray(chat.messages)) throw new Error('Invalid conversation');
      const key = CHAT_PREFIX + chat.id;
      const existing = (await storage.get(key))[key];
      // A delayed model response must never bring back a deleted conversation.
      if (existing?.deleted) return { deleted: true };
      if (!hasUserContent(chat)) {
        if (existing && !existing.messages?.some(m => m.role === 'user')) {
          await storage.remove(key);
          if ((await storage.get(ACTIVE_CHAT))[ACTIVE_CHAT] === chat.id) await storage.remove(ACTIVE_CHAT);
        }
        return { saving: true, empty: true };
      }
      chat.title = chatTitle(chat.messages, chat.draft);
      chat.tabs = (chat.tabs || []).filter(t => safeTabUrl(t.url)).map(t => ({ ...t, url: safeTabUrl(t.url) }));
      chat.updatedAt = Date.now();
      await storage.set({ [key]: chat, [ACTIVE_CHAT]: chat.id });
      return { saving: true, title: chat.title };
    }
    if (action === 'delete') {
      await storage.set({ [CHAT_PREFIX + payload.id]: { id: payload.id, deleted: true } });
      const data = await storage.get(ACTIVE_CHAT);
      if (data[ACTIVE_CHAT] === payload.id) await storage.remove(ACTIVE_CHAT);
      return true;
    }
    if (action === 'activate') {
      if (days !== 0) await storage.set({ [ACTIVE_CHAT]: payload.id });
      return true;
    }
    throw new Error('Unknown conversation action');
  }
  return (action, payload) => {
    const task = queue.then(() => perform(action, payload));
    queue = task.catch(() => {});
    return task;
  };
}

// Reuse matching open pages; never navigate an unrelated existing tab.
export async function restoreChatTabs(api, savedTabs, windowId, activeUrl) {
  const available = await api.query({ windowId });
  const restored = [], failed = [];
  for (const saved of savedTabs || []) {
    const url = safeTabUrl(saved.url);
    if (!url) continue;
    try {
      let tab = available.find(t => t.url === url || t.pendingUrl === url);
      if (!tab) {
        tab = await api.create({ url, windowId, active: false });
        available.push(tab);
      }
      if (!restored.some(t => t.id === tab.id)) restored.push(tab);
    } catch { failed.push(url); }
  }
  const target = restored.find(t => (t.url || t.pendingUrl) === activeUrl) || restored.at(-1);
  if (target) await api.update(target.id, { active: true });
  return { tabs: restored, target, failed };
}
