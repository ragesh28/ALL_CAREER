export function isAllCareerDashboard(value) {
  try {
    const url = new URL(value);
    return (url.origin === 'https://ragesh28.github.io' && /^\/ALL_CAREER(?:\/|$)/.test(url.pathname)) ||
      (['http://localhost:5173','http://127.0.0.1:5173'].includes(url.origin) &&
       /^\/(?:ALL_CAREER\/?|index\.html|all_jobs\.html|big_company_jobs\.html)?$/.test(url.pathname));
  } catch { return false; }
}

export function isAllCareerAllJobs(value) {
  if (!isAllCareerDashboard(value)) return false;
  const url = new URL(value);
  return url.pathname.endsWith('/all_jobs.html') || url.hash === '#all_jobs';
}

const nameKey = value => String(value || '').trim().toLowerCase();

export function workflowForSource(workflows, source) {
  const key = nameKey(source);
  const matches = key ? workflows.filter(workflow => nameKey(workflow.name) === key) : [];
  if (matches.length !== 1) return {error:matches.length
    ? `More than one workflow is named "${source}". Keep one workflow with that name.`
    : `No saved workflow named "${source}".`};
  if (!matches[0].steps?.length) return {error:`The "${source}" workflow has no recorded steps.`};
  return {workflow:matches[0]};
}
