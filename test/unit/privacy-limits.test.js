import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { constants as C } from '../../src/core/delivery-policy.js';

const HOUR = 3600000, zh = ['', '一', '两', '三', '四', '五', '六', '七', '八', '九', '十'], en = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const sample = C.RACE_SAMPLE_BYTES, total = sample * C.RACE_CHALLENGERS, hours = C.HISTORY_FAILURE_MS / HOUR, days = C.HISTORY_HALF_LIFE_MS / HOUR / 24;
const amounts = [`${sample / 1024} KiB`, `${total / 1048576} MiB`, total.toLocaleString('en-US')];

test('the privacy policies quote the limits the code uses', async () => {
  for (const [file, failure, halfLife] of [
    ['PRIVACY.md', new RegExp(`最近\\s*(${zh[hours]}|${hours})\\s*个?小时`), new RegExp(`(${zh[days]}|${days})\\s*天半衰期`)],
    ['PRIVACY.en.md', hours === 1 ? /last hour/ : new RegExp(`last (${en[hours]}|${hours}) hours`), new RegExp(`(${en[days]}|${days})-day half-life`)]
  ]) {
    const text = await readFile(new URL(`../../${file}`, import.meta.url), 'utf8'), also = `${file} no longer matches delivery-policy.js. Correct both policies and local/store/listing/, then run the store tool's review`;
    for (const amount of amounts) assert.ok(text.includes(amount), `${also}: ${amount}`);
    assert.match(text, failure, `${also}: failure window of ${hours} h`);
    assert.match(text, halfLife, `${also}: half-life of ${days} days`);
  }
});
