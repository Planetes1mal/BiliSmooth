import settings from './settings.js';

export const key = 'bilismooth.config.v4';
function upgrade(stored, config) {
  if (!(stored.schemaVersion >= settings.defaults.schemaVersion) && config.accent === 'teal') config.accent = 'blue';
  return config;
}
export async function read(storage) {
  const current = await storage.get(key);
  if (current[key] && typeof current[key] === 'object') {
    const stored = current[key], config = upgrade(stored, settings.normalize(stored));
    if (!(stored.schemaVersion >= settings.defaults.schemaVersion)) await storage.set({ [key]: config });
    return config;
  }
  return write(storage);
}
export async function write(storage, config) {
  const normalized = settings.normalize(config);
  await storage.set({ [key]: normalized });
  return normalized;
}
