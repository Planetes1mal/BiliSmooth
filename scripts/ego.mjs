import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain, option } from './lib/entry.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const usage = `npm run ego -- <BV id or bilibili.com video URL> [--build=<playback.js>|--build=none] < steps.js

Opens the video in ego lite with the build under test (dist/extension/playback.js), muted, runs steps.js and closes its tab.
steps.js gets page (ego-browser API), wait(ms) and state() (BiliSmoothRuntime.getState()). console.log prints here.
The bilismooth.* keys of localStorage are put back afterwards, also after an error.`;

export function videoUrl(target) {
  if (/^BV[0-9A-Za-z]{10}$/.test(target || '')) return `https://www.bilibili.com/video/${target}/?t=0.001`;
  try {
    const url = new URL(target);
    if (url.protocol === 'https:' && url.hostname === 'www.bilibili.com' && /^\/(video|bangumi\/play)\//.test(url.pathname)) return url.href;
  } catch {}
  throw Error(`Give a BV id or a www.bilibili.com video or bangumi URL.\n\n${usage}`);
}

export function round({ space, url, build, steps }) {
  return `const task = await createTaskSpace(${JSON.stringify(space)}), page = task.page('p1');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms)), state = () => page.evaluate(() => window.BiliSmoothRuntime?.getState() ?? null);
const own = () => page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) => /bilismooth/i.test(key))));
await page.cdp('Page.enable');
await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: ${JSON.stringify(MUTE)} });
await page.goto('https://www.bilibili.com/robots.txt');
const saved = await own();
const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: ${JSON.stringify(build)} });
try {
  await page.goto(${JSON.stringify(url)});
  await (async () => {\n${steps}\n  })();
} finally {
  await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  await page.goto('https://www.bilibili.com/robots.txt');
  await page.evaluate(saved => {
    for (const key of Object.keys(localStorage)) if (/bilismooth/i.test(key) && !(key in saved)) localStorage.removeItem(key);
    for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, value);
  }, saved);
  const now = await own();
  console.log(Object.keys(now).length === Object.keys(saved).length && Object.entries(saved).every(([key, value]) => now[key] === value) ? '[ego] page data put back' : '[ego] PAGE DATA NOT PUT BACK');
}
`;
}

const MUTE = `(() => {
  const muted = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted'), force = media => { if (!muted.get.call(media)) muted.set.call(media, true); };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { force(this); return Reflect.apply(play, this, arguments); };
  for (const name of ['play', 'playing', 'volumechange', 'loadstart', 'loadedmetadata']) document.addEventListener(name, event => { if (event.target instanceof HTMLMediaElement) force(event.target); }, true);
})();`;

const ego = script => new Promise((resolve, reject) => {
  const child = spawn('ego-browser', ['nodejs'], { stdio: ['pipe', 'inherit', 'inherit'] });
  child.on('error', () => reject(Error('ego-browser is not installed, so nothing was run.'))); child.on('close', code => resolve(code ?? 1));
  child.stdin.end(script);
});

async function main() {
  const args = process.argv.slice(2), target = args.find(value => !value.startsWith('--')), url = videoUrl(target);
  if (process.stdin.isTTY) throw Error(usage);
  let steps = ''; for await (const chunk of process.stdin) steps += chunk;
  const file = option(args, 'build', path.join(root, 'dist/extension/playback.js'));
  const build = file === 'none' ? '' : await readFile(path.resolve(file), 'utf8'), space = `bilismooth ${target} ${process.pid}`;
  process.exitCode = await ego(round({ space, url, build, steps }));
  await ego(`const task = await useTaskSpace(${JSON.stringify(space)});\nawait task.finish({ keep: [] });\n`);
}
if (isMain(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
