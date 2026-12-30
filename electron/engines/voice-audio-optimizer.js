/**
 * Universal Windows Mic & Audio Hygiene Engine (100% User-Mode, All-GPU Safe).
 *
 * Works identically on NVIDIA RTX, GTX, AMD Radeon, Intel Arc/iGPU, and CPU-only rigs.
 * - Reads & safely updates Windows Communications Ducking (`UserDuckingPreference`)
 *   under HKCU (no admin required, recorded in Config Ledger for independent revert).
 * - Checks Windows microphone privacy permission status under HKCU ConsentStore (read-only).
 * - Queries active audio input device name via read-only Windows CIM (`Win32_SoundDevice`) when available.
 * - Reports vendor-agnostic noise-suppression options with official HTTPS links
 *   (detects installed companions purely via filesystem existence — zero drivers, zero hooks, zero silent installs).
 * - Provides pure helper logic to compute Discord Input Sensitivity (dB) from a
 *   measured noise-floor RMS reading inside the in-app CPU Voice Input Studio.
 */

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const configLedger = require('./config-ledger');
const { resolveSystemBinary } = require('./engine-utils');

const execFileAsync = promisify(execFile);

const AUDIO_LEDGER_KIND = 'audio_setting';
const DUCKING_LEDGER_ID = `${AUDIO_LEDGER_KIND}:comms_ducking`;
const DUCKING_REG_KEY = 'HKCU\\Software\\Microsoft\\Multimedia\\Audio';
const DUCKING_REG_VALUE = 'UserDuckingPreference';
const DEFAULT_WINDOWS_DUCKING = 2; // Windows factory default: Reduce volume by 50%

const MIC_CONSENT_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone';
const MIC_NONPACKAGED_KEY = `${MIC_CONSENT_KEY}\\NonPackaged`;

// Windows UserDuckingPreference enum: 0 = Mute, 1 = Reduce 80%, 2 = Reduce 50%, 3 = Do nothing
const DUCKING_LABELS = Object.freeze({
  0: 'Mute all other sounds',
  1: 'Reduce volume by 80%',
  2: 'Reduce volume by 50% (Windows default)',
  3: 'Do nothing (recommended)'
});

const VOICE_TROUBLESHOOTING_CHECKLIST = Object.freeze([
  {
    id: 'robotic-choppy',
    symptom: 'Robotic or choppy voice',
    cause: 'Router mishandling DSCP QoS tags or sample-rate mismatch.',
    fix: 'Disable "Quality of Service High Packet Priority" in Discord → Voice & Video, and match your mic to 48 kHz in Windows Sound.'
  },
  {
    id: 'double-suppression',
    symptom: 'Words cut off or underwater sound',
    cause: 'Two noise suppressors stacked (e.g., Discord Krisp + Sonar / Equalizer APO / Broadcast).',
    fix: 'Run only one noise suppressor at a time. Set Discord Noise Suppression to None when using an external mic filter.'
  },
  {
    id: 'too-quiet-hiss',
    symptom: 'Mic too quiet or loud background hiss',
    cause: 'Low Windows input slider paired with high analog Mic Boost (+20/+30 dB).',
    fix: 'Set Windows input level to 80–95% and keep Mic Boost at 0 dB before running noise suppression.'
  },
  {
    id: 'echo-leak',
    symptom: 'Friends hear game or call echo',
    cause: 'Open-back headphones or speakers bleeding into the mic, or headset crosstalk.',
    fix: 'Enable Echo Cancellation when using speakers; disable it with closed-back headphones for cleaner voice dynamics.'
  },
  {
    id: 'wrong-input',
    symptom: 'No audio in Discord or wrong mic',
    cause: 'Windows switched default communication device or blocked desktop mic access.',
    fix: 'Allow microphone access in Windows Privacy settings, then explicitly pick your mic (not "Default") in Discord.'
  }
]);

/**
 * Pure helper: classify GPU hardware capability for GPU-first noise suppression routing.
 * Detects discrete GPUs across NVIDIA (RTX/GTX/Quadro), AMD (RX/Radeon Pro), and Intel Arc.
 */
