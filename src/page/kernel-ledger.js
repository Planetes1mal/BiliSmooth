import { constants as C } from '../core/delivery-policy.js';
import { create as createThroughput } from '../core/throughput.js';

export function createLedger({ delivery, now, wallNow, document, emit, hostOf, absolute, classifyRequest, playbackEvidence, requestGeneration,
  watchedVideo, watchVideo, recordHostFailure, recordHostSpeed, onFragmentComplete, onPlaying, afterChange }) {
  const mediaRequests = new Map(), recentFragments = new Map(), retention = new Map(), measurements = new Map(), requestedCids = new Set(), unanswered = new Map();
  let requestSerial = 0, networkEpoch = 0, mediaGeneration, playingCid = null;

  function retained(cid) {
    if (!retention.has(cid)) retention.set(cid, { switchCount: 0, nextTestAt: 0, nextAutomaticAt: 0, automaticDelayMs: 0, stallsHandledAt: wallNow(),
      raced: new Set(), rated: new Set(), fragments: new Map(), failures: [], races: [], switches: [], runnerUp: null });
    return retention.get(cid);
  }
  function fragmentKey(raw, range) {
    const rep = delivery.get(raw);
    return rep && ['video', 'audio'].includes(rep.kind) && /^bytes=\d+-\d+$/.test(range) ? `${rep.cid}|${rep.key}|${range}` : null;
  }
  function fragmentState(row, key) {
    if (!row.fragments.has(key)) row.fragments.set(key, { host: null, failedHosts: new Set() });
    return row.fragments.get(key);
  }
  function noteHostFailure(request, host) {
    if (request.deliveryFailureRecorded) return;
    request.deliveryFailureRecorded = true;
    noteFailure(request.cid, host, wallNow());
  }
  function noteFailure(cid, host, at) {
    const row = retained(cid);
    row.failures = row.failures.filter(failure => at - failure.at <= C.ERROR_WINDOW_MS);
    row.failures.push({ host, at });
    recordHostFailure(host, at);
  }
  const bounds = range => /^bytes=(\d+)-(\d+)$/.exec(range)?.slice(1).map(Number);
  function fromCache(request, firstByteMs) {
    if (request.representationKind !== 'video') return false;
    if (firstByteMs !== null && firstByteMs < C.CACHED_FIRST_BYTE_MS) return true;
    const asked = bounds(request.range);
    return !!asked && retained(request.cid).races.some(race => {
      const [start, end] = bounds(race.range);
      return race.track === 'video' && race.contenders.includes(request.host) && start <= asked[1] && end >= asked[0];
    });
  }
  function clearMediaRequests() { mediaRequests.clear(); recentFragments.clear(); }
  const playing = request => request.fileCid === null || request.fileCid === playingCid;
  function play(cid) {
    playingCid = cid; delivery.play(cid); onPlaying();
    for (const request of mediaRequests.values()) if (request.cid === cid && (request.mediaGeneration !== mediaGeneration || request.player !== watchedVideo())) {
      request.mediaGeneration = mediaGeneration; request.player = watchedVideo(); emit({ type: 'request-adopted', id: request.id });
    }
  }
  function newMedia() {
    const generation = requestGeneration();
    if (generation !== undefined && generation === mediaGeneration) return;
    mediaGeneration = generation; recentFragments.clear();
    if (requestedCids.size) for (const [id, request] of mediaRequests) if (request.cid === playingCid) mediaRequests.delete(id);
    requestedCids.clear(); play([...mediaRequests.values()].at(-1)?.cid ?? null);
  }
  function confirmPlaying() {
    const seconds = watchedVideo()?.duration, known = delivery.session(playingCid)?.duration;
    const fits = cid => Math.abs(delivery.session(cid)?.duration - seconds) <= C.SAME_VIDEO_SECONDS;
    if (!known || fits(playingCid)) return;
    const cid = [...requestedCids].find(fits);
    if (cid) play(cid);
  }
  function silentSince(request) {
    const last = unanswered.get(request.representationKind);
    return last?.key === fragmentKey(request.originalUrl, request.range) && request.startedAt - last.at < C.STUCK_SILENT_MS ? last.since : request.startedAt;
  }
  function beginRequest(originalUrl, url, transport, method, range = '') {
    watchVideo();
    let kind = 'unknown';
    try { kind = classifyRequest?.(originalUrl, url) || kind; } catch {}
    if (requestGeneration() !== mediaGeneration) newMedia();
    const representation = delivery.request(originalUrl) || delivery.request(url);
    const fileCid = representation?.cid ?? delivery.cidOf(originalUrl) ?? delivery.cidOf(url);
    if (fileCid) { const first = !requestedCids.size; requestedCids.add(fileCid); if (first) play(fileCid); else confirmPlaying(); }
    const request = { id: 'media-' + (++requestSerial), originalUrl: absolute(originalUrl), url: absolute(url), host: hostOf(url),
      transport, method, range, startedAt: now(), kind, networkEpoch,
      cid: representation?.cid ?? null, fileCid, representationKind: representation?.kind ?? null,
      mediaGeneration, player: watchedVideo() };
    if (['video', 'audio'].includes(request.representationKind) && transport === 'xhr') {
      request.bytes = 0; request.firstByteAt = null; request.lastByteAt = request.startedAt; request.silentSince = silentSince(request); request.hiddenOverlap = !!document?.hidden; mediaRequests.set(request.id, request);
    }
    const { player, ...observed } = request;
    emit({ type: 'request', ...observed, playing: playing(request) }); afterChange(); return request;
  }
  function reportTransfer(type, request, detail) {
    if (!request) return;
    const responseUrl = detail.responseUrl || '';
    const event = { type, id: request.id, host: responseUrl ? hostOf(responseUrl) : request.host, requestedHost: request.host,
      transport: request.transport, method: request.method, range: request.range, startedAt: request.startedAt,
      elapsedMs: Math.max(0, now() - request.startedAt), bytes: 0, complete: false, playing: playing(request), ...detail };
    emit(event);
    if (type === 'transfer') request.cached = fromCache(request, event.firstByteMs);
    if (mediaRequests.has(request.id)) {
      if (event.bytes > request.bytes) request.lastByteAt = request.silentSince = now();
      request.bytes = event.bytes; request.firstByteAt = event.firstByteAt; request.hiddenOverlap = event.hiddenOverlap;
      if (type === 'transfer') {
        mediaRequests.delete(request.id);
        if (!event.complete) unanswered.set(request.representationKind, { key: fragmentKey(request.originalUrl, request.range), since: request.silentSince, at: now() });
        if (event.complete && request.representationKind === 'video') { request.completedAt = event.completedAt; recentFragments.set(request.cid, request); }
      }
    }
    if (type === 'transfer' && request.cid && request.networkEpoch === networkEpoch) {
      const key = fragmentKey(request.originalUrl, request.range);
      if (key && !event.hiddenOverlap) {
        const player = watchedVideo();
        const failed = ['timeout', 'network-error', 'http-error'].includes(event.outcome)
          || event.outcome === 'aborted' && event.playing && !event.complete && (request.representationKind === 'video' || !(event.bytes > 0))
            && request.mediaGeneration === requestGeneration() && request.player === player && event.elapsedMs >= C.NO_RESPONSE_MS
            && (playbackEvidence()?.startupPending || !player?.paused && (!player?.seeking || !(event.bytes > 0)));
        if (failed) {
          const row = retained(request.cid), fragment = fragmentState(row, key); fragment.failedHosts.add(request.host);
          if (fragment.host === request.host) row.raced.delete(key);
          if (request.representationKind === 'video') noteHostFailure(request, request.host);
        } else if (event.complete) {
          retained(request.cid).fragments.delete(key);
          onFragmentComplete(key, request.host, request.cached);
          const { rated } = retained(request.cid);
          if (request.representationKind === 'video' && request.transport === 'xhr' && !request.cached && !rated.has(key)) {
            rated.add(key); recordHostSpeed({ host: request.host, bytes: event.bytes, firstByteMs: event.firstByteMs, elapsedMs: event.elapsedMs });
          }
        }
      }
      let meter = measurements.get(request.cid);
      if (!meter) { meter = createThroughput(); measurements.set(request.cid, meter); }
      meter.record({ host: request.host, kind: request.representationKind, transport: request.transport,
        range: /^bytes=\d+-\d*$/.test(request.range) ? request.range : '', bytes: event.bytes, elapsedMs: event.elapsedMs,
        firstByteMs: event.firstByteMs, completedAt: event.completedAt, hidden: event.hiddenOverlap || request.cached,
        outcome: event.complete ? event.outcome : 'incomplete', bandwidth: delivery.get(request.originalUrl)?.bandwidth || 0 });
    }
    afterChange();
  }
  function raceableRequest(session) {
    return [...mediaRequests.values()].find(item => item.cid === session.cid && item.representationKind === 'video' && !item.hiddenOverlap)
      || recentFragments.get(session.cid) || null;
  }
  const measurementFor = (cid, host) => measurements.get(cid)?.snapshot().find(row => row.host === host);
  function resetNetwork() {
    networkEpoch++; clearMediaRequests(); measurements.clear();
    for (const row of retention.values()) { row.fragments.clear(); row.failures = []; row.runnerUp = null; row.stallsHandledAt = wallNow(); }
  }
  function markHidden() { for (const request of mediaRequests.values()) request.hiddenOverlap = true; }
  return { retained, fragmentKey, fragmentState, noteHostFailure, noteFailure, beginRequest, reportTransfer, newMedia, confirmPlaying, raceableRequest,
    measurementFor, measurements, mediaRequests, resetNetwork, markHidden, epoch: () => networkEpoch };
}
