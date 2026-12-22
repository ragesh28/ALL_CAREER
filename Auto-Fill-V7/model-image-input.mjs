// The direct Gemini and OpenAI list APIs may omit modalities. Use documented
// chat model IDs in that case and leave other catalog entries unknown.
const documentedImageModels = {
  gemini: /^(?:gemini-(?:(?:1\.5|2\.0|2\.5|3|3\.1)-(?:flash(?:-lite)?|pro)|3\.(?:5-flash(?:-lite)?|6-flash|8-flash(?:-lite)?)|4-hydrogen)(?:-(?:preview|exp|latest|\d[\d-]*))*|gemini-flash(?:-lite)?-latest|gemini-pro-latest)$/,
  openai: /^(?:gpt-4o(?:-mini)?|chatgpt-4o-latest|gpt-4\.1(?:-mini|-nano)?|gpt-5(?:\.\d+)?(?:-mini|-nano|-chat-latest)?|gpt-6(?:\.1)?-(?:astra|sol|luna|terra))(?:-\d{4}-\d{2}-\d{2})?$/,
  groq: /^meta-llama\/llama-4-(?:scout-17b-16e|maverick-17b-128e)-instruct$/,
};

export function modelImageInput(provider, model) {
  if (typeof model?.imageInput === 'boolean') return model.imageInput;
  const inputs = model?.input_modalities ?? model?.inputModalities ?? model?.architecture?.input_modalities ?? model?.modalities?.input;
  if (Array.isArray(inputs) && inputs.length && inputs.every(input => typeof input === 'string')) {
    return inputs.some(input => ['image', 'vision'].includes(input.toLowerCase()));
  }
  const vision = model?.capabilities?.vision ?? model?.supportsVision ?? model?.supports_vision;
  if (typeof vision === 'boolean') return vision;
  if (Array.isArray(model?.capabilities) && model.capabilities.includes('vision')) return true;

  const id = String(typeof model === 'string' ? model : model?.id || '').replace(/^models\//, '').toLowerCase();
  return Object.hasOwn(documentedImageModels, provider) && documentedImageModels[provider].test(id) ? true : null;
}

export function selectedModelImageInput(profile, modelId) {
  if (!profile || !modelId || profile.provider.startsWith('web-')) return null;
  const model = profile.models?.find(entry => (typeof entry === 'string' ? entry : entry.id) === modelId);
  return modelImageInput(profile.provider, model || modelId);
}
