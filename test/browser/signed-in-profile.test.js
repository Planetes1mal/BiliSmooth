import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '../..'), label = `signed-in-profile-${process.pid}`;

async function check(t, args, { signals = [], fixture = '' } = {}) {
  const child = spawn(process.execPath, ['--require', path.join(root, 'test/support/signed-in-checks.cjs'), ...args],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, SIGNED_IN_FIXTURE: fixture } });
  const closed = new Promise(resolve => child.once('close', resolve));
  let output = '', profile;
  t.after(async () => {
    child.kill('SIGKILL'); await closed;
    if (fixture === 'locked') await fs.chmod(path.join(profile, 'locked'), 0o700);
    if (profile) await fs.rm(args[0].includes('playback') ? path.dirname(profile) : profile, { recursive: true, force: true });
  });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => {
    output += chunk;
    if (profile || !(profile = output.match(/\[signed-in\] (.+)\n/)?.[1])) return;
    for (const signal of signals) child.kill(signal);
  });
  return { code: await closed, output, profile };
}

function playback(t, name, ...args) {
  t.after(() => fs.rm(path.join(root, 'local/runs/playback', `${label}-${name}`), { recursive: true, force: true }));
  return ['scripts/checks/playback.cjs', '--auth', '--seconds=15', `--label=${label}-${name}`, ...args];
}

describe('signed-in profiles', { concurrency: 3 }, () => {
  test('an interrupted signed-in playback run deletes its profile and opens no further browser', async t => {
    await Promise.all([['SIGINT'], ['SIGTERM'], ['SIGHUP'], ['SIGINT', 'SIGINT']].map(async signals => {
      const name = signals.join('-').toLowerCase(), result = await check(t, playback(t, name, '--compare'), { signals });
      assert.equal(result.code, 1, result.output);
      assert.equal(existsSync(result.profile), false, name);
      assert.equal(result.output.match(/\[signed-in\]/g).length, 1, name);
    }));
  });

  test('an interrupted benchmark deletes its profile and records the stop', async t => {
    const output = path.join(root, 'local/runs/benchmark', label);
    t.after(() => fs.rm(output, { recursive: true, force: true }));
    await fs.mkdir(output, { recursive: true });
    await fs.writeFile(path.join(output, 'plan.md'), 'fixture'); await fs.writeFile(path.join(output, 'videos.json'), '[{"id":"BV1fixture"}]');
    const args = ['scripts/checks/benchmark.cjs', '--auth', '--mode=screen', `--videos=${path.join(output, 'videos.json')}`, `--output=${output}`];
    const result = await check(t, args, { signals: ['SIGINT', 'SIGINT'] });
    assert.equal(result.code, 2, result.output);
    assert.equal(existsSync(result.profile), false);
    assert.equal(JSON.parse(await fs.readFile(path.join(output, 'budget.json'), 'utf8')).stop.reason, 'operator-interrupt');
  });

  test('a signed-in profile that cannot be deleted is named and fails the run', async t => {
    const result = await check(t, playback(t, 'locked'), { fixture: 'locked' });
    assert.equal(result.code, 1, result.output);
    assert.ok(result.output.includes(`带 B 站登录的浏览器配置没能删除，请手动删除：${result.profile}\n`), result.output);
  });
});