function classifyGpuHardware(gpuInfo = null) {
  const gpuName = String(gpuInfo?.name || '').trim();
  const isRtx = /\b(rtx\s*\d{4}|rtx\s+a\d{3,4}|quadro\s+rtx)\b/i.test(gpuName);
  const isNvidiaDiscrete = isRtx || /\b(gtx\s*\d{3,4}|titan|quadro|geforce)\b/i.test(gpuName);
  const isAmdRx = /\b(radeon\s+rx|rx\s*[6789]\d{3})/i.test(gpuName);
  const isAmdDiscrete = isAmdRx || /\b(radeon\s+rx|radeon\s+pro|rx\s*[45]\d{3})\b/i.test(gpuName);
  const isIntelArc = /\bintel.*arc\s*[ab]\d{3}/i.test(gpuName);
  const isDiscreteGpu = isNvidiaDiscrete || isAmdDiscrete || isIntelArc;

  let vendor = 'unknown';
  if (isNvidiaDiscrete) vendor = 'nvidia';
  else if (isAmdDiscrete) vendor = 'amd';
  else if (isIntelArc || /\bintel\b/i.test(gpuName)) vendor = 'intel';

  let preferredBackend = 'cpu_wasm';
  let backendLabel = 'CPU RNNoise WASM';
  if (isRtx) {
    preferredBackend = 'cuda_tensor';
    backendLabel = 'CUDA / Tensor Cores (NVIDIA Broadcast)';
  } else if (isAmdRx) {
    preferredBackend = 'amd_compute';
    backendLabel = 'AMD GPU Compute (Adrenalin / DirectML)';
  } else if (isDiscreteGpu) {
    preferredBackend = 'directml_vulkan';
    backendLabel = 'DirectML / Vulkan Discrete GPU';
  }

  return {
    gpuName: gpuName || 'Generic / Unknown GPU',
    vendor,
    isDiscreteGpu,
    isRtx,
    isAmdRx,
    isIntelArc,
    preferredBackend,
    backendLabel,
    supportsVendorOffload: isRtx || isAmdRx
  };
}

/**
 * Pure helper: classify GPU vendor & return honest universal voice-cleanup options
 * with official trusted HTTPS links.
 */
