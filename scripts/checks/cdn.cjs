// Compare real signed DASH bytes through native, same-origin browser Fetch.
// This is a bounded delivery measurement, not a 4K decoding/playback benchmark.
'use strict';
const fs = require('node:fs/promises'), path = require('node:path');
const { chromium } = require('playwright');
const { createEvidenceOutput } = require('../lib/evidence.cjs');
const { requireLoginCookies, checkLogin } = require('../lib/login.cjs');
const settings = require('../../src/core/settings.js');
const { addressForHost } = require('../../src/core/routing-policy.js');
const root = path.resolve(__dirname, '../..'), version = require('../../package.json').version;
const args = process.argv.slice(2), option = name => args.find(value => value.startsWith('--' + name + '='))?.slice(name.length + 3);
if (require.main === module && args.includes('--help')) {
  console.log('node scripts/check-cdn.cjs --label=unique-run [--auth] [--url=https://www.bilibili.com/video/BV.../] [--quality=4k] [--hosts=host,host] [--include-source-hosts] [--rounds=2] [--bytes=2097152] [--offset=random]');
  console.log('node scripts/check-cdn.cjs --parallel [--adaptive] --label=unique-run [--auth] [--url=...] [--quality=4k] --hosts=host,host[,host] [--rounds=3] [--arm-bytes=4194304] [--chunk-bytes=262144]');
  console.log('node scripts/check-cdn.cjs --parallel --hedge --label=unique-run [--auth] [--url=...] [--quality=4k] --hosts=host,host [--rounds=5] [--arm-bytes=4194304] [--hedge-factor=2]');
  process.exit(0);
}
const target = new URL(option('url') || 'https://www.bilibili.com/video/BV1rp4y1e745/');
if (target.origin !== 'https://www.bilibili.com' || target.username || target.password || !/^\/video\/(?:BV[A-Za-z0-9]+|av\d+)\/?$/.test(target.pathname))
  throw Error('--url must be a public https://www.bilibili.com/video/BV.../ or /video/av.../ page');
target.hash = '';
const hosts = [...new Set((option('hosts') || settings.candidatePool.join(',')).split(',').map(host => host.trim().toLowerCase()))];
// The hosts a user may choose (upos and bcache under bilivideo), plus upos hosts on Akamai.
const isUpOsHost = host => settings.isCdnHost(host) || /^upos-[a-z0-9-]+\.akamaized\.net$/.test(host);
if (!hosts.length || hosts.length > 20 || hosts.some(host => !isUpOsHost(host)))
  throw Error('--hosts must contain 1–20 upos or bcache CDN hostnames');
const offsetMode = option('offset') || 'start';
if (!['start', 'random'].includes(offsetMode)) throw Error('--offset must be start or random');
const rounds = Number(option('rounds') || 2), maxBytes = Number(option('bytes') || (offsetMode === 'random' ? 786432 : 2097152)), timeoutMs = 6000;
if (offsetMode === 'random' && maxBytes !== 786432) throw Error('--offset=random uses exactly 768 KiB (or the whole resource if shorter)');
let offset = 0;
const quality = option('quality') || 'highest';
if (!['highest', '4k'].includes(quality)) throw Error('--quality must be highest or 4k');
const hedged = args.includes('--parallel') && args.includes('--hedge'), maxRounds = hedged ? 5 : 3;
if (!Number.isInteger(rounds) || rounds < 2 || rounds > maxRounds) throw Error(`--rounds must be 2–${maxRounds}`);
if (!Number.isInteger(maxBytes) || maxBytes < 65536 || maxBytes > 2097152) throw Error('--bytes must be 65536–2097152');
const authenticatedRun = args.includes('--auth'), includeSourceHosts = args.includes('--include-source-hosts');
// Parallel mode: the same number of bytes fetched as one Range from one host, or split into concurrent Ranges across
// two or three hosts, or across three connections to one host. Each arm reads its own random offset.
const parallel = args.includes('--parallel'), armBytes = Number(option('arm-bytes') || 4194304), parallelTimeoutMs = 30000;
if (parallel && (hosts.length < 2 || hosts.length > 3)) throw Error('--parallel needs 2 or 3 --hosts');
if (parallel && (!Number.isInteger(armBytes) || armBytes < 1048576 || armBytes > 8388608)) throw Error('--arm-bytes must be 1–8 MiB');
if (parallel && includeSourceHosts) throw Error('--parallel takes its hosts from --hosts only');
// --adaptive replaces the equal splits with a chunk scheduler (measureAdaptiveInBrowser): one lane per host, or two
// lanes on the first host and one on each other host.
const adaptive = parallel && args.includes('--adaptive'), chunkBytes = Number(option('chunk-bytes') || 262144);
if (adaptive && (!Number.isInteger(chunkBytes) || chunkBytes < 262144 || chunkBytes > armBytes / 2)) throw Error('--chunk-bytes must be 256 KiB to half of --arm-bytes');
const parallelArms = () => adaptive
  ? [...hosts.map(host => ({ name: `single:${host}`, kind: 'split', hosts: [host] })),
    { name: `adaptive:${hosts.join('+')}`, kind: 'adaptive', hosts: [...hosts] },
    { name: `adaptive2:${hosts.join('+')}`, kind: 'adaptive', hosts: [hosts[0], ...hosts] }]
  : [...hosts.map(host => ({ name: `single:${host}`, kind: 'split', hosts: [host] })),
    { name: `split2:${hosts[0]}+${hosts[1]}`, kind: 'split', hosts: hosts.slice(0, 2) },
    ...(hosts.length === 3 ? [{ name: `split3:${hosts.join('+')}`, kind: 'split', hosts: [...hosts] }] : []),
    { name: `same3:${hosts[0]}`, kind: 'split', hosts: [hosts[0], hosts[0], hosts[0]] }];
