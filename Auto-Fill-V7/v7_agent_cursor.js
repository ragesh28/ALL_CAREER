// A visual cue for actions issued by AutoFill's built-in chat.
// This script runs in the extension's isolated world, never on page focus or mouse events.
(() => {
  if (globalThis.__v7AgentCursor) return;

  let host, layer, cursor, activePort, activeRun;
  const hide = () => {
    cursor?.getAnimations().forEach(animation => animation.cancel());
    host?.remove();
    host = layer = cursor = null;
  };

  const position = (x, y) => `translate(${x - 4}px, ${y - 3}px) rotate(-15deg)`;

  function mount() {
    if (!host) {
      host = document.createElement('div');
      host.id = 'v7-agent-cursor-overlay-root';
      host.setAttribute('aria-hidden', 'true');
      host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important';
      const shadow = host.attachShadow({mode:'closed'});
      const style = document.createElement('style');
      style.textContent = `
        .layer { position:absolute; inset:0; pointer-events:none; overflow:hidden; }
        .cursor { position:absolute; left:0; top:0; width:22px; height:22px;
          filter:drop-shadow(0 0 7px #4f46e5); }
        .ripple { position:absolute; width:20px; height:20px; box-sizing:border-box;
          border-radius:50%; border:2px solid #786dff; animation:ripple 380ms ease-out forwards; }
        @keyframes ripple { from { transform:scale(.5); opacity:1; } to { transform:scale(2.4); opacity:0; } }
        @media(prefers-reduced-motion:reduce) { .ripple { display:none; } }
      `;
      layer = document.createElement('div');
      layer.className = 'layer';
      cursor = document.createElement('div');
      cursor.className = 'cursor';
      cursor.innerHTML = '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M4 3L11.5 21L14.5 13.5L22 10.5L4 3Z" fill="#4f46e5" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>';
      cursor.style.transform = position(innerWidth / 2, Math.min(40, innerHeight / 2));
      layer.append(cursor);
      shadow.append(style, layer);
    }
    const parent = document.fullscreenElement || document.documentElement;
    if (host.parentNode !== parent) parent.append(host);
  }

  function show(element, runId, click = false) {
    if (runId !== activeRun) return false;
    if (!element?.isConnected) return true;
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height || rect.bottom <= 0 || rect.top >= innerHeight ||
        rect.right <= 0 || rect.left >= innerWidth) return true;

    mount();
    const center = (min, max, edge) => (Math.max(0, min) + Math.min(edge, max)) / 2;
    const x = center(rect.left, rect.right, innerWidth);
    const y = center(rect.top, rect.bottom, innerHeight);
    const previous = new DOMMatrix(getComputedStyle(cursor).transform);
    cursor.getAnimations().forEach(animation => animation.cancel());
    cursor.style.transform = position(x, y);

    if (!click || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return true;

    const rippleAtTarget = () => {
      const ripple = document.createElement('div');
      ripple.className = 'ripple';
      ripple.style.left = `${x - 10}px`;
      ripple.style.top = `${y - 10}px`;
      layer.append(ripple);
      setTimeout(() => ripple.remove(), 400);
    };
    const startX = previous.m41 + 4;
    const startY = previous.m42 + 3;
    const dx = x - startX;
    const dy = y - startY;
    const distance = Math.hypot(dx, dy);
    if (distance < 1) {
      rippleAtTarget();
      return true;
    }
    const bend = Math.min(28, distance * .36);
    // Arc the indicator toward the visible part of the viewport.
    const normalX = -dy / distance;
    const normalY = dx / distance;
    const towardCenter = normalX * (innerWidth - startX - x) + normalY * (innerHeight - startY - y);
    const signedBend = Math.sign(towardCenter || 1) * bend;
    const keyframes = Array.from({length:9}, (_, index) => {
      const progress = index / 8;
      const offset = 2 * progress * (1 - progress) * signedBend;
      return {transform:position(
        startX + progress * dx + offset * normalX,
        startY + progress * dy + offset * normalY,
      )};
    });
    const movement = cursor.animate(keyframes, {duration:170, easing:'ease-out'});
    return movement.finished.then(() => {
      if (layer?.isConnected && activeRun === runId) rippleAtTarget();
      return activeRun === runId;
    }, () => activeRun === runId);
  }

  globalThis.__v7AgentCursor = Object.freeze({show});
  chrome.runtime.onConnect.addListener(port => {
    const prefix = 'autofill-agent-cursor:';
    if (port.sender?.id !== chrome.runtime.id || !port.name.startsWith(prefix)) return;
    activePort?.disconnect();
    hide();
    activePort = port;
    activeRun = port.name.slice(prefix.length);
    mount();
    port.onDisconnect.addListener(() => {
      if (activePort !== port) return;
      activePort = activeRun = null;
      hide();
    });
  });
  addEventListener('pagehide', () => {
    activePort?.disconnect();
    activePort = activeRun = null;
    hide();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cursor?.getAnimations().forEach(animation => animation.finish());
  });
  document.addEventListener('fullscreenchange', () => {
    if (activeRun) mount();
  });
})();
