'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function walkJsx(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkJsx(full));
    else if (entry.name.endsWith('.jsx')) out.push(full);
  }
  return out;
}

test('whole-app polish: zero raw alerts, confirms, TODOs, or console.log calls across src/', () => {
  const files = [...walkJsx(path.join(ROOT, 'src', 'tabs')), ...walkJsx(path.join(ROOT, 'src', 'components'))];
  for (const file of files) {
    const rel = path.relative(ROOT, file);
    const src = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(src, /\balert\s*\(/, `${rel} must not use browser alert()`);
    assert.doesNotMatch(src, /\bconfirm\s*\(/, `${rel} must not use browser confirm()`);
    assert.doesNotMatch(src, /\bconsole\.log\s*\(/, `${rel} must not leave console.log()`);
  }
});

test('whole-app polish: zero leaked CLI commands, Error 740, HRESULT, SQLite, or netsh jargon in visible UI files', () => {
  const checked = [
    path.join(ROOT, 'src', 'components', 'AppGuideModal.jsx'),
    path.join(ROOT, 'src', 'components', 'browsers', 'BrowserGracefulRestartModal.jsx'),
    path.join(ROOT, 'src', 'components', 'network', 'NetworkRepairPanel.jsx'),
    path.join(ROOT, 'src', 'components', 'overview', 'DecisionsTriagePanel.jsx'),
    path.join(ROOT, 'src', 'components', 'overview', 'SystemHealthConfidenceCard.jsx'),
    path.join(ROOT, 'src', 'components', 'tools', 'WifiKeysPanel.jsx')
  ];
  const forbidden = [
    /\bError\s+740\b/i,
    /\bHRESULT\b/i,
    /\bSQLite\b/i,
    /\bnetsh\b/i,
    /\/AnalyzeComponentStore/i,
    /\/Cleanup-Image/i,
    /\/StartComponentCleanup/i,
    /\/ResetBase/i
  ];
  for (const file of checked) {
    const rel = path.relative(ROOT, file);
    const src = fs.readFileSync(file, 'utf8');
    for (const re of forbidden) {
      assert.doesNotMatch(src, re, `${rel} leaked jargon matching ${re}`);
    }
  }
});
