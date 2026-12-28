export const INSET = 8, SNAP_DISTANCE = 24;
const playerBoxSelector = '.bpx-player-container,.bpx-player,#bilibili-player,.bilibili-player';
export const playerSelector = playerBoxSelector + ',video';
const criticalSelector = playerSelector + ',.danmaku-box,.video-toolbar-container,.video-toolbar-left,.video-toolbar-right,.bili-header,[role=dialog],[aria-modal=true]';
export const protectedSelector = criticalSelector + ',.right-container,.recommend-list-v1,.video-pod,.multi-page-v1';
export const interactiveSelector = 'a[href],button,input,select,textarea,[role=button],[role=link],[contenteditable=true],[tabindex]:not([tabindex="-1"])';

const markers = new WeakMap();
export function viewportMarker(scope) {
  const document = scope.document;
  let marker = markers.get(document);
  if (!marker) {
    marker = document.createElement('div');
    marker.dataset.bilismoothViewport = 'true';
    marker.setAttribute('aria-hidden', 'true');
    marker.inert = true;
    marker.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;margin:0!important;border:0!important;padding:0!important;box-sizing:border-box!important;visibility:hidden!important;pointer-events:none!important;';
    markers.set(document, marker);
  }
  if (!marker.isConnected) document.documentElement.appendChild(marker);
  return marker;
}
export function viewport(scope) {
  const marker = viewportMarker(scope), visual = scope.visualViewport;
  const fixed = marker.getBoundingClientRect(), computed = scope.getComputedStyle(marker);
  const ratio = (client, css) => client > 0 && Number.parseFloat(css) > 0 ? client / Number.parseFloat(css) : 1;
  const left = Math.max(fixed.left, visual.offsetLeft), top = Math.max(fixed.top, visual.offsetTop);
  const right = Math.max(left, Math.min(fixed.right, visual.offsetLeft + visual.width));
  const bottom = Math.max(top, Math.min(fixed.bottom, visual.offsetTop + visual.height));
  return { left, top, right, bottom, width: right - left, height: bottom - top, originX: fixed.left, originY: fixed.top,
    scaleX: ratio(fixed.width, computed.width), scaleY: ratio(fixed.height, computed.height) };
}

export function within(point, width, height, bounds) {
  return { x: Math.max(bounds.left + INSET, Math.min(point.x, bounds.right - width - INSET)),
    y: Math.max(bounds.top + INSET, Math.min(point.y, bounds.bottom - height - INSET)), width, height };
}
export function corner(name, width, height, bounds) {
  const xSide = name.endsWith('Right') ? 'right' : 'left', ySide = name.startsWith('bottom') ? 'bottom' : 'top';
  return { xSide, ySide, width, height, x: xSide === 'right' ? bounds.right - width - INSET : bounds.left + INSET,
    y: ySide === 'bottom' ? bounds.bottom - height - INSET : bounds.top + INSET };
}
export function snapCandidate(rect, bounds) {
  const distances = { left: Math.abs(rect.x - bounds.left - INSET), right: Math.abs(bounds.right - INSET - rect.x - rect.width),
    top: Math.abs(rect.y - bounds.top - INSET), bottom: Math.abs(bounds.bottom - INSET - rect.y - rect.height) };
  const x = Math.min(distances.left, distances.right) <= SNAP_DISTANCE ? distances.left <= distances.right ? 'left' : 'right' : null;
  const y = Math.min(distances.top, distances.bottom) <= SNAP_DISTANCE ? distances.top <= distances.bottom ? 'top' : 'bottom' : null;
  if (!x && !y) return null;
  return { xSide: x, ySide: y, width: rect.width, height: rect.height,
    x: x === 'left' ? bounds.left + INSET : x === 'right' ? bounds.right - INSET - rect.width : rect.x,
    y: y === 'top' ? bounds.top + INSET : y === 'bottom' ? bounds.bottom - INSET - rect.height : rect.y };
}

