import { spawn } from 'node:child_process';
import path from 'node:path';

const LANES = 3;
const suites = ['request-lifecycle', 'startup-recovery', 'extension-control', 'floating-viewport', 'control-ui', 'theme-readability', 'xhr-order'];

function run(name, args) {
  return new Promise(resolve => {
    const startedAt = Date.now(), child = spawn(process.execPath, [path.join(import.meta.dirname, `${name}.cjs`), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => { output += bytes; });
    child.on('close', code => resolve({ name, code: code ?? 1, seconds: ((Date.now() - startedAt) / 1000).toFixed(1), output }));
  });
}

const args = process.argv.slice(2), queue = [...suites];
async function lane() {
  for (let name = queue.shift(); name; name = queue.shift()) {
    const { code, seconds, output } = await run(name, args);
    console.log(`${code ? 'FAIL' : 'pass'} ${name} ${seconds}s`);
    if (code) { console.log(output.trimEnd()); process.exitCode = 1; }
  }
}
const fixture = await run('media-fixture', []);
if (fixture.code) { console.log(fixture.output.trimEnd()); process.exitCode = 1; }
else await Promise.all(Array.from({ length: LANES }, lane));
