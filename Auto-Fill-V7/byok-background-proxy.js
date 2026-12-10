import { delayMilliseconds, interruptibleDelay, waitForEnabled } from './workflow-timing.mjs';
import { resolveLoopCount, matchLoopEnd } from './workflow-planning.mjs';
import { parseRetryAfter } from './model-probe-queue.mjs';
import { modelImageInput } from './model-image-input.mjs';
import { isAllCareerAllJobs, isAllCareerDashboard, workflowForSource } from './all-career-jobs.mjs';
import { firstVisibleSubWorkflow, savedSubWorkflows, subWorkflowRecordingUrl } from './workflow-subworkflows.mjs';
import { checkRecordedTargets, laterWorkflowSteps, matchesWorkflowVisit, visitEntryStep, workflowTargets, workflowVisitScope, workflowLogoUrl, isWorkflowVisitActive } from './workflow-replay.mjs';
import { executeWorkflowClick, prepareWorkflowClick } from './workflow-click-navigation.mjs';
import { checkpointBranches, workflowPaths } from './workflow-graph.mjs';
import { clickYouTubeSkip } from './workflow-browser-input.mjs';
import { moveLinkedNavigation, watchClickNavigation } from './chat-tab-navigation.mjs';
/**
 * Background Service Worker Proxy for BYOK Requests & Workflow Manager
 * Handles local API proxying, Workflow Recording sessions, Element Tracking, and Content Script orchestration.
 */

const RECORDING_KEY = 'workflowRecording';
const WORKFLOWS_KEY = 'browserWorkflows';
const RECORDING_KEYS = ['workflowRecording', 'recording_session'];
let workflowCancellationGeneration = 0;
let standaloneWorkflowRunning = false;
let recordingEdits = Promise.resolve();
const recordingClickWatches = new Map();

async function followRecordedClick(recording, sender, url, intercept) {
  const tabId = sender.tab.id;
  const stepId = recording.workflow.steps.at(-1)?.id;
  recordingClickWatches.get(tabId)?.abort();
  const controller = new AbortController();
  recordingClickWatches.set(tabId, controller);
  const canMove = async () => {
    const current = await getSessionRecording();
    return !controller.signal.aborted && current?.workflow?.id === recording.workflow.id &&
      current.tabId === tabId && !current.paused && current.workflow.steps.at(-1)?.id === stepId;
  };
  let prepared;
  if (intercept) {
    prepared = await prepareWorkflowClick(tabId, {
      signal: controller.signal,
      documentId: sender.documentId,
    }).catch(() => null);
  }
  void (async () => {
    try {
      if (prepared) {
        await prepared.finish({ success: true, requiresNavigation: true }, { canMove });
        return;
      }
      const watch = watchClickNavigation(tabId, url, controller.signal);
      const result = await watch.result({followApplication:true, preferSource:true});
      if (!result.linked || result.moved || !result.destination) return;
      if (await canMove()) await moveLinkedNavigation(tabId, url, result.destination, controller.signal);
    } catch {
      // Keep the actual browser destination when the recording or tab changes.
    } finally {
      controller.abort();
      if (recordingClickWatches.get(tabId) === controller) recordingClickWatches.delete(tabId);
      await prepared?.close().catch(() => {});
    }
  })();
  return prepared?.navigation;
}

function editRecording(operation) {
  const result = recordingEdits.then(operation);
  recordingEdits = result.catch(() => {});
  return result;
}

async function saveRecordingWorkflow(recording) {
  recording.workflow.updatedAt = Date.now();
  await chrome.storage.session.set({ [RECORDING_KEY]: recording });
  if (recording.parentWorkflowId || recording.branchWorkflowId) return;
  const stored = await chrome.storage.local.get(WORKFLOWS_KEY);
  const list = Array.isArray(stored[WORKFLOWS_KEY]) ? stored[WORKFLOWS_KEY] : [];
  await chrome.storage.local.set({
    [WORKFLOWS_KEY]: [recording.workflow, ...list.filter(w => w.id !== recording.workflow.id)],
  });
}

async function discardRecordingWorkflow(recording) {
  // Sub-workflows and branches stay in session storage until Finish and save.
  if(recording.parentWorkflowId||recording.branchWorkflowId||!recording.discardState)return;
  const { [WORKFLOWS_KEY]: stored }=await chrome.storage.local.get(WORKFLOWS_KEY);
  const list=Array.isArray(stored)?stored:[];
  const index=list.findIndex(workflow=>workflow.id===recording.workflow.id);
  if(index===-1)return;
  list.splice(index,1);
  const {original,index:originalIndex}=recording.discardState;
  if(original)list.splice(Math.max(0,Math.min(list.length,originalIndex)),0,original);
  await chrome.storage.local.set({[WORKFLOWS_KEY]:list});
}

function isWorkflowEditor(sender) {
  return sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL(''));
}

function isRecordingTab(recording, tabId) {
  return Boolean(tabId && [recording.tabId, recording.rootTabId, ...(recording.childTabIds || [])].includes(tabId));
}

function recordingPageState(recording) {
  return {
    manual: true,
    workflowId: recording.workflow.id,
    workflowName: recording.workflow.name,
    stepCount: recording.workflow.steps.length,
    loopDepth: recording.loopStack?.length || 0,
    paused: recording.paused === true,
    triggerPickerId: recording.triggerPicker?.id,
  };
}

async function stopRecordingSession(recording, returnToStudio = false) {
  const tabIds = new Set([recording.tabId, recording.rootTabId, ...(recording.childTabIds || [])].filter(Boolean));
  for (const tabId of tabIds) recordingClickWatches.get(tabId)?.abort();
  await removeSessionRecording();
  const state = await chrome.storage.local.get('activeSidepanelView');
  await chrome.storage.local.set({
    workflowRecordingActive: false,
    recordingPaused: false,
    ...(state.activeSidepanelView === 'recorder' ? { activeSidepanelView: 'chat', currentRecordingWorkflowId: '' } : {}),
  });

  await Promise.all([...tabIds].map(tabId => chrome.tabs.sendMessage(tabId, { action: 'WORKFLOW_RECORD_STOP' }).catch(() => {})));
  if (chrome.sidePanel) {
    const globalPanel = await chrome.sidePanel.getOptions({}).catch(() => null);
    if (globalPanel?.path?.startsWith('recorder.html')) {
      const tab = await chrome.tabs.get(recording.tabId).catch(() => null);
      const windowId = recording.panelWindowId ?? tab?.windowId;
      if (windowId != null) await chrome.sidePanel.close?.({ windowId }).catch(() => {});
      await chrome.sidePanel.setOptions({ enabled: false }).catch(() => {});
      await chrome.sidePanel.setOptions({ path: 'sidepanel.html', enabled: true }).catch(() => {});
    }
    await Promise.all([...tabIds].map(async tabId => {
      const panel = await chrome.sidePanel.getOptions({ tabId }).catch(() => null);
      if (!panel?.path?.startsWith('recorder.html')) return;
      await chrome.sidePanel.close?.({ tabId }).catch(() => {});
      await chrome.sidePanel.setOptions({ tabId, enabled: false }).catch(() => {});
      await chrome.sidePanel.setOptions({ tabId, path: 'sidepanel.html', enabled: true }).catch(() => {});
    }));
  }

  if (returnToStudio) {
    const creator = recording.creatorTabId ? await chrome.tabs.get(recording.creatorTabId).catch(() => null) : null;
    const parentId = recording.parentWorkflowId || recording.branchWorkflowId || recording.workflow.id;
    const url = chrome.runtime.getURL(`options.html?workflow=${encodeURIComponent(parentId)}#workflows`);
    if (creator?.url?.startsWith(chrome.runtime.getURL('options.html'))) {
      await chrome.tabs.update(creator.id, { url, active: true }).catch(() => {});
    } else {
      await chrome.tabs.create({ url, active: true }).catch(() => {});
    }
  }
}

async function saveSubWorkflow(recording) {
  const { workflow } = recording;
  if (!workflow.trigger?.selector) throw new Error('Pick the element that should trigger this sub-workflow.');
  if (!workflow.steps.some(step => !step.disabled)) throw new Error('Record at least one action before saving.');
  if (workflow.steps.some(step => step.type === 'open_url')) throw new Error('Use the recording URL to set up the sample page. Record the actions you need on the form.');
  if (recording.loopStack?.length) throw new Error('Close the active loop before saving.');
  const { [WORKFLOWS_KEY]: list = [] } = await chrome.storage.local.get(WORKFLOWS_KEY);
  const parent = list.find(item => item.id === recording.parentWorkflowId);
  if (!parent) throw new Error('The main workflow has been deleted.');
  const { startUrl, ...subWorkflow } = workflow;
  subWorkflow.updatedAt = Date.now();
  const children = savedSubWorkflows(parent).slice();
  const index = children.findIndex(child => child.id === subWorkflow.id);
  if (index === -1) children.push(subWorkflow);
  else children[index] = subWorkflow;
  parent.subWorkflows = children;
  await chrome.storage.local.set({ [WORKFLOWS_KEY]: list });
}

async function saveRecordedBranch(recording) {
  const { workflow, branchWorkflowId, branchParentId, branchId } = recording;
  if (!workflow.steps.some(step => !step.disabled)) throw new Error('Record at least one action before saving the branch.');
  if (recording.loopStack?.length) throw new Error('Close the active loop before saving.');
  const { [WORKFLOWS_KEY]: list = [] } = await chrome.storage.local.get(WORKFLOWS_KEY);
  const parent = list.find(item => item.id === branchWorkflowId);
  if (!parent?.steps?.some(step => step.id === branchParentId)) throw new Error('The branch starting step has been deleted.');
  if (!parent.steps.some(step => step.branchId === branchId)) {
    parent.steps.push(...workflow.steps.map(step => ({ ...step, branchParentId, branchId })));
    parent.updatedAt = Date.now();
    await chrome.storage.local.set({ [WORKFLOWS_KEY]: list });
  }
}

function syncRecordingLoops(recording) {
  const previous = recording.loopStack || [];
  recording.loopStack = [];
  for (const step of recording.workflow.steps) {
    if (step.type === 'loop_start') {
      recording.loopStack.push(previous.find(frame => frame.loopId === step.loopId) || {
        loopId: step.loopId,
        tabId: recording.tabId,
        url: step.returnUrl || step.pageUrl || recording.workflow.startUrl,
      });
    } else if (step.type === 'loop_end' && recording.loopStack.at(-1)?.loopId === step.loopId) {
      recording.loopStack.pop();
    }
  }
}

async function getSessionRecording() {
  try {
    const stored = await chrome.storage.session.get(RECORDING_KEYS);
    return stored.workflowRecording || stored.recording_session || null;
  } catch {
    return null;
  }
}

async function setSessionRecording(recording) {
  try {
    if (!recording) {
      await chrome.storage.session.remove(RECORDING_KEYS);
    } else {
      await chrome.storage.session.set({
        workflowRecording: recording,
        recording_session: recording
      });
    }
  } catch (_) {}
}

async function removeSessionRecording() {
  try {
    await chrome.storage.session.remove(RECORDING_KEYS);
  } catch (_) {}
}

// Tab Lease Manager for coordinating V5 runners, V5 batch, and MCP bridge
const activeTabLeases = new Map();

function acquireTabLease(tabId, owner) {
  if (!tabId) return true;
  const existing = activeTabLeases.get(tabId);
  if (existing && existing.owner !== owner) {
    if (Date.now() - existing.acquiredAt < 300_000) {
      throw new Error(`Tab ${tabId} is currently reserved by ${existing.owner}. Please wait or cancel that operation.`);
    }
  }
  activeTabLeases.set(tabId, { owner, acquiredAt: Date.now() });
  return true;
}

function releaseTabLease(tabId, owner = null) {
  if (!tabId) return;
  const existing = activeTabLeases.get(tabId);
  if (!existing) return;
  if (!owner || existing.owner === owner) {
    activeTabLeases.delete(tabId);
  }
}

