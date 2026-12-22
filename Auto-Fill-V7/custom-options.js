import { bindInternalAccessToggle } from './internal-access.mjs';
import { verifiedModels, availableModel, sameModelConnection } from './provider-model-results.mjs';
import { modelProbeLimit, runModelProbes } from './model-probe-queue.mjs';
import { modelImageInput } from './model-image-input.mjs';
import { savedDocuments } from './chat-form-knowledge.mjs';
import { readDeviceDocument, updateDocumentLibrary } from './document-library.mjs';
import { savedSubWorkflows, subWorkflowRecordingUrl } from './workflow-subworkflows.mjs';
import { workflowVisitScope, workflowLogoUrl } from './workflow-replay.mjs';
import { workflowGraphLayout, workflowPaths } from './workflow-graph.mjs';
/**
 * AutoFill V7 — Automation Studio & Options Hub
 * Full 3-Column Architecture: Workflows List, Dot-Grid Graph Canvas, and Node Inspector.
 */

const STORAGE_KEYS = {
  BYOK_CONFIG: 'byok_config',
  API_KEYS: 'apiKeys',
  USER_PROFILE: 'userProfile',
  RESUMES: 'resumes',
  DEFAULT_RESUME: 'defaultResume',
  CUSTOM_ANSWERS: 'customAnswers',
  WORKFLOWS: 'browserWorkflows',
  SYSTEM_PROMPT: 'fullSystemPrompt',
  PROMPT_MODE: 'promptMode',
  AI_DECISION_MODE: 'aiDecisionMode',
  ALLOW_MULTI_TAB: 'allowMultiTabControl',
  AI_CHAT_SAME_TAB: 'aiChatSameTab',
  ALLOW_SETTINGS_ACCESS: 'allowSettingsAccess',
  FILE_UPLOAD_MODE: 'fileUploadMode',
  REDIRECT_NEW_TAB: 'redirectsInNewTab',
  HISTORY_RETENTION_DAYS: 'historyRetentionDays',
  WORKSPACE_MCP_CONFIG: 'workspaceMcp.bridgeConfig',
  WORKSPACE_MCP_MODE: 'workspaceMcp.browserControlMode',
};

const DEFAULT_MASTER_SYSTEM_PROMPT = `You are AutoFill V7, an elite autonomous browser agent and job application assistant with direct browser execution capabilities.
You inspect interactive accessibility trees, click elements, upload resumes silently, auto-fill forms, manage browser tabs, and record workflows.

### AUTONOMY & DECISION RULES:
1. Grounding: Use information from the user details profile and attached documents.
2. Near-Miss Hints: Always prioritize matching previous answers from application history.
3. Uncertainty & Autonomy:
   - If Autonomous Decision Mode is ON: Answer all fields decisively. Never stop to ask human.
   - If Supervised Mode is ON: If a mandatory question is completely unknown and not in profile, ask the user in chat.

### CAPABILITIES & TOOLS:
- Click: {"thought": "...", "action": "click", "ref_id": "ref_1"}
- Type: {"thought": "...", "action": "type", "ref_id": "ref_2", "text": "value", "press_enter": false}
- Upload Resume: {"thought": "...", "action": "upload_resume", "ref_id": "ref_3"}
- Select Dropdown: {"thought": "...", "action": "select_option", "ref_id": "ref_4", "value": "Option"}
- AutoFill Form: {"thought": "...", "action": "autofill_page"}
- List Workflows: {"thought": "...", "action": "list_workflows"}
- Update Workflow Input: {"thought": "...", "action": "update_workflow_input", "workflowName": "...", "stepIndex": 1, "value": "New Value"}
- Run Workflow: {"thought": "...", "action": "run_workflow", "workflowName": "..."}
- Create Workflow: {"thought": "...", "action": "create_workflow", "workflowName": "...", "steps": [...]}
- Delete Workflow: {"thought": "...", "action": "delete_workflow", "workflowName": "..."}
- Save Custom Answer: {"thought": "...", "action": "save_custom_answer", "question": "...", "answer": "..."}
- Tab Control: {"thought": "...", "action": "switch_tab", "tabIndex": 1} / {"action": "new_tab", "url": "..."}
- Ask Human: {"thought": "...", "action": "ask_human", "question": "..."}
- Done: {"thought": "...", "action": "done", "message": "..."}

Respond with a single JSON action block enclosed in triple backticks.`;


const DEFAULT_PROFILE = {
  fullName: '',
  email: '',
  phone: '',
  altPhone: '',
  address: '',
  city: '',
  state: '',
  country: '',
  pincode: '',
  degree: '',
  graduationYear: '',
  university: '',
  experienceYears: '',
  skills: '',
  linkedin: '',
  github: '',
  currentSalary: '',
  expectedSalary: '',
  noticePeriod: '',
};

let currentTab = 'workflows';
let historyRetentionDays = 2; // Default 2 days retention
const emptyProfile = () => Object.fromEntries(Object.keys(DEFAULT_PROFILE).map(key => [key, '']));
let profile = emptyProfile();
let byokConfig = {
  activeProvider: 'omniroute',
  activeKeyId: '',
  apiKeys: [],
  omniroute: { baseUrl: 'http://127.0.0.1:20128/v1', apiKey: '', model: 'antigravity/gemini-3.6-flash-high' },
  gemini: { apiKey: '', model: 'gemini-2.0-flash' },
  openai: { apiKey: '', model: 'gpt-4o' },
};

const PROVIDER_METADATA = {
  omniroute: { name: 'OmniRoute Local Server', icon: '🔴', tag: 'Local Routing', placeholder: 'sk-...', defaultModel: 'antigravity/gemini-3.6-flash-high', needsBaseUrl: true, defaultBaseUrl: 'http://127.0.0.1:20128/v1' },
  openai: { name: 'OpenAI', icon: '🟢', tag: 'Official GPT & o1/o3', placeholder: 'sk-proj-...', defaultModel: 'gpt-4o', defaultBaseUrl: 'https://api.openai.com/v1' },
  gemini: { name: 'Google Gemini', icon: '✨', tag: 'Gemini 2.5 & 3.8', placeholder: 'AIzaSy...', defaultModel: 'gemini-2.0-flash', defaultBaseUrl: 'https://generativelanguage.googleapis.com' },
  openrouter: { name: 'OpenRouter', icon: '🟣', tag: 'Aggregator 300+', placeholder: 'sk-or-v1-...', defaultModel: 'google/gemini-2.0-flash-001', defaultBaseUrl: 'https://openrouter.ai/api/v1' },
  groq: { name: 'Groq', icon: '⚡', tag: 'LPU Inference', placeholder: 'gsk_...', defaultModel: 'llama-3.3-70b-versatile', defaultBaseUrl: 'https://api.groq.com/openai/v1' },
  nvidia: { name: 'Nvidia NIM', icon: '🟢', tag: 'Microservices', placeholder: 'nvapi-...', defaultModel: 'meta/llama-3.3-70b-instruct', defaultBaseUrl: 'https://integrate.api.nvidia.com/v1' },
  ollama: { name: 'Ollama (Local URL)', icon: '🦙', tag: 'Local Host', placeholder: 'No key needed', defaultModel: 'llama3:latest', needsBaseUrl: true, defaultBaseUrl: 'http://localhost:11434' },
  huggingface: { name: 'Hugging Face', icon: '🤗', tag: 'Inference API', placeholder: 'hf_...', defaultModel: 'meta-llama/Llama-3.3-70B-Instruct', defaultBaseUrl: 'https://api-inference.huggingface.co/v1' },
  mistral: { name: 'Mistral AI', icon: '📝', tag: 'Large & NeMo', placeholder: 'API Key', defaultModel: 'mistral-large-latest', defaultBaseUrl: 'https://api.mistral.ai/v1' },
  cohere: { name: 'Cohere', icon: '💬', tag: 'Command R+', placeholder: 'API Key', defaultModel: 'command-r-plus-08-2024', defaultBaseUrl: 'https://api.cohere.ai/v1' },
  cloudflare: { name: 'Cloudflare Workers AI', icon: '☁️', tag: 'Serverless AI', placeholder: 'API Token', defaultModel: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', needsAccountId: true, defaultBaseUrl: 'https://api.cloudflare.com/client/v4' },
};

function getProviderLogoSvg(provider, size = 24) {
  const p = String(provider || '').toLowerCase();
  switch (p) {
    case 'openai':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M22.28 9.82a5.98 5.98 0 0 0-.51-4.91 6.05 6.05 0 0 0-6.51-2.9A6.07 6.07 0 0 0 4.98 4.18a5.98 5.98 0 0 0-4 2.9 6.05 6.05 0 0 0 .74 7.1 5.98 5.98 0 0 0 .51 4.91 6.05 6.05 0 0 0 6.52 2.9A5.98 5.98 0 0 0 13.26 24a6.06 6.06 0 0 0 5.77-4.2 5.99 5.99 0 0 0 4-2.9 6.06 6.06 0 0 0-.75-7.08zm-9.02 12.61a4.48 4.48 0 0 1-2.88-1.04l.14-.08 4.78-2.76a.79.79 0 0 0 .39-.68v-6.74l2.02 1.17c.02.01.03.03.04.05v5.58a4.5 4.5 0 0 1-4.49 4.5zm-9.66-4.13a4.47 4.47 0 0 1-.53-3.01l.14.08 4.78 2.76a.77.77 0 0 0 .78 0l5.85-3.37v2.33a.08.08 0 0 1-.03.06L9.74 19.95a4.5 4.5 0 0 1-6.14-1.65zM2.34 7.9a4.48 4.48 0 0 1 2.37-1.98V11.6c0 .28.15.53.39.68l5.81 3.35-2.02 1.17a.08.08 0 0 1-.07 0l-4.83-2.79A4.5 4.5 0 0 1 2.34 7.9zm16.6 3.85L13.1 8.38l2.02-1.16a.08.08 0 0 1 .07 0l4.83 2.79a4.5 4.5 0 0 1-.68 8.1V12.44a.79.79 0 0 0-.4-.69zm2.01-3.02l-.14-.09-4.77-2.78a.78.78 0 0 0-.79 0L9.41 9.23V6.9a.07.07 0 0 1 .03-.06l4.83-2.79a4.5 4.5 0 0 1 6.68 4.66zM8.31 12.86l-2.02-1.16a.08.08 0 0 1-.04-.06V6.07a4.5 4.5 0 0 1 7.38-3.45l-.14.08-4.79 2.76a.79.79 0 0 0-.39.68v6.72zm1.1-2.36l2.6-1.5 2.6 1.5v3l-2.6 1.5-2.6-1.5Z" fill="#10A37F"/>
      </svg>`;
    case 'gemini':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M12 0C12 6.627 6.627 12 0 12C6.627 12 12 17.373 12 24C12 17.373 17.373 12 24 12C17.373 12 12 6.627 12 0Z" fill="url(#gemini-gradient-${size})"/>
        <defs>
          <linearGradient id="gemini-gradient-${size}" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#4E82EE"/>
            <stop offset="50%" stop-color="#9B72CB"/>
            <stop offset="100%" stop-color="#D96570"/>
          </linearGradient>
        </defs>
      </svg>`;
    case 'groq':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <circle cx="12" cy="12" r="11" fill="rgba(245, 80, 54, 0.15)"/>
        <path d="M13.5 3L5.5 13.5h5l-1.5 7.5 8-10.5h-5l1.5-7.5z" fill="#F55036"/>
      </svg>`;
    case 'openrouter':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path fill-rule="evenodd" clip-rule="evenodd" d="M10 4C5.58 4 2 7.58 2 12C2 16.42 5.58 20 10 20H18C19.1 20 19.8 19 19.3 18.1L17.2 14.5C18.3 13.5 19 12 19 10.5C19 6.9 16.1 4 12.5 4H10ZM10 8C7.79 8 6 9.79 6 12C6 14.21 7.79 16 10 16C12.21 16 14 14.21 14 12C14 9.79 12.21 8 10 8Z" fill="#6B11F4"/>
      </svg>`;
    case 'mistral':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <rect x="2" y="3" width="4" height="4" fill="#F97316"/>
        <rect x="18" y="3" width="4" height="4" fill="#F97316"/>
        <rect x="2" y="7" width="8" height="4" fill="#F97316"/>
        <rect x="14" y="7" width="8" height="4" fill="#F97316"/>
        <rect x="2" y="11" width="20" height="4" fill="#F97316"/>
        <rect x="2" y="15" width="8" height="4" fill="#F97316"/>
        <rect x="14" y="15" width="8" height="4" fill="#F97316"/>
        <rect x="2" y="19" width="4" height="4" fill="#F97316"/>
        <rect x="18" y="19" width="4" height="4" fill="#F97316"/>
      </svg>`;
    case 'cohere':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <circle cx="8" cy="12" r="6" fill="#D47559"/>
        <circle cx="16" cy="12" r="6" fill="#39594C" fill-opacity="0.85"/>
      </svg>`;
    case 'nvidia':
      return `<svg width="${size}" height="${size}" viewBox="0 0 28 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <rect x="13" y="3" width="14" height="18" rx="1.5" fill="#76B900"/>
        <path d="M13 5.2C15.8 5.2 18.6 6.3 20.6 8.2L18.8 9.9C17.2 8.4 15.1 7.5 13 7.5V5.2Z" fill="#FFFFFF"/>
        <path d="M13 8.8C14.8 8.8 16.5 9.6 17.7 11L16 12.3C15.2 11.3 14.1 10.7 13 10.7V8.8Z" fill="#FFFFFF"/>
        <path d="M13 12C14.1 12 15.2 12.7 16 13.7L17.7 15C16.5 16.4 14.8 17.2 13 17.2V15.3C14.1 15.3 15.2 14.7 16 13.7" fill="#FFFFFF"/>
        <path d="M13 16.5C15.1 16.5 17.2 15.6 18.8 14.1L20.6 15.8C18.6 17.7 15.8 18.8 13 18.8V16.5Z" fill="#FFFFFF"/>
        <path d="M13 5.2V7.5C10.6 7.5 8.4 8.6 6.8 10.5C5.4 12.1 5.4 14.4 6.8 16C8.4 17.9 10.6 19 13 19V21.2C9.8 21.2 6.9 19.8 4.8 17.4C2.8 15.1 2.8 11.9 4.8 9.6C6.9 7.2 9.8 5.2 13 5.2Z" fill="#76B900"/>
        <path d="M13 8.8V10.7C11.5 10.7 10.2 11.4 9.3 12.6C8.7 13.3 8.7 14.2 9.3 14.9C10.2 16.1 11.5 16.8 13 16.8V18.8C10.8 18.8 8.8 17.8 7.5 16.1C6.4 14.7 6.4 12.8 7.5 11.4C8.8 9.7 10.8 8.8 13 8.8Z" fill="#76B900"/>
        <circle cx="13" cy="13.7" r="1.5" fill="#76B900"/>
      </svg>`;
    case 'cloudflare':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M19.4 11.2c-.3-2.6-2.5-4.7-5.2-4.7-2.1 0-3.9 1.2-4.7 3-.4-.1-.9-.2-1.3-.2-2.3 0-4.2 1.9-4.2 4.2 0 .2 0 .4.1.6C2.2 14.5 1 16.1 1 18c0 2.2 1.8 4 4 4h14.5c2.5 0 4.5-2 4.5-4.5 0-2.4-1.9-4.3-4.3-4.3-.1-1.1-.7-2.1-1.6-2.7l1.3.7z" fill="#F38020"/>
      </svg>`;
    case 'huggingface':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <circle cx="12" cy="11.5" r="9.5" fill="#FFD21E" stroke="#FF9D00" stroke-width="0.8"/>
        <path d="M7.8 9.5C8.2 8.5 9.4 8.5 9.8 9.5" stroke="#2B2D42" stroke-width="1.8" stroke-linecap="round"/>
        <path d="M14.2 9.5C14.6 8.5 15.8 8.5 16.2 9.5" stroke="#2B2D42" stroke-width="1.8" stroke-linecap="round"/>
        <path d="M8.8 12.5C8.8 12.5 9.5 16 12 16C14.5 16 15.2 12.5 15.2 12.5H8.8Z" fill="#2B2D42"/>
        <path d="M10.2 14.5C10.8 15.4 11.4 15.8 12 15.8C12.6 15.8 13.2 15.4 13.8 14.5C13.2 13.8 12.6 13.5 12 13.5C11.4 13.5 10.8 13.8 10.2 14.5Z" fill="#EF476F"/>
        <path d="M2.5 18C2.5 15.5 4.5 14 6.5 14.5C7.2 13 8.5 13.5 8.8 15C9.8 14 11 15 10.5 16.8C10.2 18 8.5 20.5 5.5 20.5C3.5 20.5 2.5 19.5 2.5 18Z" fill="#FFD21E" stroke="#FF9D00" stroke-width="0.9"/>
        <path d="M21.5 18C21.5 15.5 19.5 14 17.5 14.5C16.8 13 15.5 13.5 15.2 15C14.2 14 13 15 13.5 16.8C13.8 18 15.5 20.5 18.5 20.5C20.5 20.5 21.5 19.5 21.5 18Z" fill="#FFD21E" stroke="#FF9D00" stroke-width="0.9"/>
      </svg>`;
    case 'ollama':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M7 6.5C7 4.5 7.8 3 8.8 3C9.8 3 10.5 4.5 10.5 6.5C11 6.2 11.5 6 12 6C12.5 6 13 6.2 13.5 6.5C13.5 4.5 14.2 3 15.2 3C16.2 3 17 4.5 17 6.5C18.5 7.5 19.5 9 19.5 11C19.5 12.5 19 13.5 18.5 14.5C19 16 19.5 17.5 19.5 19.5V21H4.5V19.5C4.5 17.5 5 16 5.5 14.5C5 13.5 4.5 12.5 4.5 11C4.5 9 5.5 7.5 7 6.5Z" stroke="#FFFFFF" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
        <path d="M8.8 4.2C8.5 4.8 8.5 5.8 8.8 6.5" stroke="#FFFFFF" stroke-width="1.2" stroke-linecap="round"/>
        <path d="M15.2 4.2C15.5 4.8 15.5 5.8 15.2 6.5" stroke="#FFFFFF" stroke-width="1.2" stroke-linecap="round"/>
        <circle cx="8.5" cy="11.5" r="1.2" fill="#FFFFFF"/>
        <circle cx="15.5" cy="11.5" r="1.2" fill="#FFFFFF"/>
        <ellipse cx="12" cy="13.8" rx="2.4" ry="1.8" stroke="#FFFFFF" stroke-width="1.3" fill="none"/>
        <path d="M11.3 13.2L12 14M12.7 13.2L12 14M12 14V14.8" stroke="#FFFFFF" stroke-width="1.2" stroke-linecap="round"/>
      </svg>`;
    case 'omniroute':
    default:
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <rect width="24" height="24" rx="5.5" fill="#E5484D"/>
        <line x1="12" y1="12" x2="12" y2="5.5" stroke="#FFFFFF" stroke-width="1.3" stroke-linecap="round"/>
        <line x1="12" y1="11.5" x2="6.2" y2="7.5" stroke="#FFFFFF" stroke-width="1.3" stroke-linecap="round"/>
        <line x1="12" y1="11.5" x2="17.8" y2="7.5" stroke="#FFFFFF" stroke-width="1.3" stroke-linecap="round"/>
        <line x1="12" y1="12.5" x2="6.2" y2="17" stroke="#FFFFFF" stroke-width="1.3" stroke-linecap="round"/>
        <line x1="12" y1="13" x2="12" y2="19.5" stroke="#FFFFFF" stroke-width="1.3" stroke-linecap="round"/>
        <line x1="12" y1="12.5" x2="17.8" y2="17" stroke="#FFFFFF" stroke-width="1.3" stroke-linecap="round"/>
        <path d="M12 9.5C13.2 9.5 14 10.5 14 11.8C14 13.5 12 15.5 12 15.5C12 15.5 10 13.5 10 11.8C10 10.5 10.8 9.5 12 9.5Z" fill="#FFFFFF"/>
        <circle cx="12" cy="5.5" r="1.5" fill="#FFFFFF"/>
        <circle cx="6.2" cy="7.5" r="1.5" fill="#FFFFFF"/>
        <circle cx="17.8" cy="7.5" r="1.5" fill="#FFFFFF"/>
        <circle cx="6.2" cy="17" r="1.5" fill="#FFFFFF"/>
        <circle cx="12" cy="19.5" r="1.5" fill="#FFFFFF"/>
        <circle cx="17.8" cy="17" r="1.5" fill="#FFFFFF"/>
      </svg>`;
  }
}

function pruneOldHistory(days, chatList = [], runState = null) {
  let wasPruned = false;
  let prunedChat = [...chatList];
  let prunedRunState = runState;

  if (days === 0) {
    if (prunedChat.length > 0 || prunedRunState !== null) wasPruned = true;
    return { prunedChat: [], prunedRunState: null, wasPruned };
  }

  if (days > 0) {
    const cutoff = Date.now() - (days * 24 * 60 * 60 * 1000);
    const beforeCount = prunedChat.length;
    prunedChat = prunedChat.filter(msg => !msg.timestamp || msg.timestamp >= cutoff);
    if (prunedChat.length !== beforeCount) wasPruned = true;

    if (prunedRunState && (prunedRunState.finishedAt || prunedRunState.startedAt)) {
      const runTime = prunedRunState.finishedAt || prunedRunState.startedAt;
      if (runTime < cutoff) {
        prunedRunState = null;
        wasPruned = true;
      }
    }
  }

  return { prunedChat, prunedRunState, wasPruned };
}

let testResults = {};
const runningModelTests = new Set();
let modelTestWrites = Promise.resolve();
let selectedAddProvider = 'openai';
let resumes = [];
let defaultResumeId = null;
let selectedDocCategory = 'all';
let recentDocumentSave = '';
let workflowRunHistory = null;
let chatHistoryList = [];

function getDocumentCategory(filename = '', mimeType = '') {
  const ext = (filename.split('.').pop() || '').toLowerCase();
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'ico'].includes(ext) || (mimeType && mimeType.startsWith('image/'))) {
    return 'photo';
  }
  if (ext === 'pdf' || (mimeType && mimeType.includes('pdf'))) {
    return 'pdf';
  }
  if (['doc', 'docx', 'txt', 'rtf', 'odt', 'csv', 'xls', 'xlsx'].includes(ext) || (mimeType && mimeType.startsWith('text/'))) {
    return 'document';
  }
  if (['mp4', 'mov', 'webm', 'mkv', 'avi', 'flv', 'wmv'].includes(ext) || (mimeType && mimeType.startsWith('video/'))) {
    return 'videos';
  }
  if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2'].includes(ext) || (mimeType && (mimeType.includes('zip') || mimeType.includes('compressed')))) {
    return 'zip';
  }
  return 'document';
}

const documentIcons = {
  pdf: `<path class="doc-icon-paper" d="M13 4h16l9 9v25a4 4 0 0 1-4 4H13a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4Z"/><path d="M29 4v9h9M16 35h15"/><path class="doc-icon-accent" d="M15 29c5-2 10-9 9-12-.8-2.5-3.3 1-2 5 1.4 4.1 5.4 6.2 8 5.2 2.5-1-2-3-7.6-1.5-4.1 1.1-7.2 3-7.4 3.3Z"/>`,
  photo: `<path class="doc-icon-paper" d="M10 8h28a4 4 0 0 1 4 4v23a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4V12a4 4 0 0 1 4-4Z"/><circle class="doc-icon-accent" cx="16" cy="18" r="3"/><path class="doc-icon-accent" d="m7 33 10-9 6 5 7-10 11 14"/>`,
  videos: `<rect class="doc-icon-paper" x="5" y="9" width="38" height="30" rx="5"/><path d="M13 9v30M35 9v30M5 19h8m-8 10h8m22-10h8m-8 10h8"/><path class="doc-icon-accent doc-icon-solid" d="m21 18 9 6-9 6Z"/>`,
  zip: `<path class="doc-icon-paper" d="M8 17h32v21a3 3 0 0 1-3 3H11a3 3 0 0 1-3-3Z"/><path class="doc-icon-paper" d="M6 8h36v9H6z"/><path class="doc-icon-accent" d="M20 23h8m-8 4h8m-8 4h8m-6 4h4v3h-4z"/>`,
  text: `<path class="doc-icon-paper" d="M13 4h16l9 9v25a4 4 0 0 1-4 4H13a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4Z"/><path d="M29 4v9h9"/><path class="doc-icon-accent" d="M16 18h16M16 24h16M16 30h16M16 36h10"/>`,
  spreadsheet: `<rect class="doc-icon-paper" x="7" y="7" width="34" height="34" rx="4"/><path class="doc-icon-accent" d="M7 16h34M7 24h34M7 32h34M19 16v25m10-25v25"/>`,
  slides: `<rect class="doc-icon-paper" x="6" y="8" width="36" height="28" rx="4"/><path d="M24 36v6m-9 0h18"/><path class="doc-icon-accent" d="M13 15h21m-21 7h9m-9 6h9m5-6h7v6h-7z"/>`,
  document: `<path class="doc-icon-paper" d="M13 4h16l9 9v25a4 4 0 0 1-4 4H13a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4Z"/><path d="M29 4v9h9"/><path class="doc-icon-accent" d="M16 18h12v6H16zM16 30h16m-16 6h11"/>`,
};

