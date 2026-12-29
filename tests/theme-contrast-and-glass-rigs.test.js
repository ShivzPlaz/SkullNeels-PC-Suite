'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const readText = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

function hexToRgb(hex) {
  const clean = String(hex || '').replace('#', '').trim();
  const full = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function parseAppThemes() {
  const src = readText('src/themes/themes.js');
  const themes = [];
  const blockRe = /\{\s*id:\s*'([^']+)'[\s\S]*?accentHex:\s*'([^']+)'[\s\S]*?btnText:\s*'([^']+)'/g;
  let match;
  while ((match = blockRe.exec(src)) !== null) {
    themes.push({ id: match[1], accentHex: match[2], btnText: match[3] });
  }
  return themes;
}

test('Theme Contrast Audit: all 18 APP_THEMES meet WCAG AA (>= 4.5:1) button label contrast', () => {
  const themes = parseAppThemes();
  assert.equal(themes.length, 18, 'Expected all 18 APP_THEMES entries');
  for (const theme of themes) {
    const ratio = contrastRatio(theme.accentHex, theme.btnText);
    assert.ok(
      ratio >= 4.5,
      `Theme "${theme.id}" button contrast (${theme.btnText} on ${theme.accentHex}) is ${ratio.toFixed(2)}:1 (< 4.5:1)`
    );
  }
});

test('3D Light & Glass Audit: ceramic, frosted glass, and symbiote profiles restrain glare and opacity', async () => {
  const { THEME_3D_PROFILES } = await import(pathToFileURL(path.join(ROOT, 'src/themes/theme3dProfiles.mjs')).href);

  for (const id of ['white-ruby', 'glass-clear-milk', 'glass-smoked-satin', 'glass-mica-milk']) {
    const p = THEME_3D_PROFILES[id];
    assert.ok(p, `Missing 3D profile: ${id}`);
    assert.ok(p.glassOpacity <= 0.24, `${id} glassOpacity too high (${p.glassOpacity})`);
    assert.ok(p.envIntensity <= 0.85, `${id} envIntensity too high (${p.envIntensity})`);
    assert.ok(p.exposure <= 1.08, `${id} exposure too high (${p.exposure})`);
    assert.notEqual(
      p.chassisColor.toLowerCase(),
      p.trimColor.toLowerCase(),
      `${id} must keep chassis/trim separation`
    );
  }

  const sym = THEME_3D_PROFILES['spiderman-symbiote'];
  assert.ok(sym.glassOpacity <= 0.22, 'spiderman-symbiote glassOpacity must stay restrained');
  assert.ok(sym.coreIntensity <= 2.1, 'spiderman-symbiote coreIntensity must avoid white clipping');
  assert.notEqual(sym.coreColor.toLowerCase(), '#ffffff', 'spiderman-symbiote coreColor should not clip pure #ffffff');
});

test('3D Glass Rigs Audit: all 7 mat.glass rigs set explicit renderOrder and thin optical plates', () => {
  const rigs = readText('src/utils/stage3d/actionRigs.mjs');

  for (const marker of [
    'appCage.renderOrder = 6;',
    'capGlass.renderOrder = 6;',
    'glassPane.renderOrder = 6;',
    'glassCover.renderOrder = 6;',
    'globe.renderOrder = 5;',
    'snapshotPlate.renderOrder = 6;',
    'cylinder.renderOrder = 6;'
  ]) {
    assert.ok(rigs.includes(marker), `Missing glass renderOrder guard: ${marker}`);
  }

  assert.match(rigs, /capGlass\s*=\s*new Mesh\(new RoundedBoxGeometry\(0\.52,\s*0\.52,\s*0\.010,/);
  assert.match(rigs, /glassPane\s*=\s*new Mesh\(new RoundedBoxGeometry\(1\.78,\s*0\.94,\s*0\.010,/);
  assert.match(rigs, /glassCover\s*=\s*new Mesh\(new CylinderGeometry\(0\.86,\s*0\.86,\s*0\.008,\s*64\)/);
  assert.match(rigs, /snapshotPlate\s*=\s*new Mesh\(new CylinderGeometry\(0\.58,\s*0\.58,\s*0\.012,\s*64\)/);
});

test('Speedtest, Telemetry & Gauge Polish: Abort button contrast, tooltips, and smooth cubic-bezier motion', () => {
  const speedtest = readText('src/tabs/SpeedtestTab.jsx');
  assert.match(speedtest, /key="go-btn"/);
  assert.match(speedtest, /key="abort-btn"/);
  assert.match(speedtest, /bg-rose-600 hover:bg-rose-500 border border-rose-400\/75 text-white/);
  assert.match(speedtest, /sn-grid-line-pulse sn-grid-line-pulse--1/);
  assert.match(speedtest, /cubic-bezier\(0\.22, 1, 0\.36, 1\)/);
  assert.match(speedtest, /aria-label="Download speed explanation"/);
  assert.match(speedtest, /aria-label="Upload speed explanation"/);
  assert.match(speedtest, /aria-label="Idle ping and jitter explanation"/);
  assert.match(speedtest, /aria-label="Bufferbloat and loaded ping explanation"/);
  assert.match(speedtest, /aria-label="Throughput stability trace explanation"/);
  assert.doesNotMatch(speedtest, /text-slate-600">\s*Click GO/);

  const trends = readText('src/components/gaming/LiveTelemetryTrendCharts.jsx');
  for (const label of ['Frame Pacing', 'GPU VRAM', 'GPU Temp', 'CPU Temp']) {
    assert.match(trends, new RegExp(`label="${label}"[\\s\\S]*?hint="`), `Missing plain-language hint for ${label}`);
  }

  const gauge = readText('src/components/ChronoGaugeCard.jsx');
  assert.match(gauge, /stroke-dashoffset 520ms cubic-bezier\(0\.22, 1, 0\.36, 1\)/);
});
