const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  parseNvidiaSmiVram,
  parseWindowsVramJson,
  buildWindowsVramPsScript,
  createVramSampler
} = require('../electron/engines/vram-monitor');

const ROOT = path.resolve(__dirname, '..');
const OVERLAY_HTML = fs.readFileSync(path.join(ROOT, 'electron', 'overlay.html'), 'utf8');
const OVERLAY_JS = fs.readFileSync(path.join(ROOT, 'electron', 'overlay-renderer.js'), 'utf8');

test('parseNvidiaSmiVram parses single GPU, clamps used <= total, and picks largest multi-GPU adapter', () => {
  const single = parseNvidiaSmiVram('6144, 12288\n');
  assert.deepEqual(single, {
    vramUsedGB: 6.0,
    vramTotalGB: 12.0,
    vramFreeGB: 6.0,
    vramPercent: 50,
    vramSource: 'NVML'
  });

  const multi = parseNvidiaSmiVram('1024, 2048\n10240, 16384\n');
  assert.equal(multi.vramTotalGB, 16.0);
  assert.equal(multi.vramUsedGB, 10.0);
  assert.equal(multi.vramFreeGB, 6.0);
  assert.equal(multi.vramPercent, 63);
  assert.equal(multi.vramSource, 'NVML');

  const clamped = parseNvidiaSmiVram('99999, 8192\n');
  assert.equal(clamped.vramUsedGB, 8.0);
  assert.equal(clamped.vramTotalGB, 8.0);
  assert.equal(clamped.vramFreeGB, 0.0);
  assert.equal(clamped.vramPercent, 100);

  assert.equal(parseNvidiaSmiVram(''), null);
  assert.equal(parseNvidiaSmiVram('N/A, N/A'), null);
  assert.equal(parseNvidiaSmiVram('100, 0'), null);
  assert.equal(parseNvidiaSmiVram('-5, 8192'), null);
});

test('parseWindowsVramJson supports >4GB 64-bit VRAM, clamps overflow, and handles used-only', () => {
  const rx7900 = parseWindowsVramJson(JSON.stringify({
    usedBytes: Math.round(11.2 * 1024 ** 3),
    totalBytes: 24 * 1024 ** 3
  }));
  assert.equal(rx7900.vramUsedGB, 11.2);
  assert.equal(rx7900.vramTotalGB, 24.0);
  assert.equal(rx7900.vramFreeGB, 12.8);
  assert.equal(rx7900.vramPercent, 47);
  assert.equal(rx7900.vramSource, 'DXGI');

  const clamped = parseWindowsVramJson(JSON.stringify({
    usedBytes: 18 * 1024 ** 3,
    totalBytes: 16 * 1024 ** 3
  }));
  assert.equal(clamped.vramUsedGB, 16.0);
  assert.equal(clamped.vramPercent, 100);
  assert.equal(clamped.vramFreeGB, 0.0);

  const usedOnly = parseWindowsVramJson(JSON.stringify({
    usedBytes: 3.5 * 1024 ** 3,
    totalBytes: 0
  }));
  assert.equal(usedOnly.vramUsedGB, 3.5);
  assert.equal(usedOnly.vramTotalGB, null);
  assert.equal(usedOnly.vramPercent, null);

  assert.equal(parseWindowsVramJson('not-json'), null);
  assert.equal(parseWindowsVramJson('{}'), null);
});

test('buildWindowsVramPsScript stays 100% user-mode with 64-bit qwMemorySize registry read', () => {
  const script = buildWindowsVramPsScript();
  assert.match(script, /GPU Adapter Memory\(\*\)\\Dedicated Usage/);
  assert.match(script, /HardwareInformation\.qwMemorySize/);
  assert.match(script, /Win32_VideoController/);
  assert.doesNotMatch(script, /%TEMP%|%LOCALAPPDATA%|ReadProcessMemory|WriteProcessMemory|WinRing0|Add-Type/i);
});

test('createVramSampler throttles, prevents overlapping calls, and falls back to PowerShell stdin', async () => {
  let calls = [];
  let releasePending = null;
  const runCommand = (bin, args, opts) => {
    calls.push({ bin, args, hasStdin: Boolean(opts?.stdinText) });
    if (bin === 'nvidia-smi') {
      return Promise.resolve({ ok: false, stdout: '' });
    }
    return new Promise((resolve) => {
      releasePending = () => resolve({
        ok: true,
        stdout: JSON.stringify({ usedBytes: 6.4 * 1024 ** 3, totalBytes: 16 * 1024 ** 3 })
      });
    });
  };

  const sampler = createVramSampler({ platform: 'win32', runCommand, pollIntervalMs: 60000 });
  sampler.refreshAsync(false);
  sampler.refreshAsync(true); // ignored while in-flight
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(calls.length, 2, 'should invoke nvidia-smi once then PowerShell fallback once');
  assert.equal(calls[0].bin, 'nvidia-smi');
  assert.ok(calls[1].args.includes('-Command') && calls[1].args.includes('-'), 'must pass script over stdin');
  assert.equal(calls[1].hasStdin, true);

  releasePending();
  await new Promise((r) => setTimeout(r, 15));

  const cached = sampler.getCached();
  assert.equal(cached.vramUsedGB, 6.4);
  assert.equal(cached.vramTotalGB, 16.0);
  assert.equal(cached.vramPercent, 40);
  assert.equal(cached.vramSource, 'DXGI');

  // Within pollIntervalMs, non-forced refresh should be throttled
  sampler.refreshAsync(false);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(calls.length, 2, 'subsequent refresh within interval must use cache');

  // Non-win32 platform stays a no-op
  let linuxCalls = 0;
  const linuxSampler = createVramSampler({
    platform: 'linux',
    runCommand: async () => { linuxCalls += 1; return { ok: true, stdout: '1, 2' }; }
  });
  linuxSampler.refreshAsync(true);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(linuxCalls, 0);
});