function buildVoiceCompanionGuidance(gpuInfo = null, installedTools = {}) {
  const hw = classifyGpuHardware(gpuInfo);
  const gpuName = hw.gpuName;
  const isRtx = hw.isRtx;
  const isAmdRx = hw.isAmdRx;

  const options = [
    {
      id: 'inapp_rnnoise_studio',
      title: 'In-App CPU Noise Suppression Studio',
      tier: 'universal',
      worksOn: 'All rigs (RTX, GTX, AMD, Intel, CPU-only)',
      installed: true,
      officialUrl: '',
      summary: 'Real-time local microphone DSP (high-pass rumble filter, voice clarity EQ, adaptive soft gate, limiter, waveform/spectrum view, A/B live monitor & 5s sample test). Zero uploads, zero drivers.'
    },
    {
      id: 'discord_krisp',
      title: 'Discord Built-In Krisp Suppression',
      tier: 'universal',
      worksOn: 'All rigs (CPU-based inside Discord)',
      installed: true,
      officialUrl: 'https://support.discord.com/hc/en-us/articles/360040843952-Krisp-FAQ',
      summary: 'Free built-in AI voice isolation under Discord → Voice & Video → Noise Suppression. Best zero-install baseline for any GPU.'
    }
  ];

  if (isRtx || installedTools.nvidiaBroadcast) {
    options.push({
      id: 'nvidia_broadcast',
      title: 'NVIDIA Broadcast',
      tier: 'vendor',
      worksOn: 'NVIDIA GeForce RTX GPUs',
      installed: Boolean(installedTools.nvidiaBroadcast),
      officialUrl: 'https://www.nvidia.com/en-us/geforce/broadcasting/broadcast-app/',
      summary: installedTools.nvidiaBroadcast
        ? 'Detected on this rig — ideal Tensor-core mic cleanup when RTX is available.'
        : 'Optional vendor tool for RTX rigs if you want studio room-echo removal beyond CPU suppression.'
    });
  }

  if (isAmdRx || installedTools.amdNoiseSuppression) {
    options.push({
      id: 'amd_noise_suppression',
      title: 'AMD Noise Suppression',
      tier: 'vendor',
      worksOn: 'AMD Radeon RX 6000+ / Ryzen AI',
      installed: Boolean(installedTools.amdNoiseSuppression),
      officialUrl: 'https://www.amd.com/en/technologies/software-noise-suppression',
      summary: installedTools.amdNoiseSuppression
        ? 'Detected inside AMD Software.'
        : 'Included in AMD Software: Adrenalin Edition on supported RX GPUs.'
    });
  }

  options.push(
    {
      id: 'vb_cable_bridge',
      title: 'VB-CABLE Virtual Mic Bridge (for Discord Input)',
      tier: 'universal',
      worksOn: 'All rigs (signed Windows driver, free)',
      installed: Boolean(installedTools.vbCable),
      officialUrl: 'https://vb-audio.com/Cable/',
      summary: installedTools.vbCable
        ? 'Virtual audio cable detected — select "CABLE Input" in Voice Input Studio and pick "CABLE Output" as your Discord Input Device.'
        : 'Optional free signed virtual cable so Discord can select your customized Voice Input Studio mic directly while keeping this suite 100% driver-free and anti-cheat safe.'
    },
    {
      id: 'equalizer_apo_rnnoise',
      title: 'Equalizer APO + RNNoise VST',
      tier: 'universal',
      worksOn: 'All rigs (low-CPU open-source)',
      installed: Boolean(installedTools.equalizerApo),
      officialUrl: 'https://sourceforge.net/projects/equalizerapo/',
      summary: installedTools.equalizerApo
        ? 'Equalizer APO detected — ready for open-source RNNoise VST system-wide mic cleanup.'
        : 'Open-source low-CPU option if you want system-wide RNNoise across every app (not just Discord).'
    },
    {
      id: 'steelseries_sonar',
      title: 'SteelSeries GG Sonar (ClearCast AI)',
      tier: 'universal',
      worksOn: 'All rigs (any headset/mic)',
      installed: Boolean(installedTools.steelseriesSonar),
      officialUrl: 'https://steelseries.com/gg/sonar',
      summary: installedTools.steelseriesSonar
        ? 'SteelSeries GG detected — ClearCast AI works on any microphone and any GPU.'
        : 'Free cross-brand mic EQ & noise suppression suite that runs on GTX, RTX, AMD, and Intel rigs.'
    }
  );

  return {
    gpuName: gpuName || 'Generic / Unknown GPU',
    hasTensorCoreGpu: isRtx,
    hasAmdRx: isAmdRx,
    gpuHardware: hw,
    options
  };
}

/**
 * Pure helper: convert measured room noise-floor & voice peak RMS into a recommended
 * Discord manual Input Sensitivity threshold (dB).
 */
function recommendDiscordSensitivityDb(noiseFloorDb = -65, speechPeakDb = -18) {
  const floor = Math.max(-90, Math.min(-20, Number(noiseFloorDb) || -65));
  const speech = Math.max(floor + 6, Math.min(0, Number(speechPeakDb) || -18));
  const margin = Math.max(6, Math.min(12, Math.round((speech - floor) * 0.28)));
  const recommendedDb = Math.max(-75, Math.min(-15, Math.round(floor + margin)));
  let noiseRating = 'Quiet room';
  if (floor >= -42) noiseRating = 'Loud background (fan / keyboard / AC)';
  else if (floor >= -55) noiseRating = 'Moderate background noise';
  return {
    noiseFloorDb: Math.round(floor),
    speechPeakDb: Math.round(speech),
    recommendedDb,
    noiseRating,
    advice: `Set Discord Input Sensitivity to ${recommendedDb} dB (about ${margin} dB above your room floor of ${Math.round(floor)} dB).`
  };
}

