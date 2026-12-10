// Runs in the extension's isolated content-script world.
(() => {
  if (globalThis.autoFillDocumentPicker) return;
  const selector = 'input[type="file"]:enabled:not([webkitdirectory],[aria-disabled="true"])';
  const hostId = '__autofill_file_picker_host';
  const styles = new CSSStyleSheet();
  styles.replaceSync(`
    :host { all: initial; }
    dialog { color-scheme: dark; box-sizing: border-box; width: min(520px, calc(100vw - 28px));
      max-height: calc(100dvh - 28px); padding: 20px; border: 1px solid #585b65; border-radius: 16px;
      background: #292b30; color: #f5f5f7; box-shadow: 0 18px 65px #0009;
      font: 14px/1.45 Inter, system-ui, sans-serif; }
    dialog::backdrop { background: #0a0c12aa; }
    header, footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    header { align-items: flex-start; margin-bottom: 16px; }
    footer { margin-top: 14px; flex-wrap: wrap; }
    h2 { margin: 0 0 4px; font-size: 19px; line-height: 1.25; }
    p { margin: 0; color: #c5c8d0; overflow-wrap: anywhere; }
    button, input { box-sizing: border-box; font: inherit; }
    button { min-height: 44px; padding: 7px 12px; border: 1px solid #626671; border-radius: 9px;
      background: #3b3e46; color: inherit; cursor: pointer; }
    button:hover { background: #4a4f5a; }
    button:disabled { opacity: .6; cursor: wait; }
    :focus-visible { outline: 2px solid #8fe5ed; outline-offset: 2px; }
    .search { width: 100%; min-height: 42px; padding: 8px 11px; border: 1px solid #626671;
      border-radius: 8px; color: inherit; background: #202228; }
    .files { max-height: min(39dvh, 300px); overflow: auto; display: grid; gap: 7px; padding: 4px; margin: 8px -4px 0; }
    .files button { display: flex; align-items: center; justify-content: space-between; text-align: left; gap: 12px; }
    .files strong { overflow-wrap: anywhere; }
    .files small { color: #c5c8d0; display: block; overflow-wrap: anywhere; }
    .files .default { color: #a7eaca; }
    .empty { padding: 10px 4px; }
    .status { min-width: 0; flex: 1 1 150px; font-size: 13px; }
  `);
  let allWeb = false;
  let active;
  let installed = false;
  let userClick = false;
  let gestureTimer;
  let nativePicker = false;

  function fileField(element) {
    if (!(element instanceof Element)) return null;
    if (element.matches(selector)) return element;
    const control = element.closest('button,[role="button"],input[type="button"]');
    if (control) {
      const root = control.getRootNode();
      const input = root.getElementById(control.getAttribute('aria-controls')?.trim() || '');
      return input?.matches(selector) ? input : null;
    }
    if (element.closest('a[href],[role="link"],select,textarea,input')) return null;
    const labeled = element.closest('label')?.control;
    return labeled?.matches(selector) ? labeled : null;
  }

  function accepts(input, file) {
    const rules = input.accept.toLowerCase().split(',').map(rule => rule.trim()).filter(Boolean);
    const name = file.name.toLowerCase();
    const type = (file.type || '').toLowerCase();
    return !rules.length || rules.some(rule => rule.startsWith('.') ? name.endsWith(rule) :
      rule.endsWith('/*') ? type.startsWith(rule.slice(0, -1)) : type === rule);
  }

  async function request(action, file) {
    const reply = await chrome.runtime.sendMessage({type:'AUTOFILL_DOCUMENT_PICKER', action, file});
    if (!reply?.ok) throw new Error(reply?.error || 'Could not open the document library.');
    return reply.result;
  }

  function close() {
    if (!active) return;
    const {dialog, host, trigger} = active;
    active = null;
    dialog.close();
    host.remove();
    if (trigger?.isConnected) trigger.focus({preventScroll:true});
  }

  function storedFile(record) {
    const binary = atob(record.data.replace(/^data:[^,]*;base64,/, ''));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return new File([bytes], record.name || record.fileName, {type:record.type || record.mimeType || ''});
  }

  function open(target, onAttach) {
    const input = fileField(target);
    if (!input?.isConnected) return false;
    close();
    const host = document.createElement('div');
    host.id = hostId;
    const shadow = host.attachShadow({mode:'closed'});
    shadow.adoptedStyleSheets = [styles];
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-labelledby', 'autofill-document-title');
    dialog.innerHTML = `
      <header><div><h2 id="autofill-document-title">AutoFill file picker</h2><p class="destination"></p></div>
        <button type="button" class="dismiss">Cancel</button></header>
      <input type="search" class="search" aria-label="Search saved files" placeholder="Search saved files" autofocus>
      <div class="files" aria-label="Saved files"></div>
      <footer><p class="status" role="status"></p><button class="browse" type="button">${onAttach || allWeb ? 'Add from File Explorer' : 'Use File Explorer'}</button></footer>
      <input type="file" class="device" hidden>
    `;
    dialog.querySelector('.destination').textContent = `Upload to ${location.hostname}`;
    shadow.append(dialog);
    document.documentElement.append(host);
    const picker = {dialog, host, trigger:document.activeElement, onAttach};
    active = picker;
    const status = dialog.querySelector('.status');
    const search = dialog.querySelector('.search');
    const list = dialog.querySelector('.files');
    const browse = dialog.querySelector('.browse');
    if (onAttach || allWeb) browse.title = 'Save the chosen file in AutoFill Documents and attach it here';
    const device = dialog.querySelector('.device');
    device.accept = input.accept;
    const current = () => active === picker && host.isConnected;
    let busy = false;
    let files = [];

    function render() {
      const term = search.value.trim().toLowerCase();
      const matches = files.filter(file => `${file.name} ${file.label || ''}`.toLowerCase().includes(term));
      list.replaceChildren();
      for (const record of matches) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'cfp-file-card';
        button.dataset.id = record.id;
        const details = document.createElement('span');
        const name = document.createElement('strong');
        name.textContent = record.name;
        details.append(name);
        if (record.label && record.label !== record.name) {
          const label = document.createElement('small');
          label.textContent = record.label;
          details.append(label);
        }
        button.append(details);
        if (record.isDefault) {
          const badge = document.createElement('small');
          badge.className = 'default';
          badge.textContent = 'Default';
          button.append(badge);
        }
        button.onclick = event => {
          if (!event.isTrusted) return;
          select(async () => {
            const stored = await chrome.storage.local.get(['resumes', 'uploadedFiles']);
            const saved = [stored.resumes, stored.uploadedFiles].flatMap(value => Array.isArray(value) ? value : [])
              .find(file => file?.id === record.id && typeof file.data === 'string' && file.data);
            if (!saved) throw new Error('That file was removed from Documents.');
            return {file:storedFile(saved), record};
          });
        };
        list.append(button);
      }
      if (!matches.length) {
        const empty = document.createElement('p');
        empty.className = 'empty';
        empty.textContent = term ? 'No matching saved files.' : 'No compatible saved files.';
        list.append(empty);
      }
    }

    async function select(load) {
      if (busy || !current()) return;
      busy = true;
      status.textContent = 'Preparing file…';
      try {
        const {file, record} = await load();
        if (!current()) return;
        if (!input.isConnected || !input.matches(selector)) throw new Error('The upload field changed. Open it again to choose a file.');
        if (!accepts(input, file)) throw new Error('This upload field accepts a different file type.');
        const transfer = new DataTransfer();
        if (input.multiple) for (const previous of input.files) transfer.items.add(previous);
        transfer.items.add(file);
        input.files = transfer.files;
        input.dispatchEvent(new Event('input', {bubbles:true, composed:true}));
        input.dispatchEvent(new Event('change', {bubbles:true}));
        await onAttach?.(record, input);
        if (current()) close();
      } catch (error) {
        if (current()) status.textContent = error.message;
      } finally {
        busy = false;
      }
    }

    dialog.addEventListener('cancel', close);
    dialog.querySelector('.dismiss').onclick = close;
    search.oninput = render;
    browse.onclick = event => {
      if (!event.isTrusted || busy || !current()) return;
      // In all-web mode, a file selected from File Explorer becomes a saved
      // AutoFill document too. That makes it available to later website uploads
      // and to Extension AI, rather than treating it as a one-off native upload.
      if (onAttach || allWeb) {
        device.click();
        return;
      }
      try {
        if (!input.isConnected || !input.matches(selector)) throw new Error('The upload field changed. Open it again.');
        nativePicker = true;
        input.showPicker();
        close();
      } catch (error) {
        status.textContent = error.message;
      } finally {
        nativePicker = false;
      }
    };
    device.onchange = () => {
      const file = device.files?.[0];
      // This input lives inside AutoFill's closed shadow root. A browser file
      // chooser can report a synthetic change in automated environments, so the
      // selected FileList—not the event's trust flag—is the reliable signal.
      if (!file) return;
      device.value = '';
      select(async () => {
        if (!accepts(input, file)) throw new Error('This upload field accepts a different file type.');
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',', 2)[1]);
          reader.onerror = () => reject(new Error('Could not read the selected file.'));
          reader.readAsDataURL(file);
        });
        const record = await request('add', {name:file.name, label:file.name, type:file.type, size:file.size, data});
        return {file, record};
      });
    };
    dialog.showModal();
    status.textContent = 'Loading saved files…';
    request('list').then(result => {
      if (!current()) return;
      files = result.filter(file => accepts(input, file));
      files.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
      status.textContent = '';
      render();
    }).catch(error => { if (current()) status.textContent = error.message; });
    return true;
  }

  function install(recording) {
    if (installed || !/^https?:$/.test(location.protocol)) return;
    installed = true;
    const setMode = value => {
      allWeb = value === 'all_web';
      if (!allWeb && active && !active.onAttach) close();
    };
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.fileUploadMode) setMode(changes.fileUploadMode.newValue);
    });
    chrome.storage.local.get('fileUploadMode').then(value => setMode(value.fileUploadMode)).catch(() => {});
    document.addEventListener('click', event => {
      const context = recording();
      if (context?.blocked || (!allWeb && !context?.onAttach) || nativePicker || event.defaultPrevented) return;
      const path = event.composedPath();
      if (active && path.includes(active.host)) return;
      if (event.isTrusted) {
        userClick = true;
        clearTimeout(gestureTimer);
        gestureTimer = setTimeout(() => { userClick = false; }, 0);
      } else if (!userClick || !navigator.userActivation.isActive || !path[0]?.matches?.(selector)) return;
      const input = fileField(path.find(node => node instanceof Element));
      if (!input || !open(input, context?.onAttach)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }

  globalThis.autoFillDocumentPicker = {open, fileField, close, install};
})();
