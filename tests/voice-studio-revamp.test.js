const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const { CHANNEL_VALIDATORS } = require('../electron/ipc-validator');

async function loadDspMath() {
  const modPath = path.join(__dirname, '..', 'src', 'utils', 'voiceDspMath.mjs');
  return import(pathToFileURL(modPath).href);
}

test('resolveProcessingEngine prioritizes GPU hardware offload and falls back cleanly to CPU RNNoise', async () => {
  const { resolveProcessingEngine } = await loadDspMath();

  // RTX with NVIDIA Broadcast installed -> GPU offload active, CPU RNNoise bypassed
  const rtxReady = resolveProcessingEngine({
    enginePref: 'auto',
    hasTensorCoreGpu: true,
    installedOptions: [{ id: 'nvidia_broadcast', installed: true }],
    inputDevices: [{ deviceId: 'nv1', label: 'Microphone (NVIDIA Broadcast)' }],
    selectedDeviceId: 'nv1'
  });
  assert.equal(rtxReady.mode, 'gpu_hardware');
  assert.equal(rtxReady.gpuOffloadActive, true);
  assert.equal(rtxReady.useCpuRnnoise, false);

  // AMD RX with AMD Noise Suppression installed -> GPU offload active
  const amdReady = resolveProcessingEngine({
    enginePref: 'auto',
    hasAmdRx: true,
    installedOptions: [{ id: 'amd_noise_suppression', installed: true }],
    inputDevices: [{ deviceId: 'amd1', label: 'AMD Streaming Audio Device' }],
    selectedDeviceId: ''
  });
  assert.equal(amdReady.mode, 'gpu_hardware');
  assert.equal(amdReady.gpuOffloadActive, true);
  assert.equal(amdReady.useCpuRnnoise, false);
  assert.equal(amdReady.suggestedDeviceId, 'amd1');

  // RTX without Broadcast installed -> automatic CPU RNNoise fallback
  const rtxMissing = resolveProcessingEngine({
    enginePref: 'auto',
    hasTensorCoreGpu: true,
    installedOptions: [{ id: 'nvidia_broadcast', installed: false }]
  });
  assert.equal(rtxMissing.mode, 'cpu_rnnoise_fallback');
  assert.equal(rtxMissing.useCpuRnnoise, true);
  assert.equal(rtxMissing.gpuOffloadActive, false);

  // Intel / integrated / unknown GPU -> lightweight CPU RNNoise fallback
  const intel = resolveProcessingEngine({
    enginePref: 'auto',
    gpuName: 'Intel Iris Xe Graphics'
  });
  assert.equal(intel.mode, 'cpu_rnnoise_fallback');
  assert.equal(intel.useCpuRnnoise, true);

  // Manual override to CPU RNNoise even when Broadcast is installed
  const manualCpu = resolveProcessingEngine({
    enginePref: 'cpu_rnnoise',
    hasTensorCoreGpu: true,
    installedOptions: [{ id: 'nvidia_broadcast', installed: true }]
  });
  assert.equal(manualCpu.mode, 'cpu_rnnoise');
  assert.equal(manualCpu.useCpuRnnoise, true);
  assert.equal(manualCpu.gpuOffloadActive, false);
});

test('computeTwoStepCalibration calculates valid gate threshold, gain trim, and Discord sensitivity dB', async () => {
  const { computeTwoStepCalibration } = await loadDspMath();

  const quiet = Array.from({ length: 20 }, () => -60);
  const speech = Array.from({ length: 20 }, () => -20);
  const res = computeTwoStepCalibration(quiet, speech);
  assert.equal(res.noiseFloorDb, -60);
  assert.equal(res.speechPeakDb, -20);
  assert.ok(res.recommendedGateDb > -60 && res.recommendedGateDb < -20);
  assert.equal(res.recommendedGainDb, 8); // target -12 dBFS from -20 dBFS
  assert.equal(res.discordSensitivityDb, res.recommendedGateDb);
});

