import test from 'node:test';
import assert from 'node:assert/strict';
import feedback from '../../src/core/playback-feedback.js';
import load from '../support/kernel-harness.js';
import { createHistoryStore, HISTORY_PREFIX } from '../../src/page/history-store.js';
test('regional history ranks only challengers with decay, failure tiers and independent exploration', () => {
  const A='upos-sz-mirroraliov.bilivideo.com', H='upos-tf-all-hw.bilivideo.com', C='upos-sz-mirrorcos.bilivideo.com', K='upos-hz-mirrorakam.akamaized.net';
  const race = (host, mbps) => ({ host, ok: true, bytes: mbps * 125000, elapsedMs: 1000 });
  const half = 3*24*60*60*1000;
  for (const row of [
    { name:'unknown mainland ties', candidates:[A,K,C,H], expected:[C,H] },
    { name:'an untested issued host goes first', samples:[race(H,30),race(A,10)], candidates:[A,C,H,K], issued:[K], expected:[K,H] },
    { name:'a failed issued host goes last', failures:[K], candidates:[A,C,H,K], issued:[K], expected:[C,H] },
    { name:'lower median', samples:[race(H,10),race(C,30)], candidates:[K,H,C], expected:[C,H] },
    { name:'unrelated history does not set candidate median', samples:[race(H,10),race(C,30),race(A,900)], candidates:[K,H,C], expected:[C,H] },
    { name:'failure tier beats exploration', failures:[C], candidates:[C,H,A], random:[0,0], expected:[A,H] },
    { name:'each slot explores', candidates:[A,H,C,K], random:[0,0.99,0,0], expected:[K,C] },
    { name:'all failed still available', samples:[race(A,20),race(H,10)], failures:[A,H], candidates:[H,A,H], expected:[A,H] }
  ]) {
    let at=1000000; const values=[...(row.random||[])], h=feedback.createHistory({now:()=>at,random:()=>values.length?values.shift():0.9});
    h.recordRace(row.samples||[]); for(const host of row.failures||[])h.recordFailure(host);
    const before=[...row.candidates];assert.deepEqual(h.challengers(row.candidates,[],row.issued),row.expected,row.name);assert.deepEqual(row.candidates,before);
  }
  let at=1000000;const h=feedback.createHistory({now:()=>at,random:()=>0.9});h.recordRace([race(H,10)]);at+=half;h.recordRace([race(H,40)]);
  assert.equal(h.snapshot().rows[0].meanBps,30000000);assert.equal(h.snapshot().rows[0].weight,1.5);
  h.recordRace([{host:A,ok:false,error:'timeout'},{host:C,ok:false,error:'cancelled'}]);assert.deepEqual(h.challengers([A,H]),[H,A]);
  assert.equal(h.snapshot().rows.some(row=>row.host===C),false);h.recordRace([race(A,50)]);assert.deepEqual(h.challengers([A,H]),[H,A]);
  at+=3600000;assert.deepEqual(h.challengers([A,H]),[A,H]);
  h.recordFailure(H,at-500);
  const clean=feedback.createHistory({now:()=>at,initial:{version:1,rows:[...h.snapshot().rows,{host:H,meanBps:999,weight:1,measuredAt:at},
    {host:'https://bad.example/?sign=PRIVATE',failedAt:at},{host:C,meanBps:Infinity,weight:1,measuredAt:at+1,failedAt:at+1}]} });
  assert.deepEqual(clean.snapshot(),h.snapshot());assert.doesNotMatch(JSON.stringify(clean.snapshot()),/PRIVATE|https?:|stableAt/);
  const copy=clean.snapshot();copy.rows[0].failedAt=0;assert.notDeepEqual(clean.snapshot(),copy);
  for(const initial of [null,{version:2,rows:h.snapshot().rows},{version:1,rows:'PRIVATE'}])assert.deepEqual(feedback.createHistory({initial}).snapshot(),{version:1,rows:[]});
});
test('a video starts on the history host only when that history is recent, repeated, failure-free and clearly faster', () => {
  const N='upos-sz-mirrorcosov.bilivideo.com', B='upos-sz-mirroraliov.bilivideo.com', U='cn-jxnc-cmcc-bcache-06.bilivideo.com', K='upos-hz-mirrorakam.akamaized.net';
  const hour=3600000, day=24*hour, base=10*day, required=4000000;
  const row=(host, mbps, extra={}) => ({ host, meanBps: mbps*1e6, weight: 2, measuredAt: base-hour, failedAt: 0, ...extra });
  const start=(rows, candidates=[N,B,U,K], at=base) => feedback.createHistory({ now: () => at, initial: { version: 1, rows } })
    .startHost(candidates, { current: N, requiredBps: required });
  for (const [name, rows, expected, candidates] of [
    ['issued host never measured', [row(B, 30)], null],
    ['issued host clearly slower', [row(N, 10), row(B, 30)], B],
    ['user server with good history', [row(N, 10), row(B, 20), row(U, 40)], U],
    ['no history', [], null],
    ['a single sample', [row(N, 10), row(B, 30, { weight: 1 })], null],
    ['measured over a day ago', [row(N, 10), row(B, 30, { measuredAt: base - day - 1 })], null],
    ['failed since its last measurement', [row(N, 10), row(B, 30, { failedAt: base - 1000 })], null],
    ['measured again after a failure', [row(N, 10), row(B, 30, { failedAt: base - 2 * hour })], B],
    ['under twice the bitrate', [row(N, 1), row(B, 7.9)], null],
    ['issued host measured and not clearly slower', [row(B, 30), row(N, 21)], null],
    ['issued host measured and clearly slower', [row(B, 30), row(N, 20)], B],
    ['issued host measured faster, then failed once', [row(B, 30), row(N, 40, { failedAt: base - 1000 })], null],
    ['issued host only failed today', [row(B, 30), { host: N, meanBps: null, weight: 0, measuredAt: 0, failedAt: base - 20 * hour }], B],
    ['issued host only failed days ago', [row(B, 30), { host: N, meanBps: null, weight: 0, measuredAt: 0, failedAt: base - 2 * day }], null],
    ['the issued host is the best', [row(N, 50), row(B, 30)], null],
    ['only listed candidates', [row(N, 10), row(B, 30)], null, [N, U]]
  ]) assert.equal(start(rows, candidates), expected, name);
  const h=feedback.createHistory({ now: () => base, initial: { version: 1, rows: [row(N, 10), row(B, 30)] } });
  assert.equal(h.startHost([N,B], { current: N, requiredBps: 0 }), null, 'an unknown bitrate starts nowhere else');
  const ties=feedback.createHistory({ now: () => base, random: () => 0.9 });
  assert.deepEqual(ties.challengers([B, 'upos-sz-mirrorali.bilivideo.com', U], [U]), [U, 'upos-sz-mirrorali.bilivideo.com'], 'a user server wins ties');
  ties.recordRace([{ host: U, ok: true, bytes: 125000, elapsedMs: 1000 }, { host: B, ok: true, bytes: 1250000, elapsedMs: 1000 }]);
  assert.deepEqual(ties.challengers([B, U], [U]), [B, U], 'a measured slow user server ranks by speed');
  assert.equal(ties.snapshot().rows.some(item => item.host === U), true, 'user server history persists');
});
test('ordinary fragments are stored as the time one race sample would take, at most once a minute, and old speeds fade fast', () => {
  const N='upos-sz-mirrorcosov.bilivideo.com', size=768*1024; let at=1000000;
  const h=feedback.createHistory({ now: () => at }), play=(bytes, waitMs, bodyMs, host=N) => h.recordPlayback({ host, bytes, firstByteMs: waitMs, elapsedMs: waitMs + bodyMs });
  const mbps=() => Math.round(h.snapshot().rows[0].meanBps / 1e5) / 10;
  for (let i = 0; i < 3; i++) assert.equal(play(size / 4, 160, 14), false, 'too little so far');
  assert.equal(play(size / 4, 160, 14), true); assert.equal(mbps(), 29.1, 'four small fragments count one first byte, like one 768 KiB Range');
  at += 59999; assert.equal(play(size * 4, 160, 224), false, 'within the minute'); at += 1; assert.equal(play(1024 * 1024, 160, 75), true); assert.equal(mbps(), 29.1);
  assert.deepEqual([play(size, 5, 5, 'example.com'), play(1000, 5, 5), play(size, 0, 0)], [false, false, false]); assert.equal(h.snapshot().rows.length, 1);
  for (let i = 0; i < 100; i++) { at += 60000; play(size, 160, 56); }
  assert.ok(h.snapshot().rows[0].weight <= 4);
  for (let i = 0; i < 4; i++) { at += 60000; play(size, 1000, 5291); }
  assert.ok(mbps() < 11, 'four slow minutes outweigh a hundred fast ones');
  play(size / 2, 160, 28); h.clear(); at += 60000; assert.equal(play(size / 2, 160, 28), false, 'a clear also drops unfinished sums');
});
const X='upos-sz-mirrorcosov.bilivideo.com', Y='upos-sz-mirroraliov.bilivideo.com', Z='upos-tf-all-hw.bilivideo.com';
const zone = name => ({ DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone: name }) }) });
const trusted = (host, extra = {}) => ({ host, meanBps: 40000000, weight: 2, measuredAt: 99000, failedAt: 0, ...extra });
const slow = host => trusted(host, { meanBps: 10000000 });
const text = (...rows) => JSON.stringify({ version: 1, rows });
const sample = (host, mbps = 40) => ({ host, ok: true, bytes: mbps * 125000, elapsedMs: 1000 });
test('open tabs share regional history: a failure or a clear in one decides where the next video starts in the other', () => {
  const key = HISTORY_PREFIX + 'Asia/Tokyo|en-US', url = host => `https://${host}/upgcxcode/1/42-1-30080.m4s?sign=PRIVATE`;
  const tab = store => {
    const h = load({ kernel: true, now: 100000, store, Intl: zone('Asia/Tokyo') });
    h.scope.__playinfo__ = { dash: { video: [{ id: 80, bandwidth: 4000000, baseUrl: url(X), backupUrl: [url(Y)] }] } };
    return h;
  };
  const open = h => { const xhr = new h.scope.XMLHttpRequest(); xhr.open('GET', url(X)); xhr.setRequestHeader('Range', 'bytes=0-1048575'); xhr.send(); return xhr; };
  const host = xhr => new URL(xhr.url).hostname, rows = store => JSON.parse(store.get(key)).rows;
  let store = new Map([[key, text(slow(X), trusted(Z))]]), first = tab(store), second = tab(store);
  const request = open(first); assert.equal(host(request), Z); request.expire();
  assert.equal(host(open(second)), X, 'the failure in the first tab counts in the second');
  assert.ok(rows(store)[1].failedAt > 0);
  store = new Map([[key, text(slow(X), trusted(Z))]]); first = tab(store); second = tab(store);
  first.kernel.resetNetwork(); assert.deepEqual(rows(store), []);
  const issued = open(second); assert.equal(host(issued), X, 'the second tab respects the clear'); issued.expire();
  assert.deepEqual(rows(store).map(row => row.host), [X], 'cleared rows do not come back');
});
test('page start neither looks up the time zone nor opens history, and opening it reports no page payload', () => {
  const key = HISTORY_PREFIX + 'Asia/Tokyo|en-US', reads = []; let lookups = 0;
  const url = host => `https://${host}/upgcxcode/1/42-1-30080.m4s?sign=PRIVATE`;
  const h = load({ kernel: true, now: 100000, store: new Map([[key, text(slow(X), trusted(Z))]]),
    Intl: { DateTimeFormat: () => { lookups++; return zone('Asia/Tokyo').DateTimeFormat(); } }, storageGet: name => { reads.push(name); } });
  h.scope.__playinfo__ = { dash: { video: [{ id: 80, bandwidth: 4000000, baseUrl: url(X), backupUrl: [] }] } };
  assert.equal(lookups, 0); assert.deepEqual(reads, []);
  assert.equal(new URL(h.request(url(X)).url).hostname, Z, 'stored history is used by the first video request');
  assert.equal(lookups, 1); assert.deepEqual(reads, [key]);
  assert.deepEqual(h.events.filter(event => event.type === 'payload').map(event => event.source), ['__playinfo__']);
});
test('each history change builds on the shared record, stays in its region and survives blocked storage in memory', () => {
  const shared = new Map(), rows = name => JSON.parse(shared.get(HISTORY_PREFIX + name + '|en') || '{"rows":[]}').rows;
  const tab = () => {
    const storage = { length: 0, key: () => null, getItem: name => shared.get(name) ?? null, setItem: (name, value) => { shared.set(name, value); } };
    const root = { Intl: zone('Asia/Tokyo'), navigator: { language: 'en' }, localStorage: storage, Math: { random: () => 0.9 } };
    return { root, storage, ...createHistoryStore({ root, json: { parse: JSON.parse, stringify: JSON.stringify }, wallNow: () => 100000 }) };
  };
  const start = ({ history }) => history.startHost([X, Y, Z], { current: X, requiredBps: 4000000 }), blocked = () => { throw Error('blocked'); };
  const a = tab(), b = tab();
  a.history.recordRace([sample(Z), sample(X, 10)]); a.save(); b.history.recordRace([sample(Z)]); b.save();
  assert.equal(rows('Asia/Tokyo')[0].weight, 2, 'both races count'); assert.equal(start(a), Z);
  shared.set(HISTORY_PREFIX + 'Europe/Paris|en', text(trusted(Y), slow(X)));
  a.root.Intl = zone('Europe/Paris'); assert.equal(start(a), Y);
  a.history.recordFailure(X); a.save();
  assert.deepEqual(rows('Europe/Paris').map(row => row.host), [Y, X], 'the old region is not copied');
  assert.deepEqual(rows('Asia/Tokyo').map(row => row.host), [Z, X]);
  const write = b.storage.setItem; b.storage.setItem = blocked;
  b.history.recordFailure(Z); b.save(); assert.equal(start(b), null, 'an unsaved failure still counts here');
  b.storage.getItem = blocked; assert.equal(start(b), null, 'so it does while reading is blocked');
  b.storage.getItem = name => shared.get(name) ?? null; b.storage.setItem = write;
  b.history.recordRace([sample(Y)]); b.save();
  assert.deepEqual(rows('Asia/Tokyo').map(row => [row.host, row.failedAt]), [[Z, 100000], [X, 0], [Y, 0]], 'the next save that works stores it');
  b.storage.setItem = blocked; b.history.recordRace([sample(X)]); b.save();
  const c = tab(); c.history.clear(); c.save(); assert.equal(start(b), null); b.storage.setItem = write;
  b.history.recordFailure(X); b.save(); assert.deepEqual(rows('Asia/Tokyo').map(row => row.host), [X], 'a clear elsewhere wins over unsaved rows');
});
test('rows stay in memory when a write is dropped without an error, and a write from another tab is never taken for the own one', () => {
  let saved = null, write = () => {};
  const storage = { length: 0, key: () => null, getItem: () => saved, setItem: (_name, value) => write(value) };
  const root = { Intl: zone('Asia/Tokyo'), navigator: { language: 'en' }, localStorage: storage, Math: { random: () => 0.9 } };
  const { history, save } = createHistoryStore({ root, json: { parse: JSON.parse, stringify: JSON.stringify }, wallNow: () => 100000 });
  const start = () => history.startHost([X, Y, Z], { current: X, requiredBps: 4000000 });
  history.recordRace([sample(Z), sample(X, 10)]); save(); history.recordRace([sample(Z)]); save();
  assert.equal(start(), Z, 'both dropped races still count here');
  write = value => { saved = value; }; history.recordFailure(X); save();
  assert.deepEqual(JSON.parse(saved).rows.map(row => [row.host, row.weight]), [[Z, 2], [X, 1]], 'the next write that lands holds them all');
  write = () => { saved = text(trusted(Y), slow(X)); }; history.recordFailure(Z); save();
  assert.equal(start(), Y, 'the other record is read at the next use');
  write = value => { saved = value; }; history.recordFailure(X); save();
  assert.deepEqual(JSON.parse(saved).rows.map(row => row.host), [Y, X], 'and is not overwritten');
});
