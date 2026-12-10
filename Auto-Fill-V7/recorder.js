import { delayMilliseconds } from './workflow-timing.mjs';
/**
 * AutoFill V4 — Dedicated Workflow Step Recorder Sidebar Script
 * Real-time step recording, element picking, AI node selection, and loop control.
 * Matches Autofill V4 workflow creating popup format and syncs directly with content.js.
 */

const STORAGE_KEY_WORKFLOWS = 'browserWorkflows';
const RECORDING_KEY = 'workflowRecording';

function getNextDefaultWorkflowName(existingWorkflows) {
  const wfs = Array.isArray(existingWorkflows) ? existingWorkflows : [];
  let maxNum = 0;
  for (const wf of wfs) {
    const name = String(wf?.name || '').trim();
    const match = name.match(/^Workflow\s*(\d+)$/i);
    if (match) {
      const num = parseInt(match[1], 10);
      if (!isNaN(num) && num > maxNum) {
        maxNum = num;
      }
    }
  }
  let candidateNum = maxNum + 1;
  while (wfs.some(w => String(w?.name || '').trim().toLowerCase() === `workflow ${candidateNum}`.toLowerCase())) {
    candidateNum++;
  }
  return `Workflow ${candidateNum}`;
}

const INSTRUCTIONS = {
  click: 'Select any element. Dropdowns, checkboxes, choices, and uploads are detected automatically.',
  fill: 'Select the input where the workflow should type.',
  slider: 'Click the slider, enter the number, then click Save. For Experience, All is -1 and 10+ is 10.',
  dropdown: 'Select the dropdown, then select the required option.',
  checkbox: 'Select the checkbox or its label.',
  multiple_choice: 'Select the required radio or multiple-choice option.',
  file_upload: 'Select Add File or the file input. Replay uses the workflow resume.',
  ai_step: 'Choose what the AI should read, then click Next Action to save the step.',
  loop: 'Select one repeated item, such as the first job card.',
  loop_end: 'Select the element that confirms success. The result will appear in Workflow History.',
  full_end: 'Move over the page and select the success message that ends the full workflow.',
};

const ACTION_COLORS = {
  open_url: '#22c55e',
  click: '#38bdf8',
  fill: '#a855f7',
  set_slider: '#a855f7',
  select_option: '#eab308',
  dropdown: '#eab308',
  check: '#ec4899',
  checkbox: '#ec4899',
  multiple_choice: '#06b6d4',
  attach_resume: '#f97316',
  file_upload: '#f97316',
  ai_fallback: '#14b8a6',
  ai_step: '#14b8a6',
  loop_start: '#eab308',
  loop: '#eab308',
  loop_end: '#eab308',
  stop: '#ef4444',
};

const ACTION_BADGES = {
  open_url: 'URL',
  click: 'CLK',
  fill: 'TYP',
  set_slider: 'SLD',
  select_option: 'SEL',
  dropdown: 'DRP',
  check: 'CHK',
  checkbox: 'CHK',
  multiple_choice: 'RAD',
  attach_resume: 'FILE',
  file_upload: 'FILE',
  ai_fallback: 'AI',
  ai_step: 'AI',
  loop_start: 'LOOP',
  loop: 'LOOP',
  loop_end: 'LEND',
  stop: 'STOP',
};

let targetTabId = null;
let currentWorkflowId = null;
let currentWorkflow = null;
let pendingAiStep = null;
let subWorkflowSession = null;
let branchSession = null;

function syncRecorderActionButton() {
  const ai = document.getElementById('wf-mode')?.value === 'ai_step';
  const button = document.getElementById('wf-add-step');
  if (button) {
    button.textContent = ai ? 'Next Action' : '+ Add Step';
    button.title = ai ? 'Save the AI question and answer step' : 'Add step directly';
  }
}
let workflows = [];
let manualLoopDepth = 0;
let isStopWorkingActive = false;
let previousStepCount = 0;

document.addEventListener('DOMContentLoaded', async () => {
  const params = new URLSearchParams(window.location.search);
  const tabIdParam = parseInt(params.get('tabId'), 10);
  currentWorkflowId = params.get('wf');

  if (tabIdParam) targetTabId = tabIdParam;

  if (params.has('studio') || params.has('instant')) {
    showStatus('Connecting to the recording page…');
    const recording = await waitForStudioRecording();
    if (!recording) {
      showStatus('No active recording. Open a page to record from Workflow Studio.', true);
      return;
    }
    await loadWorkflowData(recording);
  } else {
    await loadWorkflowData();
  }
  await updateTargetTabHeader();
  setupUIEvents();
  setupCrossTabSync();
  renderStepsList();
  populateRecorderResumes();
  if (subWorkflowSession) {
    showStatus(subWorkflowSession.triggerPicker
      ? 'Select the trigger element on the page. Press Esc to browse before picking it.'
      : currentWorkflow.trigger
      ? 'Open the form and click Start working to record more steps, or pick a new trigger.'
      : 'Open the form on the sample page, then click Pick trigger.');
  }

  // If this recording session is for a branch, update status banner
  try {
    const sessionData = await chrome.storage.session.get(RECORDING_KEY);
    const recSession = sessionData?.[RECORDING_KEY];
    if (recSession?.branchParentId) {
      showStatus('Record the new path from this page. Click Finish and save to add the branch.');
    }
  } catch (_) {}
});

async function populateRecorderResumes() {
  const resumeSelect = document.getElementById('wf-resume-select');
  if (!resumeSelect) return;
  try {
    const resData = await chrome.storage.local.get(['resumes', 'defaultResume', 'uploadedFiles']);
    const list = Array.isArray(resData.resumes) ? resData.resumes : Array.isArray(resData.uploadedFiles) ? resData.uploadedFiles : [];
    const defId = resData.defaultResume || '';
    resumeSelect.innerHTML = '<option value="">Default Resume PDF</option>';
    list.forEach(r => {
      const opt = document.createElement('option');
      opt.value = r.id || r.name;
      opt.dataset.filename = r.name || 'resume.pdf';
      opt.textContent = `${r.name || 'Resume'} ${r.id === defId ? '(Default ⭐)' : ''}`;
      if (r.id === defId) opt.selected = true;
      resumeSelect.appendChild(opt);
    });
  } catch (_) {}
}

