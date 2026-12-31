import { constants as C, decide, behindCount, countedStalls } from '../core/delivery-policy.js';

const playerEvents = ['waiting', 'stalled', 'playing', 'canplay', 'suspend', 'pause', 'seeking', 'seeked', 'emptied', 'ended', 'error'];

export function createDeliveryMonitor({ root, document, now, wallNow, config, active, delivery, ledger, race, returnPath, playbackEvidence, getPlayer, log }) {
  let watchedVideo = null, seekingAt = null;
  const every = (root.setInterval || globalThis.setInterval).bind(root);
  function playerContext() {
    return { readyState: Number.isFinite(watchedVideo?.readyState) ? watchedVideo.readyState : null,
      paused: !!watchedVideo?.paused, seeking: !!watchedVideo?.seeking, ended: !!watchedVideo?.ended,
      hidden: !!document?.hidden, playhead: Number.isFinite(watchedVideo?.currentTime) ? watchedVideo.currentTime : null };
  }
  function onPlayerEvent(event) {
    log('player-event', { source: event.type, ...playerContext() });
    if (event.type === 'seeking') seekingAt = now();
    if (event.type === 'emptied') { race.stop(); ledger.newMedia(); }
    else if (['pause', 'seeking', 'ended', 'error'].includes(event.type) && !playbackEvidence()?.startupPending) race.stop();
  }
  function unwatch() { for (const name of playerEvents) watchedVideo?.removeEventListener(name, onPlayerEvent); }
  function watchVideo(fresh = true) {
    const player = getPlayer ? getPlayer(fresh) : document?.querySelector?.('video');
    if (player === watchedVideo) return;
    unwatch(); race.stop(); watchedVideo = player || null; ledger.newMedia();
    for (const name of playerEvents) watchedVideo?.addEventListener(name, onPlayerEvent, { passive: true });
  }
  function onVisibilityChange() {
    if (document.hidden) { ledger.markHidden(); race.stop(); }
  }
  function evaluate() {
    watchVideo(false); ledger.confirmPlaying();
    if (!active() || config().selection !== 'auto' || !config().stallRecovery || document?.hidden || !watchedVideo || watchedVideo.ended || watchedVideo.error) return;
    const evidence = playbackEvidence(), session = delivery.current();
    if (!evidence || !session || !evidence.startupPending && watchedVideo.paused) return;
    const seeking = !evidence.startupPending && watchedVideo.seeking;
    const row = ledger.retained(session.cid), at = now(), epoch = ledger.epoch(), wall = wallNow();
    const stalls = countedStalls(evidence.stalls, { since: row.stallsHandledAt, now: wall }), stalled = stalls.length > 0;
    const lastSwitch = session.activeEpoch === epoch && row.switches.filter(change => change.scope === 'video').at(-1);
    const regret = lastSwitch && !lastSwitch.stalledAt && stalls.find(stall => stall.host === lastSwitch.toHost
      && stall.at >= lastSwitch.at && stall.at - lastSwitch.at <= C.SWITCH_VERIFY_MS);
    if (regret) {
      lastSwitch.stalledAt = regret.at; ledger.noteFailure(session.cid, lastSwitch.toHost, regret.at);
      log('switch-stalled', { host: lastSwitch.toHost, afterMs: regret.at - lastSwitch.at });
    }
    if (!seeking && (regret || lastSwitch?.stalledAt > row.stallsHandledAt && wall - lastSwitch.stalledAt <= C.STALL_TRIGGER_WINDOW_MS || stalls.length >= C.STALL_TRIGGER_COUNT)
      && race.testRoutes({ trigger: 'stalls', stalled: true })) { row.stallsHandledAt = wall; return; }
    const requests = [...ledger.mediaRequests.values()].sort((a, b) => (a.representationKind === 'audio') - (b.representationKind === 'audio'));
    const quietVideo = host => requests.some(item => item.representationKind === 'video' && item.host === host && item.quiet);
    for (const request of requests) {
      request.quiet = false;
      if (request.cid !== session.cid || request.networkEpoch !== epoch || request.mediaGeneration !== evidence.mediaGeneration
        || request.player !== watchedVideo && !(request.player === null && evidence.startupPending) || request.hiddenOverlap) continue;
      const key = ledger.fragmentKey(request.originalUrl, request.range), range = /^bytes=(\d+)-(\d+)$/.exec(request.range);
      if (!range || seeking && !(request.startedAt >= seekingAt - C.DELIVERY_TICK_MS)) continue;
      const rangeBytes = Number(range[2]) - Number(range[1]) + 1, raced = row.raced.has(key);
      if (request.bytes >= rangeBytes || returnPath().watch(request, key, rangeBytes)) continue;
      const kind = request.representationKind, opening = kind === 'video' && evidence.startupPending;
      const buffer = kind === 'video' && !watchedVideo.readyState ? 0 : evidence.buffer;
      request.quiet = !raced && at - request.lastByteAt > C.DELIVERY_TICK_MS && (opening || rangeBytes >= C.STUCK_RANGE_MIN_BYTES);
      const rate = request.firstByteAt === null ? 0 : request.bytes * 8000 / Math.max(1, at - request.firstByteAt);
      const measured = ledger.measurementFor(session.cid, request.host);
      const requiredBps = delivery.get(request.originalUrl)?.bandwidth || 0;
      const trigger = decide({ kind, opening, idleMs: at - request.lastByteAt, rangeBytes,
        transferMs: request.firstByteAt === null ? 0 : at - request.firstByteAt, loadedBytes: request.bytes,
        goodputBps: rate, remainingMs: rate > 0 ? (rangeBytes - request.bytes) * 8000 / rate : Infinity,
        bufferWallSeconds: buffer / evidence.rate, requiredBps: requiredBps * evidence.rate,
        recent: { bytes: measured?.recentBytes || 0, elapsedMs: measured?.recentMs || 0, goodputBps: measured?.recentBps ?? null,
          behind: behindCount(measured?.paces, evidence.rate) },
        now: wallNow(), failedAt: row.failures.filter(failure => failure.host === request.host).map(failure => failure.at) });
      if (trigger === 'stuck' && race.followWinner(request, key)) continue;
      if (['stuck', 'errors'].includes(trigger)) race.leaveDeadHost(request, trigger);
      if (raced || kind === 'audio' && quietVideo(request.host)) continue;
      if (trigger && race.testRoutes({ request, trigger, stalled })) { row.raced.add(key); if (stalled) row.stallsHandledAt = wall; break; }
    }
  }
  function start() {
    document?.addEventListener?.('visibilitychange', onVisibilityChange); watchVideo();
    every(evaluate, C.DELIVERY_TICK_MS);
  }
  return { start, evaluate, watchVideo, watched: () => watchedVideo };
}
