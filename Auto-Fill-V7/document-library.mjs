import { savedDocuments } from './chat-form-knowledge.mjs';

export const DOCUMENT_KEYS = ['resumes', 'uploadedFiles', 'defaultResume'];

export function readDeviceDocument(file, label = '') {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.onload = () => resolve({
      name: file.name,
      label: label.trim() || file.name.replace(/\.[^/.]+$/, '') || file.name,
      type: file.type || 'application/octet-stream',
      size: file.size,
      data: String(reader.result).split(',', 2)[1],
    });
    reader.readAsDataURL(file);
  });
}

// Documents and the workflow picker can write at the same time in different extension contexts.
export function updateDocumentLibrary(action, value) {
  return navigator.locks.request('autofill-document-library', async () => {
    const storage = chrome.storage.local;
    const data = await storage.get(DOCUMENT_KEYS);
    const resumes = Array.isArray(data.resumes) ? data.resumes : [];
    if (action === 'add') {
      if (typeof value?.name !== 'string' || !value.name || typeof value.data !== 'string' || !value.data) {
        throw new Error('The selected file could not be saved.');
      }
      const {name, label, type, size, data: bytes, category} = value;
      const firstDocument = !data.defaultResume && !savedDocuments(data).length && ['pdf', 'document'].includes(category);
      const record = {id:`res_${crypto.randomUUID()}`, name, label, type, size, data:bytes, category, isDefault:firstDocument};
      await storage.set({resumes:[...resumes, record], defaultResume:data.defaultResume || (firstDocument ? record.id : null)});
      return record;
    }
    if (action === 'default') {
      if (!savedDocuments(data).some(file => file.id === value)) throw new Error('That file was removed from Documents.');
      await storage.set({defaultResume:value});
      return;
    }
    if (action === 'remove') {
      const keep = file => file.id !== value;
      await storage.set({resumes:resumes.filter(keep),
        uploadedFiles:Array.isArray(data.uploadedFiles) ? data.uploadedFiles.filter(keep) : [],
        defaultResume:data.defaultResume === value ? null : data.defaultResume || null});
      return;
    }
    throw new Error('Unknown document library action.');
  });
}
