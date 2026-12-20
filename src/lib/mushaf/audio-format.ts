const extensionsByMimeType = new Map([
  ['audio/mpeg', 'mp3'],
  ['audio/mp4', 'm4a'],
  ['audio/x-m4a', 'm4a'],
  ['audio/wav', 'wav'],
  ['audio/ogg', 'ogg'],
  ['audio/webm', 'webm'],
]);

export function recordingFormat(rawType: string, fallback: 'audio/wav' | 'audio/webm') {
  const mimeType = rawType.split(';')[0]?.trim() || fallback;
  const extension = extensionsByMimeType.get(mimeType);
  return extension ? { mimeType, extension } : null;
}