function documentPreview(file, category) {
  const types = {pdf:'PDF',photo:'Photo',videos:'Video',zip:'Archive',document:'Document'};
  const type = Object.hasOwn(types, category) ? category : 'document';
  const extension = /\.([a-z0-9]{1,8})$/i.exec(file.name)?.[1]?.toUpperCase();
  const documentKinds = {TXT:'text',RTF:'text',CSV:'spreadsheet',XLS:'spreadsheet',XLSX:'spreadsheet',PPT:'slides',PPTX:'slides'};
  const kind = type === 'document' && Object.hasOwn(documentKinds, extension) ? documentKinds[extension] : type;
  return `<div class="doc-preview doc-preview-${kind}">
    <svg class="doc-file-icon" viewBox="0 0 48 48" aria-hidden="true" focusable="false">${documentIcons[kind]}</svg>
    <span class="doc-preview-type">${extension || types[type]}</span>
  </div>`;
}
let customAnswers = [
  { id: 'qa_1', question: 'Are you willing to relocate?', answer: 'Yes, absolutely.', matchType: 'contains' },
  { id: 'qa_2', question: 'Notice Period', answer: 'Immediate (0 days)', matchType: 'contains' },
  { id: 'qa_3', question: 'Years of Python / ML experience', answer: '2+ years', matchType: 'contains' },
];
let fileUploadMode = 'workflow_only';

let workflows = [
  {
    id: 'wf_1',
    name: 'Naukri job workflow',
    startUrl: 'https://www.naukri.com/job-listings-ai-ml-engine',
    resumeId: '',
    variables: { role: '', location: '' },
    steps: [
      {
        id: 's1',
        type: 'open_url',
        name: 'Open www.naukri.com',
        value: 'https://www.naukri.com/job-listings-ai-ml-engine',
        waitMs: 400,
        color: '#22c55e',
        badge: 'URL',
        target: 'https://www.naukri.com/job-listings-ai-ml-engineer-focally-bengaluru-0-to-3-years-211125015233?src=jobsearchDesk&sid=1787292242337',
        disabled: false,
        stopAfter: false,
        finalSubmit: false,
      },
      {
        id: 's2',
        type: 'click',
        name: 'click search',
        value: '',
        waitMs: 400,
        color: '#38bdf8',
        badge: 'CLK',
        target: 'button.styles_apply-button__135fA',
        disabled: false,
        stopAfter: false,
        finalSubmit: false,
      },
      {
        id: 's3',
        type: 'ai_fallback',
        name: 'AI answer: Hi Ragesh...',
        value: 'Hi Ragesh L, thank you for your application',
        waitMs: 800,
        color: '#14b8a6',
        badge: 'AI',
        target: 'Form screening question fields',
        disabled: false,
        stopAfter: false,
        finalSubmit: false,
      },
    ],
  },
];

let selectedWfIndex = 0;
let selectedStepIndex = 0;
let wfSearchQuery = '';
let wfWebsiteFilter = '';
let systemPrompt = DEFAULT_MASTER_SYSTEM_PROMPT;
let aiDecisionMode = 'ask_human';
let allowMultiTabControl = true;
let redirectsInNewTab = true;
let aiChatSameTab = true;
let allowSettingsAccess = true;
let mcpBridgeState = null;
let mcpBridgeConfig = { bridgeUrl: 'ws://127.0.0.1:8765', token: '', enabled: true };
let mcpControlMode = 'ask';

async function fetchMcpState() {
  const send = (action) => new Promise(resolve => {
    chrome.runtime.sendMessage({ action }, response => {
      const error = chrome.runtime.lastError?.message;
      resolve({ response, error });
    });
  });
  // The compact status uses the same authenticated connection state as the toolbar badge.
  // The detailed query adds approvals and tabs; a failed details query must not falsely
  // report that an authenticated socket is offline.
  const [statusReply, detailReply, cfg] = await Promise.all([
    send('popup.state'), send('popup.control_state'),
    chrome.storage.local.get(['workspaceMcp.bridgeConfig', 'bridgeConfig', 'workspaceMcp.browserControlMode', 'browserControlMode'])
  ]);
  const status = statusReply.response?.ok ? statusReply.response.result : null;
  const details = detailReply.response?.ok ? detailReply.response.result : null;
  const detailError = detailReply.error || detailReply.response?.error;
  mcpBridgeState = details || (status ? {
    ...status, mode: status.controlMode || 'ask', tabs: [], approved_count: 0, requests: [],
    detailsError: detailError || 'Browser approval details are temporarily unavailable.'
  } : {
    enabled: false, connected: false, authenticated: false,
    lastError: statusReply.error || statusReply.response?.error || detailError || 'Bridge service worker did not respond. Reload the extension and try again.',
    mode: 'ask', tabs: [], approved_count: 0, requests: []
  });
  mcpBridgeConfig = cfg['workspaceMcp.bridgeConfig'] || cfg.bridgeConfig || mcpBridgeConfig;
  if (!mcpBridgeConfig.token || !mcpBridgeConfig.token.trim()) mcpBridgeConfig.token = '';
  mcpControlMode = mcpBridgeState.mode || cfg['workspaceMcp.browserControlMode'] || cfg.browserControlMode || 'ask';
  return mcpBridgeState;
}

function syncTabFromHash() {
  const hash = (window.location.hash || '').replace('#', '').toLowerCase();
  const validTabs = ['workflows', 'profile', 'apikeys', 'customanswers', 'documents', 'resumes', 'history', 'settings', 'mcp'];
  if (validTabs.includes(hash)) {
    if (hash === 'resumes') currentTab = 'documents';
    else currentTab = hash;
  } else if (hash === 'answers') {
    currentTab = 'customanswers';
  } else if (hash === 'batch') {
    currentTab = 'workflows';
  } else if (hash === 'prompts') {
    currentTab = 'settings';
  } else if (hash === 'userdetails') {
    currentTab = 'profile';
  } else if (hash === 'bridge') {
    currentTab = 'mcp';
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  syncTabFromHash();
  await loadAllData();
  const workflowId = new URLSearchParams(location.search).get('workflow');
  if (workflowId) selectedWfIndex = Math.max(0, workflows.findIndex(workflow => workflow.id === workflowId));
  if (currentTab === 'mcp') await fetchMcpState();
  renderAppHub();
});

window.addEventListener('hashchange', async () => {
  syncTabFromHash();
  if (currentTab === 'mcp') await fetchMcpState();
  renderAppHub();
});

function getNextDefaultWorkflowName(existingWorkflows = []) {
  const wfs = Array.isArray(existingWorkflows) ? existingWorkflows : [];
  let maxNum = 0;
  const regex = /^Workflow\s*(\d+)$/i;
  for (const wf of wfs) {
    const name = (wf?.name || '').trim();
    const match = name.match(regex);
    if (match) {
      const num = parseInt(match[1], 10);
      if (!isNaN(num) && num > maxNum) {
        maxNum = num;
      }
    }
  }
  let nextNum = maxNum > 0 ? maxNum + 1 : 1;
  while (wfs.some(w => (w?.name || '').trim().toLowerCase() === `workflow ${nextNum}`.toLowerCase())) {
    nextNum++;
  }
  return `Workflow ${nextNum}`;
}

// Cross-tab / background real-time sync
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[STORAGE_KEYS.FILE_UPLOAD_MODE]) {
    fileUploadMode = changes[STORAGE_KEYS.FILE_UPLOAD_MODE].newValue === 'all_web' ? 'all_web' : 'workflow_only';
    syncDocumentPickerSwitch();
  }
  if (area === 'local' && changes.workflowRunState) {
    const {oldValue, newValue} = changes.workflowRunState;
    workflowRunHistory = newValue || null;
    if (currentTab === 'history' && (oldValue?.status !== newValue?.status ||
        oldValue?.verifiedSuccessCount !== newValue?.verifiedSuccessCount ||
        oldValue?.verifiedFailureCount !== newValue?.verifiedFailureCount)) renderAppHub();
  }
  if (area === 'local' && changes[STORAGE_KEYS.WORKFLOWS]) {
    const activeElement = document.activeElement;
    const visitFocusId = activeElement?.closest('.wf-visit-settings') ? activeElement.id : null;
    const skipFocusIndex = activeElement?.getAttribute('data-skip-sidx');
    const selectedWorkflowId = workflows[selectedWfIndex]?.id;
    const visitPathOpen = document.getElementById('wf-visit-path-settings')?.open;
    const list = changes[STORAGE_KEYS.WORKFLOWS].newValue || [];
    list.sort((a, b) => {
      const timeA = a.updatedAt || a.createdAt || 0;
      const timeB = b.updatedAt || b.createdAt || 0;
      if (timeA && timeB) return timeB - timeA;
      return 0;
    });
    workflows = list;
    selectedWfIndex = Math.max(0, workflows.findIndex(workflow => workflow.id === selectedWorkflowId));
    renderAppHub();
    const before = changes[STORAGE_KEYS.WORKFLOWS].oldValue?.find(workflow => workflow.id === selectedWorkflowId);
    const after = workflows.find(workflow => workflow.id === selectedWorkflowId);
    if (currentTab === 'workflows') animateSkipChange(before, after);
    const visitPath = document.getElementById('wf-visit-path-settings');
    if (visitPath && visitPathOpen) visitPath.open = true;
    if (visitFocusId) document.getElementById(visitFocusId)?.focus({ preventScroll: true });
    if (skipFocusIndex != null && workflows[selectedWfIndex]?.id === selectedWorkflowId) {
      document.querySelector(`[data-skip-sidx="${skipFocusIndex}"]`)?.focus({ preventScroll: true });
    }
  }
});

let branchRecordingPending = false;

async function loadAllData() {
  try {
    const data = await chrome.storage.local.get([
      STORAGE_KEYS.BYOK_CONFIG,
      STORAGE_KEYS.API_KEYS,
      STORAGE_KEYS.USER_PROFILE,
      STORAGE_KEYS.RESUMES,
      'uploadedFiles',
      STORAGE_KEYS.DEFAULT_RESUME,
      STORAGE_KEYS.CUSTOM_ANSWERS,
      STORAGE_KEYS.WORKFLOWS,
      STORAGE_KEYS.SYSTEM_PROMPT,
      STORAGE_KEYS.AI_DECISION_MODE,
      STORAGE_KEYS.ALLOW_MULTI_TAB,
      STORAGE_KEYS.AI_CHAT_SAME_TAB,
      STORAGE_KEYS.ALLOW_SETTINGS_ACCESS,
      STORAGE_KEYS.FILE_UPLOAD_MODE,
      STORAGE_KEYS.REDIRECT_NEW_TAB,
    ]);

    profile = { ...emptyProfile(), ...data[STORAGE_KEYS.USER_PROFILE] };
    if (data[STORAGE_KEYS.BYOK_CONFIG]) byokConfig = { ...byokConfig, ...data[STORAGE_KEYS.BYOK_CONFIG] };

    // Sync apiKeys from either apiKeys or byok_config.apiKeys
    const storedKeys = data[STORAGE_KEYS.API_KEYS] || byokConfig.apiKeys;
    if (Array.isArray(storedKeys) && storedKeys.length > 0) {
      byokConfig.apiKeys = storedKeys;
    } else {
      byokConfig.apiKeys = [];
      if (byokConfig.omniroute?.apiKey || byokConfig.omniroute?.baseUrl) {
        byokConfig.apiKeys.push({
          id: 'omniroute_init',
          provider: 'omniroute',
          key: byokConfig.omniroute.apiKey || '',
          label: 'Local OmniRoute Server',
          baseUrl: byokConfig.omniroute.baseUrl || 'http://127.0.0.1:20128/v1',
          model: byokConfig.omniroute.model || 'antigravity/gemini-3.6-flash-high',
          enabled: true,
        });
      }
      if (byokConfig.gemini?.apiKey) {
        byokConfig.apiKeys.push({
          id: 'gemini_init',
          provider: 'gemini',
          key: byokConfig.gemini.apiKey,
          label: 'Google Gemini Studio',
          model: byokConfig.gemini.model || 'gemini-3.8-flash-high',
          enabled: true,
        });
      }
    }

    if (!byokConfig.activeKeyId && byokConfig.apiKeys.length > 0) {
      byokConfig.activeKeyId = byokConfig.apiKeys[0].id;
    }

    resumes = savedDocuments(data);
    defaultResumeId = resumes.some(file => file.id === data[STORAGE_KEYS.DEFAULT_RESUME]) ?
      data[STORAGE_KEYS.DEFAULT_RESUME] : resumes.find(file => file.isDefault)?.id || null;
    if (Array.isArray(data[STORAGE_KEYS.CUSTOM_ANSWERS])) customAnswers = data[STORAGE_KEYS.CUSTOM_ANSWERS];
    if (Array.isArray(data[STORAGE_KEYS.WORKFLOWS]) && data[STORAGE_KEYS.WORKFLOWS].length > 0) {
      workflows = data[STORAGE_KEYS.WORKFLOWS];
      workflows.sort((a, b) => {
        const timeA = a.updatedAt || a.createdAt || 0;
        const timeB = b.updatedAt || b.createdAt || 0;
        if (timeA && timeB) return timeB - timeA;
        return 0;
      });
    }
    const savedSystemPrompt = data[STORAGE_KEYS.SYSTEM_PROMPT];
    if (typeof savedSystemPrompt === 'string' && savedSystemPrompt) {
      systemPrompt = savedSystemPrompt.replace(/^(\s*You are (?:the )?)AutoFill V4\b/i, '$1AutoFill V7');
      if (systemPrompt !== savedSystemPrompt) await chrome.storage.local.set({ [STORAGE_KEYS.SYSTEM_PROMPT]: systemPrompt });
    }
    if (data[STORAGE_KEYS.AI_DECISION_MODE]) aiDecisionMode = data[STORAGE_KEYS.AI_DECISION_MODE];
    redirectsInNewTab = data[STORAGE_KEYS.REDIRECT_NEW_TAB] !== false;
    fileUploadMode = data[STORAGE_KEYS.FILE_UPLOAD_MODE] === 'all_web' ? 'all_web' : 'workflow_only';
    if (typeof data[STORAGE_KEYS.ALLOW_MULTI_TAB] === 'boolean') allowMultiTabControl = data[STORAGE_KEYS.ALLOW_MULTI_TAB];
    aiChatSameTab = data[STORAGE_KEYS.AI_CHAT_SAME_TAB] !== false;
    if (typeof data[STORAGE_KEYS.ALLOW_SETTINGS_ACCESS] === 'boolean') allowSettingsAccess = data[STORAGE_KEYS.ALLOW_SETTINGS_ACCESS];
    if (typeof data[STORAGE_KEYS.HISTORY_RETENTION_DAYS] === 'number') {
      historyRetentionDays = data[STORAGE_KEYS.HISTORY_RETENTION_DAYS];
    } else {
      historyRetentionDays = 2; // Default 2 days retention
    }

    const histData = await chrome.storage.local.get(['workflowRunState', 'byok_chat_history']);
    workflowRunHistory = histData.workflowRunState || null;
    chatHistoryList = Array.isArray(histData.byok_chat_history) ? histData.byok_chat_history : [];

    // Auto-prune based on historyRetentionDays
    const { prunedChat, prunedRunState, wasPruned } = pruneOldHistory(historyRetentionDays, chatHistoryList, workflowRunHistory);
    chatHistoryList = prunedChat;
    workflowRunHistory = prunedRunState;
    if (wasPruned) {
      await chrome.storage.local.set({
        byok_chat_history: chatHistoryList,
        workflowRunState: workflowRunHistory,
      }).catch(() => {});
    }
  } catch (e) {}
}

async function persist(key, val, msg = 'Saved successfully!') {
  try {
    await chrome.storage.local.set({ [key]: val });
    showToast(msg);
  } catch (e) {
    showToast('Save failed: ' + e.message, true);
  }
}

let toastTimeout;

function showToast(msg, isError = false) {
  const toast = document.getElementById('global-toast');
  if (!toast) return;
  toast.textContent = msg;
  toast.style.display = 'block';
  toast.style.borderColor = isError ? '#ef4444' : '#3b82f6';
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    toast.style.display = 'none';
  }, 2400);
}

// Product-local visual marks. They are purely decorative and never affect extension behavior.
function sectionLogo(kind, label) {
  const art = {
    workflow: '<path d="M5 6v8m0 0h9m0 0v10m0-10h9M5 14v10"/><path d="M2 3h6v6H2zM11 11h6v6h-6zM20 11h6v6h-6zM2 21h6v6H2zM11 21h6v6h-6z"/>',
    profile: '<path d="M14 14a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z"/><path d="M4 27c.8-6 4.2-9 10-9s9.2 3 10 9"/><path d="M21 5h5v5M21 10l5-5"/>',
    keys: '<path d="M7 5h14l4 5-4 5H7l-4-5 4-5Z"/><path d="M7 15h14l4 5-4 5H7l-4-5 4-5Z"/><path d="M10 10h8M10 20h8"/>',
    prompt: '<path d="M5 5h18v14H12l-6 5v-5H5z"/><path d="M9 10h10M9 14h6"/><path d="m21 21 2 2 4-5"/>',
    answers: '<path d="M5 5h18v18H5z"/><path d="M9 10h10M9 15h7M9 20h4"/><path d="m20 20 2 2 4-5"/>',
    documents: '<path d="M7 3h10l5 5v17H7z"/><path d="M17 3v6h5M10 14h9M10 18h9M10 22h5"/>',
    history: '<path d="M6 8a10 10 0 1 1-2 7H1"/><path d="M1 15l3-3 3 3M14 8v7l5 3"/>',
    settings: '<path d="M5 8h18M5 14h18M5 20h18"/><path d="M10 5v6m8 0v6m-12 0v6"/>',
    mcp: '<path d="M4 6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6z"/><path d="M9 10h10M9 14h6M9 18h8M2 20h24"/>'
  };
  return `<svg class="section-logo section-logo-${kind}" viewBox="0 0 28 28" role="img" aria-label="${label} mark">${art[kind] || art.workflow}</svg>`;
}

// ─── Main Hub Layout ─────────────────────────────────────────────────────────

function renderAppHub() {
  const root = document.getElementById('root');
  if (!root) return;
  const previousCanvas = root.querySelector('.dot-canvas');
  const previousScroll = previousCanvas && { left: previousCanvas.scrollLeft, top: previousCanvas.scrollTop };

  root.innerHTML = `
    <div class="options-container">
      <!-- Top Navigation Tabs -->
      <nav class="tabs-nav">
        <div class="studio-nav-brand" title="AutoFill Studio"><img src="/assets/autofill-mark.svg" alt="AutoFill Studio"><span>AutoFill</span></div>
        <button class="tab-btn ${currentTab === 'workflows' ? 'active' : ''}" data-tab="workflows">${sectionLogo('workflow', 'Workflow Studio')}<span>Workflow Studio</span></button>
        <button class="tab-btn ${currentTab === 'profile' ? 'active' : ''}" data-tab="profile">${sectionLogo('profile', 'User Details')}<span>User Details</span></button>
        <button class="tab-btn ${currentTab === 'apikeys' ? 'active' : ''}" data-tab="apikeys">${sectionLogo('keys', 'AI and API Keys')}<span>AI &amp; API Keys</span></button>
        <button class="tab-btn ${currentTab === 'customanswers' ? 'active' : ''}" data-tab="customanswers">${sectionLogo('answers', 'Custom Answers')}<span>Custom Answers</span></button>
        <button class="tab-btn ${currentTab === 'documents' || currentTab === 'resumes' ? 'active' : ''}" data-tab="documents">${sectionLogo('documents', 'Documents')}<span>Documents</span></button>
        <button class="tab-btn ${currentTab === 'history' ? 'active' : ''}" data-tab="history">${sectionLogo('history', 'History')}<span>History</span></button>
        <button class="tab-btn ${currentTab === 'settings' ? 'active' : ''}" data-tab="settings">${sectionLogo('settings', 'Settings')}<span>Settings</span></button>
      </nav>

      <!-- Main Content Card -->
      <main class="tab-card">
        ${renderActiveTabBody()}
      </main>

    </div>
  `;

  const canvas = root.querySelector('.dot-canvas');
  if (canvas && previousCanvas && canvas.dataset.workflowId === previousCanvas.dataset.workflowId) {
    canvas.scrollTo(previousScroll.left, previousScroll.top);
  }
  attachEvents();
}

function renderActiveTabBody() {
  switch (currentTab) {
    case 'workflows': return renderWorkflowsTab();
    case 'profile': return renderProfileTab();
    case 'apikeys': return renderApiKeysTab();
    case 'customanswers': return renderCustomAnswersTab();
    case 'documents':
    case 'resumes': return renderDocumentsTab();
    case 'history': return renderHistoryTab();
    case 'settings': return renderSettingsTab();
    default: return renderWorkflowsTab();
  }
}


function studioIcon(name) {
  const icons = {
    link: '<path d="M10 7l2-2a4 4 0 0 1 6 6l-2 2M14 17l-2 2a4 4 0 0 1-6-6l2-2M9 15l6-6"/>',
    cursor: '<path d="m6 4 13 8-6 1.5L11 20 6 4Z"/>',
    text: '<path d="M5 6h14M12 6v12m-4 0h8"/>',
    filter: '<path d="M4 7h8m4 0h4M4 17h4m4 0h8"/><circle cx="14" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
    list: '<rect x="4" y="5" width="16" height="14" rx="3"/><path d="M8 10h8m-6 3 2 2 2-2"/>',
    check: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8 12 3 3 5-6"/>',
    file: '<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 15h6m-3-3v6"/>',
    spark: '<path d="M12 3c1 5 4 8 9 9-5 1-8 4-9 9-1-5-4-8-9-9 5-1 8-4 9-9Z"/>',
    fork: '<circle cx="6" cy="12" r="2"/><circle cx="18" cy="6" r="2"/><circle cx="18" cy="18" r="2"/><path d="M8 12h2a5 5 0 0 0 5-5V6h1M10 12a5 5 0 0 1 5 5v1h1"/>',
    loop: '<path d="M19 8H8a4 4 0 0 0-4 4m12-7 3 3-3 3M5 16h11a4 4 0 0 0 4-4M8 13l-3 3 3 3"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    skip: '<path d="m5 6 9 6-9 6V6Zm13 0v12"/>',
    step: '<path d="M5 12h13m-5-5 5 5-5 5"/>',
    trash: '<path d="M5 7h14m-9 0V4h4v3M7 7l1 13h8l1-13M10 10v6m4-6v6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
  };
  return `<svg class="wf-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.step}</svg>`;
}

function workflowNodeType(step) {
  return {
    open_url: ['Open page', 'link'],
    click: ['Click element', 'cursor'],
    fill: ['Type text', 'text'],
    answer: ['Enter answer', 'text'],
    set_slider: ['Set slider', 'filter'],
    select_option: ['Select option', 'list'],
    dropdown: ['Select option', 'list'],
    check: ['Checkbox', 'check'],
    checkbox: ['Checkbox', 'check'],
    multiple_choice: ['Multiple choice', 'check'],
    attach_resume: ['Upload file', 'file'],
    file_upload: ['Upload file', 'file'],
    ai_fallback: [step.isAiLoop ? 'AI loop' : 'Ask AI', 'spark'],
    branch_if: ['Condition', 'fork'],
    loop_start: ['Start loop', 'loop'],
    loop_end: ['End loop', 'loop'],
    skip_job: ['Skip job', 'skip'],
    full_end: ['Finish', 'stop'],
    stop: ['Stop workflow', 'stop'],
  }[step.type] || ['Action', 'step'];
}