function getTabLease(tabId) {
  return activeTabLeases.get(tabId) || null;
}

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

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // 0. Heartbeat / Extension Ping
  if (message?.action === 'PING') {
    sendResponse({ ok: true, pong: true, time: Date.now() });
    return true;
  }

  // 1. BYOK Proxy Fetch
  if (message?.action === 'BYOK_PROXY_FETCH') {
    (async () => {
      try {
        const { url, options, timeoutMs } = message;
        const request = Number.isFinite(timeoutMs)
          ? {...options, signal:AbortSignal.timeout(Math.min(60000, Math.max(1000, timeoutMs)))}
          : options || {};
        const res = await fetch(url, request);
        const text = await res.text();
        const headers = {};
        res.headers.forEach((value, key) => {
          headers[key] = value;
        });

        sendResponse({
          ok: res.ok,
          status: res.status,
          statusText: res.statusText,
          headers,
          text,
        });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
    return true; // Keep message channel open for async response
  }

  // 1b. Test API Key Live
  if (message?.action === 'TEST_API_KEY') {
    if (message.payload?.verifyModel && sender.url !== chrome.runtime.getURL('options.html') &&
        !sender.url?.startsWith(`${chrome.runtime.getURL('options.html')}#`)) return;
    (async () => {
      try {
        const payload = message.payload || {};
        const result = await (payload.verifyModel ? probeProviderModel(payload) : testApiKeyBackend(payload));
        sendResponse(result);
      } catch (err) {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    })();
    return true;
  }

  // 1c. Fetch Provider Models Live
  if (message?.action === 'FETCH_PROVIDER_MODELS') {
    if (message.payload?.catalogOnly && sender.url !== chrome.runtime.getURL('options.html') &&
        !sender.url?.startsWith(`${chrome.runtime.getURL('options.html')}#`)) return;
    (async () => {
      try {
        const result = await fetchProviderModelsBackend(message.payload || {});
        sendResponse(result);
      } catch (err) {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    })();
    return true;
  }

  // 1d. AI Extract User Details from Resume / Document / Text
  if (message?.action === 'AI_EXTRACT_USER_DETAILS') {
    (async () => {
      try {
        const storeData = await chrome.storage.local.get(['byok_config', 'userProfile']);
        const config = storeData.byok_config || {
          activeProvider: 'omniroute',
          omniroute: { baseUrl: 'http://127.0.0.1:20128/v1', apiKey: '', model: 'antigravity/gemini-3.6-flash-high' },
        };
        const rawContent = String(message.text || '').trim();
        if (!rawContent) {
          sendResponse({ success: false, error: 'No text or resume content provided.' });
          return;
        }

        const sysPrompt = `You are an expert HR data parser and professional profile assistant.
Your task is to analyze the provided resume, CV, or candidate summary text, and extract all relevant candidate profile details into a clean, structured JSON object.
Return ONLY valid JSON matching this schema:
{
  "fullName": "Candidate full name",
  "email": "Email address",
  "phone": "Phone number without special characters",
  "altPhone": "Alternate contact number if available",
  "address": "Street address / location",
  "city": "Current city",
  "state": "State or region",
  "country": "Country",
  "pincode": "Postal code",
  "degree": "Highest qualification / degree",
  "graduationYear": "Year of graduation",
  "university": "College or university name",
  "experienceYears": "Total years of relevant experience as a number or string",
  "skills": "Comma-separated list of technical and soft skills",
  "currentSalary": "Current compensation / CTC if mentioned",
  "expectedSalary": "Expected compensation / CTC if mentioned",
  "noticePeriod": "Notice period (e.g. Immediate, 15 days, 30 days)",
  "linkedin": "LinkedIn profile URL",
  "github": "GitHub / portfolio URL"
}`;

        const userMsg = `Here is the candidate resume / profile content to extract:\n\n${rawContent.slice(0, 15000)}`;
        const rawAiRes = await callActiveAIModel(config, sysPrompt, [{ role: 'user', content: userMsg }]);

        let extracted = {};
        const jsonMatch = rawAiRes.match(/```(?:json)?\s*([\s\S]*?)\s*```/) || rawAiRes.match(/\{[\s\S]*?\}/);
        if (jsonMatch) {
          try {
            extracted = JSON.parse((jsonMatch[1] || jsonMatch[0]).trim());
          } catch (_) { }
        }

        // Merge with existing profile
        const currentProfile = storeData.userProfile || {};
        const merged = { ...currentProfile };
        for (const [k, v] of Object.entries(extracted)) {
          if (v && typeof v === 'string' && v.trim()) {
            merged[k] = v.trim();
          }
        }

        await chrome.storage.local.set({ userProfile: merged });
        sendResponse({ success: true, profile: merged });
      } catch (err) {
        sendResponse({ success: false, error: err instanceof Error ? err.message : String(err) });
      }
    })();
    return true;
  }

  // 2. Start Workflow Recording Session
  if (message?.action === 'WORKFLOW_RECORD_START') {
    editRecording(async () => {
      let preparingBranch = false;
      try {
        const parentWorkflowId = message.parentWorkflowId || null;
        const branchFromStepId = message.branchFromStepId || null;
        const instant = message.instant === true;
        if (instant && !isWorkflowEditor(sender)) throw new Error('Start Instant workflow from the extension menu.');
        if (instant && (standaloneWorkflowRunning || currentBatchController)) throw new Error('Finish the current workflow run first.');
        const activeRecording = await getSessionRecording();
        if (activeRecording?.parentWorkflowId || activeRecording?.branchWorkflowId ||
            ((parentWorkflowId || branchFromStepId || message.studioPanel || instant) && activeRecording)) {
          throw new Error('Finish or cancel the current recording first.');
        }
        const stored = await chrome.storage.local.get(WORKFLOWS_KEY);
        let list = Array.isArray(stored[WORKFLOWS_KEY]) ? stored[WORKFLOWS_KEY] : [];
        let subWorkflow;
        let branchDraft;
        let branchWorkflow;
        let recordingUrl;
        const studioPanel = message.studioPanel === true && isWorkflowEditor(sender);
        let tabId = typeof message.tabId === 'number' ? message.tabId : null;
        if (branchFromStepId) {
          if (!isWorkflowEditor(sender)) throw new Error('Record branches from Workflow Studio.');
          if (standaloneWorkflowRunning || currentBatchController) throw new Error('Finish the current run before recording a branch.');
          branchWorkflow = list.find(item => item.id === message.workflowId);
          const index = branchWorkflow?.steps?.findIndex(step => step.id === branchFromStepId) ?? -1;
          const fork = branchWorkflow?.steps?.[index];
          if (!fork || fork.disabled || fork.stopAfter || ['stop', 'full_end', 'skip_job'].includes(fork.type) ||
              ['stop', 'skip_job'].includes(fork.action)) throw new Error('Select an enabled step that can continue.');

          const startUrl = subWorkflowRecordingUrl(branchWorkflow.startUrl || branchWorkflow.steps[0]?.value);
          standaloneWorkflowRunning = true;
          preparingBranch = true;
          if (studioPanel) await chrome.storage.session.set({ workflowBranchPreparation: { step: index + 1 } });
          const preview = await chrome.tabs.create({ url: startUrl, active: true, windowId: sender.tab?.windowId });
          tabId = preview.id;
          const preparation = { reached: false };
          await executeWorkflowRun(branchWorkflow, tabId, index, {}, true, null, preparation);
          const page = await getValidTab(tabId);
          if (!preparation.reached || !page) {
            const { workflowRunState } = await chrome.storage.local.get('workflowRunState');
            const details = workflowRunState?.tabId === tabId && workflowRunState.error;
            throw new Error(details || `Replay did not complete Step ${index + 1}.`);
          }
          await chrome.tabs.sendMessage(tabId, { action: 'WORKFLOW_REMOVE_HUD' }).catch(() => {});
          branchDraft = { id: 'branch_' + crypto.randomUUID(), name: branchWorkflow.name, startUrl: page.url, steps: [] };
        }
        if (parentWorkflowId) {
          if (!isWorkflowEditor(sender)) throw new Error('Add sub-workflows from Workflow Studio.');
          if (standaloneWorkflowRunning || currentBatchController) throw new Error('Stop the current run before recording.');
          const parent = list.find(item => item.id === parentWorkflowId);
          if (!parent) throw new Error('Open a saved main workflow first.');
          const existing = savedSubWorkflows(parent).find(item => item.id === message.subWorkflowId);
          if (message.subWorkflowId && !existing) throw new Error('This sub-workflow was deleted.');
          const name = String(message.name || '').trim();
          if (!name) throw new Error('Enter a sub-workflow name.');
          recordingUrl = subWorkflowRecordingUrl(message.startUrl);
          subWorkflow = {
            id: `sub_${crypto.randomUUID()}`,
            steps: [],
            createdAt: Date.now(),
            ...existing,
            name,
            recordingUrl,
            startUrl: recordingUrl,
          };
        }
        if (!tabId && (subWorkflow || (studioPanel && !instant))) {
          recordingUrl = subWorkflowRecordingUrl(recordingUrl || message.startUrl);
          const target = await chrome.tabs.create({ url: 'about:blank', active: false, windowId: sender.tab?.windowId });
          tabId = target.id;
        }
        if (!tabId) {
          const candidateTabs = await chrome.tabs.query({ currentWindow: true, active: true });
          tabId = candidateTabs[0]?.id || null;
        }
        if (!tabId) {
          const allTabs = await chrome.tabs.query({ currentWindow: true });
          const webTabs = allTabs.filter(t => /^https?:/i.test(t.url || ''));
          tabId = webTabs[0]?.id || null;
        }
        if (!tabId) {
          sendResponse({ success: false, error: 'No active web tab found.' });
          return;
        }

        const tab = await chrome.tabs.get(tabId);
        if (instant && !/^https?:\/\//i.test(tab.url || '')) throw new Error('Open a website tab before starting Instant workflow.');
        const startUrl = recordingUrl || tab.url || message.startUrl || 'https://www.naukri.com/';

        let workflowName = String(message.name || message.workflowName || '').trim();
        if (!workflowName || workflowName.toLowerCase() === 'recorded workflow') {
          workflowName = getNextDefaultWorkflowName(list);
        }

        let urlObj;
        try {
          urlObj = new URL(startUrl.startsWith('http') ? startUrl : 'https://' + startUrl);
        } catch {
          urlObj = new URL('https://www.naukri.com/');
        }

        const existingWf = message.workflow || (message.workflowId ? list.find(w => w.id === message.workflowId) : null);
        const initialWorkflow = branchDraft || subWorkflow || existingWf || {
          id: message.workflowId || ('wf_' + Date.now()),
          name: workflowName,
          origin: urlObj.origin,
          startUrl: urlObj.href,
          ...(instant ? { instant: true, visit: { enabled: true, active: true, repeat: true, pathPrefix: urlObj.pathname } } : {}),
          ...(/^https?:\/\//i.test(tab.favIconUrl || '') ? { logoUrl: tab.favIconUrl } : {}),
          variables: { role: '', location: '' },
          steps: [
            {
              id: 's1',
              type: 'open_url',
              target: {},
              name: `Open ${urlObj.hostname}`,
              value: urlObj.href,
              waitMs: 400,
              color: '#22c55e',
              badge: 'URL',
            }
          ],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };

        const recording = {
          tabId,
          rootTabId: tabId,
          childTabIds: [],
          creatorTabId: instant ? undefined : sender.tab?.id,
          parentWorkflowId,
          panelWindowId: studioPanel ? tab.windowId : undefined,
          manual: true,
          paused: Boolean(subWorkflow),
          triggerPicker: subWorkflow && !subWorkflow.trigger ? { id: crypto.randomUUID(), tabId } : undefined,
          loopStack: [],
          lastClickAt: 0,
          branchParentId: branchFromStepId || message.branchParentId || null,
          ...(branchDraft ? { branchWorkflowId: branchWorkflow.id, branchId: branchDraft.id } : {}),
          branchSlot: typeof message.branchSlot === 'number' ? message.branchSlot : null,
          workflow: initialWorkflow,
          ...(!subWorkflow&&!branchDraft ? {discardState:
            activeRecording?.workflow.id===initialWorkflow.id&&activeRecording.discardState
              ? activeRecording.discardState
              : {index:list.findIndex(workflow=>workflow.id===initialWorkflow.id),
                original:structuredClone(list.find(workflow=>workflow.id===initialWorkflow.id)||null)},
          } : {}),
        };
        if (subWorkflow) syncRecordingLoops(recording);

        if (activeRecording) recordingClickWatches.get(activeRecording.tabId)?.abort();
        await chrome.storage.session.set({ [RECORDING_KEY]: recording, workflowRecorderLoopLimit: null, workflowRecorderStepOptions: {delayAfterMs:0,waitForEnabled:false} });

        if (!subWorkflow && !branchDraft) {
          list = [recording.workflow, ...list.filter(w => w.id !== recording.workflow.id)];
          await chrome.storage.local.set({ [WORKFLOWS_KEY]: list });
        }
        await chrome.storage.local.set({ workflowRecordingActive: true, activeSidepanelView: 'recorder' });

        if (recordingUrl) {
          await chrome.tabs.update(tabId, { url: recordingUrl, active: true });
        } else {
          const startMsg = { action: 'WORKFLOW_RECORD_START', ...recordingPageState(recording) };
          try {
            await chrome.tabs.sendMessage(tabId, startMsg);
          } catch {
            try {
              await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
              await chrome.tabs.sendMessage(tabId, startMsg);
            } catch (_) {}
          }
        }

        // Configure dedicated recorder side panel for this tab
        let panelOpened = false;
        try {
          if ((!studioPanel || instant) && chrome.sidePanel && typeof chrome.sidePanel.setOptions === 'function') {
            await chrome.sidePanel.setOptions({
              tabId: tabId,
              path: `recorder.html?tabId=${tabId}&wf=${recording.workflow.id}`,
              enabled: true,
            }).catch(() => {});
          }
          if (!studioPanel && chrome.sidePanel && typeof chrome.sidePanel.open === 'function') {
            await chrome.sidePanel.open({ tabId });
            panelOpened = true;
          }
        } catch (_) { }

        sendResponse({ success: true, recording: true, workflowId: recording.workflow.id, tabId, panelOpened });
      } catch (err) {
        sendResponse({ success: false, error: err instanceof Error ? err.message : String(err) });
      } finally {
        if (preparingBranch) {
          standaloneWorkflowRunning = false;
          await chrome.storage.session.remove('workflowBranchPreparation').catch(() => {});
        }
      }
    });
    return true;
  }

  if (['WORKFLOW_RECORD_PICK_TRIGGER', 'WORKFLOW_RECORD_SET_PAUSED'].includes(message?.action)) {
    editRecording(async () => {
      const recording = await getSessionRecording();
      if (!isWorkflowEditor(sender) || !recording?.parentWorkflowId || recording.workflow.id !== message.workflowId) {
        throw new Error('The sub-workflow recording is no longer active.');
      }
      const pickedTabId = recording.tabId;
      if (message.action === 'WORKFLOW_RECORD_SET_PAUSED') {
        if (!recording.workflow.trigger) throw new Error('Pick a trigger element to start recording.');
        recording.paused = message.paused === true;
        if (recording.paused) recordingClickWatches.get(pickedTabId)?.abort();
        delete recording.triggerPicker;
        await chrome.storage.session.set({ [RECORDING_KEY]: recording });
        await chrome.tabs.sendMessage(pickedTabId, { action: 'EXIT_PICKER_MODE' }, { frameId: 0 }).catch(() => {});
        await chrome.tabs.sendMessage(pickedTabId, { action: 'RECORDER_STATE_UPDATE', paused: recording.paused }).catch(() => {});
        sendResponse({ success: true });
        return;
      }

      const pickerId = crypto.randomUUID();
      const startPicker = async () => {
        await chrome.tabs.sendMessage(pickedTabId, { action: 'RECORDER_STATE_UPDATE', paused: true });
        await chrome.tabs.sendMessage(pickedTabId, { action: 'ENTER_PICKER_MODE', pickerId }, { frameId: 0 });
      };
      try {
        await startPicker();
      } catch {
        await chrome.scripting.executeScript({ target: { tabId: pickedTabId }, files: ['content.js'] });
        await startPicker();
      }
      recording.triggerPicker = { id: pickerId, tabId: pickedTabId };
      await chrome.storage.session.set({ [RECORDING_KEY]: recording });
      sendResponse({ success: true });
    }).catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message?.action === 'WORKFLOW_DELETE_SUBWORKFLOW') {
    editRecording(async () => {
      if (!isWorkflowEditor(sender)) throw new Error('Delete sub-workflows from Workflow Studio.');
      const recording = await getSessionRecording();
      if (recording && recording.parentWorkflowId === message.parentWorkflowId && recording.workflow.id === message.subWorkflowId) {
        throw new Error('Cancel the recording before deleting this sub-workflow.');
      }
      const { [WORKFLOWS_KEY]: list = [] } = await chrome.storage.local.get(WORKFLOWS_KEY);
      const parent = list.find(item => item.id === message.parentWorkflowId);
      if (!parent) throw new Error('The main workflow has been deleted.');
      parent.subWorkflows = savedSubWorkflows(parent).filter(item => item.id !== message.subWorkflowId);
      await chrome.storage.local.set({ [WORKFLOWS_KEY]: list });
      sendResponse({ success: true });
    }).catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message?.action === 'WORKFLOW_RECORD_STEP_SETTINGS') {
    editRecording(async () => {
      const recording = await getSessionRecording();
      if (!recording || recording.workflow.id !== message.workflowId) throw new Error('Recording session changed.');
      const step = recording.workflow.steps.find(s => s.id === message.stepId);
      if (!step) throw new Error('Recorded step no longer exists.');
      step.delayAfterMs = delayMilliseconds(message.delayValue, message.delayUnit);
      step.delayValue = Number(message.delayValue); step.delayUnit = message.delayUnit;
      step.waitForEnabled = message.waitForEnabled === true;
      await saveRecordingWorkflow(recording);
      sendResponse({success:true});
    }).catch(error => sendResponse({success:false,error:error.message}));
    return true;
  }

  // 3. Query Active Workflow Recording State
  if (message?.action === 'WORKFLOW_RECORD_STATE') {
    (async () => {
      try {
        const stored = await chrome.storage.session.get(RECORDING_KEY);
        const recording = stored[RECORDING_KEY];
        if (!recording) {
          sendResponse({ success: true, active: false });
          return;
        }

        const senderTabId = sender.tab?.id;
        // Verify that at least one recorded target tab still exists!
        const currentTarget = await chrome.tabs.get(recording.tabId).catch(() => null);
        const rootTarget = await chrome.tabs.get(recording.rootTabId).catch(() => null);
        if (!currentTarget && !rootTarget) {
          // Both target and root tabs were closed! Clean up recording immediately
          await chrome.storage.session.remove(RECORDING_KEY);
          await chrome.storage.local.remove('recordingPaused');
          await chrome.storage.local.set({ workflowRecordingActive: false, recordingPaused: false });
          sendResponse({ success: true, active: false });
          return;
        }

        // Respond active: true for the recorded target tab, root tab, or any child tab created during recording!
        const isRecordedTab = isRecordingTab(recording, senderTabId);

        if (isRecordedTab) {
          sendResponse({ success: true, active: true, ...recordingPageState(recording) });
          return;
        }

        // Any other tab (including newly opened tabs) is NOT recording!
        sendResponse({
          success: true,
          active: false,
        });
      } catch (e) {
        sendResponse({ success: true, active: false });
      }
    })();
    return true;
  }

  // 4. Capture & Record Interactive Step
  if (['WORKFLOW_RECORD_EVENT', 'WORKFLOW_RECORD_CONFIRM_AI', 'WORKFLOW_RECORD_DISCARD_AI'].includes(message?.action)) {
    editRecording(async () => {
      try {
        const stored = await chrome.storage.session.get(RECORDING_KEY);
        const recording = stored[RECORDING_KEY];
        if (!recording) {
          sendResponse({ success: false, error: 'No active recording session.' });
          return;
        }

        if (message.workflowId && recording.workflow.id !== message.workflowId) throw new Error('Recording session changed.');
        const editor = isWorkflowEditor(sender);
        if ((recording.parentWorkflowId || recording.branchWorkflowId) && !editor && !isRecordingTab(recording, sender.tab?.id)) {
          throw new Error('Select elements in the recording tab.');
        }
        const confirm = message.action === 'WORKFLOW_RECORD_CONFIRM_AI';
        if (message.action === 'WORKFLOW_RECORD_DISCARD_AI') {
          if (!editor) throw new Error('Use the workflow recorder to discard an AI draft.');
          if (recording.pendingAiStep) {
            delete recording.pendingAiStep;
            await chrome.storage.session.set({ [RECORDING_KEY]: recording });
          }
          sendResponse({ success: true });
          return;
        }
        if (confirm && !editor) throw new Error('Use Next Action in the workflow recorder.');
        if (recording.parentWorkflowId && (!recording.workflow.trigger || recording.paused || recording.triggerPicker)) {
          throw new Error('Pick a trigger element and start recording first.');
        }
        const steps = confirm
          ? [recording.pendingAiStep || message.step]
          : editor && Array.isArray(message.steps) ? message.steps : [message.step];
        if (!steps.length || steps.some(step => !step)) {
          sendResponse({ success: false, error: 'No step data provided.' });
          return;
        }
        const intercept = message.armClickNavigation === true && !editor && sender.frameId === 0 &&
          steps.at(-1)?.type === 'click';
        if (intercept && (recording.paused || !isRecordingTab(recording, sender.tab?.id))) {
          throw new Error('Select the element on the active recording tab.');
        }
        if (recording.parentWorkflowId && steps.some(step => step.type === 'open_url')) {
          throw new Error('Record the actions to run on the current job page.');
        }

        const DEFAULT_FALLBACK_PDF_BASE64 = 'JVBERi0xLjQKMSAwIG9iago8PAovVHlwZSAvQ2F0YWxvZwovUGFnZXMgMiAwIFIKPj4KZW5kb2JqCjIgMCBvYmoKPDwKL1R5cGUgL1BhZ2VzCi9LaWRzIFszIDAgUl0KL0NvdW50IDEKPj4KZW5kb2JqCjMgMCBvYmoKPDwKL1R5cGUgL1BhZ2UKL1BhcmVudCAyIDAgUgovTWVkaWFCb3ggWzAgMCA2MTIgNzkyXQovQ29udGVudHMgNCAwIFIKPj4KZW5kb2JqCjQgMCBvYmoKPDwKL0xlbmd0aCA0NQo+PgpzdHJlYW0KQlQgL0YxIDEyIFRmIDcyIDcwOCBUZCAoUmVzdW1lIERvY3VtZW50IC0gQXV0b0ZpbGwpIFRqIEVUCmVuZHN0cmVhbQplbmRvYmoKeHJlZgowIDUKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMDE4IDAwMDAwIG4gCjAwMDAwMDAwNjggMDAwMDAgbiAKMDAwMDAwMDEyNSAwMDAwMCBuIAowMDAwMDAwMjE4IDAwMDAwIG4gCnRyYWlsZXIKPDwKL1NpemUgNQovUm9vdCAxIDAgUgo+PgpzdGFydHhyZWYKMzEzCiUlRU9G';

        const {workflowRecorderStepOptions = {}} = await chrome.storage.session.get('workflowRecorderStepOptions');
        const {resumeId: selectedResumeId, ...stepOptions} = workflowRecorderStepOptions;
        const recordedPage = editor && recording.tabId
          ? (await chrome.tabs.get(recording.tabId).catch(() => null))?.url
          : sender.tab?.url;
        if (!confirm && steps.length === 1 && steps[0].type === 'ai_fallback') {
          recording.pendingAiStep = { ...steps[0], ...stepOptions, pageUrl: steps[0].pageUrl || recordedPage };
          await chrome.storage.session.set({ [RECORDING_KEY]: recording });
          sendResponse({ success: true, pending: true, stepCount: recording.workflow.steps.length });
          return;
        }
        if (confirm && steps[0].type !== 'ai_fallback') throw new Error('Next Action requires an AI question and answer step.');
        if (recording.pendingAiStep && !confirm) throw new Error('Use Next Action to save the AI step first.');

        for (const step of steps) {
          Object.assign(step, stepOptions);
          step.id = step.id || crypto.randomUUID();
          if (recordedPage && !step.pageUrl) {
            step.pageUrl = recordedPage;
          }

          if (recording.branchParentId && !recording.branchWorkflowId) {
            step.branchParentId = recording.branchParentId;
            step.color = step.color || '#10b981';
            step.badge = step.badge || 'BRN';
            if (typeof recording.branchSlot === 'number') {
              step.branchSlot = recording.branchSlot++;
            }
            const parentStep = recording.workflow.steps.find(s => s.id === recording.branchParentId);
            if (parentStep && !parentStep.branchStepId) {
              parentStep.onError = 'branch';
              parentStep.branchStepId = step.id;
            }
          }

          // Give step proper color badge for graph canvas
          if (!step.badge) {
            const badges = {
              click: 'CLK',
              fill: 'TYP',
              set_slider: 'SLD',
              select_option: 'SEL',
              checkbox: 'CHK',
              multiple_choice: 'RAD',
              attach_resume: 'FILE',
              file_upload: 'FILE',
              ai_fallback: 'AI',
              loop_start: 'LOOP',
              loop_end: 'LEND',
              stop: 'END',
            };
            step.badge = badges[step.type] || 'ACT';
          }

          if (step.type === 'file_upload' || step.type === 'attach_resume') {
            step.type = 'attach_resume';
            step.resumeId ||= selectedResumeId;
            step.badge = 'FILE';
            step.color = '#f97316';
            if (step.fileName && !step.value) step.value = step.fileName;
            if (step.fileName && (!step.name || step.name === 'Upload resume')) {
              step.name = `Upload resume: ${step.fileName}`;
            }
            if (step.resumeId) {
              recording.workflow.resumeId = step.resumeId;
            }
          }

          // Manage loop stack
          if (step.type === 'loop_start') {
            if (!Array.isArray(recording.loopStack)) recording.loopStack = [];
            const loopSetting = await chrome.storage.session.get('workflowRecorderLoopLimit').catch(() => ({}));
            if (Number.isInteger(loopSetting.workflowRecorderLoopLimit) && loopSetting.workflowRecorderLoopLimit > 0) {
              step.loopCount = Math.min(200, loopSetting.workflowRecorderLoopLimit);
            }
            const loopTabId = editor ? recording.tabId : sender.tab?.id || recording.tabId;
            const tab = loopTabId ? await chrome.tabs.get(loopTabId).catch(() => null) : null;
            const loopId = step.loopId || ('loop_' + Date.now());
            step.loopId = loopId;
            recording.loopStack.push({
              loopId,
              tabId: loopTabId,
              url: tab?.url || step.returnUrl || step.pageUrl || recording.workflow.startUrl,
            });
          }
          if (step.type === 'loop_end') {
            if (!Array.isArray(recording.loopStack)) recording.loopStack = [];
            const frame = recording.loopStack[recording.loopStack.length - 1];
            if (frame) {
              step.loopId = frame.loopId;
            }
          }

          if (step.type === 'click') {
            recording.lastClickAt = Date.now();
          }
          if (sender.tab?.id && !editor) {
            recording.tabId = sender.tab.id;
          }

          step.name ||= `Step ${recording.workflow.steps.length + 1}`;
          recording.workflow.steps.push(step);

          // If loop_end was recorded, restore the list tab and close child tab if applicable
          if (step.type === 'loop_end' && Array.isArray(recording.loopStack) && recording.loopStack.length > 0) {
            const frame = recording.loopStack.pop();
            if (frame) {
              const currentTabId = recording.tabId;
              if (currentTabId && frame.tabId && currentTabId !== frame.tabId) {
                await chrome.tabs.sendMessage(currentTabId, { action: 'WORKFLOW_RECORD_STOP' }).catch(() => { });
                recording.tabId = frame.tabId;
                const listTab = await chrome.tabs.get(frame.tabId).catch(() => null);
                const restoreUrl = listTab?.url !== frame.url ? frame.url : undefined;
                await chrome.tabs.update(frame.tabId, { active: true, ...(restoreUrl ? { url: restoreUrl } : {}) }).catch(() => { });
                await chrome.tabs.remove(currentTabId).catch(() => { });
                await chrome.tabs.sendMessage(frame.tabId, {
                  action: 'WORKFLOW_RECORD_START',
                  manual: true,
                  stepCount: recording.workflow.steps.length,
                  loopDepth: recording.loopStack.length,
                  workflowName: recording.workflow.name,
                  paused: recording.paused === true,
                }).catch(() => { });
              } else if (editor && message.returnToLoopPage && frame.tabId && frame.url) {
                const tab = await chrome.tabs.get(frame.tabId).catch(() => null);
                if (tab && tab.url !== frame.url) await chrome.tabs.update(frame.tabId, { url: frame.url }).catch(() => {});
              }
            }
          }
        }

        if (confirm) delete recording.pendingAiStep;
        await saveRecordingWorkflow(recording);
        let navigation;
        if (!editor && sender.frameId === 0 && sender.tab?.id && /^https?:/i.test(recordedPage || '') &&
            steps.at(-1)?.type === 'click') {
          navigation = await followRecordedClick(recording, sender, recordedPage, intercept);
        }
        if (editor && recording.tabId) {
          chrome.tabs.sendMessage(recording.tabId, {
            action: 'WORKFLOW_RECORD_START',
            manual: true,
            stepCount: recording.workflow.steps.length,
            loopDepth: recording.loopStack?.length || 0,
            workflowName: recording.workflow.name,
            paused: recording.paused === true,
          }).catch(() => {});
          if (confirm) chrome.tabs.sendMessage(recording.tabId, {action:'RECORDER_TAB_MODE_CHANGE',mode:'click'}).catch(() => {});
        }

        sendResponse({ success: true, recorded: true, stepIndex: recording.workflow.steps.length - 1, workflow: recording.workflow, navigation });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    });
    return true;
  }

  // 5. Undo Workflow Step
  if (message?.action === 'WORKFLOW_RECORD_UNDO' || message?.action === 'WORKFLOW_RECORD_DELETE_STEP') {
    editRecording(async () => {
      try {
        const stored = await chrome.storage.session.get(RECORDING_KEY);
        const recording = stored[RECORDING_KEY];
        const undo = message.action === 'WORKFLOW_RECORD_UNDO';
        if (!undo && !(sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL('')))) {
          throw new Error('Delete steps from the workflow recorder.');
        }
        if (!recording || (message.workflowId && recording.workflow.id !== message.workflowId)) {
          throw new Error('Recording session changed.');
        }
        const steps = recording.workflow.steps;
        const index = undo ? steps.length - 1 : steps.findIndex(step => step.id === message.stepId);
        if (index < (recording.parentWorkflowId || recording.branchWorkflowId ? 0 : 1)) {
          sendResponse({ success: false, error: index < 0 ? 'No matching step to undo or delete.' : 'Initial step cannot be undone.' });
          return;
        }

        if (index === steps.length - 1) recordingClickWatches.get(recording.tabId)?.abort();
        const [removed] = steps.splice(index, 1);
        if (undo) delete recording.pendingAiStep;
        for (const step of steps) {
          if (step.branchStepId === removed.id) {
            delete step.branchStepId;
            if (step.onError === 'branch') delete step.onError;
          }
        }
        syncRecordingLoops(recording);

        recording.lastClickAt = undefined;

        // Check if there was a redirected child tab opened during recording
        let activeTabId = recording.tabId;
        const rootTabId = recording.rootTabId || activeTabId;
        if (undo && activeTabId && rootTabId && activeTabId !== rootTabId) {
          console.log('[BYOK] Undo closing redirected child tab:', activeTabId, 'returning to root:', rootTabId);
          const childToClose = activeTabId;
          recording.tabId = rootTabId;
          activeTabId = rootTabId;
          if (Array.isArray(recording.childTabIds)) {
            recording.childTabIds = recording.childTabIds.filter(id => id !== childToClose);
          }
          await chrome.tabs.update(rootTabId, { active: true }).catch(() => { });
          await chrome.tabs.remove(childToClose).catch(() => { });
        } else if (undo && activeTabId) {
          // Check if page navigated or changed URL on the same tab
          const tab = await chrome.tabs.get(activeTabId).catch(() => null);
          const prevStep = recording.workflow.steps[recording.workflow.steps.length - 1];
          const targetUrl = prevStep?.pageUrl || recording.workflow.startUrl;
          const shouldNavigateBack = Boolean(removed.pageUrl && tab?.url && tab.url !== removed.pageUrl) || Boolean(targetUrl && tab?.url && tab.url !== targetUrl);
          if (shouldNavigateBack) {
            try {
              await chrome.tabs.goBack(activeTabId);
            } catch {
              if (targetUrl) {
                await chrome.tabs.update(activeTabId, { url: targetUrl }).catch(() => { });
              }
            }
          }
        }

        await saveRecordingWorkflow(recording);

        // Notify active tab of updated state
        if (activeTabId) {
          chrome.tabs.sendMessage(activeTabId, {
            action: 'WORKFLOW_RECORD_START',
            manual: true,
            stepCount: recording.workflow.steps.length,
            loopDepth: recording.loopStack.length,
            workflowName: recording.workflow.name,
            paused: recording.paused === true,
          }).catch(() => { });
        }

        sendResponse({
          success: true,
          undone: undo,
          workflow: recording.workflow,
          removedStep: removed?.name || 'Step',
          stepCount: recording.workflow.steps.length,
          loopDepth: recording.loopStack.length,
        });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    });
    return true;
  }

  // 6. Finish / Cancel Workflow Recording
  if (message?.action === 'WORKFLOW_RECORD_STOP' || message?.action === 'WORKFLOW_RECORD_CANCEL') {
    editRecording(async () => {
      try {
        const isCancel = message.action === 'WORKFLOW_RECORD_CANCEL' || message.save === false || message.cancel === true;
        const stored = await chrome.storage.session.get(RECORDING_KEY);
        const recording = stored[RECORDING_KEY];
        if (!recording) {
          sendResponse({ success: true, saved: false });
          return;
        }

        if (message.workflowId && message.workflowId !== recording.workflow.id) throw new Error('Recording session changed.');
        if ((recording.parentWorkflowId || recording.branchWorkflowId) && !isWorkflowEditor(sender) && !isRecordingTab(recording, sender.tab?.id)) {
          throw new Error('This tab is not part of the recording.');
        }
        if (!isCancel && recording.pendingAiStep) throw new Error('Click Next Action to save the pending AI step.');
        if (isWorkflowEditor(sender) && typeof message.name === 'string' && message.name.trim()) {
          recording.workflow.name = message.name.trim();
        }
        if (isCancel) {
          await discardRecordingWorkflow(recording);
          await stopRecordingSession(recording, message.returnToStudio === true && isWorkflowEditor(sender));
          sendResponse({ success: true, saved: false, cancelled: true });
          return;
        }
        if (recording.parentWorkflowId) {
          await saveSubWorkflow(recording);
          await stopRecordingSession(recording, message.returnToStudio === true && isWorkflowEditor(sender));
          sendResponse({ success: true, saved: true, workflow: recording.workflow });
          return;
        }
        if (recording.branchWorkflowId) {
          await saveRecordedBranch(recording);
          await stopRecordingSession(recording, message.returnToStudio === true && isWorkflowEditor(sender));
          sendResponse({ success: true, saved: true, workflow: recording.workflow });
          return;
        }

        recording.workflow.updatedAt = Date.now();
        const wfStored = await chrome.storage.local.get(WORKFLOWS_KEY);
        let list = Array.isArray(wfStored[WORKFLOWS_KEY]) ? wfStored[WORKFLOWS_KEY] : [];
        if (!recording.workflow.name || recording.workflow.name.trim().toLowerCase() === 'recorded workflow') {
          recording.workflow.name = getNextDefaultWorkflowName(list.filter(w => w.id !== recording.workflow.id));
        }
        list = list.filter(w => w.id !== recording.workflow.id);
        list.unshift(recording.workflow);
        await chrome.storage.local.set({ [WORKFLOWS_KEY]: list });
        await stopRecordingSession(recording, message.returnToStudio === true && isWorkflowEditor(sender));

        sendResponse({ success: true, saved: true, workflow: recording.workflow });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    });
    return true;
  }

  // 7. Fullscreen Toggle -> Open Dedicated Recorder Tab
  if (message?.action === 'OPEN_RECORDER_TAB') {
    chrome.tabs.create({ url: chrome.runtime.getURL('recorder.html') });
    sendResponse({ success: true });
    return true;
  }

  // 8. Custom Answers for Autofill
  if (message?.action === 'GET_AUTOFILL_ANSWERS') {
    (async () => {
      try {
        const data = await chrome.storage.local.get(['customAnswers', 'userProfile']);
        const answers = data.customAnswers || [];
        sendResponse({
          success: true,
          customAnswers: answers.map(a => ({ fieldSignature: a.question, value: a.answer, isSecret: false })),
          matchableAnswers: answers.map(a => ({ label: a.question, value: a.answer })),
        });
      } catch (e) {
        sendResponse({ success: true, customAnswers: [], matchableAnswers: [] });
      }
    })();
    return true;
  }

  // 9. Cross-Tab Element Picker Mode
  if (message?.action === 'START_CROSS_TAB_PICKER') {
    (async () => {
      try {
        const activeTabs = await chrome.tabs.query({ active: true, currentWindow: true });
        const allTabs = await chrome.tabs.query({ currentWindow: true });
        const targetTab = allTabs.find(t => t.id !== activeTabs[0]?.id && /^https?:/i.test(t.url || '')) || activeTabs[0];
        if (!targetTab?.id) {
          sendResponse({ success: false, error: 'No website tab available to pick from.' });
          return;
        }

        try {
          await chrome.tabs.sendMessage(targetTab.id, { action: 'ENTER_PICKER_MODE' });
        } catch {
          await chrome.scripting.executeScript({ target: { tabId: targetTab.id }, files: ['content.js'] });
          await chrome.tabs.sendMessage(targetTab.id, { action: 'ENTER_PICKER_MODE' });
        }

        sendResponse({ success: true, targetTabId: targetTab.id, targetTitle: targetTab.title });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (message?.action === 'CANCEL_PICKER') {
    if (message.targetTabId) {
      chrome.tabs.sendMessage(message.targetTabId, { action: 'EXIT_PICKER_MODE' }).catch(() => { });
    }
    sendResponse({ success: true });
    return true;
  }

  if (message?.pickerId && ['PICKER_RESULT', 'PICKER_CANCELLED'].includes(message.action)) {
    editRecording(async () => {
      const recording = await getSessionRecording();
      const picker = recording?.triggerPicker;
      if (picker?.id !== message.pickerId || picker.tabId !== sender.tab?.id || sender.frameId !== 0) {
        throw new Error('This trigger picker is no longer active.');
      }
      if (message.action === 'PICKER_RESULT') {
        const selector = String(message.selector || '').trim();
        if (!selector) throw new Error('Select a trigger element.');
        recording.workflow.trigger = {
          selector,
          origin: new URL(subWorkflowRecordingUrl(sender.url)).origin,
          label: String(message.text || '').slice(0, 100),
        };
        recording.paused = false;
      }
      delete recording.triggerPicker;
      await saveRecordingWorkflow(recording);
      await chrome.tabs.sendMessage(picker.tabId, { action: 'RECORDER_STATE_UPDATE', paused: recording.paused }).catch(() => {});
      sendResponse({ success: true });
    }).catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message?.action === 'PICKER_RESULT') {
    chrome.runtime.sendMessage({ action: 'PICKER_RESULT_FORWARD', ...message }).catch(() => { });
    sendResponse({ success: true });
    return true;
  }

  if (message?.action === 'PICKER_CANCELLED') {
    chrome.runtime.sendMessage({ action: 'PICKER_CANCELLED_FORWARD' }).catch(() => { });
    sendResponse({ success: true });
    return true;
  }

  if (message?.type === 'AUTOFILL_WORKFLOW_STEP_SKIP' || message?.action === 'WORKFLOW_SET_STEP_SKIPPED') {
    editRecording(async () => {
      if (!isWorkflowEditor(sender)) throw new Error('Change workflow steps in the extension.');
      const { [WORKFLOWS_KEY]: workflows = [] } = await chrome.storage.local.get(WORKFLOWS_KEY);
      const workflow = workflows.find(item => item.id === message.workflowId);
      const index = message.stepId == null ? message.index : workflow?.steps?.findIndex(step => step.id === message.stepId);
      const step = workflow?.steps?.[index];
      if (!step) throw new Error('The step was not found.');
      step.disabled = message.skipped === true;
      await chrome.storage.local.set({ [WORKFLOWS_KEY]: workflows });

      const recording = await getSessionRecording();
      const recordedSteps = recording?.workflow?.id === workflow.id ? recording.workflow.steps : [];
      const recordedStep = step.id == null ? recordedSteps[index] : recordedSteps.find(item => item.id === step.id);
      if (recordedStep) {
        recordedStep.disabled = step.disabled;
        await setSessionRecording(recording);
      }
      sendResponse({ success: true, skipped: step.disabled });
    }).catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message?.action === 'WORKFLOW_SET_VISIT' || message?.action === 'WORKFLOW_SET_VISIT_ACTIVE') {
    editRecording(async () => {
      if (!isWorkflowEditor(sender)) throw new Error('Change visit settings in the extension.');
      const { [WORKFLOWS_KEY]: workflows = [] } = await chrome.storage.local.get(WORKFLOWS_KEY);
      const workflow = workflows.find(item => item.id === message.workflowId);
      if (!workflow) throw new Error('Workflow was not found.');
      const runSwitch = message.action === 'WORKFLOW_SET_VISIT_ACTIVE';
      const enabled = runSwitch ? workflow.visit?.enabled === true : message.enabled === true;
      if (runSwitch && !enabled) throw new Error('Enable Run on site visit in Workflow Studio first.');
      if (enabled && (!runSwitch || message.active === true) && !visitEntryStep(workflow)) throw new Error('Record an opening page action with a target before enabling visits.');
      const pathPrefix = !enabled && message.pathPrefix === undefined && workflow.visit
        ? workflow.visit.pathPrefix : workflowVisitScope(workflow, message.pathPrefix).pathPrefix;
      workflow.visit = { ...workflow.visit, enabled, pathPrefix,
        active: runSwitch ? message.active === true : workflow.visit?.active !== false,
        ...(!runSwitch && typeof message.repeat === 'boolean' ? { repeat: message.repeat } : {}),
      };
      if (!runSwitch && typeof message.logoUrl === 'string') {
        const logoUrl = message.logoUrl.trim();
        if (logoUrl) workflowLogoUrl({ ...workflow, logoUrl });
        workflow.logoUrl = logoUrl;
      }
      if (runSwitch && workflow.visit.active) {
        const all = await chrome.storage.session.get(null);
        const updates = {};
        for (const [key, ledger] of Object.entries(all)) {
          if (key.startsWith('workflowVisit:') && Array.isArray(ledger?.workflows))
            updates[key] = { ...ledger, workflows: ledger.workflows.filter(id => id !== workflow.id) };
        }
        if (Object.keys(updates).length) await chrome.storage.session.set(updates);
      }
      await chrome.storage.local.set({ [WORKFLOWS_KEY]: workflows });
      if (!isWorkflowVisitActive(workflow)) {
        const { workflowRunState } = await chrome.storage.local.get('workflowRunState');
        if (workflowRunState?.workflowId === workflow.id && workflowRunState.visit && workflowRunState.status === 'running')
          workflowCancellationGeneration++;
      }
      const recording = await getSessionRecording();
      if (recording?.workflow?.id === workflow.id) {
        recording.workflow.visit = workflow.visit;
        await chrome.storage.session.set({ [RECORDING_KEY]: recording });
      }
      sendResponse({ success: true, workflow });
    }).catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  // 10. Run Workflow Execution Engine
  if (message?.action === 'WORKFLOW_RUN') {
    if (currentBatchController || standaloneWorkflowRunning) {
      sendResponse({success:false,error:'A workflow is already running.'});
      return true;
    }
    standaloneWorkflowRunning = true;
    (async () => {
      let launched = false;
      try {
        const { workflowId, workflow: passedWf, stopAfterIndex, variables, tabId: requestedTabId, keepTabOpen } = message;
        let wf = passedWf;
        if (!wf && workflowId) {
          const stored = await chrome.storage.local.get(WORKFLOWS_KEY);
          const list = Array.isArray(stored[WORKFLOWS_KEY]) ? stored[WORKFLOWS_KEY] : [];
          wf = list.find(w => w.id === workflowId);
        }
        if (!wf) {
          sendResponse({ success: false, error: 'Workflow was not found.' });
          return;
        }

        const rawUrl = wf.startUrl || (wf.steps && wf.steps[0] ? (wf.steps[0].value || wf.steps[0].target) : '') || 'https://www.naukri.com/';
        const targetUrl = normalizeUrl(rawUrl);

        let targetTabId = null;
        if (typeof requestedTabId === 'number') {
          const validReq = await getValidTab(requestedTabId);
          if (validReq?.id) {
            targetTabId = validReq.id;
          }
        }

        const skipOpeningPage = wf.steps?.[0]?.type === 'open_url' && wf.steps[0].disabled;
        if (!targetTabId && skipOpeningPage) {
          const firstAction = wf.steps.find(step => step && !step.disabled);
          if (firstAction?.type === 'open_url') {
            targetTabId = (await chrome.tabs.create({ url: 'about:blank', active: true })).id;
          } else {
            const scope = { origin: new URL(targetUrl).origin, pathPrefix: '/' };
            const windowId = sender.tab?.windowId;
            const tabs = await chrome.tabs.query(windowId == null ? { currentWindow: true } : { windowId });
            targetTabId = tabs.filter(tab => matchesWorkflowVisit(scope, tab.url) && !isAllCareerPageTab(tab))
              .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0]?.id;
          }
          if (!targetTabId) throw new Error('Open the workflow’s site in this window to run it with Step 1 skipped.');
        }

        if (!targetTabId) {
          // Open target website tab cleanly WITHOUT opening AI chat sidebar
          const newTab = await chrome.tabs.create({ url: targetUrl, active: true }).catch(() => null);
          if (newTab?.id) {
            targetTabId = newTab.id;
          }
        }

        if (!targetTabId) {
          targetTabId = await ensureActiveTab(null, targetUrl).catch(() => null);
        }

        if (!targetTabId) {
          sendResponse({ success: false, error: 'Failed to find or create browser tab.' });
          return;
        }

        launched = true;
        executeWorkflowRun(wf, targetTabId, stopAfterIndex, variables, keepTabOpen).catch(err => {
          const isAi = /omniroute|api key|ai health|ai not working|127\.0\.0\.1:20128/i.test(err?.message || '');
          if (isAi) {
            console.warn('[BYOK] executeWorkflowRun AI notice:', err?.message || String(err));
          } else {
            console.error('[BYOK] executeWorkflowRun error:', err);
          }
        }).finally(() => { standaloneWorkflowRunning = false; });

        sendResponse({ success: true, started: true, tabId: targetTabId, workflowId: wf.id });
      } catch (err) {
        sendResponse({ success: false, error: err instanceof Error ? err.message : String(err) });
      } finally {
        if (!launched) standaloneWorkflowRunning = false;
      }
    })();
    return true;
  }

  // 11. Workflow Run Status
  if (message?.action === 'WORKFLOW_STATUS') {
    (async () => {
      try {
        const stored = await chrome.storage.local.get('workflowRunState');
        sendResponse({ success: true, state: stored.workflowRunState || null });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  // 12. Delete All Workflows
  if (message?.action === 'WORKFLOW_DELETE_ALL') {
    (async () => {
      try {
        await chrome.storage.local.set({ [WORKFLOWS_KEY]: [] });
        sendResponse({ success: true });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  // 13. Delete Single Workflow
  if (message?.action === 'WORKFLOW_DELETE') {
    (async () => {
      try {
        const stored = await chrome.storage.local.get(WORKFLOWS_KEY);
        let list = Array.isArray(stored[WORKFLOWS_KEY]) ? stored[WORKFLOWS_KEY] : [];
        list = list.filter(w => w.id !== message.workflowId);
        await chrome.storage.local.set({ [WORKFLOWS_KEY]: list });
        sendResponse({ success: true });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  // 14. Start Batch Auto Apply Across Jobs
  if (message?.action === 'START_BATCH_APPLY') {
    (async () => {
      try {
        if (sender?.frameId !== 0 || !isAllCareerDashboard(sender.url)) {
          sendResponse({success:false,error:'Start Auto Apply from the All Career dashboard.'});
          return;
        }
        const jobs = Array.isArray(message.jobs) ? message.jobs.slice(0,30) : [];
        const mainTabId = sender?.tab?.id || null;
        const matchSource = message.matchSource === true || isAllCareerAllJobs(sender.tab?.url ?? sender.url);
        const res = await startBatchAutoApply(jobs, mainTabId, matchSource);
        sendResponse(res);
      } catch (err) {
        sendResponse({ success: false, error: err instanceof Error ? err.message : String(err) });
      }
    })();
    return true;
  }

  // 15. Stop Batch Auto Apply & All Workflows
  if (message?.action === 'STOP_BATCH_APPLY' || message?.action === 'WORKFLOW_RUN_STOP' || message?.action === 'STOP_WORKFLOW_RUN') {
    if (isAllCareerDashboard(sender?.url) && currentBatchController?.mainTabId !== sender.tab?.id) {
      sendResponse({success:true,stopped:false});
      return true;
    }
    workflowCancellationGeneration++;
    (async () => {
      try {
        const stored = await chrome.storage.local.get('workflowRunState');
        if (stored?.workflowRunState) {
          stored.workflowRunState.status = 'cancelled';
          stored.workflowRunState.error = 'Process stopped by user.';
          await chrome.storage.local.set({ workflowRunState: stored.workflowRunState });
        }
      } catch (_) { }
      const res = stopBatchAutoApply('Process stopped by user.', true);
      sendResponse(res);
    })();
    return true;
  }

  // 15b. Skip Current Job in Batch Auto Apply
  if (message?.action === 'SKIP_CURRENT_JOB' || message?.action === 'SKIP_THIS_JOB') {
    (async () => {
      console.log('[BYOK] User requested SKIP_CURRENT_JOB.');
      if (currentBatchController) {
        currentBatchController.skipRequested = true;
        if (currentBatchController.currentJobTabId) {
          const tabToClose = currentBatchController.currentJobTabId;
          currentBatchController.currentJobTabId = null;
          chrome.tabs.remove(tabToClose).catch(() => { });
        }
      }
      try {
        const stored = await chrome.storage.local.get('workflowRunState');
        if (stored?.workflowRunState) {
          stored.workflowRunState.status = 'skipped';
          stored.workflowRunState.error = 'Job skipped by user.';
          await chrome.storage.local.set({ workflowRunState: stored.workflowRunState });
        }
      } catch (_) { }
      sendResponse({ success: true, skipped: true });
    })();
    return true;
  }

  // 16. Get Batch Status
  if (message?.action === 'GET_BATCH_STATUS') {
    sendResponse({ success: true, status: currentBatchController || { running: false } });
    return true;
  }

  // 17. Get Application History
  if (message?.action === 'GET_APPLY_HISTORY') {
    (async () => {
      try {
        const store = await chrome.storage.local.get('allCareerApplyHistory');
        sendResponse({ success: true, history: store.allCareerApplyHistory || [] });
      } catch (err) {
        sendResponse({ success: false, error: err instanceof Error ? err.message : String(err) });
      }
    })();
    return true;
  }

  // 18. Clear Application History
  if (message?.action === 'CLEAR_APPLY_HISTORY') {
    (async () => {
      try {
        await chrome.storage.local.set({ allCareerApplyHistory: [] });
        sendResponse({ success: true });
      } catch (err) {
        sendResponse({ success: false, error: err instanceof Error ? err.message : String(err) });
      }
    })();
    return true;
  }

  // 19. Open Extension Settings / Options Page
  if (message?.action === 'OPEN_OPTIONS_PAGE' || message?.action === 'OPEN_SETTINGS') {
    if (chrome.runtime.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    } else {
      chrome.tabs.create({ url: chrome.runtime.getURL('options.html') });
    }
    sendResponse({ success: true });
    return true;
  }

  // 20b. Evaluate Page State via AI / Fast Regex
  if (message?.action === 'PAGE_EVALUATE') {
    (async () => {
      try {
        const text = String(message.pageText || '').slice(0, 3000);
        if (/already\s*applied|you\s*(have\s*)?already\s*applied|applied\s*\d+\s*(days?|hours?|months?|weeks?|mins?|minutes?)\s*ago|applied\s*on\s*[a-z0-9, ]+|you\s*applied\s*(on|to|for)?/i.test(text)) {
          sendResponse({ success: true, decision: 'fully job applied', reason: 'Detected already applied on page' });
          return;
        }
        if (/thank\s*you\s*for\s*(submitting|applying)|application\s*(has\s*been\s*)?(submitted|received)|submitted\s*successfully/i.test(text)) {
          sendResponse({ success: true, decision: 'fully job applied', reason: 'Detected confirmation text on page' });
          return;
        }
        if (/this\s*job\s*(is\s*)?(no\s*longer\s*available|expired|closed)|no\s*longer\s*accepting\s*applications/i.test(text)) {
          sendResponse({ success: true, decision: 'not job application', reason: 'Job posting is expired or closed' });
          return;
        }

        const aiCheck = await verifyActiveAIWorking();
        if (aiCheck.ok) {
          const configRes = await chrome.storage.local.get(null);
          const prompt = `Analyze this page text from a job application website:
"${text}"
Determine if the application is:
1. "fully job applied" (candidate already applied or application completed)
2. "not job application" (posting is closed, expired, login wall, or not a job)
3. "continue monitoring" (application form or buttons are still in progress)
Respond strictly with JSON: { "decision": "fully job applied" | "not job application" | "continue monitoring", "reason": "brief explanation" }`;
          const resp = await callActiveAIModel(configRes, 'You evaluate job application web pages.', [{ role: 'user', content: prompt }]);
          const jsonMatch = resp.match(/```(?:json)?\s*([\s\S]*?)\s*```/) || resp.match(/\{[\s\S]*?\}/);
          if (jsonMatch) {
            const parsed = JSON.parse((jsonMatch[1] || jsonMatch[0]).trim());
            sendResponse({ success: true, decision: parsed.decision || 'continue monitoring', reason: parsed.reason || '' });
            return;
          }
        }
        sendResponse({ success: true, decision: 'continue monitoring', reason: 'Deterministic checks passed' });
      } catch (err) {
        sendResponse({ success: false, error: err.message, decision: 'continue monitoring' });
      }
    })();
    return true;
  }

  // 20. Reload Extension Service Worker
  if (message?.action === 'RELOAD_EXTENSION') {
    sendResponse({ success: true });
    setTimeout(() => {
      try { chrome.runtime.reload(); } catch (_) { }
    }, 150);
    return true;
  }
});

// Automatically track child tabs opened from the recorded tab (e.g. redirect links or job cards opened in new tab)
chrome.tabs.onCreated.addListener((newTab) => editRecording(async () => {
  try {
    if (!newTab?.id) return;
    if ((newTab.pendingUrl || newTab.url || '').startsWith('chrome-extension://')) return;

    const stored = await chrome.storage.session.get(RECORDING_KEY);
    const recording = stored[RECORDING_KEY];
    if (!recording) return;

    if (recordingClickWatches.has(newTab.openerTabId)) return;
    const isChild = isRecordingTab(recording, newTab.openerTabId);

    if (isChild) {
      console.log('[BYOK] Recording tracking new child tab:', newTab.id, 'from opener:', newTab.openerTabId);
      recording.tabId = newTab.id;
      if (!Array.isArray(recording.childTabIds)) recording.childTabIds = [];
      if (!recording.childTabIds.includes(newTab.id)) recording.childTabIds.push(newTab.id);
      await chrome.storage.session.set({ [RECORDING_KEY]: recording });

      // Configure recorder side panel for the new child tab!
      try {
        if (recording.panelWindowId == null && chrome.sidePanel && typeof chrome.sidePanel.setOptions === 'function') {
          await chrome.sidePanel.setOptions({
            tabId: newTab.id,
            path: `recorder.html?tabId=${newTab.id}&wf=${recording.workflow.id}`,
            enabled: true,
          });
        }
      } catch (_) { }
    }
  } catch (e) { }
}));

// Re-arm recording and side panel when recorded tabs update or navigate (redirect links in same or child tabs)
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete') return;
  return editRecording(async () => {
    const { [RECORDING_KEY]: recording } = await chrome.storage.session.get(RECORDING_KEY);
    if (!recording || !isRecordingTab(recording, tabId) || !/^https?:/i.test(tab.url || '')) return;
    if (recording.panelWindowId == null && chrome.sidePanel?.setOptions) {
      await chrome.sidePanel.setOptions({
        tabId,
        path: `recorder.html?tabId=${tabId}&wf=${recording.workflow.id}`,
        enabled: true,
      }).catch(() => {});
    }
    const startMsg = { action: 'WORKFLOW_RECORD_START', ...recordingPageState(recording) };
    await chrome.tabs.sendMessage(tabId, startMsg).catch(() => {});
  });
});

// Automatically stop and clean up recording when the target tab or creator tab is closed
chrome.tabs.onRemoved.addListener((closedTabId) => editRecording(async () => {
  try {
    recordingClickWatches.get(closedTabId)?.abort();
    // Stop batch auto apply immediately ONLY if the main All Career portal tab is closed
    if (currentBatchController && currentBatchController.running && currentBatchController.mainTabId === closedTabId) {
      console.log('[BYOK] Main All Career tab was closed. Terminating batch auto apply immediately.');
      stopBatchAutoApply('Main All Career tab was closed.');
      return;
    }

    // If an individual job tab was closed, just clear the reference so batch can proceed to the next job
    if (currentBatchController && currentBatchController.currentJobTabId === closedTabId) {
      console.log(`[BYOK] Job tab ${closedTabId} was closed. Batch auto apply will continue with next job.`);
      currentBatchController.currentJobTabId = null;
    }

    const stored = await chrome.storage.session.get(RECORDING_KEY);
    const recording = stored[RECORDING_KEY];
    if (!recording) return;

    if (recording.creatorTabId === closedTabId) {
      console.log('[BYOK] Creator tab closed. Stopping workflow recording.');
      await stopRecordingSession(recording);
      return;
    }

    if (Array.isArray(recording.childTabIds) && recording.childTabIds.includes(closedTabId)) {
      recording.childTabIds = recording.childTabIds.filter(id => id !== closedTabId);
      if (recording.tabId === closedTabId) {
        recording.tabId = recording.rootTabId;
      }
      await chrome.storage.session.set({ [RECORDING_KEY]: recording });
      return;
    }

    if (recording.tabId === closedTabId || recording.rootTabId === closedTabId) {
      const rootOpen = recording.rootTabId && recording.rootTabId !== closedTabId ? await chrome.tabs.get(recording.rootTabId).catch(() => null) : null;
      const childOpen = recording.childTabIds?.find(id => id !== closedTabId);
      if (rootOpen) {
        recording.tabId = recording.rootTabId;
        await chrome.storage.session.set({ [RECORDING_KEY]: recording });
        return;
      }
      if (childOpen) {
        recording.tabId = childOpen;
        await chrome.storage.session.set({ [RECORDING_KEY]: recording });
        return;
      }

      console.log('[BYOK] All recorded tabs closed. Stopping workflow recording.');
      await stopRecordingSession(recording);
    }
  } catch (e) { }
}));

// ─── Workflow Runner Helpers ──────────────────────────────────────────────────

function normalizeUrl(input) {
  let u = (input || '').trim();
  if (!u) return 'https://www.naukri.com/';
  if (u.startsWith('http://') || u.startsWith('https://')) return u;
  if (!u.includes('.')) return `https://www.google.com/search?q=${encodeURIComponent(u)}`;
  return 'https://' + u;
}

async function getValidTab(tabId) {
  if (!tabId || typeof tabId !== 'number') return null;
  try {
    const tab = await chrome.tabs.get(tabId);
    return tab?.id ? tab : null;
  } catch {
    return null;
  }
}

function isAllCareerPageTab(t) {
  if (!t) return false;
  if (currentBatchController && currentBatchController.mainTabId && t.id === currentBatchController.mainTabId) return true;
  if (isAllCareerDashboard(t.url)) return true;
  const normUrl = String(t.url || '').toLowerCase();
  const normTitle = String(t.title || '').toLowerCase();
  return normUrl.includes('all_jobs') ||
    normUrl.includes('big_company_jobs') ||
    normUrl.includes('allcareer') ||
    normUrl.includes('all_career') ||
    normUrl.includes('career_explorer') ||
    normTitle.includes('all career') ||
    normTitle.includes('career portal');
}

async function checkJobPageStatus(tabId) {
  if (!tabId) return { status: 'open' };
  try {
    const res = await chrome.tabs.sendMessage(tabId, { action: 'CHECK_JOB_PAGE_STATUS' });
    if (res && res.status) {
      return res;
    }
  } catch (_) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
          const appliedRegex = /\b(already\s*applied|you\s*(have\s*)?already\s*applied|applied\s*\d+\s*(days?|hours?|months?|weeks?|mins?|minutes?)\s*ago|applied\s*on\s*[a-z0-9, ]+|you\s*applied\s*(on|to|for)?|application\s*(has\s*been\s*)?(already\s*)?submitted|already\s*submitted\s*(an?\s*)?application)\b/i;
          const closedRegex = /\b(this\s*job\s*(is\s*)?(no\s*longer\s*available|expired|closed)|no\s*longer\s*accepting\s*applications|job\s*(posting\s*)?(has\s*been\s*)?(closed|expired|removed)|applications\s*(are\s*)?closed)\b/i;
          const bodyText = (document.body.innerText || document.body.textContent || '').slice(0, 10000);
          const alreadyAppliedEl = document.querySelector(
            '#already-applied, span#already-applied, [id*="already-applied"], .styles_already-applied__4KDhw, [class*="styles_already-applied"], .already-applied, span.already-applied, [class*="already-applied"], [class*="alreadyApplied"], [class*="AlreadyApplied"], [data-testid="applied-badge"], .ia-AppliedBadge, [class*="applied-badge"], [class*="applied-status"]'
          );
          if (alreadyAppliedEl) {
            return { status: 'already_applied', reason: `Detected already applied badge (${(alreadyAppliedEl.innerText || alreadyAppliedEl.textContent || 'Applied').trim()})` };
          }
          const buttonsAndSpans = document.querySelectorAll('button, span, div, a');
          for (let i = 0; i < Math.min(buttonsAndSpans.length, 250); i++) {
            const el = buttonsAndSpans[i];
            const txt = (el.innerText || el.textContent || '').trim().toLowerCase();
            if (txt === 'applied' || txt === 'already applied' || txt === 'applied!') {
              const rect = el.getBoundingClientRect();
              if (rect.width > 0 && rect.height > 0) {
                return { status: 'already_applied', reason: `Detected badge with text "${(el.innerText || 'Applied').trim()}"` };
              }
            }
          }
          if (appliedRegex.test(bodyText)) {
            return { status: 'already_applied', reason: 'Detected already applied text on page' };
          }
          if (closedRegex.test(bodyText) || document.querySelector('[class*="job-expired"], [class*="job-closed"], .expired-tag, .closed-tag, [data-testid="job-expired"]')) {
            return { status: 'closed', reason: 'Detected job is closed/expired' };
          }
          return { status: 'open' };
        },
      });
      if (results && results[0] && results[0].result) {
        return results[0].result;
      }
    } catch (_) { }
  }
  return { status: 'open' };
}

async function ensureActiveTab(currentTabId, fallbackUrl, runState = null) {
  // If batch auto apply is cancelled or stopped, abort immediately
  if (currentBatchController && (currentBatchController.cancelled || !currentBatchController.running)) {
    throw new Error('Workflow execution cancelled or stopped by user.');
  }

  // 1. Check if the current tab is still valid and alive
  const existing = await getValidTab(currentTabId);
  if (runState?.previewTabId != null) {
    if (existing?.id !== runState.previewTabId) throw new Error('The branch recording tab was closed or changed.');
    return existing.id;
  }
  if (runState?.visit) {
    if (!isVisitRunTab(existing, runState.visit)) throw new Error('The visited workflow page is no longer available.');
    return existing.id;
  }
  if (existing?.id) {
    if (isAllCareerPageTab(existing)) {
      throw new Error('Cannot execute job application workflow on the main All Career page.');
    }
    return existing.id;
  }

  // If in batch auto apply and the tab closed, the user closed the job tab - abort this job cleanly
  if (currentBatchController && currentBatchController.running) {
    console.warn(`[BYOK] Job tab ${currentTabId} was closed. Ending workflow for this job without touching other tabs.`);
    throw new Error('Job application tab was closed by user.');
  }
  if (runState?.subWorkflow) throw new Error('The tab for this sub-workflow is no longer open.');

  console.warn(`[BYOK] Tab ${currentTabId} is not available. Searching for replacement tab...`);

  // 2. Look for an active web tab in the current window (EXCLUDING All Career tab)
  try {
    const activeTabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const validActive = activeTabs.find(t => t.id && t.url && /^https?:/i.test(t.url) && !t.url.startsWith('chrome-extension://') && !isAllCareerPageTab(t));
    if (validActive?.id) {
      if (runState) {
        runState.tabId = validActive.id;
        runState.logs.push(`[BYOK] Tab ${currentTabId} was unavailable. Resumed on active tab ${validActive.id} (${validActive.url || ''})`);
        await chrome.storage.local.set({ workflowRunState: runState }).catch(() => { });
      }
      return validActive.id;
    }
  } catch (_) { }

  // 3. Search for ANY web tab currently open (EXCLUDING All Career tab)
  try {
    const allTabs = await chrome.tabs.query({});
    const validWeb = allTabs.find(t => t.id && t.url && /^https?:/i.test(t.url) && !t.url.startsWith('chrome-extension://') && !isAllCareerPageTab(t));
    if (validWeb?.id) {
      await chrome.tabs.update(validWeb.id, { active: true }).catch(() => { });
      if (runState) {
        runState.tabId = validWeb.id;
        runState.logs.push(`[BYOK] Tab ${currentTabId} was unavailable. Switched to open tab ${validWeb.id} (${validWeb.url || ''})`);
        await chrome.storage.local.set({ workflowRunState: runState }).catch(() => { });
      }
      return validWeb.id;
    }
  } catch (_) { }

  // 4. If no living external web tab exists, create a new one
  const targetUrl = normalizeUrl(fallbackUrl || 'https://www.naukri.com/');
  const newTab = await chrome.tabs.create({ url: targetUrl, active: true }).catch(() => null);
  if (newTab?.id) {
    await waitForTabReady(newTab.id);
    if (runState) {
      runState.tabId = newTab.id;
      runState.logs.push(`[BYOK] Tab ${currentTabId} was unavailable. Created replacement tab ${newTab.id} (${targetUrl})`);
      await chrome.storage.local.set({ workflowRunState: runState }).catch(() => { });
    }
    return newTab.id;
  }

  throw new Error(`Unable to find or create a valid browser tab for workflow execution.`);
}

async function waitForTabReady(tabId, timeoutMs = 35000, settleMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  let isComplete = false;
  while (Date.now() < deadline) {
    if (currentBatchController && (currentBatchController.cancelled || !currentBatchController.running)) {
      return null;
    }
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab?.status === 'complete') {
        isComplete = true;
        break;
      }
    } catch {
      return null;
    }
    await new Promise(r => setTimeout(r, 250));
  }
  if (isComplete && settleMs > 0) {
    // Settle delay for SPA frameworks (Naukri, Workday, Indeed) to render initial DOM
    await new Promise(r => setTimeout(r, settleMs));
  }
  return isComplete ? await chrome.tabs.get(tabId).catch(() => null) : null;
}

function isNaukriJobClick(step) {
  if (!step || step.type !== 'click' || !step.target) return false;
  const target = step.target;
  const descriptor = `${target.collectionSelector ?? ''} ${target.relativeSelector ?? ''} ${target.selector ?? ''} ${(target.selectors ?? []).join(' ')} ${step.name || ''}`.toLowerCase();
  return /cust-job-tuple|srp-jobtuple|jobtuple|\/job-listings-|a\.title/.test(descriptor);
}

// ─── AI Model Calling & Sequential AI Loop Execution ─────────────────────────

async function callOmniRouteAPI(apiKey, baseUrl, model, systemPrompt, messages) {
  let activeBaseUrl = (baseUrl || 'http://127.0.0.1:20128/v1').trim();
  let endpoint = `${activeBaseUrl.replace(/\/+$/, '')}/chat/completions`;

  const formattedMessages = [
    { role: 'system', content: systemPrompt },
    ...messages.map(m => ({ role: m.role, content: m.content })),
  ];

  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

  const body = JSON.stringify({
    model: model || 'antigravity/gemini-3.6-flash-high',
    messages: formattedMessages,
    temperature: 0.2,
    max_tokens: 1500,
    stream: false,
  });

  let response;
  try {
    response = await fetch(endpoint, { method: 'POST', headers, body });
  } catch (err) {
    if (activeBaseUrl.includes('localhost')) {
      endpoint = `${activeBaseUrl.replace('localhost', '127.0.0.1').replace(/\/+$/, '')}/chat/completions`;
      response = await fetch(endpoint, { method: 'POST', headers, body });
    } else if (activeBaseUrl.includes('127.0.0.1')) {
      endpoint = `${activeBaseUrl.replace('127.0.0.1', 'localhost').replace(/\/+$/, '')}/chat/completions`;
      response = await fetch(endpoint, { method: 'POST', headers, body });
    } else {
      throw err;
    }
  }

  if (!response.ok) throw new Error(`OmniRoute Error (${response.status}): ${await response.text()}`);
  const rawText = await response.text();
  try {
    const data = JSON.parse(rawText);
    return data.choices?.[0]?.message?.content || rawText;
  } catch (e) {
    if (rawText.includes('data:')) {
      const chunks = [];
      const lines = rawText.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('data:') && !trimmed.includes('[DONE]')) {
          try {
            const parsed = JSON.parse(trimmed.replace(/^data:\s*/, ''));
            const delta = parsed.choices?.[0]?.delta?.content || parsed.choices?.[0]?.message?.content;
            if (delta) chunks.push(delta);
          } catch (_) { }
        }
      }
      if (chunks.length > 0) return chunks.join('');
    }
    return rawText;
  }
}

async function callGeminiAPI(apiKey, model, systemPrompt, messages) {
  const activeModel = model || 'gemini-2.0-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(activeModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const contents = messages.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const payload = {
    contents,
    systemInstruction: { parts: [{ text: systemPrompt }] },
    generationConfig: { temperature: 0.2, maxOutputTokens: 1500 },
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) throw new Error(`Gemini API Error (${response.status}): ${await response.text()}`);
  const data = await response.json();
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Gemini returned an empty response.');
  return text;
}

function calculateIntelligenceScore(modelId, modelName = '') {
  const mid = String(modelId || '').toLowerCase();
  const mname = String(modelName || '').toLowerCase();
  const text = `${mid} ${mname}`;

  // Explicit benchmarks & requested scores
  if (text.includes('sonnet-3-7') || text.includes('sonnet-3.7') || text.includes('3.7-sonnet')) return { score: 98, tier: 'Elite Intelligence', badge: '🧠 Elite' };
  if (text.includes('deepseek-r1') || text.includes('deepseek/deepseek-r1')) return { score: 97, tier: 'Elite Intelligence', badge: '🧠 Elite' };
  if (text.includes('o1') || text.includes('o3-mini')) return { score: 97, tier: 'Elite Intelligence', badge: '🧠 Elite' };
  if (text.includes('sonnet-3-5') || text.includes('sonnet-3.5') || text.includes('3.5-sonnet')) return { score: 96, tier: 'Elite Intelligence', badge: '🧠 Elite' };
  if (text.includes('gpt-4o') && !text.includes('mini')) return { score: 95, tier: 'Elite Intelligence', badge: '🧠 Elite' };
  if (text.includes('deepseek-v3') || text.includes('deepseek-chat')) return { score: 95, tier: 'Elite Intelligence', badge: '🧠 Elite' };
  if (text.includes('opus-3') || text.includes('3-opus') || text.includes('opus')) return { score: 95, tier: 'Elite Intelligence', badge: '🧠 Elite' };
  if (text.includes('gemini-2.5-pro') || text.includes('gemini-1.5-pro') || text.includes('gemini-pro')) return { score: 93, tier: 'Elite Intelligence', badge: '🧠 Elite' };
  if (text.includes('qwen-2.5-72b') || text.includes('qwen2.5-72b')) return { score: 91, tier: 'High Intelligence', badge: '🔥 High' };

  // User explicit request: gemini 3.8 flash high 90 score
  if (text.includes('gemini-3.8-flash-high') || text.includes('gemini-3.8-flash') || text.includes('gemini 3.8 flash') || text.includes('gemini-2.5-flash')) {
    return { score: 90, tier: 'High Intelligence', badge: '🔥 High' };
  }
  if (text.includes('mistral-large')) return { score: 90, tier: 'High Intelligence', badge: '🔥 High' };
  if (text.includes('llama-3.3-70b') || text.includes('llama-3.1-70b') || text.includes('70b-instruct')) return { score: 89, tier: 'High Intelligence', badge: '🔥 High' };
  if (text.includes('nemotron-70b') || text.includes('llama-3.1-nemotron-70b')) return { score: 89, tier: 'High Intelligence', badge: '🔥 High' };
  if (text.includes('gemini-2.0-flash') && !text.includes('lite')) return { score: 88, tier: 'High Intelligence', badge: '🔥 High' };
  if (text.includes('command-r-plus') || text.includes('command-r+')) return { score: 88, tier: 'High Intelligence', badge: '🔥 High' };

  if (text.includes('gpt-4o-mini')) return { score: 82, tier: 'Fast & Balanced', badge: '⚡ Fast' };
  if (text.includes('haiku-3-5') || text.includes('haiku-3') || text.includes('3.5-haiku')) return { score: 81, tier: 'Fast & Balanced', badge: '⚡ Fast' };
  if (text.includes('command-r') && !text.includes('plus')) return { score: 79, tier: 'Fast & Balanced', badge: '⚡ Fast' };
  if (text.includes('gemini-1.5-flash')) return { score: 78, tier: 'Fast & Balanced', badge: '⚡ Fast' };
  if (text.includes('qwen-2.5-32b') || text.includes('32b')) return { score: 83, tier: 'Fast & Balanced', badge: '⚡ Fast' };
  if (text.includes('qwen-2.5-14b') || text.includes('14b')) return { score: 77, tier: 'Fast & Balanced', badge: '⚡ Fast' };
  if (text.includes('mistral-small') || text.includes('mistral-nemo') || text.includes('open-mistral-nemo')) return { score: 75, tier: 'Fast & Balanced', badge: '⚡ Fast' };
  if (text.includes('llama-3.1-8b') || text.includes('llama-3-8b') || text.includes('8b-instant')) return { score: 70, tier: 'Fast & Balanced', badge: '⚡ Fast' };

  // User explicit request: gemini 3.6 light flash 50 score
  if (text.includes('gemini-3.6-light-flash') || text.includes('gemini 3.6 light flash') || text.includes('gemini-3.6-flash-lite') || text.includes('gemini-2.0-flash-lite') || text.includes('flash-lite') || text.includes('flash-light')) {
    return { score: 50, tier: 'Lightweight / Fast', badge: '🌱 Lite' };
  }
  if (text.includes('llama-3.2-3b') || text.includes('3b')) return { score: 52, tier: 'Lightweight / Fast', badge: '🌱 Lite' };
  if (text.includes('llama-3.2-1b') || text.includes('1b')) return { score: 45, tier: 'Lightweight / Fast', badge: '🌱 Lite' };
  if (text.includes('mistral-7b') || text.includes('7b')) return { score: 60, tier: 'Lightweight / Fast', badge: '🌱 Lite' };

  // Heuristic based on parameter size and keywords
  let score = 70;
  if (/405b/i.test(text)) score = 95;
  else if (/70b|72b/i.test(text)) score = 89;
  else if (/32b|33b|34b/i.test(text)) score = 82;
  else if (/14b|13b/i.test(text)) score = 77;
  else if (/7b|8b/i.test(text)) score = 68;
  else if (/3b|2b|1b/i.test(text)) score = 48;

  if (/r1|reasoning|thinking/i.test(text)) score = Math.min(99, score + 12);
  if (/pro|large|plus|high|max/i.test(text)) score = Math.min(99, score + 8);
  if (/lite|light|nano|micro|mini/i.test(text)) score = Math.max(30, score - 18);
  if (/turbo|flash|instant|fast/i.test(text)) score = Math.min(90, Math.max(50, score));

  let tier = 'Fast & Balanced';
  let badge = '⚡ Fast';
  if (score >= 93) {
    tier = 'Elite Intelligence';
    badge = '🧠 Elite';
  } else if (score >= 85) {
    tier = 'High Intelligence';
    badge = '🔥 High';
  } else if (score < 68) {
    tier = 'Lightweight / Fast';
    badge = '🌱 Lite';
  }

  return { score, tier, badge };
}

async function callOpenRouterAPI(apiKey, model, systemPrompt, messages) {
  const url = 'https://openrouter.ai/api/v1/chat/completions';
  const formattedMessages = [
    { role: 'system', content: systemPrompt },
    ...messages.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
  ];

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
      'HTTP-Referer': 'https://allcareer.ai',
      'X-Title': 'AllCareer Automation Extension',
    },
    body: JSON.stringify({
      model: model || 'google/gemini-2.0-flash-001',
      messages: formattedMessages,
      temperature: 0.2,
      max_tokens: 1500,
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`OpenRouter Error (${response.status}): ${errText}`);
  }
  const data = await response.json();
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error('OpenRouter returned an empty response.');
  return text;
}

async function callOpenAIAPI(apiKey, model, systemPrompt, messages) {
  const url = 'https://api.openai.com/v1/chat/completions';
  const formattedMessages = [
    { role: 'system', content: systemPrompt },
    ...messages.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
  ];

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: model || 'gpt-4o',
      messages: formattedMessages,
      temperature: 0.2,
      max_tokens: 1500,
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`OpenAI Error (${response.status}): ${errText}`);
  }
  const data = await response.json();
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error('OpenAI returned an empty response.');
  return text;
}

async function callGroqAPI(apiKey, model, systemPrompt, messages) {
  const url = 'https://api.groq.com/openai/v1/chat/completions';
  const formattedMessages = [
    { role: 'system', content: systemPrompt },
    ...messages.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
  ];

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: model || 'llama-3.3-70b-versatile',
      messages: formattedMessages,
      temperature: 0.2,
      max_tokens: 1500,
    }),
  });

  if (!response.ok) throw new Error(`Groq Error (${response.status}): ${await response.text()}`);
  const data = await response.json();
  return data.choices?.[0]?.message?.content || '';
}

async function callMistralAPI(apiKey, model, systemPrompt, messages) {
  const url = 'https://api.mistral.ai/v1/chat/completions';
  const formattedMessages = [
    { role: 'system', content: systemPrompt },
    ...messages.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
  ];

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: model || 'mistral-large-latest',
      messages: formattedMessages,
      temperature: 0.2,
      max_tokens: 1500,
    }),
  });

  if (!response.ok) throw new Error(`Mistral Error (${response.status}): ${await response.text()}`);
  const data = await response.json();
  return data.choices?.[0]?.message?.content || '';
}