function detectInstalledAudioCompanions(env = process.env, fsMod = fs) {
  const pf = env.ProgramFiles || 'C:\\Program Files';
  const pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const exists = (p) => {
    try { return Boolean(p && fsMod.existsSync(p)); } catch { return false; }
  };
  return {
    nvidiaBroadcast: exists(path.join(pf, 'NVIDIA Corporation', 'NVIDIA Broadcast', 'NVIDIA Broadcast.exe')),
    amdNoiseSuppression: exists(path.join(pf, 'AMD', 'CNext', 'CNext', 'RadeonSoftware.exe')),
    vbCable:
      exists(path.join(pf, 'VB', 'CABLE', 'VBCABLE_ControlPanel.exe')) ||
      exists(path.join(pf86, 'VB', 'CABLE', 'VBCABLE_ControlPanel.exe')) ||
      exists(path.join(pf, 'VB', 'Voicemeeter', 'voicemeeter.exe')) ||
      exists(path.join(pf86, 'VB', 'Voicemeeter', 'voicemeeter.exe')),
    equalizerApo: exists(path.join(pf, 'EqualizerAPO', 'Configurator.exe')),
    steelseriesSonar: exists(path.join(pf, 'SteelSeries', 'GG', 'SteelSeriesGG.exe')) || exists(path.join(pf86, 'SteelSeries', 'GG', 'SteelSeriesGG.exe'))
  };
}

async function queryRegString(key, valueName) {
  const regExe = resolveSystemBinary('reg.exe');
  const { stdout } = await execFileAsync(regExe, ['query', key, '/v', valueName], { timeout: 2500, windowsHide: true });
  const m = String(stdout || '').match(/REG_SZ\s+(.+)/i);
  return m ? m[1].trim() : '';
}

async function readMicPrivacyStatus(deps = {}) {
  if (typeof deps.readMicPrivacy === 'function') {
    return deps.readMicPrivacy();
  }
  if (process.platform !== 'win32') {
    return {
      status: 'unknown',
      appAccess: 'unknown',
      desktopAppAccess: 'unknown',
      label: 'Check in Privacy Settings',
      detail: 'Windows microphone consent store is only readable on Windows.',
      msSettingsUri: 'ms-settings:privacy-microphone'
    };
  }
  try {
    let appVal = '';
    let desktopVal = '';
    try { appVal = (await queryRegString(MIC_CONSENT_KEY, 'Value')).toLowerCase(); } catch {}
    try { desktopVal = (await queryRegString(MIC_NONPACKAGED_KEY, 'Value')).toLowerCase(); } catch {}

    const appAccess = appVal === 'allow' || appVal === 'deny' ? appVal : 'unknown';
    const desktopAppAccess = desktopVal === 'allow' || desktopVal === 'deny' ? desktopVal : 'unknown';
    let status = 'unknown';
    let label = 'Check in Privacy Settings';
    let detail = 'Confirm desktop apps (Discord & this suite) are allowed to access your microphone.';

    if (appAccess === 'deny' || desktopAppAccess === 'deny') {
      status = 'deny';
      label = desktopAppAccess === 'deny' ? 'Blocked for desktop apps' : 'Blocked globally';
      detail = 'Windows is blocking microphone access. Enable access in Privacy Settings so Discord and the Voice Studio can hear your mic.';
    } else if (appAccess === 'allow' && desktopAppAccess === 'allow') {
      status = 'allow';
      label = 'Allowed (Apps & Desktop)';
      detail = 'Windows permits desktop apps like Discord and the Voice Input Studio to access your microphone.';
    } else if (appAccess === 'allow') {
      status = 'allow';
      label = 'Allowed';
      detail = 'Global microphone access is enabled; verify "Let desktop apps access your microphone" if Discord stays muted.';
    }

    return { status, appAccess, desktopAppAccess, label, detail, msSettingsUri: 'ms-settings:privacy-microphone' };
  } catch {
    return {
      status: 'unknown',
      appAccess: 'unknown',
      desktopAppAccess: 'unknown',
      label: 'Check in Privacy Settings',
      detail: 'Could not read Windows microphone consent settings.',
      msSettingsUri: 'ms-settings:privacy-microphone'
    };
  }
}

async function readDefaultMicDevice(deps = {}) {
  if (typeof deps.readDefaultMic === 'function') {
    return deps.readDefaultMic();
  }
  if (process.platform !== 'win32') {
    return {
      name: 'Unavailable outside Windows',
      sampleRateHz: null,
      source: 'none'
    };
  }
  try {
    const psExe = resolveSystemBinary('powershell.exe');
    const cmd = "$d = Get-CimInstance Win32_SoundDevice -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'OK' -and ($_.Name -match 'Mic|Microphone|Audio|Headset|USB|Realtek|Blue|Yeti|HyperX|Razer|Elgato|Shure|Focusrite|Rode') } | Select-Object -First 1 -ExpandProperty Name; if ($d) { $d }";
    const { stdout } = await execFileAsync(psExe, ['-NoProfile', '-NonInteractive', '-Command', cmd], { timeout: 3500, windowsHide: true });
    const name = String(stdout || '').trim().split(/\r?\n/)[0]?.trim() || '';
    return {
      name: name || 'Check Windows Sound Settings',
      sampleRateHz: null,
      source: name ? 'win32_sounddevice' : 'none'
    };
  } catch {
    return {
      name: 'Check Windows Sound Settings',
      sampleRateHz: null,
      source: 'none'
    };
  }
}

