// Only the isolated extension script can create this frame. The frame's
// messages can change its placement and appearance, without running actions.
(() => {
  if (globalThis.__autofillFloatingChat) return;
  globalThis.__autofillFloatingChat = true;

  const extensionOrigin = new URL(chrome.runtime.getURL('/')).origin;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  let host, frame, pending, loadTimeout;
  let bounds, opacity = 32, ready = false;

  function layout() {
    if (!host) return;
    const margin = Math.min(12, innerWidth / 24, innerHeight / 24);
    const maxWidth = innerWidth - margin * 2;
    const maxHeight = innerHeight - margin * 2;
    bounds.width = clamp(bounds.width, Math.min(316, maxWidth), maxWidth);
    bounds.height = clamp(bounds.height, Math.min(320, maxHeight), maxHeight);
    bounds.x = clamp(bounds.x, margin, innerWidth - bounds.width - margin);
    bounds.y = clamp(bounds.y, margin, innerHeight - bounds.height - margin);
    for (const [property, value] of Object.entries({
      left:bounds.x, top:bounds.y, width:bounds.width, height:bounds.height,
    })) {
      host.style.setProperty(property, `${value}px`, 'important');
    }
    host.style.setProperty('background', `rgba(24, 25, 29, ${opacity / 100})`, 'important');
  }

  function hide() {
    clearTimeout(loadTimeout);
    pending?.({ok:false});
    host?.remove();
    host = frame = pending = null;
    ready = false;
  }

  function dragSurface(kind, area, title) {
    const surface = document.createElement('div');
    surface.title = title;
    surface.setAttribute('aria-hidden', 'true');
    surface.style.cssText = `position:absolute;touch-action:none;user-select:none;${area}`;
    let start;
    surface.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      surface.setPointerCapture(event.pointerId);
      start = {x:event.clientX, y:event.clientY, bounds:{...bounds}};
    };
    surface.onpointermove = event => {
      if (!start || !surface.hasPointerCapture(event.pointerId)) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (kind === 'move') {
        bounds.x = start.bounds.x + dx;
        bounds.y = start.bounds.y + dy;
      } else {
        bounds.width = start.bounds.width + dx;
        bounds.height = start.bounds.height + dy;
      }
      layout();
    };
    surface.onlostpointercapture = () => { start = null; };
    return surface;
  }

  function show(url, respond) {
    hide();
    opacity = 32;
    const width = Math.min(640, innerWidth * .76);
    const height = Math.min(600, innerHeight * .76);
    bounds = {x:(innerWidth - width) / 2, y:(innerHeight - height) / 2, width, height};
    host = document.createElement('div');
    host.id = '__autofill_floating_chat';
    host.style.cssText = `
      all:initial!important; position:fixed!important; box-sizing:border-box!important;
      display:block!important; visibility:hidden!important; z-index:2147483646!important; overflow:hidden!important;
      border:1px solid #ffffff60!important; border-radius:18px!important;
      box-shadow:0 12px 36px #0004!important; backdrop-filter:none!important;
    `;
    frame = document.createElement('iframe');
    frame.title = 'AutoFill AI Chat';
    frame.allow = 'microphone';
    frame.src = url.href;
    frame.style.cssText = 'display:block;width:100%;height:100%;border:0;background:transparent;color-scheme:dark';
    // Keep pointer capture in the page so a moving or resizing iframe cannot lose the gesture.
    host.attachShadow({mode:'closed'}).append(
      frame,
      dragSurface('move', 'left:10px;top:8px;width:103px;height:42px;cursor:grab', 'Drag to move AI Chat'),
      dragSurface('resize', 'right:2px;bottom:2px;width:24px;height:24px;cursor:nwse-resize', 'Drag to resize AI Chat'),
    );
    document.documentElement.append(host);
    layout();
    pending = respond;
    loadTimeout = setTimeout(hide, 4500);
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.type === 'FLOATING_CHAT_FOCUS') {
      const open = !!(host?.isConnected && ready);
      if (open) frame.focus();
      respond({ok:open});
    }
    if (message?.type !== 'FLOATING_CHAT_SHOW') return;
    const url = new URL(message.url);
    if (url.origin !== extensionOrigin || url.pathname !== '/sidepanel.html') return;
    show(url, respond);
    return true;
  });

  addEventListener('message', event => {
    if (!frame || event.source !== frame.contentWindow || event.origin !== extensionOrigin) return;
    const data = event.data;
    if (data?.type !== 'AUTOFILL_FLOATING_CHAT_LAYOUT') return;
    if (data.action === 'close') {
      hide();
      return;
    }
    if (data.action === 'ready' || data.action === 'opacity') {
      if (Number.isFinite(data.opacity)) opacity = clamp(data.opacity, 12, 92);
      if (data.action === 'ready' && !ready) {
        clearTimeout(loadTimeout);
        ready = true;
        host.style.setProperty('visibility', 'visible', 'important');
        pending?.({ok:true});
        pending = null;
      }
    } else if (data.action === 'nudge' && Number.isFinite(data.dx) && Number.isFinite(data.dy)) {
      if (data.kind === 'resize') {
        bounds.width += data.dx;
        bounds.height += data.dy;
      } else {
        bounds.x += data.dx;
        bounds.y += data.dy;
      }
    } else if (data.action === 'place' && ['left','center','right'].includes(data.position)) {
      bounds.x = data.position === 'left' ? 0 :
        data.position === 'right' ? innerWidth - bounds.width : (innerWidth - bounds.width) / 2;
      bounds.y = (innerHeight - bounds.height) / 2;
    }
    layout();
  });
  addEventListener('resize', layout);
  addEventListener('pagehide', hide);
})();