async function callCohereAPI(apiKey, model, systemPrompt, messages) {
  const url = 'https://api.cohere.com/v2/chat';
  const formattedMessages = [
    { role: 'system', content: systemPrompt },
    ...messages.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
  ];

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: model || 'command-r-plus-08-2024',
      messages: formattedMessages,
    }),
  });

  if (!response.ok) throw new Error(`Cohere Error (${response.status}): ${await response.text()}`);
  const data = await response.json();
  return data.message?.content?.[0]?.text || '';
}

async function callNvidiaAPI(apiKey, model, systemPrompt, messages) {
  const url = 'https://integrate.api.nvidia.com/v1/chat/completions';
  const formattedMessages = [
    { role: 'system', content: systemPrompt },
    ...messages.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
  ];

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: model || 'meta/llama-3.3-70b-instruct',
      messages: formattedMessages,
      temperature: 0.2,
      max_tokens: 1500,
    }),
  });

  if (!response.ok) throw new Error(`Nvidia NIM Error (${response.status}): ${await response.text()}`);
  const data = await response.json();
  return data.choices?.[0]?.message?.content || '';
}

async function callCloudflareAPI(apiKey, accountId, model, systemPrompt, messages) {
  if (!accountId) throw new Error('Cloudflare Account ID is required');
  const activeModel = model || '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
  const cleanModel = activeModel.startsWith('@cf/') ? activeModel : `@cf/${activeModel}`;
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${cleanModel}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      messages: [
        { role: 'system', content: systemPrompt },
        ...messages.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
      ],
    }),
  });

  if (!response.ok) throw new Error(`Cloudflare Error (${response.status}): ${await response.text()}`);
  const data = await response.json();
  return data.result?.response || '';
}

async function callHuggingFaceAPI(apiKey, model, systemPrompt, messages) {
  const url = 'https://router.huggingface.co/hf-inference/v1/chat/completions';
  const formattedMessages = [
    { role: 'system', content: systemPrompt },
    ...messages.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
  ];

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: model || 'meta-llama/Llama-3.3-70B-Instruct',
      messages: formattedMessages,
      temperature: 0.2,
      max_tokens: 1500,
    }),
  });

  if (!response.ok) throw new Error(`Hugging Face Error (${response.status}): ${await response.text()}`);
  const data = await response.json();
  return data.choices?.[0]?.message?.content || '';
}

async function callOllamaAPI(baseUrl, model, systemPrompt, messages) {
  const cleanUrl = (baseUrl || 'http://localhost:11434').replace(/\/+$/, '');
  const url = `${cleanUrl}/api/chat`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: model || 'llama3:latest',
      messages: [
        { role: 'system', content: systemPrompt },
        ...messages.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
      ],
      stream: false,
    }),
  });

  if (!response.ok) throw new Error(`Ollama Error (${response.status}): ${await response.text()}`);
  const data = await response.json();
  return data.message?.content || '';
}

