'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const readText = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

async function loadCatalog() {
  return import(pathToFileURL(path.join(ROOT, 'src/utils/appGuideCatalog.mjs')).href);
}

test('App Guide Catalog: 5 curated mini-tours, safety metadata, and track resolution', async () => {
  const catalog = await loadCatalog();
  assert.equal(catalog.GUIDE_MINI_TOURS.length, 5, 'Expected 5 curated goal mini-tours');
  const guide = readText('src/components/AppGuideModal.jsx');
  const stepIds = [...guide.matchAll(/^\s{4}id:\s*'([^']+)'/gm)].map((m) => m[1]);
  const stepObjs = stepIds.map((id) => ({ id, title: id, group: 'test', summary: 'plain', proDetails: 'pro' }));

  for (const tour of catalog.GUIDE_MINI_TOURS) {
    assert.ok(tour.stepIds.length >= 3, `Mini-tour "${tour.id}" should have >= 3 steps`);
    for (const sid of tour.stepIds) {
      assert.ok(stepIds.includes(sid), `Mini-tour "${tour.id}" references unknown step "${sid}"`);
    }
    const resolved = catalog.resolveTrackSteps(stepObjs, tour.id);
    assert.deepEqual(resolved.map((s) => s.id), tour.stepIds);
  }

  assert.equal(catalog.resolveTrackSteps(stepObjs, 'full').length, stepObjs.length);
  assert.equal(catalog.resolveTrackSteps(stepObjs, 'nonexistent').length, stepObjs.length);

  for (const key of ['read-only', 'reversible', 'guided']) {
    assert.ok(catalog.GUIDE_SAFETY_META[key]?.label, `Missing safety label for ${key}`);
    assert.ok(catalog.GUIDE_SAFETY_META[key]?.detail, `Missing safety detail for ${key}`);
  }
});

test('App Guide Catalog: progress sanitization and search across proDetails and safetyNote', async () => {
  const catalog = await loadCatalog();
  const validSteps = ['welcome', 'overview', 'cleaner', 'security'];
  const validTracks = ['full', 'disk', 'gaming'];

  const sanitized = catalog.sanitizeGuideProgress(
    {
      activeTrack: 'stale-track',
      lastStepId: 'deleted-step',
      visited: ['welcome', 'deleted-step', 'cleaner', 'cleaner'],
      completedTracks: ['disk', 'unknown-track', 'disk']
    },
    validSteps,
    validTracks
  );
  assert.equal(sanitized.activeTrack, 'full');
  assert.equal(sanitized.lastStepId, 'welcome');
  assert.deepEqual(sanitized.visited, ['welcome', 'cleaner']);
  assert.deepEqual(sanitized.completedTracks, ['disk']);

  const steps = [
    { id: 'cleaner', title: 'System Cleanup', summary: 'Temp files', proDetails: 'WinSxS DISM', safetyNote: 'Preview first', tools: [{ label: 'Quick & Temp' }] },
    { id: 'speedtest', title: 'Speedtest', summary: 'Bandwidth', proDetails: 'Bufferbloat', safetyNote: 'Read-only line test', tools: [] }
  ];
  assert.deepEqual(catalog.filterGuideSteps(steps, 'winsxs').map((s) => s.id), ['cleaner']);
  assert.deepEqual(catalog.filterGuideSteps(steps, 'bufferbloat').map((s) => s.id), ['speedtest']);
  assert.deepEqual(catalog.filterGuideSteps(steps, 'read-only').map((s) => s.id), ['speedtest']);
});

test('App Guide Geometry: click-through veil panes leave exact unobstructed spotlight hole', async () => {
  const catalog = await loadCatalog();
  const vp = { width: 1280, height: 720 };
  const spot = catalog.computeSpotlightRect({ left: 300, top: 200, right: 460, bottom: 250, width: 160, height: 50 }, vp, 4, 12);
  assert.equal(spot.left, 296);
  assert.equal(spot.top, 196);
  assert.equal(spot.right, 464);
  assert.equal(spot.bottom, 254);

  const panes = catalog.computeVeilPanes(spot, vp);
  assert.equal(panes.length, 4, 'Expected 4 surrounding veil panes');

  // Verify the center of the spotlight is NOT covered by any blocking veil pane
  const cx = (spot.left + spot.right) / 2;
  const cy = (spot.top + spot.bottom) / 2;
  for (const p of panes) {
    const coversCenter = cx > p.left && cx < p.left + p.width && cy > p.top && cy < p.top + p.height;
    assert.equal(coversCenter, false, `Veil pane "${p.id}" must not cover spotlight center`);
  }

  // Verify edge clamping stays inside viewport
  const edge = catalog.computeSpotlightRect({ left: -20, top: -10, right: 80, bottom: 40, width: 100, height: 50 }, vp, 4, 12);
  assert.ok(edge.left >= 2 && edge.top >= 2);
});

test('App Guide Placement: non-overlapping auto placement and narrow mobile bottom dock', async () => {
  const catalog = await loadCatalog();
  const vp = { width: 1440, height: 900 };
  const target = { left: 980, top: 120, right: 1180, bottom: 160, width: 200, height: 40 };
  const layout = catalog.computeAnchoredLayout(target, { width: 400, height: 320 }, 'auto', vp);
  assert.equal(layout.arrowSide, 'top');
  assert.ok(layout.top >= target.bottom + 14, 'Auto placement below button must not overlap target');

  const bottomTarget = { left: 980, top: 760, right: 1180, bottom: 810, width: 200, height: 50 };
  const leftLayout = catalog.computeAnchoredLayout(bottomTarget, { width: 400, height: 340 }, 'auto', vp);
  assert.equal(leftLayout.arrowSide, 'right');
  assert.ok(leftLayout.left + leftLayout.width <= bottomTarget.left - 14, 'Auto placement left of target must not overlap');

  const mobile = catalog.computeAnchoredLayout(target, { width: 400, height: 300 }, 'auto', { width: 390, height: 844 });
  assert.equal(mobile.arrowSide, 'none');
  assert.ok(mobile.width <= 390 - 28);
  assert.ok(mobile.top + 300 <= 844);
});

