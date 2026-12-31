import test from 'node:test';
import assert from 'node:assert/strict';
import { round, videoUrl } from '../../scripts/ego.mjs';

test('ego opens video pages only', () => {
  assert.match(videoUrl('BV14nYT6mE5N'), /^https:\/\/www\.bilibili\.com\/video\/BV14nYT6mE5N\//);
  assert.equal(videoUrl('https://www.bilibili.com/bangumi/play/ep1'), 'https://www.bilibili.com/bangumi/play/ep1');
  for (const other of [undefined, 'BV1', 'https://message.bilibili.com/', 'https://www.bilibili.com/account/history', 'http://www.bilibili.com/video/BV14nYT6mE5N']) assert.throws(() => videoUrl(other), /Give a BV id/);
});

test('a failing step still puts the page data back', async () => {
  const store = { 'bilismooth.config': 'mine', other: 'x' }, loads = [];
  const localStorage = new Proxy(store, { get: (_, name) => ({ setItem: (key, value) => { store[key] = value; }, removeItem: key => { delete store[key]; } })[name] ?? store[name] });
  const page = { cdp: async () => ({ identifier: '1' }), goto: async url => { loads.push(url); if (url.includes('/video/')) Object.assign(store, { 'bilismooth.config': 'changed', 'bilismooth.new': '1' }); },
    evaluate: async (run, value) => new Function('localStorage', 'value', `return (${run})(value)`)(localStorage, value) };
  const script = round({ space: 'test', url: videoUrl('BV14nYT6mE5N'), build: '', steps: "throw Error('step');" }), lines = [];
  const AsyncFunction = (async () => {}).constructor;
  await assert.rejects(new AsyncFunction('createTaskSpace', 'console', script)(async () => ({ page: () => page }), { log: line => lines.push(line) }), /step/);
  assert.deepEqual(store, { 'bilismooth.config': 'mine', other: 'x' }); assert.deepEqual(lines, ['[ego] page data put back']); assert.equal(loads.length, 3);
});
