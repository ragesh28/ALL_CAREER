export function isWorkflowRequest(goal, history = []) {
  const direct = /\b(workflows?|work\s*flows?|workflow studio|record(?:ing|ed)? (?:a |the |my )?(?:workflow|automation|steps)|replay (?:a |the |my )?(?:workflow|recording|steps))\b/i;
  if (direct.test(String(goal || ''))) return true;
  const followup = /\b(it|that|this|those|these|its|the steps?|the loop|the recording)\b/i.test(String(goal || ''));
  const previous = [...history].reverse().find(m => m.role === 'user');
  return followup && direct.test(String(previous?.content || ''));
}

export const WORKFLOW_GUIDANCE = `
WORKFLOW CREATION AND INSPECTION GUIDE (use only for workflow tasks):
The recorder captures real page elements and values, then the runner replays ordered steps. Recording a step is not proof that replay works. Inspect the page and saved workflows before creating or changing anything; give the user simple guidance and say what is recorded, what needs picking and what has been tested.
Use get_workflow_selector with a reference from the latest page snapshot to obtain a unique selector for the current page. It returns an error when it cannot find a unique stable selector. For later pages or repeating collections you cannot observe yet, start the recorder and ask the user to pick the elements instead of guessing.
When the user wants to record a workflow on an open site, use start_workflow_recording to open the existing recorder on that tab. Explain that the user can pick the elements and save the workflow. If the user only asks how workflows work, explain without starting a recording.
Recorded branches: select an enabled step in Workflow Studio and click Run to Step & Record on Branch. Replay runs through the selected step, then the recorder saves a separate path from that point. On later runs the first branch with a ready opening target runs to its own end. Sub-workflow graphs appear below the main workflow and run when their selected trigger appears.
Optional fields: open the saved main workflow and click Add sub-workflow below the graph. Enter a sample URL, pick the trigger element, then record only the extra actions. During replay a visible trigger runs those actions in the active job tab once per job or loop item, and the main workflow resumes. The sample URL is for recording. For example, a Mobile number sub-workflow can pick the phone input as its trigger and record selecting a country code and entering the number.
Missing step: the runner checks sub-workflow triggers and follows any configured error branch. If the target is still missing, it checks later recorded actions on the current path for visible, ready targets. It respects explicit skips, loop and branch boundaries, and a test endpoint. If no later action fits, it uses the configured AI recovery. Never infer submission from a skipped action. Only a recorded completion check can verify it.
Run on site visit: in Workflow Studio, use the switch beside Start URL. Open Site visit path to edit Path prefix. The site must match the Start URL origin. Query strings and fragments are ignored. Use /jobs for /jobs and paths under it, or / for the whole site. It runs on the active matching tab once per page document when the first recorded target is ready. The leading Open page step supplies the recorded URL and is bypassed on visit. The popup arrow beside Workflows lists enabled visit runs and can turn them off. Re-enable them in Workflow Studio.
Step timing: delayAfterMs is an explicit delay AFTER a completed step, before the next step (default 0; maximum 86400000 ms / 24 hours). For example opening a URL then waiting one minute uses {type:"open_url", value:"OBSERVED_URL", delayAfterMs:60000}. waitMs is legacy element/reaction timing, not this delay. waitForEnabled:true checks the selected target before click, fill, select_option, check, multiple_choice, attach_resume or ai_fallback; it waits for native disabled/disabled fieldsets, aria-disabled, inert state and visibility to clear. enabledTimeoutMs defaults to 120000 and may be set up to 3600000. Stop cancels both waits. Use this for Next buttons disabled while uploads finish; do not click repeatedly or use a guessed fixed delay instead of readiness. The timeout is an error, not permission to click a disabled element. Choose File upload only on an actual file input, its associated label or an identifiable upload control; unrelated text/buttons never select a file. Changing action modes records no step. The starting URL is saved step 1.
Supported step types: open_url; click; fill; select_option; check; multiple_choice; attach_resume; ai_fallback; loop_start; loop_end; branch_if; stop. Use an exact observed, stable CSS selector for each page element. Runtime accessibility ref_ IDs are temporary and MUST NOT be saved in workflows. Do not invent selectors, pretend a workflow has been tested, or report an application submitted merely because Apply was clicked.
For a repeating list, record loop_start with target.collectionSelector as a selector matching all visible job cards, and an optional loopCount (1–200). Immediately inside the loop record a click whose target has the SAME collectionSelector, useLoopIndex:true, and, when needed, relativeSelector for the link inside each card. Pair loop_end with the same loopId. One loop iteration selects the next card, runs its steps, returns to the original listing tab and repeats up to the configured limit. Verify the list selector counts the right items; if selectors are missing or change on the site, ask the user to pick the element in the recorder instead of guessing.
Use Check success when element appears to verify a result. In a loop, set the observed success selector on loop_end. Each item contributes one success if the element becomes visible or one failure if the wait expires, then the loop advances. A plain loop_end advances without checking. For a regular workflow use stop with the observed success selector as its target. The workflow ends after the check and reports an error if the element never appears. A plain stop needs no marker. Workflow History shows the completion counts.
For an explicit "repeat until this element appears" request, set loop_end.breakWhenVisible to {"selector":"OBSERVED_CSS_SELECTOR"}. The condition is checked after each item on its current page, and the loop exits when visible or when its item limit is reached. Ask the user to pick the condition if it has not been observed.
For different application pages, use a branch_if step with target.selector for an observed element and thenStepId / elseStepId for the two forward paths. Set connectTo on each path's last step to a shared join step, such as the loop_end. A present selector takes thenStepId; an absent selector takes elseStepId. Existing recorded branches can instead use onError:"branch" and branchStepId. Ask the user to record an unknown career page; do not invent selectors or claim a branch was tested. AI recovery can be selected using onError:"ask_ai"; it does not automatically rewrite the saved workflow.
Example structure: [{"type":"loop_start","name":"Jobs","loopId":"jobs","loopCount":3,"target":{"collectionSelector":".job-card"}},{"type":"click","name":"Open job","target":{"collectionSelector":".job-card","relativeSelector":"a.job-link","useLoopIndex":true}},{"type":"click","name":"Apply","target":{"selector":"button.apply"}},{"type":"ai_fallback","name":"Screening questions","target":{"selector":"[role=dialog]"},"isAiLoop":true},{"type":"loop_end","loopId":"jobs"}]. These selectors are illustrative placeholders, not selectors to use without observing the actual site.
For a range slider, select Set slider (scroll), click the slider and save its numeric value. The recorded set_slider step uses the observed selector and numeric value. On All Career Experience, -1 is Everything, 0 is zero years and 10 is 10+ years. For dropdowns use select_option with the observed value, for checkboxes use check with checked true/false, for radio choices use multiple_choice, and attach_resume with the saved resumeId/fileName. An ai_fallback step can inspect and answer a selected question region; it uses the configured AI and may need human review. Do not promise every site, question type, popup, tab change or dynamic list is supported without a real test. Respect the user's approval settings for starting a workflow; identify steps that submit or transmit information.
`;

