import { fileKind, checkAttachments } from './chat-attachments.mjs';
import { activeProfile } from './chat-workspace.mjs';
import { parseRetryAfter } from './model-probe-queue.mjs';
import { availableModel, sameModelConnection, verifiedModels } from './provider-model-results.mjs';

const localProviders = new Set(['omniroute', 'ollama']);
const providerNames = {
  gemini:'Gemini', openai:'OpenAI', omniroute:'OmniRoute', openrouter:'OpenRouter',
  groq:'Groq', mistral:'Mistral', cohere:'Cohere', nvidia:'NVIDIA',
  cloudflare:'Cloudflare', huggingface:'Hugging Face', ollama:'Ollama',
};

function configuredModels(config, saved) {
  const active = activeProfile(config);
  const entries = Array.isArray(config.apiKeys) ? config.apiKeys : [];
  const connection = (provider, entry, model, primary = false) => ({
    provider, key:entry?.key ?? entry?.apiKey ?? '', baseUrl:entry?.baseUrl || '',
    accountId:entry?.accountId || '', model, primary, models:verifiedModels(entry) || [],
  });
  const ready = model => Object.hasOwn(providerNames, model.provider) && model.model &&
    (model.key || localProviders.has(model.provider)) && (model.provider !== 'cloudflare' || model.accountId);
  const legacy = saved[active.provider];
  const primary = active.key || (!entries.some(entry => entry.provider === active.provider) &&
      legacy && legacy.enabled !== false)
    ? connection(active.provider, active.key || config[active.provider], active.model, true) : null;
  const savedConnections = [
    ...entries.filter(entry => entry.enabled !== false && Object.hasOwn(providerNames, entry.provider)).map(entry =>
      connection(entry.provider, entry, availableModel(entry, entry.model))),
    ...Object.keys(providerNames).filter(provider => saved[provider] && saved[provider].enabled !== false &&
      !entries.some(entry => entry.provider === provider) &&
      (saved[provider].apiKey || (localProviders.has(provider) && saved[provider].baseUrl)))
      .map(provider => connection(provider, saved[provider], availableModel(saved[provider], saved[provider].model))),
  ].filter(ready);
  savedConnections.sort((a, b) => Number(a.provider === active.provider) - Number(b.provider === active.provider));
  const connections = [...(primary && ready(primary) ? [primary] : []), ...savedConnections];
  const models = candidate =>
    candidate.models.filter(model => model.id !== candidate.model).slice(0, 2).map(model =>
      ({...candidate, model:model.id, primary:false}));
  const alternatives = [...(primary && ready(primary) ? models(primary) : []), ...savedConnections.flatMap(models)];
  const result = [];
  for (const candidate of [...connections, ...alternatives]) {
    if (!result.some(previous => previous.model === candidate.model && sameModelConnection(previous, candidate))) {
      result.push(candidate);
    }
  }
  return result;
}

export class ChatModelError extends Error {
  constructor(message, retryAfterMs = null) {
    super(message);
    this.retryAfterMs = retryAfterMs;
  }
}

export async function providerFailure(response, payload) {
  const data = payload ?? await response.json().catch(() => null);
  const detail = data?.error;
  const code = Number(detail?.code) || Number(detail?.status) || response.status;
  const message = [detail?.code, detail?.status, detail?.message].join(' ');
  if (code === 429 || /quota|rate.limit|resource.exhausted/i.test(message)) {
    const retries = (Array.isArray(detail?.details) ? detail.details : [])
      .filter(item => item?.['@type']?.endsWith('/google.rpc.RetryInfo'))
      .map(item => /^([\d.]+)s$/.exec(item.retryDelay || '')?.[1])
      .filter(Boolean).map(value => Number(value) * 1000);
    const seconds = /retry in ([\d.]+)s\b/i.exec(message)?.[1];
    const retryDelays = [parseRetryAfter(response.headers?.get('retry-after')), ...retries,
      seconds === undefined ? null : Number(seconds) * 1000].filter(Number.isFinite);
    const retryAfterMs = retryDelays.length ? Math.max(0, ...retryDelays) : null;
    return new ChatModelError('the provider rate limit was reached', retryAfterMs);
  }
  if ([401,403].includes(code)) return new ChatModelError(`the connection was denied (HTTP ${code})`);
  if (code === 404) return new ChatModelError('the model or endpoint is unavailable (HTTP 404)');
  if (code >= 500) return new ChatModelError(`the provider is unavailable (HTTP ${code})`);
  return new ChatModelError(code >= 400 ? `the provider rejected the request (HTTP ${code})` : 'the provider returned an error');
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal.addEventListener('abort', abort, {once:true});
  });
}

