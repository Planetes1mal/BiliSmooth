'use strict';
const path = require('node:path');
const { chromium } = require('playwright');

const launch = chromium.launch.bind(chromium), launchPersistentContext = chromium.launchPersistentContext.bind(chromium);
const installed = options => ({ ...options, channel: undefined, executablePath: process.env.BILISMOOTH_CHROME });
chromium.launch = options => launch(installed(options));
chromium.launchPersistentContext = async (profile, options) => {
  if (path.basename(profile) === 'BiliSmoothDev') throw Error('The saved Bilibili login needs Playwright\'s Chromium, which is missing. Check signed-in pages in ego lite.');
  const extension = options.args?.find(value => value.startsWith('--load-extension='))?.slice('--load-extension='.length);
  if (!extension) return launchPersistentContext(profile, installed(options));
  const args = options.args.filter(value => !/^--(load-extension|disable-extensions-except)=/.test(value));
  const context = await launchPersistentContext(profile, { ...installed(options), args, ignoreDefaultArgs: [...options.ignoreDefaultArgs || [], '--disable-extensions'] });
  const session = await context.browser().newBrowserCDPSession();
  await session.send('Extensions.loadUnpacked', { path: extension });
  await session.detach();
  return context;
};
