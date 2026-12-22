const escape = text => String(text).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function formatChatMarkdown(value) {
  const text = String(value || '');
  const pieces = text.split(/(```[^\n`]*\n[\s\S]*?```)/g);
  return pieces.map(part => {
    const code = part.match(/^```([^\n`]*)\n([\s\S]*?)```$/);
    if (code) {
      const language = code[1].trim().replace(/[^\w+.#-]/g, '').slice(0, 30);
      return `<div class="chat-code-block">${language ? `<div class="chat-code-language">${escape(language)}</div>` : ''}<pre><code>${escape(code[2].replace(/\n$/, ''))}</code></pre></div>`;
    }
    return escape(part).replace(/\*\*(.*?)\*\*/g,'<strong>$1</strong>').replace(/\*(.*?)\*/g,'<em>$1</em>').replace(/`([^`\n]+)`/g,'<code class="inline-code">$1</code>').replace(/\n/g,'<br />');
  }).join('');
}
export function visibleChatMessages(messages) {
  return messages.flatMap(message => {
    if (message.role !== 'assistant' || !message.isStep) return [message];
    if (/^(?:🔍\s*)?Planning Step \d+\b|^⚡ \*\*Step \d+:\*\*|^Continuing this task with up to \d+ total steps\.$/.test(message.content)) return [];
    const content = message.content?.replace(/^✅ \*\*Goal Finished:\*\*\s*/, '');
    return content === message.content ? [message] : [{ ...message, content, isStep: false }];
  });
}

export function formatThinkingTime(milliseconds) {
  const seconds = Math.floor(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function createThinkingIndicator() {
  let startTime = null;
  let interval = null;
  let elapsed = 0;
  let detail = '';

  function elapsedMs() {
    return elapsed + (startTime === null ? 0 : performance.now() - startTime);
  }

  function mount() {
    if (startTime === null) return;
    const thread = document.getElementById('chat-thread');
    if (!thread) return;
    let el = document.getElementById('thinking-indicator');
    if (!el) { el = document.createElement('div'); el.id='thinking-indicator'; el.className='thinking-indicator'; el.setAttribute('role','status'); thread.appendChild(el); thread.scrollTop=thread.scrollHeight; }
    const label = `Thinking · ${formatThinkingTime(elapsedMs())}${detail ? ` · ${detail}` : ''}`;
    if (el.textContent !== label) el.textContent = label;
  }

  function pause() {
    elapsed = elapsedMs();
    startTime = null;
    clearInterval(interval);
    interval = null;
    document.getElementById('thinking-indicator')?.remove();
  }
  return {
    start() {
      if (startTime !== null) return;
      startTime = performance.now();
      mount();
      interval = setInterval(mount, 250);
    },
    stop() { pause(); elapsed = 0; detail = ''; },
    setDetail(message) { detail = message; mount(); },
    pause,
    elapsedMs,
    mount,
  };
}
