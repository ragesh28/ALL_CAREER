import { DOCUMENT_KEYS, updateDocumentLibrary } from './document-library.mjs';
import { savedDocuments } from './chat-form-knowledge.mjs';

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== 'AUTOFILL_DOCUMENT_PICKER' || sender.id !== chrome.runtime.id ||
      !Number.isInteger(sender.tab?.id) || !/^https?:\/\//.test(sender.url || '')) return;
  async function run() {
    if (message.action === 'list') {
      const stored = await chrome.storage.local.get(DOCUMENT_KEYS);
      return savedDocuments(stored).map(file => ({id:file.id, name:file.name, label:file.label,
        type:file.type || file.mimeType || '', size:file.size, isDefault:file.id === stored.defaultResume}));
    }
    // A file selected from AutoFill's picker is saved before it is attached. During
    // workflow recording this is always allowed; elsewhere it requires the user's
    // explicit "Use AutoFill for website uploads" preference.
    if (message.action === 'add') {
      const [{workflowRecording}, preferences] = await Promise.all([
        chrome.storage.session.get('workflowRecording'),
        chrome.storage.local.get('fileUploadMode'),
      ]);
      const recordingThisTab = workflowRecording?.tabId === sender.tab.id;
      if (!recordingThisTab && preferences.fileUploadMode !== 'all_web') {
        throw new Error('Turn on "Use AutoFill for website uploads" in Documents before saving a file from a webpage.');
      }
      const {id, name} = await updateDocumentLibrary('add', message.file);
      return {id, name};
    }
    throw new Error('Unknown file picker action.');
  }
  run().then(result => reply({ok:true, result}), error => reply({ok:false, error:error.message}));
  return true;
});