test('sanitizeVoicePrefs clamps out-of-range values and preserves defaults', async () => {
  const { sanitizeVoicePrefs, dbToGain, isVirtualCableLabel } = await loadDspMath();

  const sanitized = sanitizeVoicePrefs({
    presetId: 'nonexistent',
    enginePref: 'bogus',
    inputGainDb: 99,
    eqLowDb: -40,
    deEsserDb: 12,
    gateThresholdDb: -120,
    rnnoiseStrength: 4.5,
    vizMode: 'invalid'
  });

  assert.equal(sanitized.presetId, 'balanced');
  assert.equal(sanitized.enginePref, 'auto');
  assert.equal(sanitized.inputGainDb, 18);
  assert.equal(sanitized.eqLowDb, -12);
  assert.equal(sanitized.deEsserDb, 0);
  assert.equal(sanitized.gateThresholdDb, -75);
  assert.equal(sanitized.rnnoiseStrength, 1);
  assert.equal(sanitized.vizMode, 'waveform');

  assert.ok(Math.abs(dbToGain(0) - 1) < 0.001);
  assert.ok(Math.abs(dbToGain(6) - 1.995) < 0.02);
  assert.equal(isVirtualCableLabel('CABLE Input (VB-Audio Virtual Cable)'), true);
  assert.equal(isVirtualCableLabel('Speakers (Realtek Audio)'), false);
});

test('RNNoise WASM bundle, AudioWorklet processor, and strict CSP are properly configured', () => {
  const root = path.join(__dirname, '..');
  const wasmPath = path.join(root, 'public', 'rnnoise.wasm');
  const workletPath = path.join(root, 'public', 'rnnoise-worklet.js');
  const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

  assert.equal(fs.existsSync(wasmPath), true, 'public/rnnoise.wasm must exist');
  assert.ok(fs.statSync(wasmPath).size > 50000, 'rnnoise.wasm must be a valid binary');
  assert.equal(fs.existsSync(workletPath), true, 'public/rnnoise-worklet.js must exist');

  const workletSrc = fs.readFileSync(workletPath, 'utf8');
  assert.match(workletSrc, /registerProcessor\('rnnoise-worklet'/);

  // Strict CSP: allows wasm-unsafe-eval for RNNoise WASM, strictly forbids JS unsafe-eval
  assert.match(indexHtml, /'wasm-unsafe-eval'/);
  assert.equal(/'unsafe-eval'/.test(indexHtml), false, 'JS unsafe-eval must never be present in CSP');
});

test('audio:setStudioActive IPC validator and Electron tray hibernation guard preserve backgroundThrottling invariant', () => {
  assert.equal(CHANNEL_VALIDATORS['audio:setStudioActive']([true]).valid, true);
  assert.equal(CHANNEL_VALIDATORS['audio:setStudioActive']([false]).valid, true);

  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
  assert.match(mainSrc, /backgroundThrottling:\s*true/, 'BrowserWindow static config must keep backgroundThrottling: true');
  assert.match(mainSrc, /voiceStudioActive/, 'Tray hibernation guard must track voiceStudioActive');
  assert.match(mainSrc, /ipcMain\.handle\('audio:setStudioActive'/);
  assert.match(mainSrc, /setBackgroundThrottling\(!voiceStudioActive\)/);
});

test('rnnoise-worklet uses power-of-2 bitmask ring buffers, dryFrame scratchpad, frame-aligned overrun drop, and latency profiles', () => {
  const workletSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'rnnoise-worklet.js'), 'utf8');
  assert.match(workletSrc, /const BUF_SIZE = 4096;/);
  assert.match(workletSrc, /const BUF_MASK = BUF_SIZE - 1;/);
  assert.match(workletSrc, /this\.dryFrame = new Float32Array\(FRAME_SIZE\)/);
  assert.match(workletSrc, /this\.u8View\.copyWithin/);
  assert.equal(/% bufLen/.test(workletSrc), false, 'Hot audio loops must use & BUF_MASK instead of % bufLen modulo');
  assert.match(workletSrc, /ultra_low:/);
  assert.match(workletSrc, /balanced:/);
  assert.match(workletSrc, /safe_burst:/);
  assert.match(workletSrc, /type: 'stats'/);
  assert.match(workletSrc, /this\.underruns/);
  assert.match(workletSrc, /this\.overruns/);
});