async function testApiKeyBackend({ provider, key, baseUrl, accountId, model }) {
  const startTime = Date.now();
  try {
    switch (provider) {
      case 'openai': {
        const testModel = model || 'gpt-4o-mini';
        const resp = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${key}`,
          },
          body: JSON.stringify({
            model: testModel,
            messages: [{ role: 'user', content: 'Say OK' }],
            max_tokens: 2,
          }),
        });
        const latencyMs = Date.now() - startTime;
        if (resp.ok) return { ok: true, status: resp.status, latencyMs, message: `✅ Active & Working (${latencyMs}ms)!` };
        const errText = await resp.text().catch(() => '');
        let desc = `Error ${resp.status}`;
        try {
          const parsed = JSON.parse(errText);
          if (parsed?.error?.message) desc = parsed.error.message;
        } catch (_) {
          if (resp.status === 401) desc = 'OpenAI API key expired or invalid';
        }
        return { ok: false, status: resp.status, latencyMs, error: desc };
      }
      case 'openrouter': {
        const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${key}`,
            'HTTP-Referer': 'https://allcareer.ai',
            'X-Title': 'AllCareer Test',
          },
          body: JSON.stringify({
            model: model || 'google/gemini-2.0-flash-lite-001',
            messages: [{ role: 'user', content: 'Say OK' }],
            max_tokens: 2,
          }),
        });
        const latencyMs = Date.now() - startTime;
        if (resp.ok) return { ok: true, status: resp.status, latencyMs, message: `✅ Active & Working (${latencyMs}ms)!` };
        const errText = await resp.text().catch(() => '');
        let desc = `Error ${resp.status}`;
        try {
          const parsed = JSON.parse(errText);
          if (parsed?.error?.message) desc = parsed.error.message;
        } catch (_) {
          if (resp.status === 401) desc = 'API key expired or invalid';
        }
        return { ok: false, status: resp.status, latencyMs, error: desc };
      }
      case 'gemini': {
        const testModel = model || 'gemini-2.0-flash';
        const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(testModel)}:generateContent?key=${encodeURIComponent(key)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: 'OK' }] }], generationConfig: { maxOutputTokens: 2 } }),
        });
        const latencyMs = Date.now() - startTime;
        if (resp.ok) return { ok: true, status: resp.status, latencyMs, message: `✅ Active & Working (${latencyMs}ms)!` };
        const errText = await resp.text().catch(() => '');
        return { ok: false, status: resp.status, latencyMs, error: errText.slice(0, 150) };
      }
      case 'groq': {
        const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
          body: JSON.stringify({ model: 'llama-3.1-8b-instant', messages: [{ role: 'user', content: 'OK' }], max_tokens: 2 }),
        });
        const latencyMs = Date.now() - startTime;
        if (resp.ok) return { ok: true, status: resp.status, latencyMs, message: `✅ Active & Working (${latencyMs}ms)!` };
        const errText = await resp.text().catch(() => '');
        return { ok: false, status: resp.status, latencyMs, error: errText.slice(0, 150) };
      }
      case 'mistral': {
        const resp = await fetch('https://api.mistral.ai/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
          body: JSON.stringify({ model: 'open-mistral-nemo', messages: [{ role: 'user', content: 'OK' }], max_tokens: 2 }),
        });
        const latencyMs = Date.now() - startTime;
        if (resp.ok) return { ok: true, status: resp.status, latencyMs, message: `✅ Active & Working (${latencyMs}ms)!` };
        const errText = await resp.text().catch(() => '');
        return { ok: false, status: resp.status, latencyMs, error: errText.slice(0, 150) };
      }
      case 'cohere': {
        const resp = await fetch('https://api.cohere.com/v2/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
          body: JSON.stringify({ model: 'command-r', messages: [{ role: 'user', content: 'OK' }] }),
        });
        const latencyMs = Date.now() - startTime;
        if (resp.ok) return { ok: true, status: resp.status, latencyMs, message: `✅ Active & Working (${latencyMs}ms)!` };
        const errText = await resp.text().catch(() => '');
        return { ok: false, status: resp.status, latencyMs, error: errText.slice(0, 150) };
      }
      case 'nvidia': {
        const resp = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
          body: JSON.stringify({ model: 'meta/llama-3.1-8b-instruct', messages: [{ role: 'user', content: 'OK' }], max_tokens: 2 }),
        });
        const latencyMs = Date.now() - startTime;
        if (resp.ok) return { ok: true, status: resp.status, latencyMs, message: `✅ Active & Working (${latencyMs}ms)!` };
        const errText = await resp.text().catch(() => '');
        return { ok: false, status: resp.status, latencyMs, error: errText.slice(0, 150) };
      }
      case 'cloudflare': {
        if (!accountId) return { ok: false, error: 'Account ID required' };
        const resp = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/meta/llama-3.1-8b-instruct`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
          body: JSON.stringify({ messages: [{ role: 'user', content: 'OK' }] }),
        });
        const latencyMs = Date.now() - startTime;
        if (resp.ok) return { ok: true, status: resp.status, latencyMs, message: `✅ Active & Working (${latencyMs}ms)!` };
        const errText = await resp.text().catch(() => '');
        return { ok: false, status: resp.status, latencyMs, error: errText.slice(0, 150) };
      }
      case 'huggingface': {
        const resp = await fetch('https://router.huggingface.co/hf-inference/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
          body: JSON.stringify({ model: 'meta-llama/Llama-3.1-8B-Instruct', messages: [{ role: 'user', content: 'OK' }], max_tokens: 2 }),
        });
        const latencyMs = Date.now() - startTime;
        if (resp.ok) return { ok: true, status: resp.status, latencyMs, message: `✅ Active & Working (${latencyMs}ms)!` };
        const errText = await resp.text().catch(() => '');
        return { ok: false, status: resp.status, latencyMs, error: errText.slice(0, 150) };
      }
      case 'ollama': {
        const cleanUrl = (baseUrl || 'http://localhost:11434').replace(/\/+$/, '');
        const resp = await fetch(`${cleanUrl}/api/tags`);
        const latencyMs = Date.now() - startTime;
        if (resp.ok) return { ok: true, status: resp.status, latencyMs, message: `✅ Connected to Ollama server (${latencyMs}ms)!` };
        return { ok: false, status: resp.status, latencyMs, error: `HTTP ${resp.status}` };
      }
      case 'omniroute': {
        const cleanUrl = (baseUrl || 'http://127.0.0.1:20128/v1').replace(/\/+$/, '');
        const rootUrl = cleanUrl.replace(/\/v1$/, '') || 'http://127.0.0.1:20128';
        const headers = { 'Content-Type': 'application/json' };
        if (key) headers['Authorization'] = `Bearer ${key}`;

        // 1. Fast probe: check HEAD on /models or root first (takes ~20-50ms, skips 190KB body)
        let modelsOk = false;
        try {
          const ctrl = new AbortController();
          const tId = setTimeout(() => ctrl.abort(), 2000);
          const mResp = await fetch(`${cleanUrl}/models`, { method: 'HEAD', signal: ctrl.signal, headers }).catch(() => null);
          clearTimeout(tId);
          if (mResp && mResp.status >= 200 && mResp.status < 400) modelsOk = true;
        } catch (_) { }

        if (!modelsOk) {
          try {
            const ctrlRoot = new AbortController();
            const tIdRoot = setTimeout(() => ctrlRoot.abort(), 2000);
            const rResp = await fetch(rootUrl, { method: 'HEAD', redirect: 'manual', signal: ctrlRoot.signal, headers }).catch(() => null);
            clearTimeout(tIdRoot);
            if (rResp && rResp.status >= 200 && rResp.status < 400) modelsOk = true;
          } catch (_) { }
        }

        if (!modelsOk) {
          // Try localhost <-> 127.0.0.1 fallback
          try {
            const altUrl = cleanUrl.includes('127.0.0.1')
              ? cleanUrl.replace('127.0.0.1', 'localhost')
              : cleanUrl.replace('localhost', '127.0.0.1');
            const ctrlAlt = new AbortController();
            const tIdAlt = setTimeout(() => ctrlAlt.abort(), 2000);
            const mRespAlt = await fetch(`${altUrl}/models`, { method: 'HEAD', signal: ctrlAlt.signal, headers }).catch(() => null);
            clearTimeout(tIdAlt);
            if (mRespAlt && mRespAlt.status >= 200 && mRespAlt.status < 400) modelsOk = true;
          } catch (_) { }
        }

        if (modelsOk) {
          const latencyMs = Date.now() - startTime;
          return { ok: true, status: 200, latencyMs, message: `✅ OmniRoute Active & Connected (${latencyMs}ms)!` };
        }

        // 2. Fallback: try chat/completions with 15s timeout
        let resp;
        try {
          const ctrlChat = new AbortController();
          const tIdChat = setTimeout(() => ctrlChat.abort(), 15000);
          resp = await fetch(`${cleanUrl}/chat/completions`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ model: model || 'antigravity/gemini-3.6-flash-high', messages: [{ role: 'user', content: 'OK' }], max_tokens: 2, stream: false }),
            signal: ctrlChat.signal,
          });
          clearTimeout(tIdChat);
        } catch (chatErr) {
          const latencyMs = Date.now() - startTime;
          return { ok: false, status: 0, latencyMs, error: chatErr.message || 'OmniRoute server not reachable' };
        }

        const latencyMs = Date.now() - startTime;
        if (resp.ok) return { ok: true, status: resp.status, latencyMs, message: `✅ Active & Working (${latencyMs}ms)!` };
        const errText = await resp.text().catch(() => '');
        return { ok: false, status: resp.status, latencyMs, error: errText.slice(0, 150) };
      }
      default:
        return { ok: false, error: `Unknown provider: ${provider}` };
    }
  } catch (err) {
    return { ok: false, latencyMs: Date.now() - startTime, error: err instanceof Error ? err.message : 'Network error' };
  }
}

function modelTestBase(baseUrl) {
  const url = new URL(baseUrl);
  const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) {
    throw Error('Use HTTPS for remote provider URLs or HTTP on localhost.');
  }
  return url.href.replace(/\/+$/, '');
}

async function probeProviderModel({provider, key, baseUrl, accountId, model}) {
  if (!model) return {ok:false,error:'Missing model ID.'};
  const bases = {openai:'https://api.openai.com/v1',openrouter:'https://openrouter.ai/api/v1',groq:'https://api.groq.com/openai/v1',mistral:'https://api.mistral.ai/v1',nvidia:'https://integrate.api.nvidia.com/v1',huggingface:'https://router.huggingface.co/hf-inference/v1'};
  const headers = {'Content-Type':'application/json', ...(key ? {Authorization:`Bearer ${key}`} : {})};
  const messages = [{role:'user',content:'Reply with OK.'}];
  let body = {model,messages,stream:false,max_tokens:24};
  let url;
  switch (provider) {
    case 'gemini':
      url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model.replace(/^models\//,''))}:generateContent`;
      delete headers.Authorization;
      headers['x-goog-api-key'] = key || '';
      body = {contents:[{parts:[{text:messages[0].content}]}],generationConfig:{maxOutputTokens:24}};
      break;
    case 'cohere':
      url = 'https://api.cohere.com/v2/chat';
      break;
    case 'cloudflare':
      if (!accountId) return {ok:false,error:'Account ID required.'};
      url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model.split('/').map(encodeURIComponent).join('/')}`;
      body = {messages,max_tokens:24};
      break;
    case 'ollama':
      url = `${modelTestBase(baseUrl || 'http://localhost:11434').replace(/\/v1$/, '')}/api/chat`;
      body = {model,messages,stream:false,options:{num_predict:24}};
      break;
    case 'omniroute':
      url = `${modelTestBase(baseUrl || 'http://127.0.0.1:20128/v1')}/chat/completions`;
      break;
    default:
      if (!Object.hasOwn(bases, provider)) return {ok:false,error:'Unsupported provider.'};
      url = `${bases[provider]}/chat/completions`;
  }
  if (provider === 'openai') {
    delete body.max_tokens;
    body.max_completion_tokens = 24;
  }
  try {
    const response = await fetch(url,{method:'POST',headers,body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(20000)});
    if (!response.ok) {
      if (response.status === 429 || response.status === 503) {
        const retryAfterMs = parseRetryAfter(response.headers.get('Retry-After'));
        const scopedCooldown = provider === 'omniroute' && (
          response.headers.get('X-OmniRoute-Local-Cooldown') === 'model' ||
          response.headers.get('X-OmniRoute-Provider-Breaker') === 'open'
        );
        const reason = scopedCooldown ? 'Upstream cooldown' : response.status === 429 ? 'Rate limit or quota' : 'Service unavailable';
        return {ok:false,status:response.status,retryAfterMs,scopedCooldown,error:`HTTP ${response.status} · ${reason}`};
      }
      return {ok:false,status:response.status,error:`HTTP ${response.status}`};
    }
    const data = await response.json();
    const hasReply = provider === 'gemini' ? data?.candidates?.length : provider === 'cloudflare' ? data?.success && data?.result : data?.choices?.length || data?.message;
    return hasReply && !data.error ? {ok:true,status:response.status} : {ok:false,error:'No chat response returned.'};
  } catch (error) {
    return {ok:false,error:error.name === 'TimeoutError' ? 'Request timed out' : 'Could not read a response from the provider.'};
  }
}

async function fetchProviderModelsBackend({ provider, key, baseUrl, accountId, catalogOnly = false }) {
  const fetch = async (url, options) => {
    const response = await globalThis.fetch(url, catalogOnly ? {...options,redirect:'error',signal:AbortSignal.timeout(18000)} : options);
    if (catalogOnly && !response.ok) throw Error(`Model discovery returned HTTP ${response.status}.`);
    return response;
  };
  try {
    let rawModels = [];

    switch (provider) {
      case 'openai': {
        const headers = key ? { 'Authorization': `Bearer ${key}` } : {};
        const resp = await fetch('https://api.openai.com/v1/models', { headers });
        if (resp.ok) {
          const data = await resp.json();
          rawModels = (data?.data || [])
            .filter(m => /^(gpt-|o\d|chatgpt)/.test(m.id) && !/realtime|transcribe|(^|-)tts|(^|-)image/.test(m.id))
            .map(m => ({ ...m, name: m.id }));
        }
        break;
      }
      case 'openrouter': {
        const headers = key ? { 'Authorization': `Bearer ${key}` } : {};
        const resp = await fetch('https://openrouter.ai/api/v1/models', { headers });
        if (resp.ok) {
          const data = await resp.json();
          rawModels = data?.data || [];
        }
        break;
      }
      case 'gemini': {
        if (!key) break;
        const url = new URL('https://generativelanguage.googleapis.com/v1beta/models');
        url.searchParams.set('pageSize','1000');
        const seenTokens = new Set();
        while (true) {
          const resp = await fetch(url,{headers:{'x-goog-api-key':key}});
          if (!resp.ok) break;
          const data = await resp.json();
          rawModels.push(...(data?.models || [])
            .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
            .map(m => ({ ...m, id: (m.name || '').replace(/^models\//, ''), name: m.displayName || m.name })));
          if (!data.nextPageToken || seenTokens.has(data.nextPageToken)) break;
          seenTokens.add(data.nextPageToken);
          url.searchParams.set('pageToken',data.nextPageToken);
        }
        break;
      }
      case 'groq': {
        const resp = await fetch('https://api.groq.com/openai/v1/models', {
          headers: key ? { 'Authorization': `Bearer ${key}` } : {},
        });
        if (resp.ok) {
          const data = await resp.json();
          rawModels = data?.data || [];
        }
        break;
      }
      case 'mistral': {
        const resp = await fetch('https://api.mistral.ai/v1/models', {
          headers: key ? { 'Authorization': `Bearer ${key}` } : {},
        });
        if (resp.ok) {
          const data = await resp.json();
          rawModels = data?.data || [];
        }
        break;
      }
      case 'cohere': {
        const resp = await fetch('https://api.cohere.com/v1/models', {
          headers: key ? { 'Authorization': `Bearer ${key}` } : {},
        });
        if (resp.ok) {
          const data = await resp.json();
          rawModels = (data?.models || []).map(m => ({ ...m, id: m.name }));
        }
        break;
      }
      case 'nvidia': {
        const resp = await fetch('https://integrate.api.nvidia.com/v1/models', {
          headers: key ? { 'Authorization': `Bearer ${key}` } : {},
        });
        if (resp.ok) {
          const data = await resp.json();
          rawModels = data?.data || [];
        }
        break;
      }
      case 'ollama': {
        const cleanUrl = modelTestBase(baseUrl || 'http://localhost:11434').replace(/\/v1$/, '');
        const resp = await fetch(`${cleanUrl}/api/tags`);
        if (resp.ok) {
          const data = await resp.json();
          rawModels = (data?.models || []).map(m => ({ ...m, id: m.name, name: `${m.name} (${m.details?.parameter_size || 'local'})` }));
        }
        break;
      }
      case 'omniroute': {
        const cleanUrl = modelTestBase(baseUrl || 'http://127.0.0.1:20128/v1');
        const headers = key ? { 'Authorization': `Bearer ${key}` } : {};
        const resp = await fetch(`${cleanUrl}/models`, { headers });
        if (resp.ok) {
          const data = await resp.json();
          rawModels = data?.data || [];
        }
        break;
      }
      case 'cloudflare': {
        if (!accountId || !catalogOnly) break;
        const url = new URL(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/models/search`);
        url.searchParams.set('per_page','100');
        url.searchParams.set('task','Text Generation');
        for (let page = 1; ; page++) {
          url.searchParams.set('page',String(page));
          const data = await (await fetch(url,{headers:{Authorization:`Bearer ${key}`}})).json();
          const models = Array.isArray(data.result) ? data.result : [];
          const known = new Set(rawModels.map(model=>model.id));
          const batch = models.filter(model=>!known.has(model.name)).map(model=>({...model,id:model.name}));
          rawModels.push(...batch);
          if (!batch.length || models.length < 100 || page >= Number(data.result_info?.total_pages || Infinity)) break;
        }
        break;
      }
      case 'huggingface': {
        if (!catalogOnly) break;
        const data = await (await fetch('https://router.huggingface.co/v1/models',{headers:{Authorization:`Bearer ${key}`}})).json();
        rawModels = data.data || [];
        break;
      }
      default:
        break;
    }

    // Add fallback presets if API did not return models or returned empty
    if (!catalogOnly && (!rawModels || rawModels.length === 0)) {
      if (provider === 'gemini') {
        rawModels = [
          { id: 'gemini-3.8-flash-high', name: 'Gemini 3.8 Flash High' },
          { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash' },
          { id: 'gemini-1.5-pro', name: 'Gemini 1.5 Pro' },
          { id: 'gemini-1.5-flash', name: 'Gemini 1.5 Flash' },
          { id: 'gemini-3.6-light-flash', name: 'Gemini 3.6 Light Flash' },
        ];
      } else if (provider === 'openrouter') {
        rawModels = [
          { id: 'deepseek/deepseek-r1', name: 'DeepSeek R1' },
          { id: 'openai/gpt-4o', name: 'GPT-4o' },
          { id: 'google/gemini-2.0-flash-001', name: 'Gemini 2.0 Flash' },
          { id: 'meta-llama/llama-3.3-70b-instruct', name: 'Llama 3.3 70B Instruct' },
          { id: 'google/gemini-2.0-flash-lite-001', name: 'Gemini 2.0 Flash Lite' },
        ];
      } else if (provider === 'groq') {
        rawModels = [
          { id: 'llama-3.3-70b-versatile', name: 'Llama 3.3 70B Versatile' },
          { id: 'llama-3.1-8b-instant', name: 'Llama 3.1 8B Instant' },
          { id: 'deepseek-r1-distill-llama-70b', name: 'DeepSeek R1 Distill 70B' },
          { id: 'mixtral-8x7b-32768', name: 'Mixtral 8x7B' },
        ];
      } else if (provider === 'cloudflare') {
        rawModels = [
          { id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', name: 'Llama 3.3 70B Instruct (Fast)' },
          { id: '@cf/deepseek-ai/deepseek-r1-distill-qwen-32b', name: 'DeepSeek R1 Distill 32B' },
          { id: '@cf/meta/llama-3.1-8b-instruct', name: 'Llama 3.1 8B Instruct' },
          { id: '@cf/qwen/qwen2.5-72b-instruct', name: 'Qwen 2.5 72B Instruct' },
        ];
      } else if (provider === 'huggingface') {
        rawModels = [
          { id: 'meta-llama/Llama-3.3-70B-Instruct', name: 'Llama 3.3 70B Instruct' },
          { id: 'deepseek-ai/DeepSeek-R1-Distill-Qwen-32B', name: 'DeepSeek R1 Distill Qwen 32B' },
          { id: 'Qwen/Qwen2.5-72B-Instruct', name: 'Qwen 2.5 72B Instruct' },
          { id: 'meta-llama/Llama-3.1-8B-Instruct', name: 'Llama 3.1 8B Instruct' },
        ];
      } else if (provider === 'mistral') {
        rawModels = [
          { id: 'mistral-large-latest', name: 'Mistral Large' },
          { id: 'mistral-small-latest', name: 'Mistral Small' },
          { id: 'open-mistral-nemo', name: 'Mistral NeMo' },
        ];
      } else if (provider === 'cohere') {
        rawModels = [
          { id: 'command-r-plus-08-2024', name: 'Command R+' },
          { id: 'command-r-08-2024', name: 'Command R' },
        ];
      } else if (provider === 'nvidia') {
        rawModels = [
          { id: 'meta/llama-3.3-70b-instruct', name: 'Llama 3.3 70B Instruct' },
          { id: 'nvidia/llama-3.1-nemotron-70b-instruct', name: 'Llama 3.1 Nemotron 70B' },
          { id: 'meta/llama-3.1-8b-instruct', name: 'Llama 3.1 8B Instruct' },
        ];
      }
    }

    // Clean Model List
    const cleanModels = [...new Map(rawModels.filter(m=>typeof m?.id==='string'&&m.id).map(m=>[m.id,m])).values()].map(m => ({
      id: m.id,
      name: m.name || m.id,
      label: m.name || m.id,
      imageInput: modelImageInput(provider, m),
    }));

    return { ok: true, models: cleanModels };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function callActiveAIModel(config, systemPrompt, messages) {
  // 1. Resolve key config: check if there is an active key configured in apiKeys list
  let apiKeys = Array.isArray(config?.apiKeys) ? config.apiKeys : [];
  if (apiKeys.length === 0) {
    try {
      const topStore = await chrome.storage.local.get('apiKeys');
      if (Array.isArray(topStore?.apiKeys)) apiKeys = topStore.apiKeys;
    } catch (_) { }
  }
  const activeKeyId = config?.activeKeyId;
  const keyConfig = apiKeys.find(k => k.id === activeKeyId && k.enabled !== false) ||
    apiKeys.find(k => k.enabled !== false) || null;

  const provider = keyConfig?.provider || config?.activeProvider || 'omniroute';
  const apiKey = keyConfig?.key || config?.[provider]?.apiKey || config?.[provider]?.key || '';
  const model = keyConfig?.model || config?.[provider]?.model || '';
  const baseUrl = keyConfig?.baseUrl || config?.[provider]?.baseUrl || '';
  const accountId = keyConfig?.accountId || config?.[provider]?.accountId || '';

  switch (provider) {
    case 'openai':
      if (!apiKey) throw new Error('OpenAI API key is not configured in Settings.');
      return await callOpenAIAPI(apiKey, model, systemPrompt, messages);
    case 'openrouter':
      if (!apiKey) throw new Error('OpenRouter API key is not configured in Settings.');
      return await callOpenRouterAPI(apiKey, model, systemPrompt, messages);
    case 'gemini':
      if (!apiKey) throw new Error('Gemini API key is not configured in Settings.');
      return await callGeminiAPI(apiKey, model, systemPrompt, messages);
    case 'groq':
      if (!apiKey) throw new Error('Groq API key is not configured in Settings.');
      return await callGroqAPI(apiKey, model, systemPrompt, messages);
    case 'mistral':
      if (!apiKey) throw new Error('Mistral API key is not configured in Settings.');
      return await callMistralAPI(apiKey, model, systemPrompt, messages);
    case 'cohere':
      if (!apiKey) throw new Error('Cohere API key is not configured in Settings.');
      return await callCohereAPI(apiKey, model, systemPrompt, messages);
    case 'nvidia':
      if (!apiKey) throw new Error('Nvidia NIM API key is not configured in Settings.');
      return await callNvidiaAPI(apiKey, model, systemPrompt, messages);
    case 'cloudflare':
      if (!apiKey) throw new Error('Cloudflare API token is not configured in Settings.');
      return await callCloudflareAPI(apiKey, accountId, model, systemPrompt, messages);
    case 'huggingface':
      if (!apiKey) throw new Error('Hugging Face API token is not configured in Settings.');
      return await callHuggingFaceAPI(apiKey, model, systemPrompt, messages);
    case 'ollama':
      return await callOllamaAPI(baseUrl, model, systemPrompt, messages);
    case 'omniroute':
    default:
      return await callOmniRouteAPI(apiKey, baseUrl, model, systemPrompt, messages);
  }
}

function parseAiActionJson(text) {
  if (!text) return { action: 'click', value: '', reasoning: 'Empty response fallback' };

  const jsonMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/) || text.match(/\{[\s\S]*?\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse((jsonMatch[1] || jsonMatch[0]).trim());
      const rawAction = String(parsed.action || '').toLowerCase().trim();
      let normAction = 'click';
      if (['fill', 'type', 'answer', 'text'].includes(rawAction)) normAction = 'fill';
      else if (['select', 'select_option', 'dropdown', 'choose'].includes(rawAction)) normAction = 'select_option';
      else if (['check', 'checkbox'].includes(rawAction)) normAction = 'check';
      else normAction = 'click';

      return {
        action: normAction,
        value: typeof parsed.value === 'string' ? parsed.value : (parsed.value !== undefined ? String(parsed.value) : ''),
        reasoning: parsed.reasoning || parsed.thought || '',
      };
    } catch (_) { }
  }

  const lower = text.toLowerCase();
  if (lower.includes('"action": "fill"') || lower.includes('fill') || lower.includes('type')) {
    return { action: 'fill', value: text.replace(/^[^:]*:\s*/, '').trim(), reasoning: 'Heuristic text parsing' };
  }
  return { action: 'click', value: '', reasoning: 'Default click action' };
}

function extractStepTargets(step) {
  if (Array.isArray(step.targets) && step.targets.length > 0) {
    return step.targets.map(t => typeof t === 'string' ? { selector: t, selectors: [t] } : t);
  }
  if (Array.isArray(step.targetDetails) && step.targetDetails.length > 0) {
    return step.targetDetails.map(t => ({ selector: t.selector, selectors: [t.selector], text: t.label || '' }));
  }
  const fallback = [];
  if (step.sourceTarget) {
    fallback.push(typeof step.sourceTarget === 'string' ? { selector: step.sourceTarget, selectors: [step.sourceTarget] } : step.sourceTarget);
  }
  if (step.target) {
    const sSel = typeof step.sourceTarget === 'string' ? step.sourceTarget : step.sourceTarget?.selector;
    const tSel = typeof step.target === 'string' ? step.target : step.target?.selector;
    if (!sSel || sSel !== tSel) {
      fallback.push(typeof step.target === 'string' ? { selector: step.target, selectors: [step.target] } : step.target);
    }
  }
  return fallback.length > 0 ? fallback : [{ selector: '', text: step.name || '' }];
}

const UNIVERSAL_WORKFLOW_AI_SYSTEM_PROMPT = `You are an elite autonomous browser AI agent specialized in automated job application workflows, recruitment chatbots (such as Naukri, Workday, Greenhouse, Lever, Taleo, LinkedIn), and screening forms.
You inspect page elements, understand screening questions, and execute the exact right browser action.

### CHATBOT & APPLICATION FORM DOMAIN KNOWLEDGE:
1. Chatbot Dialogs: In modern applicant chatbots (e.g. Naukri), the bot asks a screening question in a chat bubble (e.g. "UG CGPA (Also mention the field) | College / university").
2. Typing Area: The answer must be typed into the chat's typing area (which may be a contenteditable div like .textArea, a textarea, or an input field).
3. Save / Send Button Activation: The Save or Send button is often initially DISABLED (e.g. has class "disabled"). It automatically activates after text is typed into the input. When you see a chat question, type the complete answer first, then click Save on the next step.
4. Composite Questions: If a question asks for multiple items (e.g. "UG CGPA (Also mention the field) | College / university"), combine the relevant details from the candidate profile into a single coherent, concise answer (e.g. "8.2 CGPA in Computer Science, Anna University").
5. Options & Dropdowns: If choice chips, dropdown items, or radio choices are provided, match the candidate's background to the best available option.

### ACTION FORMAT (Return ONLY a single valid JSON block):
\`\`\`json
{
  "action": "fill" | "click" | "select_option" | "check" | "ask_human",
  "value": "string to type or option to select (leave empty string for click/check)",
  "reasoning": "brief 1-sentence explanation"
}
\`\`\`

### DECISION GUIDELINES:
1. If the element is an input, textarea, contenteditable, or chat container with an unanswered question: Choose "fill" with the precise candidate answer.
2. If the element is a button (e.g. "Save", "Send", "Submit", "Next", "Continue", "Apply"): Choose "click".
3. If the element is a dropdown or list of options: Choose "select_option" with the exact option text.
4. If the element is a checkbox: Choose "check".
5. If the answer is completely unknown and cannot be found in the profile: Choose "ask_human" if uncertain, or infer a standard professional default if in autonomous mode.`;

async function updateTabHud(tabId, hudData) {
  if (!tabId || typeof tabId !== 'number') return;
  // NEVER show workflow HUD on the main All Career portal tab
  try {
    const tab = await getValidTab(tabId);
    if (tab && isAllCareerPageTab(tab)) {
      return;
    }
  } catch (_) { }

  try {
    await chrome.tabs.sendMessage(tabId, { action: 'WORKFLOW_UPDATE_HUD', data: { ...hudData, batch: Boolean(currentBatchController) } });
  } catch (_) {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
      await new Promise(r => setTimeout(r, 200));
      await chrome.tabs.sendMessage(tabId, { action: 'WORKFLOW_UPDATE_HUD', data: { ...hudData, batch: Boolean(currentBatchController) } });
    } catch (_) { }
  }
}

async function removeTabHud(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { action: 'WORKFLOW_REMOVE_HUD' });
  } catch (_) { }
}

