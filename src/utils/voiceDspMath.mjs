/**
 * Pure DSP math, presets, calibration, and GPU-first engine priority helpers
 * for the Universal Voice Input Studio (100% user-mode & anti-cheat safe).
 */

export const VOICE_PREFS_STORAGE_KEY = 'sn_voice_studio_prefs_v2';
export const CUSTOM_PRESETS_STORAGE_KEY = 'sn_voice_studio_custom_presets_v1';
const CUSTOM_PRESET_ID_RE = /^custom:[a-z0-9_-]{1,32}$/i;
const MAX_CUSTOM_PRESETS = 12;

export const VIRTUAL_CABLE_RE = /\b(cable input|vb-audio|vb cable|voicemeeter|virtual audio|aux input|sonar - microphone|hi-fi cable)\b/i;
export const GPU_MIC_RE = /\b(nvidia broadcast|rtx voice|amd noise suppression|amd streaming audio)\b/i;

export const VOICE_PRESETS = Object.freeze([
  {
    id: 'natural',
    label: 'Natural',
    desc: 'Warm & gentle cleanup for quiet rooms',
    rnnoiseStrength: 0.55,
    inputGainDb: 0,
    hpHz: 65,
    eqLowDb: 1.0,
    eqMidDb: 0.5,
    eqHighDb: 0.5,
    deEsserDb: -2,
    gateDb: -56
  },
  {
    id: 'balanced',
    label: 'Balanced',
    desc: 'Daily Discord clarity with minimal CPU',
    rnnoiseStrength: 0.85,
    inputGainDb: 1.5,
    hpHz: 85,
    eqLowDb: -1.0,
    eqMidDb: 1.8,
    eqHighDb: 1.5,
    deEsserDb: -4,
    gateDb: -48
  },
  {
    id: 'broadcast',
    label: 'Broadcast',
    desc: 'Full radio punch, crisp highs & tight gate',
    rnnoiseStrength: 0.92,
    inputGainDb: 3.0,
    hpHz: 105,
    eqLowDb: 2.0,
    eqMidDb: 2.5,
    eqHighDb: 2.2,
    deEsserDb: -6,
    gateDb: -42
  },
  {
    id: 'isolation',
    label: 'Max Isolation',
    desc: 'Strongest fan, AC & mechanical key cut',
    rnnoiseStrength: 1.0,
    inputGainDb: 2.0,
    hpHz: 130,
    eqLowDb: -2.0,
    eqMidDb: 2.2,
    eqHighDb: 1.0,
    deEsserDb: -5,
    gateDb: -36
  }
]);

export const RING_BUFFER_PROFILES = Object.freeze([
  { id: 'ultra_low', label: 'Ultra-Low', delayMs: 10, latencyHint: 0, desc: '10 ms queue · esports lowest delay' },
  { id: 'balanced', label: 'Gaming Smooth', delayMs: 20, latencyHint: 'interactive', desc: '20 ms queue · zero stutter in games' },
  { id: 'safe_burst', label: 'Heavy AAA', delayMs: 30, latencyHint: 0.025, desc: '30 ms queue · max burst headroom' }
]);

const VALID_PRESETS = new Set(VOICE_PRESETS.map((p) => p.id));
const VALID_ENGINE_PREFS = new Set(['auto', 'gpu_only', 'cpu_rnnoise']);
const VALID_LATENCY_PROFILES = new Set(RING_BUFFER_PROFILES.map((p) => p.id));

export const DEFAULT_VOICE_PREFS = Object.freeze({
  presetId: 'balanced',
  enginePref: 'auto', // 'auto' (GPU First -> CPU fallback) | 'gpu_only' | 'cpu_rnnoise'
  latencyProfile: 'balanced', // 'ultra_low' (10ms) | 'balanced' (20ms) | 'safe_burst' (30ms)
  proMode: false,
  rnnoiseOn: true,
  rnnoiseStrength: 0.85,
  toneGuardOn: true,
  tonePreserve: 0.7,
  autoLevelOn: true,
  inputGainDb: 1.5,
  limiterOn: true,
  highPassOn: true,
  highPassHz: 85,
  eqOn: true,
  eqLowDb: -1.0,
  eqMidDb: 1.8,
  eqHighDb: 1.5,
  deEsserOn: true,
  deEsserDb: -4,
  noiseGateOn: true,
  gateThresholdDb: -48,
  webrtcNs: false, // Off by default so RNNoise / GPU never double-suppress
  echoCancel: false,
  autoGain: false,
  selectedDeviceId: '',
  selectedDeviceLabel: '',
  selectedOutputId: '',
  bridgeAutoOn: false,
  autoStartBridge: false,
  hotkeysEnabled: true,
  vizMode: 'waveform'
});

