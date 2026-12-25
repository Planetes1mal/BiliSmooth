import { protectCapabilitySlots } from './sharing-guard.js';
import { installPayloadHooks } from './payload-hooks.js';
import { installFetchHook } from './fetch-hook.js';
import { installXhrHook } from './xhr-hook.js';
import { createSyntheticTimeouts } from './synthetic-timeout.js';

export function install(options) {
  const scope = options.scope || globalThis;
  const json = scope.JSON || JSON, parse = json.parse, stringify = json.stringify;
  const now = () => scope.performance?.now?.() ?? Date.now();
  const active = options.active;
  function route(value, detail) { try { return active() ? options.route(value, detail) : value; } catch { return value; } }
  function transform(value, source) {
    try { return options.prepare(value, source); } catch { return { value, changed: false }; }
  }
  function begin(originalUrl, url, transport, method, range) {
    try { return options.begin({ originalUrl, url, transport, method, range }); } catch { return null; }
  }
  function transfer(token, detail, type = 'transfer') {
    if (!token) return;
    try { options.onTransfer(type, token, detail); } catch {}
  }
  const shared = { scope, json, parse, stringify, now, active, route, begin, transfer, transform };
  installFetchHook(shared);
  let synthetic = null;
  const xhrHook = installXhrHook({ ...shared, fragmentKey: options.fragmentKey, onSent: tx => synthetic.confirmRetry(tx) });
  synthetic = createSyntheticTimeouts({ scope, now, active, onSynthetic: options.onSynthetic, xhr: xhrHook });
  installPayloadHooks({ scope, json, transform });
  if (options.sharingPolicy) protectCapabilitySlots(scope, options.onSharingBlock);
  return { syntheticTimeout: id => synthetic.trigger(id), syntheticStatus: () => synthetic.status() };
}
