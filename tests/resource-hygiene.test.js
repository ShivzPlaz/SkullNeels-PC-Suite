'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const trayMod = require(path.join(ROOT, 'electron', 'tray.js'));

test('resource hygiene: tray hibernation defaults ON to reclaim idle Chromium RAM', () => {
  assert.equal(trayMod.DEFAULT_SETTINGS.hibernateWindowInTray, true);
  const bad = trayMod.normalizeSettingsObject({ hibernateWindowInTray: 'not-a-bool' });
  assert.equal(bad.hibernateWindowInTray, true);
  const optOut = trayMod.normalizeSettingsObject({ hibernateWindowInTray: false });
  assert.equal(optOut.hibernateWindowInTray, false);
});

test('resource hygiene: ActionStage3D caps warm envCache to 1 theme and uses 20s idle GPU dispose', async () => {
  const reg = await import(pathToFileURL(path.join(ROOT, 'src', 'utils', 'actionStageRegistry.mjs')).href);
  assert.equal(reg.RENDERER_IDLE_DISPOSE_MS, 20000);

  const stage3dSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'ActionStage3D.jsx'), 'utf8');
  assert.match(stage3dSrc, /pool\.envCache\.delete\(prevThemeId\)/);
  assert.match(stage3dSrc, /prevEntry\?\.hdriTexture\?\.dispose\?\.\(\)/);
  assert.match(stage3dSrc, /prevEntry\?\.envTarget\?\.dispose\?\.\(\)/);
});

test('resource hygiene: every electron file using setInterval also clears intervals cleanly', () => {
  const dirs = [
    path.join(ROOT, 'electron'),
    path.join(ROOT, 'electron', 'engines')
  ];
  for (const dir of dirs) {
    for (const entry of fs.readdirSync(dir)) {
      if (!entry.endsWith('.js')) continue;
      const fullPath = path.join(dir, entry);
      const src = fs.readFileSync(fullPath, 'utf8');
      if (/\bsetInterval\s*\(/.test(src)) {
        assert.match(src, /\bclearInterval\s*\(/, `${entry} uses setInterval without clearInterval cleanup`);
      }
    }
  }
});