function normalizeWorkflowText(str) {
  if (!str) return '';
  return String(str)
    .toLowerCase()
    .replace(/^bot\s*says?:?/i, '')
    .replace(/^naukri\s*bot:?/i, '')
    .replace(/[?!:;.,/\\()\[\]{}"'’“”\-+_#*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findSmartAnswerMatch(targetQuestion, visibleText, targetName, customAnswers = [], profile = {}) {
  const normQ = normalizeWorkflowText(targetQuestion);
  const normText = normalizeWorkflowText(visibleText);
  const normName = normalizeWorkflowText(targetName);
  const combined = `${normQ} ${normName} ${normText}`.trim();
  if (!combined) return null;

  // 1. Check Custom Answers first (exact match, substring match, token match)
  for (const item of customAnswers) {
    if (!item?.question || !item?.answer) continue;
    const itemQ = normalizeWorkflowText(item.question);
    if (!itemQ) continue;

    // Exact match
    if (normQ === itemQ || normName === itemQ || combined === itemQ) {
      return { answer: item.answer, source: 'customAnswers', matchedQuestion: item.question };
    }

    // Substring match
    if (itemQ.length >= 3) {
      if (combined.includes(itemQ) || (normQ && normQ.includes(itemQ)) || (itemQ.includes(normQ) && normQ.length >= 4)) {
        return { answer: item.answer, source: 'customAnswers', matchedQuestion: item.question };
      }
    }

    // Token keyword match (e.g. "what is your name" vs "name")
    const itemTokens = itemQ.split(' ').filter(w => !['what', 'is', 'your', 'please', 'enter', 'the', 'a', 'an', 'provide', 'tell', 'me', 'us'].includes(w) && w.length >= 2);
    if (itemTokens.length > 0) {
      const allTokensMatch = itemTokens.every(tok => combined.includes(tok));
      if (allTokensMatch) {
        return { answer: item.answer, source: 'customAnswers', matchedQuestion: item.question };
      }
    }
  }

  // 2. Candidate Profile Smart Check
  const candidateName = profile.fullName || profile.name;
  if (candidateName) {
    const isNameQuery = /\b(name|full name|first name|candidate name|your name|applicant name)\b/i.test(combined);
    const isNotCompanyOrCollege = !/\b(company|employer|college|university|school|institution|file|resume|reference|father|mother)\b/i.test(combined);
    if (isNameQuery && isNotCompanyOrCollege) {
      return { answer: candidateName, source: 'profile', matchedQuestion: 'Name' };
    }
  }

  const email = profile.email;
  if (email && /\b(email|mail|e mail|email id|email address)\b/i.test(combined) && !/\b(company|reference)\b/i.test(combined)) {
    return { answer: email, source: 'profile', matchedQuestion: 'Email' };
  }

  const phone = profile.phone || profile.mobile;
  if (phone && /\b(phone|mobile|contact|contact number|cell|telephone|whatsapp)\b/i.test(combined) && !/\b(alt|alternate|company)\b/i.test(combined)) {
    return { answer: phone, source: 'profile', matchedQuestion: 'Phone' };
  }

  const city = profile.city || profile.location || profile.address;
  if (city && /\b(city|location|current city|current location|where do you live|residence|town)\b/i.test(combined) && !/\b(company|headquarter)\b/i.test(combined)) {
    return { answer: city, source: 'profile', matchedQuestion: 'Location' };
  }

  const exp = profile.experienceYears || profile.experience;
  if (exp && /\b(experience|years of experience|total experience|work experience)\b/i.test(combined)) {
    return { answer: String(exp), source: 'profile', matchedQuestion: 'Experience' };
  }

  const salary = profile.expectedSalary || profile.currentSalary;
  if (salary && /\b(expected salary|expected ctc|ctc expectation|salary expectation)\b/i.test(combined)) {
    return { answer: String(salary), source: 'profile', matchedQuestion: 'Salary' };
  }

  const notice = profile.noticePeriod;
  if (notice && /\b(notice period|serving notice|availability)\b/i.test(combined)) {
    return { answer: String(notice), source: 'profile', matchedQuestion: 'Notice Period' };
  }

  const edu = profile.degree || profile.education;
  if (edu && /\b(highest qualification|degree|education|qualification)\b/i.test(combined)) {
    return { answer: edu, source: 'profile', matchedQuestion: 'Education' };
  }

  return null;
}

function isKnownActionButton(elemInfo, target, learnedButtons = []) {
  // CRITICAL RULE 1: If there are 2 or more options/choices, this is a MULTIPLE CHOICE question, NEVER an action button!
  if (elemInfo?.options && elemInfo.options.length >= 2) {
    return { isButton: false, reason: 'Element contains multiple options (choices)' };
  }

  // CRITICAL RULE 2: If there is an explicit question and choices or inputs are present, it is an active question!
  if (elemInfo?.question && (elemInfo?.options?.length > 0 || elemInfo?.hasInnerInput || elemInfo?.isContentEditable)) {
    return { isButton: false, reason: 'Element is an active question' };
  }

  // CRITICAL RULE 3: Never treat text inputs or contenteditable as an action button!
  if (elemInfo?.hasInnerInput || elemInfo?.isContentEditable || ['input', 'textarea', 'select'].includes((elemInfo?.tag || '').toLowerCase())) {
    return { isButton: false, reason: 'Element is an input field' };
  }

  const tag = (elemInfo?.tag || '').toLowerCase();
  const targetName = (elemInfo?.targetName || target.text || '').toLowerCase().trim();
  const selector = (target.selector || '').toLowerCase();
  const isButtonFlag = Boolean(elemInfo?.isButton);
  const text = (elemInfo?.text || '').toLowerCase().trim();

  // CRITICAL RULE 4: Radio containers, choice containers, or chat lists are NEVER action buttons!
  const isChoiceOrContainer = /radio|check|option|select|ssrc|singleselect|choice|chatlist|messages|footer/i.test(selector)
    || /radio|check|option|select|ssrc|singleselect/i.test(targetName);
  if (isChoiceOrContainer) {
    return { isButton: false, reason: 'Selector or name indicates choice/radio/container' };
  }

  // CRITICAL RULE 5: Non-button containers (div, ul, li, etc.) are NEVER action buttons unless explicitly flagged isButton by content script!
  const containerTags = ['div', 'ul', 'ol', 'li', 'form', 'section', 'span', 'p', 'main', 'article', 'body'];
  if (containerTags.includes(tag) && !isButtonFlag) {
    return { isButton: false, reason: `Container tag <${tag}> without isButton flag is not an action button` };
  }

  const ACTION_REGEX = /\b(save|submit|next|continue|apply|send|confirm|done|finish|proceed|ok|agree|accept|verify|start|post)\b/i;

  // 1. Check learnedButtons - ONLY for pure short action words, NEVER for selectors or questions!
  for (const lb of learnedButtons) {
    const l = (lb || '').toLowerCase().trim();
    if (!l || l.length > 25 || /^[#\.\[_]|>|\/|\||\?/.test(l)) continue;
    if (targetName === l || text === l) {
      return { isButton: true, reason: `Matches learned button: "${lb}"` };
    }
  }

  // 2. Check Action Keywords on real button elements (<button>, <a>, <input type="button|submit">, [role="button"])
  const isRealButtonElement = isButtonFlag || ['button', 'a'].includes(tag) || (tag === 'input' && ['button', 'submit'].includes(elemInfo?.type));
  if (isRealButtonElement) {
    if (ACTION_REGEX.test(targetName)) {
      return { isButton: true, reason: `Action button keyword matched in name ("${targetName}")` };
    }
    if (text.length <= 40 && ACTION_REGEX.test(text)) {
      return { isButton: true, reason: `Action button keyword matched in text ("${text}")` };
    }
    if (ACTION_REGEX.test(selector)) {
      return { isButton: true, reason: `Action button keyword matched in selector ("${selector}")` };
    }
    if (tag === 'button' && text.length <= 25 && ACTION_REGEX.test(text)) {
      return { isButton: true, reason: `Action button keyword in <button>` };
    }
  }

  return { isButton: false };
}

async function saveLearnedAnswer(customAnswers, question, answer) {
  if (!question || !answer || typeof answer !== 'string') return;
  const cleanQ = question.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  const cleanAns = answer.trim();
  if (!cleanQ || !cleanAns) return;

  const existingIdx = customAnswers.findIndex(qa => {
    const q1 = normalizeWorkflowText(qa.question);
    const q2 = normalizeWorkflowText(cleanQ);
    return q1 && q2 && (q1 === q2 || (q1.length >= 4 && q2.includes(q1)) || (q2.length >= 4 && q1.includes(q2)));
  });

  if (existingIdx >= 0) {
    customAnswers[existingIdx].answer = cleanAns;
    customAnswers[existingIdx].updatedAt = Date.now();
  } else {
    customAnswers.push({
      id: 'qa_' + Date.now(),
      question: cleanQ,
      answer: cleanAns,
      autoLearned: true,
      createdAt: Date.now(),
    });
  }

  try {
    await chrome.storage.local.set({ customAnswers });
  } catch (_) { }
}

async function saveLearnedButton(learnedButtons, btnIdentifier) {
  const clean = (btnIdentifier || '').trim().toLowerCase();
  if (!clean || clean.length < 2 || clean.length > 25) return;
  // NEVER save CSS selectors, dynamic IDs, or questions as buttons!
  if (/^[#\.\[_]|>|\/|\||\?|\s{3,}/.test(clean)) return;
  if (!learnedButtons.includes(clean)) {
    learnedButtons.push(clean);
    try {
      await chrome.storage.local.set({ learnedButtons });
    } catch (_) { }
  }
}

async function executeAIStepOneByOne(tabId, step, runState, isCancelled = () => false) {
  let activeTabId = tabId;
  const targets = extractStepTargets(step);
  const total = targets.length;

  const isProcessStopped = () => {
    return isCancelled() || Boolean(currentBatchController && (currentBatchController.cancelled || !currentBatchController.running || currentBatchController.skipRequested));
  };

  if (isProcessStopped()) {
    if (currentBatchController?.skipRequested) {
      throw new Error('Job skipped by user.');
    }
    throw new Error('Auto Apply was stopped by user.');
  }

  const storeData = await chrome.storage.local.get(['byok_config', 'userProfile', 'customAnswers', 'aiDecisionMode', 'learnedButtons']);
  const config = storeData.byok_config || {
    activeProvider: 'omniroute',
    omniroute: { baseUrl: 'http://127.0.0.1:20128/v1', apiKey: '', model: 'antigravity/gemini-3.6-flash-high' },
    gemini: { apiKey: '', model: 'gemini-2.0-flash' },
    openai: { apiKey: '', model: 'gpt-4o' },
  };
  const profile = storeData.userProfile || {};
  const customAnswers = Array.isArray(storeData.customAnswers) ? storeData.customAnswers : [];
  const rawLearnedButtons = Array.isArray(storeData.learnedButtons) ? storeData.learnedButtons : [];
  const learnedButtons = rawLearnedButtons.filter(b => {
    const s = String(b || '').trim().toLowerCase();
    return s && s.length >= 2 && s.length <= 25 && !/^[#\.\[_]|>|\/|\||\?/.test(s);
  });
  const aiDecisionMode = storeData.aiDecisionMode || 'ask_human';
  const actionHistory = [];
  const consecutiveButtonClicks = new Map(); // Tracks consecutive identical button clicks to prevent infinite loops (max 3)

  // Multi-round conversational loop: can handle up to 25 question rounds in a recruiter chatbot
  const MAX_ROUNDS = typeof step.maxQuestions === 'number' ? Math.max(1, Math.min(25, step.maxQuestions)) : 15;
  let lastRecordedQuestion = '';

  runState.logs.push(`[AI Loop] 🚀 Starting conversational AI execution (${total} element(s) per round, max ${MAX_ROUNDS} rounds)...`);
  await chrome.storage.local.set({ workflowRunState: runState });

  for (let round = 1; round <= MAX_ROUNDS; round++) {
    if (isProcessStopped()) {
      throw new Error('Auto Apply was stopped by user.');
    }

    if (round > 1) {
      runState.logs.push(`[AI Loop] 🔄 Starting Conversational Round ${round} of ${MAX_ROUNDS}...`);
      await chrome.storage.local.set({ workflowRunState: runState });
    }

    // Process all elements configured in this step sequentially
    for (let idx = 0; idx < total; idx++) {
      if (isProcessStopped()) {
        throw new Error('Auto Apply was stopped by user.');
      }
      const target = targets[idx];
      const elemNumber = idx + 1;
      runState.logs.push(`[AI Loop] 🔍 [Round ${round} | Element ${elemNumber}/${total}] Inspecting element: "${target.selector || target.text || 'element'}"...`);
      await chrome.storage.local.set({ workflowRunState: runState });

      // 1. Inspect element in tab with retry if element is rendering
      let elemInfo = null;
      try {
        elemInfo = await chrome.tabs.sendMessage(activeTabId, {
          action: 'WORKFLOW_READ_TARGET',
          target,
        });
      } catch (err) {
        try {
          await chrome.scripting.executeScript({ target: { tabId: activeTabId }, files: ['content.js'] });
          await new Promise(r => setTimeout(r, 400));
          elemInfo = await chrome.tabs.sendMessage(activeTabId, { action: 'WORKFLOW_READ_TARGET', target });
        } catch (_) { }
      }

      // Wait up to 3.5s if element not yet rendered
      if (!elemInfo?.success && target.selector) {
        const startWait = Date.now();
        while (Date.now() - startWait < 3500) {
          await new Promise(r => setTimeout(r, 350));
          try {
            elemInfo = await chrome.tabs.sendMessage(activeTabId, { action: 'WORKFLOW_READ_TARGET', target });
            if (elemInfo?.success) break;
          } catch (_) { }
        }
      }

      const tag = (elemInfo?.tag || '').toLowerCase();
      const targetName = elemInfo?.targetName || target.text || '';
      const visibleText = elemInfo?.text || '';
      const extractedQuestion = elemInfo?.question || '';
      const targetQuestion = extractedQuestion || (tag === 'div' && visibleText.length > 5 && visibleText.length < 300 ? visibleText : '') || targetName;
      const options = Array.isArray(elemInfo?.options) ? elemInfo.options : [];
      const hasInnerInput = Boolean(elemInfo?.hasInnerInput);
      const isButton = Boolean(elemInfo?.isButton);
      const isDisabled = Boolean(elemInfo?.isDisabled);
      const htmlSnippet = (elemInfo?.htmlSnippet || '').slice(0, 800);

      if (targetQuestion) {
        lastRecordedQuestion = targetQuestion;
      }

      // Update HUD with inspected element & question
      await updateTabHud(activeTabId, {
        workflowName: runState.workflowName,
        stepIndex: runState.stepIndex || 0,
        totalSteps: runState.stepCount || 1,
        stepName: step.name || 'AI Chat Step',
        status: 'running',
        elementIndex: elemNumber,
        totalElements: total,
        question: targetQuestion ? targetQuestion.slice(0, 150) : undefined,
        actionTaken: isButton ? `Detected button: "${targetName}" (${isDisabled ? 'Disabled - requires typing first' : 'Active'})` : 'Analyzing question context...',
      });

      // 2. Intelligent Decision Logic: Choices/Options vs Memorized Button vs Known Question vs AI
      let aiDecision = null;
      const buttonCheck = isKnownActionButton(elemInfo, target, learnedButtons);

      // A. DROPDOWN / CHOICE WITH ONLY 1 OPTION?
      // -> Bypass AI! Auto-select that single choice directly and memorize!
      if (options.length === 1) {
        const singleOption = options[0];
        aiDecision = {
          action: 'select_option',
          value: singleOption,
          reasoning: `⚡ Single option available: "${singleOption}" (auto-selected without AI)`
        };
        runState.logs.push(`[AI Loop] ⚡ Choice has only 1 option ("${singleOption}"). Auto-selecting without AI.`);
        if (targetQuestion) {
          await saveLearnedAnswer(customAnswers, targetQuestion, singleOption);
        }
      }
      // B. DROPDOWN / RADIO BUTTONS WITH 2 OR MORE OPTIONS: Check customAnswers first; if none, ask AI!
      else if (options.length >= 2) {
        const smartMatch = findSmartAnswerMatch(targetQuestion, visibleText, '', customAnswers, profile);
        let matchedOption = null;
        if (smartMatch && smartMatch.answer) {
          const val = smartMatch.answer.toLowerCase().trim();
          matchedOption = options.find(opt => {
            const o = opt.toLowerCase().trim();
            return o === val || o.includes(val) || val.includes(o);
          });
        }

        if (matchedOption) {
          aiDecision = {
            action: 'select_option',
            value: matchedOption,
            reasoning: `⚡ Reused saved answer for choice: "${matchedOption}" (source: ${smartMatch.source})`
          };
          runState.logs.push(`[AI Loop] ⚡ Question "${targetQuestion}" has ${options.length} options, matched saved answer ("${matchedOption}"). Reusing without AI.`);
        } else {
          // Ask AI what to do for this 2+ option multiple-choice / dropdown!
          runState.logs.push(`[AI Loop] 🤖 Question "${targetQuestion}" has ${options.length} options: ${JSON.stringify(options.slice(0, 10))}. Asking AI to choose...`);
          await chrome.storage.local.set({ workflowRunState: runState });

          const systemPrompt = `${UNIVERSAL_WORKFLOW_AI_SYSTEM_PROMPT}

Candidate Profile:
${JSON.stringify(profile, null, 2)}

Saved Custom Answers:
${customAnswers.map(qa => `- Q: ${qa.question} -> A: ${qa.answer}`).join('\n')}

${step.customPrompt ? `User Instruction for this step: ${step.customPrompt}` : ''}

Previous actions in this loop:
${actionHistory.length > 0 ? actionHistory.map(h => `- Step ${h.elementNumber}: ${h.action.toUpperCase()} on "${h.target}" ${h.value ? `("${h.value}")` : ''}`).join('\n') : 'None (this is the first element)'}`;

          const choiceUserPrompt = `Element ${elemNumber} of ${total}:
Question / Label: "${targetQuestion || targetName}"
Visible Text / Context: "${visibleText.slice(0, 300)}"
Available Options (${options.length} choices):
${JSON.stringify(options.slice(0, 30))}

INSTRUCTION: You must pick EXACTLY ONE option from the Available Options list that best fits the candidate profile.
Return valid JSON: {"thought": "...", "action": "select_option", "value": "<exact option text>"}
`;
          try {
            const rawResponse = await callActiveAIModel(config, systemPrompt, [{ role: 'user', content: choiceUserPrompt }]);
            aiDecision = parseAiActionJson(rawResponse);
            if (aiDecision.value) {
              const found = options.find(o => o.toLowerCase().trim() === aiDecision.value.toLowerCase().trim())
                || options.find(o => o.toLowerCase().includes(aiDecision.value.toLowerCase()) || aiDecision.value.toLowerCase().includes(o.toLowerCase()));
              if (found) aiDecision.value = found;
            }
            if (!aiDecision.value && options.length > 0) {
              aiDecision.value = options[0];
            }
            aiDecision.action = 'select_option';

            // Auto-save AI's choice to customAnswers so future applications don't need AI!
            if (targetQuestion && aiDecision.value) {
              await saveLearnedAnswer(customAnswers, targetQuestion, aiDecision.value);
              runState.logs.push(`[AI Loop] 💾 Auto-memorized answer for "${targetQuestion}" ➔ "${aiDecision.value}" for future jobs.`);
            }
          } catch (aiErr) {
            console.warn(`[AI Loop] AI choice call failed:`, aiErr);
            const errMsg = aiErr.message || String(aiErr);
            if (isProcessStopped()) throw aiErr;
            if (/omniroute|api key|failed to fetch|health check|connection refused|127\.0\.0\.1:20128/i.test(errMsg)) {
              let displayErr = errMsg;
              if (/failed to fetch|connection refused/i.test(errMsg)) {
                displayErr = 'OmniRoute local server is not running on http://127.0.0.1:20128. Please start the OmniRoute server, or add an AI API key (Gemini, OpenAI, Groq) in Extension Settings (⚙️).';
              }
              runState.logs.push(`[AI Loop] ❌ AI call failed: ${displayErr}`);
              runState.status = 'error';
              runState.error = displayErr;
              await chrome.storage.local.set({ workflowRunState: runState });
              await updateTabHud(activeTabId, {
                workflowName: runState.workflowName,
                stepIndex: runState.stepIndex || 0,
                totalSteps: runState.stepCount || 1,
                stepName: step.name || 'AI Chat Step',
                status: 'error',
                elementIndex: elemNumber,
                totalElements: total,
                actionTaken: `⚠️ ${displayErr}`,
                aiUnavailable: true,
                aiErrorText: displayErr,
              });
              throw new Error(displayErr);
            }
            aiDecision = { action: 'select_option', value: options[0], reasoning: 'Fallback: first option selected' };
          }
        }
      }
      // C. IS THIS A BUTTON? (Save, Submit, Next, Send, or in learnedButtons) - ONLY IF NO PENDING OPTIONS!
      else if (buttonCheck.isButton) {
        aiDecision = {
          action: 'click',
          value: '',
          reasoning: `⚡ Auto-detected button: ${buttonCheck.reason} (bypassed AI)`
        };
        runState.logs.push(`[AI Loop] ⚡ Button detected: "${targetName || target.selector}" (${buttonCheck.reason}). Bypassing AI and directly clicking.`);
        if (targetName) {
          await saveLearnedButton(learnedButtons, targetName);
        }
      }
      // D. TEXT QUESTION / INPUT FIELD / CHAT INPUT CONTAINER
      else {
        // Check if question was already answered previously or is in candidate profile!
        const smartMatch = findSmartAnswerMatch(targetQuestion, visibleText, '', customAnswers, profile);
        if (smartMatch && smartMatch.answer && (['input', 'textarea'].includes(tag) || hasInnerInput || tag === 'div')) {
          aiDecision = {
            action: 'fill',
            value: smartMatch.answer,
            reasoning: `⚡ Reused saved answer for "${targetQuestion || targetName}": "${smartMatch.answer}" (source: ${smartMatch.source})`
          };
          runState.logs.push(`[AI Loop] ⚡ Question already asked/known ("${targetQuestion || targetName}"). Bypassing AI and directly typing: "${smartMatch.answer}"`);
        } else {
          // Unknown question: Ask AI to answer
          const systemPrompt = `${UNIVERSAL_WORKFLOW_AI_SYSTEM_PROMPT}

Candidate Profile:
${JSON.stringify(profile, null, 2)}

Saved Custom Answers:
${customAnswers.map(qa => `- Q: ${qa.question} -> A: ${qa.answer}`).join('\n')}

${step.customPrompt ? `User Instruction for this step: ${step.customPrompt}` : ''}

Previous actions in this loop:
${actionHistory.length > 0 ? actionHistory.map(h => `- Step ${h.elementNumber}: ${h.action.toUpperCase()} on "${h.target}" ${h.value ? `("${h.value}")` : ''}`).join('\n') : 'None (this is the first element)'}`;

          const userPrompt = `Element ${elemNumber} of ${total}:
Tag: <${tag || 'element'}>
Label / Name: "${targetName}"
Extracted Question: "${targetQuestion}"
Visible Text / Context: "${visibleText.slice(0, 400)}"
${hasInnerInput ? 'Has Nested Input Field: YES (contenteditable / textarea / input detected inside this container)' : ''}
${isButton ? `Is Button: YES (Currently ${isDisabled ? 'DISABLED - activates after typing' : 'ENABLED'})` : ''}
${options.length > 0 ? `Available Options: ${JSON.stringify(options.slice(0, 30))}` : ''}
HTML: ${htmlSnippet}`;

          try {
            runState.logs.push(`[AI Loop] 🤖 Sending Element ${elemNumber}/${total} to AI...`);
            await chrome.storage.local.set({ workflowRunState: runState });
            const rawResponse = await callActiveAIModel(config, systemPrompt, [{ role: 'user', content: userPrompt }]);
            aiDecision = parseAiActionJson(rawResponse);

            // AUTO-SAVE AI's response to customAnswers for ALL future jobs!
            if (aiDecision.action === 'fill' && aiDecision.value && targetQuestion) {
              await saveLearnedAnswer(customAnswers, targetQuestion, aiDecision.value);
              runState.logs.push(`[AI Loop] 💾 Auto-memorized answer for "${targetQuestion}" ➔ "${aiDecision.value}" for all future jobs.`);
            } else if (aiDecision.action === 'click' && targetName) {
              await saveLearnedButton(learnedButtons, targetName);
            }
          } catch (aiErr) {
            console.warn(`[AI Loop] AI call failed for Element ${elemNumber}:`, aiErr);
            const errMsg = aiErr.message || String(aiErr);
            if (isProcessStopped()) throw aiErr;
            if (/omniroute|api key|failed to fetch|health check|connection refused|timed out|127\.0\.0\.1:20128/i.test(errMsg)) {
              let displayErr = errMsg;
              if (/failed to fetch|connection refused|timed out/i.test(errMsg)) {
                displayErr = 'OmniRoute local server is not running on http://127.0.0.1:20128. Please start the OmniRoute server, or add an AI API key (Gemini, OpenAI, Groq) in Extension Settings (⚙️).';
              }
              runState.logs.push(`[AI Loop] ❌ AI unavailable: ${displayErr}`);
              runState.status = 'error';
              runState.error = displayErr;
              await chrome.storage.local.set({ workflowRunState: runState });
              await updateTabHud(activeTabId, {
                workflowName: runState.workflowName,
                stepIndex: runState.stepIndex || 0,
                totalSteps: runState.stepCount || 1,
                stepName: step.name || 'AI Chat Step',
                status: 'error',
                elementIndex: elemNumber,
                totalElements: total,
                actionTaken: `⚠️ ${displayErr}`,
                aiUnavailable: true,
                aiErrorText: displayErr,
              });
              throw new Error(displayErr);
            }
            if (isButton || ['button', 'a'].includes(tag) || /button|submit|save|continue|next/i.test(targetName)) {
              aiDecision = { action: 'click', value: '', reasoning: 'Fallback: button detected' };
              if (targetName) await saveLearnedButton(learnedButtons, targetName);
            } else if (options.length > 0) {
              aiDecision = { action: 'select_option', value: options[0], reasoning: 'Fallback: first option selected' };
            } else {
              const fallbackAns = profile.fullName || profile.name || 'ragesh';
              aiDecision = { action: 'fill', value: fallbackAns, reasoning: 'Fallback: profile fill' };
            }
          }
        }
      }

      // Check if Human Fallback is requested or needed when answer is unknown
      if (aiDecisionMode === 'ask_human' && (aiDecision.action === 'ask_human' || (!aiDecision.value && aiDecision.action === 'fill' && !aiDecision.reasoning?.includes('Reused saved answer')))) {
        const promptQ = targetQuestion || visibleText.slice(0, 150) || targetName || 'Application Question';
        await updateTabHud(activeTabId, {
          workflowName: runState.workflowName,
          stepIndex: runState.stepIndex || 0,
          totalSteps: runState.stepCount || 1,
          stepName: step.name || 'AI Chat Step',
          status: 'asking_human',
          elementIndex: elemNumber,
          totalElements: total,
          question: promptQ,
          actionTaken: 'Waiting for your answer in tab pop-up...',
        });

        runState.logs.push(`[AI Loop] 👤 Question unknown: "${promptQ}". Waiting for user response in tab modal...`);
        await chrome.storage.local.set({ workflowRunState: runState });

        try {
          const modalRes = await chrome.tabs.sendMessage(activeTabId, {
            action: 'SHOW_INPAGE_QUESTION_MODAL',
            data: {
              question: promptQ,
              defaultAnswer: '',
            },
          });

          if (modalRes?.success && modalRes.answer) {
            aiDecision = {
              action: 'fill',
              value: modalRes.answer,
              reasoning: 'Answer provided directly by user in tab modal',
            };
            await saveLearnedAnswer(customAnswers, promptQ, modalRes.answer);
            runState.logs.push(`[AI Loop] 💾 Auto-memorized answer for "${promptQ}" ➔ "${modalRes.answer}".`);
          } else {
            aiDecision = {
              action: 'fill',
              value: profile.education || profile.experience || '',
              reasoning: 'User skipped modal; profile fallback applied',
            };
          }
        } catch (mErr) {
          console.warn('[AI Loop] showInPageQuestionModal error:', mErr);
        }
      }

      runState.logs.push(`[AI Loop] ✅ [Element ${elemNumber}/${total}] AI Decision: ${aiDecision.action.toUpperCase()} ${aiDecision.value ? `("${aiDecision.value}")` : ''} - ${aiDecision.reasoning || ''}`);
      await chrome.storage.local.set({ workflowRunState: runState });

      // Update HUD with chosen action & answer
      await updateTabHud(activeTabId, {
        workflowName: runState.workflowName,
        stepIndex: runState.stepIndex || 0,
        totalSteps: runState.stepCount || 1,
        stepName: step.name || 'AI Chat Step',
        status: 'running',
        elementIndex: elemNumber,
        totalElements: total,
        question: targetQuestion ? targetQuestion.slice(0, 150) : undefined,
        aiOutput: aiDecision.value ? `"${aiDecision.value}"` : (aiDecision.action === 'click' ? 'Click Save / Button' : aiDecision.action),
        actionTaken: aiDecision.action === 'fill' ? 'Typing answer into chat...' : 'Clicking button...',
      });

      // 3b. Anti-Infinite Loop Guard: If a button is clicked 3 times with no progress/change, skip this job!
      if (aiDecision.action === 'click') {
        const btnKey = (targetName || target.selector || target.text || `elem_${elemNumber}`).toLowerCase().trim();
        const prevClicks = consecutiveButtonClicks.get(btnKey) || 0;
        const newClicks = prevClicks + 1;
        consecutiveButtonClicks.set(btnKey, newClicks);

        if (newClicks >= 3) {
          const skipMsg = `Button "${targetName || 'Action'}" was clicked 3 times without page change. Skipping this job to prevent an infinite loop.`;
          runState.logs.push(`[AI Loop] 🛑 ${skipMsg}`);
          runState.status = 'skipped';
          runState.error = skipMsg;
          await chrome.storage.local.set({ workflowRunState: runState });
          await updateTabHud(activeTabId, {
            workflowName: runState.workflowName,
            stepIndex: runState.stepIndex || 0,
            totalSteps: runState.stepCount || 1,
            stepName: step.name || 'AI Chat Step',
            status: 'error',
            actionTaken: `⏭ ${skipMsg}`,
          });
          throw new Error(skipMsg);
        }
      } else {
        // Reset button clicks if a fill, select_option, or check happened
        consecutiveButtonClicks.clear();
      }

      // 4. Execute the chosen action with 3-ATTEMPT RETRY MECHANISM & DIAGNOSTIC HUD
      const MAX_ATTEMPTS = 3;
      let actionSuccess = false;
      let lastFailureReason = '';

      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        if (isProcessStopped()) {
          if (currentBatchController?.skipRequested) {
            throw new Error('Job skipped by user.');
          }
          throw new Error('Auto Apply was stopped by user.');
        }

        // Pre-check target presence in tab
        let check = null;
        try {
          check = await chrome.tabs.sendMessage(activeTabId, { action: 'WORKFLOW_READ_TARGET', target });
        } catch (_) { }

        if (!check?.success) {
          lastFailureReason = `Target element "${targetName || target.selector || 'element'}" not visible on page`;
          if (attempt < MAX_ATTEMPTS) {
            runState.logs.push(`[AI Retry] ⚠️ Attempt ${attempt}/${MAX_ATTEMPTS} failed: ${lastFailureReason}. Retrying in 1s...`);
            await updateTabHud(activeTabId, {
              workflowName: runState.workflowName,
              stepIndex: runState.stepIndex || 0,
              totalSteps: runState.stepCount || 1,
              stepName: step.name || 'AI Chat Step',
              status: 'running',
              elementIndex: elemNumber,
              totalElements: total,
              question: targetQuestion ? targetQuestion.slice(0, 150) : undefined,
              actionTaken: `⚠️ Retry ${attempt}/${MAX_ATTEMPTS}: ${lastFailureReason}...`,
            });
            await chrome.storage.local.set({ workflowRunState: runState });
            await new Promise(r => setTimeout(r, 1000));
            continue;
          }
        }

        // Diagnostic: If clicking a disabled button, wait for activation
        if (aiDecision.action === 'click' && check?.isDisabled) {
          lastFailureReason = `Button "${targetName || 'Save'}" is currently disabled (waiting for activation)`;
          runState.logs.push(`[AI Retry] ⚠️ Attempt ${attempt}/${MAX_ATTEMPTS}: ${lastFailureReason}. Waiting for button to become active...`);
          await updateTabHud(activeTabId, {
            workflowName: runState.workflowName,
            stepIndex: runState.stepIndex || 0,
            totalSteps: runState.stepCount || 1,
            stepName: step.name || 'AI Chat Step',
            status: 'running',
            elementIndex: elemNumber,
            totalElements: total,
            question: targetQuestion ? targetQuestion.slice(0, 150) : undefined,
            actionTaken: `⚠️ Retry ${attempt}/${MAX_ATTEMPTS}: ${lastFailureReason}...`,
          });
          await chrome.storage.local.set({ workflowRunState: runState });
          await new Promise(r => setTimeout(r, 1000));
        }

        try {
          if (aiDecision.action === 'click') {
            // Try smart container save first (handles inner .sendMsg, .send, button, pointer events, and Enter key)
            let clickRes = await chrome.tabs.sendMessage(activeTabId, {
              action: 'WORKFLOW_CLICK_CONTAINER_SAVE',
              target,
            }).catch(() => null);

            if (!clickRes?.clicked) {
              clickRes = await sendWorkflowStepToTab(activeTabId, {
                type: 'click',
                target,
                name: `AI Click: ${targetName || target.selector}`,
              });
            }

            if (clickRes?.success !== false && clickRes?.clicked !== false) {
              actionSuccess = true;
            } else {
              lastFailureReason = clickRes?.error || 'Click had no effect on button';
            }
          } else if (aiDecision.action === 'fill') {
            let fillRes = await chrome.tabs.sendMessage(activeTabId, {
              action: 'WORKFLOW_APPLY_AI_OUTPUT',
              target,
              outputAction: 'fill',
              answer: aiDecision.value,
            }).catch(() => null);

            if (fillRes?.success) {
              actionSuccess = true;
            } else {
              const fbRes = await sendWorkflowStepToTab(activeTabId, {
                type: 'fill',
                target,
                value: aiDecision.value,
                name: `AI Fill: ${targetName || target.selector}`,
              }).catch(err => ({ success: false, error: err.message }));

              if (fbRes?.success !== false) {
                actionSuccess = true;
              } else {
                lastFailureReason = fbRes?.error || 'Typing into field failed';
              }
            }

            // In a 2-element chatbot workflow (Element 1: question, Element 2: typing & save container):
            // After filling answer, automatically click Save in the typing container if Save button is present!
            if (actionSuccess && (total === 2 || elemNumber === total)) {
              await new Promise(r => setTimeout(r, 500));
              const autoSaveRes = await chrome.tabs.sendMessage(activeTabId, {
                action: 'WORKFLOW_CLICK_CONTAINER_SAVE',
                target,
              }).catch(() => null);
              if (autoSaveRes?.clicked) {
                runState.logs.push(`[AI Loop] 💾 Auto-triggered Save button ("${autoSaveRes.buttonText || 'Save'}") after typing.`);
              }
            }
          } else if (aiDecision.action === 'select_option') {
            let selRes = await chrome.tabs.sendMessage(activeTabId, {
              action: 'WORKFLOW_APPLY_AI_OUTPUT',
              target,
              outputAction: 'click',
              answer: aiDecision.value,
            }).catch(() => null);

            if (!selRes?.clicked && !selRes?.success) {
              selRes = await sendWorkflowStepToTab(activeTabId, {
                type: 'select_option',
                target,
                value: aiDecision.value,
                name: `AI Select: ${targetName || target.selector}`,
              }).catch(err => ({ success: false, error: err.message }));
            }

            if (selRes?.success !== false && !selRes?.error) {
              actionSuccess = true;
              // If chatbot has a Save button below the radio/dropdown options, auto-click it!
              await new Promise(r => setTimeout(r, 400));
              const autoSaveRes = await chrome.tabs.sendMessage(activeTabId, {
                action: 'WORKFLOW_CLICK_CONTAINER_SAVE',
                target,
              }).catch(() => null);
              if (autoSaveRes?.clicked) {
                runState.logs.push(`[AI Loop] 💾 Auto-triggered Save button ("${autoSaveRes.buttonText || 'Save'}") after selecting option.`);
              }
            } else {
              lastFailureReason = selRes?.error || 'Option not found in dropdown';
            }
          } else if (aiDecision.action === 'check') {
            const chkRes = await sendWorkflowStepToTab(activeTabId, {
              type: 'check',
              target,
              checked: true,
              name: `AI Check: ${targetName || target.selector}`,
            }).catch(err => ({ success: false, error: err.message }));

            if (chkRes?.success !== false) {
              actionSuccess = true;
              await new Promise(r => setTimeout(r, 400));
              const autoSaveRes = await chrome.tabs.sendMessage(activeTabId, {
                action: 'WORKFLOW_CLICK_CONTAINER_SAVE',
                target,
              }).catch(() => null);
              if (autoSaveRes?.clicked) {
                runState.logs.push(`[AI Loop] 💾 Auto-triggered Save button ("${autoSaveRes.buttonText || 'Save'}") after checkbox.`);
              }
            } else {
              lastFailureReason = chkRes?.error || 'Checkbox could not be checked';
            }
          }

          if (actionSuccess) break;
        } catch (execErr) {
          lastFailureReason = execErr.message || String(execErr);
        }

        if (!actionSuccess && attempt < MAX_ATTEMPTS) {
          runState.logs.push(`[AI Retry] ⚠️ Attempt ${attempt}/${MAX_ATTEMPTS} failed: ${lastFailureReason}. Retrying in 1s...`);
          await updateTabHud(activeTabId, {
            workflowName: runState.workflowName,
            stepIndex: runState.stepIndex || 0,
            totalSteps: runState.stepCount || 1,
            stepName: step.name || 'AI Chat Step',
            status: 'running',
            elementIndex: elemNumber,
            totalElements: total,
            question: targetQuestion ? targetQuestion.slice(0, 150) : undefined,
            actionTaken: `⚠️ Retry ${attempt}/${MAX_ATTEMPTS}: ${lastFailureReason}...`,
          });
          await chrome.storage.local.set({ workflowRunState: runState });
          await new Promise(r => setTimeout(r, 1000));
        }
      }

      if (!actionSuccess) {
        runState.logs.push(`[AI Loop] ⚠️ All ${MAX_ATTEMPTS} attempts failed on Element ${elemNumber}: ${lastFailureReason}`);
        await chrome.storage.local.set({ workflowRunState: runState });
      }

      actionHistory.push({
        round,
        elementNumber: elemNumber,
        action: aiDecision.action,
        target: targetName || target.selector,
        value: aiDecision.value,
        success: actionSuccess,
      });

      // Brief pause between elements
      await new Promise(r => setTimeout(r, 500));

      // Refresh activeTabId in case action switched tab or navigated
      const valid = await getValidTab(activeTabId);
      if (!valid || isAllCareerPageTab(valid)) {
        if (isProcessStopped()) {
          throw new Error('Auto Apply was stopped by user.');
        }
        activeTabId = await ensureActiveTab(activeTabId, null, runState);
      }
    }

    // 5. POST-ROUND DOM REACTION & CONVERSATIONAL LOOP VERIFICATION
    // Check if Element 2 (or last element / chat container) closed or disappeared
    const lastTarget = targets[targets.length - 1];
    const closeCheck = await chrome.tabs.sendMessage(activeTabId, {
      action: 'WORKFLOW_CONTAINER_DISAPPEARED',
      target: lastTarget,
    }).catch(() => ({ disappeared: false }));

    if (closeCheck?.disappeared) {
      runState.logs.push(`[AI Loop] 🏁 Element 2 / Chatbot container closed! Workflow application submitted successfully.`);
      await updateTabHud(activeTabId, {
        workflowName: runState.workflowName,
        stepIndex: runState.stepIndex || 0,
        totalSteps: runState.stepCount || 1,
        stepName: step.name || 'AI Chat Step',
        status: 'completed',
        actionTaken: '✅ Application submitted / chatbot closed.',
      });
      await chrome.storage.local.set({ workflowRunState: runState });
      return { success: true, activeTabId, actionHistory };
    }

    // If single round configured, exit loop
    if (MAX_ROUNDS === 1) {
      break;
    }

    // Element 2 is STILL OPEN: Wait for page reaction before proceeding to next question!
    runState.logs.push(`[AI Loop] ⏳ Element 2 remains open. Waiting for page reaction / next chatbot question...`);
    await updateTabHud(activeTabId, {
      workflowName: runState.workflowName,
      stepIndex: runState.stepIndex || 0,
      totalSteps: runState.stepCount || 1,
      stepName: step.name || 'AI Chat Step',
      status: 'running',
      actionTaken: '⏳ Waiting for page reaction / next chatbot question...',
    });
    await chrome.storage.local.set({ workflowRunState: runState });

    const reactionRes = await chrome.tabs.sendMessage(activeTabId, {
      action: 'WORKFLOW_WAIT_REACTION',
      questionTarget: targets[0],
      inputTarget: lastTarget,
      previousQuestion: lastRecordedQuestion,
      timeoutMs: 8000,
    }).catch(() => null);

    if (reactionRes?.containerClosed) {
      runState.logs.push(`[AI Loop] 🏁 Chat container closed while waiting for reaction. Completed!`);
      await updateTabHud(activeTabId, {
        workflowName: runState.workflowName,
        stepIndex: runState.stepIndex || 0,
        totalSteps: runState.stepCount || 1,
        stepName: step.name || 'AI Chat Step',
        status: 'completed',
        actionTaken: '✅ Application submitted / chatbot closed.',
      });
      await chrome.storage.local.set({ workflowRunState: runState });
      return { success: true, activeTabId, actionHistory };
    }

    if (reactionRes?.reacted) {
      runState.logs.push(`[AI Loop] 🔄 Page reacted (${reactionRes.reason || 'new question detected'}). Continuing conversational loop to Round ${round + 1}...`);
      await new Promise(r => setTimeout(r, 600));
      continue; // Move to next round
    } else {
      // No reaction after 8s: Re-commit Save button click as requested by user
      runState.logs.push(`[AI Loop] ⚠️ No page reaction after 8s. Re-committing Save button click / Enter...`);
      await updateTabHud(activeTabId, {
        workflowName: runState.workflowName,
        stepIndex: runState.stepIndex || 0,
        totalSteps: runState.stepCount || 1,
        stepName: step.name || 'AI Chat Step',
        status: 'running',
        actionTaken: '⚠️ No page reaction; re-committing Save button...',
      });
      await chrome.storage.local.set({ workflowRunState: runState });

      await chrome.tabs.sendMessage(activeTabId, {
        action: 'WORKFLOW_CLICK_CONTAINER_SAVE',
        target: lastTarget,
      }).catch(() => { });

      await new Promise(r => setTimeout(r, 2000));

      const recheck = await chrome.tabs.sendMessage(activeTabId, {
        action: 'WORKFLOW_CONTAINER_DISAPPEARED',
        target: lastTarget,
      }).catch(() => ({ disappeared: false }));

      if (recheck?.disappeared) {
        runState.logs.push(`[AI Loop] 🏁 Container closed after re-commit Save. Completed!`);
        return { success: true, activeTabId, actionHistory };
      }
    }
  }

  runState.logs.push(`[AI Loop] 🎉 Completed conversational AI step execution.`);
  await chrome.storage.local.set({ workflowRunState: runState });
  return { success: true, activeTabId, actionHistory };
}


async function sendWorkflowStepToTab(tabId, step, loopIndex = 0, clickMode = 'dom', maxRetries = 3, visit = null, workflowClick = null, previewTabId = null) {
  const msg = {
    action: 'WORKFLOW_EXECUTE_STEP',
    step,
    loopIndex,
    clickMode,
    workflowClick,
  };

  const validTab = await getValidTab(tabId);
  if (!validTab) {
    throw new Error(`No tab with id: ${tabId}`);
  }
  if (visit ? !isVisitRunTab(validTab, visit) : (validTab.id !== previewTabId && isAllCareerPageTab(validTab))) {
    throw new Error(`Cannot execute workflow step on the All Career page tab.`);
  }

  let lastRes = null;
  let lastErr = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (currentBatchController && (currentBatchController.cancelled || !currentBatchController.running)) {
      throw new Error('Process stopped by user.');
    }

    try {
      lastRes = await chrome.tabs.sendMessage(tabId, msg);
      if (lastRes && lastRes.success !== false) {
        return lastRes;
      }
    } catch (err) {
      if (workflowClick && /message (port|channel) closed|frame was removed/i.test(err.message)) throw err;
      lastErr = err;
      try {
        await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
        await new Promise(r => setTimeout(r, 600));
        lastRes = await chrome.tabs.sendMessage(tabId, msg);
        if (lastRes && lastRes.success !== false) {
          return lastRes;
        }
      } catch (injectErr) {
        lastErr = injectErr;
      }
    }

    const hasTarget = step?.target && (step.target.selector || step.target.text || (Array.isArray(step.target.selectors) && step.target.selectors.length > 0));
    if (!hasTarget) break;

    if (attempt < maxRetries) {
      await new Promise(r => setTimeout(r, 650));
    }
  }

  if (lastRes) return lastRes;
  if (lastErr) throw lastErr;
  return { success: false, error: 'Element not found after retry.' };
}

async function countWorkflowTargets(tabId, target) {
  const message = {action:'WORKFLOW_COUNT_TARGETS',target};
  try { return await chrome.tabs.sendMessage(tabId, message); }
  catch {
    await chrome.scripting.executeScript({target:{tabId},files:['content.js']});
    return await chrome.tabs.sendMessage(tabId, message);
  }
}

function workflowCompletionTarget(step) {
  const target = typeof step.target === 'string' ? {selector:step.target} : step.target;
  if (target?.selector || target?.collectionSelector || (Array.isArray(target?.selectors) && target.selectors.some(Boolean)) || target?.text || target?.fingerprint) return target;
  return step.targetSelector ? {selector:step.targetSelector} : null;
}

async function waitForWorkflowCompletionMarker(getTabId, target, waitMs, checkCancelled, checkSubWorkflows) {
  const timeout = Math.max(1000, Math.min(30000, Number(waitMs) || 4000));
  const deadline = Date.now() + timeout;
  const selector = target.selector || target.collectionSelector || (Array.isArray(target.selectors) && target.selectors.find(Boolean));
  do {
    checkCancelled();
    await checkSubWorkflows();
    const tabId = getTabId();
    let visible;
    if (selector) {
      const results = await chrome.scripting.executeScript({
        target: {tabId, allFrames:true},
        args: [selector],
        func: selector => [...document.querySelectorAll(selector)].some(element => {
          const bounds = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return bounds.width > 0 && bounds.height > 0 && style.visibility === 'visible' &&
            style.opacity !== '0' && (element.checkVisibility?.({visibilityProperty:true, opacityProperty:true}) ?? true);
        }),
      });
      visible = results.some(entry => entry.result === true);
    } else {
      const result = await countWorkflowTargets(tabId, target);
      if (!result?.success || !Number.isInteger(result.count)) throw new Error('Could not check the recorded completion element.');
      visible = result.count > 0;
    }
    checkCancelled();
    if (visible) return true;
    if (Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 250));
  } while (Date.now() < deadline);
  return false;
}

async function executeWorkflowRun(workflow, initialTabId, stopAfterIndex, variables = {}, keepTabOpen = false, visit = null, preparation = null) {
  const cancellationGeneration = workflowCancellationGeneration;
  const checkCancelled = () => { if (cancellationGeneration !== workflowCancellationGeneration) throw new Error('Workflow stopped by user.'); };
  let activeTabId = initialTabId;
  const steps = Array.isArray(workflow.steps) ? workflow.steps : [];
  const runState = {
    runId: 'run_' + Date.now(),
    status: 'running',
    workflowId: workflow.id,
    workflowName: workflow.name,
    tabId: initialTabId,
    stepIndex: 0,
    stepCount: steps.length,
    ...(visit ? { visit } : {}),
    ...(preparation ? { previewTabId: initialTabId } : {}),
    verifiedSuccessCount: 0,
    verifiedFailureCount: 0,
    variables: { ...(workflow.variables || {}), ...variables },
    stopAfterIndex: typeof stopAfterIndex === 'number' ? stopAfterIndex : undefined,
    startedAt: Date.now(),
    logs: [`Workflow "${workflow.name}" started in tab ${initialTabId}`],
  };
  await chrome.storage.local.set({ workflowRunState: runState });

  const subWorkflows = savedSubWorkflows(workflow).filter(sub => sub?.trigger?.selector && sub.trigger.origin && sub.steps?.length);
  const completedSubWorkflows = new Set();

  async function runTriggeredSubWorkflows(loopFrames) {
    const frame = loopFrames.at(-1);
    if (frame?.awaitingNextItem) return;
    const handled = frame?.completedSubWorkflows ?? completedSubWorkflows;
    while (!currentBatchController?.skipRequested) {
      checkCancelled();
      const pending = subWorkflows.filter(sub => !handled.has(sub.id));
      if (!pending.length) return;
      const [probe] = await chrome.scripting.executeScript({
        target: { tabId: activeTabId },
        func: firstVisibleSubWorkflow,
        args: [pending.map(sub => sub.trigger)],
      }).catch(() => []);
      checkCancelled();
      const sub = pending[probe?.result];
      if (!sub) return;

      handled.add(sub.id);
      runState.subWorkflow = { id: sub.id, name: sub.name, stepIndex: 0, stepCount: sub.steps.length };
      runState.logs.push(`Sub-workflow "${sub.name}" started when ${sub.trigger.label || sub.trigger.selector} appeared.`);
      try {
        await runSteps({ ...sub, resumeId: sub.resumeId || workflow.resumeId }, undefined, true);
        checkCancelled();
        if (runState.status !== 'running') throw new Error(runState.error || 'The recorded steps did not finish.');
        runState.logs.push(`Sub-workflow "${sub.name}" finished. Resuming "${workflow.name}".`);
      } catch (error) {
        throw new Error(`Sub-workflow "${sub.name}": ${error.message}`);
      } finally {
        delete runState.subWorkflow;
        if (cancellationGeneration === workflowCancellationGeneration) await chrome.storage.local.set({ workflowRunState: runState });
      }
    }
  }

  function beginNextLoopItem(frame) {
    frame.awaitingNextItem = false;
    frame.completedSubWorkflows.clear();
  }

  async function runSteps(workflow, stopAfterIndex, isSubWorkflow = false) {
    const steps = Array.isArray(workflow.steps) ? workflow.steps : [];
    const paths = workflowPaths(steps);
    const checkpoint = !isSubWorkflow && typeof stopAfterIndex === 'number' ? checkpointBranches(paths, stopAfterIndex) : null;
    const loopFrames = [];
    const watchTriggers = !isSubWorkflow && subWorkflows.length > 0;
    const checkSubWorkflows = () => watchTriggers ? runTriggeredSubWorkflows(loopFrames) : undefined;
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const settle = ms => watchTriggers ? interruptibleDelay(ms, checkCancelled, async tick => {
      await sleep(tick);
      await checkSubWorkflows();
    }) : sleep(ms);

    async function restoreLoopList(frame) {
      if (activeTabId !== frame.listTabId) {
        await chrome.tabs.remove(activeTabId).catch(() => {});
        activeTabId = await ensureActiveTab(frame.listTabId, frame.listUrl || workflow.startUrl, runState);
        frame.listTabId = activeTabId;
        runState.tabId = activeTabId;
        await chrome.tabs.update(activeTabId, { active: true }).catch(() => {});
        await waitForTabReady(activeTabId);
      } else {
        activeTabId = await ensureActiveTab(activeTabId, frame.listUrl || workflow.startUrl, runState);
      }
      if (frame.listUrl && (await getValidTab(activeTabId))?.url !== frame.listUrl) {
        await chrome.tabs.update(activeTabId, { url: frame.listUrl }).catch(() => {});
        await waitForTabReady(activeTabId);
      }
    }

    function finishLoop(frame) {
      loopFrames.pop();
      if (watchTriggers) {
        const handled = loopFrames.at(-1)?.completedSubWorkflows ?? completedSubWorkflows;
        for (const id of frame.completedSubWorkflows) handled.add(id);
      }
    }

    async function missingRecordedTarget(step, loopIndex) {
      if (!workflowTargets(step)) return false;
      const deadline = Date.now() + 2000;
      do {
        checkCancelled();
        const [visible] = await probeRecordedSteps(activeTabId, [step], loopIndex, false);
        if (visible !== false) return false;
        if (Date.now() >= deadline) return true;
        await settle(230);
      } while (true);
    }

    let pendingDelayStep = null;
    let retriedMissingStep = -1;
    const checkCompletion = async (step, condition, context) => {
      const label = step.name || 'Selected success element';
      const visible = await waitForWorkflowCompletionMarker(() => activeTabId, condition, step.waitMs, checkCancelled, checkSubWorkflows);
      if (isSubWorkflow) return visible;
      if (visible) {
        runState.verifiedSuccessCount++;
        runState.logs.push(`${context}: completion element appeared (${label}).`);
      } else {
        runState.verifiedFailureCount++;
        runState.logs.push(`${context}: completion element did not appear (${label}).`);
      }
      await chrome.storage.local.set({ workflowRunState: runState });
      return visible;
    };
    const consumeStepDelay = async () => {
      if (!pendingDelayStep) return;
      const ms = Number(pendingDelayStep.delayAfterMs || 0);
      if (!Number.isFinite(ms) || ms < 0 || ms > 86400000) throw new Error('Invalid workflow step delay (maximum 24 hours).');
      if (ms) {
        runState.logs.push(`Waiting ${ms / 1000} seconds after ${pendingDelayStep.name || pendingDelayStep.type}`);
        await chrome.storage.local.set({ workflowRunState: runState });
        await interruptibleDelay(ms, checkCancelled, async tick => {
          await sleep(tick);
          await chrome.storage.local.get('workflowRunState');
          await checkSubWorkflows();
        });
      }
      pendingDelayStep = null;
    };
    let next;

    async function finishPreparation(index) {
      if (isSubWorkflow || !preparation || index !== stopAfterIndex) return false;
      await consumeStepDelay();
      checkCancelled();
      if (runState.status !== 'running') throw new Error(runState.error || 'The selected step did not finish.');
      preparation.reached = true;
      return true;
    }

    async function followBranch(index, loopIndex = 0) {
      let entry = checkpoint?.get(index);
      if (entry === undefined && !checkpoint) {
        const candidates = (paths.branches.get(index) || [])
          .filter(path => path.recorded)
          .map(path => path.indices.find(stepIndex => !steps[stepIndex].disabled))
          .filter(stepIndex => stepIndex !== undefined && workflowTargets(steps[stepIndex]));
        if (candidates.length) {
          await consumeStepDelay();
          const deadline = Date.now() + 1500;
          do {
            checkCancelled();
            const matches = await probeRecordedSteps(activeTabId, candidates.map(stepIndex => steps[stepIndex]), loopIndex, true);
            entry = candidates[matches.indexOf(true)];
            if (entry !== undefined || Date.now() >= deadline) break;
            await settle(150);
          } while (true);
        }
      }
      if (entry === undefined) return false;
      runState.logs.push(`Branch after Step ${index + 1}: ${steps[entry].name || steps[entry].type}.`);
      loopFrames.length = 0;
      next = entry;
      return true;
    }

    for (let i = paths.first; i !== undefined; i = next) {
      next = paths.next[i];
      await consumeStepDelay();
      checkCancelled();
      if (typeof stopAfterIndex === 'number' && i > stopAfterIndex) {
        break;
      }

      // Ensure activeTabId is valid and alive before each step
      activeTabId = await ensureActiveTab(activeTabId, workflow.startUrl, runState);

      // Check if user clicked Stop
      if (currentBatchController && currentBatchController.cancelled) {
        runState.status = 'cancelled';
        runState.error = 'Process stopped by user.';
        await chrome.storage.local.set({ workflowRunState: runState });
        await updateTabHud(activeTabId, {
          workflowName: runState.workflowName,
          stepIndex: i,
          totalSteps: steps.length,
          stepName: 'Stopped',
          status: 'cancelled',
          actionTaken: '⏹ Auto Apply stopped by user.',
        });
        return;
      }

      // Check if main All Career tab was closed
      if (currentBatchController && currentBatchController.mainTabId) {
        const mainTab = await getValidTab(currentBatchController.mainTabId);
        if (!mainTab) {
          runState.status = 'cancelled';
          runState.error = 'Main All Career tab closed.';
          await chrome.storage.local.set({ workflowRunState: runState });
          return;
        }
      }

      const sourceStep = steps[i];
      if (!sourceStep) continue;
      if (visit && !isSubWorkflow && i === paths.first && sourceStep.type === 'open_url') {
        if (!sourceStep.disabled) await followBranch(i);
        continue;
      }

      const step = JSON.parse(JSON.stringify(sourceStep));

      // Resolve step variables {{var}}
      if (typeof step.value === 'string' && step.value.includes('{{')) {
        for (const [k, v] of Object.entries(runState.variables)) {
          step.value = step.value.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), v || '');
        }
      }

      if (step.disabled) {
        const frame = loopFrames.at(-1);
        if (frame?.endIndex === i) finishLoop(frame);
        runState.logs.push(`Skipped disabled Step ${i + 1}: ${step.name || step.type}`);
        await chrome.storage.local.set({ workflowRunState: runState });
        continue;
      }

      const activeFrame = loopFrames.at(-1);
      const selector = typeof step.target === 'string' ? step.target : (step.target?.collectionSelector || step.target?.selector || step.targetSelector);
      const loopSelector = activeFrame?.target.collectionSelector || activeFrame?.target.selector;
      const selectsNextItem = watchTriggers && activeFrame?.awaitingNextItem && (step.type === 'open_url' ||
        (step.type === 'click' && (step.target?.useLoopIndex || step.useLoopIndex || (selector && selector === loopSelector) || isNaukriJobClick(step))));
      if (watchTriggers && activeFrame?.awaitingNextItem && !selectsNextItem && !['branch_if', 'loop_start', 'loop_end'].includes(step.type)) {
        beginNextLoopItem(activeFrame);
      }
      if (step.type !== 'open_url') await checkSubWorkflows();
      checkCancelled();

      pendingDelayStep = step;
      const progress = isSubWorkflow ? runState.subWorkflow : runState;
      progress.stepIndex = i;
      const pathLabel = isSubWorkflow ? `Sub-workflow "${workflow.name}": ` : '';
      runState.logs.push(`${pathLabel}Executing Step ${i + 1} of ${steps.length}: ${step.name || step.type}`);
      await chrome.storage.local.set({ workflowRunState: runState });

      const stepDesc = step.type === 'click' ? `Clicking "${step.name || 'button'}"...` : (step.type === 'fill' ? `Typing into "${step.name || 'field'}"...` : `Executing ${step.name || step.type}...`);
      await updateTabHud(activeTabId, {
        workflowName: workflow.name,
        stepIndex: i,
        totalSteps: steps.length,
        stepName: step.name || step.type,
        status: 'running',
        actionTaken: stepDesc,
      });

      // 0. Handle skip_job step or action
      if (step.action === 'skip_job' || step.type === 'skip_job') {
        const reason = step.value || step.name || 'Job skipped by workflow step.';
        runState.logs.push(`[Workflow] ⏭️ Skip job step reached: ${reason}`);
        runState.status = 'skipped';
        runState.error = reason;
        runState.finishedAt = Date.now();
        await chrome.storage.local.set({ workflowRunState: runState });
        await updateTabHud(activeTabId, {
          workflowName: runState.workflowName,
          stepIndex: i,
          totalSteps: steps.length,
          stepName: step.name || 'Job Skipped',
          status: 'skipped',
          actionTaken: `⏭️ Job skipped by workflow: ${reason}`,
        });
        await new Promise(r => setTimeout(r, 2000));
        return;
      }

      // A recorded success element outside a loop ends the regular workflow.
      const completionTarget = ['stop', 'full_end', 'loop_end'].includes(step.type) ? workflowCompletionTarget(step) : null;
      if (step.type === 'stop' || step.action === 'stop' || step.type === 'full_end' ||
          (step.type === 'loop_end' && !loopFrames.length && completionTarget)) {
        if (completionTarget && !await checkCompletion(step, completionTarget, 'Workflow')) {
          throw new Error(`Workflow completion element did not appear: ${step.name || 'selected element'}.`);
        }
        if (isSubWorkflow) return;
        runState.logs.push(`[Workflow] 🛑 Step ${i + 1}: Stop workflow.`);
        runState.status = 'completed';
        runState.applied = runState.verifiedFailureCount === 0;
        runState.message = completionTarget
          ? 'Workflow completion element appeared.'
          : `Workflow stopped cleanly at Step ${i + 1}: ${step.name || 'Stop'}`;
        runState.finishedAt = Date.now();
        await chrome.storage.local.set({ workflowRunState: runState });
        await updateTabHud(activeTabId, {
          workflowName: runState.workflowName,
          stepIndex: i,
          totalSteps: steps.length,
          stepName: step.name || 'Workflow Stopped',
          status: 'completed',
          actionTaken: runState.message,
        });
        await new Promise(r => setTimeout(r, 600));
        if (activeTabId && !isAllCareerPageTab({ id: activeTabId }) && !keepTabOpen && typeof stopAfterIndex !== 'number') {
          chrome.tabs.remove(activeTabId).catch(() => {});
          if (currentBatchController && currentBatchController.currentJobTabId === activeTabId) {
            currentBatchController.currentJobTabId = null;
          }
        }
        return;
      }

      // 1. Handle open_url step
      if (step.type === 'open_url') {
        if (isSubWorkflow) throw new Error('A sub-workflow must start on the current job page.');
        const rawTarget = step.value || (typeof step.target === 'string' ? step.target : step.target?.selector) || workflow.startUrl;
        const targetUrl = normalizeUrl(rawTarget);
        if (visit && !matchesWorkflowVisit({ ...visit, pathPrefix: '/' }, targetUrl)) {
          throw new Error('The recorded URL is outside the visited site.');
        }
        activeTabId = await ensureActiveTab(activeTabId, targetUrl, runState);
        await chrome.tabs.update(activeTabId, { url: targetUrl }).catch(() => { });
        await waitForTabReady(activeTabId, 35000, 1500);
        try {
          await chrome.scripting.executeScript({ target: { tabId: activeTabId }, files: ['content.js'] });
        } catch (_) { }
        if (selectsNextItem) beginNextLoopItem(activeFrame);
        await settle(600);
        if (await finishPreparation(i)) return;
        if (step.stopAfter || (typeof stopAfterIndex === 'number' && i === stopAfterIndex)) {
          runState.status = 'completed';
          runState.message = `Test stopped after Step ${i + 1}: ${step.name || step.type}`;
          runState.finishedAt = Date.now();
          await chrome.storage.local.set({ workflowRunState: runState });
          return;
        }
        if ((checkpoint?.has(i) || !paths.indexById.has(step.connectTo)) && await followBranch(i)) continue;
        next = paths.indexById.get(step.connectTo) ?? next;
        continue;
      }

      // 2. Handle loop_start step
      if (step.type === 'loop_start') {
        activeTabId = await ensureActiveTab(activeTabId, workflow.startUrl, runState);
        const loopId = step.loopId || ('loop_' + i);
        const indices = paths.pathByIndex[i].indices;
        const endIndex = indices[matchLoopEnd(indices.map(index => steps[index]), indices.indexOf(i))] ?? -1;
        if (endIndex < 0) throw new Error(`Loop "${step.name || loopId}" has no matching loop end.`);
        const loopTarget = typeof step.target === 'string' ? { selector: step.target } : (step.target || {});
        let countRes;
        try {
          countRes = await countWorkflowTargets(activeTabId, loopTarget);
        } catch (error) {
          throw new Error(`Could not count loop items: ${error.message}`);
        }
        if (!countRes || countRes.success === false || !Number.isInteger(countRes.count)) throw new Error('Could not count loop items on the page.');
        const count = resolveLoopCount(countRes.count, step.loopCount);
        if (count === 0) {
          if (!isSubWorkflow) runState.emptyLoops = (runState.emptyLoops || 0) + 1;
          runState.logs.push(`Loop "${step.name || loopId}" found no items; skipping its steps.`);
          await chrome.storage.local.set({ workflowRunState: runState });
          if (await finishPreparation(i)) return;
          if (await followBranch(i)) continue;
          next = paths.next[endIndex];
          continue;
        }
        const curTab = await getValidTab(activeTabId);
        const frame = {
          loopId,
          startIndex: i,
          endIndex,
          current: 0,
          count,
          listTabId: activeTabId,
          listUrl: curTab?.url || workflow.startUrl,
          target: loopTarget,
          completedSubWorkflows: new Set(),
        };
        loopFrames.push(frame);
        runState.logs.push(`Loop "${step.name}" initialized for ${count} items. Starting loop iteration 1.`);
        await chrome.storage.local.set({ workflowRunState: runState });
        if (await finishPreparation(i)) return;
        await followBranch(i);
        continue;
      }

      // 3. Handle loop_end step ("Continue to loop step 1")
      if (step.type === 'loop_end') {
        const frame = loopFrames[loopFrames.length - 1];
        if (frame?.endIndex === i) {
          if (!frame.skipCompletionCheck && completionTarget) {
            await checkCompletion(step, completionTarget, `Loop item ${frame.current + 1} of ${frame.count}`);
          }
          if (!isSubWorkflow) runState.processedLoopItems = (runState.processedLoopItems || 0) + 1;
          await chrome.storage.local.set({workflowRunState:runState});
          if (await finishPreparation(i)) return;
          frame.skipCompletionCheck = false;
          let stopAfterCurrent = false;
          if (step.breakWhenVisible?.selector) {
            const result = await countWorkflowTargets(activeTabId, step.breakWhenVisible).catch(() => null);
            if (!result || result.success === false) throw new Error('Could not check the repeat-until element.');
            stopAfterCurrent = Number(result.count) > 0;
            if (stopAfterCurrent) runState.logs.push('Repeat-until condition appeared; finishing the loop.');
          }
          if (!stopAfterCurrent && frame.current + 1 < frame.count) {
            await restoreLoopList(frame);
            frame.restoreList = false;
            frame.current += 1;
            retriedMissingStep = -1;
            frame.awaitingNextItem = watchTriggers;
            runState.logs.push(`Processed loop item ${frame.current} of ${frame.count}. Continuing to loop step 1 for item ${frame.current + 1}...`);
            await chrome.storage.local.set({ workflowRunState: runState });
            next = paths.next[frame.startIndex];
            continue;
          } else {
            // Loop finished
            if (frame.restoreList || activeTabId !== frame.listTabId) await restoreLoopList(frame);
            finishLoop(frame);
            runState.logs.push(`Loop finished (${frame.current + 1} of ${frame.count} items processed).`);
            await chrome.storage.local.set({ workflowRunState: runState });
            await followBranch(i);
            continue;
          }
        }
      }

      // Conditional paths choose between recorded branches based on the current page.
      if (step.type === 'branch_if') {
        const condition = typeof step.target === 'string' ? {selector:step.target} : step.target;
        if (!condition?.selector) throw new Error('Branch needs an observed condition selector.');
        const result = await countWorkflowTargets(activeTabId, condition);
        checkCancelled();
        if (!result || result.success === false || !Number.isInteger(result.count)) throw new Error('Could not inspect the branch condition.');
        if (await finishPreparation(i)) return;
        if (await followBranch(i)) continue;
        const chosenId = result.count > 0 ? step.thenStepId : step.elseStepId;
        const targetIndex = steps.findIndex(candidate => candidate.id === chosenId);
        if (!chosenId || targetIndex <= i) throw new Error('Branch target must refer to a later workflow step.');
        runState.logs.push(`Branch "${step.name || 'condition'}": ${result.count > 0 ? 'element present' : 'element absent'}; continuing to ${chosenId}.`);
        await chrome.storage.local.set({workflowRunState:runState});
        next = targetIndex;
        continue;
      }

      // 4. Ensure target format is compatible with content.js runtime
      if (typeof step.target === 'string') {
        step.target = { selector: step.target, selectors: [step.target], text: step.name || '' };
      } else if (!step.target && step.targetSelector) {
        step.target = { selector: step.targetSelector, selectors: [step.targetSelector], text: step.name || '' };
      } else if (!step.target) {
        step.target = { selector: '', text: step.name || '' };
      }

      // Active loop index calculation
      const activeLoopIndex = activeFrame ? activeFrame.current : 0;
      if (activeFrame && step.type === 'click' && activeFrame.target?.collectionSelector &&
          (step.target?.collectionSelector === activeFrame.target.collectionSelector ||
           step.target?.selector === activeFrame.target.collectionSelector)) {
        step.target.collectionSelector = activeFrame.target.collectionSelector;
        step.target.useLoopIndex = true;
      }
      if (activeFrame && (step.target?.useLoopIndex || step.useLoopIndex || isNaukriJobClick(step))) {
        step.target.useLoopIndex = true;
      }

      // If it's a Naukri click step without collectionIndex, default to the first job (0)
      if (isNaukriJobClick(step) && step.target && step.target.collectionIndex === undefined && !step.target.useLoopIndex) {
        step.target.collectionIndex = 0;
      }

      // 5. Handle AI Fallback / AI Loop step (Sequential one-by-one element execution)
      let targetMissing = false;
      if (step.waitForEnabled) {
        runState.logs.push(`Waiting for target to become enabled: ${step.name || step.type}`);
        await chrome.storage.local.set({workflowRunState:runState});
        try {
          await waitForEnabled(async () => {
            await checkSubWorkflows();
            const response = await chrome.tabs.sendMessage(activeTabId,{action:'WORKFLOW_TARGET_ENABLED',target:step.target,loopIndex:activeLoopIndex});
            if (response?.success === false) throw new Error(response.error || 'Target readiness check failed.');
            return response;
          }, checkCancelled, step.enabledTimeoutMs);
        } catch (error) {
          if (isSubWorkflow || !error.message.startsWith('Conditional enabling timed out:') ||
              (await probeRecordedSteps(activeTabId, [step], activeLoopIndex, false))[0] !== false) throw error;
          targetMissing = true;
        }
      } else if (!isSubWorkflow && !step.waitForElement && !isNaukriJobClick(step) &&
                 ['click', 'fill', 'set_slider', 'select_option', 'dropdown', 'check', 'checkbox', 'multiple_choice'].includes(step.type)) {
        targetMissing = await missingRecordedTarget(step, activeLoopIndex);
      }

      if (step.type === 'ai_fallback' && !targetMissing) {
        const isAiLoop = step.isAiLoop !== false;
        runState.logs.push(`[Workflow] Running AI step "${step.name || 'AI Step'}" (${isAiLoop ? '🔄 AI Loop: 1-by-1' : 'AI step'})...`);
        await chrome.storage.local.set({ workflowRunState: runState });
        activeTabId = await ensureActiveTab(activeTabId, workflow.startUrl, runState);

        // LIVE TEST AI FIRST BEFORE RUNNING AI STEP
        const aiCheck = await verifyActiveAIWorking();
        checkCancelled();
        if (!aiCheck.ok) {
          const errMsg = aiCheck.reason || 'AI is not configured or offline. Please configure your AI settings.';
          runState.logs.push(`[Workflow] ❌ AI Health Check: ${errMsg}`);
          runState.status = 'error';
          runState.error = errMsg;
          runState.finishedAt = Date.now();
          await chrome.storage.local.set({ workflowRunState: runState });
          await updateTabHud(activeTabId, {
            workflowName: runState.workflowName,
            stepIndex: i,
            totalSteps: steps.length,
            stepName: 'AI Config Required',
            status: 'error',
            actionTaken: `⚠️ ${errMsg}`,
            aiUnavailable: true,
            aiErrorText: errMsg,
          });
          console.warn('[BYOK] AI Configuration Required:', errMsg);
          return;
        }

        const aiResult = await executeAIStepOneByOne(activeTabId, step, runState, () => cancellationGeneration !== workflowCancellationGeneration);
        checkCancelled();
        if (isSubWorkflow && runState.status !== 'running') throw new Error(runState.error || 'The AI step did not finish.');
        if (aiResult?.activeTabId) {
          activeTabId = aiResult.activeTabId;
          runState.tabId = activeTabId;
        }

        const waitMs = Math.max(400, Math.min(5000, step.waitMs || 800));
        await settle(waitMs);
        await chrome.storage.local.set({ workflowRunState: runState });

        if (await finishPreparation(i)) return;
        if (step.stopAfter || (typeof stopAfterIndex === 'number' && i === stopAfterIndex)) {
          if (isSubWorkflow) return;
          runState.status = 'completed';
          runState.message = `Test stopped after Step ${i + 1}: ${step.name || step.type}`;
          runState.finishedAt = Date.now();
          await chrome.storage.local.set({ workflowRunState: runState });
          return;
        }
        if ((checkpoint?.has(i) || !paths.indexById.has(step.connectTo)) && await followBranch(i, activeLoopIndex)) continue;
        next = paths.indexById.get(step.connectTo) ?? next;
        continue;
      }

      // 6. Attach resume if step type is attach_resume or file_upload
      if (!targetMissing && (step.type === 'attach_resume' || step.type === 'file_upload')) {
        const resumeStore = await chrome.storage.local.get(['resumes', 'defaultResume', 'uploadedFiles']);
        const resumesList = [
          ...(Array.isArray(resumeStore.resumes) ? resumeStore.resumes : []),
          ...(Array.isArray(resumeStore.uploadedFiles) ? resumeStore.uploadedFiles : []),
        ];

        const stepFileName = (step.fileName || step.value || '').trim().toLowerCase();
        const stepNameLower = (step.name || '').trim().toLowerCase();
        const stepResumeId = (step.resumeId || '').trim();

        // 1. Direct inline file payload if present
        let targetFile = null;
        if (step.filePayload && step.filePayload.data) {
          targetFile = {
            name: step.filePayload.name || step.fileName || 'resume.pdf',
            type: step.filePayload.type || 'application/pdf',
            data: step.filePayload.data,
          };
        }

        // 2. Exact or best match in stored resumes
        if (!targetFile) {
          const matched = resumesList.find(r => {
            const rId = (r.id || '').trim();
            const rName = (r.name || r.fileName || '').trim().toLowerCase();
            const rLabel = (r.label || '').trim().toLowerCase();

            if (stepResumeId && rId === stepResumeId) return true;
            if (stepFileName && (rName === stepFileName || rLabel === stepFileName)) return true;
            if (stepNameLower && rName && (stepNameLower === rName || stepNameLower.includes(rName))) return true;
            return false;
          }) || resumesList.find(r => {
            const rId = (r.id || '').trim();
            return (workflow.resumeId && rId === workflow.resumeId) || (resumeStore.defaultResume && rId === resumeStore.defaultResume);
          }) || resumesList[0];

          if (matched) {
            targetFile = {
              name: matched.name || matched.fileName || step.fileName || 'resume.pdf',
              type: matched.type || 'application/pdf',
              data: matched.data || DEFAULT_FALLBACK_PDF_BASE64,
            };
          } else {
            targetFile = {
              name: step.fileName || 'resume.pdf',
              type: 'application/pdf',
              data: DEFAULT_FALLBACK_PDF_BASE64,
            };
          }
        }

        runState.logs.push(`[Workflow] Uploading resume "${targetFile.name}" (Step ${i + 1})...`);
        await chrome.storage.local.set({ workflowRunState: runState });

        const uploadTarget = step.target || { selector: 'input[type="file"]' };
        if (uploadTarget && !uploadTarget.selector) {
          uploadTarget.selector = 'input[type="file"]';
        }

        const attachMsg = {
          action: 'WORKFLOW_ATTACH_RESUME',
          target: uploadTarget,
          file: targetFile,
          step: { ...step, type: 'attach_resume', target: uploadTarget, file: targetFile },
        };

        try {
          activeTabId = await ensureActiveTab(activeTabId, workflow.startUrl, runState);
          const attachRes = await chrome.tabs.sendMessage(activeTabId, attachMsg);
          if (attachRes?.attached || attachRes?.success) {
            runState.logs.push(`[Workflow] Successfully attached resume "${targetFile.name}".`);
          }
        } catch (tabErr) {
          try {
            activeTabId = await ensureActiveTab(activeTabId, workflow.startUrl, runState);
            await chrome.scripting.executeScript({ target: { tabId: activeTabId }, files: ['content.js'] });
            await new Promise(r => setTimeout(r, 600));
            const attachRes = await chrome.tabs.sendMessage(activeTabId, attachMsg);
            if (attachRes?.attached || attachRes?.success) {
              runState.logs.push(`[Workflow] Attached resume "${targetFile.name}" after content script reinjection.`);
            }
          } catch (retryErr) {
            console.warn('[BYOK] WORKFLOW_ATTACH_RESUME failed:', retryErr);
            throw new Error(`Failed to upload resume "${targetFile.name}": ${retryErr.message}`);
          }
        }

        const waitMs = Math.max(800, Math.min(5000, step.waitMs || 800));
        await settle(waitMs);
        await chrome.storage.local.set({ workflowRunState: runState });
      } else {
        // Normal step execution (click, fill, select_option, checkbox, multiple_choice, etc.)
        const isNaukri = isNaukriJobClick(step);
        activeTabId = await ensureActiveTab(activeTabId, workflow.startUrl, runState);
        const clickTab = workflowTargets(step)?.site === 'youtube-skip-ad' ? await getValidTab(activeTabId) : null;
        const skipAd = Boolean(clickTab?.url && /(^|\.)youtube(?:-nocookie)?\.com$/i.test(new URL(clickTab.url).hostname));
        const executeStep = () => {
          if (skipAd) return clickYouTubeSkip(activeTabId, {checkCancelled});
          const dispatch = navigation => sendWorkflowStepToTab(activeTabId, step, activeLoopIndex, isNaukri && !visit ? 'mouse' : 'dom', 3, visit, navigation, runState.previewTabId);
          return step.type === 'click' && !skipAd
            ? executeWorkflowClick(activeTabId, dispatch, { allowedOrigin: visit?.origin, checkCancelled })
            : dispatch();
        };

        let execRes = targetMissing ? { success: false, error: 'The recorded element is missing.' } : null;
        let stepErr = null;
        try {
          if (!targetMissing) execRes = await executeStep();
        } catch (err) {
          stepErr = err;
        }
        checkCancelled();

        if (currentBatchController && currentBatchController.cancelled) {
          runState.status = 'cancelled';
          runState.error = 'Process stopped by user.';
          await chrome.storage.local.set({ workflowRunState: runState });
          return;
        }

        if (stepErr && (/no tab with id|receiving end does not exist/i.test(stepErr.message) ||
            (step.type !== 'click' && /closed/i.test(stepErr.message)))) {
          runState.logs.push(`[BYOK] Connection to tab ${activeTabId} lost. Re-establishing connection...`);
          await chrome.storage.local.set({ workflowRunState: runState }).catch(() => { });
          activeTabId = await ensureActiveTab(activeTabId, workflow.startUrl, runState);
          await waitForTabReady(activeTabId);
          try {
            await chrome.scripting.executeScript({ target: { tabId: activeTabId }, files: ['content.js'] });
            await new Promise(r => setTimeout(r, 500));
          } catch (_) { }
          try {
            execRes = await executeStep();
            stepErr = null;
          } catch (retryErr) {
            stepErr = retryErr;
          }
        }

        if (execRes?.navigationError) throw new Error(execRes.navigationError);

        // Check if step execution failed (either exception or execRes.success === false)
        const stepFailed = Boolean(stepErr || (execRes && execRes.success === false));
        // A failed player input must not fall through to job-portal AI recovery.
        if (skipAd && stepFailed) throw stepErr || new Error(execRes?.error || 'YouTube Skip did not complete.');

        if (stepFailed) {
          if (isSubWorkflow && !step.onError) {
            throw new Error(`${step.name || step.type}: ${stepErr?.message || execRes?.error || 'Element not found.'}`);
          }
          console.warn(`[Workflow] Step ${i + 1} ("${step.name || step.type}") execution failed:`, stepErr?.message || execRes?.error || 'Element not found.');

          // 1. Run 3-attempt deterministic check for Already Applied or Job Closed
          let jobStatus = { status: 'open' };
          for (let att = 1; att <= 3; att++) {
            if (currentBatchController && (currentBatchController.cancelled || !currentBatchController.running)) break;
            jobStatus = await checkJobPageStatus(activeTabId);
            if (jobStatus.status === 'already_applied' || jobStatus.status === 'closed') {
              break;
            }
            if (att < 3) await new Promise(r => setTimeout(r, 450));
          }

          if (jobStatus.status === 'already_applied') {
            if (activeFrame && activeFrame.endIndex < steps.length) {
              runState.logs.push(`[Workflow] Already applied; skipping this item and continuing the loop: ${jobStatus.reason}`);
              activeFrame.skipCompletionCheck = true;
              await chrome.storage.local.set({workflowRunState:runState});
              next = activeFrame.endIndex;
              continue;
            }
            runState.logs.push(`[Workflow] ℹ️ Job already applied: ${jobStatus.reason}`);
            runState.status = 'completed';
            runState.alreadyApplied = true;
            runState.message = 'Job was already applied previously on this portal.';
            runState.finishedAt = Date.now();
            await chrome.storage.local.set({ workflowRunState: runState });
            await updateTabHud(activeTabId, {
              workflowName: runState.workflowName,
              stepIndex: i,
              totalSteps: steps.length,
              stepName: 'Already Applied',
              status: 'completed',
              actionTaken: '✅ Already applied: "<span id="already-applied">Applied</span>" detected. Skipping to next job...',
            });
            await new Promise(r => setTimeout(r, 2000));
            return;
          }

          if (jobStatus.status === 'closed') {
            if (activeFrame && activeFrame.endIndex < steps.length) {
              runState.logs.push(`[Workflow] Job closed; skipping this item and continuing the loop: ${jobStatus.reason}`);
              activeFrame.skipCompletionCheck = true;
              await chrome.storage.local.set({workflowRunState:runState});
              next = activeFrame.endIndex;
              continue;
            }
            runState.logs.push(`[Workflow] ⚠️ Job is closed: ${jobStatus.reason}`);
            runState.status = 'skipped';
            runState.error = 'Job posting is expired or closed.';
            runState.finishedAt = Date.now();
            await chrome.storage.local.set({ workflowRunState: runState });
            await updateTabHud(activeTabId, {
              workflowName: runState.workflowName,
              stepIndex: i,
              totalSteps: steps.length,
              stepName: 'Job Closed',
              status: 'skipped',
              actionTaken: '⚠️ Job posting is closed or expired. Moving to next job...',
            });
            await new Promise(r => setTimeout(r, 2000));
            return;
          }

          // 2. Check if node failure policy is "check_expired_skip"
          if (step.onError === 'check_expired_skip') {
            if (activeFrame && activeFrame.endIndex < steps.length) {
              runState.logs.push('[Workflow] Apply step unavailable; skipping this item and continuing the loop.');
              activeFrame.skipCompletionCheck = true;
              await chrome.storage.local.set({workflowRunState:runState});
              next = activeFrame.endIndex;
              continue;
            }
            runState.logs.push(`[Workflow] ⚡ Node failure policy: Element not found and check_expired_skip set. Skipping this job cleanly.`);
            runState.status = 'skipped';
            runState.error = 'Job expired or apply button unavailable.';
            runState.finishedAt = Date.now();
            await chrome.storage.local.set({ workflowRunState: runState });
            await updateTabHud(activeTabId, {
              workflowName: runState.workflowName,
              stepIndex: i,
              totalSteps: steps.length,
              stepName: 'Job Skipped',
              status: 'skipped',
              actionTaken: '⚡ Apply button not available / job expired. Skipping to next job...',
            });
            await new Promise(r => setTimeout(r, 2000));
            return;
          }

          // 3. Check if node failure policy is "branch" or if an alternative branch node is configured
          let branchIdx = -1;
          if (step.onError === 'branch' && step.branchStepId) {
            branchIdx = steps.findIndex(s => s.id === step.branchStepId);
          }
          if (branchIdx === -1) {
            const parentForkId = steps[paths.previous[i]]?.id;
            const altBranch = steps.find(s =>
              !s.branchId && s.id !== step.id && (
                s.branchForStepId === step.id ||
                (s.branchParentId && s.branchParentId === parentForkId) ||
                (s.branchSlot !== undefined && s.branchSlot === i)
              )
            );
            if (altBranch) {
              branchIdx = steps.indexOf(altBranch);
            }
          }

          if (branchIdx !== -1) {
            const branchStep = steps[branchIdx];
            runState.logs.push(`[Workflow] 🌿 If-Else Switch: Element for Step ${i + 1} ("${step.name || step.type}") not found. Branching to Step ${branchIdx + 1} ("${branchStep.name || branchStep.type}").`);
            await chrome.storage.local.set({ workflowRunState: runState });
            await updateTabHud(activeTabId, {
              workflowName: runState.workflowName,
              stepIndex: i,
              totalSteps: steps.length,
              stepName: 'Branch Taken',
              status: 'running',
              actionTaken: `🌿 Main element missing ➔ Taking branch: Step ${branchIdx + 1} ("${branchStep.name || branchStep.type}")...`,
            });
            await new Promise(r => setTimeout(r, 600));
            next = branchIdx;
            continue;
          }

          // 4. Check if node failure policy is "skip"
          if (step.onError === 'skip') {
            runState.logs.push(`[Workflow] ⏭️ Skipping Step ${i + 1} per node failure policy.`);
            await chrome.storage.local.set({ workflowRunState: runState });
            await updateTabHud(activeTabId, {
              workflowName: runState.workflowName,
              stepIndex: i,
              totalSteps: steps.length,
              stepName: step.name || step.type,
              status: 'running',
              actionTaken: `⏭️ Step ${i + 1} element missing; skipping to next step...`,
            });
            await new Promise(r => setTimeout(r, 500));
            continue;
          }

          // Check the remaining actions on this path before asking AI to recover.
          const missing = targetMissing || /workflow element did not appear|workflow element is not visible|element not found after retry/i.test(execRes?.error || '');
          if (missing && !isSubWorkflow && !selectsNextItem) {
            await checkSubWorkflows();
            activeTabId = await ensureActiveTab(activeTabId, workflow.startUrl, runState);
            const limit = step.stopAfter ? i : Math.min(activeFrame?.endIndex ?? steps.length - 1, stopAfterIndex ?? steps.length - 1);
            const candidates = laterWorkflowSteps(steps, i, limit);
            const matches = await probeRecordedSteps(activeTabId, [step, ...candidates.map(index => steps[index])], activeLoopIndex, true);
            checkCancelled();
            if (matches[0] && targetMissing && retriedMissingStep !== i) {
              retriedMissingStep = i;
              pendingDelayStep = null;
              next = i;
              continue;
            }
            const later = candidates[matches.slice(1).indexOf(true)];
            if (later !== undefined) {
              runState.logs.push(`Step ${i + 1} target is missing. Continuing with Step ${later + 1}: ${steps[later].name || steps[later].type}.`);
              pendingDelayStep = null;
              next = later;
              continue;
            }
          }

          // 5. Attempt AI fallback
          let aiFallbackRes = null;
          try {
            aiFallbackRes = await executeAIStepForMissingElement(activeTabId, step, runState, checkCancelled);
          } catch (fallbackErr) {
            console.warn('[Workflow] AI fallback attempt caught:', fallbackErr);
          }
          checkCancelled();

          if (aiFallbackRes?.success) {
            runState.logs.push(`[Workflow] ✅ Step ${i + 1} resolved via AI fallback.`);
            await chrome.storage.local.set({ workflowRunState: runState });
            continue;
          }

          // 6. Fail with clear diagnostics
          const aiCheck = await verifyActiveAIWorking();
          const reason = !aiCheck.ok ? aiCheck.reason : (aiFallbackRes?.reason || stepErr?.message || execRes?.error || 'Element not found on page.');
          const msg = !aiCheck.ok ? aiCheck.reason : `Element "${step.name || step.type}" not found. ${reason}`;
          runState.logs.push(`[Workflow] ⚠️ ${msg}`);
          runState.error = msg;
          runState.status = 'error';
          runState.finishedAt = Date.now();
          await chrome.storage.local.set({ workflowRunState: runState });
          await updateTabHud(activeTabId, {
            workflowName: runState.workflowName,
            stepIndex: i,
            totalSteps: steps.length,
            stepName: !aiCheck.ok ? 'AI Config Required' : (step.name || step.type),
            status: 'error',
            actionTaken: `⚠️ ${msg}`,
            aiUnavailable: !aiCheck.ok,
            aiErrorText: !aiCheck.ok ? aiCheck.reason : undefined,
          });
          if (!aiCheck.ok) {
            console.warn('[BYOK] AI Configuration Required:', msg);
            return;
          }
          throw new Error(msg);
        }

        if (step.type === 'click') {
          if (execRes?.navigated) {
            runState.logs.push('Followed the click destination in the workflow tab.');
            if (activeFrame && (execRes.retargeted || step.target?.useLoopIndex || step.useLoopIndex)) {
              activeFrame.restoreList = true;
            }
          }
          if (!skipAd && (visit || execRes?.navigated)) await settle(400);
          activeTabId = await ensureActiveTab(activeTabId, workflow.startUrl, runState);
        } else {
          const waitMs = Math.max(350, Math.min(5000, step.waitMs || 500));
          await settle(waitMs);
          activeTabId = await ensureActiveTab(activeTabId, workflow.startUrl, runState);
        }
      }

      checkCancelled();
      if (selectsNextItem) beginNextLoopItem(activeFrame);
      if (await finishPreparation(i)) return;
      if (checkpoint?.has(i) && await followBranch(i, activeLoopIndex)) continue;
      // Check for success connection jumping (step.connectTo)
      if (step.connectTo && step.connectTo !== '') {
        const targetIdx = steps.findIndex(s => s.id === step.connectTo);
        if (targetIdx !== -1) {
          runState.logs.push(`[Workflow] 🔀 Connecting from Step ${i + 1} to Step ${targetIdx + 1}: ${steps[targetIdx].name || steps[targetIdx].type}`);
          await chrome.storage.local.set({ workflowRunState: runState });
          next = targetIdx;
          continue;
        }
      }

      if (step.stopAfter || (typeof stopAfterIndex === 'number' && i === stopAfterIndex)) {
        if (isSubWorkflow) return;
        runState.status = 'completed';
        runState.message = `Test stopped after Step ${i + 1}: ${step.name || step.type}`;
        runState.finishedAt = Date.now();
        await chrome.storage.local.set({ workflowRunState: runState });
        return;
      }
      await followBranch(i, activeLoopIndex);
    }

    await consumeStepDelay();
    await checkSubWorkflows();
    checkCancelled();
  }

  try {
    activeTabId = await ensureActiveTab(activeTabId, workflow.startUrl, runState);
    // Visit runs start only after an enabled target was found in this document.
    // Reapplying page-load/SPA delays here makes short-lived controls disappear.
    if (!visit) {
      await waitForTabReady(activeTabId);
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    checkCancelled();
    await runSteps(workflow, stopAfterIndex);
    if (runState.status !== 'running') return;
    checkCancelled();
    runState.status = 'completed';
    runState.message = runState.verifiedFailureCount
      ? `Workflow finished with ${runState.verifiedSuccessCount} successful and ${runState.verifiedFailureCount} failed completion checks.`
      : runState.emptyLoops ? `Workflow finished; ${runState.emptyLoops} loop(s) had no matching items. See the run log.` : 'Workflow completed successfully!';
    runState.finishedAt = Date.now();
    runState.logs.push(runState.message);
    const { historyRetentionDays: retDaysSuccess } = await chrome.storage.local.get('historyRetentionDays').catch(() => ({}));
    if (retDaysSuccess === 0) {
      await chrome.storage.local.set({ workflowRunState: null });
    } else {
      await chrome.storage.local.set({ workflowRunState: runState });
    }

    await updateTabHud(activeTabId, {
      workflowName: runState.workflowName,
      stepIndex: steps.length - 1,
      totalSteps: steps.length,
      stepName: 'Workflow Completed',
      status: 'completed',
      actionTaken: runState.message,
    });
    setTimeout(async () => {
      const latest = (await chrome.storage.local.get('workflowRunState')).workflowRunState;
      // An earlier ad's completion timer must not hide a newer run's indicator.
      if (!latest || latest.runId === runState.runId) removeTabHud(activeTabId);
    }, visit ? 1200 : 3000);
  } catch (err) {
    const isSkipped = currentBatchController?.skipRequested ||
      /skipped|clicked 3 times|infinite loop/i.test(err?.message || '');
    if (isSkipped) {
      console.log('[BYOK] Workflow execution skipped for this job:', err?.message || '');
      runState.status = 'skipped';
      runState.error = err?.message || 'Job skipped.';
      await chrome.storage.local.set({ workflowRunState: runState }).catch(() => { });
      setTimeout(() => removeTabHud(activeTabId), 3500);
      return;
    }

    const isCancelled = currentBatchController?.cancelled ||
      /stopped by user|cancelled by user|closed by user/i.test(err?.message || '');
    if (isCancelled) {
      console.log('[BYOK] Workflow execution stopped/cancelled cleanly.');
      runState.status = 'cancelled';
      runState.error = 'Process stopped by user.';
      const latest = await chrome.storage.local.get('workflowRunState').catch(() => ({}));
      if (latest.workflowRunState?.runId === runState.runId) await chrome.storage.local.set({ workflowRunState: runState }).catch(() => { });
      setTimeout(() => removeTabHud(activeTabId), 1500);
      return;
    }

    const isAiErr = /omniroute|api key|ai health|ai not working|127\.0\.0\.1:20128/i.test(err?.message || String(err) || runState.error || '');
    if (isAiErr) {
      console.warn('[BYOK] AI Configuration Notice:', err?.message || String(err));
    } else {
      console.error('[BYOK] Workflow execution error:', err);
    }
    runState.status = 'error';
    runState.error = err instanceof Error ? err.message : String(err);
    runState.finishedAt = Date.now();
    runState.logs.push(`Error: ${runState.error}`);
    const { historyRetentionDays: retDaysErr } = await chrome.storage.local.get('historyRetentionDays').catch(() => ({}));
    if (retDaysErr === 0) {
      await chrome.storage.local.set({ workflowRunState: null });
    } else {
      await chrome.storage.local.set({ workflowRunState: runState });
    }

    await updateTabHud(activeTabId, {
      workflowName: runState.workflowName,
      stepIndex: runState.stepIndex || 0,
      totalSteps: steps.length,
      stepName: isAiErr ? 'AI Config Required' : 'Execution Error',
      status: 'error',
      actionTaken: isAiErr ? `⚠️ ${runState.error}` : runState.error,
      aiUnavailable: isAiErr,
      aiErrorText: isAiErr ? runState.error : undefined,
    });
  }
}

// ═══════════════════════════════════════════════════════════════════
// BATCH AUTO APPLY ENGINE (PORTAL WORKFLOW STUDIO & AI ORCHESTRATOR)
// ═══════════════════════════════════════════════════════════════════

let currentBatchController = null;
const pendingWorkflowVisits = new Map();

function isVisitRunTab(tab, visit) {
  return tab?.id === visit.tabId && matchesWorkflowVisit({ ...visit, pathPrefix: '/' }, tab.pendingUrl || tab.url);
}

async function probeRecordedSteps(tabId, steps, loopIndex, requireEnabled, documentId) {
  const probes = steps.map(step => ({ type: step.type, target: workflowTargets(step), requireEnabled, exactTarget: Boolean(documentId) }));
  try {
    const target = documentId ? { tabId, documentIds: [documentId] } : { tabId };
    const [response] = await chrome.scripting.executeScript({ target, func: checkRecordedTargets, args: [probes, loopIndex] });
    return response?.result || [];
  } catch { return []; }
}

async function scheduleWorkflowVisit(details) {
  const { tabId, documentId, documentLifecycle, frameId, url } = details;
  if (frameId !== 0 || !documentId || (documentLifecycle && documentLifecycle !== 'active') || !/^https?:/i.test(url)) return;
  const generation = (pendingWorkflowVisits.get(tabId) || 0) + 1;
  pendingWorkflowVisits.set(tabId, generation);
  const { [WORKFLOWS_KEY]: workflows = [] } = await chrome.storage.local.get(WORKFLOWS_KEY);
  const recording = await getSessionRecording();
  const probes = [];
  if (!recording) for (const workflow of workflows) {
    try {
      const entry = visitEntryStep(workflow);
      if (isWorkflowVisitActive(workflow) && entry && matchesWorkflowVisit(workflowVisitScope(workflow), url))
        probes.push({ id: workflow.id, type: entry.type, target: workflowTargets(entry), requireEnabled: true, exactTarget: true });
    } catch {}
  }
  if (pendingWorkflowVisits.get(tabId) !== generation) return;
  await chrome.scripting.executeScript({ target: { tabId, documentIds: [documentId] },
    func: checkRecordedTargets, args: [probes, 0, true] }).catch(() => {});
}

async function runWorkflowVisit(tabId, documentId, readyIds) {
  if (standaloneWorkflowRunning || currentBatchController || await getSessionRecording()) return false;
  if (standaloneWorkflowRunning || currentBatchController) return false;
  standaloneWorkflowRunning = true;
  try {
    const ledgerKey = 'workflowVisit:' + tabId;
    const { [WORKFLOWS_KEY]: workflows = [] } = await chrome.storage.local.get(WORKFLOWS_KEY);
    for (const original of workflows) {
      if (!readyIds.includes(original.id)) continue;
      const tab = await getValidTab(tabId);
      const frame = await chrome.webNavigation.getFrame({ tabId, frameId: 0 }).catch(() => null);
      if (!tab?.active || frame?.documentId !== documentId || await getSessionRecording()) return false;
      const { [WORKFLOWS_KEY]: saved = [] } = await chrome.storage.local.get(WORKFLOWS_KEY);
      const workflow = saved.find(item => item.id === original.id);
      if (!isWorkflowVisitActive(workflow)) continue;
      const scope = workflowVisitScope(workflow);
      const entry = visitEntryStep(workflow);
      if (!entry || !matchesWorkflowVisit(scope, frame.url)) continue;
      const { [ledgerKey]: previous } = await chrome.storage.session.get(ledgerKey);
      const visited = previous?.documentId === documentId ? previous.workflows : [];
      if (workflow.visit.repeat !== true && visited.includes(workflow.id)) continue;
      if (!(await probeRecordedSteps(tabId, [entry], 0, true, documentId))[0]) continue;
      await chrome.storage.session.set({ [ledgerKey]: { documentId, workflows: [...new Set([...visited, workflow.id])] } });
      await executeWorkflowRun(workflow, tabId, undefined, {}, true, { ...scope, tabId });
      const final = await chrome.webNavigation.getFrame({ tabId, frameId: 0 }).catch(() => null);
      if (final?.documentId && final.documentId !== documentId) {
        await chrome.storage.session.set({ [ledgerKey]: { documentId: final.documentId, workflows: [workflow.id] } });
        break;
      }
    }
    return true;
  } finally { standaloneWorkflowRunning = false; }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.action !== 'WORKFLOW_VISIT_READY') return;
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.tab?.id || !sender.documentId ||
      !Array.isArray(message.workflowIds) || message.workflowIds.length > 200) {
    respond({ success: false }); return;
  }
  runWorkflowVisit(sender.tab.id, sender.documentId, message.workflowIds)
    .then(success => respond({ success }), error => respond({ success: false, error: error.message }));
  return true;
});