// An adaptive arm may read each lane's last chunk twice (end-game duplicates), so it budgets one extra chunk per lane.
const armBudget = arm => arm.kind === 'adaptive' ? armBytes + arm.hosts.length * chunkBytes : armBytes;
// --hedge reads from one host and asks the other host for the rest only when the read runs slow (measureHedgeInBrowser),
// once with each host as the primary. Budget: per read the whole Range plus at most the whole Range again from the
// backup, and one unhedged warm-up read per host.
const hedgeFactor = Number(option('hedge-factor') || 2);
if (hedged && hosts.length !== 2) throw Error('--hedge needs exactly 2 --hosts');
if (hedged && adaptive) throw Error('--hedge and --adaptive are separate arms');
if (hedged && !(hedgeFactor >= 1.25 && hedgeFactor <= 4)) throw Error('--hedge-factor must be 1.25–4');
let plannedBytes = hedged ? (hosts.length * rounds * 2 + hosts.length) * armBytes + 1
  : parallel ? parallelArms().reduce((sum, arm) => sum + armBudget(arm), 0) * rounds + armBytes + (armBytes + hosts.length * chunkBytes) + 1
  : (hosts.length * rounds + 1) * maxBytes + (offsetMode === 'random' ? 1 : 0);
if (plannedBytes > 100 * 1048576) throw Error('Planned reference + candidate traffic exceeds 100 MiB; reduce --hosts, --rounds or --bytes');
const directory = require.main === module ? createEvidenceOutput({ root, suite: 'cdn' }) : null;
const report = { version, startedAt: new Date().toISOString(), page: target.origin + target.pathname,
  authentication: { requested: authenticatedRun, status: authenticatedRun ? 'pending' : 'anonymous' },
  method: { isolatedProfile: true, authenticated: false, extensionLoaded: false, nativePageFetch: true,
    requestOrigin: target.origin, credentials: 'omit', cache: 'no-store', range: `bytes=0-${maxBytes - 1}`,
    rounds, quality, offsetMode, bytesPerRequest: maxBytes, timeoutMs, plannedBytes, includeSourceHosts, sequential: true,
    candidateAddress: 'Replace only the selected source host, retaining its path and signed query. Native backup URLs with different signatures are not tested independently.',
    budgetScope: 'Reference, candidate and at most one 1-byte resource-length request; obtaining the real page/player is additional site traffic.',
    order: 'Rotate the starting host each round; no simultaneous media downloads.',
    limitation: 'One accessible representation and one byte range, at this location and time. Manifest bandwidth is an average. Range throughput is not proof of 4K or 2x playback, peak segment demand, or decoding performance.' },
  samples: [], summary: [], recommendations: [] };
const finite = value => Number.isFinite(value) ? value : null;
const median = values => { const sorted = values.filter(Number.isFinite).sort((a, b) => a - b), half = Math.floor(sorted.length / 2);
  return sorted.length ? sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2 : null; };
