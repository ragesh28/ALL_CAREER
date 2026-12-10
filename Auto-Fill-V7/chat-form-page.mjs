export const applyButtonPattern = /^(?:(?:easy|quick)\s+)?apply(?:\s+now)?(?:\s+(?:for\s+(?:(?:this|the)\s+)?(?:job|role|position|opening)|on\s+(?:(?:the|our|company|employer)\s+){0,2}(?:site|website)))?\s*(?:[↗›→»])?$/i;
export const companyApplyPattern = /\bapply\s+on\s+(?:(?:the|our|an?)\s+)?(?:company|employer|external)(?:['’]s)?\s+(?:site|website)\b/i;
const avoidsClick = /\b(?:do\s+not|don['’]?t|without|never)\s+(?:(?:first|automatically|actually)\s+)?(?:click(?:ing)?|clcik|clic|tap(?:ping)?|press(?:ing)?)\b/i;

export function requestedApplyClick(goal) {
  return /\b(?:click|tap|press|clcik|clic)\s+(?:(?:on|the|this|a)\s+){0,3}["']?(?:(?:easy|quick)\s+)?apply\b/i.test(goal) &&
    !avoidsClick.test(goal) && !/\b(?:how to|how do i|tell me how|which button)\b/i.test(goal);
}

export function requestedCompanyApplication(goal) {
  const companyLink = companyApplyPattern.test(goal) ||
    /\b(?:company|employer)\s+application\s+(?:link|url|page)\b/i.test(goal);
  return companyLink && /\b(?:open|visit|navigate\s+to|go\s+to)\b/i.test(goal) &&
    !/\b(?:how\s+(?:to|do i|does|would)|(?:do\s+not|don['’]?t|never)\s+(?:open|visit|navigate|go))\b/i.test(goal) &&
    !/\b(?:then|and)\s+(?:also\s+|then\s+)?(?:fill|submit|upload|attach|apply|complete|answer)\b/i.test(goal) &&
    (avoidsClick.test(goal) || !/\b(?:click|clcik|clic|tap|press|submit)\b/i.test(goal));
}

export function requestedFirstJob(goal) {
  return /^(?:please\s+)?(?:click|clcik|tap|open)\s+(?:on\s+)?(?:the\s+)?(?:first|1st)\s+(?:(?:listed|visible)\s+)?job(?:\s+(?:listing|result|title))?(?:\s+(?:on|in)\s+(?:this|the)\s+page)?(?:\s+in\s+(?:the\s+)?(current|this|same)\s+(?:browser\s+)?tab)?[.!]?$/i.exec(goal.trim());
}

export function requestedOpenLink(goal) {
  return /^(?:please\s+)?open\s+(?:the\s+)?link\s+['"]([^'"\r\n]+)['"](?:\s+in\s+(?:(?:a|the)\s+)?(new|current|this|same)\s+(?:browser\s+)?tab)?[.!]?$/i.exec(goal.trim());
}

// Serialized by chrome.scripting.executeScript. Read only addresses published by the current job page.
export function inspectCompanyApplication(expectedUrl, labelPattern) {
  if (location.href !== expectedUrl) return {pageChanged:true};
  const label = new RegExp(labelPattern, 'i');
  const asWebUrl = value => {
    if (typeof value !== 'string' || !value.trim() || /[{}]/.test(value)) return null;
    try {
      const url = new URL(value, document.baseURI);
      return ['http:','https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
    } catch { return null; }
  };
  const pageKey = url => url ? url.origin + url.pathname.replace(/\/+$/, '') : '';
  const source = pageKey(new URL(location.href));
  const address = value => {
    const url = asWebUrl(value);
    return url && pageKey(url) !== source ? url.href : '';
  };
  const uniqueAddress = values => {
    const urls = [...new Set(values.filter(Boolean))];
    return urls.length > 1 ? {ambiguous:true} : {href:urls[0]};
  };
  const controls = [...document.querySelectorAll('a,button,input[type="button"],[role="button"],[role="link"]')]
    .filter(el => el.getClientRects().length && !el.closest('[hidden],[inert],[aria-hidden="true"]') &&
      !el.matches(':disabled,[aria-disabled="true"],[download]') && getComputedStyle(el).visibility === 'visible' &&
      !(el.form && ['submit','image'].includes(el.type)) &&
      label.test(el.getAttribute('aria-label') || el.innerText || el.value || ''));
  const attributes = ['data-apply-url','data-application-url','href','data-href','data-url','data-redirect-url'];
  const declared = uniqueAddress(controls.map(el => attributes.map(key => address(el.getAttribute(key))).find(Boolean)));
  if (declared.href || declared.ambiguous) return declared;

  const jobId = location.pathname.match(/-(\d+)\/?$/)?.[1];
  const list = value => Array.isArray(value) ? value : value == null ? [] : [value];
  const typed = (item, name) => list(item?.['@type']).some(type =>
    typeof type === 'string' && type.split(/[/#:]/).at(-1) === name);
  const applyAddresses = record => [record.applyUrl,record.applicationUrl,record.externalApplyUrl];
  const postings = [];
  const addresses = [];
  for (const script of [...document.querySelectorAll('script[type="application/ld+json"],script[type="application/json"]')].slice(0,32)) {
    if (script.textContent.length > 1024 * 1024) continue;
    let data;
    try { data = JSON.parse(script.textContent); } catch { continue; }
    if (script.type === 'application/ld+json') {
      postings.push(...list(data).flatMap(item => [item,...list(item?.['@graph'])]).filter(item => typed(item,'JobPosting')));
    } else {
      for (const job of list(data?.jobDetails ?? data?.props?.pageProps?.jobDetails)) {
        const detailsUrl = asWebUrl(job?.jobUrl || job?.jdURL || job?.url);
        if (job && (pageKey(detailsUrl) === source || jobId && String(job.jobId ?? job.id ?? '') === jobId)) {
          addresses.push(...applyAddresses(job),job.redirectURL);
        }
      }
    }
  }
  for (const job of postings) {
    const listedUrl = asWebUrl(job.url || job['@id']);
    if (listedUrl ? pageKey(listedUrl) !== source : postings.length !== 1) continue;
    addresses.push(...applyAddresses(job));
    for (const action of list(job.potentialAction).filter(item => typed(item,'ApplyAction'))) {
      for (const target of list(action.target)) {
        if (typeof target === 'string') addresses.push(target);
        else if (target && (!target.httpMethod || /^GET$/i.test(target.httpMethod))) addresses.push(target.urlTemplate || target.url);
      }
    }
  }
  return uniqueAddress(addresses.map(address));
}

// Serialized by chrome.scripting.executeScript. Keep all DOM helpers local.
export function inspectChatPage(action = null) {
  if (action?.expectedUrl && location.href !== action.expectedUrl) return {pageChanged:true};
  const refs = window.__autofillElementMap ||= {};
  const reverse = window.__autofillElementReverseMap ||= new WeakMap();
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 240);
  const refFor = element => {
    let ref = reverse.get(element);
    if (!ref || refs[ref]?.deref?.() !== element) {
      do {
        window.__autofillRefCounter = (window.__autofillRefCounter || 0) + 1;
        ref = `ref_${window.__autofillRefCounter}`;
      } while (refs[ref]);
      refs[ref] = new WeakRef(element);
      reverse.set(element, ref);
    }
    return ref;
  };
  const labelOf = element => clean(
    (element.getAttribute('aria-labelledby') || '').split(/\s+/).map(id =>
      id ? document.getElementById(id)?.textContent : '').filter(Boolean).join(' ') ||
    element.getAttribute('aria-label') ||
    Array.from(element.labels || [], label => label.textContent).join(' ') ||
    element.placeholder || element.getAttribute('title')
  );
  const buttonLabel = element => labelOf(element) || clean(element.innerText || element.textContent || element.value);
  const applyLabel = new RegExp(action?.applyPattern || '^(?:(?:easy|quick) )?apply(?: now)?$', 'i');
  const nativeLinkSelector = 'a[href],area[href]';
  const linkSelector = nativeLinkSelector + ', a[data-href], [role="link"][data-href]';
  const linkAddress = link => {
    if (!link?.matches(linkSelector) || link.hasAttribute('download')) return {};
    const attributes = link.matches(nativeLinkSelector) ? ['href','data-href'] : ['data-href'];
    for (const linkAttribute of attributes) {
      const value = link.getAttribute(linkAttribute)?.trim();
      if (!value || value.startsWith('#')) continue;
      try {
        const url = new URL(value, link.baseURI);
        if (['http:','https:'].includes(url.protocol) && !url.username && !url.password) {
          return {href:url.href,linkAttribute};
        }
      } catch {}
    }
    return {};
  };
  const choiceGroup = element => element.closest('fieldset,[role="radiogroup"],[role="group"]');
  const groupLabel = group => group ? clean(group.querySelector('legend')?.textContent || labelOf(group)) : '';
  const sensitive = (label, element) => /\b(?:agree|consent|certify|declare|terms (?:of|and)|privacy policy|optional cookies)\b/i
    .test(`${label} ${groupLabel(choiceGroup(element))}`);
  const visible = element => element.getClientRects().length &&
    !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
    !['hidden','collapse'].includes(getComputedStyle(element).visibility) &&
    getComputedStyle(element).opacity !== '0';
  const enabled = element => !element.matches(':disabled,[readonly],[aria-disabled="true"]');
  const fileControl = element => {
    if (!element.matches('input[type="file"]:not([webkitdirectory])') || !enabled(element)) return null;
    if (visible(element)) return element;
    const label = Array.from(element.labels || []).find(node => visible(node) && enabled(node));
    if (label || !element.id) return label || null;
    const controls = element.getRootNode().querySelectorAll(`[aria-controls~="${CSS.escape(element.id)}"]`);
    return Array.from(controls).find(node => visible(node) && enabled(node)) || null;
  };
  const jobResults = () => {
    const jobTitleSelector = '[data-job-title],[data-automation="jobTitle"],[data-job-id] .title,.job-card-list__title';
    const jobPath = /\/(?:job-listings-|jobs\/view\/|viewjob|rc\/clk\?jk=)/;
    const seen = new Set();
    const results = [];
    for (const link of document.querySelectorAll(linkSelector)) {
      const {href} = linkAddress(link);
      if (!href || href.split('#')[0] === location.href.split('#')[0] || seen.has(href)) continue;
      if (!link.matches(jobTitleSelector) && !jobPath.test(href)) continue;
      if (!visible(link) || !enabled(link)) continue;
      const label = buttonLabel(link);
      if (!label) continue;
      seen.add(href);
      results.push({number:results.length + 1, ref:refFor(link), label, href});
      if (results.length === 25) break;
    }
    return results;
  };
  const findClickTarget = referenced => {
    const matchesLabel = (element, label) => label && visible(element) &&
      [buttonLabel(element), clean(element.innerText)].some(text => text.toLowerCase() === label);
    const hint = clean(action.textHint).toLowerCase();
    if (referenced) {
      const link = referenced.closest(linkSelector);
      if (link && visible(link)) return link;
      if (!referenced.matches('button,input,select,textarea,summary,label,[role="button"],[role="link"]')) {
        const label = hint || buttonLabel(referenced).toLowerCase();
        const links = [...referenced.querySelectorAll(linkSelector)].filter(element => matchesLabel(element, label));
        if (links.length === 1) return links[0];
      }
      return visible(referenced) ? referenced : null;
    }
    if (!hint) return null;
    const controls = document.querySelectorAll(action.action === 'open_link' ? linkSelector :
      linkSelector + ',button,input,summary,label,[role="button"],[role="link"],[onclick]');
    const matches = [...controls].filter(element => matchesLabel(element, hint));
    return matches.length === 1 ? matches[0] : null;
  };
  const excluded = /^(?:password|hidden|submit|button|reset|image|color|range|search)$/;
  const typeOf = element => element.type || (element.isContentEditable ? 'contenteditable' : element.getAttribute('role'));
  const checked = element => element.checked ?? element.getAttribute('aria-checked') === 'true';
  const formFieldRequired = element => element.required || element.getAttribute('aria-required') === 'true' ||
    element.classList.contains('sjb-required') || Array.from(element.labels || []).some(label => /\*\s*$/.test(label.textContent.trim()));
  const applicationForms = new Set();
  for (const form of document.forms) {
    const controls = Array.from(form.elements);
    const signature = `${form.id} ${form.className} ${form.getAttribute('aria-label') || ''}`;
    const upload = controls.some(control => control.type === 'file' &&
      /(?:^|\s)(?:resume|résumé|cv)(?:$|\s)/i.test(`${labelOf(control)} ${control.name.replaceAll('_',' ')}`));
    const email = controls.some(control => control.type === 'email' || /\bemail\b/i.test(labelOf(control)));
    if ((upload && email) || /\b(?:jobpost-form|job[-_ ]application|sjb-application-form)\b/i.test(signature)) {
      applicationForms.add(form);
    }
  }

  if (action?.action) {
    const maps = [refs, window.__elementMap];
    const liveReference = maps.map(map => {
      const entry = map?.get?.(action.ref_id) || (map && Object.hasOwn(map, action.ref_id) ? map[action.ref_id] : null);
      return typeof entry?.deref === 'function' ? entry.deref() : entry;
    }).find(element => element?.isConnected);
    const clickAction = action.action === 'click' || action.action === 'open_link';
    const element = clickAction ? findClickTarget(liveReference) :
      liveReference || (!action.ref_id && action.action === 'press_key' ? document.activeElement : null);
    if (!element?.isConnected) return {};
    const uploadControl = fileControl(element);
    const label = uploadControl && uploadControl !== element
      ? labelOf(element) || buttonLabel(uploadControl) : buttonLabel(element);
    const form = element.form || element.closest('form');
    const submit = Boolean(form && ['submit','image'].includes(element.type));
    const applicationForm = applicationForms.has(form);
    const cookiePanel = element.closest('[aria-label*="cookie" i],[id*="cookie" i],[class*="cookie" i],[id*="gdpr" i],[class*="gdpr" i]');
    const cookieConsent = Boolean(cookiePanel && /\b(?:accept|agree|allow|enable|save settings|(?:my|your) choices)\b/i.test(label) &&
      !/\b(?:necessary|essential|required)\b/i.test(label));
    let rejectRef;
    if (cookieConsent) {
      // A cookie button's own class may match. Walk up to the banner that has the other choices.
      for (let section = cookiePanel; section && section !== document.body; section = section.parentElement) {
        const reject = Array.from(section.querySelectorAll('button,[role="button"]')).find(button =>
          visible(button) && enabled(button) && /^(?:(?:reject|decline)(?: all| optional)?(?: cookies)?|(?:only )?(?:necessary|essential)(?: cookies)?(?: only)?)$/i
            .test(labelOf(button) || clean(button.innerText)));
        if (reject) { rejectRef = refFor(reject); break; }
        if (section.matches('main, article')) break;
      }
    }
    const sensitiveChoice = sensitive(label, element);
    const ordinaryChoice = Boolean(
      (['checkbox','radio'].includes(element.type) || element.tagName === 'SELECT' ||
        ['option','radio','checkbox'].includes(element.getAttribute('role'))) && !sensitiveChoice
    );
    const applicationOpen = !submit && applyLabel.test(label);
    const formAction = form?.getAttribute('action') || '';
    const buttonAction = element.getAttribute('formaction') || '';
    const destination = (submit && buttonAction) || formAction;
    let sameOrigin = true;
    try { if (destination) sameOrigin = new URL(destination, location.href).origin === location.origin; }
    catch { sameOrigin = false; }
    const controls = applicationForm ? Array.from(form.elements) : [];
    const formReady = applicationForm && controls.every(control => {
      if (!enabled(control) || !visible(control) || !control.matches('input,select,textarea') || excluded.test(control.type)) return true;
      if (control.validity?.valid === false) return false;
      if (!formFieldRequired(control)) return true;
      if (control.type === 'file') return Boolean(control.files?.length);
      if (control.type === 'checkbox') return control.checked;
      if (control.type === 'radio') return controls.some(radio => radio.type === 'radio' && radio.name === control.name && radio.checked);
      return Boolean(control.value?.trim());
    });
    const link = element.matches(linkSelector) ? element : null;
    return {label, submit, applicationForm, ordinaryChoice, sensitive:sensitiveChoice, cookieConsent, rejectRef, applicationOpen, sameOrigin,
      clickRef:clickAction ? refFor(element) : undefined,
      ...linkAddress(link), linkTarget:link ? link.getAttribute('target') || document.querySelector('base[target]')?.target || '' : '',
      formAction, buttonAction, buttonType:element.type, acceptsFile:Boolean(uploadControl),
      applicationSubmit: submit && sameOrigin && /^(?:submit(?: (?:my |the )?application)?|send (?:my )?application|apply(?: now)?)$/i.test(label),
      formReady};
  }

  const jobs = jobResults();
  let accessibilityTree = '';
  try {
    accessibilityTree = window.__generateAccessibilityTree?.('interactive', 10, 22000)?.pageContent || '';
  } catch {}
  const applicationButtons = [];
  for (const form of applicationForms) {
    for (const button of form.elements) {
      if (!button.matches('button, input[type="submit"], input[type="image"]') || !visible(button) || !enabled(button)) continue;
      applicationButtons.push({ref:refFor(button),label:labelOf(button) || clean(button.innerText || button.value),
        submits:['submit','image'].includes(button.type)});
    }
  }
  const applyButtons = Array.from(document.querySelectorAll(linkSelector + ',button,input[type="button"],[role="button"],[role="link"]'))
    .filter(button => visible(button) && enabled(button) && !(button.form && button.type === 'submit') &&
      applyLabel.test(buttonLabel(button)))
    .slice(0, 16).map(button => ({ref:refFor(button),label:buttonLabel(button),href:linkAddress(button).href}));

  const controls = Array.from(document.querySelectorAll('input, textarea, select, [contenteditable="true"], [role="radio"], [role="checkbox"]')).filter(element =>
    (element.type === 'file' ? fileControl(element) : visible(element) && enabled(element)) && !excluded.test(typeOf(element)) &&
    !/\b(?:(?:current|new)-password|one-time-code|cc-\S+)\b/i.test(element.autocomplete || '') &&
    !/\b(?:honeypot|do not (?:fill|enter)|leave (?:this )?(?:field|input) (?:empty|blank))\b/i.test(
      `${labelOf(element)} ${element.name || ''}`));
  const inputs = [...controls.filter(element => applicationForms.has(element.form)), ...controls.filter(element => !applicationForms.has(element.form))];
  const fields = [];
  const visited = new Set();

  for (const element of inputs) {
    if (fields.length >= 70) break;
    if (visited.has(element)) continue;
    const ref = refFor(element);
    const type = typeOf(element);
    const kind = type === 'file' ? 'file' :
      type === 'radio' ? 'choice' : type === 'checkbox' || element.multiple ? 'checkbox' :
      element.tagName === 'SELECT' ? 'dropdown' : 'text';
    const aliases = [element.autocomplete, element.name, element.id]
      .filter(Boolean).map(value => clean(value.replace(/([a-z])([A-Z])/g, '$1 $2')));
    let label = labelOf(element);
    if (!label && type === 'file') label = buttonLabel(fileControl(element));
    let options = [];
    let filled = Boolean(type === 'file' ? element.files?.length :
      type === 'contenteditable' ? element.textContent?.trim() : element.value?.trim());
    let required = formFieldRequired(element);
    if (element.tagName === 'SELECT') {
      options = [...element.options].filter(option => option.value && !option.hidden && !option.matches(':disabled')).slice(0, 120)
        .map(option => ({label:clean(option.label), value:option.value}));
      if (options.length > 1 && /^(?:select|choose|please select|please choose)\b/i.test(options[0].label)) options.shift();
      filled = [...element.selectedOptions].some(option => options.some(choice => choice.value === option.value));
    } else if (kind === 'choice' || kind === 'checkbox') {
      const group = choiceGroup(element);
      const members = element.name || group ? controls.filter(candidate => typeOf(candidate) === type &&
        candidate.name === element.name && candidate.form === element.form &&
        choiceGroup(candidate) === group) : [element];
      if (members.length > 1 || kind === 'choice') {
        label = groupLabel(group) || clean(element.name || label || aliases[0]);
      }
      members.forEach(member => visited.add(member));
      options = members.slice(0, 120).map(member => ({label:labelOf(member) || clean(member.textContent || member.value),
        value:member.value, ref:refFor(member), checked:checked(member), sensitive:sensitive(labelOf(member), member)}))
        .filter(option => option.label);
      filled = members.some(checked);
      required = group?.getAttribute('aria-required') === 'true' || members.some(formFieldRequired);
    }
    fields.push({ref, label:label || aliases[0] || '', aliases, kind, type, required, filled, options,
      accept:element.accept || undefined, autocomplete:element.autocomplete || undefined, valid:element.validity?.valid,
      applicationForm:applicationForms.has(element.form || element.closest('form')),
      sensitive:sensitive(label, element) || options.some(option => option.sensitive)});
  }

  return {
    title: document.title,
    url: location.href,
    isRestricted: false,
    isNewTab: false,
    accessibilityTree,
    text: (document.body?.innerText || '').slice(0, 8000),
    fields,
    applicationButtons: applicationButtons.slice(0, 20),
    applyButtons,
    jobResults:jobs,
  };
}
