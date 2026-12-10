export function delayMilliseconds(value = 0, unit = 'seconds') {
  const factors = {seconds:1000, minutes:60000, hours:3600000};
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || !(unit in factors) || number * factors[unit] > 86400000) throw new Error('Step delay must be between 0 and 24 hours.');
  return Math.round(number * factors[unit]);
}

export async function interruptibleDelay(milliseconds, checkCancelled = () => {}, sleep = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  const end = Date.now() + milliseconds;
  do {
    checkCancelled();
    const left = end - Date.now();
    if (left <= 0) return;
    await sleep(Math.min(250, left));
  } while (true);
}

export async function waitForEnabled(probe, checkCancelled = () => {}, timeoutMs = 120000) {
  const end = Date.now() + Math.min(3600000, Math.max(1000, Number(timeoutMs) || 120000));
  do {
    checkCancelled();
    if ((await probe())?.enabled === true) return;
    if (Date.now() >= end) throw new Error('Conditional enabling timed out: the selected target is still missing or disabled.');
    await interruptibleDelay(Math.min(250, end - Date.now()), checkCancelled);
  } while (true);
}
