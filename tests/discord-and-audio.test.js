const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const discordOpt = require('../electron/engines/discord-optimizer');
const voiceAudio = require('../electron/engines/voice-audio-optimizer');
const configLedger = require('../electron/engines/config-ledger');
const { CHANNEL_VALIDATORS } = require('../electron/ipc-validator');

function makeTempEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-discord-audio-'));
  const appData = path.join(root, 'AppData', 'Roaming');
  const localAppData = path.join(root, 'AppData', 'Local');
  const userDataPath = path.join(root, 'userData');
  fs.mkdirSync(appData, { recursive: true });
  fs.mkdirSync(localAppData, { recursive: true });
  fs.mkdirSync(userDataPath, { recursive: true });
  return { root, env: { APPDATA: appData, LOCALAPPDATA: localAppData }, userDataPath };
}

function createFakeDiscordInstall(env, roamingFolder, localFolder, exeName, settingsObj = null, includeCache = true) {
  const dataDir = path.join(env.APPDATA, roamingFolder);
  const localDir = path.join(env.LOCALAPPDATA, localFolder);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(localDir, { recursive: true });
  fs.writeFileSync(path.join(localDir, 'Update.exe'), 'fake-update-exe');
  const appVerDir = path.join(localDir, 'app-1.0.9160');
  fs.mkdirSync(appVerDir, { recursive: true });
  fs.writeFileSync(path.join(appVerDir, exeName), 'fake-exe');

  if (settingsObj) {
    fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify(settingsObj, null, 2));
  }
  if (includeCache) {
    fs.mkdirSync(path.join(dataDir, 'Cache'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'Cache', 'blob.bin'), 'x'.repeat(2048));
    fs.mkdirSync(path.join(dataDir, 'Local Storage'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'Local Storage', 'tokens.ldb'), 'login-token');
    fs.mkdirSync(path.join(dataDir, 'Network'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'Network', 'Cookies'), 'auth-cookie');
  }
  return { dataDir, localDir };
}