export function fullscreen(scope) {
  const document = scope.document;
  if (document.fullscreenElement) return true;
  const players = [...document.querySelectorAll('.bpx-player-container,.bpx-player,#bilibili-player')];
  if (players.some(node => node.matches('.bpx-player-container[data-screen=web],.bpx-player.mode-webfullscreen,#bilibili-player.mode-webscreen,.bpx-player.mode-fullscreen'))) return true;
  for (const node of players) {
    const rect = node.getBoundingClientRect();
    if (rect.width < scope.innerWidth - 4 || rect.height < scope.innerHeight - 4 || Math.abs(rect.left) > 2 || Math.abs(rect.top) > 2) continue;
    const style = scope.getComputedStyle(node);
    if (style.position === 'fixed' && style.visibility !== 'hidden' && style.display !== 'none') return true;
  }
  return false;
}

export function createProtection(scope, host, onChange) {
  const document = scope.document;
  let rects = [], observed = new Set();
  const resizeObserver = new scope.ResizeObserver(onChange);
  const playerObserver = new scope.MutationObserver(onChange);
  function scrolls(node) {
    while (node.offsetParent && scope.getComputedStyle(node).position !== 'sticky') node = node.offsetParent;
    return node === document.body;
  }
  function visibleRect(node, dx, dy) {
    if (node === host || host.contains(node) || node.closest?.('[hidden]')) return null;
    let rect = node.getBoundingClientRect();
    if ((dx || dy) && scrolls(node)) rect = new scope.DOMRect(rect.x + dx, rect.y + dy, rect.width, rect.height);
    if (rect.width <= 0 || rect.height <= 0 || rect.right <= 0 || rect.bottom <= 0 || rect.left >= scope.innerWidth || rect.top >= scope.innerHeight) return null;
    const style = scope.getComputedStyle(node);
    return style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0' ? null : rect;
  }
  function scan(origin) {
    const dx = origin ? scope.scrollX - origin.x : 0, dy = origin ? scope.scrollY - origin.y : 0;
    const regions = [...document.querySelectorAll(protectedSelector)].filter(node => node !== host);
    const visibleRegions = regions.map(node => [node, visibleRect(node, dx, dy)]).filter(([, rect]) => rect);
    rects = visibleRegions.map(([, rect]) => rect);
    const controls = [];
    for (const node of document.querySelectorAll(interactiveSelector)) {
      if (visibleRegions.some(([region]) => region === node || region.contains(node))) continue;
      const rect = visibleRect(node, dx, dy);
      if (rect) { rects.push(rect); controls.push(node); }
    }
    const next = new Set([...regions, ...controls]);
    for (const node of observed) if (!next.has(node)) resizeObserver.unobserve(node);
    for (const node of next) if (!observed.has(node)) resizeObserver.observe(node);
    observed = next;
    playerObserver.disconnect();
    const targets = new Set();
    const players = [...document.querySelectorAll(playerSelector)].filter(node => node.localName !== 'video' || !node.closest(playerBoxSelector));
    for (const node of players) for (let parent = node; parent && parent !== document; parent = parent.parentElement) targets.add(parent);
    for (const node of targets) playerObserver.observe(node, { attributes: true, attributeFilter: ['class', 'style'] });
  }
  function safe(at, width, height, bounds) {
    if (at.x < bounds.left + INSET - 0.5 || at.y < bounds.top + INSET - 0.5 || at.x + width > bounds.right - INSET + 0.5 || at.y + height > bounds.bottom - INSET + 0.5) return false;
    return !rects.some(rect => at.x < rect.right + INSET && at.x + width > rect.left - INSET && at.y < rect.bottom + INSET && at.y + height > rect.top - INSET);
  }
  function covered(at, width, height) {
    return rects.reduce((sum, rect) => sum + Math.max(0, Math.min(at.x + width, rect.right) - Math.max(at.x, rect.left)) * Math.max(0, Math.min(at.y + height, rect.bottom) - Math.max(at.y, rect.top)), 0);
  }
  return {
    scan, safe, covered, observes: node => observed.has(node),
    observeHost(marker) { resizeObserver.observe(host); resizeObserver.observe(marker); },
    disconnect() { resizeObserver.disconnect(); playerObserver.disconnect(); observed.clear(); }
  };
}
