export const floatingChat = window.parent !== window;
const commandType = 'AUTOFILL_FLOATING_CHAT';
const opacityKey = 'floatingChatOpacity';
let opacity = 32;

const post = (action, data = {}) => {
  window.parent.postMessage({type:'AUTOFILL_FLOATING_CHAT_LAYOUT', action, ...data}, '*');
};

export async function authorizeFloatingChat() {
  const result = await chrome.runtime.sendMessage({
    type:commandType,
    action:'verify',
    token:location.hash.slice(1),
  }).catch(() => null);
  if (!result?.ok) return false;
  const saved = Number(result.opacity);
  if (Number.isFinite(saved)) opacity = Math.max(12, Math.min(92, saved));
  document.documentElement.setAttribute('data-floating-chat', '');
  return true;
}

export function signalFloatingChatReady() {
  if (floatingChat) post('ready', {opacity});
}

const svg = path => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;

export function chatWindowControls() {
  if (!floatingChat) return '';
  return `
    <details id="floating-chat-options">
      <summary class="chat-icon-button" aria-label="Chat panel options" title="Chat panel options">
        ${svg('M4 7h16M4 12h16M4 17h16M9 5v4m6 1v4m-5 1v4')}
      </summary>
      <div class="floating-chat-menu">
        <label for="floating-chat-opacity">Background opacity <output for="floating-chat-opacity">${opacity}%</output></label>
        <input id="floating-chat-opacity" type="range" min="12" max="92" value="${opacity}">
        <div class="floating-menu-row" role="group" aria-label="Panel size">
          <button type="button" data-chat-size="-1">Smaller</button>
          <button type="button" data-chat-size="1">Larger</button>
        </div>
        <div class="floating-menu-row" role="group" aria-label="Move panel">
          <button type="button" data-chat-position="left">Left</button>
          <button type="button" data-chat-position="center">Center</button>
          <button type="button" data-chat-position="right">Right</button>
        </div>
      </div>
    </details>
    <button id="close-floating-chat" class="icon-button" type="button" aria-label="Close floating chat" title="Close floating chat">
      ${svg('m6 6 12 12M18 6 6 18')}
    </button>`;
}

export const chatDragHandle = 'id="chat-drag-handle" tabindex="0" role="group" aria-label="Move AI Chat. Drag or use the arrow keys." title="Drag to move AI Chat"';
export const chatResizeHandle = `<div id="chat-resize-handle" tabindex="0" role="group" aria-label="Resize AI Chat. Drag or use the arrow keys." title="Drag to resize AI Chat">${svg('m9 20 11-11m-5 11 5-5')}</div>`;

function bindKeyboardNudge(element, kind) {
  if (!element) return;
  element.onkeydown = event => {
    const vectors = {ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1]};
    const vector = vectors[event.key];
    if (!vector) return;
    event.preventDefault();
    post('nudge', {kind, dx:vector[0] * 24, dy:vector[1] * 24});
  };
}

export function bindChatWindowControls({onClose}) {
  if (!floatingChat) return;

  bindKeyboardNudge(document.getElementById('chat-drag-handle'), 'move');
  bindKeyboardNudge(document.getElementById('chat-resize-handle'), 'resize');
  const slider = document.getElementById('floating-chat-opacity');
  if (slider) {
    slider.oninput = () => {
      opacity = Number(slider.value);
      slider.previousElementSibling.querySelector('output').textContent = `${opacity}%`;
      post('opacity', {opacity});
    };
    slider.onchange = () => chrome.storage.local.set({[opacityKey]:opacity}).catch(() => {});
  }
  document.querySelectorAll('[data-chat-size]').forEach(button => {
    button.onclick = () => {
      const scale = Number(button.dataset.chatSize);
      post('nudge', {kind:'resize', dx:scale * 64, dy:scale * 48});
    };
  });
  document.querySelectorAll('[data-chat-position]').forEach(button => {
    button.onclick = () => post('place', {position:button.dataset.chatPosition});
  });
  const close = document.getElementById('close-floating-chat');
  if (close) close.onclick = () => {
    onClose();
    post('close');
  };
}
