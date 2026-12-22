const MAX_SCOPED_RETRY_MS = 30000;

export function modelProbeLimit(provider, {hardwareConcurrency, deviceMemory} = {}) {
  if (provider === 'ollama') return 1;
  const cores = Number(hardwareConcurrency) || 4;
  const memoryLimit = deviceMemory > 0 && deviceMemory <= 4 ? 4 : 12;
  const providerLimit = provider === 'omniroute' ? 8 : 12;
  return Math.min(Math.max(3, Math.floor(cores)), memoryLimit, providerLimit);
}

export function parseRetryAfter(header, now = Date.now()) {
  if (!header) return null;
  const value = header.trim();
  if (/^\d+$/.test(value)) {
    const milliseconds = Number(value) * 1000;
    return Number.isFinite(milliseconds) ? milliseconds : null;
  }
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : null;
}

export async function runModelProbes(models, ceiling, probe, onResult, onProgress) {
  const pending = models.map(model => ({model, retryAt:0, retried:false}));
  const active = new Set();
  let limit = ceiling;
  let successes = 0;
  let resumeAt = 0;

  async function run(entry) {
    let result;
    try {
      result = await probe(entry.model);
    } catch {
      result = {ok:false,error:'The test request did not complete.'};
    }
    if (result?.status === 429 || (result?.status === 503 && result.retryAfterMs != null)) {
      const now = Date.now();
      const wait = Math.max(500, result.retryAfterMs ?? 1500);
      if (!result.scopedCooldown) {
        if (resumeAt <= now) limit = Math.max(1, Math.floor(limit / 2));
        successes = 0;
        resumeAt = Math.max(resumeAt, now + wait);
      }
      if (!entry.retried && (!result.scopedCooldown || wait <= MAX_SCOPED_RETRY_MS)) {
        pending.push({model:entry.model,retryAt:now + wait,retried:true});
        return;
      }
    } else if (result?.ok && Date.now() >= resumeAt && limit < ceiling) {
      if (++successes >= limit) {
        limit++;
        successes = 0;
      }
    }
    onResult(entry.model, result);
  }

  while (active.size || pending.length) {
    const now = Date.now();
    if (now >= resumeAt) {
      while (active.size < limit && pending.length) {
        const next = pending.findIndex(entry => entry.retryAt <= now);
        if (next === -1) break;
        const [entry] = pending.splice(next, 1);
        const task = run(entry).finally(() => active.delete(task));
        active.add(task);
      }
    }
    const retryAt = pending.reduce((earliest, entry) => Math.min(earliest, entry.retryAt), Infinity);
    const nextStartAt = Math.max(resumeAt, retryAt);
    onProgress({limit, coolingDown:pending.length > 0 && nextStartAt > now});
    if (active.size) await Promise.race(active);
    else if (pending.length) {
      await new Promise(resolve => setTimeout(resolve, Math.min(30000, Math.max(0, nextStartAt - Date.now()))));
    }
  }
}