function dashOf(payload) {
  const data = payload?.data || payload?.result || payload;
  return data?.dash || data?.video_info?.dash;
}
function tracks(payload) {
  const dash = dashOf(payload);
  return Array.isArray(dash?.video) ? dash.video.filter(track => typeof (track.baseUrl || track.base_url) === 'string') : [];
}
function metadata(track) {
  return { id: track.id, width: finite(Number(track.width)), height: finite(Number(track.height)), codecs: track.codecs || null,
    codecId: track.codecid ?? track.codec_id ?? null, fps: track.frame_rate ?? track.frameRate ?? null,
    bandwidth: finite(Number(track.bandwidth)) };
}
const is4k = track => Number(track.id) === 120 && Math.max(Number(track.width) || 0, Number(track.height) || 0) >= 3840;
async function selectNative4k(page) {
  const result = { action: 'native-quality-menu', clicked: false };
  try {
    await page.locator('.bpx-player-container').hover({ timeout: 3000 });
    const control = page.locator('.bpx-player-ctrl-quality');
    await control.waitFor({ state: 'visible', timeout: 20000 });
    await control.hover({ timeout: 3000 });
    const items = page.locator('.bpx-player-ctrl-quality-menu-item');
    await items.first().waitFor({ state: 'visible', timeout: 3000 });
    const option = items.filter({ hasText: /4K|2160P/i }).first();
    if (!await option.count()) return { ...result, reason: '4k-not-offered' };
    if (!authenticatedRun && /登录即享|登录解锁|大会员专享/.test(await option.innerText()))
      return { ...result, reason: 'account-or-membership-required' };
    if (await option.getAttribute('aria-disabled') === 'true' || /disabled|locked/i.test(await option.getAttribute('class') || ''))
      return { ...result, reason: '4k-option-locked' };
    await option.click({ timeout: 3000 });
    return { ...result, clicked: true };
  } catch { return { ...result, reason: 'native-quality-control-unavailable' }; }
}
async function acquire(page) {
  let observed = [], audio = [], observedFrom = null; const observedLengths = new Map();
  const collect = (payload, from) => {
    const found = tracks(payload); if (!found.length) return;
    observed = found; audio = dashOf(payload)?.audio || []; observedFrom = from;
  };
  const onResponse = async response => {
    const url = new URL(response.url());
    const contentRange = /^bytes \d+-\d+\/(\d+)$/.exec(response.headers()['content-range'] || '');
    if (/\.m4s$/i.test(url.pathname) && response.status() === 206 && contentRange) observedLengths.set(url.pathname, Number(contentRange[1]));
    if (!/(^|\.)bilibili\.com$/.test(url.hostname) || !/\/playurl(?:\?|$)/.test(url.pathname + url.search)) return;
    try { collect(await response.json(), 'observed-official-playurl'); } catch {}
  };
  page.on('response', onResponse);
  try {
    const response = await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 30000 });
    report.acquisition = { initialStatus: response?.status() ?? null };
    const deadline = Date.now() + 25000;
    while (!observed.length && Date.now() < deadline) {
      const payload = await page.evaluate(() => window.__playinfo__ || null);
      collect(payload, 'page-__playinfo__');
      if (observed.length) break;
      await page.waitForTimeout(250);
    }
    const landed = new URL(page.url());
    report.acquisition.finalPage = landed.origin + landed.pathname;
    if (!observed.length) throw Object.assign(Error(), { measurementReason: 'no-accessible-dash-representation' });
    if (quality === '4k' && !observed.some(is4k)) {
      report.acquisition.qualitySelection = await selectNative4k(page);
      if (report.acquisition.qualitySelection.clicked) {
        // Wait for the site's quality action to supply an authorized representation.
        // Never synthesize a higher-quality manifest or change its signed media path.
        const qualityDeadline = Date.now() + 20000;
        while (!observed.some(is4k) && Date.now() < qualityDeadline) await page.waitForTimeout(250);
      }
    }
    observed.sort((a, b) => Number(b.width || 0) * Number(b.height || 0) - Number(a.width || 0) * Number(a.height || 0) || Number(b.bandwidth || 0) - Number(a.bandwidth || 0));
    let available = observed;
    if (quality === '4k') {
      available = observed.filter(is4k);
      if (!available.length) throw Object.assign(Error(), { measurementReason: report.acquisition.qualitySelection?.reason || '4k-not-offered-to-current-account' });
      available.sort((a, b) => Number(b.bandwidth || 0) - Number(a.bandwidth || 0));
    }
    const chosen = available[0], raw = chosen.baseUrl || chosen.base_url, source = new URL(raw.startsWith('//') ? 'https:' + raw : raw);
    if (!['https:', 'http:'].includes(source.protocol) || source.username || source.password) throw Error('Page supplied an unsupported media address');
    const audioTrack = [...audio].sort((a, b) => Number(b.bandwidth || 0) - Number(a.bandwidth || 0))[0];
    const sourceHosts = new Set();
    for (const rawAddress of [raw, ...(chosen.backupUrl || chosen.backup_url || [])]) {
      try {
        const address = new URL(rawAddress, source);
        if (['http:', 'https:'].includes(address.protocol) && !address.username && !address.password &&
            isUpOsHost(address.hostname) && address.pathname === source.pathname) sourceHosts.add(address.hostname);
      } catch {}
    }
    if (includeSourceHosts) {
      for (const host of sourceHosts) if (!hosts.includes(host) && hosts.length < 20) hosts.push(host);
      plannedBytes = (hosts.length * rounds + 1) * maxBytes + (offsetMode === 'random' ? 1 : 0);
      if (plannedBytes > 100 * 1048576) throw Object.assign(Error(), { measurementReason: 'source-hosts-exceed-traffic-budget' });
      report.method.plannedBytes = plannedBytes;
    }
    report.method.hosts = [...hosts];
    report.source = { obtainedFrom: observedFrom, host: source.hostname, path: source.pathname,
      originalUpOsHosts: [...sourceHosts], observedTotalBytes: observedLengths.get(source.pathname) || null,
      ...metadata(chosen), availableRepresentations: observed.map(metadata),
      audio: audioTrack ? { id: audioTrack.id, codecs: audioTrack.codecs || null, bandwidth: finite(Number(audioTrack.bandwidth)) } : null,
      bitrateAt2xMbps: Number(chosen.bandwidth) > 0 && Number(audioTrack?.bandwidth) > 0 ? (Number(chosen.bandwidth) + Number(audioTrack.bandwidth)) * 2 / 1000000 : null,
      bitrateBasis: 'Selected offered video plus highest-bandwidth ordinary DASH audio; average manifest demand, not peak segment demand or confirmed player selection.' };
    await page.evaluate(() => { for (const video of document.querySelectorAll('video')) video.pause(); });
    // Leaving the video page stops its segment scheduler; only our sequential Fetches remain.
    await page.goto(target.origin + '/robots.txt', { waitUntil: 'domcontentloaded', timeout: 25000 });
    if (new URL(page.url()).origin !== target.origin) throw Error('Measurement document left the Bilibili origin');
    return source.href;
  } finally { page.off('response', onResponse); }
}
async function measureInBrowser({ url, offset = 0, maxBytes = 2097152, timeoutMs = 6000 }) {
    const controller = new AbortController(), started = performance.now(), timer = setTimeout(() => controller.abort(), timeoutMs);
    const result = { ok: false, status: null, responseHost: null, headersMs: null, ttfbMs: null, elapsedMs: null,
      bytes: 0, receivedBytes: 0, mbps: null, bodyMbps: null, contentRange: null, contentType: null, sha256: null, error: null };
    let reader;
    try {
      const response = await fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', referrer: 'https://www.bilibili.com/',
        headers: { Range: `bytes=${offset}-${offset + maxBytes - 1}` }, signal: controller.signal });
      result.status = response.status; result.headersMs = performance.now() - started;
      result.responseHost = new URL(response.url).hostname;
      result.contentRange = response.headers.get('content-range'); result.contentType = response.headers.get('content-type');
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(result.contentRange || '');
      if (response.status !== 206) { result.error = 'expected-http-206'; await response.body?.cancel(); return result; }
      if (!range || Number(range[1]) !== offset || Number(range[2]) !== Math.min(offset + maxBytes, Number(range[3])) - 1) {
        result.error = result.contentRange ? 'invalid-content-range' : 'content-range-missing-or-not-cors-exposed'; await response.body?.cancel(); return result;
      }
      const expectedBytes = Number(range[2]) - Number(range[1]) + 1, chunks = []; reader = response.body.getReader();
      while (result.bytes < expectedBytes) {
        const part = await reader.read(); if (part.done) break;
        if (!part.value.byteLength) continue;
        if (result.ttfbMs === null) result.ttfbMs = performance.now() - started;
        result.receivedBytes += part.value.byteLength;
        const kept = part.value.subarray(0, expectedBytes - result.bytes); chunks.push(kept); result.bytes += kept.byteLength;
      }
      result.elapsedMs = performance.now() - started;
      await reader.cancel(); reader = null; clearTimeout(timer);
      if (result.bytes !== expectedBytes) { result.error = 'incomplete-range'; return result; }
      const bytes = new Uint8Array(result.bytes); let cursor = 0;
      for (const chunk of chunks) { bytes.set(chunk, cursor); cursor += chunk.byteLength; }
      result.firstBox = offset === 0 ? String.fromCharCode(...bytes.subarray(4, 8)) : null;
      result.sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2, '0')).join('');
      result.mbps = result.bytes * 8 / result.elapsedMs / 1000;
      const bodyMs = result.elapsedMs - result.ttfbMs;
      result.bodyMbps = bodyMs > 0 ? result.bytes * 8 / bodyMs / 1000 : null;
      result.ok = true; return result;
    } catch (error) {
      result.error = controller.signal.aborted ? 'timeout' : error.name === 'TypeError' ? 'cors-or-network' : 'fetch-failed'; return result;
    } finally {
      clearTimeout(timer); result.elapsedMs ??= performance.now() - started;
      if (reader) await reader.cancel().catch(() => {});
    }
}
// Fetches parts concurrently and reports the wall time until the last one finished, plus the SHA-256 of the
// concatenated bytes. Only host names leave the page; the signed URLs stay inside.
async function measureParallelInBrowser({ parts, timeoutMs }) {
  const hex = buffer => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  async function one({ url, offset, bytes }) {
    const controller = new AbortController(), started = performance.now(), timer = setTimeout(() => controller.abort(), timeoutMs);
    const out = { ok: false, status: null, responseHost: null, ttfbMs: null, doneMs: null, bytes: 0, receivedBytes: 0, error: null, chunks: [] };
    try {
      const response = await fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', referrer: 'https://www.bilibili.com/',
        headers: { Range: `bytes=${offset}-${offset + bytes - 1}` }, signal: controller.signal });
      out.status = response.status; out.responseHost = new URL(response.url).hostname;
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') || '');
      if (response.status !== 206 || !range || Number(range[1]) !== offset || Number(range[2]) !== offset + bytes - 1) {
        out.error = response.status !== 206 ? 'expected-http-206' : 'invalid-content-range'; await response.body?.cancel(); return out;
      }
      const reader = response.body.getReader();
      while (out.bytes < bytes) {
        const part = await reader.read(); if (part.done) break;
        if (!part.value.byteLength) continue;
        if (out.ttfbMs === null) out.ttfbMs = performance.now() - started;
        out.receivedBytes += part.value.byteLength;
        const kept = part.value.subarray(0, bytes - out.bytes); out.chunks.push(kept); out.bytes += kept.byteLength;
      }
      await reader.cancel().catch(() => {});
      out.doneMs = performance.now() - started;
      if (out.bytes !== bytes) { out.error = 'incomplete-range'; return out; }
      out.ok = true; return out;
    } catch (error) {
      out.error = controller.signal.aborted ? 'timeout' : error.name === 'TypeError' ? 'cors-or-network' : 'fetch-failed'; return out;
    } finally { clearTimeout(timer); out.doneMs ??= performance.now() - started; }
  }
  const started = performance.now(), results = await Promise.all(parts.map(one)), wallMs = performance.now() - started;
  let sha256 = null;
  if (results.every(result => result.ok)) {
    const all = new Uint8Array(results.reduce((sum, result) => sum + result.bytes, 0)); let cursor = 0;
    for (const result of results) for (const chunk of result.chunks) { all.set(chunk, cursor); cursor += chunk.byteLength; }
    sha256 = hex(await crypto.subtle.digest('SHA-256', all));
  }
  return { wallMs, sha256, parts: results.map(({ chunks, ...result }, index) => ({ host: new URL(parts[index].url).hostname, offset: parts[index].offset, ...result })) };
}
// Chunk scheduler: each lane (one connection to one host) takes the next bytes when it is free. A lane's first chunk is
// chunkBytes; after that it takes about targetMs of its own measured rate, so a fast lane takes the rest in one request
// instead of paying a first-byte wait per chunk, and a slow lane keeps small chunks. A lane slower than the best by retireFactor stops after its chunk. When no chunk is
// left, a free lane also fetches a chunk still in flight elsewhere (end game); the first complete copy wins and the
// other is cancelled. Only host names leave the page.
async function measureAdaptiveInBrowser({ lanes, offset, bytes, chunkBytes, timeoutMs, retireFactor, targetMs = 1500 }) {
  const hex = buffer => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const started = performance.now(), deadline = started + timeoutMs, chunks = [];
  const state = lanes.map((lane, id) => ({ ...lane, id, bytes: 0, busyMs: 0, won: 0, retired: false, errors: 0 }));
  let cursor = 0, receivedBytes = 0, duplicates = 0, cancelled = 0;
  const rate = lane => lane.busyMs > 0 ? lane.bytes / lane.busyMs : 0;
  function allocate(lane) {
    if (cursor >= bytes) return null;
    const size = Math.min(bytes - cursor, Math.max(chunkBytes, Math.floor(rate(lane) * targetMs)));
    const chunk = { start: offset + cursor, size, data: null, attempts: [], winner: null };
    cursor += size; chunks.push(chunk); return chunk;
  }
  async function fetchChunk(lane, chunk) {
    const controller = new AbortController(), t0 = performance.now(), timer = setTimeout(() => controller.abort(), Math.max(1, deadline - t0));
    const attempt = { lane: lane.id, controller }; chunk.attempts.push(attempt);
    if (chunk.attempts.length > 1) duplicates++;
    let read = 0;
    try {
      const response = await fetch(lane.url, { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', referrer: 'https://www.bilibili.com/',
        headers: { Range: `bytes=${chunk.start}-${chunk.start + chunk.size - 1}` }, signal: controller.signal });
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') || '');
      if (response.status !== 206 || !range || Number(range[1]) !== chunk.start || Number(range[2]) !== chunk.start + chunk.size - 1) {
        await response.body?.cancel(); lane.errors++; return;
      }
      const reader = response.body.getReader(), buffer = new Uint8Array(chunk.size);
      while (read < chunk.size) {
        const part = await reader.read(); if (part.done) break;
        const kept = part.value.subarray(0, chunk.size - read); buffer.set(kept, read); read += kept.byteLength; receivedBytes += part.value.byteLength;
      }
      await reader.cancel().catch(() => {});
      if (read !== chunk.size) { lane.errors++; return; }
      lane.bytes += chunk.size;
      if (!chunk.data) {
        chunk.data = buffer; chunk.winner = lane.id; lane.won++;
        for (const other of chunk.attempts) if (other !== attempt) { other.controller.abort(); cancelled++; }
      }
    } catch { if (!controller.signal.aborted) lane.errors++; }
    finally { clearTimeout(timer); lane.busyMs += performance.now() - t0; }
  }
  async function runLane(lane) {
    while (!lane.retired && performance.now() < deadline && (cursor < bytes || !chunks.every(chunk => chunk.data))) {
      let chunk = allocate(lane);
      if (!chunk) {
        // End game: the oldest unfinished chunk this lane is not already on, at most two copies at a time.
        chunk = chunks.find(item => !item.data && item.attempts.length < 2 && !item.attempts.some(attempt => attempt.lane === lane.id));
        if (!chunk) {
          if (chunks.some(item => !item.data)) { await new Promise(resolve => setTimeout(resolve, 50)); continue; }
          break;
        }
      }
      await fetchChunk(lane, chunk);
      const best = Math.max(...state.map(rate));
      if (lane.errors >= 2 || lane.bytes > 0 && rate(lane) * retireFactor < best) lane.retired = true;
    }
  }
  await Promise.all(state.map(runLane));
  const wallMs = performance.now() - started, ok = cursor >= bytes && chunks.every(chunk => chunk.data);
  let sha256 = null;
  if (ok) {
    const all = new Uint8Array(bytes); for (const chunk of chunks) all.set(chunk.data, chunk.start - offset);
    sha256 = hex(await crypto.subtle.digest('SHA-256', all));
  }
  return { wallMs, ok, sha256, receivedBytes, duplicates, cancelled, chunks: chunks.length,
    lanes: state.map(lane => ({ host: lane.host, won: lane.won, bytes: lane.bytes, mbps: lane.busyMs > 0 ? lane.bytes * 8 / lane.busyMs / 1000 : null, retired: lane.retired, errors: lane.errors })) };
}
// Hedged read: one Range from the primary host. When the read runs clearly slower than this host usually does (no finish
// by hedgeFactor × expectedMs, or a projected finish past that once half of expectedMs has passed), the backup host is
// asked for the bytes the primary has not delivered yet, and the first to finish them wins. A primary error hedges at
// once. In real use the loser is cancelled; here a losing primary keeps reading to the end, so the same Range also gives
// the primary-alone time and a byte comparison of the remainder. expectedMs null never hedges. Only host names leave the page.
async function measureHedgeInBrowser({ primary, backup, offset, bytes, timeoutMs, expectedMs, hedgeFactor, checkMs = 100 }) {
  const hex = buffer => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const started = performance.now(), now = () => performance.now() - started;
  const leg = (host, start, size) => ({ host, start, size, controller: new AbortController(), data: new Uint8Array(size), read: 0,
    receivedBytes: 0, status: null, ttfbMs: null, doneMs: null, error: null, cancelled: false });
  async function stream(item, url) {
    try {
      const response = await fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', referrer: 'https://www.bilibili.com/',
        headers: { Range: `bytes=${item.start}-${item.start + item.size - 1}` }, signal: item.controller.signal });
      item.status = response.status;
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') || '');
      if (response.status !== 206 || !range || Number(range[1]) !== item.start || Number(range[2]) !== item.start + item.size - 1) {
        item.error = response.status !== 206 ? 'expected-http-206' : 'invalid-content-range'; await response.body?.cancel(); return false;
      }
      const reader = response.body.getReader();
      while (item.read < item.size) {
        const part = await reader.read(); if (part.done) break;
        if (!part.value.byteLength) continue;
        item.ttfbMs ??= now(); item.receivedBytes += part.value.byteLength;
        const kept = part.value.subarray(0, item.size - item.read); item.data.set(kept, item.read); item.read += kept.byteLength;
      }
      await reader.cancel().catch(() => {});
      if (item.read !== item.size) { item.error = 'incomplete-range'; return false; }
      item.doneMs = now(); return true;
    } catch (error) {
      item.error = item.cancelled ? 'cancelled' : item.controller.signal.aborted ? 'timeout' : error.name === 'TypeError' ? 'cors-or-network' : 'fetch-failed';
      return false;
    }
  }
  const main = leg(primary.host, offset, bytes);
  let side = null, sideDone = null, winner = null, hedgedMs = null, overlapBytes = 0;
  const timer = setTimeout(() => { main.controller.abort(); side?.controller.abort(); }, timeoutMs);
  const win = who => {
    if (winner) return;
    winner = who; hedgedMs = now();
    if (who === 'backup') overlapBytes = main.read - side.cut;
    else if (side) { overlapBytes = side.receivedBytes; side.cancelled = true; side.controller.abort(); }
  };
  const hedge = reason => {
    if (side || winner || expectedMs == null || now() >= timeoutMs) return;
    side = leg(backup.host, offset + main.read, bytes - main.read); Object.assign(side, { cut: main.read, atMs: now(), reason });
    sideDone = stream(side, backup.url).then(ok => { if (ok) win('backup'); });
  };
  const watch = setInterval(() => {
    if (side || winner || expectedMs == null) return;
    const elapsed = now(), projected = main.read > 0 ? elapsed * bytes / main.read : Infinity;
    if (elapsed >= hedgeFactor * expectedMs || elapsed >= expectedMs / 2 && projected >= hedgeFactor * expectedMs) hedge('slow');
  }, checkMs);
  if (await stream(main, primary.url)) win('primary'); else hedge('primary-error');
  clearInterval(watch);
  await sideDone; clearTimeout(timer);
  let sha256 = null, same = null;
  if (winner) {
    const all = winner === 'primary' ? main.data : new Uint8Array(bytes);
    if (winner === 'backup') { all.set(main.data.subarray(0, side.cut)); all.set(side.data, side.cut); }
    sha256 = hex(await crypto.subtle.digest('SHA-256', all));
    // A backup win is checked against the same bytes from the primary when the primary also finished.
    if (winner === 'backup' && main.doneMs !== null) same = sha256 === hex(await crypto.subtle.digest('SHA-256', main.data));
  }
  const out = item => item && { host: item.host, from: item.start - offset, size: item.size, status: item.status, ttfbMs: item.ttfbMs,
    doneMs: item.doneMs, error: item.error, receivedBytes: item.receivedBytes, ...(item === side ? { atMs: item.atMs, reason: item.reason } : {}) };
  return { ok: !!winner, winner, hedgedMs, primaryMs: main.doneMs, overlapBytes, sha256, same, primary: out(main), backup: out(side),
    receivedBytes: main.receivedBytes + (side?.receivedBytes || 0) };
}
function adaptiveLanes(source, armHosts) { return armHosts.map(host => ({ host, url: addressForHost(source, host) })); }
function splitParts(source, armHosts, offset, bytes) {
  const size = Math.floor(bytes / armHosts.length);
  return armHosts.map((host, index) => ({ url: addressForHost(source, host), offset: offset + index * size,
    bytes: index === armHosts.length - 1 ? bytes - index * size : size }));
}
// Each round reads one random Range per arm with each host as the primary in turn. expectedMs is the median whole-Range
// time this primary host had so far in the run (warm-up reads included), so "slow" means slow for that host.
async function runHedge(page, source, totalBytes) {
  const [a, b] = hosts, arms = [{ name: `hedge:${a}>${b}`, primary: a, backup: b }, { name: `hedge:${b}>${a}`, primary: b, backup: a }];
  const history = new Map(hosts.map(host => [host, []])), mbps = ms => Number.isFinite(ms) && ms > 0 ? armBytes * 8 / ms / 1000 : null;
  const read = (arm, expectedMs) => page.evaluate(measureHedgeInBrowser, { primary: { host: arm.primary, url: addressForHost(source, arm.primary) },
    backup: { host: arm.backup, url: addressForHost(source, arm.backup) }, offset: randomOffset(totalBytes, armBytes), bytes: armBytes,
    timeoutMs: parallelTimeoutMs, expectedMs, hedgeFactor });
  const playMbps = report.source.bitrateAt2xMbps ? report.source.bitrateAt2xMbps / 2 : null;
  report.method = { ...report.method, mode: 'hedge', armBytes, totalBytes, rounds, timeoutMs: parallelTimeoutMs, arms: arms.map(arm => arm.name), plannedBytes,
    hedgeFactor, sequential: false, playMbps,
    trigger: `Ask the backup for the undelivered rest when the read has not finished by ${hedgeFactor} × the primary host's median time so far, or, after half that median, its projected finish passes ${hedgeFactor} ×; at once on a primary error.`,
    order: 'One unhedged warm-up read per host, then one read per arm per round; the arm order alternates; every read takes its own random offset.',
    pairing: 'A primary that loses keeps reading to the end, so each read gives the primary-alone time for the same Range. While both legs run they share the local link.',
    integrity: 'Every backup win with a finished primary compares the joined Range with the primary\'s own bytes.',
    limitation: 'Short bounded reads at this location and time. CDN segment transfer evidence only, not proof of smoother playback.' };
  report.warmup = [];
  for (const arm of arms) {
    const result = await read(arm, null);
    report.warmup.push({ host: arm.primary, ok: result.ok, ms: result.primaryMs, mbps: mbps(result.primaryMs), error: result.primary.error, receivedBytes: result.receivedBytes });
    if (result.primaryMs !== null) history.get(arm.primary).push(result.primaryMs);
  }
  console.log(JSON.stringify({ warmup: report.warmup.map(row => `${row.host.replace(/\.bilivideo\.com$/, '')}:${row.mbps ? row.mbps.toFixed(1) : row.error}`) }));
  report.arms = [];
  for (let round = 0; round < rounds; round++) {
    for (const arm of round % 2 ? [...arms].reverse() : arms) {
      const expectedMs = median(history.get(arm.primary)) ?? median([...history.values()].flat()) ?? 2000;
      const result = await read(arm, expectedMs);
      if (result.primaryMs !== null) history.get(arm.primary).push(result.primaryMs);
      const sample = { arm: arm.name, round: round + 1, expectedMs, ...result, mbps: mbps(result.hedgedMs), primaryMbps: mbps(result.primaryMs) };
      report.arms.push(sample);
      console.log(JSON.stringify({ arm: arm.name.replace(/\.bilivideo\.com/g, ''), round: sample.round, alone: sample.primaryMbps ? +sample.primaryMbps.toFixed(1) : result.primary.error,
        hedged: sample.mbps && +sample.mbps.toFixed(1), winner: result.winner, at: result.backup && Math.round(result.backup.atMs), cut: result.backup && result.backup.from,
        backup: result.backup && (result.backup.error || Math.round(result.backup.doneMs)), same: result.same }));
    }
  }
  // Paired per read: the primary-alone time and the hedged time for the same Range. A primary that never finished counts
  // as slower than any finished read.
  const summarize = rows => {
    const alone = rows.map(row => row.primaryMbps ?? 0), hedgedRates = rows.map(row => row.mbps ?? 0), fired = rows.filter(row => row.backup);
    const low = values => values.length ? Math.min(...values) : null, below = values => playMbps ? values.filter(value => value < playMbps).length : null;
    return { reads: rows.length, hedges: fired.length, backupWins: rows.filter(row => row.winner === 'backup').length,
      aloneMedianMbps: median(alone), hedgedMedianMbps: median(hedgedRates), aloneMinMbps: low(alone), hedgedMinMbps: low(hedgedRates),
      aloneBelowPlay: below(alone), hedgedBelowPlay: below(hedgedRates), aloneFailures: rows.filter(row => row.primaryMs === null).length,
      hedgedFailures: rows.filter(row => !row.ok).length,
      savedMs: fired.map(row => Math.round((row.primaryMs ?? parallelTimeoutMs) - (row.hedgedMs ?? parallelTimeoutMs))),
      sameBytes: rows.filter(row => row.same === true).length, differentBytes: rows.filter(row => row.same === false).length,
      overlapBytes: rows.reduce((sum, row) => sum + row.overlapBytes, 0) };
  };
  report.parallelSummary = [...arms.map(arm => ({ arm: arm.name, ...summarize(report.arms.filter(row => row.arm === arm.name)) })),
    { arm: 'all', ...summarize(report.arms) }];
}
async function runParallel(page, source, totalBytes) {
  if (hedged) return runHedge(page, source, totalBytes);
  const arms = parallelArms(), at = () => randomOffset(totalBytes, armBytes), run = (parts) => page.evaluate(measureParallelInBrowser, { parts, timeoutMs: parallelTimeoutMs });
  const runAdaptive = (armHosts, offset) => page.evaluate(measureAdaptiveInBrowser, { lanes: adaptiveLanes(source, armHosts), offset, bytes: armBytes, chunkBytes,
    timeoutMs: parallelTimeoutMs, retireFactor: 3 });
  report.method = { ...report.method, mode: 'parallel', armBytes, totalBytes, rounds, timeoutMs: parallelTimeoutMs, arms: arms.map(arm => arm.name), plannedBytes,
    sequential: false, order: 'One arm at a time; the arm order rotates each round; every arm reads its own random offset.',
    integrity: 'Once, before the rounds: the source host reads one Range whole, then the split across all hosts reads the same Range; the SHA-256 of the joined parts must match.',
    limitation: 'Short bounded reads at this location and time. A parallel gain here is CDN segment transfer evidence only, not proof of smoother playback.' };
  const offset = at(), whole = await run([{ url: source, offset, bytes: armBytes }]);
  if (adaptive) {
    report.method.chunkBytes = chunkBytes; report.method.retireFactor = 3; report.method.targetMs = 1500;
    report.method.integrity = 'Once, before the rounds: the source host reads one Range whole, then the scheduler reads the same Range over all hosts; the SHA-256 of the joined chunks must match.';
    const joined = await runAdaptive(hosts, offset);
    report.integrity = { offset, wholeOk: whole.parts[0].ok, splitOk: joined.ok, same: !!whole.sha256 && whole.sha256 === joined.sha256,
      receivedBytes: whole.parts[0].receivedBytes + joined.receivedBytes };
  } else {
    const joined = await run(splitParts(source, hosts, offset, armBytes));
    report.integrity = { offset, wholeOk: whole.parts[0].ok, splitOk: joined.parts.every(part => part.ok), same: !!whole.sha256 && whole.sha256 === joined.sha256,
      receivedBytes: [...whole.parts, ...joined.parts].reduce((sum, part) => sum + part.receivedBytes, 0) };
  }
  console.log(JSON.stringify({ integrity: report.integrity }));
  report.arms = [];
  for (let round = 0; round < rounds; round++) {
    const shift = Math.floor(arms.length * round / rounds), order = [...arms.slice(shift), ...arms.slice(0, shift)];
    for (const arm of order) {
      if (arm.kind === 'adaptive') {
        const result = await runAdaptive(arm.hosts, at());
        const sample = { arm: arm.name, round: round + 1, ok: result.ok, wallMs: result.wallMs, mbps: result.ok ? armBytes * 8 / result.wallMs / 1000 : null,
          aggregateMbps: null, lanes: result.lanes, duplicates: result.duplicates, cancelled: result.cancelled, parts: [], receivedBytes: result.receivedBytes };
        report.arms.push(sample);
        console.log(JSON.stringify({ arm: arm.name, round: sample.round, ok: result.ok, mbps: sample.mbps && +sample.mbps.toFixed(1), wallMs: Math.round(result.wallMs),
          duplicates: result.duplicates, lanes: result.lanes.map(lane => `${lane.host.replace(/\.bilivideo\.com$/, '')}:${lane.won}${lane.retired ? 'x' : ''}`) }));
        continue;
      }
      const result = await run(splitParts(source, arm.hosts, at(), armBytes)), ok = result.parts.every(part => part.ok);
      // aggregateMbps: each part's own rate while the others ran, summed. A scheduler that sizes the parts to each
      // host's speed approaches it; an equal split is held back by its slowest part. Derived, not measured.
      const aggregateMbps = ok && result.parts.length > 1 ? result.parts.reduce((sum, part) => sum + part.bytes * 8 / part.doneMs / 1000, 0) : null;
      const sample = { arm: arm.name, round: round + 1, ok, wallMs: result.wallMs, mbps: ok ? armBytes * 8 / result.wallMs / 1000 : null, aggregateMbps,
        parts: result.parts.map(part => ({ host: part.host, bytes: part.bytes, ttfbMs: part.ttfbMs, doneMs: part.doneMs, status: part.status, error: part.error })),
        receivedBytes: result.parts.reduce((sum, part) => sum + part.receivedBytes, 0) };
      report.arms.push(sample);
      console.log(JSON.stringify({ arm: arm.name, round: sample.round, ok, mbps: sample.mbps && +sample.mbps.toFixed(1), aggregateMbps: aggregateMbps && +aggregateMbps.toFixed(1), wallMs: Math.round(sample.wallMs),
        parts: sample.parts.map(part => `${part.host.replace(/\.bilivideo\.com$/, '')}:${part.error || Math.round(part.doneMs) + 'ms'}`) }));
    }
  }
  report.parallelSummary = arms.map(arm => {
    const rows = report.arms.filter(sample => sample.arm === arm.name), speeds = rows.filter(sample => sample.ok).map(sample => sample.mbps);
    return { arm: arm.name, okRounds: speeds.length, rounds, medianMbps: median(speeds), minMbps: speeds.length ? Math.min(...speeds) : null,
      medianAggregateMbps: median(rows.map(sample => sample.aggregateMbps)),
      maxMbps: speeds.length ? Math.max(...speeds) : null, errors: [...new Set(rows.flatMap(sample => sample.parts.map(part => part.error).filter(Boolean)))],
      medianDuplicates: median(rows.map(sample => sample.duplicates)) };
  });
}
async function measure(page, url) {
  return page.evaluate(measureInBrowser, { url, offset, maxBytes, timeoutMs });
}
function randomOffset(totalBytes, bytes, random = Math.random) { return Math.floor(random() * (Math.max(0, totalBytes - bytes) + 1)); }
function summarize() {
  for (const host of hosts) {
    const samples = report.samples.filter(sample => sample.host === host), passed = samples.filter(sample => sample.ok && sample.matchesReference === true);
    const readable = samples.filter(sample => sample.ok), speeds = passed.map(sample => sample.mbps);
    report.summary.push({ host, verifiedRounds: passed.length, readableRounds: readable.length, rounds,
      medianMbps: median(speeds), minMbps: speeds.length ? Math.min(...speeds) : null,
      medianBodyMbps: median(passed.map(sample => sample.bodyMbps)), medianTtfbMs: median(passed.map(sample => sample.ttfbMs)),
      errors: [...new Set(samples.filter(sample => sample.error || sample.matchesReference === false).map(sample => sample.error || 'content-mismatch'))] });
  }
  report.summary.sort((a, b) => b.verifiedRounds - a.verifiedRounds || (b.minMbps || 0) - (a.minMbps || 0));
  report.recommendations = report.summary.filter(row => row.verifiedRounds === rounds).map(row => ({ host: row.host,
    minMbps: row.minMbps, medianMbps: row.medianMbps, basis: 'Every round returned the same complete range bytes as the original signed source.' }));
  report.receivedBytes = (report.lengthDiscovery?.receivedBytes || 0) + (report.reference?.receivedBytes || 0) + report.samples.reduce((sum, sample) => sum + sample.receivedBytes, 0);
}
module.exports = { measureInBrowser, measureParallelInBrowser, measureAdaptiveInBrowser, measureHedgeInBrowser, randomOffset };
if (require.main === module) (async () => {
  let browser;
  try {
    let authState = null;
    if (authenticatedRun) {
      try { authState = { cookies: await requireLoginCookies(), origins: [] }; }
      catch { throw Object.assign(Error(), { measurementReason: 'login-missing-run-npm-run-dev' }); }
    }
    browser = await chromium.launch({ channel: 'chromium', headless: true, args: ['--disable-background-networking', '--mute-audio'] });
    report.browserVersion = browser.version();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...(authState ? { storageState: authState } : {}) }), page = await context.newPage();
    if (authenticatedRun) {
      await page.goto(target.origin + '/robots.txt', { waitUntil: 'domcontentloaded', timeout: 25000 });
      const loggedIn = await checkLogin(page);
      report.authentication.status = loggedIn === true ? 'verified' : loggedIn === false ? 'expired' : 'unverified';
      if (loggedIn !== true) throw Object.assign(Error(), { measurementReason: loggedIn === false ? 'login-expired-log-in-again-in-the-dev-browser' : 'login-check-unavailable' });
      report.method.authenticated = true;
    }
    const source = await acquire(page);
    console.log(JSON.stringify({ source: report.source.host, width: report.source.width, height: report.source.height,
      codec: report.source.codecs, bandwidth: report.source.bandwidth, hosts, plannedBytes, authentication: report.authentication.status }));
    if (parallel) {
      let totalBytes = report.source.observedTotalBytes;
      if (totalBytes === null) {
        report.lengthDiscovery = { host: report.source.host, ...await page.evaluate(measureInBrowser, { url: source, offset: 0, maxBytes: 1, timeoutMs }) };
        if (!report.lengthDiscovery.ok) throw Object.assign(Error(), { measurementReason: 'native-resource-length-unavailable' });
        totalBytes = Number(/^bytes \d+-\d+\/(\d+)$/.exec(report.lengthDiscovery.contentRange)[1]);
      }
      if (totalBytes < armBytes * 4) throw Object.assign(Error(), { measurementReason: 'resource-too-small-for-parallel-arms' });
      await runParallel(page, source, totalBytes);
      report.status = 'complete'; return;
    }
    if (offsetMode === 'random') {
      let totalBytes = report.source.observedTotalBytes;
      if (totalBytes === null) {
        report.lengthDiscovery = { host: report.source.host, ...await page.evaluate(measureInBrowser, { url: source, offset: 0, maxBytes: 1, timeoutMs }) };
        if (!report.lengthDiscovery.ok) throw Object.assign(Error(), { measurementReason: 'native-resource-length-unavailable' });
        totalBytes = Number(/^bytes \d+-\d+\/(\d+)$/.exec(report.lengthDiscovery.contentRange)[1]);
      }
      offset = randomOffset(totalBytes, maxBytes);
      report.method.offset = offset; report.method.totalBytes = totalBytes;
      report.method.range = `bytes=${offset}-${Math.min(totalBytes, offset + maxBytes) - 1}`;
      report.method.lengthDiscoveryBytes = report.lengthDiscovery?.receivedBytes || 0;
    }
    report.reference = { host: report.source.host, ...await measure(page, source) };
    if (!report.reference.ok) throw Object.assign(Error(), { measurementReason: 'reference-unusable' });
    for (let round = 0; round < rounds; round++) {
      const shift = Math.floor(hosts.length * round / rounds), order = [...hosts.slice(shift), ...hosts.slice(0, shift)];
      for (const host of order) {
        const sample = { host, round: round + 1, ...await measure(page, addressForHost(source, host)) };
        sample.matchesReference = report.reference.ok && sample.ok ? sample.sha256 === report.reference.sha256 && sample.contentRange === report.reference.contentRange : null;
        report.samples.push(sample);
        console.log(JSON.stringify({ host, round: sample.round, status: sample.status, bytes: sample.bytes,
          mbps: sample.mbps, ttfbMs: sample.ttfbMs, matchesReference: sample.matchesReference, error: sample.error }));
      }
    }
    summarize(); report.status = 'complete';
  } catch (error) {
    // Browser errors can include a signed request URL. Keep their type only.
    report.status = 'blocked'; report.failure = { name: error.name, reason: error.measurementReason || null,
      stage: report.source ? 'measurement' : 'playinfo-acquisition' };
    process.exitCode = 2;
  } finally {
    report.receivedBytes = (report.lengthDiscovery?.receivedBytes || 0) + (report.reference?.receivedBytes || 0) + report.samples.reduce((sum, sample) => sum + sample.receivedBytes, 0)
      + (report.integrity?.receivedBytes || 0) + [...report.warmup || [], ...report.arms || []].reduce((sum, sample) => sum + sample.receivedBytes, 0);
    await browser?.close(); report.finishedAt = new Date().toISOString();
    const output = path.join(directory, 'cdn.json'); await fs.writeFile(output, JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify({ report: output, status: report.status, receivedBytes: report.receivedBytes, summary: parallel ? report.parallelSummary : report.summary }));
  }
})();