test('auto-detects only actively installed Discord builds and isolates leftover %APPDATA% folders', async () => {
  const { root, env, userDataPath } = makeTempEnv();
  try {
    createFakeDiscordInstall(env, 'discord', 'Discord', 'Discord.exe', {
      IS_MAXIMIZED: true,
      MINIMIZE_TO_TRAY: true,
      customUnknownKey: 'keep-me'
    });
    // Leftover Canary folder with NO executable in %LOCALAPPDATA%
    const leftoverDir = path.join(env.APPDATA, 'discordcanary');
    fs.mkdirSync(path.join(leftoverDir, 'Cache'), { recursive: true });
    fs.writeFileSync(path.join(leftoverDir, 'Cache', 'old.bin'), 'a'.repeat(512));

    const scan = await discordOpt.scanDiscordInstalls({
      env,
      userDataPath,
      queryRunningProcesses: async () => ['Discord.exe'],
      gpuInfo: { name: 'NVIDIA GeForce RTX 4070', vramMb: 12288 }
    });

    assert.equal(scan.ok, true);
    assert.deepEqual(scan.channels.map((c) => c.id), ['stable']);
    assert.equal(scan.channels[0].running, true);
    assert.deepEqual(scan.leftoverChannels.map((c) => c.id), ['canary']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('setDiscordSetting backs up settings.json, preserves unknown keys, guards running apps, and reverts via ledger', async () => {
  const { root, env, userDataPath } = makeTempEnv();
  try {
    const { dataDir } = createFakeDiscordInstall(env, 'discordptb', 'DiscordPTB', 'DiscordPTB.exe', {
      MINIMIZE_TO_TRAY: true,
      WINDOW_BOUNDS: { x: 100, y: 200 },
      CUSTOM_FLAG: 'preserve-me'
    });

    const runningAttempt = await discordOpt.setDiscordSetting(
      { channel: 'ptb', settingKey: 'minimize_to_tray', value: false },
      { env, userDataPath, queryRunningProcesses: async () => ['DiscordPTB.exe'] }
    );
    assert.equal(runningAttempt.ok, false);
    assert.equal(runningAttempt.requiresClose, true);

    const applied = await discordOpt.setDiscordSetting(
      { channel: 'ptb', settingKey: 'minimize_to_tray', value: false },
      { env, userDataPath, queryRunningProcesses: async () => [] }
    );
    assert.equal(applied.ok, true);

    const settingsPath = path.join(dataDir, 'settings.json');
    const backupPath = `${settingsPath}.sn_backup.bak`;
    assert.equal(fs.existsSync(backupPath), true, 'atomic first-touch backup must be created');

    const updated = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    assert.equal(updated.MINIMIZE_TO_TRAY, false);
    assert.equal(updated.CUSTOM_FLAG, 'preserve-me');
    assert.deepEqual(updated.WINDOW_BOUNDS, { x: 100, y: 200 });

    const backup = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    assert.equal(backup.MINIMIZE_TO_TRAY, true);

    const ledgerStateBefore = configLedger.readLedger(userDataPath);
    const entryBefore = ledgerStateBefore.entries.find((e) => e.id === discordOpt.buildDiscordLedgerId('ptb', 'minimize_to_tray'));
    assert.ok(entryBefore, 'Config Ledger entry must exist');
    assert.equal(entryBefore.status, 'modified');

    const rev = await discordOpt.revertManagedLedgerEntry(entryBefore, { env, userDataPath });
    assert.equal(rev.success, true);
    const restored = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    assert.equal(restored.MINIMIZE_TO_TRAY, true);
    assert.equal(restored.CUSTOM_FLAG, 'preserve-me');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('cleanDiscordCache only deletes allowlisted caches and never touches logins or cookies', async () => {
  const { root, env, userDataPath } = makeTempEnv();
  try {
    const { dataDir } = createFakeDiscordInstall(env, 'discord', 'Discord', 'Discord.exe', { MINIMIZE_TO_TRAY: true }, true);

    const res = await discordOpt.cleanDiscordCache('stable', {
      env,
      userDataPath,
      queryRunningProcesses: async () => []
    });
    assert.equal(res.ok, true);
    assert.equal(res.freedBytes >= 2048, true);
    assert.equal(fs.existsSync(path.join(dataDir, 'Cache', 'blob.bin')), false);
    assert.equal(fs.existsSync(path.join(dataDir, 'Local Storage', 'tokens.ldb')), true);
    assert.equal(fs.existsSync(path.join(dataDir, 'Network', 'Cookies')), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('GPU-aware HW acceleration & encoder recommendations cover RTX, GTX, AMD RX, Arc, low VRAM, iGPU, and unknown GPUs', () => {
  const rtx4080 = discordOpt.recommendDiscordHwAccel({ name: 'NVIDIA GeForce RTX 4080', vramMb: 16384 });
  assert.equal(rtx4080.recommendedValue, true);
  assert.equal(rtx4080.openH264RecommendedValue, false);
  assert.equal(rtx4080.encoder, 'NVENC');
  assert.equal(rtx4080.supportsAv1, true);

  const gtx1660 = discordOpt.recommendDiscordHwAccel({ name: 'NVIDIA GeForce GTX 1660 Super', vramMb: 6144 });
  assert.equal(gtx1660.recommendedValue, true);
  assert.equal(gtx1660.openH264RecommendedValue, false);
  assert.equal(gtx1660.encoder, 'NVENC');
  assert.equal(gtx1660.supportsAv1, false);

  const rx7800 = discordOpt.recommendDiscordHwAccel({ name: 'AMD Radeon RX 7800 XT', vramMb: 16384 });
  assert.equal(rx7800.recommendedValue, true);
  assert.equal(rx7800.openH264RecommendedValue, false);
  assert.equal(rx7800.encoder, 'AMF');
  assert.equal(rx7800.supportsAv1, true);

  const arc = discordOpt.recommendDiscordHwAccel({ name: 'Intel Arc A770 Graphics', vramMb: 16384 });
  assert.equal(arc.recommendedValue, true);
  assert.equal(arc.openH264RecommendedValue, false);
  assert.equal(arc.encoder, 'QuickSync');
  assert.equal(arc.supportsAv1, true);

  assert.equal(discordOpt.recommendDiscordHwAccel({ name: 'Intel UHD Graphics 770', vramMb: 0 }).recommendedValue, false);
  assert.equal(discordOpt.recommendDiscordHwAccel({ name: 'NVIDIA GeForce GT 1030', vramMb: 2048 }).recommendedValue, false);
  assert.equal(discordOpt.recommendDiscordHwAccel(null).recommendedValue, null);
});

test('Discord scan emits krispGuard when a GPU vendor mic driver is detected and manages openh264_enabled atomically', async () => {
  const { root, env, userDataPath } = makeTempEnv();
  try {
    const { dataDir } = createFakeDiscordInstall(env, 'discord', 'Discord', 'Discord.exe', {
      HARDWARE_ACCELERATION: true,
      OPENH264_ENABLED: true
    });

    const scan = await discordOpt.scanDiscordInstalls({
      env,
      userDataPath,
      queryRunningProcesses: async () => [],
      gpuInfo: { name: 'NVIDIA GeForce RTX 4070', vramMb: 12288 },
      audioCompanions: { nvidiaBroadcast: true, amdNoiseSuppression: false, intelAiAudio: false }
    });
    assert.equal(scan.krispGuard.active, true);
    assert.equal(scan.krispGuard.driverName, 'NVIDIA Broadcast');
    assert.equal(scan.krispGuard.editable, false);
    const h264 = scan.channels[0].settings.find((s) => s.key === 'openh264_enabled');
    assert.ok(h264, 'openh264_enabled must be included in Discord settings');
    assert.equal(h264.recommendedValue, false);

    const applied = await discordOpt.setDiscordSetting(
      { channel: 'stable', settingKey: 'openh264_enabled', value: false },
      { env, userDataPath, queryRunningProcesses: async () => [] }
    );
    assert.equal(applied.ok, true);
    const updated = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'));
    assert.equal(updated.OPENH264_ENABLED, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('voice companion guidance is strictly GPU-vendor-driver-only with zero external links or third-party CPU tools', () => {
  const rtx = voiceAudio.buildVoiceCompanionGuidance({ name: 'NVIDIA GeForce RTX 4070' }, { nvidiaBroadcast: true });
  assert.equal(rtx.hasTensorCoreGpu, true);
  assert.equal(rtx.hasVendorDriver, true);
  assert.ok(rtx.options.some((o) => o.id === 'nvidia_broadcast' && o.installed === true));
  assert.ok(!rtx.options.some((o) => o.id === 'equalizer_apo_rnnoise'));
  assert.ok(!rtx.options.some((o) => o.id === 'steelseries_sonar'));
  assert.ok(!rtx.options.some((o) => o.id === 'inapp_rnnoise_studio'));
  assert.ok(!rtx.options.some((o) => o.id === 'discord_krisp'));

  const gtx = voiceAudio.buildVoiceCompanionGuidance({ name: 'NVIDIA GeForce GTX 1060 6GB' }, {});
  assert.equal(gtx.hasTensorCoreGpu, false);
  assert.ok(!gtx.options.some((o) => o.id === 'nvidia_broadcast'));
  assert.ok(!gtx.options.some((o) => o.id === 'equalizer_apo_rnnoise'));
  assert.ok(!gtx.options.some((o) => o.id === 'steelseries_sonar'));

  const amd = voiceAudio.buildVoiceCompanionGuidance({ name: 'AMD Radeon RX 6700 XT' }, {});
  assert.equal(amd.hasAmdRx, true);
  assert.ok(amd.options.some((o) => o.id === 'amd_noise_suppression'));

  const intel = voiceAudio.buildVoiceCompanionGuidance({ name: 'Intel Iris Xe Graphics' }, {});
  assert.equal(intel.hasTensorCoreGpu, false);
  assert.equal(intel.hasAmdRx, false);
  assert.equal(intel.hasIntelGpu, true);
  assert.ok(intel.options.some((o) => o.id === 'intel_ai_audio'));

  for (const res of [rtx, gtx, amd, intel]) {
    for (const opt of res.options) {
      assert.equal(opt.officialUrl, '', `External URL must be removed for ${opt.id}`);
    }
  }

  const rec = voiceAudio.recommendDiscordSensitivityDb(-58, -16);
  assert.ok(rec.recommendedDb > -58 && rec.recommendedDb < -16);
});

test('Windows Communications Ducking updates and reverts independently through Config Ledger', async () => {
  const { root, userDataPath } = makeTempEnv();
  try {
    let regVal = 2;
    const deps = {
      userDataPath,
      readDuckingReg: async () => ({ supported: true, value: regVal, isDefault: false, label: voiceAudio.DUCKING_LABELS[regVal] }),
      writeDuckingReg: async (v) => { regVal = v; }
    };

    const setRes = await voiceAudio.setCommunicationsDucking(3, deps);
    assert.equal(setRes.ok, true);
    assert.equal(regVal, 3);

    const statusAfter = await voiceAudio.getAudioStatus(deps);
    assert.equal(statusAfter.ducking.isOptimal, true);
    assert.equal(statusAfter.ducking.ledger.canRevert, true);

    const ledgerState = configLedger.readLedger(userDataPath);
    const entry = ledgerState.entries.find((e) => e.id === voiceAudio.DUCKING_LEDGER_ID);
    assert.ok(entry);
    const revRes = await voiceAudio.revertAudioSetting(entry, deps);
    assert.equal(revRes.success, true);
    assert.equal(regVal, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('IPC validators enforce strict payloads for all discord:* and audio:* channels', () => {
  assert.equal(CHANNEL_VALIDATORS['discord:scan']([]).valid, true);
  assert.equal(CHANNEL_VALIDATORS['discord:setSetting']([{ channel: 'stable', settingKey: 'startup', value: false }]).valid, true);
  assert.equal(CHANNEL_VALIDATORS['discord:setSetting']([{ channel: 'stable', settingKey: 'openh264_enabled', value: false }]).valid, true);
  assert.equal(CHANNEL_VALIDATORS['discord:setSetting'](['bad']).valid, false);
  assert.equal(CHANNEL_VALIDATORS['discord:revertSetting']([{ channel: 'ptb', settingKey: 'minimize_to_tray' }]).valid, true);
  assert.equal(CHANNEL_VALIDATORS['discord:revertSetting']([{ channel: 'stable', settingKey: 'openh264_enabled' }]).valid, true);
  assert.equal(CHANNEL_VALIDATORS['discord:revertAll'](['canary']).valid, true);
  assert.equal(CHANNEL_VALIDATORS['discord:cleanCache'](['stable']).valid, true);
  assert.equal(CHANNEL_VALIDATORS['discord:closeGracefully'](['stable']).valid, true);
  assert.equal(CHANNEL_VALIDATORS['discord:relaunch'](['stable']).valid, true);
  assert.equal(CHANNEL_VALIDATORS['audio:getStatus']([]).valid, true);
  assert.equal(CHANNEL_VALIDATORS['audio:setDucking']([3]).valid, true);
  assert.equal(CHANNEL_VALIDATORS['audio:setDucking']([9]).valid, false);
  assert.equal(CHANNEL_VALIDATORS['audio:revertDucking']([]).valid, true);
});

test('Audio Hygiene includes mic privacy check, default ducking value, troubleshooting checklist, and zero external URLs', async () => {
  const { root, userDataPath } = makeTempEnv();
  try {
    const status = await voiceAudio.getAudioStatus({
      userDataPath,
      gpuInfo: { name: 'NVIDIA GeForce RTX 4080' },
      readDuckingReg: async () => ({ supported: true, value: 3, isDefault: false, label: voiceAudio.DUCKING_LABELS[3] }),
      readMicPrivacy: async () => ({
        status: 'deny',
        appAccess: 'allow',
        desktopAppAccess: 'deny',
        label: 'Blocked for desktop apps',
        detail: 'Blocked test detail',
        msSettingsUri: 'ms-settings:privacy-microphone'
      }),
      readDefaultMic: async () => ({ name: 'Test USB Mic', sampleRateHz: 48000, source: 'test' })
    });

    assert.equal(status.defaultDuckingValue, 2);
    assert.equal(status.ducking.isWindowsDefault, false);
    assert.equal(status.micPrivacy.status, 'deny');
    assert.equal(status.defaultMic.name, 'Test USB Mic');
    assert.ok(status.micChecks.some((c) => c.id === 'mic_privacy' && c.status === 'needs_attention'));
    assert.ok(status.guidance.options.some((o) => o.id === 'local_virtual_bridge' && o.officialUrl === ''));
    assert.ok(Array.isArray(status.troubleshooting) && status.troubleshooting.length >= 4);
    for (const opt of status.guidance.options) {
      assert.equal(opt.officialUrl, '', `No external URLs allowed in Audio Hygiene: ${opt.id}`);
    }

    // Static guard: Discord & Audio UI components must never contain CPU Fallback badges or unauthorized external URLs.
    // Only the official standalone VB-CABLE fallback link (https://vb-audio.com/Cable/) is permitted.
    const uiFiles = [
      path.join(__dirname, '..', 'src', 'components', 'discord', 'DiscordBridgeWizardModal.jsx'),
      path.join(__dirname, '..', 'src', 'components', 'discord', 'WindowsAudioHygienePanel.jsx'),
      path.join(__dirname, '..', 'src', 'components', 'discord', 'VoiceInputStudioPanel.jsx'),
      path.join(__dirname, '..', 'src', 'components', 'discord', 'VirtualBridgeInstallerCard.jsx'),
      path.join(__dirname, '..', 'src', 'components', 'discord', 'RawVsCleanedPlayer.jsx'),
      path.join(__dirname, '..', 'src', 'components', 'discord', 'DiscordReadinessValidatorCard.jsx'),
      path.join(__dirname, '..', 'src', 'components', 'discord', 'SpectrogramTestBench.jsx'),
      path.join(__dirname, '..', 'src', 'components', 'discord', 'VoiceStudioFloatingPill.jsx'),
      path.join(__dirname, '..', 'src', 'context', 'VoiceStudioContext.jsx'),
      path.join(__dirname, '..', 'src', 'utils', 'webGpuVoiceEngine.mjs')
    ];
    for (const file of uiFiles) {
      const src = fs.readFileSync(file, 'utf8');
      const urls = src.match(/https?:\/\/[^\s'"`)]+/gi) || [];
      for (const u of urls) {
        assert.equal(u, 'https://vb-audio.com/Cable/', `Unexpected external URL "${u}" in ${path.basename(file)}`);
      }
      assert.equal(/CPU Fallback/i.test(src), false, `Found CPU Fallback badge text in ${path.basename(file)}`);
      assert.equal(/equalizer\s*apo|steelseries\s*sonar/i.test(src), false, `Found banned CPU tool reference in ${path.basename(file)}`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
