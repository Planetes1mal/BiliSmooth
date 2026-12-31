import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const guard = path.resolve(import.meta.dirname, '../../scripts/lib/signed-in-profile.cjs');

test('a signed-in run that ends before its own cleanup still deletes the profile and fails', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bilismooth-profile-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, action] of [...['SIGINT', 'SIGTERM', 'SIGHUP'].map(signal => [signal, `process.kill(process.pid, "${signal}")`]), ['exception', 'throw Error("fixture")']]) {
    const profile = path.join(root, name);
    fs.mkdirSync(path.join(profile, 'Default'), { recursive: true }); fs.writeFileSync(path.join(profile, 'Default/Cookies'), 'SESSDATA');
    const child = spawn(process.execPath, ['-e', `const work = setInterval(() => {}, 1000);
      require(${JSON.stringify(guard)}).guardProfile(${JSON.stringify(profile)}, () => clearInterval(work)); setTimeout(() => { ${action}; }, 20);`]);
    assert.equal(await new Promise(resolve => child.once('close', resolve)), 1, name);
    assert.equal(fs.existsSync(profile), false, name);
  }
});