test('classifyGpuHardware and resolveProcessingEngine detect discrete GPUs (CUDA/AMD/DirectML/Vulkan) and sanitize latency profiles', async () => {
  const voiceAudio = require('../electron/engines/voice-audio-optimizer');
  const { resolveProcessingEngine, sanitizeVoicePrefs } = await loadDspMath();

  const rtx = voiceAudio.classifyGpuHardware({ name: 'NVIDIA GeForce RTX 4080' });
  assert.equal(rtx.isDiscreteGpu, true);
  assert.equal(rtx.preferredBackend, 'cuda_tensor');

  const gtx = voiceAudio.classifyGpuHardware({ name: 'NVIDIA GeForce GTX 1660 Ti' });
  assert.equal(gtx.isDiscreteGpu, true);
  assert.equal(gtx.preferredBackend, 'directml_vulkan');

  const amd = voiceAudio.classifyGpuHardware({ name: 'AMD Radeon RX 7800 XT' });
  assert.equal(amd.isDiscreteGpu, true);
  assert.equal(amd.preferredBackend, 'amd_compute');

  const arc = voiceAudio.classifyGpuHardware({ name: 'Intel Arc A770 Graphics' });
  assert.equal(arc.isDiscreteGpu, true);
  assert.equal(arc.preferredBackend, 'directml_vulkan');

  const igpu = voiceAudio.classifyGpuHardware({ name: 'Intel UHD Graphics 770' });
  assert.equal(igpu.isDiscreteGpu, false);
  assert.equal(igpu.preferredBackend, 'cpu_wasm');

  const webGpuDiscrete = resolveProcessingEngine({
    enginePref: 'auto',
    webGpuAdapter: { available: true, isFallback: false, label: 'vulkan discrete' }
  });
  assert.equal(webGpuDiscrete.isDiscreteGpu, true);
  assert.equal(webGpuDiscrete.computeBackend, 'directml_vulkan');
  assert.equal(webGpuDiscrete.useCpuRnnoise, true);

  assert.equal(sanitizeVoicePrefs({ latencyProfile: 'ultra_low' }).latencyProfile, 'ultra_low');
  assert.equal(sanitizeVoicePrefs({ latencyProfile: 'safe_burst' }).latencyProfile, 'safe_burst');
  assert.equal(sanitizeVoicePrefs({ latencyProfile: 'invalid' }).latencyProfile, 'balanced');
});

test('custom presets sanitize cleanly, support rename/lookup IDs, and reject malformed entries', async () => {
  const { createCustomPreset, sanitizeCustomPresets, sanitizeVoicePrefs, sanitizePresetName } = await loadDspMath();

  const p1 = createCustomPreset('  Late   Night  Stream  ', {
    rnnoiseStrength: 0.9,
    inputGainDb: 3.5,
    eqLowDb: 1.5,
    eqMidDb: 2.0,
    eqHighDb: 1.0,
    deEsserDb: -5,
    gateThresholdDb: -45
  }, 'night1');

  assert.equal(p1.id, 'custom:night1');
  assert.equal(p1.label, 'Late Night Stream');
  assert.equal(p1.inputGainDb, 3.5);
  assert.equal(sanitizeVoicePrefs({ presetId: p1.id }).presetId, p1.id);
  assert.equal(sanitizePresetName('   ', 'Fallback'), 'Fallback');

  const cleaned = sanitizeCustomPresets([
    p1,
    p1, // duplicate rejected
    { id: 'bad_id', label: 'Nope' },
    null
  ]);
  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].id, 'custom:night1');
});