function clampInt(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function clampFloat(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n * 100) / 100));
}

export function sanitizeVoicePrefs(raw) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_VOICE_PREFS };
  const rawPresetId = typeof raw.presetId === 'string' ? raw.presetId.trim() : '';
  const presetId = VALID_PRESETS.has(rawPresetId) || CUSTOM_PRESET_ID_RE.test(rawPresetId)
    ? rawPresetId
    : DEFAULT_VOICE_PREFS.presetId;
  return {
    presetId,
    enginePref: VALID_ENGINE_PREFS.has(raw.enginePref) ? raw.enginePref : 'auto',
    latencyProfile: VALID_LATENCY_PROFILES.has(raw.latencyProfile) ? raw.latencyProfile : 'balanced',
    proMode: typeof raw.proMode === 'boolean' ? raw.proMode : false,
    rnnoiseOn: typeof raw.rnnoiseOn === 'boolean' ? raw.rnnoiseOn : true,
    rnnoiseStrength: clampFloat(raw.rnnoiseStrength, 0, 1, DEFAULT_VOICE_PREFS.rnnoiseStrength),
    toneGuardOn: typeof raw.toneGuardOn === 'boolean' ? raw.toneGuardOn : true,
    tonePreserve: clampFloat(raw.tonePreserve, 0, 1, DEFAULT_VOICE_PREFS.tonePreserve),
    autoLevelOn: typeof raw.autoLevelOn === 'boolean' ? raw.autoLevelOn : true,
    inputGainDb: clampFloat(raw.inputGainDb, -12, 18, DEFAULT_VOICE_PREFS.inputGainDb),
    limiterOn: typeof raw.limiterOn === 'boolean' ? raw.limiterOn : true,
    highPassOn: typeof raw.highPassOn === 'boolean' ? raw.highPassOn : true,
    highPassHz: clampInt(raw.highPassHz, 40, 180, DEFAULT_VOICE_PREFS.highPassHz),
    eqOn: typeof raw.eqOn === 'boolean' ? raw.eqOn : true,
    eqLowDb: clampFloat(raw.eqLowDb, -12, 12, DEFAULT_VOICE_PREFS.eqLowDb),
    eqMidDb: clampFloat(raw.eqMidDb, -12, 12, DEFAULT_VOICE_PREFS.eqMidDb),
    eqHighDb: clampFloat(raw.eqHighDb, -12, 12, DEFAULT_VOICE_PREFS.eqHighDb),
    deEsserOn: typeof raw.deEsserOn === 'boolean' ? raw.deEsserOn : true,
    deEsserDb: clampFloat(raw.deEsserDb, -12, 0, DEFAULT_VOICE_PREFS.deEsserDb),
    noiseGateOn: typeof raw.noiseGateOn === 'boolean' ? raw.noiseGateOn : true,
    gateThresholdDb: clampInt(raw.gateThresholdDb, -75, -18, DEFAULT_VOICE_PREFS.gateThresholdDb),
    webrtcNs: typeof raw.webrtcNs === 'boolean' ? raw.webrtcNs : false,
    echoCancel: typeof raw.echoCancel === 'boolean' ? raw.echoCancel : false,
    autoGain: typeof raw.autoGain === 'boolean' ? raw.autoGain : false,
    selectedDeviceId: typeof raw.selectedDeviceId === 'string' ? raw.selectedDeviceId : '',
    selectedDeviceLabel: typeof raw.selectedDeviceLabel === 'string' ? raw.selectedDeviceLabel.slice(0, 120) : '',
    selectedOutputId: typeof raw.selectedOutputId === 'string' ? raw.selectedOutputId : '',
    bridgeAutoOn: typeof raw.bridgeAutoOn === 'boolean' ? raw.bridgeAutoOn : false,
    autoStartBridge: typeof raw.autoStartBridge === 'boolean' ? raw.autoStartBridge : false,
    hotkeysEnabled: typeof raw.hotkeysEnabled === 'boolean' ? raw.hotkeysEnabled : true,
    vizMode: raw.vizMode === 'spectrum' ? 'spectrum' : 'waveform'
  };
}

