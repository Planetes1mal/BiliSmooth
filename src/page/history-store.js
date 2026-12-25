// Regional challenger history in localStorage, keyed by time zone and language.
// Removes the keys of retired ranking and feedback formats once at startup.
import { createHistory } from '../core/playback-feedback.js';

const LEGACY_PREFIXES = ['bilismooth.routing.rank.', 'biliSmooth.playback-feedback.v1.'];
export const HISTORY_PREFIX = 'bilismooth.delivery-history.v1.';

export function createHistoryStore({ root, json, wallNow }) {
  const parse = text => Reflect.apply(json.parse, json, [text]), stringify = value => Reflect.apply(json.stringify, json, [value]);
  function regionKey() {
    try { return (root.Intl || Intl).DateTimeFormat().resolvedOptions().timeZone + '|' + (root.navigator?.language || ''); } catch { return 'unknown'; }
  }
  const key = () => HISTORY_PREFIX + regionKey();
  function removeLegacy() {
    try {
      const storage = root.localStorage;
      const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
      for (const name of keys) if (LEGACY_PREFIXES.some(prefix => name.startsWith(prefix))) storage.removeItem(name);
    } catch {}
  }
  removeLegacy();
  let saved; try { saved = parse(root.localStorage?.getItem(key()) || 'null'); } catch {}
  const history = createHistory({ now: wallNow, random: root.Math?.random, initial: saved });
  function save() { try { root.localStorage?.setItem(key(), stringify(history.snapshot())); } catch {} }
  return { history, save, key };
}
