'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const { pathToFileURL } = require('node:url');
const cleaner = require('../electron/engines/cleaner');

let toPlainError;
let humanizeCleanerSummary;

test.before(async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'src', 'utils', 'plainLanguage.mjs')).href);
  toPlainError = mod.toPlainError;
  humanizeCleanerSummary = mod.humanizeCleanerSummary;
});

test('plainLanguage: toPlainError strips internal error codes, CLI wrappers, stack tails, and user paths', () => {
  const cases = [
    ['DISM Error 740: Elevated permissions required', /Administrator permission/i],
    ['Error: 0x80070005 Access is denied', /Administrator permission/i],
    ['Error: 0x800f081f TrustedInstaller is busy', /currently updating|using these files/i],
    ['ETIMEDOUT after 300000ms', /took too long/i],
    ['ENOENT: no such file or directory', /already removed|skipped/i],
    ['Command failed: dism.exe /online /Cleanup-Image /AnalyzeComponentStore\n  at foo (x.js:1:2)', /Something went wrong/i],
    ['Could not read C:\\Users\\PrivateName\\AppData\\Local\\Temp\\file.tmp\n  at bar (y.js:5:9)', /your user folder/i]
  ];
  for (const [input, pattern] of cases) {
    const out = toPlainError(input);
    assert.match(out, pattern, `Unexpected plain error for "${input}": ${out}`);
    assert.doesNotMatch(out, /0x[0-9a-f]{6,8}/i);
    assert.doesNotMatch(out, /Command failed:/i);
    assert.doesNotMatch(out, /PrivateName/);
    assert.doesNotMatch(out, /\n\s+at /);
  }
});

test('plainLanguage: humanizeCleanerSummary cleanly separates exact freed, locked skips, and estimates', () => {
  assert.equal(
    humanizeCleanerSummary({ freedBytes: 1024 * 1024 * 512, deletedCount: 42, lockedCount: 3 }),
    'Freed 512.0 MB (42 items) · 3 files in use skipped'
  );
  assert.equal(
    humanizeCleanerSummary({ freedBytes: 0, deletedCount: 0, lockedCount: 1 }),
    'Nothing left to clean · 1 file in use skipped'
  );
  assert.equal(
    humanizeCleanerSummary({ freedBytes: 1024 * 1024 * 1024 * 2, isEstimate: true }),
    'Estimated space to free: about 2.00 GB'
  );
});

test('cleaner engine: parseDismError and getSystemTargets use plain English without CLI flags or raw codes', () => {
  const err740 = cleaner.parseDismError(new Error('Command failed: dism.exe'), 'Error: 740', '');
  assert.equal(err740.requiresAdmin, true);
  assert.doesNotMatch(err740.message, /\b740\b|DISM|WinSxS/i);

  const errBusy = cleaner.parseDismError(new Error('busy'), 'Error: 0x800f081f TrustedInstaller', '');
  assert.doesNotMatch(errBusy.message, /0x800f|CBS|TrustedInstaller|DISM|WinSxS/i);

  const errTimeout = cleaner.parseDismError({ killed: true, signal: 'SIGTERM' }, '', '');
  assert.equal(errTimeout.timedOut, true);
  assert.doesNotMatch(errTimeout.message, /DISM|WinSxS/i);

  const targets = cleaner.getSystemTargets();
  for (const t of targets) {
    assert.doesNotMatch(t.name, /DISM|WinSxS|\/ResetBase/i, `Target name still has jargon: ${t.name}`);
    assert.doesNotMatch(t.description, /\/StartComponentCleanup|\/ResetBase/i, `Target description still has CLI flags: ${t.description}`);
  }
});

test('Cleaner UI tabs contain zero raw CLI flags, Error 740, SQLite, or symlink/junction jargon in visible copy', () => {
  const forbidden = [
    /\/AnalyzeComponentStore/i,
    /\/Cleanup-Image/i,
    /\/Online/i,
    /\bError\s+740\b/i,
    /\bSQLite\b/i,
    /symlink\/junction/i
  ];
  for (const rel of [
    'src/tabs/CleanerHub.jsx',
    'src/tabs/GeneralCleanTab.jsx',
    'src/tabs/SystemCleanTab.jsx',
    'src/tabs/BrowserCleanTab.jsx'
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const re of forbidden) {
      assert.doesNotMatch(src, re, `${rel} should not expose jargon matching ${re}`);
    }
  }
});