const refreshVisitTab = async tabId => {
  const frame = await chrome.webNavigation.getFrame({ tabId, frameId: 0 }).catch(() => null);
  if (frame) await scheduleWorkflowVisit({ ...frame, tabId, frameId: 0 });
};
chrome.webNavigation.onCompleted.addListener(scheduleWorkflowVisit);
chrome.webNavigation.onHistoryStateUpdated.addListener(scheduleWorkflowVisit);
chrome.webNavigation.onReferenceFragmentUpdated.addListener(scheduleWorkflowVisit);
chrome.tabs.onActivated.addListener(({ tabId }) => { refreshVisitTab(tabId).catch(() => {}); });
let visitRefreshTimer;
chrome.storage.onChanged.addListener((changes, area) => {
  if (!((area === 'local' && (changes[WORKFLOWS_KEY] || changes.workflowRecordingActive)) ||
        (area === 'session' && changes[RECORDING_KEY]))) return;
  clearTimeout(visitRefreshTimer);
  visitRefreshTimer = setTimeout(async () => {
    const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
    await Promise.all(tabs.map(tab => refreshVisitTab(tab.id).catch(() => {})));
  }, 100);
});
chrome.tabs.onRemoved.addListener(tabId => {
  pendingWorkflowVisits.delete(tabId);
  chrome.storage.session.remove('workflowVisit:' + tabId).catch(() => {});
});
chrome.tabs.query({ active: true, url: ['http://*/*', 'https://*/*'] })
  .then(tabs => Promise.all(tabs.map(tab => refreshVisitTab(tab.id)))).catch(() => {});

