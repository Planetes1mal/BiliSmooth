// Regional challenger history in localStorage, keyed by time zone and language.
// Removes the keys of retired ranking and feedback formats once at startup.
import { createHistory } from '../core/playback-feedback.js';

const LEGACY_PREFIXES = ['bilismooth.routing.rank.', 'biliSmooth.playback-feedback.v1.'];
export const HISTORY_PREFIX = 'bilismooth.delivery-history.v1.';

export function createHistoryStore({ root, json, wallNow }) {
  const nativeParse = json.parse, parse = text => Reflect.apply(nativeParse, json, [text]), stringify = value => Reflect.apply(json.stringify, json, [value]);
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
  const rows = createHistory({ now: wallNow, random: root.Math?.random });
  let region, stored;
  function read() {
    const current = key();
    if (current !== region) { region = current; stored = undefined; rows.clear(); }
    try {
      const text = root.localStorage.getItem(region);
      if (text !== stored) { stored = text; rows.load(parse(text || 'null')); }
    } catch {}
  }
  function save() {
    try {
      const text = stringify(rows.snapshot()); root.localStorage.setItem(region, text);
      if (root.localStorage.getItem(region) === text) stored = text;
    } catch {}
  }
  const fresh = method => (...args) => { read(); return rows[method](...args); };
  const history = { recordRace: fresh('recordRace'), recordFailure: fresh('recordFailure'),
    challengers: fresh('challengers'), startHost: fresh('startHost'), clear: fresh('clear') };
  return { history, save, key };
}
