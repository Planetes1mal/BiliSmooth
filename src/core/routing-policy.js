// Delivery plans for media addresses. Protocol facts, policy intents and address rendering
// are separate operations; none performs transport, storage or recovery.
import settings from './settings.js';

// Service domains and URL fields are interoperability data.
const namespaces = [
  { suffixes: ['bilivideo.com', 'bilivideo.cn', 'bilivideo.net'], tag: 'distribution' },
  { suffixes: ['akamaized.net'], tag: 'international' },
  { suffixes: ['szbdyd.com', 'mountaintoys.cn', 'nexusedgeio.com', 'ahdohpiechei.com'], tag: 'shared' },
  { suffixes: ['mcdn.bilivideo.com', 'mcdn.bilivideo.cn', 'mcdn.bilivideo.net'], tag: 'relay-source' },
  { suffixes: ['szbdyd.com'], tag: 'scheduler' }
];
const mediaText = /m4s|mp4|flv|m3u8|upgcxcode|resource|live-bvc|[\t\n\r]/i;
const within = (host, suffix) => host === suffix || host.endsWith('.' + suffix);
const sharedMarker = params => Array.from(params).some(([key, value]) => key.toLowerCase() === 'os' && value.toLowerCase() === 'mcdn');
function readAddress(input) {
  if (typeof input !== 'string' && !(input instanceof URL)) return null;
  try {
    const url = new URL(input, 'https://www.bilibili.com/');
    if (!['https:', 'http:'].includes(url.protocol)) return null;
    const host = url.hostname, labels = host.split('.'), tags = new Set();
    for (const group of namespaces) if (group.suffixes.some(suffix => within(host, suffix))) tags.add(group.tag);
    const numeric = host.startsWith('[') || labels.length === 4 && labels.every(label => /^\d+$/.test(label));
    const redirector = labels[0].startsWith('upos-') && labels[0].includes('302');
    if (numeric || redirector || host === 'upos-sz-mirror14b.bilivideo.com' || /mcdn|%/i.test(url.search) && sharedMarker(url.searchParams)) tags.add('shared');
    if (tags.has('relay-source')) tags.add('shared');
    const media = /\.(m4s|mp4|flv|m3u8)$/i.test(url.pathname)
      || ['upgcxcode', 'v1/resource', 'live-bvc'].some(prefix => url.pathname.startsWith('/' + prefix + '/'));
    const authorityEnd = url.href.indexOf('/', url.href.indexOf('://') + 3);
    return { canonical: url.href, host, tags, media,
      live: url.pathname.startsWith('/live-bvc/'), resourceFormat: url.pathname.startsWith('/v1/resource/'),
      unusualPort: !!url.port && !['80', '443'].includes(url.port),
      userInfo: url.username ? url.username + (url.password ? ':' + url.password : '') + '@' : '',
      resource: url.href.slice(authorityEnd), sourceHint: tags.has('scheduler') ? url.searchParams.get('xy_usource') : null };
  } catch { return null; }
}
function originFor(authority) {
  if (typeof authority !== 'string' || /[/?#@\s]/.test(authority)) throw Error('Invalid delivery authority');
  return new URL('https://' + authority + '/').origin;
}
function direct(address, authority) {
  const origin = originFor(authority);
  return origin.slice(0, 8) + address.userInfo + origin.slice(8) + address.resource;
}
// The same signed resource on another host, spelling preserved.
export function addressForHost(raw, host) {
  const address = readAddress(raw);
  if (!address) throw Error('Invalid media address');
  return direct(address, host);
}
function describeAddress(address, config) {
  const tags = new Set(address?.tags || []);
  if (config.portHeuristic && address?.unusualPort) tags.add('shared');
  return { host: address?.host || '', media: !!address?.media, live: !!address?.live,
    shared: tags.has('shared'), relaySource: tags.has('relay-source'), international: tags.has('international'),
    distribution: tags.has('distribution'), scheduler: tags.has('scheduler') };
}
function createPlanner(config) {
  const enabled = config.enabled && config.mode !== 'off';
  function plan(address, facts) {
    const hint = address.sourceHint, source = hint && readAddress(hint.includes('://') ? hint : 'https://' + hint)?.host;
    if (source) return { url: direct(address, source), reason: 'scheduler-source' };
    if (facts.relaySource && (config.mcdnStrategy === 'proxy-all' || config.mcdnStrategy === 'proxy-v1' && address.resourceFormat))
      return { url: originFor(config.proxyHost) + '/?' + new URLSearchParams([['url', address.canonical]]), reason: 'compatibility-relay' };
    if (facts.shared || config.selection === 'fixed' && (config.rewriteAkamai && facts.international
      || config.mode === 'force' && (facts.distribution || facts.international))) return { url: direct(address, config.pcdnHost), reason: 'selected-route' };
    return null;
  }
  return raw => {
    const original = String(raw ?? ''), address = readAddress(raw), facts = describeAddress(address, config);
    const planned = enabled && facts.media && !facts.live && facts.host !== config.proxyHost ? plan(address, facts) : null;
    return planned ? { changed: planned.url !== original, original, ...planned } : { changed: false, original, url: original };
  };
}
function graphCopy(input) {
  const copies = new Map([[input, Array.isArray(input) ? [] : {}]]), pending = [input];
  while (pending.length) {
    const source = pending.pop(), target = copies.get(source);
    for (const key of Object.keys(source)) {
      let value = source[key];
      if (value && typeof value === 'object') {
        if (!copies.has(value)) { copies.set(value, Array.isArray(value) ? [] : {}); pending.push(value); }
        value = copies.get(value);
      }
      Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
    }
  }
  return copies;
}
function objects(input, depthLimit) {
  const queue = [{ value: input, depth: 0 }], seen = new Set(), found = [];
  for (let at = 0; at < queue.length; at++) {
    const { value, depth } = queue[at];
    if (!value || typeof value !== 'object' || seen.has(value) || depth > depthLimit) continue;
    seen.add(value); found.push(value);
    for (const child of Object.values(value)) if (child && typeof child === 'object') queue.push({ value: child, depth: depth + 1 });
  }
  return found;
}
// route(raw): the plan for one address. prepare(payload): a routed copy of a playinfo payload. describe(raw): address facts.
export function createPolicy(value) {
  const config = settings.normalize(value), route = createPlanner(config), active = config.enabled && config.mode !== 'off';
  function describe(raw) { return describeAddress(readAddress(raw), config); }
  const mediaAddress = value => typeof value === 'string' && value.includes('/') && mediaText.test(value) && describe(value).media;
  function carriesMedia(input) {
    return objects(input, config.maxDepth).some(node => Object.values(node).some(mediaAddress)
      || Array.isArray(node.url_info) && node.url_info.some(entry => typeof entry?.host === 'string'));
  }
  function prepare(input) {
    if (!input || typeof input !== 'object') return { value: input, changed: false, rewrites: [] };
    const rewrites = [], edits = [];
    if (!active) return { value: input, changed: false, rewrites };
    for (const node of objects(input, config.maxDepth)) {
      for (const key of Object.keys(node)) if (typeof node[key] === 'string' && mediaText.test(node[key])) {
        const result = route(node[key]);
        if (result.changed) { edits.push([node, key, result.url]); rewrites.push(result); }
      }
      const entries = node.url_info;
      if (Array.isArray(entries) && entries.length > 1 && entries.every(entry => typeof entry?.host === 'string')) {
        const allowed = entries.filter(entry => {
          const raw = entry.host.startsWith('//') || entry.host.includes('://') ? entry.host : 'https://' + entry.host;
          return !describe(raw).shared && !sharedMarker(new URLSearchParams(String(entry.extra || '').replace(/^[?&]/, '')));
        });
        if (allowed.length && allowed.length < entries.length) {
          edits.push([node, 'url_info', allowed]);
          for (const entry of entries) if (!allowed.includes(entry)) rewrites.push({ changed: true, original: entry.host, url: allowed[0].host, reason: 'live-address-filter' });
        }
      }
    }
    if (!edits.length) return { value: input, changed: false, rewrites };
    const copies = graphCopy(input);
    for (const [node, key, value] of edits) copies.get(node)[key] = typeof value === 'string' ? value : value.map(entry => copies.get(entry));
    return { value: copies.get(input), changed: true, rewrites };
  }
  return Object.freeze({ route, prepare, describe, carriesMedia });
}
