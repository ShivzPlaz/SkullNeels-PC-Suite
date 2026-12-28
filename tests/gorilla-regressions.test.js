'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ipcValidator = require('../electron/ipc-validator');
const dns = require('../electron/engines/dns');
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

test('gorilla regression: isValidDohUrl rejects CRLF, NUL, and whitespace injection', () => {
  assert.equal(dns.isValidDohUrl('https://dns.google/dns-query'), true);
  assert.equal(dns.isValidDohUrl('https://dns.google/dns-query\r\nX-Injected: 1'), false);
  assert.equal(dns.isValidDohUrl('https://dns.google/dns-query\nHost: evil.com'), false);
  assert.equal(dns.isValidDohUrl('https://dns.google/dns-query\0'), false);
  assert.equal(dns.isValidDohUrl('https://dns.google/dns query'), false);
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