export function isVirtualCableLabel(label) {
  return VIRTUAL_CABLE_RE.test(String(label || ''));
}

export function isGpuMicLabel(label) {
  return GPU_MIC_RE.test(String(label || ''));
}

export function dbToGain(db) {
  const n = Number(db);
  if (!Number.isFinite(n)) return 1;
  return Math.pow(10, Math.max(-60, Math.min(24, n)) / 20);
}

export function rmsToDb(rms) {
  if (!Number.isFinite(rms) || rms <= 0.00001) return -90;
  return Math.max(-90, Math.min(0, 20 * Math.log10(rms)));
}

/**
 * GPU-first processing engine resolver.
 * Priority:
 *  1. Hardware GPU offload (NVIDIA Broadcast CUDA/Tensor Cores on RTX, AMD Noise Suppression GPU Compute on RX)
 *     when available — offloads neural denoising to GPU and bypasses CPU RNNoise (0% neural CPU).
 *  2. Discrete GPU compute capability reporting (CUDA / DirectML / Vulkan via backend classification or WebGPU adapter)
 *     so users see honest hardware acceleration status while running ultra-light zero-GC CPU RNNoise WASM fallback.
 *  3. Pure CPU RNNoise WASM AudioWorklet fallback when no compatible discrete GPU is detected.
 */
