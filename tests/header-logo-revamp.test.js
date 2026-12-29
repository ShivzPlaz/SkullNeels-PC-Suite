'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const readText = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

async function loadHelper() {
  return import(pathToFileURL(path.join(ROOT, 'src/utils/headerLogoState.mjs')).href);
}

test('Header Logo State: health ring classifies pending, normal, moderate, and high load from real sysStats', async () => {
  const { resolveLogoHealthState } = await loadHelper();

  const pending = resolveLogoHealthState(null, false);
  assert.equal(pending.level, 'pending');
  assert.equal(pending.percent, null);

  const normal = resolveLogoHealthState({ memUsagePercent: 44 }, false);
  assert.equal(normal.level, 'normal');
  assert.equal(normal.percent, 44);
  assert.match(normal.detail, /44%/);

  const moderate = resolveLogoHealthState({ memUsagePercent: 72 }, true);
  assert.equal(moderate.level, 'moderate');
  assert.equal(moderate.percent, 72);

  const high = resolveLogoHealthState({ memUsagePercent: 91 }, false);
  assert.equal(high.level, 'high');
  assert.equal(high.percent, 91);
});

test('Header Logo State: all 18 themes map to crisp machined outer rim silhouettes and motion modes', async () => {
  const { ALL_LOGO_THEME_IDS, resolveLogoRimVariant, resolveLogoRimMotion } = await loadHelper();
  assert.equal(ALL_LOGO_THEME_IDS.length, 18, 'Expected all 18 themes mapped');

  const variants = new Set(ALL_LOGO_THEME_IDS.map((id) => resolveLogoRimVariant(id)));
  assert.equal(variants.size, 6, 'Expected 6 distinct rim silhouette families');

  const themesSrc = readText('src/themes/themes.js');
  const themeIds = [...themesSrc.matchAll(/\{\s*id:\s*'([^']+)'/g)].map((m) => m[1]);
  assert.equal(themeIds.length, 18);
  for (const id of themeIds) {
    assert.ok(ALL_LOGO_THEME_IDS.includes(id), `Theme "${id}" missing from RIM_VARIANT_MAP`);
  }

  assert.equal(resolveLogoRimMotion('diamond-facet'), 'breathe');
  assert.equal(resolveLogoRimMotion('armored-hex'), 'breathe');
  assert.equal(resolveLogoRimMotion('aero-notch'), 'orbit');
  assert.equal(resolveLogoRimMotion('arc-reticle'), 'orbit');
});

test('Header Logo Clarity Wiring: zero fake eye overlays, separated animated outer rings, rim-only catchlight, and 46px crest', () => {
  const logo = readText('src/components/HeaderLogo3D.jsx');
  assert.match(logo, /<button[\s\S]*data-testid="header-logo-3d"/, 'HeaderLogo3D must render an accessible native button');
  assert.doesNotMatch(logo, /sn-hlogo-eye/, 'All fake eye glow overlays must be removed so painted skull eyes stay sharp');
  assert.doesNotMatch(logo, /resolveOcularStyle/, 'Unused ocular glow helper must not be referenced');
  assert.match(logo, /-inset-\[7px\]/, 'Animated outer rings must sit cleanly outside the medallion with a breathing gap');
  assert.match(logo, /sn-hlogo-rim-orbit/);
  assert.match(logo, /sn-hlogo-rim-breathe/);
  assert.match(logo, /sn-hlogo-health-arc/);
  assert.match(logo, /sn-hlogo-click-ripple/);

  const header = readText('src/components/Header.jsx');
  assert.match(header, /h-16 sn-app-header/, 'Header must be tall enough (64px) so separated outer rings never clip at viewport top/bottom');
  assert.match(header, /<HeaderLogo3D size=\{46\} sysStats=\{sysStats\} \/>/);
  assert.match(header, /data-testid="header-version-trigger"/);
  assert.match(header, /data-testid="header-version-popover"/);
  assert.match(header, /data-testid="header-check-updates-btn"/);
  assert.doesNotMatch(header, /text-\[#ff6e26\]/, 'Hardcoded orange version badge text should be replaced with theme accent');

  const css = readText('src/index.css');
  assert.match(css, /mask-image:\s*radial-gradient\(circle,\s*transparent 69%/, 'Catchlight must be masked strictly to outer bezel rim');
  assert.doesNotMatch(css, /@keyframes snHlogoEyePulse/);
  assert.doesNotMatch(css, /@keyframes snHlogoEyeFlare/);
  assert.match(css, /@keyframes snHlogoRimBreathe/);
  assert.match(css, /@keyframes snHlogoClickRipple/);
});
