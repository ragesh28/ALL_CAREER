import { createChatRepository } from './chat-sessions.mjs';
const repository = createChatRepository(chrome.storage.local);
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return;
  if (message?.type !== 'AUTOFILL_CHAT_STORE') return;
  repository(message.action, message.payload).then(result => respond({ ok: true, result }))
    .catch(error => respond({ ok: false, error: error.message }));
  return true;
});
