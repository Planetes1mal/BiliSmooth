export const COMMANDS = Object.freeze(['state', 'diagnostics', 'config', 'applyRoute', 'retry', 'reset', 'reload', 'clearEvents', 'clearData', 'resetFloatingPosition']);
export const SAVING_COMMANDS = Object.freeze(['config', 'applyRoute', 'clearData', 'reload']);

export function createRuntimeContract({ version, document, now, wallNow, settings, sync, observer, meta, speed, transfers, episodes, startup, events, kernel, listeners, clone, notify, actions }) {
  function view() {
    const config = sync.config(), current = observer.current(), flags = kernel.getFlags(), hosts = transfers.hosts();
    const buffer = observer.bufferSeconds(), rate = observer.player()?.playbackRate || 1;
    return { version, media: { ...current, frameHealth: { ...current.frameHealth } }, availability: observer.availability() && { ...observer.availability() },
      status: current.playback === 'playing' && current.frameHealth.state === 'healthy' ? 'smooth' : current.playback,
      config: clone(config), observedAt: observer.observedAt(), hidden: !!document.hidden, videoMeta: meta.current(),
      rate, buffer, bufferWallSeconds: observer.bufferWallSeconds(buffer),
      actualHost: hosts.actualHost, requestedHost: hosts.requestedHost,
      targetHost: config.selection === 'fixed' ? config.pcdnHost : flags.delivery?.activeHost || hosts.requestedHost,
      lastMbps: speed.mbps(), speedObservedAt: speed.observedAt(), lastTransferAt: transfers.lastTransferAt(),
      mediaGeneration: observer.generation(), startupReady: sync.startupReady(), settingsSave: sync.status(),
      delivery: flags.delivery, needReload: sync.needsReload() || !!flags.needReload, reloadReasons: sync.reloadReasons(),
      allowedHosts: [...settings.fixedHosts, ...config.customHosts] };
  }
  function state() {
    observer.refresh();
    const k = kernel.getState(), counters = { ...transfers.counters(), ...episodes.counters() };
    const offset = wallNow() - now(), measuredAt = row => Number.isFinite(row.lastFragment?.completedAt) ? Math.round(row.lastFragment.completedAt + offset) : null;
    const session = k.session && { ...k.session, hosts: (k.session.hosts || []).map(row => ({ ...row, measuredAt: measuredAt(row) })) };
    return { ...view(), startup: startup.snapshot(), startupHistory: clone(startup.history()), session,
      counters, recoveryAttempts: k.session?.switches.length || 0, audioHost: transfers.hosts().audioHost,
      networkEpoch: actions.networkEpoch(), speedSamples: clone(speed.samples()), sampledAt: actions.sampledAt(), events: clone(events.recent()) };
  }
  function diagnostics() {
    const { videoMeta, ...rest } = state();
    const rows = events.diagnosticEvents();
    return { ...rest, diagnosticSchema: 2, rewriteCount: kernel.getState().rewriteCount, events: clone(rows), observations: clone(events.observations()),
      retention: events.retention(rows),
      stallTiming: 'durationMs=incident span; totalStallMs=observed buffering/frozen intervals, excluding seeking and observation gaps',
      episodes: clone(episodes.episodes()), activeEpisode: clone(episodes.active()), requests: transfers.pending(observer.generation()) };
  }
  return Object.freeze({
    version,
    getConfig: () => clone(sync.config()), getViewState: view, getState: state, getDiagnostics: diagnostics,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    setConfig: patch => sync.save(patch), flushSettings: () => sync.flush(),
    applyRoute(host) {
      if (!settings.isCdnHost(host)) return false;
      sync.save({ enabled: true, selection: 'fixed', pcdnHost: host }); return true;
    },
    retry() { observer.refresh(); if (observer.availability()) return false; const result = kernel.retry(); notify(); return result !== false; },
    resetNetwork: actions.resetNetwork, reload() { sync.persist(); return true; },
    clearEvents() { events.clear(); episodes.clear(); notify(); }, clearData: actions.clearData,
    rewriteUrl: raw => kernel.rewriteUrl(raw)
  });
}