function normalizeSearchText(input) {
  if (!input) return '';
  let str = String(input);
  try {
    str = decodeURIComponent(str);
  } catch (_) { }
  return str.toLowerCase().replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeSlug(input) {
  if (!input) return '';
  return normalizeSearchText(input).replace(/[^a-z0-9]/g, '');
}

async function loadAllStoredWorkflows() {
  try {
    const store = await chrome.storage.local.get([WORKFLOWS_KEY, 'workflows', 'customWorkflows', 'allWorkflows']);
    const list1 = Array.isArray(store[WORKFLOWS_KEY]) ? store[WORKFLOWS_KEY] : [];
    const list2 = Array.isArray(store.workflows) ? store.workflows : [];
    const list3 = Array.isArray(store.customWorkflows) ? store.customWorkflows : [];
    const list4 = Array.isArray(store.allWorkflows) ? store.allWorkflows : [];

    const combined = [...list1, ...list2, ...list3, ...list4];
    const seen = new Set();
    const unique = [];
    for (const w of combined) {
      if (w && (w.id || w.name)) {
        const key = w.id || w.name;
        if (!seen.has(key)) {
          seen.add(key);
          unique.push(w);
        }
      }
    }
    return unique;
  } catch (err) {
    console.warn('[BYOK] Error loading stored workflows:', err);
    return [];
  }
}

async function verifyActiveAIWorking() {
  try {
    const store = await chrome.storage.local.get(['byok_config', 'apiKeys']);
    const config = store.byok_config || {};
    const apiKeys = Array.isArray(store.apiKeys) ? store.apiKeys : (Array.isArray(config.apiKeys) ? config.apiKeys : []);

    const activeKeyId = config?.activeKeyId;
    const keyConfig = apiKeys.find(k => k.id === activeKeyId && k.enabled !== false) ||
      apiKeys.find(k => k.enabled !== false) || null;

    const provider = keyConfig?.provider || config?.activeProvider || 'omniroute';
    const apiKey = keyConfig?.key || config?.[provider]?.apiKey || config?.[provider]?.key || '';
    const baseUrl = keyConfig?.baseUrl || config?.[provider]?.baseUrl || '';
    const model = keyConfig?.model || config?.[provider]?.model || '';
    const accountId = keyConfig?.accountId || config?.[provider]?.accountId || '';

    // If cloud provider and key is missing:
    const requiresKey = ['openai', 'gemini', 'groq', 'openrouter', 'mistral', 'cohere', 'nvidia', 'cloudflare', 'huggingface'];
    if (requiresKey.includes(provider) && (!apiKey || String(apiKey).trim().length < 4)) {
      return {
        ok: false,
        provider,
        reason: `No API key configured for ${provider.toUpperCase()}. Please configure an AI API key in Extension Settings (⚙️).`,
        needKey: true,
      };
    }

    // ── SPECIFIC FAST CHECK FOR OMNIROUTE (HEAD REQUEST ~50ms, NO 190KB DOWNLOAD) ──
    if (provider === 'omniroute') {
      const cleanUrl = (baseUrl || 'http://127.0.0.1:20128/v1').replace(/\/+$/, '');
      const rootUrl = cleanUrl.replace(/\/v1$/, '') || 'http://127.0.0.1:20128';
      const headers = {};
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

      // 1. Probe /models with HEAD (skips 190KB body, finishes in ~50ms)
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 2000);
        const probeResp = await fetch(`${cleanUrl}/models`, {
          method: 'HEAD',
          signal: controller.signal,
          headers,
        }).catch(() => null);
        clearTimeout(timeoutId);
        if (probeResp && probeResp.status >= 200 && probeResp.status < 400) {
          return { ok: true, provider: 'omniroute', model: model || 'antigravity/gemini-3.6-flash-high' };
        }
      } catch (_) { }

      // 2. Probe root URL with HEAD (returns 307 or 200 in ~50ms)
      try {
        const controllerRoot = new AbortController();
        const timeoutIdRoot = setTimeout(() => controllerRoot.abort(), 2000);
        const probeRoot = await fetch(rootUrl, {
          method: 'HEAD',
          redirect: 'manual',
          signal: controllerRoot.signal,
          headers,
        }).catch(() => null);
        clearTimeout(timeoutIdRoot);
        if (probeRoot && probeRoot.status >= 200 && probeRoot.status < 400) {
          return { ok: true, provider: 'omniroute', model: model || 'antigravity/gemini-3.6-flash-high' };
        }
      } catch (_) { }

      // 3. Fallback between 127.0.0.1 and localhost
      try {
        const altUrl = cleanUrl.includes('127.0.0.1')
          ? cleanUrl.replace('127.0.0.1', 'localhost')
          : cleanUrl.replace('localhost', '127.0.0.1');
        const controllerAlt = new AbortController();
        const timeoutIdAlt = setTimeout(() => controllerAlt.abort(), 2000);
        const probeAlt = await fetch(`${altUrl}/models`, {
          method: 'HEAD',
          signal: controllerAlt.signal,
          headers,
        }).catch(() => null);
        clearTimeout(timeoutIdAlt);
        if (probeAlt && probeAlt.status >= 200 && probeAlt.status < 400) {
          return { ok: true, provider: 'omniroute', model: model || 'antigravity/gemini-3.6-flash-high' };
        }
      } catch (_) { }

      // 4. Fast 1-token POST completion probe
      try {
        const controllerPost = new AbortController();
        const timeoutIdPost = setTimeout(() => controllerPost.abort(), 3000);
        const testPost = await fetch(`${cleanUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({
            model: model || 'antigravity/gemini-3.6-flash-high',
            messages: [{ role: 'user', content: 'hi' }],
            max_tokens: 1,
            stream: false,
          }),
          signal: controllerPost.signal,
        }).catch(() => null);
        clearTimeout(timeoutIdPost);
        if (testPost && testPost.ok) {
          return { ok: true, provider: 'omniroute', model: model || 'antigravity/gemini-3.6-flash-high' };
        }
      } catch (_) { }

      return {
        ok: false,
        provider: 'omniroute',
        reason: 'OmniRoute local server is not running on http://127.0.0.1:20128. Please start the OmniRoute server, or add an AI API key (Gemini, OpenAI, Groq) in Extension Settings (⚙️).',
        needKey: true,
      };
    }

    // ── GENERAL CHECK FOR CLOUD PROVIDERS WITH 15s TIMEOUT ──
    try {
      const testPromise = testApiKeyBackend({ provider, key: apiKey, baseUrl, accountId, model });
      const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('AI health check timed out (15s)')), 15000));
      const testRes = await Promise.race([testPromise, timeoutPromise]);

      if (testRes && testRes.ok) {
        return { ok: true, provider, model };
      } else {
        const errDesc = testRes?.error || 'AI service did not respond';
        return {
          ok: false,
          provider,
          reason: `AI (${provider.toUpperCase()}) test failed: ${errDesc}. Please check your API key in Extension Settings (⚙️).`,
          needKey: true,
        };
      }
    } catch (testErr) {
      const errDesc = testErr.message || String(testErr);
      return {
        ok: false,
        provider,
        reason: `AI (${provider.toUpperCase()}) connection failed: ${errDesc}. Please check your API key in Extension Settings (⚙️).`,
        needKey: true,
      };
    }
  } catch (err) {
    return { ok: false, reason: err.message || 'Error checking AI availability', needKey: true };
  }
}

async function checkHasConfiguredAIKey() {
  try {
    const store = await chrome.storage.local.get(['byok_config', 'apiKeys']);
    const config = store.byok_config || {};
    const apiKeys = Array.isArray(store.apiKeys) ? store.apiKeys : (Array.isArray(config.apiKeys) ? config.apiKeys : []);
    const activeKeyId = config?.activeKeyId;
    const keyConfig = apiKeys.find(k => k.id === activeKeyId && k.enabled !== false) ||
      apiKeys.find(k => k.enabled !== false) || null;
    const provider = keyConfig?.provider || config?.activeProvider || 'omniroute';
    if (provider === 'omniroute' || provider === 'ollama') return true;
    const apiKey = keyConfig?.key || config?.[provider]?.apiKey || config?.[provider]?.key || '';
    return typeof apiKey === 'string' && apiKey.trim().length >= 4;
  } catch (_) {
    return false;
  }
}

function detectJobPortal(job) {
  if (!job) return { name: 'Direct Portal', key: 'custom', domain: '' };

  const rawUrl = String(job.apply_url || job.url || job.link || '');
  const normUrl = normalizeSearchText(rawUrl);
  const normSource = normalizeSearchText(job.source || job.portal || job.platform || job.site || '');
  const normCompany = normalizeSearchText(job.company || '');
  const normTitle = normalizeSearchText(job.title || '');
  const combined = `${normUrl} ${normSource} ${normCompany} ${normTitle}`;

  // 1. Naukri (completely case-insensitive, slug-tolerant)
  if (normUrl.includes('naukri') || normSource.includes('naukri') || combined.includes('naukri')) {
    return { name: 'Naukri', key: 'naukri', domain: 'naukri.com' };
  }

  // 2. Indeed
  if (normUrl.includes('indeed') || normSource.includes('indeed') || combined.includes('indeed')) {
    return { name: 'Indeed', key: 'indeed', domain: 'indeed.com' };
  }

  // 3. LinkedIn
  if (normUrl.includes('linkedin') || normSource.includes('linkedin') || combined.includes('linkedin')) {
    return { name: 'LinkedIn', key: 'linkedin', domain: 'linkedin.com' };
  }

  // 4. Workday
  if (normUrl.includes('workday') || normUrl.includes('myworkdayjobs') || normSource.includes('workday') || combined.includes('workday')) {
    return { name: 'Workday', key: 'workday', domain: 'myworkdayjobs.com' };
  }

  // 5. Internshala
  if (normUrl.includes('internshala') || normSource.includes('internshala') || combined.includes('internshala')) {
    return { name: 'Internshala', key: 'internshala', domain: 'internshala.com' };
  }

  // 6. Unstop
  if (normUrl.includes('unstop') || normSource.includes('unstop') || combined.includes('unstop')) {
    return { name: 'Unstop', key: 'unstop', domain: 'unstop.com' };
  }

  // 7. Foundit / Monster
  if (normUrl.includes('foundit') || normUrl.includes('monster') || normSource.includes('foundit') || combined.includes('foundit')) {
    return { name: 'Foundit', key: 'foundit', domain: 'foundit.in' };
  }

  // 8. Shine
  if (normUrl.includes('shine.com') || normSource.includes('shine') || combined.includes('shine')) {
    return { name: 'Shine', key: 'shine', domain: 'shine.com' };
  }

  // 9. Glassdoor
  if (normUrl.includes('glassdoor') || normSource.includes('glassdoor') || combined.includes('glassdoor')) {
    return { name: 'Glassdoor', key: 'glassdoor', domain: 'glassdoor.com' };
  }

  // 10. Lever
  if (normUrl.includes('lever.co') || normSource.includes('lever')) {
    return { name: 'Lever', key: 'lever', domain: 'lever.co' };
  }

  // 11. Greenhouse
  if (normUrl.includes('greenhouse.io') || normSource.includes('greenhouse')) {
    return { name: 'Greenhouse', key: 'greenhouse', domain: 'greenhouse.io' };
  }

  // 12. SmartRecruiters
  if (normUrl.includes('smartrecruiters') || normSource.includes('smartrecruiters')) {
    return { name: 'SmartRecruiters', key: 'smartrecruiters', domain: 'smartrecruiters.com' };
  }

  // Fallback domain extraction
  try {
    const parsed = new URL(rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    const cleanName = host.split('.')[0];
    return {
      name: cleanName ? (cleanName.charAt(0).toUpperCase() + cleanName.slice(1)) : (job.company || 'Career Portal'),
      key: cleanName || 'custom',
      domain: host,
    };
  } catch (_) {
    return { name: job.company ? `${job.company} Portal` : 'Direct Portal', key: 'custom', domain: '' };
  }
}

function findMatchingWorkflow(workflows, portal, job) {
  if (!Array.isArray(workflows) || workflows.length === 0) return null;

  const pKey = normalizeSlug(portal.key || '');
  const pName = normalizeSlug(portal.name || '');
  const pDomain = normalizeSearchText(portal.domain || '');

  const rawUrl = String(job.apply_url || job.url || job.link || '');
  const normUrl = normalizeSearchText(rawUrl);
  const normSource = normalizeSlug(job.source || job.portal || job.platform || '');
  const normCompany = normalizeSlug(job.company || '');

  // 1. Direct name / slug matching (COMPLETELY CASE-INSENSITIVE)
  // Handles workflows named "NAUKRI", "NAUKRI WORKFLOW", "Naukri", "NAUKRI_AUTO_APPLY"
  let match = workflows.find(w => {
    if (!w || !w.name) return false;
    const wSlug = normalizeSlug(w.name);
    const wText = normalizeSearchText(w.name);

    if (pKey && pKey.length >= 3 && (wSlug.includes(pKey) || wText.includes(pKey))) return true;
    if (pName && pName.length >= 3 && (wSlug.includes(pName) || wText.includes(pName))) return true;
    if (wSlug.length >= 3 && (normUrl.includes(wSlug) || normSource.includes(wSlug))) return true;
    return false;
  });
  if (match) return match;

  // 2. Check workflow startUrl or origin domain
  match = workflows.find(w => {
    if (!w) return false;
    const startUrl = normalizeSearchText(w.startUrl || w.url || '');
    const origin = normalizeSearchText(w.origin || '');
    if (pDomain && pDomain.length >= 4 && (startUrl.includes(pDomain) || origin.includes(pDomain))) return true;
    if (pKey && pKey.length >= 3 && (startUrl.includes(pKey) || origin.includes(pKey))) return true;
    return false;
  });
  if (match) return match;

  // 3. Check workflow tags
  match = workflows.find(w => {
    if (!w || !Array.isArray(w.tags)) return false;
    return w.tags.some(t => {
      const tSlug = normalizeSlug(t);
      return (pKey && tSlug.includes(pKey)) || (pName && tSlug.includes(pName)) || (normSource && tSlug.includes(normSource));
    });
  });
  if (match) return match;

  // 4. Company matching
  if (normCompany && normCompany.length >= 3) {
    match = workflows.find(w => {
      if (!w || !w.name) return false;
      const wSlug = normalizeSlug(w.name);
      return wSlug.includes(normCompany) || normCompany.includes(wSlug);
    });
    if (match) return match;
  }

  // 5. If Naukri job and single workflow exists with relevant name
  if (pKey === 'naukri' || normUrl.includes('naukri') || normSource.includes('naukri')) {
    match = workflows.find(w => {
      if (!w || !w.name) return false;
      const wText = normalizeSearchText(w.name);
      const wStart = normalizeSearchText(w.startUrl || '');
      return wText.includes('naukri') || wStart.includes('naukri');
    });
    if (match) return match;

    if (workflows.length === 1) {
      return workflows[0];
    }
  }

  return null;
}

async function executeAIStepForMissingElement(tabId, step, runState, checkCancelled = () => {}) {
  try {
    const hasAI = await checkHasConfiguredAIKey();
    if (!hasAI) {
      return { success: false, aiUnavailable: true, reason: 'AI API key is not configured in Extension Settings.' };
    }

    runState.logs.push(`[AI Fallback] 🤖 Element "${step.name || step.type}" not found. Requesting AI page inspection...`);
    await updateTabHud(tabId, {
      workflowName: runState.workflowName,
      stepIndex: runState.stepIndex || 0,
      totalSteps: runState.stepCount || 1,
      stepName: step.name || step.type,
      status: 'running',
      actionTaken: `🤖 Element missing: Asking AI to locate "${step.name || step.type}"...`,
    });
    await chrome.storage.local.set({ workflowRunState: runState });

    // 1. Get snapshot of page interactive elements
    const snapshot = await chrome.tabs.sendMessage(tabId, { action: 'GET_ACCESSIBILITY_SNAPSHOT', filter: 'interactive', maxDepth: 8, maxChars: 15000 }).catch(() => null);
    if (!snapshot || !snapshot.pageContent) {
      return { success: false, reason: 'Could not inspect page elements for AI fallback.' };
    }

    // 2. Load candidate profile and custom answers
    const store = await chrome.storage.local.get(['byok_config', 'userProfile', 'customAnswers']);
    const config = store.byok_config || {};
    const profile = store.userProfile || {};

    const prompt = `The automated job workflow tried to execute this step:
Step Name: "${step.name || ''}"
Step Type: "${step.type}"
Expected Target: "${step.target?.selector || step.target?.text || ''}"
${step.value ? `Expected Value to Fill: "${step.value}"` : ''}

However, that exact element was not found on the page (or page structure changed or a popup dialog opened).
Here is the accessibility tree of visible interactive elements currently on the page:
${snapshot.pageContent.slice(0, 10000)}

Candidate Profile:
${JSON.stringify(profile, null, 2)}

INSTRUCTIONS:
1. Identify which interactive element on the page should be interacted with to proceed with this job application (e.g. click "Apply", "Save", "Submit", close an overlay, or type into an input).
2. Choose one ref_id from the tree (e.g. [ref_12]).
3. Return valid JSON only:
\`\`\`json
{
  "ref_id": "ref_X",
  "action": "click" | "type" | "select_option",
  "text": "value if typing",
  "thought": "brief explanation"
}
\`\`\`
`;

    const systemPrompt = "You are an autonomous browser agent resolving missing elements in job applications. Return ONLY the requested JSON block.";
    const aiResponseText = await callActiveAIModel(config, systemPrompt, [{ role: 'user', content: prompt }]);
    const parsed = parseAiActionJson(aiResponseText);

    // Extract ref_id from AI response
    const refMatch = aiResponseText.match(/"ref_id"\s*:\s*"([^"]+)"/) || aiResponseText.match(/ref_\d+/);
    const refId = refMatch ? (refMatch[1] || refMatch[0]) : null;

    if (!refId || !/^ref_\d+$/.test(refId) || !['click', 'type', 'select_option'].includes(parsed?.action)) {
      return { success: false, reason: 'AI could not identify a replacement element on the page.' };
    }

    if (!runState.aiMissingElementClicks) {
      runState.aiMissingElementClicks = {};
    }
    if (parsed.action === 'click' && refId) {
      runState.aiMissingElementClicks[refId] = (runState.aiMissingElementClicks[refId] || 0) + 1;
      if (runState.aiMissingElementClicks[refId] >= 3) {
        const skipMsg = `AI repeatedly clicked button [${refId}] 3 times without page progress. Skipping this job.`;
        runState.logs.push(`[AI Fallback] 🛑 ${skipMsg}`);
        runState.status = 'skipped';
        runState.error = skipMsg;
        await chrome.storage.local.set({ workflowRunState: runState });
        return { success: false, skipped: true, reason: skipMsg };
      }
    }

    runState.logs.push(`[AI Fallback] ⚡ AI chose replacement action: ${parsed.action.toUpperCase()} on [${refId}] (${parsed.reasoning || ''})`);
    await updateTabHud(tabId, {
      workflowName: runState.workflowName,
      stepIndex: runState.stepIndex || 0,
      totalSteps: runState.stepCount || 1,
      stepName: step.name || step.type,
      status: 'running',
      actionTaken: `⚡ AI executing ${parsed.action} on [${refId}]...`,
    });
    await chrome.storage.local.set({ workflowRunState: runState });

    checkCancelled();
    if (runState.visit && !isVisitRunTab(await getValidTab(tabId), runState.visit)) {
      throw new Error('The visited workflow page is no longer available.');
    }
    const value = String(parsed.text ?? parsed.value ?? step.value ?? '');
    // Execute agent action on tab
    const execRes = await chrome.tabs.sendMessage(tabId, {
      action: 'EXECUTE_AGENT_ACTION',
      agentAction: parsed.action,
      ref_id: refId,
      text: value,
      value,
      press_enter: step.pressEnter === true,
    }).catch(err => ({ success: false, error: err.message }));

    if (execRes?.success) {
      runState.logs.push(`[AI Fallback] ✅ AI replacement action executed successfully!`);
      await new Promise(r => setTimeout(r, 1200));
      return { success: true };
    } else {
      return { success: false, reason: execRes?.error || 'AI action execution failed.' };
    }
  } catch (err) {
    return { success: false, reason: err.message || String(err) };
  }
}

function broadcastBatchStatus(controller, latestItem = null) {
  const payload = {
    action: 'ALL_CAREER_BATCH_PROGRESS',
    data: {
      running: controller.running,
      paused: controller.paused,
      total: controller.total,
      currentIndex: controller.currentIndex,
      currentJob: controller.currentJob,
      appliedCount: controller.appliedCount,
      failedCount: controller.failedCount,
      latestItem: latestItem,
    },
  };
  if (controller.mainTabId) chrome.tabs.sendMessage(controller.mainTabId, payload).catch(() => {});
}

function stopBatchAutoApply(reason = 'Process stopped by user.', preserveWorkflowState = false) {
  if (currentBatchController) {
    currentBatchController.cancelled = true;
    currentBatchController.running = false;
    if (currentBatchController.currentJobTabId) {
      chrome.tabs.remove(currentBatchController.currentJobTabId).catch(() => { });
      currentBatchController.currentJobTabId = null;
    }
    broadcastBatchStatus(currentBatchController);
  }
  // Clear workflowRunState in storage
  if (!preserveWorkflowState) chrome.storage.local.set({ workflowRunState: null }).catch(() => { });
  // Remove HUD across all tabs immediately
  chrome.tabs.query({}, (tabs) => {
    (tabs || []).forEach(t => {
      if (t?.id) removeTabHud(t.id);
    });
  });
  return { success: true, stopped: true, reason };
}

async function startBatchAutoApply(jobsList, mainTabId, matchSource) {
  if (!mainTabId || !Array.isArray(jobsList) || jobsList.length === 0) {
    return { success: false, error: 'No jobs provided to apply for.' };
  }

  if (currentBatchController) {
    if (currentBatchController.running && currentBatchController.mainTabId === mainTabId) {
      return {success:true,batchId:currentBatchController.id,total:currentBatchController.total};
    }
    return {success:false,error:'An Auto Apply batch is already running or stopping.'};
  }
  if (standaloneWorkflowRunning) return {success:false,error:'Wait for the current workflow to finish before starting Auto Apply.'};

  const batchId = 'batch_' + Date.now();
  const controller = {
    id: batchId,
    mainTabId: mainTabId,
    currentJobTabId: null,
    running: true,
    paused: false,
    cancelled: false,
    total: jobsList.length,
    currentIndex: 0,
    currentJob: null,
    appliedCount: 0,
    failedCount: 0,
  };
  currentBatchController = controller;

  // Run asynchronously in background
  (async () => {
    try {
      const workflows = await loadAllStoredWorkflows();
      const store = await chrome.storage.local.get('allCareerApplyHistory');
      let history = Array.isArray(store.allCareerApplyHistory) ? store.allCareerApplyHistory : [];

      for (let i = 0; i < jobsList.length; i++) {
        if (controller.cancelled || !controller.running || (currentBatchController && currentBatchController.cancelled)) {
          console.log('[BatchApply] Execution stopped by user.');
          break;
        }

        // Stop if the originating dashboard is closed or navigates away.
        const careerTab = await getValidTab(controller.mainTabId);
        if (!isAllCareerDashboard(careerTab?.url)) {
          console.log('[BatchApply] All Career tab closed. Halting batch execution.');
          controller.cancelled = true;
          controller.running = false;
          break;
        }

        const job = jobsList[i] || {};
        controller.currentIndex = i + 1;
        controller.currentJob = job;
        broadcastBatchStatus(controller);

        let jobResult = { success: false, reason: 'Pending' };
        let mode = 'workflow';
        const portal = detectJobPortal(job);
        const source = String(job.source || job.portal || portal.name).trim() || portal.name;
        const rawTargetUrl = String(job.apply_url || job.url || job.link || '').trim();
        let matchedWorkflow = null;

        try {
          let target;
          try { target = new URL(rawTargetUrl); } catch {}
          const match = matchSource ? workflowForSource(workflows, source) :
            {workflow:findMatchingWorkflow(workflows,portal,job)};
          matchedWorkflow = match.workflow;
          if (!target || !['http:','https:'].includes(target.protocol) || target.username || target.password ||
              isAllCareerPageTab({url:target.href})) {
            jobResult = {
              success: false,
              reason: 'No direct web application link found (email/phone only or missing URL).',
            };
          } else if (matchedWorkflow) {
            console.log(`[BatchApply] [${i + 1}/${jobsList.length}] Found recorded workflow "${matchedWorkflow.name}" for portal "${portal.name}". Executing...`);
            jobResult = await runWorkflowForJob(matchedWorkflow, rawTargetUrl, job, matchSource);
            const canContinueWithAI = !matchSource && !jobResult.success && !jobResult.alreadyApplied &&
              !jobResult.skipped && !controller.skipRequested && controller.running && !controller.cancelled;
            if (canContinueWithAI) {
              mode = 'ai';
              jobResult = await aiDecideAndExecuteJob(rawTargetUrl, job, controller.currentJobTabId);
            }
          } else if (matchSource) {
            jobResult = {success:false,skipped:true,reason:match.error};
          } else {
            mode = 'ai';
            jobResult = await aiDecideAndExecuteJob(rawTargetUrl, job);
          }
        } catch (jobErr) {
          console.warn(`[BatchApply] [${i + 1}/${jobsList.length}] Error processing job "${job.title || 'Job'}":`, jobErr);
          jobResult = {
            success: false,
            reason: jobErr?.message || String(jobErr),
          };
        } finally {
          // Clean up any remaining job tab before moving to next job
          if (controller.currentJobTabId) {
            const tabToClose = controller.currentJobTabId;
            controller.currentJobTabId = null;
            chrome.tabs.remove(tabToClose).catch(() => { });
          }
        }

        // Break immediately ONLY if batch was explicitly cancelled or stopped by user
        if (controller.cancelled || !controller.running || (currentBatchController && currentBatchController.cancelled)) {
          console.log('[BatchApply] Execution stopped by user.');
          break;
        }

        if (controller.skipRequested) {
          controller.skipRequested = false;
          jobResult.success = false;
          jobResult.skipped = true;
          jobResult.reason = 'Job skipped by user.';
        }

        const isJobApplied = jobResult.applied === true || (jobResult.success && !jobResult.skipped) || (jobResult.alreadyApplied && !jobResult.skipped);
        if (isJobApplied) {
          controller.appliedCount++;
        } else {
          controller.failedCount++;
        }

        const isSkippedEntry = !isJobApplied && (jobResult.skipped || /skipped|closed|expired|clicked 3 times/i.test(jobResult.reason || ''));
        const historyItem = {
          id: job.id || `app_${Date.now()}_${i}`,
          jobId: job.id || '',
          title: job.title || 'Job Opening',
          company: job.company || 'Company',
          portal: matchSource ? source : portal.name,
          url: rawTargetUrl,
          status: isJobApplied ? 'applied' : (isSkippedEntry ? 'skipped' : 'not_applied'),
          reason: jobResult.reason || (isJobApplied ? 'Application completed' : 'Application not completed'),
          mode,
          workflowName: matchedWorkflow ? matchedWorkflow.name : null,
          timestamp: Date.now(),
          dateStr: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }),
        };

        history.unshift(historyItem);
        if (history.length > 500) history = history.slice(0, 500);
        await chrome.storage.local.set({ allCareerApplyHistory: history });

        broadcastBatchStatus(controller, historyItem);

        // Pause briefly between applications for stability (interruptible every 100ms)
        if (i < jobsList.length - 1 && !controller.cancelled && controller.running && (!currentBatchController || !currentBatchController.cancelled)) {
          for (let s = 0; s < 18; s++) {
            if (controller.cancelled || !controller.running || (currentBatchController && currentBatchController.cancelled)) {
              break;
            }
            await new Promise(r => setTimeout(r, 100));
          }
        }
      }
    } catch (err) {
      const isAi = /omniroute|api key|ai health|ai not working|127\.0\.0\.1:20128/i.test(err?.message || '');
      if (isAi) {
        console.warn('[BatchApply] AI Configuration Notice during batch auto apply:', err?.message || String(err));
      } else {
        console.error('[BatchApply] Error during batch auto apply:', err);
      }
    } finally {
      controller.running = false;
      controller.currentJobTabId = null;
      broadcastBatchStatus(controller);
      if (currentBatchController === controller) currentBatchController = null;
    }
  })();

  return { success: true, batchId, total: jobsList.length };
}

