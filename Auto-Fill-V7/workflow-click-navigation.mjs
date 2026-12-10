import { safeTabUrl } from './chat-sessions.mjs';
import { isApplyConfirmation, moveLinkedNavigation, settleTaskTab, watchClickNavigation } from './chat-tab-navigation.mjs';

const applicationClicks = new Map();
const naukriHost = /(?:^|\.)naukri\.com$/i;
const companyApplyRedirectPath = '/cloudgateway-apply/apply-services/v0/apply/saveCompanyApply';

function isEmployerRoute(url) {
  const { hostname, pathname } = new URL(url);
  return !naukriHost.test(hostname) || pathname.replace(/\/$/, '') === companyApplyRedirectPath;
}

function rememberApplicationDestination(click, value) {
  const url = safeTabUrl(value);
  if (!click || !url || click.urls.size >= 8) return;
  if (isApplyConfirmation(url) || isEmployerRoute(url)) click.urls.add(url);
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (!['WORKFLOW_APPLICATION_DESTINATION', 'WORKFLOW_APPLICATION_TRACE'].includes(message?.type) ||
      sender.id !== chrome.runtime.id) return;
  const click = applicationClicks.get(message.id);
  if (!click || sender.tab?.id !== click.tabId || sender.frameId !== 0 || sender.documentId !== click.documentId) return;
  if (message.type === 'WORKFLOW_APPLICATION_DESTINATION') {
    rememberApplicationDestination(click, message.url);
  } else if (click.trace && ['popup_requested', 'apply_request', 'apply_response'].includes(message.kind)) {
    const script = safeTabUrl(message.script);
    click.trace(message.kind, click.tabId, message.url, {
      ...(script ? { initiator: new URL(script).origin + new URL(script).pathname,
        line: Number(message.line) || undefined, column: Number(message.column) || undefined } : {}),
      ...(/^[A-Z]{1,12}$/.test(message.method) ? { method: message.method } : {}),
      ...(Number.isInteger(message.status) ? { status: message.status } : {}),
    });
  }
});

