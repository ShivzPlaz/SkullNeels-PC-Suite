'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ipcValidator = require('../electron/ipc-validator');
const dns = require('../electron/engines/dns');
const sysInfo = require('../electron/engines/system-info');
const speedtest = require('../electron/engines/speedtest');
const updaterUtils = require('../electron/engines/updater-utils');
const ac = require('../electron/engines/anticheat-guard');
const configLedger = require('../electron/engines/config-ledger');
const deck = require('../electron/hud-telemetry-deck');
const hudLayout = require('../electron/hud-layout');
const hardware = require('../electron/engines/hardware');
const telemetryService = require('../electron/engines/telemetry-service');

test('gorilla regression: profiles:saveWorkProfiles and debloater:previewChanges validate arrays without throwing', () => {
  const validProfiles = [{ id: 'work_focus', name: 'Deep Work' }];
  const profRes = ipcValidator.validateChannelArgs('profiles:saveWorkProfiles', [validProfiles]);
  assert.equal(profRes.valid, true);
  assert.equal(profRes.value[0].length, 1);
  assert.equal(profRes.value[0][0].id, 'work_focus');

  const badProfiles = [{ id: 'bad id with spaces', name: 'Bad' }];
  assert.equal(ipcValidator.validateChannelArgs('profiles:saveWorkProfiles', [badProfiles]).valid, false);
  assert.equal(ipcValidator.validateChannelArgs('profiles:saveWorkProfiles', [['not-an-object']]).valid, false);

  const validIds = ['telemetry_core', 'xbox_game_bar'];
  const debRes = ipcValidator.validateChannelArgs('debloater:previewChanges', [validIds]);
  assert.equal(debRes.valid, true);
  assert.deepEqual(debRes.value[0], validIds);

  assert.equal(ipcValidator.validateChannelArgs('debloater:previewChanges', [['bad;id']]).valid, false);
  assert.equal(ipcValidator.validateChannelArgs('debloater:previewChanges', [null]).valid, true);
});

test('gorilla regression: safeHandler and guard catch unexpected errors and redact Windows user paths', async () => {
  const origErr = console.error;
  console.error = () => {};
  try {
    const wrapped = ipcValidator.safeHandler('test:boom', async () => {
      throw new Error('Failed reading C:\\Users\\SecretUser\\AppData\\Local\\Temp\\x.json\n  at foo (bar.js:1:1)');
    });
    const res = await wrapped({});
    assert.equal(res.success, false);
    assert.ok(!res.error.includes('SecretUser'), `Expected username redacted, got: ${res.error}`);
    assert.ok(!res.error.includes('at foo'), `Expected stack tail stripped, got: ${res.error}`);
    assert.ok(res.error.includes('C:\\Users\\<redacted>'));
  } finally {
    console.error = origErr;
  }
});

test('gorilla regression: isValidDohUrl rejects CRLF, NUL, and whitespace injection', () => {
  assert.equal(dns.isValidDohUrl('https://dns.google/dns-query'), true);
  assert.equal(dns.isValidDohUrl('https://dns.google/dns-query\r\nX-Injected: 1'), false);
  assert.equal(dns.isValidDohUrl('https://dns.google/dns-query\nHost: evil.com'), false);
  assert.equal(dns.isValidDohUrl('https://dns.google/dns-query\0'), false);
  assert.equal(dns.isValidDohUrl('https://dns.google/dns query'), false);
});

test('gorilla fuzz: SSRF and release URL allowlists block loopback, private, encoded, and spoofed hosts', () => {
  const badHosts = [
    '127.0.0.1', '127.0.0.2', 'localhost', 'LOCALHOST.', '::1', '[::1]',
    '::ffff:127.0.0.1', '[::ffff:127.0.0.1]', '0:0:0:0:0:ffff:7f00:1',
    '169.254.169.254', '10.0.0.1', '172.16.0.1', '192.168.1.1',
    '0.0.0.0', '2130706433', '0x7f000001', '0177.0.0.1',
    'fc00::1', 'fd00::1', 'fe80::1'
  ];
  for (const h of badHosts) {
    assert.equal(sysInfo.isPrivateOrRestrictedHost(h), true, `Expected blocked host: ${h}`);
  }

  const badReleaseUrls = [
    null, undefined, '', 'not-a-url',
    'http://github.com/owner/repo/releases/download/v1.0.0/app.exe',
    'https://github.com.evil.com/app.exe',
    'https://github.com@evil.com/app.exe',
    'https://github.com\\@evil.com/app.exe',
    'https://evil.com/?next=https://github.com/',
    'https://api.github.com.evil.com/repos/a/b',
    'file:///C:/Windows/System32/cmd.exe',
    'javascript://github.com/%0aalert(1)',
    'https://GITHUB.COM/evil/evil/releases/download/v1/x.exe',
    'https://objects.githubusercontent.com.evil.com/x.exe'
  ];
  for (const u of badReleaseUrls) {
    assert.equal(updaterUtils.isAllowedReleaseUrl(u), false, `Expected rejected URL: ${String(u)}`);
  }

  const badEndpoints = [
    'http://1.1.1.1', 'https://127.0.0.1:8080', 'https://[::ffff:127.0.0.1]',
    'https://169.254.169.254', 'https://2130706433', 'https://0x7f000001',
    'https://0177.0.0.1', 'javascript:alert(1)', 'file:///etc/passwd'
  ];
  for (const ep of badEndpoints) {
    const res = speedtest.validateCustomSpeedtestEndpoint(ep, { allowLan: false });
    const allowed = res === true || (res && res.ok === true) || (res && res.valid === true);
    assert.equal(allowed, false, `Expected rejected speedtest endpoint: ${ep}`);
  }
});

