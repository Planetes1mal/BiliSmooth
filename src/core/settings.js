export const candidatePool = Object.freeze([
  'upos-sz-mirrorcosov.bilivideo.com', 'upos-sz-mirroraliov.bilivideo.com',
  'upos-sz-mirrorali.bilivideo.com', 'upos-tf-all-hw.bilivideo.com', 'upos-sz-mirrorhw.bilivideo.com',
  'upos-sz-mirrorcos.bilivideo.com', 'upos-tf-all-tx.bilivideo.com',
  'upos-sz-mirrorhwb.bilivideo.com'
]);
export const fixedHosts = candidatePool;
const retiredHost = 'upos-sz-mirrorhwov.bilivideo.com';
export const customHostsMax = 8;
export const accents = Object.freeze(['blue', 'teal', 'green', 'orange', 'pink', 'graphite']);
export const floatingEntryTypes = Object.freeze(['icon', 'buffer', 'speed', 'combined']);
const legacyAccents = Object.freeze({ emerald: 'green', sunset: 'orange', peach: 'orange' });
export const SCHEMA_VERSION = 5;
export const defaults = Object.freeze({ schemaVersion: SCHEMA_VERSION, enabled: true, selection: 'auto',
  pcdnHost: candidatePool[0], candidatePool, customHosts: Object.freeze([]), mcdnStrategy: 'proxy-all', proxyHost: 'proxy-tf-all-ws.bilivideo.com',
  portHeuristic: true, stallRecovery: true, startOnBest: true, p2pGuard: false,
  lang: 'zh', accent: 'blue', theme: 'system', floatingEntryType: 'icon', showFloating: true, maxDepth: 20 });
export const cacheKey = 'bilismooth.startup.v4';

function cleanHost(raw) {
  if (typeof raw !== 'string' || raw.length > 300) return '';
  return raw.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
}
const uposHost = /^upos-[a-z0-9-]+\.bilivideo\.(?:com|cn|net)$/;
const bcacheHost = /^cn-[a-z]{2,12}-[a-z]{2,12}-bcache-\d{1,3}\.bilivideo\.(?:com|cn|net)$/;
const sharedUpos = host => host.split('.')[0].includes('302') || host === 'upos-sz-mirror14b.bilivideo.com';
export function isCdnHost(raw) {
  const host = cleanHost(raw);
  return bcacheHost.test(host) || uposHost.test(host) && !sharedUpos(host);
}
function customList(list) {
  const result = [];
  for (const raw of list.slice(0, 64)) {
    const host = cleanHost(raw);
    if (result.length < customHostsMax && isCdnHost(host) && !candidatePool.includes(host) && !result.includes(host)) result.push(host);
  }
  return result;
}
export function patch(value) {
  const raw = value && typeof value === 'object' ? value : {}, result = {};
  const input = { ...raw, accent: legacyAccents[raw.accent] || raw.accent };
  for (const key of ['enabled', 'portHeuristic', 'stallRecovery', 'startOnBest', 'p2pGuard', 'showFloating'])
    if (typeof input[key] === 'boolean') result[key] = input[key];
  for (const [key, values] of Object.entries({ selection: ['auto', 'fixed'],
    mcdnStrategy: ['proxy-all', 'proxy-v1', 'replace'], lang: ['zh', 'en'], accent: accents, theme: ['system', 'light', 'dark'], floatingEntryType: floatingEntryTypes }))
    if (values.includes(input[key])) result[key] = input[key];
  if (isCdnHost(input.pcdnHost)) result.pcdnHost = cleanHost(input.pcdnHost);
  if (Array.isArray(input.customHosts)) result.customHosts = customList(input.customHosts);
  if (typeof input.proxyHost === 'string' && /^proxy-[a-z0-9-]+\.bilivideo\.(?:com|cn|net)$/.test(cleanHost(input.proxyHost))) result.proxyHost = cleanHost(input.proxyHost);
  return result;
}
export function normalize(value) {
  const valid = patch(value);
  const result = { ...defaults, ...valid, schemaVersion: SCHEMA_VERSION, candidatePool: [...candidatePool], customHosts: valid.customHosts || [], maxDepth: 20 };
  const fixedHost = cleanHost(value?.pcdnHost);
  if (value?.selection === 'fixed' && (/\.akamaized\.net$/.test(fixedHost) || uposHost.test(fixedHost) && sharedUpos(fixedHost))) result.selection = 'auto';
  if (fixedHost === retiredHost && !result.customHosts.includes(retiredHost)) Object.assign(result, { selection: 'auto', pcdnHost: defaults.pcdnHost });
  if (value?.mode === 'off') result.enabled = false;
  return result;
}
const settings = Object.freeze({ defaults, normalize, patch, candidatePool, fixedHosts, customHostsMax, accents, floatingEntryTypes, isCdnHost, cacheKey });
export default settings;