// Runs in the page. Observe requests started by this click using the page's existing response access.
function observeClickRedirect(id, mode, allowedOrigin, trace, companyApplyRedirectPath) {
  const key = Symbol.for('autofill.workflow.click.' + id);
  if (mode !== 'start' && mode !== 'continue') return window[key]?.(mode);

  const event = 'autofill-workflow-click:' + id;
  const active = Symbol.for('autofill.workflow.activeClick');
  window[active]?.('finish');
  const xhr = XMLHttpRequest.prototype;
  const forms = HTMLFormElement.prototype;
  const anchors = HTMLAnchorElement.prototype;
  let originalFetch;
  let originalOpen;
  let originalSubmit;
  const anchorClick = Object.getOwnPropertyDescriptor(anchors, 'click');
  const originalClick = anchors.click;
  let xhrOpen;
  let xhrSend;
  const xhrUrls = new WeakMap();
  const apiUrls = new Set();
  const applicationPopups = new Set();
  const naukriHost = /(?:^|\.)naukri\.com$/i;
  let companyApplication = false;
  let captureUntil = 0;
  let routeUntil = 0;
  let requestCount = 0;
  let pending = 0;
  let closed = false;
  let timer = setTimeout(close, 75000);

  function httpUrl(value, base = location.href) {
    if (typeof value !== 'string' || !value.trim()) return null;
    try {
      const url = new URL(value, base);
      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
    } catch {
      return null;
    }
  }

  function redirectUrl(value, base) {
    const url = httpUrl(value, base);
    return url && (!allowedOrigin || url.origin === allowedOrigin) && url.href !== location.href ? url.href : null;
  }

  function report(kind, url, details = {}) {
    if (!trace || !companyApplication || closed) return;
    document.dispatchEvent(new CustomEvent('autofill-workflow-trace:' + id, {
      detail: { kind, url, ...details },
    }));
  }

  function initiator() {
    for (const frame of String(new Error().stack || '').split('\n')) {
      const match = frame.match(/(https?:\/\/[^\s)]+):(\d+):(\d+)\)?$/);
      if (match) return { script: match[1], line: Number(match[2]), column: Number(match[3]) };
    }
  }

  function addJsonRedirects(body, base) {
    for (const item of [body, body?.data, body?.result, body?.response]) {
      for (const field of ['redirectUrl', 'redirectURL', 'redirect_url', 'redirectTo', 'redirect_to',
        'redirectLink', 'redirect_link', 'applyUrl', 'applyURL', 'apply_url', 'applicationUrl',
        'applicationURL', 'application_url', 'externalApplyUrl', 'external_apply_url']) {
        const url = redirectUrl(item?.[field], base);
        if (url) apiUrls.add(url);
      }
    }
  }

  const json = type => /(?:\/|\+)json\b/i.test(type || '');
  const html = type => /\btext\/html\b/i.test(type || '');
  const maxBodyBytes = 64 * 1024;

  async function readFetch(response) {
    if (closed || !response.ok) return;
    const type = response.headers.get('content-type');
    if (response.redirected && html(type)) {
      const url = redirectUrl(response.url);
      if (url) apiUrls.add(url);
    }
    if (!json(type) || !response.body || Number(response.headers.get('content-length')) > maxBodyBytes) return;
    const reader = response.clone().body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let bytes = 0;
    try {
      while (!closed) {
        const { done, value } = await reader.read();
        if (done) {
          if (!closed) addJsonRedirects(JSON.parse(text + decoder.decode()), response.url);
          return;
        }
        bytes += value.byteLength;
        if (bytes > maxBodyBytes) return;
        text += decoder.decode(value, { stream: true });
      }
    } finally {
      reader.cancel().catch(() => {});
    }
  }

  function watchingRequest(url) {
    return !closed && performance.now() < captureUntil && requestCount < 6 && Boolean(url);
  }

  function trackedFetch(input, options) {
    const result = Reflect.apply(originalFetch, this, arguments);
    const url = httpUrl(input instanceof Request || input instanceof URL ? input.url || input.href : input);
    if (watchingRequest(url)) {
      requestCount++;
      pending++;
      const traceRequest = trace && naukriHost.test(url.hostname);
      if (traceRequest) report('apply_request', url.href, {
        method: String(options?.method || (input instanceof Request && input.method) || 'GET').toUpperCase(),
        ...initiator(),
      });
      result.then(response => {
        if (traceRequest) report('apply_response', url.href, { status: response.status });
        return readFetch(response);
      }).catch(() => {}).finally(() => { pending--; });
    }
    return result;
  }

  function trackedXhrOpen(method, value) {
    const result = Reflect.apply(xhrOpen, this, arguments);
    const url = httpUrl(value instanceof URL ? value.href : value);
    if (watchingRequest(url)) xhrUrls.set(this, { url, method });
    return result;
  }

  function trackedXhrSend() {
    const request = xhrUrls.get(this);
    if (!request || !watchingRequest(request.url)) return Reflect.apply(xhrSend, this, arguments);
    const requestUrl = request.url.href;
    xhrUrls.delete(this);
    requestCount++;
    pending++;
    const traceRequest = trace && naukriHost.test(request.url.hostname);
    if (traceRequest) report('apply_request', requestUrl, { method: String(request.method).toUpperCase(), ...initiator() });
    const read = () => {
      pending--;
      if (traceRequest) report('apply_response', requestUrl, { status: this.status });
      if (closed || this.status < 200 || this.status >= 300) return;
      try {
        const type = this.getResponseHeader('content-type');
        if (this.responseURL && this.responseURL !== requestUrl && html(type)) {
          const url = redirectUrl(this.responseURL);
          if (url) apiUrls.add(url);
        }
        if (!json(type)) return;
        if (this.responseType === 'json') addJsonRedirects(this.response, this.responseURL);
        else if (['', 'text'].includes(this.responseType) && this.responseText.length <= maxBodyBytes) {
          addJsonRedirects(JSON.parse(this.responseText), this.responseURL);
        }
      } catch {
        // The page still receives its response if it didn't contain a usable destination.
      }
    };
    this.addEventListener('loadend', read, { once: true });
    try {
      return Reflect.apply(xhrSend, this, arguments);
    } catch (error) {
      this.removeEventListener('loadend', read);
      pending--;
      throw error;
    }
  }

  function routesInThisTab(value) {
    const url = httpUrl(value instanceof URL ? value.href : value, document.baseURI);
    if (closed || performance.now() >= routeUntil || (allowedOrigin && url?.origin !== allowedOrigin)) return null;
    return url;
  }

  function isSeparateTarget(target) {
    const name = String(target);
    if (['_self', '_top', '_parent', '_unfencedtop'].includes(name.toLowerCase())) return false;
    if (name.toLowerCase() === '_blank') return true;
    return Boolean(name) && name !== window.name &&
      !Array.from(document.querySelectorAll('iframe[name], frame[name]')).some(frame => frame.name === name);
  }

  function setCurrentTarget(element, attribute) {
    const original = element.getAttribute(attribute);
    element.setAttribute(attribute, '_self');
    return () => {
      if (element.getAttribute(attribute) !== '_self') return;
      if (original === null) element.removeAttribute(attribute);
      else element.setAttribute(attribute, original);
    };
  }

  function trackedOpen(value, target, features) {
    const destination = routesInThisTab(value);
    const separate = isSeparateTarget(target || '_blank');
    if (trace && companyApplication && separate) {
      report('popup_requested', destination?.href || (value ? undefined : 'about:blank'), initiator());
    }
    if (destination && separate) {
      const employerRoute = !naukriHost.test(destination.hostname) ||
        destination.pathname.replace(/\/$/, '') === companyApplyRedirectPath;
      const confirmation = destination.origin === location.origin && /\/showAcp\/?$/i.test(destination.pathname);
      if (companyApplication && (employerRoute || confirmation)) {
        // Let the Apply handler finish before choosing between the employer view and the confirmation.
        if (applicationPopups.size < 8 && !applicationPopups.has(destination.href)) {
          applicationPopups.add(destination.href);
          document.dispatchEvent(new CustomEvent('autofill-workflow-popup:' + id, {detail:destination.href}));
        }
        return Reflect.apply(originalOpen, this, ['', '_self', features]);
      }
      return Reflect.apply(originalOpen, this, [value, '_self', features]);
    }
    return Reflect.apply(originalOpen, this, arguments);
  }

  function formTarget(form, submitter) {
    const override = submitter?.hasAttribute('formtarget');
    const owner = override ? submitter : form;
    const attribute = override ? 'formtarget' : 'target';
    const target = owner.getAttribute(attribute) ?? form.getAttribute('target') ??
      document.querySelector('base[target]')?.target ?? '';
    const action = (submitter?.getAttribute('formaction') ?? form.getAttribute('action')) || location.href;
    const method = submitter?.getAttribute('formmethod') ?? form.getAttribute('method') ?? 'get';
    if (method.toLowerCase() !== 'dialog' && routesInThisTab(action) && isSeparateTarget(target)) {
      return setCurrentTarget(owner, attribute);
    }
  }

  function submit(event) {
    if (event.target instanceof HTMLFormElement) {
      const restore = formTarget(event.target, event.submitter);
      if (restore) setTimeout(restore, 0);
    }
  }

  function trackedSubmit() {
    const restore = this instanceof HTMLFormElement && formTarget(this);
    try { return Reflect.apply(originalSubmit, this, arguments); }
    finally { if (restore) restore(); }
  }

  function trackedAnchorClick() {
    const target = this instanceof HTMLAnchorElement &&
      (this.getAttribute('target') ?? document.querySelector('base[target]')?.target ?? '');
    const restore = target && !this.hasAttribute('download') && routesInThisTab(this.href) &&
      isSeparateTarget(target) && setCurrentTarget(this, 'target');
    try { return Reflect.apply(originalClick, this, arguments); }
    finally { if (restore) restore(); }
  }

  function start(event) {
    companyApplication = !allowedOrigin && event?.detail === 'company-application' && naukriHost.test(location.hostname);
    originalFetch = window.fetch;
    originalOpen = window.open;
    originalSubmit = forms.submit;
    xhrOpen = xhr.open;
    xhrSend = xhr.send;
    captureUntil = performance.now() + 150;
    routeUntil = performance.now() + 6000;
    window.fetch = trackedFetch;
    window.open = trackedOpen;
    xhr.open = trackedXhrOpen;
    xhr.send = trackedXhrSend;
    forms.submit = trackedSubmit;
    anchors.click = trackedAnchorClick;
    document.addEventListener('submit', submit, true);
    document.addEventListener('pointerdown', stopOnUserInput, true);
    document.addEventListener('keydown', stopOnUserInput, true);
    clearTimeout(timer);
    timer = setTimeout(close, 6000);
  }

  function stopOnUserInput(event) {
    if (event.isTrusted) close();
  }

  function close() {
    closed = true;
    clearTimeout(timer);
    document.removeEventListener(event, start);
    document.removeEventListener('pointerdown', stopOnUserInput, true);
    document.removeEventListener('keydown', stopOnUserInput, true);
    document.removeEventListener('submit', submit, true);
    if (window.fetch === trackedFetch) window.fetch = originalFetch;
    if (window.open === trackedOpen) window.open = originalOpen;
    if (xhr.open === trackedXhrOpen) xhr.open = xhrOpen;
    if (xhr.send === trackedXhrSend) xhr.send = xhrSend;
    if (forms.submit === trackedSubmit) forms.submit = originalSubmit;
    if (anchors.click === trackedAnchorClick) {
      if (anchorClick) Object.defineProperty(anchors, 'click', anchorClick);
      else delete anchors.click;
    }
    if (window[active] === window[key]) delete window[active];
    delete window[key];
  }

  window[active] = window[key] = action => {
    const result = { pending, url: apiUrls.size === 1 ? [...apiUrls][0] : null, applicationPopups:[...applicationPopups] };
    if (action === 'finish') close();
    return result;
  };
  if (mode === 'continue') start();
  else document.addEventListener(event, start, { once: true });
  return true;
}