const modelLabel = candidate => `${providerNames[candidate.provider] || candidate.provider} · ${candidate.model}`;

export function createChatModelRequest(config, saved, send, {signal, setStatus, onModelAttempt}) {
  const candidates = configuredModels(config, saved);
  const primaryConfigured = candidates.some(candidate => candidate.primary);
  const failures = new Map();
  let preferred = candidates[0];
  const {provider, model} = activeProfile(config);
  const selectedModel = {provider, model};
  let previousModel = selectedModel;

  return async (systemPrompt, messages) => {
    const media = messages.flatMap(message => message.attachments || []).filter(file =>
      ['pdf','audio','image'].includes(fileKind(file)));
    const usable = candidates.filter(candidate => {
      try { checkAttachments(media, candidate.provider); }
      catch { return false; }
      return !media.some(file => fileKind(file) === 'image') ||
        candidate.models.find(model => model.id === candidate.model)?.imageInput !== false;
    });
    if (!usable.length) throw new Error(candidates.length
      ? 'Choose an enabled model that supports the attached files.'
      : 'No enabled AI model is ready. Check the connections and model tests in AI & API Keys.');

    const ordered = usable.includes(preferred) ? [preferred, ...usable.filter(candidate => candidate !== preferred)] : usable;
    const next = ordered.filter(candidate => !failures.has(candidate) || failures.get(candidate).readyAt <= Date.now()).slice(0, 6);
    let last;
    let waited = false;
    try {
      while (next.length || !waited) {
        signal.throwIfAborted();
        if (!next.length) {
          const candidate = ordered.filter(model => Number.isFinite(failures.get(model)?.readyAt))
            .sort((a,b) => failures.get(a).readyAt - failures.get(b).readyAt)[0];
          const delay = candidate ? failures.get(candidate).readyAt - Date.now() : Infinity;
          if (delay > 60000) break;
          waited = true;
          setStatus(delay > 0
            ? `Rate limit · retrying ${modelLabel(candidate)} in ${Math.ceil(delay / 1000)}s`
            : `Retrying ${modelLabel(candidate)}`);
          await wait(Math.max(0, delay), signal);
          next.push(candidate);
        }
        const candidate = next.shift();
        if (!candidate.primary || last) setStatus(`Using ${modelLabel(candidate)}`);
        const model = {provider:candidate.provider, model:candidate.model};
        const switchedFrom = previousModel.model &&
          (previousModel.provider !== model.provider || previousModel.model !== model.model)
          ? {...previousModel, unavailable:Boolean(last) || (previousModel === selectedModel && !primaryConfigured)} : null;
        onModelAttempt?.(model, switchedFrom);
        previousModel = model;
        try {
          const output = await send(candidate, systemPrompt, messages);
          signal.throwIfAborted();
          if (typeof output !== 'string' || !output.trim()) throw new ChatModelError('the model returned an empty reply');
          failures.delete(candidate);
          preferred = candidate;
          return {output, backupModel:candidate.primary ? '' : modelLabel(candidate)};
        } catch (error) {
          signal.throwIfAborted();
          const reason = error instanceof ChatModelError ? error.message : 'the connection or response failed';
          last = {candidate, reason, readyAt:Number.isFinite(error.retryAfterMs) ? Date.now() + error.retryAfterMs + 250 : Infinity};
          failures.set(candidate, last);
        }
      }
      last ||= failures.get(preferred) || failures.get(ordered[0]);
      const remaining = last?.readyAt - Date.now();
      const retry = Number.isFinite(remaining) && remaining > 0 ? ` Retry in about ${Math.ceil(remaining / 1000)} seconds.` : '';
      throw new Error(`AI connection failed. ${last ? `${modelLabel(last.candidate)}: ${last.reason}.${retry}` : 'Check AI & API Keys.'}`);
    } finally {
      setStatus('');
    }
  };
}
