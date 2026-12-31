import { spawn } from 'node:child_process';
import path from 'node:path';
import { option } from '../lib/entry.mjs';

const LIMIT_MS = 180000;
const suites = ['request-lifecycle', 'startup-recovery', 'extension-control', 'floating-viewport', 'control-ui', 'theme-readability', 'xhr-order'];

function run(name, args) {
  return new Promise(resolve => {
    const startedAt = Date.now(), child = spawn(process.execPath, [path.join(import.meta.dirname, `${name}.cjs`), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const timer = setTimeout(() => { output += `\nStopped after ${LIMIT_MS / 1000} s without an end.\n`; child.kill('SIGKILL'); child.stdout.destroy(); child.stderr.destroy(); }, LIMIT_MS);
    for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => { output += bytes; });
    child.on('close', code => { clearTimeout(timer); resolve({ name, code: code ?? 1, seconds: ((Date.now() - startedAt) / 1000).toFixed(1), output }); });
  });
}

const args = process.argv.slice(2).filter(value => !value.startsWith('--lanes=')), queue = [...suites];
const lanes = Number(option(process.argv.slice(2), 'lanes', '3'));
if (![1, 2, 3].includes(lanes)) throw Error('--lanes must be 1, 2 or 3: the number of browsers open at the same time');
async function lane() {
  for (let name = queue.shift(); name; name = queue.shift()) {
    const { code, seconds, output } = await run(name, args);
    console.log(`${code ? 'FAIL' : 'pass'} ${name} ${seconds}s`);
    if (code) { console.log(output.trimEnd()); process.exitCode = 1; }
  }
}
const fixture = await run('media-fixture', []);
if (fixture.code) { console.log(fixture.output.trimEnd()); process.exitCode = 1; }
else await Promise.all(Array.from({ length: lanes }, lane));