export async function prepareWorkflowClick(tabId, { allowedOrigin, signal, documentId, trace } = {}) {
  const tab = await chrome.tabs.get(tabId);
  const id = crypto.randomUUID();
  signal ??= new AbortController().signal;
  const watch = watchClickNavigation(tabId, tab.url, signal, trace);
  const originalTarget = documentId ? { tabId, documentIds:[documentId] } : { tabId };
  const probe = async (mode, target = originalTarget) => {
    const [injection] = await chrome.scripting.executeScript({
      target,
      injectImmediately: true,
      world: 'MAIN',
      func: observeClickRedirect,
      args: [id, mode, allowedOrigin || null, Boolean(trace), companyApplyRedirectPath],
    }).catch(() => []);
    return injection;
  };
  const armed = await probe('start');
  const target = armed?.result && armed.documentId ? { tabId, documentIds:[armed.documentId] } : null;
  const confirmations = new Map();
  const source = safeTabUrl(tab.url) && new URL(tab.url);
  const isSourceConfirmation = url => isApplyConfirmation(url) && new URL(url).origin === source?.origin;
  const application = target && !allowedOrigin && naukriHost.test(source?.hostname)
    ? { tabId, documentId: armed.documentId, urls: new Set(), trace }
    : null;
  if (application) applicationClicks.set(id, application);

  const continueApplication = event => {
    // A confirmation document can open the employer page after the original page is gone.
    if (signal.aborted || event.tabId !== tabId || event.frameId !== 0 ||
        !event.documentId || confirmations.has(event.documentId) || !isSourceConfirmation(event.url)) return;
    const target = { tabId, documentIds:[event.documentId] };
    confirmations.set(event.documentId, probe('continue', target));
  };
  chrome.webNavigation?.onCommitted.addListener(continueApplication);

  async function close() {
    applicationClicks.delete(id);
    watch.close();
    chrome.webNavigation?.onCommitted.removeListener(continueApplication);
    const pending = [...confirmations.entries()];
    confirmations.clear();
    await Promise.all([
      target ? probe('finish', target) : null,
      ...pending.map(async ([confirmationId, installed]) => {
        if ((await installed)?.result) await probe('finish', { tabId, documentIds:[confirmationId] });
      }),
    ]);
  }

  async function finish(result, {dispatchError, checkCancelled = () => {}, canMove = async () => true} = {}) {
    function check() {
      signal.throwIfAborted();
      checkCancelled();
    }
    const navigated = retargeted => ({ ...result, success: true, navigated: true, retargeted });
    const loadError = { navigationError: 'The clicked link did not load in the workflow tab.' };
    const observeNavigation = (targetUrl, expectNavigation) => watch.result({
      targetUrl, expectNavigation, clickSucceeded: !dispatchError && result?.success !== false,
      preferSource: true, followApplication: !allowedOrigin, checkCancelled: check,
    });
    async function followChild(child) {
      if (!await canMove()) return false;
      check();
      const landed = await moveLinkedNavigation(tabId, tab.url, child, signal, allowedOrigin).catch(() => null);
      check();
      return Boolean(landed);
    }

    check();
    const observed = target && (await probe('status', target))?.result;
    const navigation = await observeNavigation(result?.href, Boolean(
      result?.requiresNavigation || result?.opensNewTab || observed?.pending || observed?.applicationPopups.length,
    ));
    check();
    const onConfirmation = Boolean(application && isSourceConfirmation(navigation.source?.url));
    if (navigation.moved && !onConfirmation) {
      return navigation.failed ? loadError : navigated(result?.opensNewTab);
    }

    const redirect = target && (await probe('finish', target))?.result;
    for (const url of redirect?.applicationPopups || []) rememberApplicationDestination(application, url);
    const child = !navigation.moved && navigation.linked && navigation.destination;
    if (child && await followChild(child)) return navigated(true);

    const requested = application ? [...application.urls] : [];
    const employers = requested.filter(isEmployerRoute);
    if (employers.length > 1) return { navigationError: 'Apply opened more than one employer destination.' };
    if (navigation.failed && !employers.length) return loadError;
    if (child && !employers.length) {
      if (dispatchError) throw dispatchError;
      return result;
    }
    if (navigation.moved && !employers.length) return navigated(result?.opensNewTab);

    const confirmation = requested.find(isSourceConfirmation);
    const fallback = !dispatchError && result?.success !== false && (result?.opensNewTab || result?.requiresNavigation) ? result.href : null;
    const destination = employers[0] || safeTabUrl(redirect?.url) || confirmation || safeTabUrl(fallback);
    if (!destination || destination === tab.url || (allowedOrigin && new URL(destination).origin !== allowedOrigin)) {
      if (dispatchError) throw dispatchError;
      return result;
    }

    if (!await canMove()) return result;
    const current = await chrome.tabs.get(tabId);
    if (current.pendingUrl || (current.url !== tab.url && !(employers.length && isSourceConfirmation(current.url)))) {
      await settleTaskTab(tabId, signal);
      check();
      return navigated(result?.opensNewTab);
    }
    check();
    try {
      trace?.('opened_in_original_tab', tabId, destination);
      await chrome.tabs.update(tabId, { url: destination });
    } catch {
      return { navigationError: 'The clicked link could not be opened in the workflow tab.' };
    }
    if (application && isSourceConfirmation(destination)) {
      const next = await observeNavigation(destination, true);
      check();
      if (!next.moved && next.linked && next.destination && await followChild(next.destination)) return navigated(true);
      if (next.failed) return loadError;
    }
    const landed = await settleTaskTab(tabId, signal);
    check();
    if (watch.sourceFailed() || landed?.status !== 'complete' || !safeTabUrl(landed.url) || landed.url === current.url) {
      return loadError;
    }
    return navigated(true);
  }
  return { navigation:{id, allowedOrigin, trace: Boolean(application && trace)}, finish, close };
}

