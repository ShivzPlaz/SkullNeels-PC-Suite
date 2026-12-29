'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const deck = require('../electron/hud-telemetry-deck');
const hudLayout = require('../electron/hud-layout');

test('HUD FG accuracy: fixed integer badges (2x-6x) and non-integer Dynamic ratios (~3.3x)', () => {
  const fixed6x = deck.resolveFrameGenInfo({ fps: 180, renderedFps: 30, frameGenActive: true });
  assert.equal(fixed6x.badgeText, 'FG 6x');
  assert.equal(fixed6x.multiplier, 6);
  assert.equal(fixed6x.isDynamic, false);

  const dynamic33 = deck.resolveFrameGenInfo({ fps: 200, renderedFps: 60, frameGenActive: true });
  assert.equal(dynamic33.badgeText, 'FG ~3.3x');
  assert.equal(dynamic33.multiplier, null);
  assert.equal(dynamic33.isDynamic, true);

  const native1x = deck.resolveFrameGenInfo({ fps: 144, renderedFps: 144, frameGenActive: false });
  assert.equal(native1x.isFrameGenActive, false);
  assert.equal(native1x.badgeText, '');
});

test('HUD graph & contrast: P95 ceiling, spike counter, universal text outline, and 0%-100% opacity presets', () => {
  const renderer = fs.readFileSync(path.join(ROOT, 'electron', 'overlay-renderer.js'), 'utf8');
  assert.match(renderer, /p95Idx/);
  assert.match(renderer, /function countFrameSpikes/);
  assert.match(renderer, /median \* 1\.75/);

  const html = fs.readFileSync(path.join(ROOT, 'electron', 'overlay.html'), 'utf8');
  assert.match(html, /paint-order:\s*stroke fill/);
  assert.match(html, /-webkit-text-stroke:/);

  assert.equal(hudLayout.MIN_HUD_OPACITY, 0.0);
  assert.equal(hudLayout.normalizeHudOpacity(0), 0.0);
  assert.equal(hudLayout.normalizeHudOpacity(0.65), 0.65);
  assert.equal(hudLayout.normalizeHudOpacity(0.95), 0.95);

  const gallery = fs.readFileSync(path.join(ROOT, 'src', 'components', 'gaming', 'HudStyleGallery.jsx'), 'utf8');
  assert.match(gallery, /Clear 0%/);
  assert.match(gallery, /Smoked 65%/);
  assert.match(gallery, /Solid 95%/);
  assert.match(gallery, /min="0"/);
});