test('matchReconnectMic finds unplugged USB mic by deviceId or rotated label, and checkSampleRateMismatch flags non-48 kHz rates', async () => {
  const { matchReconnectMic, checkSampleRateMismatch } = await loadDspMath();

  const devices = [
    { deviceId: 'new-usb-id', label: 'HyperX QuadCast S (USB Audio)' },
    { deviceId: 'cam-id', label: 'Webcam Mic' }
  ];
  assert.equal(matchReconnectMic(devices, 'new-usb-id', '')?.label, 'HyperX QuadCast S (USB Audio)');
  assert.equal(matchReconnectMic(devices, 'old-usb-id', '  hyperx  quadcast s (usb audio) ')?.deviceId, 'new-usb-id');
  assert.equal(matchReconnectMic(devices, 'missing', 'Blue Yeti'), null);

  assert.equal(checkSampleRateMismatch({ contextRateHz: 48000, trackRateHz: 48000, windowsDefaultRateHz: 48000 }).mismatch, false);
  const warn44 = checkSampleRateMismatch({ contextRateHz: 48000, trackRateHz: 44100 });
  assert.equal(warn44.mismatch, true);
  assert.equal(warn44.actualHz, 44100);
  assert.match(warn44.title, /44\.1 kHz/);
  const warnWin = checkSampleRateMismatch({ contextRateHz: 48000, trackRateHz: 48000, windowsDefaultRateHz: 16000 });
  assert.equal(warnWin.mismatch, true);
  assert.match(warnWin.title, /16 kHz/);
});

test('exportPresetsJson and parseImportedPresetsJson handle round-trip, duplicates, invalid files, and max-12 cap', async () => {
  const { createCustomPreset, exportPresetsJson, parseImportedPresetsJson, sanitizeVoicePrefs } = await loadDspMath();

  // Verify new preference defaults & sanitization
  const defaults = sanitizeVoicePrefs({});
  assert.equal(defaults.autoLevelOn, true);
  assert.equal(defaults.hotkeysEnabled, true);
  assert.equal(defaults.autoStartBridge, false);

  const p1 = createCustomPreset('Stream Mic', { eqMidDb: 3.0, autoLevelOn: true, inputGainDb: 2.5 }, 's1');
  const json = exportPresetsJson([p1]);
  assert.match(json, /skullneel-voice-presets/);

  // Invalid files rejected cleanly
  assert.equal(parseImportedPresetsJson('', []).ok, false);
  assert.equal(parseImportedPresetsJson('{bad json', []).ok, false);
  assert.equal(parseImportedPresetsJson('{"presets":[]}', []).ok, false);

  // Importing matching label auto-suffixes cleanly without duplicating IDs
  const merged = parseImportedPresetsJson(json, [p1]);
  assert.equal(merged.ok, true);
  assert.equal(merged.addedCount, 1);
  assert.equal(merged.presets.length, 2);
  assert.equal(merged.presets[1].label, 'Stream Mic (2)');
  assert.notEqual(merged.presets[1].id, p1.id);

  // Cap at 12 custom presets
  const full = Array.from({ length: 12 }, (_, idx) => createCustomPreset(`P${idx}`, {}, `cap${idx}`));
  const blocked = parseImportedPresetsJson(json, full);
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /limit reached/i);
});

test('audio:setHotkeys validator and main.js dynamic globalShortcut registration stay strictly scoped to active studio', () => {
  assert.equal(CHANNEL_VALIDATORS['audio:setHotkeys']([true]).valid, true);
  assert.equal(CHANNEL_VALIDATORS['audio:setHotkeys']([false]).valid, true);

  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
  assert.match(mainSrc, /CommandOrControl\+Shift\+M/);
  assert.match(mainSrc, /CommandOrControl\+Shift\+B/);
  assert.match(mainSrc, /ipcMain\.handle\('audio:setHotkeys'/);
  assert.match(mainSrc, /if \(!voiceStudioActive \|\| !voiceHotkeysEnabled \|\| isQuitting\) return \[\];/);
});