function waitForStudioRecording() {
  return new Promise(resolve => {
    let preparing = false;
    const ready = recording => {
      if (recording?.panelWindowId == null) return;
      cleanup();
      resolve(recording);
    };
    const showPreparation = preparation => {
      preparing = true;
      clearTimeout(timeout);
      showStatus(`Replaying through Step ${preparation.step}…`);
    };
    const onChanged = (changes, area) => {
      if (area !== 'session') return;
      if (changes.workflowBranchPreparation?.newValue) showPreparation(changes.workflowBranchPreparation.newValue);
      ready(changes[RECORDING_KEY]?.newValue);
      if (preparing && changes.workflowBranchPreparation && !changes.workflowBranchPreparation.newValue) {
        chrome.storage.session.get(RECORDING_KEY).then(data => {
          if (data[RECORDING_KEY]) ready(data[RECORDING_KEY]);
          else {
            cleanup();
            resolve(null);
          }
        });
      }
    };
    const cleanup = () => {
      clearTimeout(timeout);
      chrome.storage.onChanged.removeListener(onChanged);
    };
    const timeout = setTimeout(() => {
      cleanup();
      resolve(null);
    }, 12000);
    chrome.storage.onChanged.addListener(onChanged);
    chrome.storage.session.get([RECORDING_KEY, 'workflowBranchPreparation']).then(data => {
      if (data.workflowBranchPreparation) showPreparation(data.workflowBranchPreparation);
      ready(data[RECORDING_KEY]);
    }).catch(() => {});
  });
}

async function loadWorkflowData(recording) {
  // Check active recording session in storage first
  try {
    const sessionData = await chrome.storage.session.get(RECORDING_KEY);
    const recSession = sessionData?.[RECORDING_KEY] || recording;
    if (recSession?.workflow) {
      currentWorkflow = recSession.workflow;
      subWorkflowSession = recSession.parentWorkflowId ? recSession : null;
      branchSession = recSession.branchWorkflowId ? recSession : null;
      pendingAiStep = recSession.pendingAiStep || null;
      currentWorkflowId = currentWorkflow.id;
      if (recSession.tabId) targetTabId = recSession.tabId;
      manualLoopDepth = (recSession.loopStack || []).length;
    }
  } catch (_) {}

  // Fallback to local storage workflows
  const data = await chrome.storage.local.get([STORAGE_KEY_WORKFLOWS]);
  workflows = Array.isArray(data[STORAGE_KEY_WORKFLOWS]) ? data[STORAGE_KEY_WORKFLOWS] : [];

  if (!currentWorkflow && currentWorkflowId) {
    currentWorkflow = workflows.find((w) => w.id === currentWorkflowId);
  }

  if (!currentWorkflow && workflows.length > 0) {
    currentWorkflow = workflows[0];
    currentWorkflowId = currentWorkflow.id;
  }

  if (!currentWorkflow) {
    const defaultName = getNextDefaultWorkflowName(workflows);
    currentWorkflow = {
      id: 'wf_' + Date.now(),
      name: defaultName,
      startUrl: 'https://www.naukri.com/',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      steps: [
        {
          id: 's1',
          type: 'open_url',
          name: 'Open Page',
          value: 'https://www.naukri.com/',
          waitMs: 400,
          color: '#22c55e',
          badge: 'URL',
          target: 'https://www.naukri.com/',
          disabled: false,
          stopAfter: false,
          finalSubmit: false,
        },
      ],
    };
  }

  previousStepCount = currentWorkflow?.steps?.length || 0;

  const nameEl = document.getElementById('wf-name-label');
  if (nameEl) nameEl.textContent = currentWorkflow.name || getNextDefaultWorkflowName(workflows);
}

async function updateTargetTabHeader() {
  if (targetTabId) {
    try {
      const tab = await chrome.tabs.get(targetTabId);
      if (tab) {
        document.getElementById('conn-banner').className = 'status-banner';
        const newPage = tab.pendingUrl && tab.pendingUrl !== tab.url;
        const loading = newPage || tab.status === 'loading' || tab.url === 'about:blank';
        document.getElementById('conn-text').textContent = loading
          ? 'Opening ' + (newPage ? tab.pendingUrl : /^https?:/i.test(tab.url || '') ? tab.url : 'the recording page…')
          : '🟢 Connected to ' + (tab.title || tab.url || 'target tab');
        return;
      }
    } catch (_) {}
  }

  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const target = tabs.find((t) => t.url && /^https?:/i.test(t.url));
    if (target?.id) {
      targetTabId = target.id;
      document.getElementById('conn-banner').className = 'status-banner';
      document.getElementById('conn-text').textContent = '🟢 Connected to ' + (target.title || 'target tab');
      return;
    }
  } catch (_) {}

  document.getElementById('conn-banner').className = 'status-banner disconnected';
  document.getElementById('conn-text').textContent = '🔴 Target website tab not found';
}

function showStatus(text, error = false) {
  const el = document.getElementById('wf-status');
  if (el) {
    el.textContent = text;
    el.style.color = error ? '#fca5a5' : '#a7f3d0';
    el.style.borderLeftColor = error ? '#ef4444' : '#10b981';
  }
}

function renderSubWorkflowSetup() {
  if (!subWorkflowSession) return;
  document.getElementById('wf-recorder-title').textContent = 'Sub-workflow recorder';
  document.getElementById('wf-subworkflow-trigger').hidden = false;
  const trigger = currentWorkflow.trigger;
  document.getElementById('wf-trigger-label').textContent = trigger?.label || trigger?.selector || 'Select an element';
  const paused = subWorkflowSession.paused || Boolean(subWorkflowSession.triggerPicker);
  const pause = document.getElementById('wf-inspect');
  pause.disabled = !trigger;
  pause.textContent = paused ? 'Start working' : 'Stop working';
  pause.classList.toggle('inspecting', paused);
  for (const id of ['wf-pick', 'wf-add-step', 'wf-save-fill']) {
    document.getElementById(id).disabled = paused || !trigger;
  }
  document.getElementById('wf-undo').disabled = currentWorkflow.steps.length === 0;
  document.getElementById('wf-finish').disabled = !trigger || currentWorkflow.steps.length === 0;
}

