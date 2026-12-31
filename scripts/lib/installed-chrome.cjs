'use strict';
const path = require('node:path');
const { chromium } = require('playwright');

const QUITS_AFTER_MS = 30000, REPLACE_AFTER_MS = 12000;
const launch = chromium.launch.bind(chromium), launchPersistentContext = chromium.launchPersistentContext.bind(chromium);
const installed = options => ({ ...options, channel: undefined, executablePath: process.env.BILISMOOTH_CHROME });

function explainQuit(browser) {
  const startedAt = Date.now(), close = browser.close.bind(browser);
  let closing = false;
  browser.close = (...args) => { closing = true; return close(...args); };
  browser.on('disconnected', () => {
    if (!closing && Date.now() - startedAt > QUITS_AFTER_MS)
      console.error('macOS quits a headless Google Chrome after about 32 s, so this check was cut off. That is no result: run it again alone, or with --lanes=1.');
  });
  return { browser, startedAt };
}

chromium.launch = async options => {
  const all = [], start = async () => { all.push(explainQuit(await launch(installed(options)))); };
  await start();
  const current = () => all.at(-1).browser;
  let replacing = null;
  const open = async (method, args) => {
    if (Date.now() - all.at(-1).startedAt > REPLACE_AFTER_MS) await (replacing ||= start().finally(() => { replacing = null; }));
    return current()[method](...args);
  };
  return new Proxy(current(), { get(_, name) {
    if (name === 'then') return undefined;
    if (name === 'newPage' || name === 'newContext') return (...args) => open(name, args);
    if (name === 'close') return () => Promise.all(all.map(item => item.browser.close()));
    const value = current()[name];
    return typeof value === 'function' ? value.bind(current()) : value;
  } });
};
chromium.launchPersistentContext = async (profile, options) => {
  if (path.basename(profile) === 'BiliSmoothDev') throw Error('The saved Bilibili login needs Playwright\'s Chromium, which is missing. Check signed-in pages in ego lite.');
  const extension = options.args?.find(value => value.startsWith('--load-extension='))?.slice('--load-extension='.length);
  const args = options.args?.filter(value => !/^--(load-extension|disable-extensions-except)=/.test(value));
  const context = await launchPersistentContext(profile, { ...installed(options), args,
    ...(extension ? { ignoreDefaultArgs: [...options.ignoreDefaultArgs || [], '--disable-extensions'] } : {}) });
  const { browser } = explainQuit(context.browser()), close = context.close.bind(context);
  context.close = async () => { await browser.close(); await close().catch(() => {}); };
  if (extension) {
    const session = await browser.newBrowserCDPSession();
    await session.send('Extensions.loadUnpacked', { path: extension });
    await session.detach();
  }
  return context;
};
