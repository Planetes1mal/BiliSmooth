import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
test('release gate reads synchronized versions and exact nonempty dated sections', async () => {
  const { checkRelease } = await import('../../scripts/release.mjs');
  const { extractReleaseNotes } = await import('../../scripts/lib/changelog.mjs');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bilismooth-release-gate-'));
  const write = async (name, value) => { const file = path.join(root, name); await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, typeof value === 'string' ? value : JSON.stringify(value)); };
  try {
    await write('package.json', { version: '2.8.2' });
    await write('package-lock.json', { version: '2.8.2', packages: { '': { version: '2.8.2' } } });
    await write('src/extension/manifest.json', { version: '2.8.2' });
    const notes = 'A short summary.\n\n### Added\n\n- Clearer route status.\n\n### Fixed\n\n- A stuck speed test.\n';
    const changelog = `# Changes\n\n## 2.8.20 — 2026-09-16\n\nNewer notes.\n\n## 2.8.2 — 2026-09-15\n\n${notes}\n## 2.8.1 — 2026-09-14\n\nOlder notes.\n`;
    await write('CHANGELOG.md', changelog);
    const release = await checkRelease({ root, tag: 'v2.8.2' });
    assert.equal(release.date, '2026-09-15');
    assert.equal(release.notesPath, 'local/build/release-notes-2.8.2.md');
    assert.equal(extractReleaseNotes(changelog, '2.8.2').body, notes);
    await assert.rejects(checkRelease({ root, tag: 'v2.8.20' }), /does not match/);
    for (const bad of ['## 2.8.20 — 2026-09-15\nChanges.', '## 2.8.2 — 2026-09-15\n\n## Older\nChanges.', '## 2.8.2 — 2026-02-30\nChanges.',
      '## 2.8.2 — 2026-09-15\nFirst.\n\n## 2.8.2 — 2026-09-15\nDuplicate.']) {
      await write('CHANGELOG.md', bad); await assert.rejects(checkRelease({ root }), /heading|empty|date/);
    }
    await write('CHANGELOG.md', '## 2.8.2 — 2026-09-15\nChanges.');
    await write('src/extension/manifest.json', { version: '2.8.1' });
    await assert.rejects(checkRelease({ root }), /versions must match/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('release verification binds the downloaded ZIP to the committed-source artifact', async () => {
  const { verifyAssetBytes } = await import('../../scripts/release.mjs');
  const archive = Buffer.from('exact packaged ZIP bytes');
  const hash = createHash('sha256').update(archive).digest('hex');
  assert.equal(verifyAssetBytes({ archive, localArchive: archive }), hash);
  assert.throws(() => verifyAssetBytes({ archive: Buffer.from('different uploaded bytes'), localArchive: archive }), /differ/);
  assert.throws(() => verifyAssetBytes({ archive, localArchive: Buffer.from('rebuilt uncommitted source') }), /differ/);
});

test('a release carries the ZIP and never SHA256SUMS.txt', async () => {
  const { releaseArchive } = await import('../../scripts/release.mjs');
  const zip = { name: 'BiliSmooth-3.0.0.zip' };
  assert.equal(releaseArchive([zip], zip.name), zip);
  assert.throws(() => releaseArchive([zip, { name: 'SHA256SUMS.txt' }], zip.name), /must not carry SHA256SUMS\.txt/);
  assert.throws(() => releaseArchive([], zip.name), /lacks BiliSmooth-3\.0\.0\.zip/);
  const workflow = await fs.readFile(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(workflow.replace(/^\s*#.*$/gm, ''), /gh release upload[^\n]*\n?[^\n]*SHA256SUMS/);
});
