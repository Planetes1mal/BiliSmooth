import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '../..');

test('a missing browser stops a check before it takes a label', async t => {
  const browsers = await fs.mkdtemp(path.join(os.tmpdir(), 'bilismooth-browsers-')), label = `preflight-${process.pid}`;
  const evidence = path.join(root, 'local/runs/xhr-order', label);
  t.after(() => Promise.all([browsers, evidence].map(folder => fs.rm(folder, { recursive: true, force: true }))));
  const result = spawnSync(process.execPath, ['scripts/check.mjs', 'xhr', `--label=${label}`],
    { cwd: root, encoding: 'utf8', env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsers, BILISMOOTH_CHROME: '' } });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /No browser for the checks, so nothing was run\. Do not download one/);
  assert.equal(existsSync(evidence), false);
});