export function resolveProcessingEngine({
  enginePref = 'auto',
  gpuName = '',
  hasTensorCoreGpu = false,
  hasAmdRx = false,
  gpuHardware = null,
  webGpuAdapter = null,
  installedOptions = [],
  inputDevices = [],
  selectedDeviceId = ''
} = {}) {
  const hasNvidiaInstalled = installedOptions.some((o) => o.id === 'nvidia_broadcast' && o.installed);
  const hasAmdInstalled = installedOptions.some((o) => o.id === 'amd_noise_suppression' && o.installed);
  const selectedMic = inputDevices.find((d) => d.deviceId === selectedDeviceId);
  const selectedIsGpuMic = Boolean(selectedMic && isGpuMicLabel(selectedMic.label));
  const anyGpuMic = inputDevices.find((d) => isGpuMicLabel(d.label));

  const isDiscreteGpu = Boolean(
    gpuHardware?.isDiscreteGpu ||
    hasTensorCoreGpu ||
    hasAmdRx ||
    (webGpuAdapter?.available && !webGpuAdapter.isFallback)
  );
  const gpuAvailable = hasNvidiaInstalled || hasAmdInstalled || Boolean(anyGpuMic);
  const vendorLabel = hasNvidiaInstalled || /nvidia broadcast|rtx voice/i.test(anyGpuMic?.label || '')
    ? 'NVIDIA Broadcast (CUDA / Tensor Cores)'
    : hasAmdInstalled || /amd noise|amd streaming/i.test(anyGpuMic?.label || '')
      ? 'AMD Noise Suppression (GPU Compute)'
      : '';
  const detectedBackend = hasNvidiaInstalled || hasTensorCoreGpu
    ? 'cuda_tensor'
    : hasAmdInstalled || hasAmdRx
      ? 'amd_compute'
      : isDiscreteGpu
        ? 'directml_vulkan'
        : 'cpu_wasm';

  if (enginePref === 'cpu_rnnoise') {
    return {
      mode: 'cpu_rnnoise',
      useCpuRnnoise: true,
      gpuAvailable,
      gpuOffloadActive: false,
      isDiscreteGpu,
      computeBackend: 'cpu_wasm',
      backendLabel: 'CPU RNNoise WASM (Manual)',
      label: 'CPU RNNoise WASM (Manual)',
      shortLabel: 'CPU RNNoise',
      reason: 'Manually locked to off-thread CPU RNNoise AudioWorklet with zero-GC bitmask ring buffers.',
      suggestedDeviceId: ''
    };
  }

  if ((enginePref === 'auto' || enginePref === 'gpu_only') && gpuAvailable) {
    return {
      mode: 'gpu_hardware',
      useCpuRnnoise: false,
      gpuAvailable: true,
      gpuOffloadActive: true,
      isDiscreteGpu: true,
      computeBackend: detectedBackend,
      backendLabel: vendorLabel,
      label: `GPU Priority: ${vendorLabel}`,
      shortLabel: 'GPU Active',
      reason: selectedIsGpuMic
        ? `Running ${vendorLabel} — CPU RNNoise bypassed (0% neural CPU, zero double-processing, zero gaming stutter).`
        : `Detected ${vendorLabel}. Switch input mic to its virtual device to offload denoising 100% to your GPU (CPU RNNoise bypassed).`,
      suggestedDeviceId: anyGpuMic?.deviceId || ''
    };
  }

  if (isDiscreteGpu) {
    const hwLabel = hasTensorCoreGpu
      ? 'RTX CUDA / Tensor Cores detected'
      : hasAmdRx
        ? 'AMD RX GPU Compute detected'
        : webGpuAdapter?.label
          ? `WebGPU Discrete (${webGpuAdapter.label})`
          : `${gpuName || 'Discrete GPU'} (DirectML / Vulkan)`;
    return {
      mode: 'cpu_rnnoise_fallback',
      useCpuRnnoise: true,
      gpuAvailable: false,
      gpuOffloadActive: false,
      isDiscreteGpu: true,
      computeBackend: detectedBackend,
      backendLabel: hwLabel,
      label: 'Discrete GPU Ready · CPU RNNoise Active',
      shortLabel: enginePref === 'gpu_only' ? 'GPU Pending' : 'CPU Fallback',
      reason: hasTensorCoreGpu
        ? 'RTX discrete GPU detected (CUDA/Tensor ready). Install NVIDIA Broadcast for 0% CPU offload; running zero-GC CPU RNNoise AudioWorklet until enabled.'
        : hasAmdRx
          ? 'AMD RX discrete GPU detected (GPU Compute/DirectML ready). Enable AMD Noise Suppression in Adrenalin for 0% CPU offload; running zero-GC CPU RNNoise now.'
          : `${hwLabel} detected — native browser audio graphs cannot bind raw CUDA/DirectML kernels without a driver. Running ultra-light off-thread CPU RNNoise fallback.`,
      suggestedDeviceId: ''
    };
  }

  return {
    mode: 'cpu_rnnoise_fallback',
    useCpuRnnoise: true,
    gpuAvailable: false,
    gpuOffloadActive: false,
    isDiscreteGpu: false,
    computeBackend: 'cpu_wasm',
    backendLabel: 'CPU RNNoise WASM (AudioWorklet)',
    label: 'CPU RNNoise WASM (No Discrete GPU)',
    shortLabel: 'CPU Fallback',
    reason: 'No compatible discrete GPU suppressor detected — running optimized off-thread CPU RNNoise WASM with power-of-2 ring buffers (~1% single core).',
    suggestedDeviceId: ''
  };
}

/**
 * Pure 2-step calibration math (Quiet floor 3s + Normal speaking 3s).
 * Computes:
 *  - noiseGateDb (margin above ambient floor)
 *  - recommendedInputGainDb (aiming for clean -12 dBFS voice peak)
 *  - discordSensitivityDb (threshold to paste into Discord)
 */
