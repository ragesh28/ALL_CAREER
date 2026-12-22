export function verifiedModels(profile) {
  return Array.isArray(profile?.modelTest?.results)
    ? profile.modelTest.results.filter(result => result?.ok === true && typeof result.id === 'string' && result.id).map(({id,name,imageInput}) => ({id,name:name || id,imageInput}))
    : null;
}

export function availableModel(profile, selected) {
  const verified = verifiedModels(profile);
  if (!verified) return selected || '';
  return verified.some(model => model.id === selected) ? selected : verified[0]?.id || '';
}

export function sameModelConnection(a, b) {
  return a?.provider === b?.provider && ['key','baseUrl','accountId'].every(field =>
    String(a?.[field] || '').trim() === String(b?.[field] || '').trim());
}
