const textExt=/\.(txt|md|csv|tsv|json|xml|yaml|yml|js|ts|py|html|css|sql|log)$/i;
export function fileKind(file) {
  if (/\.(xlsx|xls|xlsm|ods)$/i.test(file.name)) return 'spreadsheet';
  if (textExt.test(file.name) || file.type?.startsWith('text/')) return 'text';
  if (file.type?.startsWith('image/')) return 'image';
  if (file.type?.startsWith('audio/')) return 'audio';
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return 'pdf';
  return 'unsupported';
}
export function checkAttachments(files, provider) {
  const total = files.reduce((sum,file)=>sum+(file.size||0),0);
  if (total > 12*1024*1024) throw new Error('Attachments together must be 12 MB or smaller.');
  for (const file of files) {
    const kind=fileKind(file);
    if (kind==='unsupported') throw new Error(`${file.name}: this file type cannot be analyzed yet.`);
    if (['pdf','audio'].includes(kind) && provider!=='gemini') throw new Error(`${file.name}: PDF and audio analysis currently require a direct Gemini profile. Select Gemini and try again.`);
    if (kind==='image' && !['gemini','omniroute','openrouter'].includes(provider)) throw new Error(`${file.name}: image analysis is not available for this provider. Select Gemini, OmniRoute, or OpenRouter with a vision model.`);
  }
}
export function geminiParts(message) {
  return [{text:message.content},...(message.attachments||[]).filter(f=>['image','audio','pdf'].includes(fileKind(f))).map(f=>({inlineData:{mimeType:fileKind(f)==='pdf'?'application/pdf':f.type,data:f.data}}))];
}
export function openAIContent(message) {
  const images=(message.attachments||[]).filter(f=>fileKind(f)==='image');
  return images.length ? [{type:'text',text:message.content},...images.map(f=>({type:'image_url',image_url:{url:`data:${f.type};base64,${f.data}`}}))] : message.content;
}