export function computeTwoStepCalibration(quietSamplesDb = [], speechSamplesDb = []) {
  const qSorted = quietSamplesDb.filter(Number.isFinite).sort((a, b) => a - b);
  const sSorted = speechSamplesDb.filter(Number.isFinite).sort((a, b) => a - b);

  const rawFloor = qSorted.length > 0 ? qSorted[Math.floor(qSorted.length * 0.75)] : -62;
  const rawPeak = sSorted.length > 0 ? sSorted[Math.floor(sSorted.length * 0.9)] : -18;

  const noiseFloorDb = Math.max(-90, Math.min(-25, Math.round(rawFloor)));
  const speechPeakDb = Math.max(noiseFloorDb + 6, Math.min(0, Math.round(rawPeak)));
  const snrDb = Math.max(0, speechPeakDb - noiseFloorDb);

  const gateMargin = Math.max(6, Math.min(12, Math.round(snrDb * 0.28)));
  const gateDb = Math.max(-75, Math.min(-18, noiseFloorDb + gateMargin));

  // Target -12 dBFS speech peak for clean broadcast headroom without clipping
  const rawGainTrim = -12 - speechPeakDb;
  const recommendedGainDb = Math.max(-6, Math.min(12, Math.round(rawGainTrim * 2) / 2));

  let rating = 'Quiet room';
  if (noiseFloorDb >= -42) rating = 'Loud room (fan / AC / keyboard)';
  else if (noiseFloorDb >= -55) rating = 'Moderate ambient noise';

  let voiceLevelRating = 'Balanced level';
  if (speechPeakDb < -28) voiceLevelRating = 'Too quiet — adding gain trim';
  else if (speechPeakDb > -6) voiceLevelRating = 'Hot signal — trimming gain down';

  return {
    noiseFloorDb,
    speechPeakDb,
    snrDb,
    recommendedGateDb: gateDb,
    recommendedGainDb,
    discordSensitivityDb: gateDb,
    rating,
    voiceLevelRating
  };
}

export function sanitizePresetName(name, fallback = 'My Preset') {
  const cleaned = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 28);
  return cleaned || fallback;
}

export function extractPresetSettings(prefs = {}) {
  const s = sanitizeVoicePrefs(prefs);
  return {
    rnnoiseOn: s.rnnoiseOn,
    rnnoiseStrength: s.rnnoiseStrength,
    toneGuardOn: s.toneGuardOn,
    tonePreserve: s.tonePreserve,
    autoLevelOn: s.autoLevelOn,
    inputGainDb: s.inputGainDb,
    limiterOn: s.limiterOn,
    highPassOn: s.highPassOn,
    highPassHz: s.highPassHz,
    eqOn: s.eqOn,
    eqLowDb: s.eqLowDb,
    eqMidDb: s.eqMidDb,
    eqHighDb: s.eqHighDb,
    deEsserOn: s.deEsserOn,
    deEsserDb: s.deEsserDb,
    noiseGateOn: s.noiseGateOn,
    gateThresholdDb: s.gateThresholdDb
  };
}

export function sanitizeCustomPresets(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const id = typeof item.id === 'string' && CUSTOM_PRESET_ID_RE.test(item.id)
      ? item.id
      : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      label: sanitizePresetName(item.label, 'Custom Preset'),
      desc: 'Saved custom profile',
      custom: true,
      ...extractPresetSettings(item)
    });
    if (out.length >= MAX_CUSTOM_PRESETS) break;
  }
  return out;
}

export function createCustomPreset(name, prefs, suffix = Date.now().toString(36)) {
  const safeSuffix = String(suffix || Date.now().toString(36)).replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'p1';
  return {
    id: `custom:${safeSuffix}`,
    label: sanitizePresetName(name, 'Custom Preset'),
    desc: 'Saved custom profile',
    custom: true,
    ...extractPresetSettings(prefs)
  };
}