async function returnToWorkflowStudio() {
  const session = subWorkflowSession || branchSession;
  if (session) {
    const studioTabId = session.creatorTabId;
    if (studioTabId && await chrome.tabs.update(studioTabId, { active: true }).catch(() => null)) return;
    const params = new URLSearchParams({ workflow: session.parentWorkflowId || session.branchWorkflowId });
    await chrome.tabs.create({ url: chrome.runtime.getURL(`options.html?${params}#workflows`) });
    return;
  }
  await chrome.tabs.create({ url: chrome.runtime.getURL('options.html#workflows') });
}

function sendToTargetTab(message) {
  if (!targetTabId) return;
  chrome.tabs.sendMessage(targetTabId, message).catch(() => {});
}

function setupUIEvents() {
  const stepNameInput = document.getElementById('wf-step-name');
  const modeSelect = document.getElementById('wf-mode');
  const waitCheckbox = document.getElementById('wf-wait-for-element');
  const aiEditor = document.getElementById('wf-ai-editor');
  const aiScopeSelect = document.getElementById('wf-ai-scope-select');
  const aiElementCountLabel = document.getElementById('wf-ai-element-count-label');
  const aiElementCountSelect = document.getElementById('wf-ai-element-count');
  const aiCountStatus = document.getElementById('wf-ai-count-status');
  const aiPromptToggle = document.getElementById('wf-ai-custom-prompt-toggle');
  const aiPromptBox = document.getElementById('wf-ai-prompt-box');
  const aiPromptInput = document.getElementById('wf-ai-prompt-input');
  const fillEditor = document.getElementById('wf-fill-editor');
  const fillValueInput = document.getElementById('wf-fill-value');
  const saveFillBtn = document.getElementById('wf-save-fill');
  const pickBtn = document.getElementById('wf-pick');
  const addStepBtn = document.getElementById('wf-add-step');
  const undoBtn = document.getElementById('wf-undo');
  const inspectBtn = document.getElementById('wf-inspect');
  const endLoopBtn = document.getElementById('wf-end-loop');
  const finishBtn = document.getElementById('wf-finish');
  const backStudioBtn = document.getElementById('btn-back-studio');
  const refreshConnBtn = document.getElementById('btn-refresh-conn');
  const loopCountInput = document.getElementById('wf-loop-count');
  document.getElementById('wf-pick-trigger')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({ action: 'WORKFLOW_RECORD_PICK_TRIGGER', workflowId: currentWorkflowId });
      if (!result?.success) throw new Error(result?.error || 'Could not open the trigger picker.');
      showStatus('Select the trigger element on the page. Press Esc to cancel.');
    } catch (error) {
      showStatus(error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  const saveLoopLimit = () => {
    const value = Number(loopCountInput?.value);
    return chrome.storage.session.set({ workflowRecorderLoopLimit: Number.isInteger(value) && value > 0 ? Math.min(value, 200) : null });
  };
  loopCountInput?.addEventListener('input', saveLoopLimit);

  const syncStepOptions = async () => {
    try {
      const delayValue = document.getElementById('wf-delay-value').value;
      const delayUnit = document.getElementById('wf-delay-unit').value;
      const resumeId = document.getElementById('wf-resume-select')?.value || '';
      await chrome.storage.session.set({workflowRecorderStepOptions:{delayAfterMs:delayMilliseconds(delayValue,delayUnit),delayValue:Number(delayValue),delayUnit,waitForEnabled:document.getElementById('wf-enabled').checked,resumeId}});
    } catch(error) {showStatus(error.message,true);}
  };
  for (const id of ['wf-delay-value','wf-delay-unit','wf-enabled','wf-resume-select']) document.getElementById(id)?.addEventListener('change',syncStepOptions);
  syncStepOptions();

  // Step name sync
  stepNameInput?.addEventListener('input', (e) => {
    sendToTargetTab({
      action: 'RECORDER_TAB_STEP_NAME_CHANGE',
      name: e.target.value.trim(),
    });
  });

  // Action type change
  modeSelect?.addEventListener('change', (e) => {
    const act = e.target.value;
    syncRecorderActionButton();
    if (act !== 'ai_step' && pendingAiStep) {
      chrome.runtime.sendMessage({action:'WORKFLOW_RECORD_DISCARD_AI', workflowId:currentWorkflowId}).catch(() => {});
    }
    if (act === 'loop') saveLoopLimit();
    if (aiEditor) aiEditor.style.display = act === 'ai_step' ? 'grid' : 'none';
    if (fillEditor) fillEditor.style.display = ['fill', 'slider'].includes(act) ? 'grid' : 'none';
    if (fillValueInput) {
      fillValueInput.placeholder = act === 'slider' ? 'Slider value, for example 2' : 'Value or {{role}} or {{location}}';
      fillValueInput.setAttribute('aria-label', act === 'slider' ? 'Slider value' : 'Value to save');
    }
    const loopEditor = document.getElementById('wf-loop-editor');
    if (loopEditor) loopEditor.style.display = act === 'loop' ? 'block' : 'none';
    const resumeEditor = document.getElementById('wf-resume-editor');
    if (resumeEditor) {
      resumeEditor.style.display = act === 'file_upload' ? 'block' : 'none';
      if (act === 'file_upload') populateRecorderResumes();
    }
    showStatus(INSTRUCTIONS[act] || 'Select an action, then click an element on the page.');

    if (act === 'ai_step') {
      updateAiScopeUI();
    }

    sendToTargetTab({
      action: 'RECORDER_TAB_MODE_CHANGE',
      mode: act,
    });
  });

  // Wait toggle
  waitCheckbox?.addEventListener('change', (e) => {
    const checked = e.target.checked;
    showStatus(checked ? 'Move over the page and select the element that must appear before this action.' : 'Appearance wait removed.');
    sendToTargetTab({
      action: 'RECORDER_TAB_WAIT_TOGGLE',
      checked,
    });
  });

  // AI Scope dropdown (Full tab vs Selected element)
  function updateAiScopeUI() {
    const scope = aiScopeSelect ? aiScopeSelect.value : 'full_tab';
    const isSelected = scope === 'selected_element';
    if (aiElementCountLabel) {
      aiElementCountLabel.style.display = isSelected ? 'block' : 'none';
    }
    if (aiCountStatus) {
      aiCountStatus.style.display = isSelected ? 'block' : 'none';
    }
    const isFullTab = scope === 'full_tab';
    sendToTargetTab({
      action: 'RECORDER_TAB_AI_FULL_PAGE_TOGGLE',
      checked: isFullTab,
    });
  }

  aiScopeSelect?.addEventListener('change', () => {
    updateAiScopeUI();
    const scope = aiScopeSelect.value;
    if (scope === 'full_tab') {
      showStatus('Full tab selected. Click Next Action to save the AI step.');
    } else {
      const val = parseInt(aiElementCountSelect?.value, 10) || 1;
      showStatus(`Pick ${val} element${val > 1 ? 's' : ''} on the page, then click Next Action.`);
    }
  });

  // Initialize AI scope UI state
  if (pendingAiStep && modeSelect) {
    modeSelect.value = 'ai_step';
    modeSelect.dispatchEvent(new Event('change'));
    showStatus('AI step ready. Click Next Action to save it.');
  }
  updateAiScopeUI();

  // AI Options
  const aiLoopToggle = document.getElementById('wf-ai-loop-toggle');
  aiLoopToggle?.addEventListener('change', (e) => {
    const isLoop = e.target.checked;
    const val = parseInt(aiElementCountSelect?.value, 10) || 1;
    if (aiCountStatus) {
      aiCountStatus.textContent = isLoop
        ? `AI Loop: ${val} element${val > 1 ? 's' : ''} set. Elements will be processed one by one.`
        : `AI Single: Element will be processed with active model.`;
    }
  });

  aiElementCountSelect?.addEventListener('change', (e) => {
    const val = parseInt(e.target.value, 10) || 1;
    const isLoop = document.getElementById('wf-ai-loop-toggle')?.checked !== false;
    if (aiCountStatus) {
      aiCountStatus.textContent = isLoop
        ? `AI Loop: ${val} element${val > 1 ? 's' : ''} set. Elements will be processed one by one.`
        : `Count: ${val} element${val > 1 ? 's' : ''} set. Click "Pick Element" to select them on the page.`;
    }
    sendToTargetTab({
      action: 'RECORDER_TAB_AI_ELEMENT_COUNT_CHANGE',
      count: val,
    });
  });

  aiPromptToggle?.addEventListener('change', (e) => {
    if (aiPromptBox) aiPromptBox.style.display = e.target.checked ? 'block' : 'none';
  });

  aiPromptInput?.addEventListener('input', (e) => {
    sendToTargetTab({
      action: 'RECORDER_TAB_AI_PROMPT_CHANGE',
      prompt: e.target.value.trim(),
    });
  });

  // Save Fill Text
  saveFillBtn?.addEventListener('click', async () => {
    const val = fillValueInput?.value.trim() || '';
    saveFillBtn.disabled = true;
    try {
      if (!targetTabId) throw new Error('No target tab connected.');
      const result = await chrome.tabs.sendMessage(targetTabId, { action: 'RECORDER_TAB_SAVE_FILL', value: val });
      if (!result?.success) throw new Error(result?.error || 'Could not save the value.');
      showStatus(modeSelect?.value === 'slider' ? `Saved slider value: ${val}` : `Saved typing value: ${val}`);
    } catch (error) {
      showStatus(error.message, true);
    } finally {
      saveFillBtn.disabled = false;
      renderSubWorkflowSetup();
    }
  });

  // Pick Element on Page
  pickBtn?.addEventListener('click', async () => {
    if (!targetTabId) return alert('No target tab connected.');
    const act = modeSelect?.value || 'click';

    if (act === 'ai_step') {
      const scope = aiScopeSelect ? aiScopeSelect.value : 'full_tab';
      if (scope === 'full_tab') {
        showStatus('Full tab selected. Click Next Action to save the AI step.');
        return;
      }

      // If scope is 'selected_element'
      const aiCount = parseInt(aiElementCountSelect?.value, 10) || 1;
      showStatus(`🔍 Selecting ${aiCount} element${aiCount > 1 ? 's' : ''} for AI. Click Element 1 on the target website...`);

      try {
        await updateTargetTabHeader();
        if (!targetTabId) {
          showStatus('No target tab connected. Please open or select a website tab.', true);
          return;
        }
        await chrome.tabs.update(targetTabId, { active: true }).catch(() => {});
        const isAiLoop = document.getElementById('wf-ai-loop-toggle')?.checked !== false;
        const [res] = await chrome.scripting.executeScript({
          target: { tabId: targetTabId },
          func: (totalCount, isAiLoopMode) => {
            return new Promise((resolve) => {
              const total = Math.max(1, parseInt(totalCount, 10) || 1);
              const collected = [];
              const pinnedBadges = [];

              const overlay = document.createElement('div');
              overlay.id = '__wf_ai_picker_overlay';
              overlay.style.cssText = 'position:fixed;top:0;left:0;width:100vw;height:100vh;background:rgba(20,184,166,0.08);z-index:2147483640;cursor:crosshair;pointer-events:all;border:3px solid #14b8a6;box-sizing:border-box;';

              const hud = document.createElement('div');
              hud.id = '__wf_ai_picker_hud';
              hud.style.cssText = 'position:fixed;top:16px;left:50%;transform:translateX(-50%);background:#0f172a;color:#f8fafc;padding:10px 20px;border-radius:10px;border:2px solid #14b8a6;font:700 13px system-ui,-apple-system,sans-serif;z-index:2147483647;box-shadow:0 10px 30px rgba(0,0,0,0.65);display:flex;align-items:center;gap:12px;letter-spacing:0.3px;white-space:nowrap;';

              function updateHud(currentCount) {
                const titleTag = isAiLoopMode ? '🔄 AI LOOP' : 'AI STEP';
                if (currentCount === 0) {
                  hud.innerHTML = `<span style="background:#14b8a6;color:#042f2e;padding:2px 8px;border-radius:6px;font-size:11px;font-weight:800;">${titleTag}</span> <span>🎯 Click <strong>Element 1 of ${total}</strong> on this page <span style="color:#94a3b8;">(0 of ${total} elements set)</span></span>`;
                } else if (currentCount < total) {
                  const countText = currentCount === 1 ? '1 element seted' : `${currentCount} elements seted`;
                  hud.innerHTML = `<span style="background:#10b981;color:#fff;padding:2px 8px;border-radius:6px;font-size:11px;font-weight:800;">✓ SET</span> <span style="color:#34d399;font-weight:800;">✅ ${countText}</span> <span style="color:#94a3b8;">(${currentCount} of ${total} elements set)</span> ➔ <span style="color:#fff;">Now click <strong>Element ${currentCount + 1} of ${total}</strong></span>`;
                } else {
                  hud.innerHTML = `<span style="background:#10b981;color:#fff;padding:2px 8px;border-radius:6px;font-size:11px;font-weight:800;">DONE</span> <span style="color:#34d399;font-weight:800;">🎉 All ${total} of ${total} elements seted in ${titleTag}!</span>`;
                }
              }

              updateHud(0);
              document.body.appendChild(overlay);
              document.body.appendChild(hud);

              function cleanup() {
                overlay.remove();
                hud.remove();
                document.removeEventListener('click', clickHandler, true);
                document.removeEventListener('keydown', keyHandler, true);
                setTimeout(() => {
                  pinnedBadges.forEach(b => b.remove());
                }, 4000);
              }

              function keyHandler(e) {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  cleanup();
                  resolve(null);
                }
              }

              function clickHandler(e) {
                e.preventDefault();
                e.stopPropagation();

                overlay.style.display = 'none';
                hud.style.display = 'none';
                pinnedBadges.forEach(b => b.style.display = 'none');
                const target = document.elementFromPoint(e.clientX, e.clientY) || e.target;
                overlay.style.display = 'block';
                hud.style.display = 'flex';
                pinnedBadges.forEach(b => b.style.display = 'block');

                if (!target || target === document.documentElement || target === document.body) return;

                let selector = target.tagName.toLowerCase();
                if (target.id && !target.id.includes('__') && !/\d{4,}/.test(target.id) && !/_[a-z0-9]{5,}/i.test(target.id)) {
                  selector = '#' + CSS.escape(target.id);
                } else {
                  const testAttrs = ['data-testid', 'data-test', 'data-automation-id', 'name', 'role'];
                  let matchedAttr = false;
                  for (const attr of testAttrs) {
                    const val = target.getAttribute(attr);
                    if (val && val.length <= 80) {
                      selector = `${target.tagName.toLowerCase()}[${attr}="${CSS.escape(val)}"]`;
                      matchedAttr = true;
                      break;
                    }
                  }
                  if (!matchedAttr && target.className && typeof target.className === 'string') {
                    const c = target.className.split(/\s+/).filter(x => x && !x.includes(':') && !/\d{4,}/.test(x))[0];
                    if (c) selector = `${target.tagName.toLowerCase()}.${CSS.escape(c)}`;
                  }
                }

                const label = (target.textContent || target.getAttribute('aria-label') || target.getAttribute('placeholder') || target.tagName).trim().substring(0, 50);
                const currentIdx = collected.length + 1;
                const countLabel = currentIdx === 1 ? '1 element seted' : `${currentIdx} elements seted`;

                const pin = document.createElement('div');
                pin.className = '__wf_ai_pinned_badge';
                const rect = target.getBoundingClientRect();
                pin.style.cssText = `position:fixed;top:${Math.max(4, rect.top - 24)}px;left:${Math.max(4, rect.left)}px;background:#0d9488;color:#fff;font:700 11px system-ui,-apple-system,sans-serif;padding:3px 8px;border-radius:4px;z-index:2147483646;box-shadow:0 2px 10px rgba(0,0,0,0.5);border:1px solid #2dd4bf;pointer-events:none;`;
                pin.textContent = `✅ #${currentIdx}: ${label.slice(0, 20) || selector} (${countLabel})`;
                document.body.appendChild(pin);
                pinnedBadges.push(pin);

                try {
                  target.style.outline = '2.5px solid #14b8a6';
                  target.style.outlineOffset = '2px';
                } catch (_) {}

                collected.push({
                  selector,
                  label,
                  tagName: target.tagName,
                  index: currentIdx,
                  countLabel,
                });

                updateHud(collected.length);

                if (collected.length >= total) {
                  setTimeout(() => {
                    cleanup();
                    resolve({ isAiMulti: true, items: collected, total });
                  }, 400);
                }
              }

              document.addEventListener('click', clickHandler, true);
              document.addEventListener('keydown', keyHandler, true);
            });
          },
          args: [aiCount, isAiLoop],
        });

        if (res?.result && currentWorkflow && modeSelect.value === 'ai_step') {
          const items = res.result.items || (Array.isArray(res.result) ? res.result : [res.result]);
          const first = items[0];
          const second = items[1] || first;
          const userStepName = stepNameInput?.value.trim();
          const autoName = userStepName || `${isAiLoop ? '🔄 AI Loop' : 'AI question and answer'} (${items.length} element${items.length > 1 ? 's' : ''}): ${first.label || first.selector} -> ${second.label || second.selector}`;

          const newAiStep = {
            id: 's_' + Date.now(),
            type: 'ai_fallback',
            name: autoName,
            value: 'AI screening auto-response',
            isAiLoop,
            elementCount: items.length,
            targets: items.map(it => it.selector),
            targetDetails: items,
            sourceTarget: first.selector,
            sourceText: first.label,
            target: second.selector,
            waitMs: 800,
            color: '#14b8a6',
            badge: isAiLoop ? 'AI LOOP' : 'AI',
            disabled: false,
            stopAfter: false,
            finalSubmit: false,
          };

          const result = await chrome.runtime.sendMessage({action:'WORKFLOW_RECORD_EVENT', workflowId:currentWorkflowId, step:newAiStep});
          if (!result?.success) throw Error(result?.error || 'Could not prepare AI step.');
          showStatus(`${items.length} elements selected. Click Next Action to save the AI step.`);
        }
      } catch (err) {
        showStatus('Pick error: ' + err.message, true);
      }
      return;
    }

    try {
      await updateTargetTabHeader();
      if (!targetTabId) {
        showStatus('No target tab connected. Please open or select a website tab.', true);
        return;
      }
      await chrome.tabs.update(targetTabId, { active: true }).catch(() => {});
      const ready = await chrome.tabs.sendMessage(targetTabId, { action: 'RECORDER_TAB_MODE_CHANGE', mode: act }, { frameId: 0 });
      if (!ready?.success) throw new Error('The workflow recorder is unavailable on this page.');
    } catch (err) {
      showStatus('Pick error: ' + err.message, true);
    }
  });

  // Add Step manually
  addStepBtn?.addEventListener('click', async () => {
    const act = modeSelect?.value || 'click';
    if (act === 'loop_end') {
      showStatus('Pick the success element on the page first.', true);
      return;
    }
    const fillVal = fillValueInput?.value.trim() || '';
    const isAi = act === 'ai_step';
    if (isAi && !pendingAiStep && aiScopeSelect?.value === 'selected_element') {
      showStatus('Pick the AI elements first.', true);
      return;
    }

    const resumeSelect = document.getElementById('wf-resume-select');
    const chosenResumeId = resumeSelect?.value || '';
    const chosenResumeOption = resumeSelect?.selectedOptions?.[0];
    const chosenFileName = chosenResumeOption?.dataset?.filename || chosenResumeOption?.textContent?.replace('(Default ⭐)', '').trim() || 'resume.pdf';

    const aiScope = aiScopeSelect ? aiScopeSelect.value : 'full_tab';
    const isAiFullPage = isAi && (aiScope === 'full_tab');
    const aiCount = isAiFullPage ? 1 : (parseInt(aiElementCountSelect?.value, 10) || 1);
    const isAiLoop = isAi && (document.getElementById('wf-ai-loop-toggle')?.checked !== false);
    const placeholderTargets = isAiFullPage ? ['body'] : Array.from({ length: aiCount }, (_, i) => `AI Element ${i + 1}`);
    const name = stepNameInput?.value.trim() || (isAi ? 'AI Answer All (Full Tab)' : act === 'file_upload' ? `Upload resume: ${chosenFileName}` : '');

    const newStep = {
      id: 's_' + Date.now(),
      type: isAi ? 'ai_fallback' : act === 'file_upload' ? 'attach_resume' : act,
      name,
      value: act === 'file_upload' ? chosenFileName : (fillVal || (isAi ? (isAiFullPage ? 'AI screening auto-response (Full tab context)' : 'AI screening auto-response') : '')),
      fileName: act === 'file_upload' ? chosenFileName : undefined,
      resumeId: act === 'file_upload' ? chosenResumeId : undefined,
      elementCount: isAi ? aiCount : undefined,
      isAiLoop: isAi ? isAiLoop : undefined,
      isFullPage: isAiFullPage ? true : undefined,
      targets: isAi ? placeholderTargets : undefined,
      sourceTarget: isAi ? placeholderTargets[0] : undefined,
      target: isAi ? (placeholderTargets[1] || placeholderTargets[0]) : act === 'file_upload' ? 'input[type="file"]' : 'Element selector',
      waitMs: isAi ? 800 : 400,
      color: ACTION_COLORS[act] || '#38bdf8',
      badge: isAi ? (isAiFullPage ? 'AI TAB' : isAiLoop ? 'AI LOOP' : 'AI') : (ACTION_BADGES[act] || 'ACT'),
      disabled: false,
      stopAfter: false,
      finalSubmit: false,
    };

    if (isAi && aiPromptToggle?.checked) newStep.customPrompt = aiPromptInput?.value.trim() || '';
    addStepBtn.disabled = true;
    try {
      const recorded = await chrome.runtime.sendMessage({
        action:isAi ? 'WORKFLOW_RECORD_CONFIRM_AI' : 'WORKFLOW_RECORD_EVENT',
        workflowId:currentWorkflowId,
        step:pendingAiStep && isAi ? undefined : newStep,
      });
      if (!recorded?.success) throw Error(recorded?.error || 'Could not record step.');
      currentWorkflow = recorded.workflow;
      if (stepNameInput) stepNameInput.value = '';
      sendToTargetTab({action:'RECORDER_TAB_STEP_NAME_CHANGE',name:''});
      if (isAi) {
        pendingAiStep = null;
        modeSelect.value = 'click';
        modeSelect.dispatchEvent(new Event('change'));
      }
      renderStepsList();
      showStatus(`Added step "${currentWorkflow.steps.at(-1).name}".`);
    } catch (error) {
      showStatus(error.message, true);
    } finally {
      addStepBtn.disabled = false;
    }
  });

  // Undo Step
  undoBtn?.addEventListener('click', async () => {
    undoBtn.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({ action: 'WORKFLOW_RECORD_UNDO', workflowId:currentWorkflowId });
      if (result?.success) {
        currentWorkflow = result.workflow;
        renderStepsList();
        showStatus(`Removed "${result.removedStep}".`);
      } else {
        showStatus(result?.error || 'Could not undo step.', true);
      }
    } catch (e) {
      showStatus(e.message || 'Could not undo step.', true);
    } finally {
      undoBtn.disabled = false;
      renderSubWorkflowSetup();
    }
  });

  // Stop Working / Start Working (toggle pause tracking / OFF condition)
  inspectBtn?.addEventListener('click', async () => {
    if (subWorkflowSession) {
      try {
        const paused = !subWorkflowSession.paused && !subWorkflowSession.triggerPicker;
        const result = await chrome.runtime.sendMessage({ action: 'WORKFLOW_RECORD_SET_PAUSED', workflowId: currentWorkflowId, paused });
        if (!result?.success) throw new Error(result?.error || 'Could not change recording mode.');
        showStatus(paused ? 'Recording paused. You can use the page normally.' : 'Recording active. Select the next action.');
      } catch (error) { showStatus(error.message, true); }
      return;
    }
    isStopWorkingActive = !isStopWorkingActive;
    inspectBtn.classList.toggle('inspecting', isStopWorkingActive);
    inspectBtn.textContent = isStopWorkingActive ? 'Start working' : 'Stop working';
    if (isStopWorkingActive) {
      inspectBtn.style.background = '#059669';
      inspectBtn.style.borderColor = '#10b981';
      inspectBtn.style.color = '#ffffff';
      inspectBtn.title = 'Click to resume recording (Start working)';
    } else {
      inspectBtn.style.background = '';
      inspectBtn.style.borderColor = '';
      inspectBtn.style.color = '';
      inspectBtn.title = 'Click to pause tracking (Stop working)';
    }
    showStatus(isStopWorkingActive
      ? 'Tracking paused (OFF condition). Clicks & uploads work normally on websites. Click "Start working" to resume.'
      : 'Recording active. Tracking enabled.');

    sendToTargetTab({ action: 'RECORDER_TAB_STOP_WORKING' });
    chrome.runtime.sendMessage({ action: 'RECORDER_TAB_STOP_WORKING' }).catch(() => {});
  });

  // Continue to loop step 1 / End Loop
  endLoopBtn?.addEventListener('click', async () => {
    if (manualLoopDepth < 1) return;
    sendToTargetTab({ action: 'RECORDER_TAB_END_LOOP' });
    manualLoopDepth = Math.max(0, manualLoopDepth - 1);
    document.getElementById('wf-loop-state').textContent = manualLoopDepth > 0 ? `Inside loop ${manualLoopDepth}` : 'No active loop';
    endLoopBtn.disabled = manualLoopDepth === 0;
    if (manualLoopDepth === 0) {
      endLoopBtn.style.background = '';
      endLoopBtn.style.color = '';
    }
    showStatus('Loop closed! Added "Continue to loop step 1".');
  });

  // Finish and Save
  finishBtn?.addEventListener('click', async () => {
    if (currentWorkflow) {
      if (!currentWorkflow.name || currentWorkflow.name.trim().toLowerCase() === 'recorded workflow') {
        currentWorkflow.name = getNextDefaultWorkflowName(workflows.filter(w => w.id !== currentWorkflow.id));
      }
      currentWorkflow.updatedAt = Date.now();
    }
    const result = await chrome.runtime.sendMessage({ action: 'WORKFLOW_RECORD_STOP', workflowId: currentWorkflowId, name: currentWorkflow?.name, returnToStudio: true }).catch(error => ({error:error.message}));
    if (!result?.success) { showStatus(result?.error || 'Could not save workflow.', true); return; }
    window.close();
  });

  // Exit / Cancel Recording (Discard and close without saving)
  document.getElementById('wf-exit-record')?.addEventListener('click', async () => {
    try {
      const result = await chrome.runtime.sendMessage({ action: 'WORKFLOW_RECORD_CANCEL', workflowId: currentWorkflowId, returnToStudio: Boolean(subWorkflowSession || branchSession) });
      if (!result?.success) throw new Error(result?.error || 'Could not cancel the recording.');
    } catch (error) { showStatus(error.message, true); return; }
    window.close();
  });

  // Back to Studio
  backStudioBtn?.addEventListener('click', () => {
    returnToWorkflowStudio().catch(error => showStatus(error.message, true));
  });

  // Refresh Connection
  refreshConnBtn?.addEventListener('click', async () => {
    await updateTargetTabHeader();
    showStatus('Refreshed connection to target tab.');
  });
}

