const commandType = 'AUTOFILL_FLOATING_CHAT';
const opacityKey = 'floatingChatOpacity';
const grantKey = tabId => `floatingChat:${tabId}`;
const sidepanelUrl = chrome.runtime.getURL('sidepanel.html');
const opening = new Map();

async function openFloatingChat(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (!/^https?:\/\//.test(tab.url || '')) {
    throw Error('Open a web page before floating AI Chat.');
  }

  const existing = await chrome.tabs.sendMessage(tabId, {type:'FLOATING_CHAT_FOCUS'}, {frameId:0}).catch(() => null);
  if (existing?.ok) return;

  const token = crypto.randomUUID();
  const key = grantKey(tabId);
  await chrome.scripting.executeScript({target:{tabId}, files:['floating-chat-overlay.js']});
  await chrome.storage.session.set({[key]:token});
  try {
    const result = await chrome.tabs.sendMessage(tabId, {
      type:'FLOATING_CHAT_SHOW',
      url:`${sidepanelUrl}?tabId=${tabId}#${token}`,
    }, {frameId:0});
    if (!result?.ok) throw Error('This page could not display floating chat. You can continue in the sidebar.');
  } catch (error) {
    await chrome.storage.session.remove(key);
    throw error;
  }
}

async function handleCommand(message, sender) {
  if (message.action === 'open') {
    const tabId = message.tabId;
    if (sender.frameId > 0 || !Number.isInteger(tabId) || tabId < 0) throw Error('Select a web page to float AI Chat.');
    if (!opening.has(tabId)) {
      opening.set(tabId, openFloatingChat(tabId).finally(() => opening.delete(tabId)));
    }
    await opening.get(tabId);
    return {ok:true};
  }
  if (message.action === 'verify') {
    if (sender.frameId < 1 || !sender.tab?.id) return {ok:false};
    if (new URL(sender.url).searchParams.get('tabId') !== String(sender.tab.id)) return {ok:false};
    const key = grantKey(sender.tab.id);
    const token = (await chrome.storage.session.get(key))[key];
    if (!token || message.token !== token) return {ok:false};
    const prefs = await chrome.storage.local.get(opacityKey);
    return {ok:true, opacity:prefs[opacityKey] ?? 32};
  }
  return {ok:false};
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type !== commandType || sender.id !== chrome.runtime.id ||
      sender.url?.split(/[?#]/)[0] !== sidepanelUrl) return;
  handleCommand(message, sender).then(respond, error => respond({ok:false, error:error.message}));
  return true;
});

chrome.tabs.onRemoved.addListener(tabId => {
  chrome.storage.session.remove(grantKey(tabId)).catch(() => {});
});
