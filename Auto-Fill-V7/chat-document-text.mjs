import { fileKind } from './chat-attachments.mjs';

const MAX_DOCUMENT_BYTES = 12 * 1024 * 1024;
const MAX_DOCUMENT_TEXT = 6000;

async function pdfText(bytes) {
  const { getDocument, GlobalWorkerOptions } = await import('./assets/vendor/pdf.min.mjs');
  GlobalWorkerOptions.workerSrc = new URL('./assets/vendor/pdf.worker.min.mjs', import.meta.url).href;
  const task = getDocument({ data: bytes, useWasm: false, isEvalSupported: false });
  try {
    const pdf = await task.promise;
    let text = '';
    for (let n = 1; n <= Math.min(pdf.numPages, 8) && text.length < MAX_DOCUMENT_TEXT; n++) {
      const page = await pdf.getPage(n);
      const {items} = await page.getTextContent();
      text += items.map(item => item.str ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('') + '\n';
    }
    return text;
  } finally {
    await task.destroy();
  }
}

function docxText(bytes) {
  const cfb = globalThis.XLSX?.CFB;
  if (!cfb) return '';
  const archive = cfb.read(bytes, {type:'array'});
  const entry = cfb.find(archive, '/word/document.xml');
  if (!entry?.content || entry.content.length > MAX_DOCUMENT_BYTES) return '';
  const xml = new DOMParser().parseFromString(new TextDecoder().decode(Uint8Array.from(entry.content)), 'application/xml');
  const paragraphs = xml.getElementsByTagNameNS('*', 'p');
  let text = '';
  for (const paragraph of paragraphs) {
    if (text.length >= MAX_DOCUMENT_TEXT) break;
    text += Array.from(paragraph.getElementsByTagNameNS('*', 't'), item => item.textContent).join('') + '\n';
  }
  return text;
}

export async function readSavedDocument(file) {
  const name = file.name || file.fileName || 'Document';
  const cached = [file.extractedText, file.text, file.textContent].find(value => typeof value === 'string' && value.trim());
  if (cached) return cached.trim().slice(0, MAX_DOCUMENT_TEXT);
  const encoded = file.data?.replace(/^data:[^,]*;base64,/, '');
  if (!encoded || encoded.length > MAX_DOCUMENT_BYTES * 4 / 3 + 4) return '';
  const kind = fileKind({name,type:file.type || file.mimeType});
  const read = kind === 'pdf' ? pdfText : /\.docx$/i.test(name) ? docxText :
    kind === 'text' ? bytes => new TextDecoder().decode(bytes) : null;
  if (!read) return '';
  try {
    const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
    return (await read(bytes)).trim().slice(0, MAX_DOCUMENT_TEXT);
  } catch {
    return '';
  }
}