async function runWorkflowForJob(workflow, targetUrl, job, requireCompletion) {
  let createdTab = null;
  try {
    if (currentBatchController && (currentBatchController.cancelled || !currentBatchController.running)) {
      return { success: false, reason: 'Batch auto-apply was stopped by user.' };
    }

    createdTab = await chrome.tabs.create({ url: targetUrl, active: true }).catch(() => null);
    if (!createdTab?.id) {
      return { success: false, reason: 'Failed to open browser tab for this job.' };
    }

    const tabId = createdTab.id;
    if (currentBatchController) {
      currentBatchController.currentJobTabId = tabId;
    }

    await waitForTabReady(tabId, 35000, 2000);

    // Reinforce content script injection
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    } catch (_) { }

    if (currentBatchController && (currentBatchController.cancelled || !currentBatchController.running)) {
      chrome.tabs.remove(tabId).catch(() => { });
      return { success: false, reason: 'Batch auto-apply was stopped by user.' };
    }

    // Generous settling delay for dynamic single-page applications (Naukri, Workday)
    for (let s = 0; s < 18; s++) {
      if (currentBatchController && (currentBatchController.cancelled || !currentBatchController.running)) {
        chrome.tabs.remove(tabId).catch(() => { });
        return { success: false, reason: 'Batch auto-apply was stopped by user.' };
      }
      await new Promise(r => setTimeout(r, 100));
    }

    // 3-check deterministic verification for Already Applied / Expired job
    let preCheckStatus = { status: 'open' };
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (currentBatchController && (currentBatchController.cancelled || !currentBatchController.running)) {
        chrome.tabs.remove(tabId).catch(() => { });
        return { success: false, reason: 'Batch auto-apply was stopped by user.' };
      }
      preCheckStatus = await checkJobPageStatus(tabId);
      if (preCheckStatus.status === 'already_applied') {
        console.log(`[Workflow] ℹ️ Job already applied on "${workflow.name}" (detected on check ${attempt}/3):`, preCheckStatus.reason);
        await updateTabHud(tabId, {
          workflowName: workflow.name,
          stepIndex: 0,
          totalSteps: 1,
          stepName: 'Already Applied',
          status: 'completed',
          actionTaken: `✅ Already applied: "<span id="already-applied">Applied</span>" detected (check ${attempt}/3). Skipping to next job...`,
        });
        await new Promise(r => setTimeout(r, 1200));
        if (tabId) chrome.tabs.remove(tabId).catch(() => { });
        if (currentBatchController && currentBatchController.currentJobTabId === tabId) {
          currentBatchController.currentJobTabId = null;
        }
        return { success: true, applied: true, alreadyApplied: true, skipped: false, status: 'applied', reason: 'Already applied previously on this portal.' };
      }
      if (preCheckStatus.status === 'closed') {
        console.log(`[Workflow] ⚠️ Job closed on "${workflow.name}" (detected on check ${attempt}/3):`, preCheckStatus.reason);
        await updateTabHud(tabId, {
          workflowName: workflow.name,
          stepIndex: 0,
          totalSteps: 1,
          stepName: 'Job Closed',
          status: 'skipped',
          actionTaken: `⚠️ Job is closed/expired (check ${attempt}/3). Skipping to next job...`,
        });
        await new Promise(r => setTimeout(r, 1200));
        if (tabId) chrome.tabs.remove(tabId).catch(() => { });
        if (currentBatchController && currentBatchController.currentJobTabId === tabId) {
          currentBatchController.currentJobTabId = null;
        }
        return { success: false, skipped: true, reason: 'Job posting is expired or closed.' };
      }
      if (attempt < 3) {
        await updateTabHud(tabId, {
          workflowName: workflow.name,
          stepIndex: 0,
          totalSteps: 1,
          stepName: 'Checking Status',
          status: 'running',
          actionTaken: `🔍 Checking job status & apply button (check ${attempt} of 3)...`,
        });
        await new Promise(r => setTimeout(r, 800));
      }
    }

    // Interruptible 1.5s delay
    for (let s = 0; s < 15; s++) {
      if (currentBatchController && (currentBatchController.cancelled || !currentBatchController.running)) {
        chrome.tabs.remove(tabId).catch(() => { });
        return { success: false, reason: 'Batch auto-apply was stopped by user.' };
      }
      await new Promise(r => setTimeout(r, 100));
    }

    // Clone workflow and inject target job URL as starting step/startUrl
    const clonedWf = JSON.parse(JSON.stringify(workflow));
    clonedWf.startUrl = targetUrl;
    if (clonedWf.steps && clonedWf.steps[0] && clonedWf.steps[0].type === 'open_url') {
      clonedWf.steps[0].value = targetUrl;
      clonedWf.steps[0].target = targetUrl;
    }

    await executeWorkflowRun(clonedWf, tabId, null, {
      JOB_TITLE: job.title || '',
      COMPANY_NAME: job.company || '',
      APPLY_URL: targetUrl,
    });

    const stateRes = await chrome.storage.local.get('workflowRunState');
    const runState = stateRes.workflowRunState;
    if (currentBatchController && currentBatchController.cancelled) {
      if (createdTab?.id) chrome.tabs.remove(tabId).catch(() => { });
      return { success: false, reason: 'Batch auto-apply was stopped by user.' };
    }

    if (currentBatchController?.skipRequested || runState?.status === 'skipped' || /skipped|clicked 3 times/i.test(runState?.error || '')) {
      if (createdTab?.id) chrome.tabs.remove(tabId).catch(() => { });
      return { success: false, skipped: true, reason: runState?.error || 'Job skipped.' };
    }

    const isSuccess = !runState?.verifiedFailureCount && (requireCompletion
      ? runState?.status === 'completed' && runState.verifiedSuccessCount > 0
      : runState?.status === 'completed' || runState?.applied === true);
    const isAlreadyApplied = runState?.alreadyApplied || /already applied/i.test(runState?.message || '');
    const wasApplied = isSuccess || isAlreadyApplied;
    const reason = wasApplied
      ? (isAlreadyApplied ? 'Already applied previously on this portal.' : `Successfully applied via "${workflow.name}" workflow!`)
      : (runState?.error || (runState?.status === 'completed' && !runState.verifiedFailureCount
        ? 'Workflow finished without verifying an application. Add a completion element in Workflow Studio.'
        : runState?.message) || 'Workflow steps could not complete on this job listing.');

    // Close tab on completion or already applied
    if (wasApplied && createdTab?.id) {
      setTimeout(() => chrome.tabs.remove(tabId).catch(() => { }), 1500);
      if (currentBatchController && currentBatchController.currentJobTabId === tabId) {
        currentBatchController.currentJobTabId = null;
      }
    }

    return { success: wasApplied, applied: wasApplied, alreadyApplied: isAlreadyApplied, status: wasApplied ? 'applied' : 'failed', reason };
  } catch (err) {
    return { success: false, reason: `Workflow failed: ${err instanceof Error ? err.message : String(err)}` };
  }
}

async function runAIOrchestratorForJob(targetUrl, job, existingTabId = null) {
  let createdTab = null;
  let tabId = null;
  try {
    if (currentBatchController && (currentBatchController.cancelled || !currentBatchController.running)) {
      return { success: false, reason: 'Batch auto-apply was stopped by user.' };
    }

    // Check if an existing open tab can be reused (e.g. newly opened external company portal)
    if (existingTabId) {
      const valid = await getValidTab(existingTabId);
      if (valid && !isAllCareerPageTab(valid)) {
        tabId = valid.id;
        console.log(`[AI Orchestrator] Reusing currently open job tab ${tabId} (${valid.url || ''})`);
      }
    }

    if (!tabId) {
      createdTab = await chrome.tabs.create({ url: targetUrl, active: true }).catch(() => null);
      if (!createdTab?.id) {
        return { success: false, reason: 'Failed to open browser tab for this job.' };
      }
      tabId = createdTab.id;
    }

    if (currentBatchController) {
      currentBatchController.currentJobTabId = tabId;
    }

    await waitForTabReady(tabId);
    await chrome.tabs.update(tabId, { active: true }).catch(() => { });

    // Ensure content script is injected on this tab
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    } catch (_) { }

    if (currentBatchController && (currentBatchController.cancelled || !currentBatchController.running)) {
      if (tabId) chrome.tabs.remove(tabId).catch(() => { });
      return { success: false, reason: 'Batch auto-apply was stopped by user.' };
    }

    // Interruptible 1.5s delay
    for (let s = 0; s < 15; s++) {
      if (currentBatchController && (currentBatchController.cancelled || !currentBatchController.running)) {
        if (tabId) chrome.tabs.remove(tabId).catch(() => { });
        return { success: false, reason: 'Batch auto-apply was stopped by user.' };
      }
      await new Promise(r => setTimeout(r, 100));
    }

    const outcome = await new Promise((resolve) => {
      const timeoutId = setTimeout(() => {
        resolve({
          success: false,
          reason: 'Application timeout (page required external account login, Captcha, or manual review).',
        });
      }, 40000);

      const termListener = (msg, sender) => {
        if (sender.tab?.id === tabId && msg?.action === 'ORCHESTRATOR_TERMINAL') {
          clearTimeout(timeoutId);
          chrome.runtime.onMessage.removeListener(termListener);
          const ok = msg.state === 'success' || msg.completionConfirmed === true;
          let failReason = msg.reason || 'Could not complete all form fields automatically.';
          if (msg.state === 'manual_review') {
            failReason = 'Requires user input / login verification before submitting.';
          } else if (msg.state === 'blocked') {
            failReason = msg.reason || 'Job application is closed or requires external account login.';
          }
          resolve({ success: ok, reason: ok ? 'Successfully auto-applied via AI Form Orchestrator!' : failReason });
        }
      };
      chrome.runtime.onMessage.addListener(termListener);

      chrome.tabs.sendMessage(tabId, { action: 'START_ORCHESTRATOR', jobData: job }).catch(err => {
        clearTimeout(timeoutId);
        chrome.runtime.onMessage.removeListener(termListener);
        resolve({ success: false, reason: `Failed to initialize AI orchestrator: ${err.message}` });
      });
    });

    if (tabId && !isAllCareerPageTab({ id: tabId })) {
      setTimeout(() => chrome.tabs.remove(tabId).catch(() => { }), outcome.success ? 2000 : 1000);
    }

    if (currentBatchController && currentBatchController.currentJobTabId === tabId) {
      currentBatchController.currentJobTabId = null;
    }

    return outcome;
  } catch (err) {
    if (tabId && currentBatchController?.currentJobTabId === tabId) {
      currentBatchController.currentJobTabId = null;
    }
    return { success: false, reason: `AI application error: ${err instanceof Error ? err.message : String(err)}` };
  }
}




async function aiDecideAndExecuteJob(targetUrl, job, existingTabId = null) {
  let createdTab = null;
  let tabId = existingTabId;

  try {
    if (currentBatchController && (currentBatchController.cancelled || !currentBatchController.running)) {
      return { success: false, reason: 'Batch auto-apply was stopped by user.' };
    }

    if (!tabId) {
      createdTab = await chrome.tabs.create({ url: targetUrl, active: true }).catch(() => null);
      if (!createdTab?.id) {
        return { success: false, reason: 'Failed to open browser tab for this job.' };
      }
      tabId = createdTab.id;
    }

    if (currentBatchController) {
      currentBatchController.currentJobTabId = tabId;
    }

    await waitForTabReady(tabId);
    await chrome.tabs.update(tabId, { active: true }).catch(() => { });

    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    } catch (_) { }

    // Allow page to settle (interruptible 1.2s delay)
    for (let s = 0; s < 12; s++) {
      if (currentBatchController && (currentBatchController.cancelled || !currentBatchController.running)) {
        if (tabId) chrome.tabs.remove(tabId).catch(() => { });
        return { success: false, reason: 'Batch auto-apply was stopped by user.' };
      }
      await new Promise(r => setTimeout(r, 100));
    }

    // 1. FAST DETERMINISTIC PAGE STATUS CHECK
    const pageStatus = await checkJobPageStatus(tabId);
    if (pageStatus.status === 'already_applied') {
      console.log(`[AI Control] Page indicates job already applied (${pageStatus.reason}).`);
      await updateTabHud(tabId, {
        workflowName: 'AI Control',
        stepIndex: 1,
        totalSteps: 1,
        stepName: 'Already Applied',
        status: 'completed',
        actionTaken: '✅ Job was already applied previously on this portal. Moving to next job...',
      });
      await new Promise(r => setTimeout(r, 1200));
      if (tabId) chrome.tabs.remove(tabId).catch(() => { });
      if (currentBatchController && currentBatchController.currentJobTabId === tabId) {
        currentBatchController.currentJobTabId = null;
      }
      return {
        success: true,
        alreadyApplied: true,
        reason: pageStatus.reason || 'Job already applied previously on this portal.',
      };
    }

    if (pageStatus.status === 'closed') {
      console.log(`[AI Control] Job posting is closed or expired (${pageStatus.reason}).`);
      await updateTabHud(tabId, {
        workflowName: 'AI Control',
        stepIndex: 1,
        totalSteps: 1,
        stepName: 'Job Closed',
        status: 'skipped',
        actionTaken: '⚠️ Job posting is closed or expired. Moving to next job...',
      });
      await new Promise(r => setTimeout(r, 1200));
      if (tabId) chrome.tabs.remove(tabId).catch(() => { });
      if (currentBatchController && currentBatchController.currentJobTabId === tabId) {
        currentBatchController.currentJobTabId = null;
      }
      return {
        success: false,
        skipped: true,
        reason: pageStatus.reason || 'Job posting is no longer accepting applications.',
      };
    }

    // 2. CHECK AI HEALTH
    const aiCheck = await verifyActiveAIWorking();
    if (!aiCheck.ok) {
      console.warn(`[AI Control] AI is offline (${aiCheck.reason}). Falling back to form orchestrator...`);
      return await runAIOrchestratorForJob(targetUrl, job, tabId);
    }

    // 3. RETRIEVE PAGE SNAPSHOT & ACCESSIBILITY TREE FOR AI CONTROL
    await updateTabHud(tabId, {
      workflowName: 'AI Control',
      stepIndex: 1,
      totalSteps: 2,
      stepName: 'AI Analyzing Page',
      status: 'running',
      actionTaken: '🤖 AI inspecting page structure, buttons, and status to decide next action...',
    });

    let snapshot = null;
    try {
      snapshot = await chrome.tabs.sendMessage(tabId, {
        action: 'GET_ACCESSIBILITY_SNAPSHOT',
        filter: 'interactive',
        maxDepth: 10,
        maxChars: 15000,
      });
    } catch (_) { }

    let pageTextRes = null;
    try {
      pageTextRes = await chrome.tabs.sendMessage(tabId, {
        action: 'GET_FULL_PAGE_CONTENT',
        maxCharacters: 5000,
      });
    } catch (_) { }

    const pageText = (pageTextRes?.content || '').slice(0, 3000);
    const elementsTree = snapshot?.tree || 'No accessibility tree available.';

    // 4. PROMPT AI TO DECIDE ACTION
    const configRes = await chrome.storage.local.get(null);
    const systemPrompt = `You are an elite browser automation engine for job applications.
You inspect job portal web pages and decide the exact action to apply or navigate.

Available decisions:
- "already_applied": The page indicates the user/candidate has already applied to this position (e.g. "Already Applied", "Applied on [date]", "Application submitted").
- "closed": The job listing is closed, expired, filled, or no longer accepting applications.
- "click": There is a clear "Apply", "Easy Apply", "Apply Now", "Apply on Company Site", or "Continue" button/link. Provide its "ref_id".
- "fill_form": An application form is currently visible on the page with input fields (name, email, resume, questions).
- "skip": The page is a login wall, captcha, paywall, 404, or non-job page that cannot be automated.

Output strictly valid JSON with this schema:
{
  "decision": "already_applied" | "closed" | "click" | "fill_form" | "skip",
  "ref_id": number or null,
  "reason": "Brief 1-sentence reason for this decision"
}`;

    const userMessage = `Job to apply for:
Title: "${job.title || ''}"
Company: "${job.company || ''}"
Current URL: "${targetUrl}"

Page Content Preview:
${pageText}

Interactive Elements Snapshot (Accessibility Tree):
${elementsTree}

Analyze the page and determine the next action.`;

    console.log(`[AI Control] Querying AI to decide workflow action for job "${job.title || ''}"...`);
    let aiResponseText = '';
    try {
      aiResponseText = await callActiveAIModel(configRes, systemPrompt, [{ role: 'user', content: userMessage }]);
    } catch (aiErr) {
      console.warn(`[AI Control] AI call failed (${aiErr.message}), falling back to form orchestrator...`);
      return await runAIOrchestratorForJob(targetUrl, job, tabId);
    }

    // 5. PARSE AI DECISION
    let aiDecision = { decision: 'fill_form', ref_id: null, reason: 'Defaulting to form fill' };
    try {
      const jsonMatch = aiResponseText.match(/```(?:json)?\s*([\s\S]*?)\s*```/) || aiResponseText.match(/\{[\s\S]*?\}/);
      if (jsonMatch) {
        aiDecision = JSON.parse((jsonMatch[1] || jsonMatch[0]).trim());
      }
    } catch (parseErr) {
      console.warn('[AI Control] Could not parse AI response JSON:', aiResponseText);
    }

    console.log(`[AI Control] 🤖 AI Decision: "${aiDecision.decision}" - Reason: "${aiDecision.reason || ''}"`);

    // 6. EXECUTE THE AI DECISION
    if (aiDecision.decision === 'already_applied') {
      await updateTabHud(tabId, {
        workflowName: 'AI Control',
        stepIndex: 2,
        totalSteps: 2,
        stepName: 'Already Applied',
        status: 'completed',
        actionTaken: `✅ AI detected: Job already applied previously. (${aiDecision.reason || ''})`,
      });
      await new Promise(r => setTimeout(r, 1200));
      if (tabId) chrome.tabs.remove(tabId).catch(() => { });
      if (currentBatchController && currentBatchController.currentJobTabId === tabId) {
        currentBatchController.currentJobTabId = null;
      }
      return {
        success: true,
        alreadyApplied: true,
        reason: aiDecision.reason || 'AI confirmed job was already applied previously.',
      };
    }

    if (aiDecision.decision === 'closed') {
      await updateTabHud(tabId, {
        workflowName: 'AI Control',
        stepIndex: 2,
        totalSteps: 2,
        stepName: 'Job Closed',
        status: 'skipped',
        actionTaken: `⚠️ AI detected: Job closed/expired. (${aiDecision.reason || ''})`,
      });
      await new Promise(r => setTimeout(r, 1200));
      if (tabId) chrome.tabs.remove(tabId).catch(() => { });
      if (currentBatchController && currentBatchController.currentJobTabId === tabId) {
        currentBatchController.currentJobTabId = null;
      }
      return {
        success: false,
        skipped: true,
        reason: aiDecision.reason || 'Job posting is expired or closed.',
      };
    }

    if (aiDecision.decision === 'skip') {
      await updateTabHud(tabId, {
        workflowName: 'AI Control',
        stepIndex: 2,
        totalSteps: 2,
        stepName: 'Skipped by AI',
        status: 'skipped',
        actionTaken: `⏭️ AI skipped this job: ${aiDecision.reason || 'Unfillable layout'}`,
      });
      await new Promise(r => setTimeout(r, 1200));
      if (tabId) chrome.tabs.remove(tabId).catch(() => { });
      if (currentBatchController && currentBatchController.currentJobTabId === tabId) {
        currentBatchController.currentJobTabId = null;
      }
      return {
        success: false,
        skipped: true,
        reason: aiDecision.reason || 'Skipped by AI decision.',
      };
    }

    if (aiDecision.decision === 'click' && aiDecision.ref_id !== null && aiDecision.ref_id !== undefined) {
      await updateTabHud(tabId, {
        workflowName: 'AI Control',
        stepIndex: 2,
        totalSteps: 3,
        stepName: 'Clicking Apply',
        status: 'running',
        actionTaken: `🖱️ AI clicking element [${aiDecision.ref_id}]...`,
      });

      const clickRes = await chrome.tabs.sendMessage(tabId, {
        action: 'EXECUTE_AGENT_ACTION',
        agentAction: 'click',
        ref_id: Number(aiDecision.ref_id),
      }).catch(() => null);

      console.log('[AI Control] Click result:', clickRes);
      // Wait 2.5s for page transition or modal popup
      await new Promise(r => setTimeout(r, 2500));

      // Re-check page status
      const postClickStatus = await checkJobPageStatus(tabId);
      if (postClickStatus.status === 'already_applied') {
        if (tabId) chrome.tabs.remove(tabId).catch(() => { });
        if (currentBatchController && currentBatchController.currentJobTabId === tabId) {
          currentBatchController.currentJobTabId = null;
        }
        return { success: true, alreadyApplied: true, reason: 'Applied successfully after click.' };
      }

      // If page now has form fields, run orchestrator to fill them
      return await runAIOrchestratorForJob(targetUrl, job, tabId);
    }

    // Default: run AI form orchestrator
    return await runAIOrchestratorForJob(targetUrl, job, tabId);

  } catch (err) {
    console.error('[AI Control] Exception during AI decision:', err);
    if (tabId && currentBatchController?.currentJobTabId === tabId) {
      currentBatchController.currentJobTabId = null;
      chrome.tabs.remove(tabId).catch(() => { });
    }
    return { success: false, reason: `AI Control error: ${err.message}` };
  }
}

// ==========================================
// CANONICAL V5 WORKFLOW ENGINE FACADE FOR MCP BRIDGE
// ==========================================
globalThis.__v5WorkflowEngine = {
  getWorkflows: async () => {
    const data = await chrome.storage.local.get(WORKFLOWS_KEY);
    return Array.isArray(data[WORKFLOWS_KEY]) ? data[WORKFLOWS_KEY] : [];
  },

  saveWorkflows: async (list) => {
    await chrome.storage.local.set({ [WORKFLOWS_KEY]: list });
  },

  startRecording: async (tabId, name = '') => {
    const tab = await chrome.tabs.get(tabId);
    let list = await globalThis.__v5WorkflowEngine.getWorkflows();
    const finalName = (name && name.trim()) || getNextDefaultWorkflowName(list);
    let startUrl = tab?.url || 'https://www.google.com';
    let urlObj;
    try { urlObj = new URL(startUrl); } catch { urlObj = { hostname: 'Page', href: startUrl }; }

    const initialWorkflow = {
      id: crypto.randomUUID(),
      name: finalName,
      portal: urlObj.hostname || 'web',
      resumeId: '',
      variables: { role: '', location: '' },
      steps: [
        {
          id: 'step_' + Date.now(),
          type: 'navigate',
          name: `Open ${urlObj.hostname}`,
          value: urlObj.href,
          waitMs: 400,
          color: '#22c55e',
          badge: 'URL',
        }
      ],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    const recording = {
      tabId,
      rootTabId: tabId,
      childTabIds: [],
      manual: true,
      paused: false,
      loopStack: [],
      lastClickAt: Date.now(),
      workflow: initialWorkflow,
      discardState:{original:null,index:-1},
    };

    await setSessionRecording(recording);
    list = list.filter(w => w.id !== initialWorkflow.id);
    list.unshift(initialWorkflow);
    await chrome.storage.local.set({ [WORKFLOWS_KEY]: list, workflowRecordingActive: true });

    const startMsg = {
      action: 'WORKFLOW_RECORD_START',
      manual: true,
      stepCount: initialWorkflow.steps.length,
      loopDepth: 0,
      workflowName: initialWorkflow.name,
    };

    try {
      await chrome.tabs.sendMessage(tabId, startMsg);
    } catch (_) {
      try {
        await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
        await chrome.tabs.sendMessage(tabId, startMsg);
      } catch (__) {}
    }

    return { recording: true, workflow_id: initialWorkflow.id, tab_id: tabId, name: initialWorkflow.name };
  },

  stopRecording: async (save = true) => {
    const recording = await getSessionRecording();
    if (!recording) return { saved: false, message: 'No active recording' };

    if(!save)await discardRecordingWorkflow(recording);

    await removeSessionRecording();
    await chrome.storage.local.remove('recordingPaused');
    await chrome.storage.local.set({ workflowRecordingActive: false, recordingPaused: false });

    try {
      const allTabs = await chrome.tabs.query({});
      for (const t of allTabs) {
        if (t.id) chrome.tabs.sendMessage(t.id, { action: 'WORKFLOW_RECORD_STOP' }).catch(() => {});
      }
    } catch (_) {}

    if (!save) {
      return { saved: false, cancelled: true };
    }

    recording.workflow.updatedAt = Date.now();
    let list = await globalThis.__v5WorkflowEngine.getWorkflows();
    list = list.filter(w => w.id !== recording.workflow.id);
    list.unshift(recording.workflow);
    await chrome.storage.local.set({ [WORKFLOWS_KEY]: list });

    return {
      saved: true,
      workflow: {
        id: recording.workflow.id,
        name: recording.workflow.name,
        step_count: recording.workflow.steps.length,
      }
    };
  },

  runWorkflow: async (workflowId, tabId, variables = {}, allowFinalSubmit = false) => {
    const list = await globalThis.__v5WorkflowEngine.getWorkflows();
    const wf = list.find(w => w.id === workflowId);
    if (!wf) throw new Error(`Workflow with ID ${workflowId} not found.`);
    if (currentBatchController || standaloneWorkflowRunning) throw new Error('A workflow is already running.');

    acquireTabLease(tabId, 'v5_workflow');
    standaloneWorkflowRunning = true;
    executeWorkflowRun(wf, tabId, undefined, variables, true).catch(err => {
      console.error('[Workflow Engine] Error executing run:', err);
    }).finally(() => { standaloneWorkflowRunning = false; });

    return { started: true, workflow_id: wf.id, step_count: wf.steps?.length || 0, tab_id: tabId };
  },

  getStatus: async () => {
    const stored = await chrome.storage.local.get('workflowRunState');
    return stored.workflowRunState || { status: 'idle' };
  },

  cancelWorkflow: async () => {
    stopBatchAutoApply();
    return { cancelled: true };
  },

  answerQuestion: async (question, answer) => {
    const stored = await chrome.storage.local.get('workflowRunState');
    if (stored?.workflowRunState?.status === 'paused_unknown') {
      stored.workflowRunState.status = 'running';
      stored.workflowRunState.unknown_fields = [];
      await chrome.storage.local.set({ workflowRunState: stored.workflowRunState });
    }
    return { answered: true, question, answer };
  },

  continueWorkflow: async (confirmFinalSubmit = false) => {
    const stored = await chrome.storage.local.get('workflowRunState');
    if (stored?.workflowRunState?.status === 'paused_review' && confirmFinalSubmit) {
      stored.workflowRunState.status = 'running';
      await chrome.storage.local.set({ workflowRunState: stored.workflowRunState });
    }
    return { continued: true };
  },

  acquireTabLease,
  releaseTabLease,
  getTabLease,
  stopAll: async () => {
    stopBatchAutoApply();
    for (const [tabId] of activeTabLeases) {
      releaseTabLease(tabId);
    }
  }
};