function setupCrossTabSync() {
  chrome.tabs.onUpdated.addListener((tabId, change) => {
    if (tabId === targetTabId && (change.url || change.title || change.status === 'complete')) {
      updateTargetTabHeader();
    }
  });
  // Listen to background & content script state broadcast
  chrome.runtime.onMessage.addListener((message) => {
    if (!message || typeof message.action !== 'string') return;

    if (message.action === 'RECORDER_STATE_UPDATE') {
      // Page-local counters can restart after navigation. Saved steps are authoritative.
      if (typeof message.stepCount === 'number') {
        const stepNum = document.getElementById('wf-step-number');
        if (stepNum) stepNum.textContent = `Step ${(currentWorkflow?.steps?.length || 0) + 1}`;
      }
      if (message.stepNameCleared) {
        const stepNameInput = document.getElementById('wf-step-name');
        if (stepNameInput) stepNameInput.value = '';
      }
      if (typeof message.loopDepth === 'number') {
        manualLoopDepth = message.loopDepth;
        const loopLabel = document.getElementById('wf-loop-state');
        if (loopLabel) loopLabel.textContent = manualLoopDepth > 0 ? `Inside loop ${manualLoopDepth}` : 'No active loop';
        const endLoopBtn = document.getElementById('wf-end-loop');
        if (endLoopBtn) {
          endLoopBtn.disabled = manualLoopDepth === 0;
          if (manualLoopDepth > 0) {
            endLoopBtn.style.background = '#f59e0b';
            endLoopBtn.style.color = '#000';
            endLoopBtn.style.fontWeight = '700';
          } else {
            endLoopBtn.style.background = '';
            endLoopBtn.style.color = '';
            endLoopBtn.style.fontWeight = '';
          }
        }
      }
      if (message.status) {
        showStatus(message.status, message.error === true);
      }
      if (message.waitTarget !== undefined) {
        const waitTarget = document.getElementById('wf-wait-target');
        if (waitTarget) waitTarget.textContent = message.waitTarget;
      }
      if (message.paused !== undefined || message.skipNextCapture !== undefined) {
        isStopWorkingActive = Boolean(message.paused ?? message.skipNextCapture);
        const inspectBtn = document.getElementById('wf-inspect');
        if (inspectBtn) {
          inspectBtn.classList.toggle('inspecting', isStopWorkingActive);
          inspectBtn.textContent = isStopWorkingActive ? 'Start working' : 'Stop working';
          if (isStopWorkingActive) {
            inspectBtn.style.background = '#059669';
            inspectBtn.style.borderColor = '#10b981';
            inspectBtn.style.color = '#ffffff';
            inspectBtn.title = 'Click to resume recording (Start working)';
          } else {
            inspectBtn.style.background = '';
            inspectBtn.style.borderColor = '';
            inspectBtn.style.color = '';
            inspectBtn.title = 'Click to pause tracking (Stop working)';
          }
        }
      }
    }
  });

  // Real-time storage listener: updates steps list immediately when webpage clicks are recorded
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'session' && changes[RECORDING_KEY]) {
      const rec = changes[RECORDING_KEY].newValue;
      if (rec?.workflow?.steps && rec.workflow.id === currentWorkflowId) {
        const draftChanged = rec.pendingAiStep?.id !== pendingAiStep?.id;
        const pickerFinished = subWorkflowSession?.triggerPicker && !rec.triggerPicker;
        pendingAiStep = rec.pendingAiStep || null;
        currentWorkflow = rec.workflow;
        if (rec.parentWorkflowId) {
          subWorkflowSession = rec;
        }
        if (rec.tabId && targetTabId !== rec.tabId) {
          targetTabId = rec.tabId;
          updateTargetTabHeader();
        }
        renderStepsList();
        if (pickerFinished) {
          showStatus(rec.workflow.trigger && !rec.paused
            ? 'Trigger set. Record the actions to run when it appears.'
            : 'Open the form on the sample page, then click Pick trigger.');
        }
        if (draftChanged && pendingAiStep) {
          const mode = document.getElementById('wf-mode');
          if (mode && mode.value !== 'ai_step') {
            mode.value = 'ai_step';
            mode.dispatchEvent(new Event('change'));
          }
          showStatus('AI step ready. Click Next Action to save it.');
        }
      }
    }
    if (areaName === 'local' && changes[STORAGE_KEY_WORKFLOWS]?.newValue) {
      const list = changes[STORAGE_KEY_WORKFLOWS].newValue;
      if (Array.isArray(list) && currentWorkflowId) {
        const updated = list.find((w) => w.id === currentWorkflowId);
        if (updated?.steps) {
          currentWorkflow = updated;
          renderStepsList();
        }
      }
    }
  });
}

