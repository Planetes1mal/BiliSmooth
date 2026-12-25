'use strict';
const fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright');
const login = require('../../scripts/lib/login.cjs');
const launch = chromium.launch.bind(chromium), launchPersistentContext = chromium.launchPersistentContext.bind(chromium);
const locked = process.env.SIGNED_IN_FIXTURE === 'locked';
login.requireLoginCookies = async () => [{ name: 'SESSDATA', value: 'fixture-login', domain: '.bilibili.com', path: '/', expires: Date.now() / 1000 + 86400 }];
chromium.launch = options => launch({ ...options, headless: true });
chromium.launchPersistentContext = async (profile, options) => {
  const context = await launchPersistentContext(profile, { ...options, headless: true });
  if (locked) { fs.mkdirSync(path.join(profile, 'locked/child'), { recursive: true }); fs.chmodSync(path.join(profile, 'locked'), 0o500); }
  await context.route('**/*', async route => {
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: { isLogin: !locked } }) });
    if (route.request().url().endsWith('/robots.txt')) console.log(`[signed-in] ${profile}`);
  });
  return context;
};