function normalizeMicLabel(label) {
  return String(label || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Matches a previously selected USB/audio microphone after unplug & replug.
 * Falls back to normalized label matching because browsers may rotate deviceId on reconnect.
 */
export function matchReconnectMic(devices = [], targetDeviceId = '', targetDeviceLabel = '') {
  const mics = Array.isArray(devices) ? devices.filter((d) => d && d.deviceId) : [];
  if (mics.length === 0) return null;
  if (targetDeviceId) {
    const exact = mics.find((d) => d.deviceId === targetDeviceId);
    if (exact) return exact;
  }
  const normTarget = normalizeMicLabel(targetDeviceLabel);
  if (normTarget && normTarget !== 'default') {
    const byLabel = mics.find((d) => normalizeMicLabel(d.label) === normTarget);
    if (byLabel) return byLabel;
  }
  return null;
}

/**
 * Checks whether the live AudioContext, microphone track, or Windows default mic
 * deviates from the 48 kHz studio/Discord/RNNoise standard.
 */
export function checkSampleRateMismatch({ contextRateHz = null, trackRateHz = null, windowsDefaultRateHz = null } = {}) {
  const expectedHz = 48000;
  const candidates = [
    { source: 'Microphone hardware', hz: Number(trackRateHz) },
    { source: 'Audio engine', hz: Number(contextRateHz) },
    { source: 'Windows default mic', hz: Number(windowsDefaultRateHz) }
  ];
  for (const c of candidates) {
    if (Number.isFinite(c.hz) && c.hz > 0 && Math.abs(c.hz - expectedHz) > 50) {
      const actualKhz = (c.hz / 1000).toFixed(c.hz % 1000 === 0 ? 0 : 1);
      return {
        mismatch: true,
        expectedHz,
        actualHz: Math.round(c.hz),
        source: c.source,
        title: `${c.source} is running at ${actualKhz} kHz (48 kHz recommended)`,
        fix: 'Switch your mic format to 48000 Hz in Windows Sound settings to avoid extra resampling delay and choppy voice.'
      };
    }
  }
  return {
    mismatch: false,
    expectedHz,
    actualHz: expectedHz,
    source: '',
    title: '',
    fix: ''
  };
}

/**
 * Serializes custom voice presets to a portable, versioned JSON document.
 */
export function exportPresetsJson(customPresets = []) {
  const safeList = sanitizeCustomPresets(customPresets);
  return JSON.stringify({
    format: 'skullneel-voice-presets',
    version: 1,
    exportedAt: new Date().toISOString(),
    presets: safeList.map((p) => ({
      label: p.label,
      ...extractPresetSettings(p)
    }))
  }, null, 2);
}

/**
 * Parses and sanitizes an imported preset JSON document, merging cleanly with
 * existing custom presets while preventing ID/name collisions and enforcing the max-12 cap.
 */
export function parseImportedPresetsJson(jsonText, existingPresets = []) {
  if (typeof jsonText !== 'string' || !jsonText.trim()) {
    return { ok: false, error: 'Preset file is empty.', presets: [], addedCount: 0 };
  }
  if (jsonText.length > 100_000) {
    return { ok: false, error: 'Preset file is too large (max 100 KB).', presets: [], addedCount: 0 };
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { ok: false, error: 'Invalid JSON file format.', presets: [], addedCount: 0 };
  }

  const rawItems = Array.isArray(parsed)
    ? parsed
    : (parsed && Array.isArray(parsed.presets) ? parsed.presets : null);
  if (!rawItems || rawItems.length === 0) {
    return { ok: false, error: 'No presets found in file.', presets: [], addedCount: 0 };
  }

  const base = sanitizeCustomPresets(existingPresets);
  const existingLabels = new Set(base.map((p) => p.label.toLowerCase()));
  const existingIds = new Set(base.map((p) => p.id));
  const merged = [...base];
  let addedCount = 0;

  for (let i = 0; i < rawItems.length; i += 1) {
    if (merged.length >= MAX_CUSTOM_PRESETS) break;
    const item = rawItems[i];
    if (!item || typeof item !== 'object') continue;
    const baseLabel = sanitizePresetName(item.label || item.name, '');
    if (!baseLabel) continue;

    // Collision-safe label suffixing (e.g., "Stream" -> "Stream (2)")
    let finalLabel = baseLabel;
    if (existingLabels.has(finalLabel.toLowerCase())) {
      let n = 2;
      while (n < 99) {
        const suffix = ` (${n})`;
        const candidate = `${baseLabel.slice(0, 28 - suffix.length)}${suffix}`;
        if (!existingLabels.has(candidate.toLowerCase())) {
          finalLabel = candidate;
          break;
        }
        n += 1;
      }
      if (existingLabels.has(finalLabel.toLowerCase())) continue;
    }

    const baseSuffix = `${Date.now().toString(36)}_${i}`;
    let created = createCustomPreset(finalLabel, item, baseSuffix);
    if (existingIds.has(created.id)) {
      created = createCustomPreset(finalLabel, item, `${baseSuffix}x`);
    }
    existingLabels.add(finalLabel.toLowerCase());
    existingIds.add(created.id);
    merged.push(created);
    addedCount += 1;
  }

  if (addedCount === 0) {
    const capHit = base.length >= MAX_CUSTOM_PRESETS;
    return {
      ok: false,
      error: capHit ? `Custom preset limit reached (max ${MAX_CUSTOM_PRESETS}). Delete one to import.` : 'No valid presets found in file.',
      presets: base,
      addedCount: 0
    };
  }

  return { ok: true, error: '', presets: merged, addedCount };
}