async function readDuckingPreference(deps = {}) {
  if (typeof deps.readDuckingReg === 'function') {
    return deps.readDuckingReg();
  }
  if (process.platform !== 'win32') {
    return { supported: true, value: DEFAULT_WINDOWS_DUCKING, isDefault: true, label: DUCKING_LABELS[DEFAULT_WINDOWS_DUCKING] };
  }
  try {
    const regExe = resolveSystemBinary('reg.exe');
    const { stdout } = await execFileAsync(regExe, ['query', DUCKING_REG_KEY, '/v', DUCKING_REG_VALUE], { timeout: 3000, windowsHide: true });
    const m = String(stdout || '').match(/REG_DWORD\s+0x([0-9a-f]+)/i);
    if (m) {
      const val = parseInt(m[1], 16);
      if (val >= 0 && val <= 3) {
        return { supported: true, value: val, isDefault: val === DEFAULT_WINDOWS_DUCKING, label: DUCKING_LABELS[val] };
      }
    }
    return { supported: true, value: DEFAULT_WINDOWS_DUCKING, isDefault: true, label: DUCKING_LABELS[DEFAULT_WINDOWS_DUCKING] };
  } catch {
    return { supported: true, value: DEFAULT_WINDOWS_DUCKING, isDefault: true, label: DUCKING_LABELS[DEFAULT_WINDOWS_DUCKING] };
  }
}

async function writeDuckingPreference(value, deps = {}) {
  const target = Math.round(Number(value));
  if (!Number.isFinite(target) || target < 0 || target > 3) {
    return { ok: false, error: 'Ducking preference must be 0, 1, 2, or 3.' };
  }
  if (typeof deps.writeDuckingReg === 'function') {
    await deps.writeDuckingReg(target);
    return { ok: true, value: target };
  }
  if (process.platform !== 'win32') {
    return { ok: true, value: target, simulated: true };
  }
  try {
    const regExe = resolveSystemBinary('reg.exe');
    await execFileAsync(regExe, ['add', DUCKING_REG_KEY, '/v', DUCKING_REG_VALUE, '/t', 'REG_DWORD', '/d', String(target), '/f'], { timeout: 4000, windowsHide: true });
    return { ok: true, value: target };
  } catch (err) {
    return { ok: false, error: err?.message || 'Could not update Windows communications ducking.' };
  }
}

