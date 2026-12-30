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
});