const TYPES = new Set(['open_url','click','fill','set_slider','select_option','check','multiple_choice','attach_resume','ai_fallback','loop_start','loop_end','branch_if','stop']);
export function validateWorkflowSteps(steps) {
  const errors = [], stack = [], normalized = [];
  if (!Array.isArray(steps) || !steps.length) return { errors:['Provide at least one observed workflow step; use the recorder to pick page elements.'], steps:[] };
  if (steps.length > 200) return { errors:['A workflow may contain at most 200 steps.'], steps:[] };
  for (const [i, original] of steps.entries()) {
    if (!original || typeof original !== 'object' || Array.isArray(original)) { errors.push(`Step ${i+1}: invalid step.`); continue; }
    const step = structuredClone(original), label = `Step ${i+1}`;
    if (!TYPES.has(step.type)) { errors.push(`${label}: unsupported type ${String(step.type || '(missing)')}.`); continue; }
    if (step.delayAfterMs != null && (!Number.isFinite(Number(step.delayAfterMs)) || Number(step.delayAfterMs)<0 || Number(step.delayAfterMs)>86400000)) errors.push(`${label}: delayAfterMs must be 0–86400000.`);
    if (step.waitForEnabled != null && typeof step.waitForEnabled !== 'boolean') errors.push(`${label}: waitForEnabled must be true or false.`);
    if (step.enabledTimeoutMs != null && (!Number.isFinite(Number(step.enabledTimeoutMs)) || Number(step.enabledTimeoutMs)<1000 || Number(step.enabledTimeoutMs)>3600000)) errors.push(`${label}: enabledTimeoutMs must be 1000–3600000.`);
    step.id ||= `step_${crypto.randomUUID()}`; step.name ||= step.type;
    const target = typeof step.target === 'string' ? {selector:step.target} : step.target;
    if (['click','fill','set_slider','select_option','check','multiple_choice','attach_resume','ai_fallback','loop_start','branch_if'].includes(step.type)) {
      const selector = target?.selector || target?.collectionSelector || step.targetSelector;
      if (!selector || typeof selector !== 'string' || /^ref_\d+$/i.test(selector.trim()) || /^(target element|element selector|ai element \d+)$/i.test(selector.trim())) errors.push(`${label}: choose a real, observed CSS selector; temporary AI references cannot be replayed.`);
      if (typeof selector === 'string' && /[{}\n]/.test(selector)) errors.push(`${label}: invalid selector.`);
      if (step.type === 'loop_start' && !target?.collectionSelector) errors.push(`${label}: a loop requires target.collectionSelector for the repeated items.`);
    }
    if (step.type === 'set_slider' && (String(step.value ?? '').trim() === '' || !Number.isFinite(Number(step.value)))) errors.push(`${label}: enter a numeric slider value.`);
    if (step.type === 'loop_start') {
      if (step.loopCount != null && (!Number.isInteger(Number(step.loopCount)) || Number(step.loopCount) < 1 || Number(step.loopCount) > 200)) errors.push(`${label}: loop count must be 1–200.`);
      step.loopId ||= `loop_${crypto.randomUUID()}`; stack.push(step.loopId);
    }
    if (step.type === 'loop_end') {
      const id = stack.pop(); if (!id) errors.push(`${label}: loop end has no matching start.`);
      else if (step.loopId && step.loopId !== id) errors.push(`${label}: loop end does not match the most recent loop start.`);
      else step.loopId = id;
      if (step.breakWhenVisible && (typeof step.breakWhenVisible !== 'object' || typeof step.breakWhenVisible.selector !== 'string' || !step.breakWhenVisible.selector.trim() || /^ref_\d+$/i.test(step.breakWhenVisible.selector.trim()))) errors.push(`${label}: repeat-until needs an observed CSS selector.`);
    }
    if (step.type === 'open_url') { try { const u=new URL(step.value || ''); if (!['http:','https:'].includes(u.protocol)) throw Error(); } catch { errors.push(`${label}: open_url needs an observed HTTP(S) URL.`); } }
    normalized.push(step);
  }
  if (stack.length) errors.push('Every loop start needs a matching loop end.');
  for (const [index, step] of normalized.entries()) if (step.type === 'branch_if') {
    for (const key of ['thenStepId','elseStepId']) {
      const targetIndex = normalized.findIndex(candidate => candidate.id === step[key]);
      if (!step[key] || targetIndex <= index) errors.push(`Step ${index+1}: ${key} must point to a later step.`);
    }
    const first = normalized.findIndex(candidate => candidate.id === step.thenStepId);
    const second = normalized.findIndex(candidate => candidate.id === step.elseStepId);
    if (first === second && first > index) errors.push(`Step ${index+1}: branch paths must start at different steps.`);
    if (first > index && second > index && first !== second) {
      const earlier = Math.min(first, second), later = Math.max(first, second);
      const hasJoin = normalized.slice(earlier, later).some(candidate => normalized.findIndex(target => target.id === candidate.connectTo) > later);
      if (!hasJoin) errors.push(`Step ${index+1}: the first branch path needs a forward connectTo join after the other path.`);
    }
  }
  return { errors, steps:normalized };
}
export function resolveLoopCount(detected, requested) {
  if (!Number.isInteger(detected) || detected < 0) throw new Error('Could not count repeated items on the page.');
  const limit = Number(requested);
  return Math.min(detected, Number.isInteger(limit) && limit > 0 ? limit : 200, 200);
}
export function matchLoopEnd(steps, startIndex) {
  let depth = 0;
  for (let i=startIndex+1;i<steps.length;i++) {
    if (steps[i]?.type==='loop_start') depth++;
    else if (steps[i]?.type==='loop_end') {
      if (depth>0) { depth--; continue; }
      if (!steps[i].loopId || !steps[startIndex].loopId || steps[i].loopId===steps[startIndex].loopId) return i;
    }
  }
  return -1;
}
export function inspectWorkflow(workflows, id) {
  if (!id) throw new Error('Select a workflow by ID before inspecting its steps.');
  const workflow = workflows.find(w => w.id === id);
  if (!workflow) throw new Error('Workflow not found.');
  const clean = (value) => {
    if (Array.isArray(value)) return value.map(clean);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).filter(([key]) => !/^(data|base64|fileData|dataUrl)$/i.test(key)).map(([key,item]) => [key,clean(item)]));
  };
  return clean({ id:workflow.id, name:workflow.name, startUrl:workflow.startUrl, variables:workflow.variables || {}, steps:workflow.steps || [] });
}