async function getAudioStatus(deps = {}) {
  const ledgerMod = deps.ledger || configLedger;
  const [ducking, micPrivacy, defaultMic] = await Promise.all([
    readDuckingPreference(deps),
    readMicPrivacyStatus(deps),
    readDefaultMicDevice(deps)
  ]);
  const ledger = ledgerMod.readLedger(deps.userDataPath);
  const duckEntry = (ledger.entries || []).find((e) => e.id === DUCKING_LEDGER_ID);
  const companions = detectInstalledAudioCompanions(deps.env || process.env, deps.fs || fs);
  const gpuInfo = Object.prototype.hasOwnProperty.call(deps, 'gpuInfo') ? deps.gpuInfo : null;
  const guidance = buildVoiceCompanionGuidance(gpuInfo, companions);

  const micChecks = [
    {
      id: 'comms_ducking',
      title: 'Windows Communications Ducking',
      status: ducking.value === 3 ? 'optimal' : 'needs_attention',
      currentLabel: DUCKING_LABELS[ducking.value] || DUCKING_LABELS[DEFAULT_WINDOWS_DUCKING],
      targetLabel: DUCKING_LABELS[3],
      detail: 'Prevents Windows from suddenly lowering game, music, or browser volume when joining Discord voice.'
    },
    {
      id: 'mic_privacy',
      title: 'Windows Microphone Privacy Access',
      status: micPrivacy.status === 'allow' ? 'optimal' : micPrivacy.status === 'deny' ? 'needs_attention' : 'advisory',
      currentLabel: micPrivacy.label,
      targetLabel: 'Allowed (Apps & Desktop)',
      detail: micPrivacy.detail,
      msSettingsUri: micPrivacy.msSettingsUri
    },
    {
      id: 'sample_rate_48khz',
      title: 'Default Mic & Sample Rate (48 kHz Recommended)',
      status: 'advisory',
      currentLabel: defaultMic.sampleRateHz ? `${defaultMic.name} · ${defaultMic.sampleRateHz} Hz` : defaultMic.name,
      targetLabel: '24-bit / 48000 Hz',
      detail: 'Discord encodes voice at 48 kHz (Opus). Matching 48 kHz in Windows Sound avoids resampling jitter.',
      msSettingsUri: 'ms-settings:sound'
    },
    {
      id: 'exclusive_mode',
      title: 'Exclusive Mode & Mic Level Sanity',
      status: 'advisory',
      currentLabel: 'Review Properties',
      targetLabel: '80–95% input, Boost 0 dB',
      detail: 'Keep mic boost at 0 dB if possible to avoid amplifying hiss before noise suppression runs.',
      msSettingsUri: 'ms-settings:sound'
    }
  ];

  return {
    ok: true,
    defaultDuckingValue: DEFAULT_WINDOWS_DUCKING,
    ducking: {
      value: ducking.value,
      label: DUCKING_LABELS[ducking.value] || DUCKING_LABELS[DEFAULT_WINDOWS_DUCKING],
      isOptimal: ducking.value === 3,
      isWindowsDefault: ducking.value === DEFAULT_WINDOWS_DUCKING,
      ledger: {
        id: DUCKING_LEDGER_ID,
        hasBaseline: Boolean(duckEntry),
        status: duckEntry?.status || 'none',
        canRevert: Boolean(duckEntry && duckEntry.status === 'modified'),
        originalValue: duckEntry?.originalState?.value ?? null
      }
    },
    micPrivacy,
    defaultMic,
    micChecks,
    troubleshooting: VOICE_TROUBLESHOOTING_CHECKLIST,
    guidance
  };
}

async function setCommunicationsDucking(value, deps = {}) {
  const ledgerMod = deps.ledger || configLedger;
  const target = Math.round(Number(value));
  if (!Number.isFinite(target) || target < 0 || target > 3) {
    return { ok: false, error: 'Ducking value must be between 0 and 3.' };
  }
  const current = await readDuckingPreference(deps);
  const res = await writeDuckingPreference(target, deps);
  if (!res.ok) return res;

  if (!deps.skipLedger) {
    await ledgerMod.recordSuiteChange({
      id: DUCKING_LEDGER_ID,
      kind: AUDIO_LEDGER_KIND,
      target: 'comms_ducking',
      label: 'Windows Communications Ducking',
      category: 'Discord & Audio',
      originalState: { key: 'comms_ducking', value: current.value },
      currentState: { key: 'comms_ducking', value: target },
      reversible: true
    }, deps.userDataPath);
  }

  return { ok: true, value: target, previousValue: current.value, label: DUCKING_LABELS[target] };
}

async function revertAudioSetting(entry, deps = {}) {
  const origVal = entry?.originalState?.value;
  if (!Number.isFinite(Number(origVal))) {
    return { success: false, error: 'Missing original audio baseline.' };
  }
  const res = await writeDuckingPreference(Number(origVal), deps);
  return { success: Boolean(res.ok), error: res.error || '', value: Number(origVal) };
}

module.exports = {
  AUDIO_LEDGER_KIND,
  DUCKING_LEDGER_ID,
  DUCKING_LABELS,
  DEFAULT_WINDOWS_DUCKING,
  VOICE_TROUBLESHOOTING_CHECKLIST,
  classifyGpuHardware,
  buildVoiceCompanionGuidance,
  recommendDiscordSensitivityDb,
  detectInstalledAudioCompanions,
  readMicPrivacyStatus,
  readDefaultMicDevice,
  getAudioStatus,
  setCommunicationsDucking,
  revertAudioSetting
};
