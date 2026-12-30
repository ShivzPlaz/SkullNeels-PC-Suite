const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('DiskVisualizerPanel uses binary base-1024 byte units matching Windows Explorer and drive dropdown', () => {
  const root = path.join(__dirname, '..');
  const panelSrc = fs.readFileSync(path.join(root, 'src', 'components', 'tools', 'DiskVisualizerPanel.jsx'), 'utf8');
  const shimSrc = fs.readFileSync(path.join(root, 'src', 'utils', 'webElectronShim.mjs'), 'utf8');

  // Must never revert to decimal 1e12/1e9/1e6/1e3 which inflates 1.04 TB -> 1.14 TB
  assert.equal(/1e12|1e9|1e6|1e3/.test(panelSrc), false, 'DiskVisualizerPanel must use 1024 binary units');
  assert.match(panelSrc, /1024 \*\* 4/);
  assert.match(panelSrc, /1024 \*\* 3/);

  // Drive options must format directly from freeBytes / free and totalBytes / total when present
  assert.match(panelSrc, /d\?\.freeBytes \?\? d\?\.free/);
  assert.match(panelSrc, /d\?\.totalBytes \?\? d\?\.total/);

  // Preview shim formatted strings must match base-1024 conversion of 2000e9 and 1140e9 bytes
  assert.match(shimSrc, /totalFormatted:\s*'1\.82 TB'/);
  assert.match(shimSrc, /freeFormatted:\s*'1\.04 TB'/);

  // DiskVisualizerPanel must read d?.root (field returned by optimizer.getDriveSpace())
  assert.match(panelSrc, /d\?\.root \|\| d\?\.mount/);
  assert.match(panelSrc, /d\?\.root \|\| d\?\.mount \|\| d\?\.drive/);
});

test('optimizer.getDriveSpace uses bavail ?? bfree and clamps free <= total', async () => {
  const optimizer = require('../electron/engines/optimizer');
  const drives = await optimizer.getDriveSpace();
  assert.equal(Array.isArray(drives), true);
  assert.equal(drives.length > 0, true);
  for (const d of drives) {
    assert.match(String(d.root), /^[A-Z]:\\$/);
    assert.equal(d.total > 0, true);
    assert.equal(d.free >= 0 && d.free <= d.total, true);
    assert.equal(d.used >= 0 && d.used <= d.total, true);
    assert.equal(d.used + d.free, d.total);
    assert.equal(d.usedPercent >= 0 && d.usedPercent <= 100, true);
  }
});

test('disk-health readVolumeStats rejects invalid bsize/blocks and clamps free <= total', () => {
  const root = path.join(__dirname, '..');
  const src = fs.readFileSync(path.join(root, 'electron', 'engines', 'disk-health.js'), 'utf8');
  assert.match(src, /if \(bsize <= 0 \|\| blocks <= 0\) return null;/);
  assert.match(src, /Math\.min\(totalBytes, Math\.max\(0, bavail \* bsize\)\)/);
});
