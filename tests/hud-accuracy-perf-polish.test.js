'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('HUD polish: Detailed mode labels clearly distinguish whole-PC totals and enforce tabular-nums', () => {
  const html = fs.readFileSync(path.join(ROOT, 'electron', 'overlay.html'), 'utf8');
  assert.match(html, /font-variant-numeric:\s*tabular-nums/);
  assert.match(html, /<span class="det-bar-lbl">PC CPU<\/span>/);
  assert.match(html, /<span class="det-bar-lbl">SYS RAM<\/span>/);
  assert.match(html, /<span class="det-kv-lbl">TOTAL VRAM<\/span>/);
});

test('HUD polish: overlay-renderer tracks timestamped 60s peak frame time and stops hidden sparkline rAF loops', () => {
  const src = fs.readFileSync(path.join(ROOT, 'electron', 'overlay-renderer.js'), 'utf8');
  assert.match(src, /var MAX_60S_WINDOW_MS = 60000;/);
  assert.match(src, /_ftTimedSamples\.push\(\{ ts: sampleTs, ms: clampedFt \}\);/);
  assert.match(src, /_ftTimedSamples\.length = 0;/);
  assert.match(src, /activeMoving = false;/);
});