export async function executeWorkflowClick(tabId, dispatch, { allowedOrigin, checkCancelled, trace }) {
  const controller = new AbortController();
  const prepared = await prepareWorkflowClick(tabId, {allowedOrigin, signal:controller.signal, trace});
  try {
    checkCancelled();
    let result, dispatchError;
    try { result = await dispatch(prepared.navigation); }
    catch (error) { dispatchError = error; }
    return await prepared.finish(result, {dispatchError, checkCancelled});
  } finally {
    controller.abort();
    await prepared.close();
  }
}

// Only the opt-in same-tab browsing path uses the workflow redirect observer here.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type !== 'BROWSING_COMPANY_REDIRECT' || sender.id !== chrome.runtime.id ||
      sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) || !sender.documentId) return;
  const source = safeTabUrl(sender.url);
  if (!source || !naukriHost.test(new URL(source).hostname)) return;

  void (async () => {
    let click;
    try {
      const settings = await chrome.storage.local.get('redirectsInNewTab');
      if (settings.redirectsInNewTab !== false) {
        respond(null);
        return;
      }
      click = await prepareWorkflowClick(sender.tab.id, { documentId: sender.documentId });
    } catch {
      respond(null);
      return;
    }
    respond(click.navigation);
    try {
      await click.finish({ success: true, requiresNavigation: true });
    } finally {
      await click.close();
    }
  })().catch(() => {});
  return true;
});
