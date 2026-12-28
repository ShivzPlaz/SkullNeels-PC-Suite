'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const sharp = require('sharp');

const ROOT = path.resolve(__dirname, '..');
const browserMemory = require(path.join(ROOT, 'electron', 'engines', 'browser-memory.js'));
const ipcValidator = require(path.join(ROOT, 'electron', 'ipc-validator.js'));

async function loadMjs(relPath) {
  return import(pathToFileURL(path.join(ROOT, relPath)).href);
}

test('normalizeSelectedBrowserIds enforces strict allowlist, lowercase, and deduplication', () => {
  assert.deepEqual(
    browserMemory.normalizeSelectedBrowserIds(['Chrome', 'EDGE', 'chrome', 'malware', '../bad', '  brave  ']),
    ['chrome', 'edge', 'brave']
  );
  assert.deepEqual(browserMemory.normalizeSelectedBrowserIds(null), []);
  assert.deepEqual(browserMemory.normalizeSelectedBrowserIds([]), []);
});

test('normalizeTrimOptions applies safe defaults and clamps threshold bounds', () => {
  assert.deepEqual(browserMemory.normalizeTrimOptions(), {
    protectForeground: true,
    minWorkingSetMb: 0
  });
  assert.deepEqual(browserMemory.normalizeTrimOptions({ protectForeground: false, minWorkingSetMb: 99999 }), {
    protectForeground: false,
    minWorkingSetMb: 4096
  });
  assert.deepEqual(browserMemory.normalizeTrimOptions({ minWorkingSetMb: -50 }), {
    protectForeground: true,
    minWorkingSetMb: 0
  });
});