function renderStepsList() {
  const container = document.getElementById('steps-container');
  const countEl = document.getElementById('steps-count');
  const stepNumEl = document.getElementById('wf-step-number');

  if (!container || !currentWorkflow) return;
  renderSubWorkflowSetup();

  const steps = currentWorkflow.steps || [];
  if (countEl) countEl.textContent = steps.length;
  if (stepNumEl) stepNumEl.textContent = `Step ${steps.length + 1}`;

  if (steps.length > previousStepCount) {
    const stepNameInput = document.getElementById('wf-step-name');
    if (stepNameInput) stepNameInput.value = '';
    sendToTargetTab({
      action: 'RECORDER_TAB_STEP_NAME_CHANGE',
      name: '',
    });
  }
  previousStepCount = steps.length;

  container.innerHTML = steps.map((step, idx) => {
    const isBranch = Boolean(step.branchParentId);
    const badgeColor = step.color || (isBranch ? '#10b981' : (ACTION_COLORS[step.type] || '#38bdf8'));
    const badgeText = step.badge || (isBranch ? 'BRN' : (ACTION_BADGES[step.type] || 'ACT'));
    const stepTitle = step.type === 'open_url' || step.type === 'navigate' ? 'Open page' : step.name || 'Step ' + (idx + 1);
    const branchLabel = isBranch ? '<span style="font-size:10px;color:#10b981;margin-left:4px;font-weight:700;">🌿 Branch</span>' : '';
    return `
      <div class="step-item" style="flex-wrap:wrap;border-left: 3px solid ${badgeColor};">
        <div style="display:flex;align-items:center;min-width:0;flex:1;">
          <span class="step-badge" style="background:${badgeColor};">${badgeText}</span>
          <span class="step-title">${idx + 1}. ${escapeHtml(stepTitle)}${branchLabel}</span>
        </div>
        <div class="step-timing" data-timing="${idx}">
          <div class="step-delay-row"><label for="step-delay-${idx}">Wait after</label><input id="step-delay-${idx}" aria-label="Delay after step ${idx+1}" class="step-delay-value" type="number" min="0" step="any" value="${Number(step.delayValue ?? (Number(step.delayAfterMs || 0)/1000))}">
          <select class="step-delay-unit" aria-label="Delay unit for step ${idx+1}">${['seconds','minutes','hours'].map(unit=>`<option ${unit===(step.delayUnit||'seconds')?'selected':''}>${unit}</option>`).join('')}</select></div>
          <label class="step-condition"><input class="step-enabled" type="checkbox" ${step.waitForEnabled?'checked':''}> Conditional enabling</label>
        </div>
        <button class="step-del btn-del-step" data-idx="${idx}" title="Delete step" ${idx === 0 && !subWorkflowSession && !branchSession ? 'disabled' : ''}>✕</button>
      </div>
    `;
  }).join('');

  container.querySelectorAll('[data-timing]').forEach(row => {
    row.addEventListener('change', async () => {
      const step = currentWorkflow.steps[Number(row.dataset.timing)];
      const delayValue = row.querySelector('.step-delay-value').value, delayUnit = row.querySelector('.step-delay-unit').value;
      try {
        delayMilliseconds(delayValue,delayUnit);
        const result=await chrome.runtime.sendMessage({action:'WORKFLOW_RECORD_STEP_SETTINGS',workflowId:currentWorkflow.id,stepId:step.id,delayValue,delayUnit,waitForEnabled:row.querySelector('.step-enabled').checked});
        if(!result?.success)throw new Error(result?.error || 'Could not save step settings.');
        showStatus('Step timing saved.');
      } catch(error){showStatus(error.message,true);}
    });
  });

  container.querySelectorAll('.btn-del-step').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const step = steps[Number(btn.dataset.idx)];
      btn.disabled = true;
      try {
        const result = await chrome.runtime.sendMessage({action:'WORKFLOW_RECORD_DELETE_STEP', workflowId:currentWorkflowId, stepId:step.id});
        if (!result?.success) throw Error(result?.error || 'Could not delete step.');
        currentWorkflow = result.workflow;
        renderStepsList();
        showStatus('Step deleted.');
      } catch (error) {
        showStatus(error.message, true);
      } finally {
        btn.disabled = false;
      }
    });
  });
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