test('gorilla fuzz: anticheat-guard handles invalid inputs safely and protects core anti-cheat processes', () => {
  for (const bad of [null, undefined, '', 123, {}, '   ']) {
    assert.doesNotThrow(() => ac.isProtectedProcessName(bad));
    assert.doesNotThrow(() => ac.isProtectedService(bad));
    assert.doesNotThrow(() => ac.isProtectedPath(bad));
    assert.doesNotThrow(() => ac.isProtectedRegistryPath(bad));
  }
  for (const proc of ['vgc.exe', 'VGC', 'vgtray.exe', 'EasyAntiCheat.exe', 'EasyAntiCheat_EOS.exe', 'BEService.exe', 'steam.exe', 'VALORANT.exe']) {
    assert.equal(ac.isProtectedProcessName(proc), true, `Expected protected process: ${proc}`);
  }
});

test('gorilla fuzz: config-ledger recovers cleanly from corrupt JSON in isolated temp dir', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-gorilla-ledger-'));
  try {
    const ledgerPath = path.join(tmpDir, 'suite_config_ledger.json');
    fs.writeFileSync(ledgerPath, '{CORRUPT JSON{{{', 'utf8');
    const res = configLedger.readLedger(ledgerPath);
    assert.ok(res && typeof res === 'object', 'Expected ledger recovery object');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('gorilla fuzz: HUD telemetry deck & layout handle NaN/Infinity/extreme bounds cleanly', () => {
  const weirdStats = [
    null, undefined, {}, 'str', 42,
    { fps: NaN, renderedFps: NaN, frameGenActive: true },
    { fps: Infinity, renderedFps: 60, frameGenActive: true },
    { fps: -50, renderedFps: -1, frameGenActive: false },
    { fps: 10000, renderedFps: 1, frameGenActive: true },
    { fps: 120, renderedFps: 0, frameGenActive: true },
    { fps: 120, renderedFps: -1, frameGenActive: false },
    { cpuTemp: NaN, gpuTemp: Infinity, cpuUsage: -10, gpuUsage: 999, ramUsage: NaN }
  ];
  for (const ws of weirdStats) {
    const fg = deck.resolveFrameGenInfo(ws);
    assert.equal(Number.isNaN(fg.multiplier), false);
    assert.equal(Number.isNaN(fg.ratio), false);
    assert.equal(Number.isNaN(fg.renderedFps), false);
    assert.equal(typeof deck.analyzeHudBottleneck(ws), 'object');
  }

  for (const wa of [
    { x: 0, y: 0, width: 1920, height: 1080 },
    { x: -1920, y: 0, width: 1920, height: 1080 },
    { x: 0, y: 0, width: 0, height: 0 },
    { x: NaN, y: NaN, width: NaN, height: NaN }
  ]) {
    for (const corner of ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'bogus', null]) {
      const pos = hudLayout.computeHudPosition({ workArea: wa, width: 400, height: 50, corner });
      assert.equal(Number.isFinite(pos.x), true);
      assert.equal(Number.isFinite(pos.y), true);
    }
  }
});

test('gorilla regression: LiveHardwareMonitor marks -1.0 renderedFps sentinel as fgUnavailable even with fresh binary', () => {
  const origGetBinaryStatus = telemetryService.getBinaryStatus;
  const mon = new hardware.LiveHardwareMonitor();
  try {
    telemetryService.getBinaryStatus = () => ({
      valid: true,
      stale: false,
      reason: 'ok',
      exeSha256: 'a'.repeat(64)
    });
    mon.invalidateBinaryStatusCache();
    mon.demandActive = true;
    mon.overlayActive = true;
    mon.handleHwLine('HW|0|67.0|65.0|94.0|62.0|193.0|ETW Flip|testgame.exe|RTX 5090|0|0|1|5.18|30.0|26.0|-1.0|0');
    const latest = mon.getLatest();
    assert.equal(latest.fps, 193);
    assert.equal(latest.renderedFps, null);
    assert.equal(latest.fgUnavailable, true);
    assert.equal(latest.fgRatio, null);
  } finally {
    telemetryService.getBinaryStatus = origGetBinaryStatus;
    mon.stop();
  }
});

test('gorilla regression: all registered ipc-validator channels survive hostile fuzz inputs without crashes or prototype pollution', () => {
  const hostile = [
    null, undefined, true, false, 0, -1, NaN, Infinity, '', '\0', 'a'.repeat(5000),
    '$(whoami)', '..\\..\\Windows\\System32\\cmd.exe', '\\\\evil\\share\\x.exe',
    JSON.parse('{"__proto__":{"snPolluted":true}}'),
    [], [{ a: 1 }, { b: 2 }], ['x', 'y']
  ];
  const channels = Object.keys(ipcValidator.CHANNEL_VALIDATORS);
  assert.ok(channels.length >= 130, `Expected >= 130 validator channels, got ${channels.length}`);
  for (const ch of channels) {
    for (const payload of hostile) {
      assert.doesNotThrow(() => ipcValidator.validateChannelArgs(ch, [payload]), `Channel ${ch} threw`);
      assert.equal(({}).snPolluted, undefined, `Channel ${ch} caused prototype pollution`);
    }
  }
});