test('AppGuideModal Upgrade Wiring: theme-matched glass, click-through veil, pro details, recap, and reduced motion', () => {
  const guide = readText('src/components/AppGuideModal.jsx');
  assert.match(guide, /data-testid="guide-veil-panes"/, 'Must render 4-pane click-through veil');
  assert.match(guide, /var\(--surface-popover/, 'Must use theme-matched --surface-popover glass token');
  assert.match(guide, /var\(--surface-backdrop/, 'Must use theme-matched --surface-backdrop blur token');
  assert.match(guide, /AppGuidePreview/, 'Must render inline SVG preview vignettes');
  assert.match(guide, /data-testid="guide-pro-details-toggle"/, 'Must provide expandable Technical details toggle');
  assert.match(guide, /data-testid="guide-recap"/, 'Must render Completion Recap screen');
  assert.match(guide, /prefers-reduced-motion: reduce/, 'Must respect prefers-reduced-motion');
  assert.match(guide, /inPageSelector/, 'Must declare in-page spotlight selectors');

  const preview = readText('src/components/AppGuidePreview.jsx');
  assert.match(preview, /var\(--th-accent\)/, 'Previews must adapt dynamically to theme accent');
  assert.match(preview, /var\(--th-secondary/, 'Previews must adapt dynamically to theme secondary');

  // Verify live data-tour-action hooks exist in real tab actions
  assert.match(readText('src/tabs/GeneralCleanTab.jsx'), /data-tour-action="cleaner-analyze"/);
  assert.match(readText('src/tabs/SmartHealthTab.jsx'), /data-tour-action="smart-rescan"/);
  assert.match(readText('src/tabs/OptimisationTab.jsx'), /data-tour-action="optimizer-refresh"/);
  assert.match(readText('src/tabs/SpeedtestTab.jsx'), /data-tour-action="speedtest-go"/);
  assert.match(readText('src/tabs/NetworkTroubleshootTab.jsx'), /data-tour-action="network-refresh"/);
  assert.match(readText('src/tabs/CheckpointsTab.jsx'), /data-tour-action="security-checkpoint"/);

  // Verify GPU-composited scaleX progress bar
  assert.match(guide, /transform:\s*`scaleX\(/, 'Guide progress bar must use GPU scaleX transform');
  assert.doesNotMatch(guide, /width:\s*`\$\{progressPct\}%`/, 'Guide progress bar must not animate layout width');
});

test('AppGuideModal: every inPageSelector matches a real DOM attribute in src/ outside AppGuideModal', () => {
  const guide = readText('src/components/AppGuideModal.jsx');
  const selectors = [...guide.matchAll(/inPageSelector:\s*'([^']+)'/g)].map((m) => m[1]);
  assert.ok(selectors.length >= 12, `Expected >= 12 inPageSelector entries, found ${selectors.length}`);

  const srcFiles = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(jsx|js|mjs)$/.test(entry.name) && entry.name !== 'AppGuideModal.jsx') {
        srcFiles.push(fs.readFileSync(full, 'utf8'));
      }
    }
  }
  walk(path.join(ROOT, 'src'));
  const corpus = srcFiles.join('\n');

  for (const sel of selectors) {
    const attrMatch = sel.match(/^\[([a-z-]+)="([^"]+)"\]$/);
    assert.ok(attrMatch, `Unsupported selector format "${sel}"`);
    const [, attr, value] = attrMatch;
    if (attr === 'aria-label') {
      // Match either literal aria-label="value" or SubTabBar ariaLabel="value" or title: 'value'
      const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const found = new RegExp(`(aria-label|ariaLabel)=["']${escaped}["']|title:\\s*['"]${escaped}['"]`).test(corpus);
      assert.ok(found, `Broken AppGuide inPageSelector: ${sel} (not found in src/ outside AppGuideModal)`);
    } else {
      const needle = `${attr}="${value}"`;
      assert.ok(corpus.includes(needle), `Broken AppGuide inPageSelector: ${sel} (missing ${needle})`);
    }
  }
});

test('App Guide Catalog & Steps: documents Ctrl+1–9, 4 Recovery views, VPNs, and HUD upgrades', async () => {
  const catalog = await loadCatalog();
  const labels = catalog.GUIDE_SHORTCUTS.map((s) => s.keys.join('+'));
  assert.ok(labels.includes('Ctrl+K'), 'GUIDE_SHORTCUTS must include Ctrl+K');
  assert.ok(labels.includes('Ctrl+1–9'), 'GUIDE_SHORTCUTS must include Ctrl+1–9');
  assert.ok(labels.includes('Alt+Shift+P'), 'GUIDE_SHORTCUTS must include Alt+Shift+P');

  const guide = readText('src/components/AppGuideModal.jsx');
  assert.match(guide, /Action Timeline/, 'security step must document Action Timeline');
  assert.match(guide, /Suite Profile Backup/, 'security step must document Suite Profile Backup');
  assert.match(guide, /Clear\/Smoked\/Solid/, 'gaming step must document HUD opacity presets');
  assert.match(guide, /Dynamic ~X\.Xx FG/, 'gaming step must document Dynamic FG badge');
  assert.match(guide, /VPN directory/, 'appstore step must document VPN directory');
});
