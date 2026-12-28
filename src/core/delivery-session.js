import { create as createCatalog } from './media-observer.js';
import { createPolicy, addressForHost as renderAddress } from './routing-policy.js';
import settings from './settings.js';

const ADDRESSED_VIDEOS = 8;
const upos = host => /^upos-[a-z0-9-]+\.bilivideo\.(?:com|cn|net)$/.test(host);
function fileName(raw) {
  let end = raw.length;
  for (const mark of '?#') { const at = raw.indexOf(mark); if (at >= 0 && at < end) end = at; }
  return raw.slice(raw.lastIndexOf('/', end - 1) + 1, end);
}
function identity(raw) {
  const key = fileName(raw), match = /^(\d+)[-_].*\.(?:m4s|mp4|flv)$/i.exec(key);
  return match ? { cid: match[1], key } : null;
}
export function create({ pool = settings.candidatePool } = {}) {
  const catalog = createCatalog(), policy = createPolicy(), sessions = new Map(), hosts = typeof pool === 'function' ? pool : () => pool;
  let latestCid = null, playingCid = null;
  function use(row) {
    if (latestCid === row.cid) return;
    latestCid = row.cid; sessions.delete(row.cid); sessions.set(row.cid, row);
    for (const old of [...sessions.values()].slice(0, -ADDRESSED_VIDEOS)) if (old.cid !== playingCid) old.representations.clear();
  }
  function collect(payload) {
    for (const track of catalog.collect(payload)) {
      const file = identity(track.url);
      if (!file) continue;
      const urls = new Map();
      for (const raw of track.urls) {
        const address = policy.describe(raw);
        if (identity(raw)?.key !== file.key || address.shared || address.live || !(upos(address.host) || address.international)) continue;
        if (!urls.has(address.host)) urls.set(address.host, raw);
      }
      if (!urls.size) continue;
      let row = sessions.get(file.cid);
      if (!row) { row = { cid: file.cid, duration: 0, requiredBps: 0, requestedVideo: null, representations: new Map() }; sessions.set(file.cid, row); }
      row.duration = track.duration;
      row.representations.set(file.key, { ...file, id: track.id, kind: track.kind, bandwidth: track.bandwidth, height: track.height,
        codecs: track.codecs, codecId: track.codecId, nativeHost: policy.describe(track.url).host, urls });
      use(row);
    }
    return current();
  }
  const cidOf = raw => identity(raw)?.cid ?? null, session = cid => sessions.get(cid) || null;
  function get(raw) { const file = identity(raw); return file ? sessions.get(file.cid)?.representations.get(file.key) || null : null; }
  const current = () => session(playingCid ?? latestCid);
  function play(cid) { playingCid = cid; }
  function request(raw) {
    const representation = get(raw);
    if (!representation) return null;
    use(session(representation.cid));
    if (representation.kind === 'video') {
      const row = session(representation.cid); row.requestedVideo = representation.key; row.nativeHost = representation.nativeHost;
      row.requiredBps = representation.bandwidth;
    }
    return representation;
  }
  function addressForHost(raw, host) {
    const representation = get(raw);
    if (!representation) return null;
    if (representation.urls.has(host)) return representation.urls.get(host);
    if (!hosts().includes(host)) return null;
    const source = [...representation.urls].find(([issuedHost]) => upos(issuedHost));
    return source ? renderAddress(source[1], host) : null;
  }
  function candidates(raw) {
    const representation = get(raw);
    return representation ? [...new Set([...representation.urls.keys(), ...hosts()])].filter(host => addressForHost(raw, host)) : [];
  }
  const issuedHosts = raw => [...get(raw)?.urls.keys() || []];
  function snapshot() {
    const row = current();
    return row ? { cid: row.cid, requiredBps: row.requiredBps,
      representations: [...row.representations.values()].map(rep => ({ id: rep.id, kind: rep.kind, bandwidth: rep.bandwidth, height: rep.height,
        codecs: rep.codecs, codecId: rep.codecId, requested: rep.key === row.requestedVideo, issuedHosts: [...rep.urls.keys()] })) } : null;
  }
  return { collect, request, addressForHost, candidates, issuedHosts, get, cidOf, session, play, current, snapshot };
}
const deliverySession = Object.freeze({ create });
export default deliverySession;
