// Reads and writes the stored settings record and upgrades records from earlier releases.
import settings from './settings.js';

export const key = 'bilismooth.config.v4';
// Teal was the default accent before schema 5, so every record from then holds it whether chosen or not. Blue
// replaces it once, on the first read; the rewritten record carries schema 5, so a later choice of teal stays.
function upgrade(stored, config) {
  if (!(stored.schemaVersion >= settings.defaults.schemaVersion) && config.accent === 'teal') config.accent = 'blue';
  return config;
}
export async function read(storage) {
  const current = await storage.get(key);
  if (current[key] && typeof current[key] === 'object') {
    const stored = current[key], config = upgrade(stored, settings.normalize(stored));
    const outdated = !(stored.schemaVersion >= settings.defaults.schemaVersion);
    if (outdated || (stored.selection === 'fixed' && config.selection === 'auto')) await storage.set({ [key]: config });
    return config;
  }
  return write(storage);
}
export async function write(storage, config) {
  const normalized = settings.normalize(config);
  await storage.set({ [key]: normalized });
  return normalized;
}
const migration = Object.freeze({ key, read, write });
export default migration;