test('filterEligibleProcesses protects OS, self, anti-cheat, foreground window, and honors minWorkingSetMb', () => {
  const mb = 1024 * 1024;
  const procs = [
    { pid: 4, name: 'System', path: '', ws: 500 * mb },
    { pid: 900, name: 'chrome', path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ws: 500 * mb },
    { pid: 1001, name: 'chrome', path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ws: 320 * mb },
    { pid: 1002, name: 'chrome', path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ws: 40 * mb },
    { pid: 1003, name: 'chrome', path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ws: 210 * mb },
    { pid: 1004, name: 'vgc', path: 'C:\\Program Files\\Riot Vanguard\\vgc.exe', ws: 200 * mb },
    { pid: 1005, name: 'chrome', path: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\chrome.exe', ws: 200 * mb }
  ];

  const guarded = browserMemory.filterEligibleProcesses(procs, {
    protectForeground: true,
    foregroundPid: 1001,
    selfPid: 900,
    minWorkingSetMb: 100
  });
  assert.deepEqual(guarded.eligible.map((p) => p.pid), [1003]);
  assert.equal(guarded.foregroundSkippedCount, 1);
  assert.equal(guarded.skipped.find((s) => s.pid === 1001)?.reason, 'foreground_active');
  assert.equal(guarded.skipped.find((s) => s.pid === 1002)?.reason, 'below_threshold');
  assert.equal(guarded.skipped.find((s) => s.pid === 1004)?.reason, 'protected_guard');
  assert.equal(guarded.skipped.find((s) => s.pid === 1005)?.reason, 'protected_guard');

  const unguarded = browserMemory.filterEligibleProcesses(procs, {
    protectForeground: false,
    foregroundPid: 1001,
    selfPid: 900,
    minWorkingSetMb: 0
  });
  assert.deepEqual(unguarded.eligible.map((p) => p.pid), [1001, 1002, 1003]);
  assert.equal(unguarded.foregroundSkippedCount, 0);
});

test('buildBrowserMemoryTrimScript uses least-privilege 2-step handles, anti-cheat guard, and stdin-safe Base64 C# loading', () => {
  const script = browserMemory.buildBrowserMemoryTrimScript([1234, 4, -5, 5678], {
    protectForeground: true,
    selfPid: 42
  });
  assert.doesNotMatch(script, /@'|'@/, 'must not use fragile PowerShell here-strings');
  const b64Match = script.match(/FromBase64String\('([A-Za-z0-9+/=]+)'\)/);
  assert.ok(b64Match, 'must embed C# Add-Type source as Base64');
  const csSource = Buffer.from(b64Match[1], 'base64').toString('utf8');
  assert.match(csSource, /PROCESS_SET_QUOTA\s*=\s*0x0100/);
  assert.match(csSource, /PROCESS_QUERY_LIMITED_INFORMATION\s*=\s*0x1000/);
  assert.match(csSource, /OpenProcess\(PROCESS_QUERY_LIMITED_INFORMATION,/);
  assert.match(csSource, /OpenProcess\(PROCESS_SET_QUOTA,/);
  assert.doesNotMatch(csSource, /PROCESS_ALL_ACCESS|PROCESS_VM_READ|PROCESS_VM_WRITE|PROCESS_VM_OPERATION/);
  assert.doesNotMatch(csSource, /PROCESS_SET_QUOTA\s*\|\s*PROCESS_QUERY_LIMITED_INFORMATION/);
  assert.match(script, /\$targetPids = @\(1234,5678\)/);
  assert.match(script, /allowedExePat/);
  assert.match(script, /\$acProcPat/);
  assert.match(script, /\$acPathPat/);
  assert.match(script, /\r\n/, 'must use CRLF line endings for Windows PowerShell stdin');
});

test('freeSelectedBrowserMemory computes exact per-browser reclaim telemetry, splits Opera GX, and handles closed/unsupported safely', async () => {
  const mb = 1024 * 1024;
  // Empty selection fails cleanly
  const emptyRes = await browserMemory.freeSelectedBrowserMemory(['not_a_browser']);
  assert.equal(emptyRes.ok, false);

  // Non-Windows without injected runner reports unsupported cleanly
  const nonWinRes = await browserMemory.freeSelectedBrowserMemory(['chrome'], { platform: 'linux' });
  assert.equal(nonWinRes.ok, false);
  assert.equal(nonWinRes.unsupported, true);

  // Full end-to-end simulation with Chrome (1 fg skipped + 1 trimmed), Opera GX (path-disambiguated), and Firefox (closed)
  let queryCall = 0;
  const beforeMap = new Map([
    ['chrome.exe', [
      { pid: 2001, name: 'chrome', ws: 400 * mb, path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' },
      { pid: 2002, name: 'chrome', ws: 600 * mb, path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' }
    ]],
    ['opera.exe', [
      { pid: 3001, name: 'opera', ws: 500 * mb, path: 'C:\\Users\\Test\\AppData\\Local\\Programs\\Opera GX\\opera.exe' },
      { pid: 3002, name: 'opera', ws: 200 * mb, path: 'C:\\Users\\Test\\AppData\\Local\\Programs\\Opera\\opera.exe' }
    ]]
  ]);
  const afterMap = new Map([
    ['chrome.exe', [
      { pid: 2001, name: 'chrome', ws: 400 * mb, path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' },
      { pid: 2002, name: 'chrome', ws: 250 * mb, path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' }
    ]],
    ['opera.exe', [
      { pid: 3001, name: 'opera', ws: 200 * mb, path: 'C:\\Users\\Test\\AppData\\Local\\Programs\\Opera GX\\opera.exe' },
      { pid: 3002, name: 'opera', ws: 200 * mb, path: 'C:\\Users\\Test\\AppData\\Local\\Programs\\Opera\\opera.exe' }
    ]]
  ]);

  let trimmedPidsSent = null;
  let tick = 1000;
  const res = await browserMemory.freeSelectedBrowserMemory(['chrome', 'operagx', 'firefox'], {
    platform: 'win32',
    protectForeground: true,
    minWorkingSetMb: 0,
    selfPid: 99,
    nowFn: () => {
      const v = tick;
      tick += 125;
      return v;
    },
    resolveBrowsersFn: () => [
      { id: 'chrome', name: 'Google Chrome', processName: 'chrome.exe' },
      { id: 'operagx', name: 'Opera GX', processName: 'opera.exe' },
      { id: 'firefox', name: 'Mozilla Firefox', processName: 'firefox.exe' }
    ],
    getForegroundPidFn: async () => 2001,
    queryProcessesFn: async () => {
      queryCall += 1;
      return queryCall === 1 ? beforeMap : afterMap;
    },
    trimPidsFn: async (pids) => {
      trimmedPidsSent = pids;
      return { foregroundPid: 2001, trimmedPids: pids, skipped: [] };
    }
  });

  assert.equal(res.ok, true);
  // PID 2001 (foreground) and 3002 (standard Opera) must NOT be sent
  assert.deepEqual(trimmedPidsSent, [2002, 3001]);
  assert.equal(res.totalBeforeMb, 1500);
  assert.equal(res.totalAfterMb, 850);
  assert.equal(res.totalFreedMb, 650);
  assert.equal(res.reclaimPct, 43);
  assert.equal(res.trimmedProcessCount, 2);
  assert.equal(res.skippedProcessCount, 1);
  assert.equal(res.foregroundSkippedCount, 1);
  assert.equal(res.durationMs, 125);

  const chromeEntry = res.perBrowser.find((b) => b.browserId === 'chrome');
  assert.equal(chromeEntry.status, 'trimmed');
  assert.equal(chromeEntry.freedMb, 350);
  const gxEntry = res.perBrowser.find((b) => b.browserId === 'operagx');
  assert.equal(gxEntry.status, 'trimmed');
  assert.equal(gxEntry.beforeMb, 500);
  assert.equal(gxEntry.freedMb, 300);
  const ffEntry = res.perBrowser.find((b) => b.browserId === 'firefox');
  assert.equal(ffEntry.status, 'closed');
});

test('IPC validator, preload, routes, shim, and view-model stay in strict parity for browsers:freeMemory', async () => {
  assert.equal(ipcValidator.validateChannelArgs('browsers:freeMemory', [['chrome', 'edge'], { protectForeground: true, minWorkingSetMb: 100 }]).valid, true);
  assert.equal(ipcValidator.validateChannelArgs('browsers:freeMemory', [['chrome', 'chrome']]).valid, true);
  assert.equal(ipcValidator.validateChannelArgs('browsers:freeMemory', [[]]).valid, false);
  assert.equal(ipcValidator.validateChannelArgs('browsers:freeMemory', [['bad_browser']]).valid, false);
  assert.equal(ipcValidator.validateChannelArgs('browsers:freeMemory', [['chrome'], { minWorkingSetMb: 9000 }]).valid, false);
  assert.equal(ipcValidator.validateChannelArgs('browsers:freeMemory', [['chrome'], { protectForeground: 'yes' }]).valid, false);

  const preloadSrc = fs.readFileSync(path.join(ROOT, 'electron', 'preload.js'), 'utf8');
  const routesSrc = fs.readFileSync(path.join(ROOT, 'electron', 'ipc-extended-routes.js'), 'utf8');
  const shimSrc = fs.readFileSync(path.join(ROOT, 'src', 'utils', 'webElectronShim.mjs'), 'utf8');
  const tabSrc = fs.readFileSync(path.join(ROOT, 'src', 'tabs', 'BrowsersTab.jsx'), 'utf8');
  assert.match(preloadSrc, /freeBrowserMemory:.*ipcRenderer\.invoke\('browsers:freeMemory'/);
  assert.match(routesSrc, /ipcMain\.handle\('browsers:freeMemory',\s*ipcValidator\.guard\('browsers:freeMemory'/);
  assert.match(shimSrc, /freeBrowserMemory:\s*async/);
  assert.match(tabSrc, /BrowserMemoryManagerPanel/);

  const vm = await loadMjs('src/utils/browserViewModel.mjs');
  const sample = [
    { id: 'chrome', isRunning: true, metrics: { ramMb: 2048, processCount: 12 } },
    { id: 'edge', isRunning: true, metrics: { ramMb: 512, processCount: 6 } },
    { id: 'brave', isRunning: false, metrics: { ramMb: 0, processCount: 0 } }
  ];
  assert.deepEqual(vm.getDefaultMemoryTargetIds(sample), ['chrome', 'edge']);
  assert.deepEqual(vm.computeBrowserSelectionTotals(sample, ['chrome', 'brave']), {
    selectedCount: 2,
    runningSelectedCount: 1,
    selectedRamMb: 2048,
    selectedProcesses: 12
  });
  assert.match(vm.formatMemoryTrimSummary({ ok: true, totalFreedMb: 1024, reclaimPct: 50, trimmedProcessCount: 8, foregroundSkippedCount: 1 }), /Freed 1\.00 GB \(50%\) across 8 browser processes · 1 active window skipped/);
});

test('browser-memory surfaces structured redacted diagnostics when trimming fails', async () => {
  const res = await browserMemory.freeSelectedBrowserMemory(['chrome'], {
    platform: 'win32',
    resolveBrowsersFn: () => [{ id: 'chrome', name: 'Google Chrome', processName: 'chrome' }],
    queryProcessesFn: async () => new Map([['chrome', [{ pid: 4001, name: 'chrome.exe', path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ws: 300 * 1024 * 1024 }]]]),
    getForegroundPidFn: async () => 0,
    trimPidsFn: async () => {
      throw new Error('Access is denied for C:\\Users\\TestUser\\AppData\\Local\\Temp\\helper');
    }
  });
  assert.equal(res.ok, false);
  assert.ok(res.diagnostic && typeof res.diagnostic === 'object');
  assert.equal(res.diagnostic.category, 'access_denied');
  assert.ok(!res.diagnostic.detail.includes('TestUser'), 'User profile path must be redacted in diagnostics');
  assert.match(res.diagnostic.detail, /%USERPROFILE%/);

  const panelSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'browsers', 'BrowserMemoryManagerPanel.jsx'), 'utf8');
  assert.match(panelSrc, /browser-trim-diagnostic/);
  assert.match(panelSrc, /lastResult\.diagnostic\.hint/);
});

test('all 11 revamped theme collector plates and emission masks are valid AVIFs with no stray temp JPGs', async () => {
  const imgDir = path.join(ROOT, 'src', 'assets', 'images');
  const emitDir = path.join(imgDir, 'emit');
  const pairs = [
    ['theme_art_forged_carbon_1797248475488.avif', 'emit_forged_carbon.avif'],
    ['theme_art_white_ruby_1797251724839.avif', 'emit_white_ruby.avif'],
    ['preview_theme_goldbronze_static_1797245635412.avif', 'emit_gold_bronze.avif'],
    ['theme_art_spiderman_symbiote_1797248477696.avif', 'emit_spiderman_symbiote.avif'],
    ['preview_theme_spiderverse_animated_1797245633410.avif', 'emit_spiderverse.avif'],
    ['preview_theme_ironman_static_1797245632098.avif', 'emit_ironman_mark85.avif'],
    ['theme_art_ironman_jarvis_1797251722172.avif', 'emit_ironman_jarvis.avif'],
    ['theme_art_ironman_stark_1797251723922.avif', 'emit_ironman_stark.avif'],
    ['theme_art_doomsday_bunker_1797251723742.avif', 'emit_doomsday_bunker.avif'],
    ['theme_art_glass_frosted_prism_1797251725967.avif', 'emit_glass_frosted_prism.avif'],
    ['theme_art_glass_smoked_satin_1797251726265.avif', 'emit_glass_smoked_satin.avif']
  ];

  for (const [base, emit] of pairs) {
    const baseMeta = await sharp(path.join(imgDir, base)).metadata();
    assert.equal(baseMeta.width, 1376, `${base} width`);
    assert.equal(baseMeta.height, 768, `${base} height`);
    const emitMeta = await sharp(path.join(emitDir, emit)).metadata();
    assert.equal(emitMeta.width, 1280, `${emit} width`);
    assert.equal(emitMeta.height, 714, `${emit} height`);
  }

  const stray = fs.readdirSync(imgDir).filter((f) => f.startsWith('revamp_'));
  assert.deepEqual(stray, [], 'No temporary revamp_* source images should remain');
});