test('HUD compact stays unchanged while Important and Detailed follow requested ordering', () => {
  const compactStart = OVERLAY_HTML.indexOf('id="compactView"');
  const impStart = OVERLAY_HTML.indexOf('id="importantView"');
  const detStart = OVERLAY_HTML.indexOf('id="detailedView"');
  assert.ok(compactStart > 0 && impStart > compactStart && detStart > impStart);

  const compactHtml = OVERLAY_HTML.slice(compactStart, impStart);
  assert.ok(compactHtml.indexOf('id="cFps"') < compactHtml.indexOf('id="cCpu"'));
  assert.ok(compactHtml.indexOf('id="cCpu"') < compactHtml.indexOf('id="cGpu"'));
  assert.ok(compactHtml.indexOf('id="cGpu"') < compactHtml.indexOf('id="cPingWrap"'));

  const impHtml = OVERLAY_HTML.slice(impStart, detStart);
  const iCpuIdx = impHtml.indexOf('id="iCpu"');
  const iGpuIdx = impHtml.indexOf('id="iGpu"');
  const iRamIdx = impHtml.indexOf('id="iRam"');
  assert.ok(iCpuIdx > 0 && iCpuIdx < iGpuIdx && iGpuIdx < iRamIdx, 'Important bars must be CPU -> GPU -> RAM');

  const detHtml = OVERLAY_HTML.slice(detStart);
  const orderedIds = [
    'dCpuVal',
    'dGpuVal',
    'dRamVal',
    'dWholeVal',
    'dVramText',
    'dRamPool',
    'dCpuTemp',
    'dGpuTemp'
  ];
  let prev = -1;
  for (const id of orderedIds) {
    const idx = detHtml.indexOf(`id="${id}"`);
    assert.ok(idx > prev, `Detailed row #${id} out of order (idx=${idx}, prev=${prev})`);
    prev = idx;
  }
});

test('HUD removes Driver-managed label, enforces high-contrast palette, and wires kinetic sparkline beacons', () => {
  assert.doesNotMatch(OVERLAY_HTML, /Driver-managed/i);
  assert.doesNotMatch(OVERLAY_JS, /Driver-managed/i);

  // High-contrast red loadColor without unreachable duplicate #ef4444 branch
  const loadColorMatch = OVERLAY_JS.match(/function loadColor\(pct\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(loadColorMatch, 'loadColor function must exist');
  assert.doesNotMatch(loadColorMatch[0], /#ef4444/i, 'dead #ef4444 branch must be removed');
  assert.match(loadColorMatch[0], /#f87171/i);
  assert.match(loadColorMatch[0], /#fb923c/i);
  assert.match(loadColorMatch[0], /#facc15/i);
  assert.match(loadColorMatch[0], /#34d399/i);

  // Kinetic sparkline gradient, glow stroke, gridlines, and live beacon dots in both Important and Detailed
  for (const id of [
    'impAreaGrad',
    'impSparkGlow',
    'impSparkBeacon',
    'impSparkDot',
    'detAreaGrad',
    'detSparkGlow',
    'detSparkBeacon',
    'detSparkDot',
    'hudBarSheen',
    'hudBeaconPulse'
  ]) {
    assert.ok(OVERLAY_HTML.includes(id), `overlay.html missing ${id}`);
  }
  assert.match(OVERLAY_JS, /vramUsed\.toFixed\(1\)\s*\+\s*' \/ '\s*\+\s*vramTotal\.toFixed\(1\)\s*\+\s*' GB · '\s*\+\s*vPct\s*\+\s*'%'/);
  assert.match(OVERLAY_JS, /detSparkBeacon/);
  assert.match(OVERLAY_JS, /impSparkBeacon/);
  assert.match(OVERLAY_JS, /detSparkGlow/);
  assert.match(OVERLAY_JS, /impSparkGlow/);

  // Kinetic sheen must be clipped inside .mini-fill as well as .det-bar-fill
  const miniFillRule = OVERLAY_HTML.match(/\.mini-fill\s*\{[\s\S]*?\}/);
  assert.ok(miniFillRule && /overflow:\s*hidden/.test(miniFillRule[0]), '.mini-fill must clip sheen with overflow: hidden');
});
