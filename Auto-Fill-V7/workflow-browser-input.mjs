// Recorded YouTube Skip actions need browser input, not HTMLElement.click().
// This intentionally supports only the player's known Skip controls.
function skipControl(mode, token) {
  const key = '__autofillRecordedSkipInput';
  const visible = element => element?.isConnected && element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility === 'visible' &&
    (element.checkVisibility?.({visibilityProperty:true,opacityProperty:true}) ?? true);
  const enabled = element => visible(element) &&
    !element.matches(':disabled,[disabled],[aria-disabled="true"],.disabled,.is-disabled') &&
    !element.closest('[inert],[aria-disabled="true"],fieldset:disabled') &&
    getComputedStyle(element).pointerEvents !== 'none';
  if (mode === 'clear') {
    if (globalThis[key]?.token === token) delete globalThis[key];
    return;
  }
  if (!/(^|\.)youtube(?:-nocookie)?\.com$/i.test(location.hostname)) return {error:'The workflow left YouTube.'};
  if (mode === 'prepare') {
    const element = [...document.querySelectorAll('.ytp-skip-ad-button,.ytp-ad-skip-button,.ytp-ad-skip-button-modern')].find(enabled);
    if (!element) return {error:'The YouTube Skip control is not ready.'};
    const player = element.closest('.html5-video-player');
    const video = player?.querySelector('video');
    globalThis[key] = {token,element,player,video,source:video?.currentSrc,ad:player?.classList.contains('ad-showing')};
  }
  const saved = globalThis[key];
  if (saved?.token !== token) return {error:'The recorded Skip control changed.'};
  if (mode === 'verify') {
    const changed = !enabled(saved.element) ||
      (saved.player && saved.ad !== saved.player.classList.contains('ad-showing')) ||
      (saved.video && saved.source !== saved.video.currentSrc);
    return {changed};
  }
  const element = saved.element;
  if (!enabled(element)) return {error:'The YouTube Skip control is no longer enabled.'};
  const rect = element.getBoundingClientRect();
  const left = Math.max(0,rect.left), right = Math.min(innerWidth,rect.right);
  const top = Math.max(0,rect.top), bottom = Math.min(innerHeight,rect.bottom);
  if (right <= left || bottom <= top) return {error:'The YouTube Skip control is outside the visible player.'};
  const x = (left+right)/2, y = (top+bottom)/2;
  if (!element.contains(document.elementFromPoint(x,y))) return {error:'Another element is covering YouTube Skip.'};
  return {x,y};
}

export async function clickYouTubeSkip(tabId, {checkCancelled = () => {}} = {}) {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.active || !/(^|\.)youtube(?:-nocookie)?\.com$/i.test(new URL(tab.url).hostname))
    throw new Error('Activate the YouTube tab to run its recorded Skip action.');
  const token = crypto.randomUUID();
  let target = {tabId};
  let attachedHere = false;
  const command = (method,params={}) => chrome.debugger.sendCommand({tabId},method,params);
  const probe = async mode => {
    checkCancelled();
    const [result] = await chrome.scripting.executeScript({target,func:skipControl,args:[mode,token]});
    if (result?.result?.error) throw new Error(result.result.error);
    return result;
  };
  try {
    const prepared = await probe('prepare');
    target = {tabId,documentIds:[prepared.documentId]};
    try { await command('Page.getLayoutMetrics'); }
    catch {
      try { await chrome.debugger.attach({tabId},'1.3'); attachedHere = true; }
      catch { throw new Error('Browser input is unavailable. Close DevTools for this YouTube tab and try again.'); }
    }
    // Recheck the same document/control after attaching. Never click stale coordinates.
    let point = (await probe('position')).result;
    await command('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
    point = (await probe('position')).result;
    checkCancelled();
    try {
      await command('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',buttons:1,clickCount:1});
    } finally {
      await command('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',buttons:0,clickCount:1});
    }
    const deadline = Date.now()+1200;
    do {
      if ((await probe('verify')).result.changed)
        return {success:true,clicked:'Skip ad',clickMode:'browser',verified:true};
      await new Promise(resolve=>setTimeout(resolve,40));
    } while (Date.now()<deadline);
    throw new Error('YouTube received the Skip click, but the ad did not change. The workflow was not marked successful.');
  } finally {
    await chrome.scripting.executeScript({target,func:skipControl,args:['clear',token]}).catch(()=>{});
    // Borrow existing extension input sessions without detaching their debugger.
    if (attachedHere) await chrome.debugger.detach({tabId}).catch(()=>{});
  }
}