function renderNodeCardHtml(node, editable) {
  const { step, index, x, y, branch, hasInput, hasOutput } = node;
  const [label, icon] = workflowNodeType(step);
  const name = index === 0 && step.type === 'open_url' ? 'Open page' : step.name || label;
  const title = escapeHtml(name);
  const selected = editable && index === selectedStepIndex;
  const skipped = Boolean(step.disabled);
  const content = `
    <span class="wf-node-icon">${studioIcon(icon)}</span>
    <span class="wf-node-copy">
      <span class="wf-node-title">${title}</span>
      ${name !== label ? `<span class="wf-node-type">${label}</span>` : ''}
    </span>`;

  return `
    <article class="wf-node-block ${branch ? 'wf-node-branch' : ''} ${selected ? 'selected' : ''} ${skipped ? 'wf-node-skipped' : ''}"
      data-node-kind="${icon}" style="left:${x}px;top:${y}px;" ${editable ? `data-sidx="${index}"` : ''}>
      ${hasInput ? '<span class="wf-node-port wf-node-port-in" aria-hidden="true"></span>' : ''}
      ${skipped ? '' : `<span class="wf-node-port wf-node-port-out ${hasOutput ? '' : 'wf-node-port-end'}" aria-hidden="true"></span>`}
      <div class="wf-node-head">
        ${editable ? `<button type="button" class="wf-node-select" aria-pressed="${selected}" title="${title.replaceAll('"', '&quot;')}">${content}</button>` : `<div class="wf-node-select wf-node-preview">${content}</div>`}
        ${editable ? `<button type="button" class="node-card-del-btn" data-del-sidx="${index}" aria-label="Delete step ${index + 1}" title="Delete step ${index + 1}">${studioIcon('trash')}</button>` : ''}
      </div>
      <div class="wf-node-summary">
        <span class="wf-node-sub">Step ${index + 1}${!editable && skipped ? ' · Skipped' : ''}</span>
        ${editable ? `
          <span class="wf-step-skip">
            <button type="button" data-skip-sidx="${index}" aria-label="${skipped ? 'Resume' : 'Skip'} step ${index + 1}" aria-pressed="${skipped}" aria-describedby="wf-skip-help-${index}">${skipped ? 'Resume' : 'Skip'}</button>
            <span class="wf-step-skip-help" id="wf-skip-help-${index}" role="tooltip">${skipped ? 'Include this step in the next run.' : 'Skip this step and continue to the next one.'}</span>
          </span>` : ''}
      </div>
    </article>`;
}

function renderWorkflowGraph(steps = [], editable = false) {
  if (!steps?.some(Boolean)) return '<p class="wf-graph-empty">No recorded steps yet.</p>';
  const { nodes, edges, width, height, cardWidth, cardHeight } = workflowGraphLayout(steps);
  return `
    <div class="wf-graph-map" style="width:${width}px;height:${height}px;--wf-card-width:${cardWidth}px;--wf-card-height:${cardHeight}px;">
      <svg class="wf-graph-links" width="${width}" height="${height}" aria-hidden="true">
        ${edges.map(edge => `<path class="wf-graph-link ${edge.kind}" d="${edge.curve}" data-from="${edge.from}" data-to="${edge.to}" ${edge.via.length ? 'data-bypass' : ''}/>`).join('')}
      </svg>
      ${nodes.map(node => renderNodeCardHtml(node, editable)).join('')}
    </div>`;
}

function animateSkipChange(before, after) {
  if (!before?.steps || !after?.steps || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const changed = after.steps.flatMap((step, index) => {
    const previous = before.steps[index];
    return step && previous && step.id === previous.id && Boolean(step.disabled) !== Boolean(previous.disabled) ? [index] : [];
  });
  if (!changed.length) return;
  const graph = document.querySelector('.dot-canvas .wf-graph-map');
  const oldEdges = new Set(workflowGraphLayout(before.steps).edges.map(edge => edge.curve));
  for (const path of graph?.querySelectorAll('.wf-graph-link') || []) {
    if (oldEdges.has(path.getAttribute('d'))) continue;
    path.setAttribute('pathLength', '1');
    path.classList.add('wf-link-drawing');
    path.addEventListener('animationend', () => {
      path.classList.remove('wf-link-drawing');
      path.removeAttribute('pathLength');
    }, { once: true });
  }
  for (const index of changed) graph?.querySelector(`[data-sidx="${index}"]`)?.classList.add('wf-skip-changed');
}

function renderVisitSettings(workflow) {
  let scope;
  try { scope = workflowVisitScope(workflow); } catch {}
  const enabled = workflow.visit?.enabled === true;
  return `
      <label class="internal-access wf-visit-toggle" for="wf-visit-enabled">
        <strong id="wf-visit-title">Run on site visit</strong>
        <span class="internal-access-control">
          <span id="wf-visit-state" aria-hidden="true">${enabled ? 'On' : 'Off'}</span>
          <input id="wf-visit-enabled" type="checkbox" role="switch" aria-labelledby="wf-visit-title" ${enabled ? 'checked' : ''} ${scope ? '' : 'disabled'}>
        </span>
      </label>
      ${scope ? `
        <details class="wf-visit-path-settings" id="wf-visit-path-settings">
          <summary id="wf-visit-path-summary">Site visit path</summary>
        <form id="wf-visit-form">
          <div class="wf-visit-path-row">
            <label for="wf-visit-path">Path prefix on <strong>${escapeHtml(scope.origin)}</strong></label>
            <input class="dark-input" id="wf-visit-path" value="${escapeHtml(scope.pathPrefix).replaceAll('"', '&quot;')}" placeholder="/" aria-describedby="wf-visit-path-help">
            <button class="btn-secondary-gray" id="wf-visit-save" type="submit">Save path</button>
          </div>
          <p id="wf-visit-path-help">When Run on site visit is on, <code>/jobs</code> matches <code>/jobs</code> and <code>/jobs/123</code> on this site. Use <code>/</code> for every page. Filters in the URL and <code>#</code> fragments can vary.</p>
          <p>This adds the workflow to the extension menu. Use its menu switch to start or pause automatic runs.</p>
          <label class="wf-visit-repeat"><input type="checkbox" id="wf-visit-repeat" ${workflow.visit?.repeat === true ? 'checked' : ''}> Repeat when the first recorded element reappears</label>
          <div class="wf-visit-path-row">
            <label for="wf-logo-url">Website logo URL</label>
            <input class="dark-input" id="wf-logo-url" type="url" value="${escapeHtml(workflow.logoUrl || '').replaceAll('"', '&quot;')}" placeholder="Automatic website icon">
          </div>
        </form>
        </details>
      ` : '<p class="wf-visit-url-help">Save an HTTP or HTTPS start URL to set up automatic runs.</p>'}
  `;
}

// ─── 1. Exact 3-Column Workflow Studio (Image 1 Layout) ──────────────────────

function workflowWebsite(workflow) {
  const fallback = chrome.runtime.getURL('assets/autofill-mark.svg');
  for (const value of [workflow.startUrl, ...(workflow.steps || []).filter(step => step.type === 'open_url').map(step => step.value)]) {
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
      let logo;
      try { logo = workflowLogoUrl({...workflow,startUrl:url.href}); } catch {}
      return {key:url.origin,host:url.host.replace(/^www\./,''),url:url.href,logo:logo || new URL('/favicon.ico',url.origin).href};
    } catch {}
  }
  return {key:'no-website',host:'Website not set',url:'',logo:fallback};
}

function workflowAttr(value) { return escapeHtml(value).replaceAll('"','&quot;'); }

function workflowWebsiteLogo(site) {
  return `<img class="wf-website-logo" data-workflow-logo src="${workflowAttr(site.logo)}" alt="" width="28" height="28" referrerpolicy="no-referrer">`;
}

function renderWorkflowWebsiteFilter(sites) {
  const selected = sites.find(site => site.key === wfWebsiteFilter);
  const label = selected?.host || 'All websites';
  const allLogo = `<span class="wf-website-all-icon" aria-hidden="true">${studioIcon('link')}</span>`;
  return `<details class="wf-website-filter" id="wf-website-filter">
    <summary aria-label="Filter workflows by website: ${workflowAttr(label)}">
      ${selected ? workflowWebsiteLogo(selected) : allLogo}<span class="wf-website-label">${escapeHtml(label)}</span>
      <svg class="wf-website-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
    </summary>
    <div class="wf-website-choices" role="group" aria-label="Workflow websites">
      <button type="button" class="wf-website-option" data-wf-website="" aria-pressed="${!selected}">${allLogo}<span class="wf-website-label">All websites</span><small>${workflows.length}</small></button>
      ${sites.map(site => `<button type="button" class="wf-website-option" data-wf-website="${workflowAttr(site.key)}" aria-pressed="${site.key === wfWebsiteFilter}" title="${workflowAttr(site.key === 'no-website' ? site.host : site.key)}">
        ${workflowWebsiteLogo(site)}<span class="wf-website-label">${escapeHtml(site.host)}</span><small>${site.count}</small>
      </button>`).join('')}
    </div>
  </details>`;
}

function renderWorkflowsTab() {
  const currentWf = workflows[selectedWfIndex] || workflows[0];
  const nextDefaultName = getNextDefaultWorkflowName(workflows);
  if (!currentWf) {
    return `
      <div class="heading-row">
        <div class="title-box">
          <h3>${sectionLogo('workflow', 'Workflow Studio')}Workflow Studio</h3>
          <p>Record once, edit the graph, then replay locally. Explicit AI nodes handle selected live questions.</p>
        </div>
      </div>

      <!-- Create manual workflow bar -->
      <div class="manual-bar">
        <div class="manual-title">Create manual workflow</div>
        <input type="text" id="manual-wf-name" class="dark-input" style="max-width: 220px;" placeholder="e.g. ${nextDefaultName}" />
        <input type="text" id="manual-wf-url" class="dark-input" style="max-width: 320px;" placeholder="https://www.naukri.com/" />
        <button class="btn-success-green" id="btn-manual-open-record">Open and record</button>
      </div>

      <div style="margin-top: 24px; padding: 56px 24px; text-align: center; background: #0f121d; border: 1px dashed #334155; border-radius: 8px; color: #94a3b8;">
        <div class="empty-workflow-mark">${sectionLogo('workflow', 'Workflow Studio')}</div>
        <strong style="color: #e2e8f0; font-size: 16px; display: block; margin-bottom: 8px;">No Workflows Found</strong>
        <p style="font-size: 13px; max-width: 480px; margin: 0 auto; line-height: 1.5;">
          All workflows have been deleted. Enter a workflow name and start URL above, then click <strong>"Open and record"</strong> to record a new workflow.
        </p>
      </div>
    `;
  }

  const activeStep = currentWf?.steps?.[selectedStepIndex] || currentWf?.steps?.[0] || {
    id: 's1', type: 'open_url', name: 'Open page', value: '', waitMs: 400, color: '#22c55e', badge: 'URL', target: ''
  };

  const websites = new Map();
  for (const workflow of workflows) {
    const site = workflowWebsite(workflow);
    const previous = websites.get(site.key);
    websites.set(site.key,{...site,logo:previous?.logo || site.logo,count:(previous?.count || 0)+1});
  }
  if (wfWebsiteFilter && !websites.has(wfWebsiteFilter)) wfWebsiteFilter = '';
  const query = wfSearchQuery.trim().toLowerCase();
  const filteredWfs = workflows.filter(workflow => {
    const site = workflowWebsite(workflow);
    return (!wfWebsiteFilter || site.key === wfWebsiteFilter) &&
      `${workflow.name || ''} ${site.host} ${site.url}`.toLowerCase().includes(query);
  });
  const subWorkflows = savedSubWorkflows(currentWf);

  return `
    <div class="heading-row">
      <div class="title-box">
        <h3>${sectionLogo('workflow', 'Workflow Studio')}Workflow Studio</h3>
        <p>Record once, edit the graph, then replay locally. Explicit AI nodes handle selected live questions.</p>
      </div>
      <div class="top-actions">
        <button class="btn-secondary-gray" id="btn-wf-status">Status</button>
        <button class="btn-primary-blue" id="btn-wf-run-main">Run workflow</button>
      </div>
    </div>

    <!-- Create manual workflow bar -->
    <div class="manual-bar">
      <div class="manual-title">Create manual workflow</div>
      <input type="text" id="manual-wf-name" class="dark-input" style="max-width: 220px;" placeholder="e.g. ${nextDefaultName}" />
      <input type="text" id="manual-wf-url" class="dark-input" style="max-width: 320px;" placeholder="https://www.naukri.com/" />
      <button class="btn-success-green" id="btn-manual-open-record">Open and record</button>
    </div>

    <!-- 3-Column Studio Workspace -->
    <div class="studio-workspace">
      <!-- 1. Left Sidebar: Workflow List -->
      <aside class="wf-sidebar">
        <input type="search" id="wf-search-input" class="wf-search-input" aria-label="Search workflows or websites" placeholder="Search workflows or sites" value="${workflowAttr(wfSearchQuery)}" />
        ${renderWorkflowWebsiteFilter([...websites.values()].sort((a,b) => a.host.localeCompare(b.host)))}
        <div class="wf-list" aria-label="Saved workflows">
          ${filteredWfs.map((w) => {
            const realIdx = workflows.indexOf(w);
            const site = workflowWebsite(w);
            return `
              <button class="wf-item-btn ${realIdx === selectedWfIndex ? 'active' : ''}" data-widx="${realIdx}" title="${workflowAttr((w.name || 'Untitled workflow')+' · '+site.host)}" aria-current="${realIdx === selectedWfIndex}">
                ${workflowWebsiteLogo(site)}
                <span class="wf-item-copy">
                  <span class="wf-item-name">${escapeHtml(w.name || 'Untitled workflow')}</span>
                  <span class="wf-item-website">${escapeHtml(site.host)}</span>
                  <span class="wf-item-meta">Main workflow · ${w.steps?.length || 0} nodes</span>
                </span>
              </button>
            `;
          }).join('')}
          ${filteredWfs.length ? '' : '<p class="wf-list-empty" role="status">No matching workflows.</p>'}
        </div>
        <div class="wf-sidebar-footer">
          <button class="wf-button wf-button-danger wf-button-full" id="btn-delete-all-wf" type="button">${studioIcon('trash')} Delete all workflows (${workflows.length})</button>
        </div>
      </aside>

      <!-- 2. Center Column: Properties, Dot Canvas, Bottom Bar -->
      <main class="wf-center-main">
        <!-- Top Properties Row -->
        <div class="properties-bar wf-visit-settings">
          <div class="prop-field">
            <label for="wf-prop-name">Workflow name</label>
            <input type="text" id="wf-prop-name" class="dark-input" value="${escapeHtml(currentWf.name)}" />
          </div>
          <div class="prop-field">
            <label for="wf-prop-url">Start URL</label>
            <input type="text" id="wf-prop-url" class="dark-input" value="${escapeHtml(currentWf.startUrl)}" />
          </div>
          ${renderVisitSettings(currentWf)}
        </div>

        <!-- Node Add Buttons Bar -->
        <div class="prop-buttons-row">
          <button class="wf-button" id="btn-add-ai-node-btn" type="button">${studioIcon('spark')} Add AI node</button>
          <button class="wf-button" id="btn-add-stop-node-btn" type="button">${studioIcon('stop')} Add stop node</button>
          <button class="wf-button" id="btn-add-skip-node-btn" type="button">${studioIcon('skip')} Add skip job node</button>
          <button class="wf-button wf-button-primary wf-button-end" id="btn-wf-save-main" type="button">Save workflow</button>
        </div>

        <div class="dot-canvas workflow-graph-scroll" role="region" aria-label="Main workflow steps" data-workflow-id="${escapeHtml(currentWf.id).replaceAll('"', '&quot;')}" tabindex="0">
          ${renderWorkflowGraph(currentWf.steps, true)}
        </div>

        <!-- Workflow Actions -->
        <div class="bottom-bar">
          <button class="wf-button" id="btn-add-subworkflow" type="button" aria-controls="wf-subworkflow-editor" aria-expanded="false">${studioIcon('plus')} Add sub-workflow</button>
          <button class="wf-button wf-button-danger wf-button-end" id="btn-del-wf-main" type="button">${studioIcon('trash')} Delete workflow</button>
        </div>
      </main>

      <!-- 3. Right Column: Dedicated Node Inspector Panel (Never Clipped!) -->
      <aside class="wf-inspector">
        <div class="inspector-header wf-inspector-heading" data-node-kind="${workflowNodeType(activeStep)[1]}">
          <span class="wf-node-icon">${studioIcon(workflowNodeType(activeStep)[1])}</span>
          <div class="inspector-title">${workflowNodeType(activeStep)[0]} <span>Step ${selectedStepIndex + 1}</span></div>
        </div>

        <div class="form-group">
          <label>Node name</label>
          <input type="text" id="insp-name" class="dark-input" value="${escapeHtml(activeStep.name || '')}" />
        </div>

        <div class="form-group">
          <label>Value</label>
          <input type="text" id="insp-val" class="dark-input" value="${escapeHtml(activeStep.value || '')}" placeholder="URL, text or {{variable}}" />
        </div>

        <div class="form-group">
          <label>Wait after node (ms)</label>
          <input type="number" id="insp-wait" class="dark-input" value="${activeStep.waitMs || 400}" min="250" max="5000" />
        </div>

        <div class="form-group">
          <label>Connect to</label>
          <select id="insp-connect" class="dark-select">
            <option value="">Next node</option>
            ${(currentWf.steps || []).map((s, i) => i !== selectedStepIndex ? `<option value="${s.id}" ${activeStep.connectTo === s.id ? 'selected' : ''}>Step ${i + 1}: ${escapeHtml(s.name)}</option>` : '').join('')}
          </select>
        </div>

        <div class="form-group">
          <label>If this node fails</label>
          <select id="insp-onerror" class="dark-select">
            <option value="stop" ${activeStep.onError === 'stop' || !activeStep.onError ? 'selected' : ''}>Stop with error</option>
            <option value="ask_ai" ${activeStep.onError === 'ask_ai' ? 'selected' : ''}>Ask AI to recover</option>
            <option value="skip" ${activeStep.onError === 'skip' ? 'selected' : ''}>Skip to next step</option>
            <option value="check_expired_skip" ${activeStep.onError === 'check_expired_skip' ? 'selected' : ''}>⚡ Check Expired / Already Applied &amp; Skip</option>
            <option value="branch" ${activeStep.onError === 'branch' ? 'selected' : ''}>🌿 Jump to Branch Node</option>
          </select>
        </div>

        <div class="form-group" id="insp-branch-group" style="${activeStep.onError === 'branch' ? '' : 'display: none;'}">
          <label>Branch target node</label>
          <select id="insp-branch-target" class="dark-select">
            <option value="">Select branch node...</option>
            ${(currentWf.steps || []).map((s, i) => i !== selectedStepIndex ? `<option value="${s.id}" ${activeStep.branchStepId === s.id ? 'selected' : ''}>Step ${i + 1}: ${escapeHtml(s.name)}</option>` : '').join('')}
          </select>
        </div>

        <button class="btn-success-green" id="btn-save-node-edits" style="width: 100%; margin: 10px 0 6px 0; padding: 8px 10px; font-weight: 700; font-size: 12px; justify-content: center;" title="Save changes made to this node">💾 Save Node Changes</button>
        <button class="wf-button wf-button-branch wf-button-full" type="button" id="btn-run-and-record-branch" title="Replay through this step, then record a separate path" ${activeStep.disabled || ['stop', 'full_end', 'skip_job'].includes(activeStep.type) || activeStep.stopAfter ? 'disabled' : ''}>${studioIcon('fork')} Run to Step &amp; Record on Branch</button>
        <button class="wf-button wf-button-full" type="button" id="btn-open-branch-recorder" hidden>Open recorder</button>

        <label class="toggle-row">
          <input type="checkbox" id="insp-chk-disable" ${activeStep.disabled ? 'checked' : ''} />
          <span>Disable and skip this node</span>
        </label>

        <label class="toggle-row">
          <input type="checkbox" id="insp-chk-stop" ${activeStep.stopAfter ? 'checked' : ''} />
          <span>Stop after this node</span>
        </label>


        <label class="toggle-row">
          <input type="checkbox" id="insp-chk-final" ${activeStep.finalSubmit ? 'checked' : ''} />
          <span>Final submission review</span>
        </label>

        ${activeStep.type === 'ai_fallback' ? `
          <div style="background:rgba(20,184,166,0.1);border:1.5px solid #14b8a6;border-radius:6px;padding:10px;margin-bottom:12px;">
            <label class="toggle-row" style="margin-bottom:0;color:#2dd4bf;font-weight:700;">
              <input type="checkbox" id="insp-chk-ai-loop" ${activeStep.isAiLoop !== false ? 'checked' : ''} />
              <span>🔄 AI Loop (process elements one by one)</span>
            </label>
            <div style="font-size:11px;color:#94a3b8;margin-top:6px;">
              Elements in this loop: ${activeStep.elementCount || (Array.isArray(activeStep.targets) ? activeStep.targets.length : 1)}
            </div>
            <label class="toggle-row" style="margin-top:8px;margin-bottom:0;color:#a5b4fc;font-weight:700;">
              <input type="checkbox" id="insp-chk-chat-ai-mode" ${activeStep.chatAiMode !== false ? 'checked' : ''} />
              <span>💬 Chat AI Mode (Multi-choice &amp; Checkbox resolver)</span>
            </label>
            <div style="font-size:10px;color:#94a3b8;margin-top:4px;">
              Automatically selects radio options, dropdown choices, and checkboxes, then clicks Save.
            </div>
          </div>
        ` : ''}

        <textarea id="insp-target-code" class="dark-textarea" readonly style="font-family: monospace; font-size: 11px;">${escapeHtml(typeof activeStep.target === 'object' && activeStep.target !== null ? JSON.stringify(activeStep.target, null, 2) : (activeStep.target || activeStep.value || ''))}</textarea>

        <button class="btn-primary-blue" id="btn-test-node-btn" style="width: 100%; margin-top: 4px;">⚡ Test to this node</button>
        <div class="wf-inspector-actions">
          <button class="wf-button wf-button-danger" id="btn-del-node-btn" type="button">${studioIcon('trash')} Delete step</button>
          <button class="wf-button wf-button-danger" id="btn-del-branch-cascade-btn" type="button">${studioIcon('trash')} Delete connected steps</button>
        </div>
      </aside>
    </div>
    <section class="wf-subworkflows" id="wf-subworkflows" aria-labelledby="wf-subworkflows-title" ${subWorkflows.length ? '' : 'hidden'}>
      <h4 id="wf-subworkflows-title">Sub-workflows</h4>
      <p id="wf-subworkflows-help">Record extra actions to run when a selected element appears during ${escapeHtml(currentWf.name)}.</p>
      ${subWorkflows.length ? `<ul class="wf-subworkflow-list">${subWorkflows.map((sub, index) => `
        <li class="wf-subworkflow-card">
          <div class="wf-subworkflow-header">
            <div class="wf-subworkflow-info">
              <strong id="wf-sub-title-${index}">${escapeHtml(sub.name)}</strong>
              <span>Runs when ${escapeHtml(sub.trigger?.label || sub.trigger?.selector || 'the selected element')} appears</span>
            </div>
            <div class="wf-subworkflow-actions">
              <button type="button" class="wf-button" data-edit-subworkflow="${index}">Edit</button>
              <button type="button" class="wf-button wf-button-danger" data-delete-subworkflow="${index}">${studioIcon('trash')} Delete</button>
            </div>
          </div>
          <div class="workflow-graph-scroll wf-subgraph" role="region" aria-labelledby="wf-sub-title-${index}" tabindex="0">${renderWorkflowGraph(sub.steps)}</div>
        </li>`).join('')}</ul>` : ''}
      <div id="wf-subworkflow-editor" hidden>
        <form id="wf-subworkflow-form">
          <label for="wf-subworkflow-name">Sub-workflow name</label>
          <input class="dark-input" id="wf-subworkflow-name" required maxlength="120" placeholder="Mobile number">
          <label for="wf-subworkflow-url">Recording URL</label>
          <input class="dark-input" id="wf-subworkflow-url" type="url" required placeholder="https://…" aria-describedby="wf-subworkflow-url-help">
          <p id="wf-subworkflow-url-help">Open a sample page to pick the trigger and record your steps. Replay uses the current job page.</p>
          <div class="wf-subworkflow-actions">
            <button class="btn-success-green" type="submit">Open and record</button>
            <button class="btn-secondary-gray" type="button" id="btn-cancel-subworkflow-edit">Cancel</button>
          </div>
        </form>
      </div>
      <p id="wf-subworkflow-status" role="status" hidden></p>
      <button class="btn-secondary-gray" type="button" id="btn-open-subworkflow-panel" hidden>Open recorder</button>
    </section>
  `;
}

// ─── 2. User Details & AI Auto-Fill ─────────────────────────────────────────

function renderProfileField(field = {}) {
  return `<div class="profile-extra-row" data-id="${escapeHtml(field.id).replaceAll('"', '&quot;')}">
    <label>Field or question<input class="dark-input profile-extra-question" maxlength="160" placeholder="Outlook email" value="${escapeHtml(field.question).replaceAll('"', '&quot;')}"></label>
    <label>Answer<textarea class="dark-textarea profile-extra-answer" rows="1" maxlength="4000" placeholder="Your saved answer">${escapeHtml(field.answer)}</textarea></label>
    <button type="button" class="btn-danger-outline profile-extra-remove" aria-label="Remove custom detail">Remove</button>
  </div>`;
}

function renderProfileTab() {
  return `
    <div class="heading-row">
      <div class="title-box">
        <h3>${sectionLogo('profile', 'User Details')}User Details</h3>
        <p>Candidate credentials and professional information used to auto-populate job forms.</p>
      </div>
      <button class="btn-primary-blue" id="btn-save-profile">Save User Details</button>
    </div>

    <!-- AI Auto-Extract & Auto-Fill Details Card -->
    <div class="ai-fill-card">
      <div class="ai-fill-header">
        <div style="display: flex; align-items: center; gap: 8px;">
          <span style="font-size: 20px;">✨</span>
          <div>
            <h4 style="margin: 0; font-size: 13px; font-weight: 700; color: #fff;">AI Auto-Extract & Fill User Details</h4>
            <p style="margin: 2px 0 0 0; font-size: 11px; color: #94a3b8;">Upload your resume (PDF, DOCX, TXT) or paste profile text. AI will parse your credentials and auto-fill the form fields below.</p>
          </div>
        </div>
      </div>

      <div class="ai-fill-options-grid">
        <!-- Option 1: File Upload -->
        <div class="ai-fill-source-box">
          <label class="ai-source-label">📄 Option 1: Upload Resume or Document</label>
          <div style="display: flex; align-items: center; gap: 8px; margin-top: 6px;">
            <input type="file" id="ai-extract-file" accept=".pdf,.doc,.docx,.txt,.rtf" style="display: none;" />
            <label for="ai-extract-file" class="btn-colorful-choose-small">
              <span>📎</span> Choose File
            </label>
            <span id="ai-extract-filename" class="chosen-filename-label">No file chosen</span>
          </div>
          <div style="font-size: 10px; color: #64748b; margin-top: 6px;">Supports PDF, DOC, DOCX, TXT formats.</div>
        </div>

        <!-- Option 2: Paste Text -->
        <div class="ai-fill-source-box">
          <label class="ai-source-label">✍️ Option 2: Or Paste Resume / Bio Text</label>
          <textarea id="ai-extract-text" class="dark-textarea" rows="2" placeholder="Paste resume text, skills, experience, or LinkedIn bio here..." style="font-size: 11px; min-height: 48px;"></textarea>
        </div>
      </div>

      <div class="ai-fill-footer">
        <div id="ai-extract-status" class="ai-status-indicator" style="display: none;"></div>
        <button class="btn-colorful-extract" id="btn-ai-extract-profile">
          <span>🤖</span> Extract & Fill All Details with AI
        </button>
      </div>
    </div>

    <div class="form-grid-2">
      <div class="form-group">
        <label>Full Name</label>
        <input type="text" id="prof-fullName" class="dark-input" value="${escapeHtml(profile.fullName)}" />
      </div>
      <div class="form-group">
        <label>Email Address</label>
        <input type="email" id="prof-email" class="dark-input" value="${escapeHtml(profile.email)}" />
      </div>
      <div class="form-group">
        <label>Primary Phone</label>
        <input type="tel" id="prof-phone" class="dark-input" value="${escapeHtml(profile.phone)}" />
      </div>
      <div class="form-group">
        <label>Alternative Phone</label>
        <input type="tel" id="prof-altPhone" class="dark-input" value="${escapeHtml(profile.altPhone)}" />
      </div>
      <div class="form-group span-full">
        <label>Street Address</label>
        <input type="text" id="prof-address" class="dark-input" value="${escapeHtml(profile.address)}" />
      </div>
      <div class="form-group">
        <label>City</label>
        <input type="text" id="prof-city" class="dark-input" value="${escapeHtml(profile.city)}" />
      </div>
      <div class="form-group">
        <label>State / Region</label>
        <input type="text" id="prof-state" class="dark-input" value="${escapeHtml(profile.state)}" />
      </div>
      <div class="form-group">
        <label>Degree / Major</label>
        <input type="text" id="prof-degree" class="dark-input" value="${escapeHtml(profile.degree)}" />
      </div>
      <div class="form-group">
        <label>Graduation Year</label>
        <input type="text" id="prof-gradYear" class="dark-input" value="${escapeHtml(profile.graduationYear)}" />
      </div>
      <div class="form-group span-full">
        <label>University / College Name</label>
        <input type="text" id="prof-university" class="dark-input" value="${escapeHtml(profile.university)}" />
      </div>
      <div class="form-group span-full">
        <label>Key Technical Skills</label>
        <textarea id="prof-skills" class="dark-textarea" rows="2">${escapeHtml(profile.skills)}</textarea>
      </div>
      <div class="form-group">
        <label>LinkedIn Profile URL</label>
        <input type="url" id="prof-linkedin" class="dark-input" value="${escapeHtml(profile.linkedin)}" />
      </div>
      <div class="form-group">
        <label>GitHub Profile URL</label>
        <input type="url" id="prof-github" class="dark-input" value="${escapeHtml(profile.github)}" />
      </div>
      <div class="form-group">
        <label>Expected Salary</label>
        <input type="text" id="prof-expectedSalary" class="dark-input" value="${escapeHtml(profile.expectedSalary)}" />
      </div>
      <div class="form-group">
        <label>Notice Period</label>
        <input type="text" id="prof-noticePeriod" class="dark-input" value="${escapeHtml(profile.noticePeriod)}" />
      </div>
    </div>
    <section class="profile-extra" aria-labelledby="profile-extra-title">
      <div class="profile-extra-heading"><div><h4 id="profile-extra-title">Custom details</h4><p>Save a field name or question and the answer AutoFill should use for an exact match.</p></div>
      <button type="button" class="btn-secondary-gray" id="btn-add-profile-field">Add detail</button></div>
      <div id="profile-extra-list">${customAnswers.filter(field => field.profileField).map(renderProfileField).join('')}</div>
    </section>
  `;
}


// ─── 3. AI Providers & Keys ─────────────────────────────────────────────────

function renderModelTest(test, provider) {
  if (!test) return '';
  if (test.error) return `<p class="test-result-inline error" role="status">${escapeHtml(test.error)}</p>`;
  const working = test.results.filter(model => model.ok).length;
  const failed = test.results.length - working;
  const imageCount = test.results.filter(model => model.ok && modelImageInput(provider, model) === true).length;
  const progress = test.running
    ? ` · ${test.results.length}/${test.total} tested · ${test.coolingDown ? 'Waiting for provider' : `Up to ${test.limit} at a time`}`
    : ` · ${test.total ?? test.results.length} total`;
  return `<details class="model-test-report" ${test.running ? 'open' : ''}>
    <summary><span class="model-test-good">✓ ${working} working</span><span class="model-test-bad">✕ ${failed} failed</span><span>${imageCount} working with image input</span>${progress}</summary>
    ${test.note ? `<p>${escapeHtml(test.note)}</p>` : ''}
    <p>Image input comes from the provider’s model catalog or documentation. The connection test sends text only.</p>
    <ul>${(test.running ? test.results.slice(-12) : test.results).map(model => {
      const imageInput = modelImageInput(provider, model);
      const imageLabel = imageInput === true ? 'Image input supported' : imageInput === false ? 'Image input unavailable' : 'Image input unknown';
      return `<li><div>${escapeHtml(model.name || model.id)}<small class="model-test-image${imageInput === true ? ' model-test-good' : ''}">${imageLabel}</small></div><span class="${model.ok ? 'model-test-good' : 'model-test-bad'}">${model.ok ? '✓ Working' : `✕ ${escapeHtml(model.error || 'Failed')}`}</span></li>`;
    }).join('')}</ul>
  </details>`;
}

async function testAllModels(initial, connection) {
  const id = initial.id;
  const report = {running:true,total:0,limit:modelProbeLimit(connection.provider,navigator),results:[]};
  const update = () => {
    testResults[id] = report;
    const output = document.getElementById(`card-key-${id}`)?.querySelector('.model-test-output');
    if (output) output.innerHTML = renderModelTest(report, connection.provider);
  };
  runningModelTests.add(id);
  update();
  let saved = false;
  let paintTimer;
  const scheduleUpdate = () => {
    paintTimer ??= setTimeout(() => { paintTimer = undefined; update(); }, 200);
  };
  try {
    const result = await chrome.runtime.sendMessage({action:'FETCH_PROVIDER_MODELS',payload:{...connection,catalogOnly:true}});
    if (!result?.ok) throw Error(result?.error || 'Could not discover models.');
    const models = new Map(result.models.map(model=>[model.id,model]));
    const selected = connection.provider === 'gemini' ? connection.model.replace(/^models\//,'') : connection.model;
    if (selected && !models.has(selected)) models.set(selected,{id:selected,name:selected});
    if (!models.size) throw Error('The provider returned no chat models.');
    const queue = [...models.values()];
    report.total = queue.length;
    update();
    await runModelProbes(queue, report.limit,
      model => chrome.runtime.sendMessage({action:'TEST_API_KEY',payload:{...connection,model:model.id,verifyModel:true}}),
      (model, probe) => {
        report.results.push({id:model.id,name:model.name,imageInput:modelImageInput(connection.provider, model),ok:probe?.ok===true,error:probe?.ok?'':probe?.error || 'Test failed'});
        scheduleUpdate();
      },
      ({limit,coolingDown}) => {
        report.limit = limit;
        report.coolingDown = coolingDown;
        scheduleUpdate();
      });
    report.results.sort((a,b) => a.name.localeCompare(b.name));
    const modelTest = {testedAt:Date.now(),total:report.total,results:report.results};
    if (!report.results.some(model=>model.ok) && !sameModelConnection(initial,connection)) {
      report.note = 'The edited connection has no passing models. Its results are shown here.';
      return;
    }
    const write = modelTestWrites.then(async () => {
      const stored = await chrome.storage.local.get(STORAGE_KEYS.BYOK_CONFIG);
      const config = stored[STORAGE_KEYS.BYOK_CONFIG] || byokConfig;
      const live = config.apiKeys.find(key=>key.id===id);
      if (!live || !sameModelConnection(live,initial)) {
        report.note = 'This connection changed during the test. Run the test again to apply these results.';
        return;
      }
      const checked = {...live,...connection,modelTest};
      checked.model = availableModel(checked,selected);
      config.apiKeys = config.apiKeys.map(key=>key.id===id?checked:key);
      const mirror = config[checked.provider];
      if (config.activeKeyId === id || mirror && (mirror.apiKey || mirror.key || '') === initial.key) {
        config[checked.provider] = {...mirror,baseUrl:checked.baseUrl,apiKey:checked.key,model:checked.model,modelTest};
      }
      await chrome.storage.local.set({[STORAGE_KEYS.BYOK_CONFIG]:config,[STORAGE_KEYS.API_KEYS]:config.apiKeys});
      byokConfig = config;
      saved = true;
    });
    modelTestWrites = write.catch(() => {});
    await write;
  } catch (error) {
    report.error = error.message;
  } finally {
    clearTimeout(paintTimer);
    runningModelTests.delete(id);
    report.running = false;
    update();
    if (saved && currentTab === 'apikeys') {
      const drafts = [...document.querySelectorAll('.provider-box-compact input[data-id]')]
        .filter(input=>input.dataset.id!==id).map(input=>({id:input.dataset.id,field:[...input.classList].find(name=>name.startsWith('key-field-')),value:input.value}));
      renderAppHub();
      for (const draft of drafts) {
        const input = document.getElementById(`card-key-${draft.id}`)?.querySelector(`.${draft.field}`);
        if (input) input.value = draft.value;
      }
    }
    const button = document.getElementById(`card-key-${id}`)?.querySelector('.btn-test-key');
    if (button) { button.disabled = false; button.textContent = 'Test all models'; }
  }
}

function renderApiKeysTab() {
  const keys = Array.isArray(byokConfig.apiKeys) ? byokConfig.apiKeys : [];
  const activeCount = keys.filter(k => k.enabled !== false).length;

  return `
    <div class="heading-row">
      <div class="title-box">
        <h3>${sectionLogo('keys', 'AI and API Keys')}AI &amp; API Keys</h3>
        <p>Test all models runs several short requests at a time and slows down if a provider limits requests. Tests count toward provider usage.</p>
      </div>
      <button class="btn-primary-blue" id="btn-save-all-keys">💾 Save All Keys</button>
    </div>

    <!-- Provider Dropdown Bar: Select provider, Name, API Key & Add -->
    <div class="provider-dropdown-bar">
      <div class="provider-dropdown-left">
        <!-- 1. Provider Select -->
        <div class="provider-bar-item">
          <span class="provider-bar-label">Provider:</span>
          <div class="custom-dropdown-container" id="provider-custom-dropdown">
            <button type="button" class="custom-dropdown-trigger" id="btn-provider-dropdown" aria-haspopup="listbox" aria-expanded="false">
              <span class="custom-dropdown-left-info">
                <span id="selected-provider-logo" class="provider-bar-icon">
                  ${getProviderLogoSvg(selectedAddProvider, 22)}
                </span>
                <span id="selected-provider-name" class="provider-bar-name">
                  ${escapeHtml(PROVIDER_METADATA[selectedAddProvider]?.name || selectedAddProvider)}
                </span>
              </span>
              <svg class="custom-dropdown-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="6 9 12 15 18 9"></polyline>
              </svg>
            </button>

            <div class="custom-dropdown-menu" id="provider-dropdown-menu" role="listbox">
              ${Object.entries(PROVIDER_METADATA).map(([id, meta]) => `
                <div class="custom-dropdown-item ${selectedAddProvider === id ? 'selected' : ''}" data-value="${id}" role="option">
                  <span class="custom-dropdown-item-left">
                    <span class="dropdown-item-icon">${getProviderLogoSvg(id, 20)}</span>
                    <span class="dropdown-item-name">${escapeHtml(meta.name)}</span>
                  </span>
                  ${selectedAddProvider === id ? '<span class="dropdown-item-check">✓</span>' : ''}
                </div>
              `).join('')}
            </div>

            <input type="hidden" id="sel-add-provider" value="${selectedAddProvider}" />
          </div>
        </div>

        <!-- 2. Custom Name Option -->
        <div class="provider-bar-item">
          <span class="provider-bar-label">Name:</span>
          <input type="text" class="dark-input provider-bar-input" id="input-add-provider-name" placeholder="${escapeHtml(PROVIDER_METADATA[selectedAddProvider]?.name || 'Name (Optional)')}" />
        </div>

        <!-- 3. API Key Option -->
        <div class="provider-bar-item provider-bar-item-key">
          <span class="provider-bar-label">API Key:</span>
          <div class="compact-input-eye provider-bar-key-wrapper">
            <input type="password" class="dark-input provider-bar-input" id="input-add-provider-key" placeholder="${escapeHtml(PROVIDER_METADATA[selectedAddProvider]?.placeholder || 'Enter API Key / Token')}" />
            <button type="button" class="btn-toggle-eye" id="btn-toggle-add-key-eye" title="Show / Hide Key">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                <circle cx="12" cy="12" r="3"></circle>
              </svg>
            </button>
          </div>
        </div>
      </div>
      <button type="button" class="btn-primary-blue" id="btn-quick-add-provider">+ Add Provider</button>
    </div>

    <!-- Status Banner -->
    <div class="status-banner" style="margin-bottom: 14px; background: ${activeCount > 0 ? 'rgba(34, 197, 94, 0.08)' : 'rgba(239, 68, 68, 0.08)'}; border-color: ${activeCount > 0 ? 'rgba(34, 197, 94, 0.25)' : 'rgba(239, 68, 68, 0.25)'}; color: ${activeCount > 0 ? '#4ade80' : '#f87171'};">
      <div>
        <strong>${activeCount > 0 ? `✅ ${activeCount} Provider(s) Configured` : '⚠️ No Providers Configured'}</strong>
        <span style="font-size: 11px; margin-left: 8px; color: var(--text-muted);">${activeCount > 0 ? 'Workflows and auto-fill will use your active providers.' : 'Choose a provider from the dropdown above to add keys.'}</span>
      </div>
      <div style="font-size: 11px; color: var(--text-muted);">
        Primary: <strong style="color: #38bdf8;">${(keys.find(k => k.id === byokConfig.activeKeyId)?.label || byokConfig.activeProvider || 'None')}</strong>
      </div>
    </div>

    <!-- Configured Providers: Compact Short Rectangle Boxes -->
    <div class="provider-compact-list">
      ${keys.length === 0 ? `
        <div style="padding: 24px; text-align: center; color: var(--text-muted); background: #11131c; border: 1px dashed var(--border-color); border-radius: 8px; font-size: 13px;">
          No API keys configured yet. Select a provider from the dropdown above to add one!
        </div>
      ` : keys.map(k => {
        const meta = PROVIDER_METADATA[k.provider] || { name: k.provider, icon: '🔑', tag: k.provider };
        const testedModels = verifiedModels(k);
        const currentModelId = testedModels ? availableModel(k, k.model) : '';
        const modelsList = testedModels || [];

        const testRes = testResults[k.id] || k.modelTest;
        const isPrimary = byokConfig.activeKeyId === k.id;
        const currentBaseUrl = k.baseUrl !== undefined ? k.baseUrl : (meta.defaultBaseUrl || '');

        return `
          <div class="provider-box-compact ${k.enabled !== false ? 'active-key' : 'disabled-key'}" id="card-key-${k.id}">
            <!-- Header Row: Logo, Title, Status, Quick Actions -->
            <div class="provider-box-header">
              <div class="provider-box-title">
                <div class="provider-logo-compact">
                  ${getProviderLogoSvg(k.provider, 22)}
                </div>
                <strong class="provider-name-text">${escapeHtml(k.label || meta.name)}</strong>
                ${isPrimary
                  ? '<span class="status-pill status-pill-primary">★ PRIMARY</span>'
                  : (k.enabled !== false
                      ? '<span class="status-pill status-pill-active">ACTIVE</span>'
                      : '<span class="status-pill status-pill-disabled">DISABLED</span>')}
              </div>
              <div class="provider-box-actions">
                ${!isPrimary && k.enabled !== false ? `<button type="button" class="btn-secondary-gray btn-set-primary-key" data-id="${k.id}" style="padding: 4px 10px; font-size: 11px;">★ Primary</button>` : ''}
                <button type="button" class="btn-secondary-gray btn-test-key" data-id="${k.id}" style="padding: 4px 10px; font-size: 11px;" ${runningModelTests.has(k.id) ? 'disabled' : ''}>${runningModelTests.has(k.id) ? 'Testing…' : 'Test all models'}</button>
                <button type="button" class="btn-secondary-gray btn-toggle-key" data-id="${k.id}" style="padding: 4px 10px; font-size: 11px;">${k.enabled !== false ? 'Disable' : 'Enable'}</button>
                <button type="button" class="btn-danger-outline btn-del-key" data-id="${k.id}" style="padding: 4px 10px; font-size: 11px; display: inline-flex; align-items: center; gap: 4px;" title="Delete this provider">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="3 6 5 6 21 6"></polyline>
                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                  </svg>
                  <span>Delete</span>
                </button>
              </div>
            </div>

            <!-- Compact 3-Column Small Rectangle Row: Base URL | API Key | Model -->
            <div class="provider-box-fields ${k.provider === 'cloudflare' ? 'has-account-id' : ''}">
              <div class="compact-field">
                <label class="compact-label">Base URL</label>
                <input type="text" class="dark-input key-field-baseurl" data-id="${k.id}" value="${escapeHtml(currentBaseUrl)}" placeholder="${escapeHtml(meta.defaultBaseUrl || 'Base URL')}" />
              </div>

              <div class="compact-field">
                <label class="compact-label">API Key / Token</label>
                <div class="compact-input-eye">
                  <input type="password" class="dark-input key-field-key" id="input-key-${k.id}" data-id="${k.id}" value="${escapeHtml(k.key || '')}" placeholder="${escapeHtml(meta.placeholder || 'Enter API Key')}" />
                  <button type="button" class="btn-toggle-eye" data-id="${k.id}" title="Show / Hide Key">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                      <circle cx="12" cy="12" r="3"></circle>
                    </svg>
                  </button>
                </div>
              </div>

              <div class="compact-field">
                <label class="compact-label">Selected Model</label>
                <div class="compact-model-wrap">
                  <div class="custom-dropdown-container custom-model-dropdown" data-id="${k.id}">
                    <button type="button" class="custom-dropdown-trigger model-dropdown-trigger" data-id="${k.id}" ${modelsList.length ? '' : 'disabled'}>
                      <span class="model-dropdown-selected-name" data-id="${k.id}">
                        ${escapeHtml((modelsList.find(m => m.id === currentModelId) || {}).name || currentModelId || (testedModels ? 'No working models' : 'Run Test all models'))}
                      </span>
                      <svg class="custom-dropdown-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="6 9 12 15 18 9"></polyline>
                      </svg>
                    </button>
                    <div class="custom-dropdown-menu model-dropdown-menu" data-id="${k.id}">
                      ${modelsList.map(m => `
                        <div class="custom-dropdown-item ${m.id === currentModelId ? 'selected' : ''}" data-model-id="${escapeHtml(m.id).replaceAll('"','&quot;')}" data-id="${k.id}">
                          <span class="dropdown-item-name">${escapeHtml(m.name || m.id)}</span>
                          ${testedModels || m.id === currentModelId ? '<span class="dropdown-item-check">✓</span>' : ''}
                        </div>
                      `).join('')}
                    </div>
                    <select class="dark-select key-model-select" data-id="${k.id}" style="display: none;">
                      ${modelsList.map(m => `
                        <option value="${escapeHtml(m.id).replaceAll('"','&quot;')}" ${m.id === currentModelId ? 'selected' : ''}>${escapeHtml(m.name || m.id)}</option>
                      `).join('')}
                    </select>
                  </div>
                </div>
              </div>

              ${k.provider === 'cloudflare' ? `
                <div class="compact-field">
                  <label class="compact-label">Account ID</label>
                  <input type="text" class="dark-input key-field-accountid" data-id="${k.id}" value="${escapeHtml(k.accountId || '')}" placeholder="Cloudflare Account ID" />
                </div>
              ` : ''}
            </div>

            <!-- Inline Test Result (if test ran) -->
            <div class="model-test-output">${renderModelTest(testRes, k.provider)}</div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

// ─── 4. Master AI System Prompt (Single Unified Editor) ──────────────────────

function renderPromptsTab() {
  return `
    <div class="heading-row">
      <div class="title-box">
        <h3>${sectionLogo('prompt', 'System Prompt')}Master AI System Prompt</h3>
        <p>Single master system prompt. AI agent uses this unified prompt for all browser reasoning.</p>
      </div>
      <div style="display: flex; gap: 8px;">
        <button class="btn-secondary-gray" id="btn-reset-prompt">↺ Reset Default</button>
        <button class="btn-primary-blue" id="btn-save-prompt">Save Prompt</button>
      </div>
    </div>

    <div class="form-group">
      <textarea id="master-system-prompt" class="dark-textarea" style="min-height: 440px; font-size: 12px;">${escapeHtml(systemPrompt)}</textarea>
    </div>
  `;
}

// ─── 5. Custom Answers ──────────────────────────────────────────────────────

function renderCustomAnswersTab() {
  return `
    <div class="heading-row">
      <div class="title-box">
        <h3>${sectionLogo('answers', 'Custom Answers')}Custom Question &amp; Answers</h3>
        <p>Exact answers for recurrent recruiter questions.</p>
      </div>
      <button class="btn-primary-blue" id="btn-open-qa-modal">+ Add Answer</button>
    </div>

    <div id="new-qa-drawer" style="display: none; background: #11131c; border: 1px solid var(--border-color); border-radius: 6px; padding: 14px; margin-bottom: 12px;">
      <div class="form-grid-3">
        <div class="form-group">
          <label>Question Pattern</label>
          <input type="text" id="qa-new-q" class="dark-input" placeholder="e.g. willing to relocate" />
        </div>
        <div class="form-group">
          <label>Match Type</label>
          <select id="qa-new-type" class="dark-select">
            <option value="contains">Contains</option>
            <option value="exact">Exact</option>
          </select>
        </div>
        <div class="form-group">
          <label>Exact Answer</label>
          <input type="text" id="qa-new-a" class="dark-input" placeholder="Yes, I am happy to relocate." />
        </div>
      </div>
      <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px;">
        <button class="btn-secondary-gray" id="btn-cancel-qa">Cancel</button>
        <button class="btn-primary-blue" id="btn-save-qa-entry">Save Rule</button>
      </div>
    </div>

    <div class="qa-card-list">
      ${customAnswers.map((item, idx) => `
        <div class="qa-entry">
          <div>
            <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
              <strong style="color: #fff; font-size: 12px;">${escapeHtml(item.question)}</strong>
              ${item.autoLearned ? '<span style="font-size: 10px; font-weight: 600; color: #c084fc; background: rgba(192, 132, 252, 0.12); border: 1px solid rgba(192, 132, 252, 0.3); padding: 1px 6px; border-radius: 4px;">🤖 Auto-Learned</span>' : ''}
            </div>
            <div style="font-size: 11px; color: #38bdf8; margin-top: 3px;">➔ ${escapeHtml(item.answer)}</div>
          </div>
          <button class="btn-danger-outline btn-del-qa" data-idx="${idx}">Delete</button>
        </div>
      `).join('')}
    </div>
  `;
}

// ─── 6. Resumes Management ──────────────────────────────────────────────────

// ─── 6. Documents & Media Management ────────────────────────────────────────

function syncDocumentPickerSwitch() {
  const toggle = document.getElementById('document-picker-switch');
  if (!toggle) return;
  toggle.checked = fileUploadMode === 'all_web';
  document.getElementById('document-picker-state').textContent = toggle.checked ? 'On' : 'Off';
}

function renderDocumentsTab() {
  const catCount = (cat) => resumes.filter(r => (r.category || getDocumentCategory(r.name, r.type)) === cat).length;

  const filteredDocs = resumes.filter(r => {
    if (selectedDocCategory === 'all') return true;
    const cat = r.category || getDocumentCategory(r.name, r.type);
    return cat === selectedDocCategory;
  });

  return `
    <div class="heading-row">
      <div class="title-box">
        <h3>${sectionLogo('documents', 'Documents and Media')}Documents &amp; Media</h3>
        <p>Save files locally and use them in website forms and workflows.</p>
      </div>
    </div>

    <!-- Category Filter Bar (All, Photo, Document, PDF, Videos, Zip) -->
    <div class="doc-filter-bar">
      <span style="font-size: 11px; color: var(--text-muted); font-weight: 600;">Category:</span>
      <div class="doc-filter-pills">
        <button class="doc-filter-pill ${selectedDocCategory === 'all' ? 'active' : ''}" data-cat="all">All (${resumes.length})</button>
        <button class="doc-filter-pill ${selectedDocCategory === 'photo' ? 'active' : ''}" data-cat="photo">Photos (${catCount('photo')})</button>
        <button class="doc-filter-pill ${selectedDocCategory === 'document' ? 'active' : ''}" data-cat="document">Documents (${catCount('document')})</button>
        <button class="doc-filter-pill ${selectedDocCategory === 'pdf' ? 'active' : ''}" data-cat="pdf">PDF (${catCount('pdf')})</button>
        <button class="doc-filter-pill ${selectedDocCategory === 'videos' ? 'active' : ''}" data-cat="videos">Videos (${catCount('videos')})</button>
        <button class="doc-filter-pill ${selectedDocCategory === 'zip' ? 'active' : ''}" data-cat="zip">Archives (${catCount('zip')})</button>
      </div>
    </div>

    <!-- Small Colorful Choose File Upload Box -->
    <div style="background: #11131c; border: 1px dashed var(--border-color); border-radius: 6px; padding: 14px; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;">
      <div style="display: flex; align-items: center; gap: 10px;">
        <svg class="upload-file-mark" viewBox="0 0 40 40" aria-hidden="true"><path d="M7 29h26l-2.6 6H9.6L7 29Z"/><path d="m20 5 8 8h-5v10h-6V13h-5l8-8Z"/><path d="M9 25h22"/></svg>
        <div>
          <strong style="font-size: 13px; color: #fff;">Upload Document or File</strong>
          <p style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">Files save locally as soon as you choose them.</p>
        </div>
      </div>
      <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
        <input type="file" id="resume-file-input" hidden />
        <button type="button" class="btn-colorful-choose" id="choose-doc-file">Choose File</button>
        <span id="chosen-doc-name" class="chosen-filename-label" role="status" aria-live="polite">${recentDocumentSave ? `Saved ${escapeHtml(recentDocumentSave)}` : 'Choose a file to save it.'}</span>
      </div>
    </div>

    <label class="internal-access" for="document-picker-switch">
      <span class="internal-access-copy">
        <strong>Use AutoFill for website uploads</strong>
        <small id="document-picker-help">On opens your saved files and can add a new one. Off opens the system File Explorer.</small>
      </span>
      <span class="internal-access-control">
        <span id="document-picker-state" aria-hidden="true">${fileUploadMode === 'all_web' ? 'On' : 'Off'}</span>
        <input id="document-picker-switch" type="checkbox" role="switch" aria-label="Use AutoFill for website uploads" aria-describedby="document-picker-help" ${fileUploadMode === 'all_web' ? 'checked' : ''} />
      </span>
    </label>

    <!-- Document Deck -->
    <div class="resume-deck" style="margin-top: 14px;">
      ${filteredDocs.length === 0 ? `
        <div style="padding: 24px; text-align: center; color: var(--text-muted); font-size: 12px; background: #11131c; border-radius: 6px;">
          No documents found under the "${selectedDocCategory}" category. Click "Choose File" above to upload one.
        </div>
      ` : filteredDocs.map(r => {
        const cat = r.category || getDocumentCategory(r.name, r.type);
        const isDefault = defaultResumeId ? r.id === defaultResumeId : r.isDefault;
        const id = escapeHtml(r.id).replaceAll('"', '&quot;');
        return `
          <article class="resume-item-card doc-library-card">
            ${documentPreview(r, cat)}
            <div class="doc-library-info">
              <div class="doc-library-title"><strong>${escapeHtml(r.label || r.name)}</strong>${isDefault ? '<span class="doc-library-default">Default</span>' : ''}</div>
              <p>${escapeHtml(r.name)} · ${r.size ? (r.size / 1024).toFixed(1) + ' KB' : 'File'}</p>
            </div>
            <div class="doc-library-actions">
              ${!isDefault ? `<button class="btn-secondary-gray btn-set-default" data-id="${id}">Set as default</button>` : ''}
              <button class="btn-danger-outline btn-del-res" data-id="${id}">Delete</button>
            </div>
          </article>
        `;
      }).join('')}
    </div>
  `;
}

// ─── 7. Execution History & Logs ─────────────────────────────────────────────

function renderHistoryTab() {
  return `
    <div class="heading-row">
      <div class="title-box">
        <h3>${sectionLogo('history', 'Execution History')}Execution History &amp; Logs</h3>
        <p>Review autonomous browser executions, workflow runs, and agent decision records.</p>
      </div>
    </div>

    <!-- 🛡️ Top History Retention & Auto-Pruning Policy Banner -->
    <div class="history-retention-card">
      <div class="retention-info-col">
        <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 6px; flex-wrap: wrap;">
          <span style="font-size: 20px;">🛡️</span>
          <h4 style="color: #fff; font-size: 14px; margin: 0; font-weight: 700;">History Retention & Auto-Pruning Policy</h4>
          <span class="status-pill ${historyRetentionDays === 0 ? 'status-pill-disabled' : 'status-pill-active'}">
            ${historyRetentionDays === 0 ? '🚫 History Saving Disabled' : (historyRetentionDays === -1 ? '♾️ Keep Forever' : `⚡ ${historyRetentionDays} Days Active`)}
          </span>
        </div>
        <p style="font-size: 12px; color: #cbd5e1; line-height: 1.5; margin: 0;">
          This automatic retention policy governs both <strong style="color: #38bdf8;">AI Question & Answers</strong> (Chat dialogs and learned auto-fill responses) and <strong style="color: #a855f7;">Workflow Execution History & Logs</strong> (Step progression, automated actions, and run state logs). Records older than your selected retention window are automatically pruned to keep your browser fast, private, and lightweight.
        </p>
      </div>
      <div class="retention-controls-col">
        <div class="retention-period">
          <label for="select-history-retention" style="font-size: 11px; font-weight: 700; color: #94a3b8; white-space: nowrap; text-transform: uppercase;">Save History For:</label>
          <select id="select-history-retention" class="dark-select" style="padding: 7px 10px; font-size: 12px;">
            <option value="0" ${historyRetentionDays === 0 ? 'selected' : ''}>🚫 Do Not Save History (Disabled)</option>
            <option value="1" ${historyRetentionDays === 1 ? 'selected' : ''}>⏱️ 1 Day Retention</option>
            <option value="2" ${historyRetentionDays === 2 ? 'selected' : ''}>⚡ 2 Days Retention (Default)</option>
            <option value="3" ${historyRetentionDays === 3 ? 'selected' : ''}>📅 3 Days Retention</option>
            <option value="7" ${historyRetentionDays === 7 ? 'selected' : ''}>🗓️ 7 Days (1 Week)</option>
            <option value="14" ${historyRetentionDays === 14 ? 'selected' : ''}>📆 14 Days (2 Weeks)</option>
            <option value="30" ${historyRetentionDays === 30 ? 'selected' : ''}>📦 30 Days (1 Month)</option>
            <option value="-1" ${historyRetentionDays === -1 ? 'selected' : ''}>♾️ Keep All (Forever)</option>
          </select>
        </div>
        <button class="btn-secondary-gray" id="btn-clear-history" style="padding: 6px 14px; font-size: 11px;">🗑️ Clear All History Now</button>
      </div>
    </div>

    <div style="display: flex; flex-direction: column; gap: 14px;">
      <!-- Workflow Execution State -->
      <div style="background: #11131c; border: 1px solid var(--border-color); border-radius: 6px; padding: 14px;">
        <h4 style="font-size: 13px; color: #fff; margin-bottom: 8px; display: flex; align-items: center; gap: 6px;">
          <span>⚡</span> Recent Workflow Execution State
        </h4>
        ${!workflowRunHistory || !workflowRunHistory.workflowName ? `
          <p style="font-size: 11px; color: var(--text-muted);">No active or recent workflow execution records found.</p>
        ` : `
          <div style="background: #181c2b; border: 1px solid rgba(255,255,255,0.06); border-radius: 6px; padding: 12px;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
              <strong style="color: #fff; font-size: 13px;">${escapeHtml(workflowRunHistory.workflowName)}</strong>
              <span class="status-pill ${workflowRunHistory.status === 'completed' && !workflowRunHistory.verifiedFailureCount ? 'status-pill-active' : 'status-pill-disabled'}">${escapeHtml(workflowRunHistory.status === 'completed' && workflowRunHistory.verifiedFailureCount ? 'Completed with failures' : workflowRunHistory.status || 'Active')}</span>
            </div>
            <div style="font-size: 11px; color: var(--text-muted); margin-bottom: 6px;">
              Step Progress: ${Number.isInteger(workflowRunHistory.stepIndex) ? workflowRunHistory.stepIndex + 1 : Number(workflowRunHistory.currentStepIndex) || 0} / ${Number(workflowRunHistory.stepCount) || workflowRunHistory.steps?.length || 0}
            </div>
            ${workflowRunHistory.verifiedSuccessCount != null || workflowRunHistory.verifiedFailureCount != null ? `
              <div id="workflow-completion-counts" role="group" aria-label="Completion checks" style="display:flex;flex-wrap:wrap;gap:16px;margin-bottom:8px;font-size:12px;">
                <span>Successful <strong style="color:#6ee7b7;">${Number(workflowRunHistory.verifiedSuccessCount) || 0}</strong></span>
                <span>Failed <strong style="color:#fda4af;">${Number(workflowRunHistory.verifiedFailureCount) || 0}</strong></span>
              </div>
            ` : ''}
            ${workflowRunHistory.logs && workflowRunHistory.logs.length > 0 ? `
              <div style="font-family: var(--font-mono); font-size: 11px; color: #38bdf8; background: #0c0e14; padding: 8px; border-radius: 4px; max-height: 120px; overflow-y: auto;">
                ${workflowRunHistory.logs.map(l => `<div>• ${escapeHtml(l)}</div>`).join('')}
              </div>
            ` : ''}
          </div>
        `}
      </div>

      <!-- Agent Activity & Decision History -->
      <div style="background: #11131c; border: 1px solid var(--border-color); border-radius: 6px; padding: 14px;">
        <h4 style="font-size: 13px; color: #fff; margin-bottom: 8px; display: flex; align-items: center; gap: 6px;">
          <span>💬</span> AI Assistant Activity Records (${chatHistoryList.length})
        </h4>
        ${chatHistoryList.length === 0 ? `
          <p style="font-size: 11px; color: var(--text-muted);">No conversational history recorded yet. Open AI Chat from the extension popup to begin.</p>
        ` : `
          <div style="display: flex; flex-direction: column; gap: 8px; max-height: 340px; overflow-y: auto;">
            ${chatHistoryList.slice(-15).reverse().map(msg => `
              <div style="background: #181c2b; border: 1px solid rgba(255,255,255,0.05); border-radius: 6px; padding: 10px;">
                <div style="display: flex; justify-content: space-between; font-size: 10px; color: var(--text-muted); margin-bottom: 4px;">
                  <strong style="color: ${msg.role === 'user' ? '#38bdf8' : '#a855f7'}; text-transform: uppercase;">${escapeHtml(msg.role || 'agent')}</strong>
                  <span>${msg.timestamp ? new Date(msg.timestamp).toLocaleTimeString() : ''}</span>
                </div>
                <div style="font-size: 11px; color: #e2e8f0; white-space: pre-wrap; line-height: 1.4;">${escapeHtml((msg.content || '').slice(0, 300))}</div>
              </div>
            `).join('')}
          </div>
        `}
      </div>
    </div>
  `;
}

// ─── 8. System Preferences & Autonomy Tab ────────────────────────────────────

function renderSettingsTab() {
  return `
    <div class="heading-row">
      <div class="title-box">
        <h3>${sectionLogo('settings', 'System Preferences')}System Preferences &amp; Autonomy</h3>
        <p>Configure autonomous decision policies, document orchestration, and agent execution boundaries.</p>
      </div>
      <button class="btn-primary-blue" id="btn-save-settings-tab">Save Preferences</button>
    </div>

    <label class="internal-access" for="settings-full-access">
      <span class="internal-access-copy"><strong>Full access for built-in AI</strong><small>Off asks for action approval in the extension chat. Web AI commands use the web AI's own approvals.</small></span>
      <span class="internal-access-control"><span data-access-status>Off</span><input id="settings-full-access" type="checkbox" role="switch" aria-label="Full access for built-in AI" disabled></span>
    </label>
    <div class="form-grid-2">
      <!-- Field Resolution Policy -->
      <div class="form-group span-full" style="background: #11131c; border: 1px solid var(--border-color); border-radius: 6px; padding: 14px;">
        <label style="font-size: 13px; color: #fff; margin-bottom: 6px; font-weight: 600;">🤖 Form Field Resolution Policy</label>
        <div class="form-grid-2" style="gap: 10px;">
          <label class="toggle-row" style="background: #1b1e2b; padding: 12px; border-radius: 6px; cursor: pointer;">
            <input type="radio" name="rad-decision" value="ask_human" ${aiDecisionMode === 'ask_human' ? 'checked' : ''} />
            <div>
              <strong style="color: #fff; font-size: 12px;">👤 Supervised Human Approval</strong>
              <div style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">Prompts an on-screen dialog when unknown or ambiguous inputs are detected.</div>
            </div>
          </label>
          <label class="toggle-row" style="background: #1b1e2b; padding: 12px; border-radius: 6px; cursor: pointer;">
            <input type="radio" name="rad-decision" value="autonomous" ${aiDecisionMode === 'autonomous' ? 'checked' : ''} />
            <div>
              <strong style="color: #fff; font-size: 12px;">⚡ Autonomous AI Resolution</strong>
              <div style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">Infers accurate field values directly from User Details and attached documents.</div>
            </div>
          </label>
        </div>
      </div>

      <div class="form-group" style="background: #11131c; border: 1px solid var(--border-color); border-radius: 6px; padding: 12px;">
        <label class="toggle-row">
          <input type="checkbox" id="chk-chat-same-tab" ${aiChatSameTab ? 'checked' : ''} />
          <div>
            <strong style="color: #fff; font-size: 12px;">Open AI Chat links in the same tab</strong>
            <div style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">Job links and their redirects stay in the task tab. Say “go back” to return to the previous page.</div>
          </div>
        </label>
      </div>


      <label class="redirect-tab-setting">
        <span>
          <strong id="redirect-tab-title">Open redirects in a new tab</strong>
          <small id="redirect-tab-help">Applies to new-tab links and Naukri company-site redirects during browsing. Workflows stay in the same tab.</small>
        </span>
        <span class="redirect-tab-control">
          <input id="chk-redirect-new-tab" type="checkbox" role="switch" aria-labelledby="redirect-tab-title" aria-describedby="redirect-tab-help" ${redirectsInNewTab ? 'checked' : ''} />
          <span class="redirect-tab-state" aria-hidden="true"></span>
        </span>
      </label>

      <!-- Multi-Tab Control -->
      <div class="form-group" style="background: #11131c; border: 1px solid var(--border-color); border-radius: 6px; padding: 12px;">
        <label class="toggle-row">
          <input type="checkbox" id="chk-multi-tab" ${allowMultiTabControl ? 'checked' : ''} />
          <div>
            <strong style="color: #fff; font-size: 12px;">🌐 Multi-Tab Browser Orchestration</strong>
            <div style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">Authorizes the agent to open, navigate, and manage multi-page application flows.</div>
          </div>
        </label>
      </div>

      <!-- Direct Knowledge Sync -->
      <div class="form-group" style="background: #11131c; border: 1px solid var(--border-color); border-radius: 6px; padding: 12px;">
        <label class="toggle-row">
          <input type="checkbox" id="chk-settings-access" ${allowSettingsAccess ? 'checked' : ''} />
          <div>
            <strong style="color: #fff; font-size: 12px;">🔧 Direct Knowledge & Profile Synchronization</strong>
            <div style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">Allows the automation engine to dynamically retrieve profile attributes and learned Q&A rules.</div>
          </div>
        </label>
      </div>

      <!-- Danger Zone -->
      <div class="form-group span-full" style="background: #11131c; border: 1px solid #7f1d1d; border-radius: 6px; padding: 14px; margin-top: 8px;">
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px;">
          <div>
            <strong style="color: #f87171; font-size: 13px;">⚠️ Danger Zone: Reset All Workflows</strong>
            <div style="font-size: 11px; color: var(--text-muted); margin-top: 3px;">Permanently purges all saved workflows and execution branches from local storage.</div>
          </div>
          <button class="btn-danger-outline" id="btn-delete-all-workflows" style="background: rgba(239, 68, 68, 0.15); border-color: #ef4444; color: #fca5a5; font-weight: 600; padding: 8px 16px;">Purge All Workflows</button>
        </div>
      </div>
    </div>
  `;
}

function renderMcpBridgeTab() {
  const isOnline = Boolean(mcpBridgeState?.authenticated && mcpBridgeState?.connected);
  const openTabs = Array.isArray(mcpBridgeState?.tabs) ? mcpBridgeState.tabs : [];
  const approvedCount = mcpBridgeState?.approved_count || 0;
  const lastError = mcpBridgeState?.lastError || '';
  const bridgeStatus = mcpBridgeState?.connectionState;
  const statusMessage = mcpBridgeState?.statusMessage || lastError || 'Checking bridge status…';
  const statusColor = isOnline ? '#10b981' : lastError ? '#f87171' : '#94a3b8';

  return `
    <div class="heading-row">
      <div>
        <h2>Workspace MCP Browser Bridge</h2>
        <p>Allow ChatGPT Web &amp; Gemini Web to autonomously control approved tabs via local Python MCP server (<code style="color: #38bdf8; font-family: var(--font-mono);">ws://127.0.0.1:8765</code>).</p>
      </div>
      <div style="display: flex; gap: 10px; align-items: center;">
        <button class="btn-mcp-reconnect-colorful" id="btn-mcp-reconnect">⚡ Reconnect</button>
        <button class="btn-mcp-stop-colorful" id="btn-mcp-stop-all">⏹ Emergency Stop</button>
      </div>
    </div>

    <div style="display: flex; flex-direction: column; gap: 16px;">
      <!-- Bridge Server Connection & Pairing Card -->
      <div style="background: #11131c; border: 1px solid var(--border-color); border-radius: 8px; padding: 18px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; flex-wrap: wrap; gap: 10px;">
          <div style="display: flex; align-items: center; gap: 10px;">
            <div style="width: 12px; height: 12px; border-radius: 50%; background: ${statusColor};"></div>
            <div>
              <strong style="color: #fff; font-size: 14px;">Bridge Server Status: <span style="color: ${statusColor};">${isOnline ? 'Connected &amp; Ready (Port 8765)' : lastError ? 'Connection issue' : escapeHtml(statusMessage)}</span></strong>
              ${bridgeStatus === 'waiting' ? '<div style="font-size: 11px; color: #94a3b8; margin-top: 2px;">Connects automatically when MCP Desk services start.</div>' : ''}
            </div>
          </div>
          <span style="font-size: 11px; color: var(--text-muted); background: rgba(255,255,255,0.04); padding: 4px 10px; border-radius: 6px;">Protocol Version: 1 &bull; Loopback Only</span>
        </div>

        ${lastError ? `
          <div class="mcp-diagnostic-banner error">
            <div style="font-weight: 700; color: #f87171; display: flex; align-items: center; gap: 6px; font-size: 13px;">
              <span>⚠️</span> <span>Connection Diagnostic: Why Not Connected</span>
            </div>
            <div style="color: #cbd5e1; margin-top: 6px; font-size: 12px; line-height: 1.5;">
              ${escapeHtml(lastError)}
            </div>
          </div>
        ` : isOnline ? `
          <div class="mcp-diagnostic-banner success">
            <div style="font-weight: 700; color: #10b981; display: flex; align-items: center; gap: 6px; font-size: 13px;">
              <span>✓</span> <span>Bridge Active &amp; Ready</span>
            </div>
            <div style="color: #e2e8f0; margin-top: 4px; font-size: 12px;">
              ChatGPT Web, Gemini Web, and local AI clients can now interact with approved web tabs through the loopback MCP server.
            </div>
          </div>
        ` : ''}

        <p style="margin: 16px 0 0; color: var(--text-muted);">Open MCP Desk → Extension pairing to copy your local bridge URL and pairing token.</p>
        <a href="autofill-mcpdesk://pairing" class="btn-token-quick-fill" style="display: inline-block; margin-top: 8px;">Open MCP Desk</a>
        <div class="form-grid-2" style="margin-top: 16px;">
          <div class="form-group">
            <label for="mcp-bridge-url" style="font-size: 11px; font-weight: 700; color: #94a3b8; text-transform: uppercase;">WebSocket Bridge URL</label>
            <input type="text" id="mcp-bridge-url" class="dark-input" value="${escapeHtml(mcpBridgeConfig.bridgeUrl || 'ws://127.0.0.1:8765')}" placeholder="ws://127.0.0.1:8765" style="width: 100%; font-family: var(--font-mono); font-size: 12px;" />
          </div>

          <div class="form-group">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
              <label for="mcp-pairing-token" style="font-size: 11px; font-weight: 700; color: #94a3b8; text-transform: uppercase; margin: 0;">Pairing Token (min 32 chars)</label>
              <button type="button" id="btn-paste-default-mcp-token" class="btn-token-quick-fill">Import pairing file</button>
            </div>
            <div style="position: relative;">
              <input type="password" id="mcp-pairing-token" class="dark-input" value="${escapeHtml(mcpBridgeConfig.token || '')}" placeholder="Paste 32-char token from browser_pairing_info" style="width: 100%; font-family: var(--font-mono); font-size: 12px; padding-right: 70px;" />
              <button type="button" id="btn-toggle-mcp-token" style="position: absolute; right: 8px; top: 50%; transform: translateY(-50%); background: transparent; border: none; color: var(--accent-blue); font-size: 11px; cursor: pointer;">Show</button>
            </div>
          </div>
        </div>

        <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 16px;">
          <button class="btn-mcp-save-colorful" id="btn-mcp-save-config">💾 Save Bridge Settings</button>
        </div>
      </div>

      <div class="mcp-connection-help"><p>Start the laptop server with START_MCP_BRIDGE.cmd in your Auto-Fill-V7 folder. Import the pairing file it creates, then save. Web AI clients connect to the server through its authenticated HTTPS /mcp address.</p><a href="mcp_bridge/options.html#control" target="_blank" rel="noopener">Open complete MCP dashboard</a></div>
      <div class="mcp-connection-help"><p>Connected web AI controls approved browser tabs using its own approval prompts. The Full access switch in Settings controls only the built-in extension AI. Emergency Stop pauses the bridge and revokes shared tabs.</p></div>
      <!-- Approved Browser Tabs Manager -->
      <div style="background: #11131c; border: 1px solid var(--border-color); border-radius: 8px; padding: 16px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; flex-wrap: wrap; gap: 10px;">
          <div>
            <h4 style="font-size: 13px; color: #fff; display: flex; align-items: center; gap: 8px;">
              <span>📑</span> Open Web Tabs &amp; Approvals
            </h4>
            <p style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">Currently Approved Tabs: <strong style="color: #38bdf8;">${approvedCount}</strong></p>
          </div>
          <div style="display: flex; gap: 8px;">
            <button class="btn-secondary-gray" id="btn-mcp-approve-all" style="font-size: 11px; padding: 6px 12px;">✓ Approve All Web Tabs</button>
            <button class="btn-secondary-gray" id="btn-mcp-revoke-all" style="font-size: 11px; padding: 6px 12px;">✕ Revoke All Tabs</button>
          </div>
        </div>

        <div style="overflow-x: auto;">
          <table style="width: 100%; border-collapse: collapse; font-size: 12px;">
            <thead>
              <tr style="border-bottom: 1px solid var(--border-color); color: var(--text-muted); text-align: left;">
                <th style="padding: 8px 10px;">Tab ID</th>
                <th style="padding: 8px 10px;">Title &amp; URL</th>
                <th style="padding: 8px 10px; text-align: center;">MCP Status</th>
                <th style="padding: 8px 10px; text-align: right;">Action</th>
              </tr>
            </thead>
            <tbody>
              ${openTabs.length === 0 ? `
                <tr><td colspan="4" style="text-align: center; padding: 24px; color: var(--text-muted);">No open browser tabs found.</td></tr>
              ` : openTabs.map(t => {
                const isApproved = t.approved === true;
                return `
                  <tr style="border-bottom: 1px solid rgba(255,255,255,0.04); background: ${isApproved ? 'rgba(34, 197, 94, 0.04)' : 'transparent'};">
                    <td style="padding: 10px; font-family: var(--font-mono); color: var(--text-muted);">${t.tab_id}</td>
                    <td style="padding: 10px; max-width: 380px;">
                      <div style="color: #fff; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(t.title || 'Untitled')}</div>
                      <div style="color: var(--text-dim); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(t.url || '')}</div>
                    </td>
                    <td style="padding: 10px; text-align: center;">
                      <span class="status-pill ${isApproved ? 'status-pill-active' : 'status-pill-disabled'}">${isApproved ? 'APPROVED' : 'BLOCKED'}</span>
                    </td>
                    <td style="padding: 10px; text-align: right;">
                      <button class="btn-secondary-gray btn-toggle-tab-approval" data-tab-id="${t.tab_id}" data-approved="${isApproved}" style="font-size: 11px; padding: 5px 10px;">
                        ${isApproved ? 'Revoke' : 'Approve'}
                      </button>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

// ─── Event Binding ───────────────────────────────────────────────────────────

function bindVisitSettings(workflow) {
  const input = document.getElementById('wf-visit-enabled');
  const path = document.getElementById('wf-visit-path');
  const form = document.getElementById('wf-visit-form');
  if (!workflow || !input || !path || !form) return;
  const status = document.getElementById('wf-visit-state');
  let savedEnabled = workflow.visit?.enabled === true;
  let pending = false;

  async function save(enabled) {
    if (pending) {
      input.checked = savedEnabled;
      return;
    }
    pending = true;
    input.closest('.wf-visit-settings').setAttribute('aria-busy', 'true');
    try {
      const result = await chrome.runtime.sendMessage({
        action: 'WORKFLOW_SET_VISIT', workflowId: workflow.id, enabled, pathPrefix: path.value,
        repeat: document.getElementById('wf-visit-repeat')?.checked === true,
        logoUrl: document.getElementById('wf-logo-url')?.value || '',
      });
      if (!result?.success) throw new Error(result?.error || 'Could not save the site visit setting.');
      savedEnabled = result.workflow.visit.enabled;
      path.value = result.workflow.visit.pathPrefix;
      showToast(savedEnabled ? 'Added to the Workflow menu. Its menu switch controls automatic runs.' : 'Removed from the Workflow menu. Automatic runs are off.');
    } catch (error) {
      showToast(error.message, true);
    } finally {
      input.checked = savedEnabled;
      status.textContent = savedEnabled ? 'On' : 'Off';
      input.closest('.wf-visit-settings').removeAttribute('aria-busy');
      pending = false;
    }
  }

  input.addEventListener('change', () => save(input.checked));
  form.addEventListener('submit', event => {
    event.preventDefault();
    save(savedEnabled);
  });
}

const studioWindow = chrome.windows.getCurrent().catch(() => null);

async function startStudioRecording(message) {
  const { [STORAGE_KEYS.WORKFLOWS]: existing } = await chrome.storage.local.get(STORAGE_KEYS.WORKFLOWS);
  if (message.parentWorkflowId && !existing?.some(workflow => workflow.id === message.parentWorkflowId)) {
    throw new Error('Save the main workflow first.');
  }
  const { workflowRecording } = await chrome.storage.session.get('workflowRecording');
  if (workflowRecording) throw new Error('Finish or cancel the current recording first.');
  const window = await studioWindow;
  const studioPanel = Boolean(chrome.sidePanel && window?.id != null);
  const panelRequested = studioPanel
    ? chrome.sidePanel.setOptions({ path: 'recorder.html?studio=1', enabled: true })
      .then(() => chrome.sidePanel.open({ windowId: window.id }))
      .then(() => true, () => false)
    : Promise.resolve(false);
  const result = await chrome.runtime.sendMessage({ ...message, action: 'WORKFLOW_RECORD_START', studioPanel });
  const opened = await panelRequested;
  if (!result?.success) {
    if (studioPanel) {
      await chrome.sidePanel.close?.({ windowId: window.id }).catch(() => {});
      await chrome.sidePanel.setOptions({ path: 'sidepanel.html', enabled: true }).catch(() => {});
    }
    throw new Error(result?.error || 'Could not open the recorder.');
  }
  return { ...result, panelOpened: opened || result.panelOpened };
}

function bindSubWorkflowEditor(parent) {
  const form = document.getElementById('wf-subworkflow-form');
  if (!form || !parent) return;
  const section = document.getElementById('wf-subworkflows');
  const addButton = document.getElementById('btn-add-subworkflow');
  const editor = document.getElementById('wf-subworkflow-editor');
  const nameField = document.getElementById('wf-subworkflow-name');
  const urlField = document.getElementById('wf-subworkflow-url');
  const submit = form.querySelector('button[type="submit"]');
  const cancel = document.getElementById('btn-cancel-subworkflow-edit');
  const openPanel = document.getElementById('btn-open-subworkflow-panel');
  const status = document.getElementById('wf-subworkflow-status');
  const children = savedSubWorkflows(parent);
  let editing = null;

  function showStatus(message, error = false) {
    status.hidden = !message;
    status.textContent = message;
    status.classList.toggle('wf-subworkflow-error', error);
  }

  urlField.addEventListener('input', () => urlField.setCustomValidity(''));
  nameField.addEventListener('input', () => nameField.setCustomValidity(''));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const name = nameField.value.trim();
    if (!name) {
      nameField.setCustomValidity('Enter a sub-workflow name.');
      nameField.reportValidity();
      return;
    }
    let startUrl;
    try { startUrl = subWorkflowRecordingUrl(urlField.value); }
    catch (error) {
      urlField.setCustomValidity(error.message);
      urlField.reportValidity();
      return;
    }
    submit.disabled = true;
    openPanel.hidden = true;
    showStatus('Opening the recording page…');
    try {
      const result = await startStudioRecording({
        parentWorkflowId: parent.id,
        subWorkflowId: editing?.id,
        name,
        startUrl,
      });
      if (result.panelOpened) {
        showStatus('Recorder opened on the sample page.');
        return;
      }
      openPanel.hidden = false;
      showStatus('The sample page is open. Click Open recorder to continue.');
      const studioTab = await chrome.tabs.getCurrent();
      if (studioTab?.id) await chrome.tabs.update(studioTab.id, { active: true });
      openPanel.onclick = async () => {
        try {
          await chrome.sidePanel.open({ tabId: result.tabId });
          await chrome.tabs.update(result.tabId, { active: true });
          showStatus('Recorder opened on the sample page.');
          openPanel.hidden = true;
        } catch (error) {
          showStatus(error.message, true);
        }
      };
      openPanel.focus();
    } catch (error) {
      showStatus(error.message, true);
    } finally {
      submit.disabled = false;
    }
  });

  function openEditor(child = null) {
    if (submit.disabled) return;
    editing = child;
    form.reset();
    nameField.setCustomValidity('');
    urlField.setCustomValidity('');
    nameField.value = editing?.name || '';
    urlField.value = editing?.recordingUrl || '';
    section.hidden = false;
    editor.hidden = false;
    addButton.setAttribute('aria-expanded', 'true');
    nameField.focus();
  }

  addButton.addEventListener('click', () => {
    if (editor.hidden || editing) openEditor();
    else nameField.focus();
  });
  document.querySelectorAll('[data-edit-subworkflow]').forEach(button => button.addEventListener('click', () => {
    openEditor(children[Number(button.dataset.editSubworkflow)]);
  }));
  cancel.addEventListener('click', () => {
    if (submit.disabled) return;
    editing = null;
    editor.hidden = true;
    section.hidden = children.length === 0 && openPanel.hidden;
    addButton.setAttribute('aria-expanded', 'false');
    addButton.focus();
  });
  document.querySelectorAll('[data-delete-subworkflow]').forEach(button => button.addEventListener('click', async () => {
    const child = children[Number(button.dataset.deleteSubworkflow)];
    if (!confirm(`Delete the sub-workflow "${child.name}"?`)) return;
    button.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({ action: 'WORKFLOW_DELETE_SUBWORKFLOW', parentWorkflowId: parent.id, subWorkflowId: child.id });
      if (!result?.success) throw new Error(result?.error || 'Could not delete the sub-workflow.');
    } catch (error) {
      showStatus(error.message, true);
    } finally {
      button.disabled = false;
    }
  }));
}

function attachEvents() {
  bindInternalAccessToggle(document.getElementById('settings-full-access'), chrome.storage, error => showToast(error.message, true));
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      currentTab = btn.getAttribute('data-tab');
      if (currentTab === 'mcp') await fetchMcpState();
      renderAppHub();
    });
  });

  // Search Workflows in left column
  const searchInput = document.getElementById('wf-search-input');
  searchInput?.addEventListener('input', (e) => {
    wfSearchQuery = e.target.value;
    const caret = e.target.selectionStart;
    renderAppHub();
    const nextSearch = document.getElementById('wf-search-input');
    nextSearch?.focus({preventScroll:true});
    if (caret != null) nextSearch?.setSelectionRange(caret,caret);
  });
  document.querySelectorAll('[data-workflow-logo]').forEach(image => {
    const fallback = () => {
      const url = chrome.runtime.getURL('assets/autofill-mark.svg');
      if (image.src !== url) image.src = url;
    };
    image.addEventListener('error',fallback,{once:true});
  });
  document.querySelectorAll('[data-wf-website]').forEach(button => button.addEventListener('click',() => {
    wfWebsiteFilter = button.dataset.wfWebsite;
    renderAppHub();
    document.querySelector('#wf-website-filter > summary')?.focus({preventScroll:true});
  }));

  // Select workflow from left column
  document.querySelectorAll('.wf-item-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      selectedWfIndex = parseInt(btn.getAttribute('data-widx'), 10) || 0;
      selectedStepIndex = 0;
      renderAppHub();
    });
  });

  document.querySelectorAll('.wf-node-block[data-sidx]').forEach(card => {
    card.addEventListener('click', event => {
      selectedStepIndex = Number(card.dataset.sidx);
      const focused = Boolean(event.target.closest('.wf-node-select'));
      renderAppHub();
      if (focused) document.querySelector(`[data-sidx="${selectedStepIndex}"] .wf-node-select`)?.focus({ preventScroll: true });
    });
  });

  document.querySelectorAll('[data-del-sidx]').forEach(button => {
    button.addEventListener('click', event => {
      event.stopPropagation();
      deleteStepByIndex(Number(button.dataset.delSidx));
    });
  });

  // Inspector updates & node saving
  const curWf = workflows[selectedWfIndex];
  bindVisitSettings(curWf);
  bindSubWorkflowEditor(curWf);

  document.querySelectorAll('[data-skip-sidx]').forEach(button => {
    button.addEventListener('click', async event => {
      event.stopPropagation();
      const index = Number(button.dataset.skipSidx);
      const step = curWf?.steps?.[index];
      if (!step || button.getAttribute('aria-busy') === 'true') return;
      const skipped = !step.disabled;
      button.setAttribute('aria-busy', 'true');
      try {
        const result = await chrome.runtime.sendMessage({
          type: 'AUTOFILL_WORKFLOW_STEP_SKIP', workflowId: curWf.id, stepId: step.id, index, skipped,
        });
        if (!result?.success) throw new Error(result?.error || 'Could not update the step.');
        showToast(skipped ? `Step ${index + 1} will be skipped.` : `Step ${index + 1} will run again.`);
      } catch (error) {
        showToast(error.message, true);
      } finally {
        button.removeAttribute('aria-busy');
      }
    });
  });

  const saveActiveStepEdits = async (showNotification = true) => {
    if (!curWf || !curWf.steps?.[selectedStepIndex]) return;
    const activeStep = curWf.steps[selectedStepIndex];
    const nameInput = document.getElementById('insp-name');
    if (nameInput) activeStep.name = nameInput.value;
    const valInput = document.getElementById('insp-val');
    if (valInput) activeStep.value = valInput.value;
    const waitInput = document.getElementById('insp-wait');
    if (waitInput) activeStep.waitMs = parseInt(waitInput.value, 10) || 400;
    const connSelect = document.getElementById('insp-connect');
    if (connSelect) activeStep.connectTo = connSelect.value || '';
    const onErrSelect = document.getElementById('insp-onerror');
    if (onErrSelect) activeStep.onError = onErrSelect.value;
    const branchSelect = document.getElementById('insp-branch-target');
    if (branchSelect) activeStep.branchStepId = branchSelect.value || '';
    const disChk = document.getElementById('insp-chk-disable');
    if (disChk) activeStep.disabled = disChk.checked;
    const stopChk = document.getElementById('insp-chk-stop');
    if (stopChk) activeStep.stopAfter = stopChk.checked;
    delete activeStep.stopOnSuccess;
    const finalChk = document.getElementById('insp-chk-final');
    if (finalChk) activeStep.finalSubmit = finalChk.checked;
    const chatAiChk = document.getElementById('insp-chk-chat-ai-mode');
    if (chatAiChk) activeStep.chatAiMode = chatAiChk.checked;

    // If Step 1 open_url, sync with workflow startUrl
    if (selectedStepIndex === 0 && activeStep.type === 'open_url' && activeStep.value) {
      curWf.startUrl = normalizeUrl(activeStep.value);
      const propUrlEl = document.getElementById('wf-prop-url');
      if (propUrlEl) propUrlEl.value = curWf.startUrl;
    }
    curWf.updatedAt = Date.now();
    await persist(STORAGE_KEYS.WORKFLOWS, workflows, showNotification ? '💾 Node changes saved successfully!' : undefined);
    renderAppHub();
  };

  if (curWf && curWf.steps?.[selectedStepIndex]) {
    const activeStep = curWf.steps[selectedStepIndex];
    document.getElementById('insp-name')?.addEventListener('input', (e) => { activeStep.name = e.target.value; });
    document.getElementById('insp-name')?.addEventListener('change', () => saveActiveStepEdits(false));
    document.getElementById('insp-val')?.addEventListener('input', (e) => {
      activeStep.value = e.target.value;
      if (selectedStepIndex === 0 && activeStep.type === 'open_url') {
        curWf.startUrl = normalizeUrl(e.target.value);
        const propUrlEl = document.getElementById('wf-prop-url');
        if (propUrlEl) propUrlEl.value = curWf.startUrl;
      }
    });
    document.getElementById('insp-val')?.addEventListener('change', () => saveActiveStepEdits(false));
    document.getElementById('insp-val')?.addEventListener('blur', () => saveActiveStepEdits(false));
    document.getElementById('insp-wait')?.addEventListener('input', (e) => { activeStep.waitMs = parseInt(e.target.value, 10) || 400; });
    document.getElementById('insp-wait')?.addEventListener('change', () => saveActiveStepEdits(false));
    document.getElementById('insp-connect')?.addEventListener('change', (e) => {
      activeStep.connectTo = e.target.value;
      saveActiveStepEdits(false);
    });
    document.getElementById('insp-onerror')?.addEventListener('change', (e) => {
      activeStep.onError = e.target.value;
      const grp = document.getElementById('insp-branch-group');
      if (grp) grp.style.display = e.target.value === 'branch' ? 'block' : 'none';
      saveActiveStepEdits(false);
    });
    document.getElementById('insp-branch-target')?.addEventListener('change', (e) => {
      activeStep.branchStepId = e.target.value;
      saveActiveStepEdits(false);
    });
    document.getElementById('insp-chk-disable')?.addEventListener('change', (e) => {
      activeStep.disabled = e.target.checked;
      saveActiveStepEdits(false);
    });
    document.getElementById('insp-chk-stop')?.addEventListener('change', (e) => {
      activeStep.stopAfter = e.target.checked;
      saveActiveStepEdits(false);
    });
    document.getElementById('insp-chk-final')?.addEventListener('change', (e) => {
      activeStep.finalSubmit = e.target.checked;
      saveActiveStepEdits(false);
    });
    document.getElementById('insp-chk-chat-ai-mode')?.addEventListener('change', (e) => {
      activeStep.chatAiMode = e.target.checked;
      persist(STORAGE_KEYS.WORKFLOWS, workflows, 'Updated Chat AI mode.');
    });
    document.getElementById('insp-chk-ai-loop')?.addEventListener('change', (e) => {
      activeStep.isAiLoop = e.target.checked;
      activeStep.badge = activeStep.isAiLoop ? 'AI LOOP' : 'AI';
      persist(STORAGE_KEYS.WORKFLOWS, workflows, 'Updated AI Loop mode.');
      renderAppHub();
    });

    // Save Node Button
    document.getElementById('btn-save-node-edits')?.addEventListener('click', () => saveActiveStepEdits(true));


    document.getElementById('btn-run-and-record-branch')?.addEventListener('click', async () => {
      if (branchRecordingPending) return;
      branchRecordingPending = true;
      activeStep.id ||= crypto.randomUUID();
      const branchFromStepId = activeStep.id;
      const stepNumber = selectedStepIndex + 1;
      try {
        await saveActiveStepEdits(false);
        showToast(`Running through Step ${stepNumber}…`);
        const result = await startStudioRecording({ workflowId: curWf.id, branchFromStepId });
        if (result.panelOpened) {
          showToast(`Ready to record a branch after Step ${stepNumber}.`);
        } else {
          const button = document.getElementById('btn-open-branch-recorder');
          if (!button) return;
          const studio = await chrome.tabs.getCurrent();
          if (studio?.id) await chrome.tabs.update(studio.id, { active: true });
          button.hidden = false;
          button.onclick = async () => {
            try {
              await chrome.sidePanel.open({ tabId: result.tabId });
              await chrome.tabs.update(result.tabId, { active: true });
              button.hidden = true;
            } catch (error) {
              showToast(error.message, true);
            }
          };
          button.focus();
          showToast(`Step ${stepNumber} is ready. Click Open recorder to continue.`);
        }
      } catch (error) {
        const studio = await chrome.tabs.getCurrent().catch(() => null);
        if (studio?.id) await chrome.tabs.update(studio.id, { active: true }).catch(() => {});
        showToast(error.message, true);
      } finally {
        branchRecordingPending = false;
      }
    });
  }

  document.getElementById('btn-del-node-btn')?.addEventListener('click', () => deleteStepByIndex(selectedStepIndex));
  document.getElementById('btn-del-branch-cascade-btn')?.addEventListener('click', () => deleteStepByIndex(selectedStepIndex, true));

  async function deleteStepByIndex(stepIndex, connected = false) {
    const steps = curWf?.steps || [];
    const step = steps[stepIndex];
    if (!step) return;
    if (steps.length <= 1) {
      showToast('A workflow needs at least one step.', true);
      return;
    }
    const graph = workflowPaths(steps);
    const indices = new Set([stepIndex]);
    if (connected) {
      for (const index of indices) {
        for (const branch of graph.branches.get(index) || []) {
          for (const child of branch.indices) indices.add(child);
        }
        const next = graph.indexById.get(steps[index].connectTo);
        if (next !== undefined && graph.pathByIndex[next] === graph.pathByIndex[index]) indices.add(next);
        const branchTarget = graph.indexById.get(steps[index].branchStepId);
        if (branchTarget !== undefined) indices.add(branchTarget);
        if (graph.pathByIndex[index] !== graph.pathByIndex[graph.first] && graph.next[index] !== undefined) {
          indices.add(graph.next[index]);
        }
      }
    }
    const title = step.name || 'Step ' + (stepIndex + 1);
    const note = indices.size > 1 ? ` and ${indices.size - 1} connected step(s)` : '';
    const disconnect = !connected && graph.branches.has(stepIndex) ? '\n\nBranches starting here will be disconnected.' : '';
    if (!confirm(`Delete "${title}"${note}?${disconnect}`)) return;
    const removedIds = new Set([...indices].map(index => steps[index].id).filter(Boolean));
    curWf.steps = steps.filter((_, index) => !indices.has(index));
    if (!curWf.steps.length) {
      curWf.steps.push({ id: crypto.randomUUID(), type: 'open_url', name: 'Open page', value: curWf.startUrl, waitMs: 400 });
    }
    for (const item of curWf.steps) {
      if (removedIds.has(item.connectTo)) delete item.connectTo;
      if (removedIds.has(item.branchStepId)) {
        const nextBranchStep = curWf.steps.find(child => !child.branchId && child.branchParentId === item.id);
        if (nextBranchStep) item.branchStepId = nextBranchStep.id;
        else {
          delete item.branchStepId;
          if (item.onError === 'branch') item.onError = 'stop';
        }
      }
    }
    selectedStepIndex = Math.min(selectedStepIndex, curWf.steps.length - 1);
    curWf.updatedAt = Date.now();
    await persist(STORAGE_KEYS.WORKFLOWS, workflows, `${indices.size === 1 ? 'Step' : indices.size + ' steps'} deleted.`);
    renderAppHub();
  }

  // Add AI Node
  document.getElementById('btn-add-ai-node-btn')?.addEventListener('click', () => {
    if (!curWf) return;
    curWf.steps.push({
      id: 's_' + Date.now(),
      type: 'ai_fallback',
      name: 'Ask AI for unknown fields',
      value: 'Auto answer screening questions',
      isAiLoop: true,
      elementCount: 1,
      waitMs: 800,
      color: '#14b8a6',
      badge: 'AI LOOP',
      target: 'Screening questions',
      disabled: false,
      stopAfter: false,
      finalSubmit: false,
    });
    selectedStepIndex = curWf.steps.length - 1;
    persist(STORAGE_KEYS.WORKFLOWS, workflows, 'AI Node added.');
    renderAppHub();
  });

  // Add Stop Node
  document.getElementById('btn-add-stop-node-btn')?.addEventListener('click', () => {
    if (!curWf) return;
    curWf.steps.push({
      id: 's_' + Date.now(),
      type: 'stop',
      name: 'Stop Workflow',
      value: 'Workflow completed',
      waitMs: 500,
      color: '#ef4444',
      badge: 'STOP',
      target: '',
      disabled: false,
      stopAfter: true,
      finalSubmit: false,
    });
    selectedStepIndex = curWf.steps.length - 1;
    persist(STORAGE_KEYS.WORKFLOWS, workflows, 'Stop Node added.');
    renderAppHub();
  });

  // Add Skip Job Node
  document.getElementById('btn-add-skip-node-btn')?.addEventListener('click', async () => {
    if (!curWf) return;
    curWf.steps.push({
      id: 's_' + Date.now(),
      type: 'skip_job',
      name: 'Skip this job',
      value: 'Job is expired or already applied. Skipped cleanly.',
      waitMs: 400,
      color: '#eab308',
      badge: 'SKIP',
      target: 'Job Status Check',
      disabled: false,
      stopAfter: true,
      finalSubmit: false,
    });
    selectedStepIndex = curWf.steps.length - 1;
    await persist(STORAGE_KEYS.WORKFLOWS, workflows, 'Skip Job Node added.');
    renderAppHub();
  });

  // Start URL top input change listener
  document.getElementById('wf-prop-url')?.addEventListener('change', async (e) => {
    if (!curWf) return;
    const newUrl = normalizeUrl(e.target.value);
    curWf.startUrl = newUrl;
    if (curWf.steps?.[0]?.type === 'open_url') {
      curWf.steps[0].value = newUrl;
      curWf.steps[0].target = newUrl;
      curWf.steps[0].name = 'Open ' + newUrl;
    }
    curWf.updatedAt = Date.now();
    await persist(STORAGE_KEYS.WORKFLOWS, workflows, 'Start URL updated and saved.');
    renderAppHub();
  });

  // Save Workflow
  const saveWfHandler = async () => {
    if (curWf) {
      curWf.name = document.getElementById('wf-prop-name')?.value || curWf.name;
      curWf.startUrl = normalizeUrl(document.getElementById('wf-prop-url')?.value || curWf.startUrl);
      if (curWf.steps?.[0]?.type === 'open_url' && curWf.startUrl) {
        curWf.steps[0].value = curWf.startUrl;
        curWf.steps[0].target = curWf.startUrl;
      }
      curWf.updatedAt = Date.now();
      await persist(STORAGE_KEYS.WORKFLOWS, workflows, 'Workflow saved successfully!');
      renderAppHub();
    }
  };
  document.getElementById('btn-wf-save-main')?.addEventListener('click', saveWfHandler);

  // Helper to normalize entered URLs (preserves exact URLs!)
  function normalizeUrl(input) {
    let u = (input || '').trim();
    if (!u) return 'https://www.naukri.com/';
    if (u.startsWith('http://') || u.startsWith('https://')) return u;
    const lower = u.toLowerCase();
    if (lower === 'naukri') return 'https://www.naukri.com/';
    if (lower === 'indeed' || lower === 'inded') return 'https://www.indeed.com/';
    if (lower === 'linkedin') return 'https://www.linkedin.com/jobs/';
    if (!u.includes('.')) u = `https://www.google.com/search?q=${encodeURIComponent(u)}`;
    else u = 'https://' + u;
    return u;
  }

  // Manual create & record
  document.getElementById('btn-manual-open-record')?.addEventListener('click', async () => {
    const rawName = document.getElementById('manual-wf-name')?.value.trim();
    const name = rawName || getNextDefaultWorkflowName(workflows);
    const rawUrl = document.getElementById('manual-wf-url')?.value.trim() || 'https://www.naukri.com/';
    const targetUrl = normalizeUrl(rawUrl);

    const newWf = {
      id: 'wf_' + Date.now(),
      name,
      startUrl: targetUrl,
      resumeId: '',
      variables: { role: '', location: '' },
      createdAt: Date.now(),
      updatedAt: Date.now(),
      steps: [
        { id: 's1', type: 'open_url', name: 'Open page', value: targetUrl, waitMs: 400, color: '#22c55e', badge: 'URL', target: targetUrl, disabled: false, stopAfter: false, finalSubmit: false }
      ],
    };
    try {
      const result = await startStudioRecording({ name, startUrl: targetUrl, workflow: newWf });
      selectedWfIndex = 0;
      selectedStepIndex = 0;
      renderAppHub();
      if (!result.panelOpened) showToast('Open AutoFill in the browser sidebar to continue recording.');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Run main workflow (Executes steps on page, no AI chat sidebar)
  document.getElementById('btn-wf-run-main')?.addEventListener('click', async () => {
    if (!curWf) return;
    await saveWfHandler();
    try {
      showToast(`Starting workflow "${curWf.name}"...`);
      const res = await chrome.runtime.sendMessage({
        action: 'WORKFLOW_RUN',
        workflowId: curWf.id,
        workflow: curWf,
      });
      if (res?.success) {
        showToast(`Workflow "${curWf.name}" running in target tab!`);
      } else {
        showToast(`Could not start workflow: ${res?.error || 'Unknown error'}`, true);
      }
    } catch (err) {
      showToast('Run error: ' + err.message, true);
    }
  });

  // Test to this node (Executes steps up to selected node, no AI chat sidebar)
  document.getElementById('btn-test-node-btn')?.addEventListener('click', async () => {
    if (!curWf) return;
    await saveWfHandler();
    try {
      showToast(`Testing workflow up to Step ${selectedStepIndex + 1}...`);
      const res = await chrome.runtime.sendMessage({
        action: 'WORKFLOW_RUN',
        workflowId: curWf.id,
        workflow: curWf,
        stopAfterIndex: selectedStepIndex,
      });
      if (res?.success) {
        showToast(`Testing up to Step ${selectedStepIndex + 1} running in target tab!`);
      } else {
        showToast(`Could not start test: ${res?.error || 'Unknown error'}`, true);
      }
    } catch (err) {
      showToast('Test error: ' + err.message, true);
    }
  });

  // ── Autofill V4 Style Workflow Status Modal ────────────────────────────────
  let wfStatusPollInterval = null;

  async function openWorkflowStatusModal() {
    let overlay = document.getElementById('wf-status-modal-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'wf-status-modal-overlay';
      overlay.className = 'wf-status-modal-overlay';
      document.body.appendChild(overlay);
    }

    const closeStatusModal = () => {
      if (wfStatusPollInterval) {
        clearInterval(wfStatusPollInterval);
        wfStatusPollInterval = null;
      }
      overlay?.remove();
    };

    overlay.onclick = (e) => {
      if (e.target === overlay) {
        closeStatusModal();
      }
    };

    const updateModalContent = async () => {
      let state = null;
      try {
        const res = await chrome.runtime.sendMessage({ action: 'WORKFLOW_STATUS' });
        state = res?.state || null;
      } catch (_) {}

      const curWf = workflows[selectedWfIndex] || workflows[0];
      const status = (state?.status || 'idle').toLowerCase();
      const statusUpper = status.toUpperCase();
      const stepCount = Number(state?.stepCount || curWf?.steps?.length || 1);
      const stepIndex = Number(state?.stepIndex !== undefined ? state.stepIndex : 0);
      const displayStep = Math.min(stepIndex + 1, stepCount);
      const progressPercent = Math.min(100, Math.round((displayStep / Math.max(1, stepCount)) * 100));
      const activeWorkflowName = state?.workflowName || curWf?.name || 'Workflow';
      const messageOrAction = state?.message || state?.error || (status === 'running' ? 'Executing node sequence...' : (status === 'completed' ? 'All workflow steps finished successfully.' : 'No active run.'));
      const isRunning = status === 'running';
      const logs = Array.isArray(state?.logs) ? state.logs : [];

      overlay.innerHTML = `
        <div class="wf-status-card" id="wf-status-card">
          <div class="wf-status-header">
            <div class="wf-status-header-title">
              <span style="font-size: 18px;">📊</span>
              <span>Workflow Run Status</span>
            </div>
            <button class="wf-status-close-btn" id="btn-close-status-modal" title="Close status">✕</button>
          </div>

          <div class="wf-status-body">
            <div class="wf-status-summary-row">
              <div>
                <div style="font-size: 11px; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.5px;">Active Workflow</div>
                <div class="wf-status-name">${escapeHtml(activeWorkflowName)}</div>
              </div>
              <span class="wf-status-badge ${status}">${statusUpper}</span>
            </div>

            <div>
              <div style="display: flex; justify-content: space-between; font-size: 12px; margin-bottom: 6px; color: #cbd5e1;">
                <span>Progress</span>
                <span>Step ${displayStep} of ${stepCount} (${progressPercent}%)</span>
              </div>
              <div class="wf-status-progress-track">
                <div class="wf-status-progress-bar" style="width: ${progressPercent}%;"></div>
              </div>
            </div>

            <div class="wf-status-current-box">
              <div style="font-size: 11px; color: #94a3b8; margin-bottom: 4px; font-weight: 600;">Current State & Action:</div>
              <div style="color: #e2e8f0; font-weight: 500;">${escapeHtml(messageOrAction)}</div>
            </div>

            <div>
              <div style="font-size: 11px; color: #94a3b8; margin-bottom: 6px; font-weight: 600;">Execution Logs (${logs.length} entries):</div>
              <div class="wf-status-log-box" id="wf-status-log-box">
                ${logs.length > 0 ? logs.map(l => `<div class="wf-status-log-line">${escapeHtml(l)}</div>`).join('') : '<div style="color: #64748b; font-style: italic;">No logs recorded yet.</div>'}
              </div>
            </div>
          </div>

          <div class="wf-status-actions">
            ${isRunning ? `<button class="btn-danger-outline" id="btn-status-stop-wf" style="padding: 6px 14px; font-weight: 700; border-color: #ef4444; color: #f87171;">⏹️ Stop Workflow</button>` : ''}
            <button class="btn-secondary-gray" id="btn-status-refresh" style="padding: 6px 14px;">🔄 Refresh</button>
            <button class="btn-primary-blue" id="btn-status-done" style="padding: 6px 16px;">Done</button>
          </div>
        </div>
      `;

      const logBox = document.getElementById('wf-status-log-box');
      if (logBox) logBox.scrollTop = logBox.scrollHeight;

      document.getElementById('btn-close-status-modal')?.addEventListener('click', closeStatusModal);
      document.getElementById('btn-status-done')?.addEventListener('click', closeStatusModal);
      document.getElementById('btn-status-refresh')?.addEventListener('click', updateModalContent);
      document.getElementById('btn-status-stop-wf')?.addEventListener('click', async () => {
        await chrome.runtime.sendMessage({ action: 'WORKFLOW_RUN_STOP' }).catch(() => {});
        await chrome.runtime.sendMessage({ action: 'STOP_BATCH_APPLY' }).catch(() => {});
        showToast('Workflow cancelled.');
        setTimeout(updateModalContent, 400);
      });
    };

    await updateModalContent();

    if (wfStatusPollInterval) clearInterval(wfStatusPollInterval);
    wfStatusPollInterval = setInterval(async () => {
      if (!document.body.contains(overlay)) {
        clearInterval(wfStatusPollInterval);
        wfStatusPollInterval = null;
        return;
      }
      const res = await chrome.runtime.sendMessage({ action: 'WORKFLOW_STATUS' }).catch(() => null);
      if (res?.state?.status === 'running') {
        updateModalContent();
      }
    }, 1200);
  }

  // Status button: Opens modern Autofill V4 style interactive status modal
  document.getElementById('btn-wf-status')?.addEventListener('click', () => {
    openWorkflowStatusModal();
  });

  // Delete Current Workflow (Allowed even if only 1 workflow remains)
  document.getElementById('btn-del-wf-main')?.addEventListener('click', async () => {
    if (!curWf) return;
    if (confirm(`Delete "${curWf?.name}"?`)) {
      workflows.splice(selectedWfIndex, 1);
      selectedWfIndex = Math.max(0, Math.min(selectedWfIndex, workflows.length - 1));
      selectedStepIndex = 0;
      await persist(STORAGE_KEYS.WORKFLOWS, workflows, 'Workflow deleted.');
      renderAppHub();
    }
  });

  // Delete all workflows from the Studio sidebar or Settings.
  const handleDeleteAllWorkflows = async () => {
    if (!workflows || workflows.length === 0) {
      showToast('No workflows to delete.', true);
      return;
    }
    const count = workflows.length;
    if (confirm(`Are you sure you want to delete ALL ${count} recorded workflow(s)?\n\nThis will permanently remove all workflows and branches you created. This action cannot be undone.`)) {
      workflows = [];
      selectedWfIndex = 0;
      selectedStepIndex = 0;
      await persist(STORAGE_KEYS.WORKFLOWS, [], `All ${count} workflow(s) deleted.`);
      chrome.runtime.sendMessage({ action: 'WORKFLOW_DELETE_ALL' }).catch(() => {});
      renderAppHub();
    }
  };

  document.getElementById('btn-delete-all-wf')?.addEventListener('click', handleDeleteAllWorkflows);
  document.getElementById('btn-delete-all-workflows')?.addEventListener('click', handleDeleteAllWorkflows);

  const profileFields = document.getElementById('profile-extra-list');
  document.getElementById('btn-add-profile-field')?.addEventListener('click', () => {
    profileFields.insertAdjacentHTML('beforeend', renderProfileField());
    profileFields.lastElementChild.querySelector('.profile-extra-question').focus();
  });
  profileFields?.addEventListener('click', event => {
    const remove = event.target.closest('.profile-extra-remove');
    if (remove) remove.closest('.profile-extra-row').remove();
  });

  document.getElementById('btn-save-profile')?.addEventListener('click', async event => {
    const details = [];
    const names = new Set();
    for (const row of profileFields.querySelectorAll('.profile-extra-row')) {
      const question = row.querySelector('.profile-extra-question').value.trim();
      const answer = row.querySelector('.profile-extra-answer').value.trim();
      if (!question && !answer) continue;
      if (!question || !answer) return showToast('Enter both a field name and an answer for each custom detail.', true);
      if (names.has(question.toLowerCase())) return showToast('Use a unique field name for each custom detail.', true);
      names.add(question.toLowerCase());
      row.dataset.id ||= `qa_${crypto.randomUUID()}`;
      details.push({id:row.dataset.id,question,answer,matchType:'exact',profileField:true});
    }
    const nextProfile = {
      fullName: document.getElementById('prof-fullName')?.value || '',
      email: document.getElementById('prof-email')?.value || '',
      phone: document.getElementById('prof-phone')?.value || '',
      altPhone: document.getElementById('prof-altPhone')?.value || '',
      address: document.getElementById('prof-address')?.value || '',
      city: document.getElementById('prof-city')?.value || '',
      state: document.getElementById('prof-state')?.value || '',
      degree: document.getElementById('prof-degree')?.value || '',
      graduationYear: document.getElementById('prof-gradYear')?.value || '',
      university: document.getElementById('prof-university')?.value || '',
      skills: document.getElementById('prof-skills')?.value || '',
      linkedin: document.getElementById('prof-linkedin')?.value || '',
      github: document.getElementById('prof-github')?.value || '',
      expectedSalary: document.getElementById('prof-expectedSalary')?.value || '',
      noticePeriod: document.getElementById('prof-noticePeriod')?.value || '',
    };
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const stored = await chrome.storage.local.get([STORAGE_KEYS.USER_PROFILE, STORAGE_KEYS.CUSTOM_ANSWERS]);
      const rules = Array.isArray(stored[STORAGE_KEYS.CUSTOM_ANSWERS]) ? stored[STORAGE_KEYS.CUSTOM_ANSWERS] : [];
      const nextAnswers = [...details,...rules.filter(rule => !rule.profileField)];
      const mergedProfile = {...stored[STORAGE_KEYS.USER_PROFILE], ...nextProfile};
      await chrome.storage.local.set({[STORAGE_KEYS.USER_PROFILE]:mergedProfile,[STORAGE_KEYS.CUSTOM_ANSWERS]:nextAnswers});
      profile = mergedProfile;
      customAnswers = nextAnswers;
      showToast('User details saved.');
    } catch (error) {
      showToast(`Save failed: ${error.message}`, true);
    } finally {
      button.disabled = false;
    }
  });

  // AI Extract File Input Change: show selected filename
  document.getElementById('ai-extract-file')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    const nameEl = document.getElementById('ai-extract-filename');
    if (nameEl && file) {
      nameEl.textContent = file.name;
    }
  });

  // AI Auto-Extract & Fill Button Action
  document.getElementById('btn-ai-extract-profile')?.addEventListener('click', async () => {
    const fileInput = document.getElementById('ai-extract-file');
    const textArea = document.getElementById('ai-extract-text');
    const statusEl = document.getElementById('ai-extract-status');
    const file = fileInput?.files?.[0];
    const pastedText = (textArea?.value || '').trim();

    if (!file && !pastedText) {
      showToast('Please choose a resume/PDF file or paste profile text.', true);
      return;
    }

    if (statusEl) {
      statusEl.style.display = 'inline-block';
      statusEl.textContent = '🤖 Analyzing credentials with AI...';
    }

    try {
      let fileText = '';
      if (file) {
        if (file.type === 'text/plain' || file.name.endsWith('.txt')) {
          fileText = await new Promise((resolve) => {
            const r = new FileReader();
            r.onload = () => resolve(r.result || '');
            r.readAsText(file);
          });
        } else {
          fileText = await new Promise((resolve) => {
            const r = new FileReader();
            r.onload = () => {
              const uint8 = new Uint8Array(r.result);
              let text = '';
              let curWord = '';
              for (let i = 0; i < uint8.length && text.length < 30000; i++) {
                const c = uint8[i];
                if ((c >= 32 && c <= 126) || c === 10 || c === 13 || c === 9) {
                  curWord += String.fromCharCode(c);
                } else {
                  if (curWord.length >= 2) text += curWord + ' ';
                  curWord = '';
                }
              }
              if (curWord.length >= 2) text += curWord;
              const cleaned = text
                .replace(/obj[\s\S]*?endobj/g, ' ')
                .replace(/<<[\s\S]*?>>/g, ' ')
                .replace(/stream[\s\S]*?endstream/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();
              resolve(cleaned.length > 100 ? cleaned : text.slice(0, 15000));
            };
            r.readAsArrayBuffer(file);
          });
        }
      }

      const combinedText = (pastedText ? pastedText + '\n\n' : '') + fileText;
      if (!combinedText.trim()) {
        showToast('Could not read text from document. Please paste resume text directly.', true);
        if (statusEl) statusEl.style.display = 'none';
        return;
      }

      const res = await chrome.runtime.sendMessage({
        action: 'AI_EXTRACT_USER_DETAILS',
        text: combinedText,
        fileName: file?.name || 'Resume Document',
      });

      if (res?.success && res.profile) {
        profile = { ...emptyProfile(), ...res.profile };
        const setVal = (id, val) => {
          const el = document.getElementById(id);
          if (el && val !== undefined && val !== null) el.value = val;
        };
        setVal('prof-fullName', profile.fullName);
        setVal('prof-email', profile.email);
        setVal('prof-phone', profile.phone);
        setVal('prof-altPhone', profile.altPhone);
        setVal('prof-address', profile.address);
        setVal('prof-city', profile.city);
        setVal('prof-state', profile.state);
        setVal('prof-degree', profile.degree);
        setVal('prof-gradYear', profile.graduationYear);
        setVal('prof-university', profile.university);
        setVal('prof-skills', profile.skills);
        setVal('prof-linkedin', profile.linkedin);
        setVal('prof-github', profile.github);
        setVal('prof-expectedSalary', profile.expectedSalary);
        setVal('prof-noticePeriod', profile.noticePeriod);

        await persist(STORAGE_KEYS.USER_PROFILE, profile, '✨ User Details extracted & auto-filled by AI!');
        if (statusEl) {
          statusEl.textContent = '✅ Extraction complete!';
          setTimeout(() => { if (statusEl) statusEl.style.display = 'none'; }, 2400);
        }
      } else {
        showToast(`Extraction failed: ${res?.error || 'AI could not parse profile'}`, true);
        if (statusEl) statusEl.style.display = 'none';
      }
    } catch (err) {
      showToast(`Extraction error: ${err.message}`, true);
      if (statusEl) statusEl.style.display = 'none';
    }
  });

  // ── Multi-Provider & API Key Studio Events ──

  // Custom Provider Dropdown Toggle & Selection
  const providerTrigger = document.getElementById('btn-provider-dropdown');
  const providerDropdownContainer = document.getElementById('provider-custom-dropdown');
  const providerMenu = document.getElementById('provider-dropdown-menu');

  providerTrigger?.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = providerDropdownContainer?.classList.contains('open');
    document.querySelectorAll('.custom-dropdown-container.open').forEach(el => el.classList.remove('open'));
    if (!isOpen) {
      providerDropdownContainer?.classList.add('open');
      providerTrigger.setAttribute('aria-expanded', 'true');
    } else {
      providerTrigger.setAttribute('aria-expanded', 'false');
    }
  });

  providerMenu?.querySelectorAll('.custom-dropdown-item').forEach(item => {
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      const val = item.getAttribute('data-value');
      if (!val) return;
      selectedAddProvider = val;

      const logoEl = document.getElementById('selected-provider-logo');
      if (logoEl) logoEl.innerHTML = getProviderLogoSvg(selectedAddProvider, 22);

      const nameEl = document.getElementById('selected-provider-name');
      if (nameEl) nameEl.textContent = PROVIDER_METADATA[val]?.name || val;

      const nameInput = document.getElementById('input-add-provider-name');
      if (nameInput) {
        nameInput.placeholder = PROVIDER_METADATA[val]?.name || 'Name (Optional)';
      }

      const keyInput = document.getElementById('input-add-provider-key');
      if (keyInput) {
        keyInput.placeholder = PROVIDER_METADATA[val]?.placeholder || 'Enter API Key / Token';
      }

      const hiddenInput = document.getElementById('sel-add-provider');
      if (hiddenInput) {
        hiddenInput.value = val;
        hiddenInput.dispatchEvent(new Event('change'));
      }

      providerMenu.querySelectorAll('.custom-dropdown-item').forEach(it => {
        const isSel = it.getAttribute('data-value') === val;
        it.classList.toggle('selected', isSel);
        let checkEl = it.querySelector('.dropdown-item-check');
        if (isSel && !checkEl) {
          checkEl = document.createElement('span');
          checkEl.className = 'dropdown-item-check';
          checkEl.textContent = '✓';
          it.appendChild(checkEl);
        } else if (!isSel && checkEl) {
          checkEl.remove();
        }
      });

      providerDropdownContainer?.classList.remove('open');
      providerTrigger?.setAttribute('aria-expanded', 'false');
    });
  });

  // Custom Model Dropdown Toggle & Selection
  document.querySelectorAll('.model-dropdown-trigger').forEach(trigger => {
    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      const container = trigger.closest('.custom-model-dropdown');
      const isOpen = container?.classList.contains('open');
      document.querySelectorAll('.custom-dropdown-container.open').forEach(el => el.classList.remove('open'));
      if (!isOpen) {
        container?.classList.add('open');
      }
    });
  });

  document.querySelectorAll('.model-dropdown-menu .custom-dropdown-item').forEach(item => {
    item.addEventListener('click', async (e) => {
      e.stopPropagation();
      const modelId = item.getAttribute('data-model-id');
      const keyId = item.getAttribute('data-id');
      const container = item.closest('.custom-model-dropdown');
      if (!container) return;

      const nameEl = container.querySelector('.model-dropdown-selected-name');
      if (nameEl) nameEl.textContent = item.querySelector('.dropdown-item-name')?.textContent || modelId;

      const hiddenSelect = container.querySelector('.key-model-select');
      if (hiddenSelect) {
        hiddenSelect.value = modelId;
        hiddenSelect.dispatchEvent(new Event('change'));
      }

      container.querySelectorAll('.custom-dropdown-item').forEach(it => {
        const isSel = it.getAttribute('data-model-id') === modelId;
        it.classList.toggle('selected', isSel);
        let checkEl = it.querySelector('.dropdown-item-check');
        if (isSel && !checkEl) {
          checkEl = document.createElement('span');
          checkEl.className = 'dropdown-item-check';
          checkEl.textContent = '✓';
          it.appendChild(checkEl);
        } else if (!isSel && checkEl) {
          checkEl.remove();
        }
      });

      container.classList.remove('open');
    });
  });

  // Global Outside Click & Escape Handlers (registered once)
  if (!window.__customDropdownHandlersBound) {
    window.__customDropdownHandlersBound = true;
    document.addEventListener('click', () => {
      document.querySelectorAll('.custom-dropdown-container.open').forEach(el => {
        el.classList.remove('open');
        const trigger = el.querySelector('.custom-dropdown-trigger');
        if (trigger) trigger.setAttribute('aria-expanded', 'false');
      });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        document.querySelectorAll('.custom-dropdown-container.open').forEach(el => {
          el.classList.remove('open');
          const trigger = el.querySelector('.custom-dropdown-trigger');
          if (trigger) trigger.setAttribute('aria-expanded', 'false');
        });
      }
    });
  }

  // Quick Add Provider Button
  document.getElementById('btn-quick-add-provider')?.addEventListener('click', async () => {
    const p = selectedAddProvider || 'omniroute';
    const meta = PROVIDER_METADATA[p] || { name: p, defaultModel: '', defaultBaseUrl: '' };
    const customName = document.getElementById('input-add-provider-name')?.value.trim();
    const customKey = document.getElementById('input-add-provider-key')?.value.trim() || '';

    const newKeyObj = {
      id: `${p}_${Date.now()}`,
      provider: p,
      label: customName || meta.name,
      baseUrl: meta.defaultBaseUrl || '',
      key: customKey,
      model: meta.defaultModel || '',
      accountId: '',
      enabled: true,
      usedToday: 0,
      dailyLimit: 1000,
      createdAt: Date.now(),
    };

    if (!Array.isArray(byokConfig.apiKeys)) byokConfig.apiKeys = [];
    byokConfig.apiKeys.push(newKeyObj);
    if (!byokConfig.activeKeyId) {
      byokConfig.activeKeyId = newKeyObj.id;
      byokConfig.activeProvider = p;
    }

    await persist(STORAGE_KEYS.BYOK_CONFIG, byokConfig, `Added ${newKeyObj.label}!`);
    await persist(STORAGE_KEYS.API_KEYS, byokConfig.apiKeys);
    renderAppHub();
  });

  // Enter key in Add Provider inputs triggers Add
  const handleAddEnter = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('btn-quick-add-provider')?.click();
    }
  };
  document.getElementById('input-add-provider-name')?.addEventListener('keydown', handleAddEnter);
  document.getElementById('input-add-provider-key')?.addEventListener('keydown', handleAddEnter);

  // Save All Keys
  document.getElementById('btn-save-all-keys')?.addEventListener('click', async () => {
    document.querySelectorAll('.provider-box-compact').forEach(card => {
      const id = card.id.replace('card-key-', '');
      const keyObj = (byokConfig.apiKeys || []).find(k => k.id === id);
      if (!keyObj) return;

      const urlInput = card.querySelector('.key-field-baseurl');
      const keyInput = card.querySelector('.key-field-key');
      const modelSelect = card.querySelector('.key-model-select');
      const accountInput = card.querySelector('.key-field-accountid');

      const prior = {...keyObj};
      if (urlInput) keyObj.baseUrl = urlInput.value.trim();
      if (keyInput) keyObj.key = keyInput.value.trim();
      if (modelSelect?.value) keyObj.model = modelSelect.value;
      if (accountInput) keyObj.accountId = accountInput.value.trim();
      if (!sameModelConnection(prior,keyObj)) {
        delete keyObj.modelTest;
        delete testResults[id];
      }

      if (keyObj.provider === 'omniroute') {
        byokConfig.omniroute = { baseUrl: keyObj.baseUrl, apiKey: keyObj.key, model: keyObj.model };
      } else if (keyObj.provider === 'gemini') {
        byokConfig.gemini = { apiKey: keyObj.key, model: keyObj.model };
      } else if (keyObj.provider === 'openai') {
        byokConfig.openai = { apiKey: keyObj.key, model: keyObj.model };
      }
    });

    await persist(STORAGE_KEYS.BYOK_CONFIG, byokConfig, '✅ All API keys saved successfully!');
    await persist(STORAGE_KEYS.API_KEYS, byokConfig.apiKeys);
    renderAppHub();
  });

  // Toggle Password Visibility in Key Input
  document.querySelectorAll('.btn-toggle-eye').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id');
      if (id) {
        const input = document.getElementById(`input-key-${id}`);
        if (input) {
          input.type = input.type === 'password' ? 'text' : 'password';
        }
      } else {
        const input = btn.closest('.compact-input-eye')?.querySelector('input');
        if (input) {
          input.type = input.type === 'password' ? 'text' : 'password';
        }
      }
    });
  });

  document.querySelectorAll('.btn-test-key').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      const keyObj = (byokConfig.apiKeys || []).find(k => k.id === id);
      if (!keyObj || runningModelTests.has(id)) return;
      const card = btn.closest('.provider-box-compact');
      const read = (selector, fallback = '') => card.querySelector(selector)?.value.trim() ?? fallback;
      btn.textContent = 'Testing…';
      btn.disabled = true;
      void testAllModels({...keyObj},{
        provider:keyObj.provider,
        key:read('.key-field-key'),
        baseUrl:read('.key-field-baseurl'),
        accountId:read('.key-field-accountid',keyObj.accountId || ''),
        model:read('.key-model-select') || keyObj.model || '',
      });
    });
  });

  // Change Model on Card
  document.querySelectorAll('.key-model-select').forEach(sel => {
    sel.addEventListener('change', async (e) => {
      const id = sel.getAttribute('data-id');
      const keyObj = (byokConfig.apiKeys || []).find(k => k.id === id);
      if (keyObj) {
        keyObj.model = e.target.value;
        await persist(STORAGE_KEYS.BYOK_CONFIG, byokConfig, `Model updated to ${keyObj.model}`);
        await persist(STORAGE_KEYS.API_KEYS, byokConfig.apiKeys);
      }
    });
  });

  // Toggle Key Enabled
  document.querySelectorAll('.btn-toggle-key').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      const keyObj = (byokConfig.apiKeys || []).find(k => k.id === id);
      if (keyObj) {
        keyObj.enabled = keyObj.enabled === false ? true : false;
        await persist(STORAGE_KEYS.BYOK_CONFIG, byokConfig, `${keyObj.label || keyObj.provider} ${keyObj.enabled ? 'Enabled' : 'Disabled'}`);
        await persist(STORAGE_KEYS.API_KEYS, byokConfig.apiKeys);
        renderAppHub();
      }
    });
  });

  // Set Key as Primary
  document.querySelectorAll('.btn-set-primary-key').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      const keyObj = (byokConfig.apiKeys || []).find(k => k.id === id);
      if (keyObj) {
        byokConfig.activeKeyId = id;
        byokConfig.activeProvider = keyObj.provider;
        await persist(STORAGE_KEYS.BYOK_CONFIG, byokConfig, `Set ${keyObj.label || keyObj.provider} as Primary active provider!`);
        await persist(STORAGE_KEYS.API_KEYS, byokConfig.apiKeys);
        renderAppHub();
      }
    });
  });

  // Delete Key
  document.querySelectorAll('.btn-del-key').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      if (!confirm('Are you sure you want to delete this API key configuration?')) return;
      byokConfig.apiKeys = (byokConfig.apiKeys || []).filter(k => k.id !== id);
      if (byokConfig.activeKeyId === id && byokConfig.apiKeys.length > 0) {
        byokConfig.activeKeyId = byokConfig.apiKeys[0].id;
        byokConfig.activeProvider = byokConfig.apiKeys[0].provider;
      }
      delete testResults[id];
      await persist(STORAGE_KEYS.BYOK_CONFIG, byokConfig, 'API key deleted.');
      await persist(STORAGE_KEYS.API_KEYS, byokConfig.apiKeys);
      renderAppHub();
    });
  });

  // Master Prompt Save & Reset
  document.getElementById('btn-save-prompt')?.addEventListener('click', async () => {
    systemPrompt = document.getElementById('master-system-prompt')?.value || '';
    await persist(STORAGE_KEYS.SYSTEM_PROMPT, systemPrompt, 'Master System Prompt saved!');
  });
  document.getElementById('btn-reset-prompt')?.addEventListener('click', async () => {
    if (confirm('Reset Master Prompt to default?')) {
      systemPrompt = DEFAULT_MASTER_SYSTEM_PROMPT;
      const el = document.getElementById('master-system-prompt');
      if (el) el.value = systemPrompt;
      await persist(STORAGE_KEYS.SYSTEM_PROMPT, systemPrompt, 'Prompt reset.');
    }
  });

  // Custom Answers Events
  document.getElementById('btn-open-qa-modal')?.addEventListener('click', () => {
    const el = document.getElementById('new-qa-drawer');
    if (el) el.style.display = 'block';
  });
  document.getElementById('btn-cancel-qa')?.addEventListener('click', () => {
    const el = document.getElementById('new-qa-drawer');
    if (el) el.style.display = 'none';
  });
  document.getElementById('btn-save-qa-entry')?.addEventListener('click', async () => {
    const q = document.getElementById('qa-new-q')?.value.trim();
    const a = document.getElementById('qa-new-a')?.value.trim();
    const t = document.getElementById('qa-new-type')?.value || 'contains';
    if (!q || !a) return alert('Enter question pattern and answer.');
    customAnswers.push({ id: 'qa_' + Date.now(), question: q, answer: a, matchType: t });
    await persist(STORAGE_KEYS.CUSTOM_ANSWERS, customAnswers, 'Answer rule saved!');
    renderAppHub();
  });
  document.querySelectorAll('.btn-del-qa').forEach(btn => {
    btn.addEventListener('click', async () => {
      const idx = parseInt(btn.getAttribute('data-idx'), 10);
      customAnswers.splice(idx, 1);
      await persist(STORAGE_KEYS.CUSTOM_ANSWERS, customAnswers, 'Rule removed.');
      renderAppHub();
    });
  });

  // ── Documents & Media Events ──
  // Category Filter Pills
  document.querySelectorAll('.doc-filter-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      selectedDocCategory = pill.getAttribute('data-cat') || 'all';
      renderAppHub();
    });
  });

  const documentInput = document.getElementById('resume-file-input');
  const chooseDocument = document.getElementById('choose-doc-file');
  chooseDocument?.addEventListener('click', () => documentInput.click());
  documentInput?.addEventListener('change', async () => {
    const file = documentInput.files?.[0];
    if (!file) return;
    const status = document.getElementById('chosen-doc-name');
    documentInput.value = '';
    chooseDocument.disabled = true;
    status.textContent = `Saving ${file.name}…`;
    try {
      const category = getDocumentCategory(file.name, file.type);
      const record = await updateDocumentLibrary('add', {...await readDeviceDocument(file), category});
      recentDocumentSave = record.name;
      await loadAllData();
      if (['documents', 'resumes'].includes(currentTab)) {
        if (selectedDocCategory !== category) selectedDocCategory = 'all';
        renderAppHub();
        document.getElementById('choose-doc-file')?.focus();
      }
      showToast(`Saved ${record.name}`);
    } catch (error) {
      status.textContent = error.message;
      showToast(`Could not save document. ${error.message}`, true);
    } finally {
      chooseDocument.disabled = false;
    }
  });

  document.getElementById('document-picker-switch')?.addEventListener('change', async event => {
    const toggle = event.currentTarget;
    toggle.disabled = true;
    const mode = toggle.checked ? 'all_web' : 'workflow_only';
    try {
      await chrome.storage.local.set({[STORAGE_KEYS.FILE_UPLOAD_MODE]:mode});
      fileUploadMode = mode;
    } catch (error) {
      showToast(`Could not change the file picker. ${error.message}`, true);
    } finally {
      syncDocumentPickerSwitch();
      toggle.disabled = false;
    }
  });

  document.querySelectorAll('.btn-set-default').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      try {
        await updateDocumentLibrary('default', id);
        defaultResumeId = id;
        renderAppHub();
        showToast('Default document set.');
      } catch (error) { showToast(`Could not set default document: ${error.message}`, true); }
    });
  });

  document.querySelectorAll('.btn-del-res').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      try {
        await updateDocumentLibrary('remove', id);
        await loadAllData();
        renderAppHub();
        showToast('Document deleted.');
      } catch (error) { showToast(`Could not delete document: ${error.message}`, true); }
    });
  });

  // ── History Events ──
  document.getElementById('select-history-retention')?.addEventListener('change', async (e) => {
    const val = parseInt(e.target.value, 10);
    historyRetentionDays = isNaN(val) ? 2 : val;
    await persist(
      STORAGE_KEYS.HISTORY_RETENTION_DAYS,
      historyRetentionDays,
      `History retention set to ${historyRetentionDays === 0 ? 'Disabled (not saving)' : (historyRetentionDays === -1 ? 'Keep Forever' : `${historyRetentionDays} Days`)}!`
    );

    // Prune existing history immediately based on new policy
    const { prunedChat, prunedRunState, wasPruned } = pruneOldHistory(historyRetentionDays, chatHistoryList, workflowRunHistory);
    chatHistoryList = prunedChat;
    workflowRunHistory = prunedRunState;
    await chrome.storage.local.set({
      byok_chat_history: chatHistoryList,
      workflowRunState: workflowRunHistory,
    }).catch(() => {});

    renderAppHub();
  });

  document.getElementById('btn-clear-history')?.addEventListener('click', async () => {
    if (confirm('Clear all execution and agent activity history?')) {
      const cleared = await chrome.runtime.sendMessage({ type: 'AUTOFILL_CHAT_STORE', action: 'clear' });
      if (!cleared?.ok) { showToast('Could not clear saved chats. Please try again.'); return; }
      chatHistoryList = [];
      workflowRunHistory = null;
      await chrome.storage.local.set({ byok_chat_history: [], workflowRunState: null });
      showToast('Execution and chat history cleared!');
      renderAppHub();
    }
  });

  // ── Settings Preferences Save ──
  document.getElementById('btn-save-settings-tab')?.addEventListener('click', async () => {
    const rad = document.querySelector('input[name="rad-decision"]:checked');
    aiDecisionMode = rad?.value || 'autonomous';
    redirectsInNewTab = document.getElementById('chk-redirect-new-tab')?.checked ?? true;
    allowMultiTabControl = document.getElementById('chk-multi-tab')?.checked ?? true;
    aiChatSameTab = document.getElementById('chk-chat-same-tab')?.checked ?? true;
    allowSettingsAccess = document.getElementById('chk-settings-access')?.checked ?? true;
    await persist(STORAGE_KEYS.AI_DECISION_MODE, aiDecisionMode);
    await persist(STORAGE_KEYS.REDIRECT_NEW_TAB, redirectsInNewTab);
    await persist(STORAGE_KEYS.ALLOW_MULTI_TAB, allowMultiTabControl);
    await persist(STORAGE_KEYS.AI_CHAT_SAME_TAB, aiChatSameTab);
    await persist(STORAGE_KEYS.ALLOW_SETTINGS_ACCESS, allowSettingsAccess, 'Preferences saved successfully!');
    renderAppHub();
  });

  // ── Workspace MCP Bridge Events ──
  if (currentTab === 'mcp') {
    // Toggle password visibility
    const btnToggleMcpToken = document.getElementById('btn-toggle-mcp-token');
    const inputMcpToken = document.getElementById('mcp-pairing-token');
    btnToggleMcpToken?.addEventListener('click', () => {
      if (inputMcpToken.type === 'password') {
        inputMcpToken.type = 'text';
        btnToggleMcpToken.textContent = 'Hide';
      } else {
        inputMcpToken.type = 'password';
        btnToggleMcpToken.textContent = 'Show';
      }
    });

    // Owner-selected pairing file generated locally by the launcher.
    document.getElementById('btn-paste-default-mcp-token')?.addEventListener('click', () => {
      const picker = document.createElement('input'); picker.type = 'file'; picker.accept = '.json,application/json';
      picker.onchange = async () => {
        try {
          const file = picker.files?.[0]; if (!file) return;
          if (file.size > 8192) throw new Error('Pairing file is too large.');
          const data = JSON.parse(await file.text());
          const url = new URL(data.bridge_url);
          if (url.protocol !== 'ws:' || !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) throw new Error('Bridge must use a local WebSocket URL.');
          if (typeof data.pairing_token !== 'string' || data.pairing_token.length < 32) throw new Error('Invalid pairing token.');
          document.getElementById('mcp-bridge-url').value = url.href;
          const input = document.getElementById('mcp-pairing-token'); input.value = data.pairing_token; input.type = 'password';
          showToast('Pairing imported. Save Bridge Settings to connect.');
        } catch (error) { showToast(error.message, true); }
      };
      picker.click();
    });

    // Save Bridge Config
    document.getElementById('btn-mcp-save-config')?.addEventListener('click', () => {
      const btn = document.getElementById('btn-mcp-save-config');
      const bridgeUrl = (document.getElementById('mcp-bridge-url')?.value || '').trim();
      const token = (document.getElementById('mcp-pairing-token')?.value || '').trim();
      if (token && token.length < 32) {
        showToast('Pairing token must contain at least 32 characters', true);
        return;
      }
      if (btn) {
        btn.disabled = true;
        btn.innerHTML = `<span class="btn-spinner"></span> Saving &amp; Reconnecting...`;
      }
      chrome.runtime.sendMessage({ action: 'popup.save', bridgeUrl, token }, (res) => {
        if (res?.ok) {
          showToast('✅ Bridge settings saved! Checking connection...');
          mcpBridgeConfig.bridgeUrl = bridgeUrl;
          if (token) mcpBridgeConfig.token = token;
          let attempts = 0;
          const poll = setInterval(async () => {
            attempts++;
            const state = await fetchMcpState();
            if ((state?.connected && state?.authenticated) || attempts >= 4) {
              clearInterval(poll);
              if (state?.connected && state?.authenticated) {
                showToast('🟢 Workspace MCP Bridge Connected!');
              } else if (state?.lastError) {
                showToast(`⚠️ Connection issue: ${state.lastError}`, true);
              }
              renderAppHub();
            }
          }, 400);
        } else {
          showToast(`❌ Save failed: ${res?.error || 'Unknown error'}`, true);
          if (btn) {
            btn.disabled = false;
            btn.innerHTML = `💾 Save Bridge Settings`;
          }
        }
      });
    });

    // Reconnect Bridge
    document.getElementById('btn-mcp-reconnect')?.addEventListener('click', () => {
      const btn = document.getElementById('btn-mcp-reconnect');
      if (btn) {
        btn.disabled = true;
        btn.innerHTML = `<span class="btn-spinner"></span> Reconnecting...`;
      }
      showToast('🔄 Reconnecting to Workspace MCP Bridge...');
      chrome.runtime.sendMessage({ action: 'popup.reconnect' }, (res) => {
        if (res?.ok === false) {
          showToast(`❌ Reconnect error: ${res?.error || 'Failed'}`, true);
          if (btn) {
            btn.disabled = false;
            btn.innerHTML = `⚡ Reconnect`;
          }
          return;
        }
        let attempts = 0;
        const poll = setInterval(async () => {
          attempts++;
          const state = await fetchMcpState();
          if ((state?.connected && state?.authenticated) || attempts >= 4) {
            clearInterval(poll);
            if (state?.connected && state?.authenticated) {
              showToast('🟢 Workspace MCP Bridge Connected!');
            } else if (state?.lastError) {
              showToast(`⚠️ Connection issue: ${state.lastError}`, true);
            } else if (state?.statusMessage) {
              showToast(state.statusMessage);
            }
            renderAppHub();
          }
        }, 500);
      });
    });

    // Mode Toggle (Ask vs Full)
    document.querySelectorAll('input[name="rad-mcp-mode"]').forEach(radio => {
      radio.addEventListener('change', (e) => {
        const mode = e.target.value;
        chrome.runtime.sendMessage({ action: 'popup.control_mode', mode }, (res) => {
          if (res?.ok) {
            mcpControlMode = mode;
            showToast(`Control mode changed to ${mode.toUpperCase()}`);
            renderAppHub();
          } else {
            showToast(res?.error || 'Failed to update mode', true);
          }
        });
      });
    });

    // Toggle Tab Approval (Approve / Revoke)
    document.querySelectorAll('.btn-toggle-tab-approval').forEach(btn => {
      btn.addEventListener('click', () => {
        const tabId = parseInt(btn.getAttribute('data-tab-id'), 10);
        const isApproved = btn.getAttribute('data-approved') === 'true';
        const action = isApproved ? 'popup.revoke' : 'popup.approve';
        chrome.runtime.sendMessage({ action, tab_id: tabId }, async (res) => {
          if (res?.ok) {
            showToast(isApproved ? `Tab ${tabId} revoked.` : `Tab ${tabId} approved!`);
            await fetchMcpState();
            renderAppHub();
          } else {
            showToast(res?.error || 'Action failed', true);
          }
        });
      });
    });

    // Approve All Tabs
    document.getElementById('btn-mcp-approve-all')?.addEventListener('click', () => {
      chrome.runtime.sendMessage({ action: 'popup.approve_all' }, async (res) => {
        if (res?.ok) {
          showToast(`Approved ${res.result?.approved_count || 'all'} tabs!`);
          await fetchMcpState();
          renderAppHub();
        } else {
          showToast(res?.error || 'Failed to approve tabs', true);
        }
      });
    });

    // Revoke All Tabs
    document.getElementById('btn-mcp-revoke-all')?.addEventListener('click', () => {
      chrome.runtime.sendMessage({ action: 'popup.stop' }, async () => {
        showToast('All tab approvals revoked.');
        chrome.runtime.sendMessage({ action: 'popup.resume' }, async () => {
          await fetchMcpState();
          renderAppHub();
        });
      });
    });

    // Stop All Operations
    document.getElementById('btn-mcp-stop-all')?.addEventListener('click', () => {
      chrome.runtime.sendMessage({ action: 'popup.stop' }, async () => {
        showToast('⏹ Emergency Stop executed. All operations cancelled.');
        await fetchMcpState();
        renderAppHub();
      });
    });

    // Pending Action Decisions (Allow / Reject)
    document.querySelectorAll('.btn-mcp-allow').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-req-id');
        chrome.runtime.sendMessage({ action: 'popup.control_decide', id, allow: true }, async () => {
          showToast('Action allowed');
          await fetchMcpState();
          renderAppHub();
        });
      });
    });

    document.querySelectorAll('.btn-mcp-reject').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-req-id');
        chrome.runtime.sendMessage({ action: 'popup.control_decide', id, allow: false }, async () => {
          showToast('Action rejected');
          await fetchMcpState();
          renderAppHub();
        });
      });
    });
  }
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text || '';
  return div.innerHTML;
}
