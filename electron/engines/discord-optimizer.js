/**
 * Rig-Independent Discord Optimizer Engine (100% User-Mode).
 *
 * - Auto-detects ONLY actively installed Discord builds (Stable, PTB, Canary) by
 *   checking executables / Update.exe; orphaned %APPDATA% folders are reported
 *   separately under `leftoverChannels` so uninstalled apps are never treated as active.
 * - Creates a first-touch atomic backup (`settings.json.sn_backup.bak`) and preserves
 *   every unknown key in `settings.json`.
 * - Cleans strictly allowlisted Chromium cache subdirectories using confined path
 *   checks and symlink skipping (never touches Local Storage, Session Storage,
 *   IndexedDB, Cookies, or Network).
 * - Provides GPU/VRAM-aware hardware acceleration recommendations for any GPU
 *   (NVIDIA RTX/GTX, AMD Radeon RX, Intel Arc/iGPU, or unknown).
 * - Records every toggle independently in Config Ledger for 1-click per-setting revert.
 * - Closes running Discord gracefully via WM_CLOSE / CloseMainWindow (never silent force-kill).
 */

const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { promisify } = require('util');
const configLedger = require('./config-ledger');
const { writeJsonAtomicSync, resolveSystemBinary } = require('./engine-utils');

const execFileAsync = promisify(execFile);

const DISCORD_LEDGER_KIND = 'discord_setting';

const DISCORD_CHANNELS = Object.freeze([
  {
    id: 'stable',
    name: 'Discord',
    localFolder: 'Discord',
    roamingFolder: 'discord',
    exeName: 'Discord.exe',
    processName: 'Discord.exe'
  },
  {
    id: 'ptb',
    name: 'Discord PTB',
    localFolder: 'DiscordPTB',
    roamingFolder: 'discordptb',
    exeName: 'DiscordPTB.exe',
    processName: 'DiscordPTB.exe'
  },
  {
    id: 'canary',
    name: 'Discord Canary',
    localFolder: 'DiscordCanary',
    roamingFolder: 'discordcanary',
    exeName: 'DiscordCanary.exe',
    processName: 'DiscordCanary.exe'
  }
]);

const SAFE_CACHE_DIRS = Object.freeze([
  'Cache',
  'Code Cache',
  'GPUCache',
  'DawnCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache'
]);

const DISCORD_SETTING_DEFS = Object.freeze({
  hardware_accel: {
    key: 'hardware_accel',
    jsonField: 'HARDWARE_ACCELERATION',
    label: 'Hardware Acceleration',
    description: 'Uses your GPU for smoother UI rendering and video/stream decoding.',
    defaultValue: true
  },
  openh264_enabled: {
    key: 'openh264_enabled',
    jsonField: 'OPENH264_ENABLED',
    label: 'Software OpenH264 Codec (CPU)',
    description: 'Turn off on discrete GPUs with NVENC/AMF/QuickSync so Discord uses GPU hardware encode instead of CPU.',
    defaultValue: true
  },
  minimize_to_tray: {
    key: 'minimize_to_tray',
    jsonField: 'MINIMIZE_TO_TRAY',
    label: 'Minimize to Tray on Close',
    description: 'Turn off so clicking X exits Discord completely and frees RAM.',
    defaultValue: true
  },
  startup: {
    key: 'startup',
    jsonField: 'OPEN_ON_STARTUP',
    label: 'Open Discord on Startup',
    description: 'Turn off to speed up Windows sign-in and reduce idle background memory.',
    defaultValue: true
  }
});

const DISCORD_VOICE_VIDEO_CHECKLIST = Object.freeze([
  {
    id: 'krisp-noise-suppression',
    category: 'Voice',
    title: 'Krisp Double-Suppression Check (Account-Synced)',
    where: 'User Settings → Voice & Video → Noise Suppression',
    recommendation: 'Discord stores Krisp in its encrypted cloud-synced account store, so set Noise Suppression to None manually whenever a GPU vendor mic driver (NVIDIA Broadcast / AMD Noise Suppression) is active.'
  },
  {
    id: 'echo-cancellation',
    category: 'Voice',
    title: 'Echo Cancellation & Automatic Gain Control (AGC)',
    where: 'User Settings → Voice & Video → Voice Processing',
    recommendation: 'Keep Echo Cancellation On with speakers; turn it Off with closed-back headphones. Turn Off AGC if using a dedicated mic.'
  },
  {
    id: 'input-sensitivity',
    category: 'Voice',
    title: 'Manual Input Sensitivity Threshold',
    where: 'User Settings → Voice & Video → Input Sensitivity',
    recommendation: 'Use the Voice Input Studio below to measure your exact room noise floor and set the threshold just above peak background noise.'
  },
  {
    id: 'openh264-codec',
    category: 'Video',
    title: 'OpenH264 & Hardware Video Acceleration',
    where: 'User Settings → Voice & Video → Video Codec',
    recommendation: 'Keep Hardware Acceleration On for discrete GPUs with ≥ 4 GB VRAM; turn Off on low-VRAM or stutter-prone integrated GPUs.'
  },
  {
    id: 'game-overlay',
    category: 'Gaming',
    title: 'Discord In-Game Overlay',
    where: 'User Settings → Game Overlay',
    recommendation: 'Disable if you experience micro-stutters or prefer the suite’s anti-cheat-safe user-mode HUD.'
  },
  {
    id: 'qos-packet-priority',
    category: 'Network',
    title: 'Quality of Service (QoS) High Packet Priority',
    where: 'User Settings → Voice & Video → Quality of Service',
    recommendation: 'Disable if your router mishandles DSCP-tagged packets and causes voice chop or robotic audio.'
  }
]);

function getChannelMeta(channelId) {
  const id = String(channelId || '').trim().toLowerCase();
  return DISCORD_CHANNELS.find((c) => c.id === id) || null;
}

function buildDiscordLedgerId(channelId, settingKey) {
  return `${DISCORD_LEDGER_KIND}:${String(channelId).toLowerCase()}:${String(settingKey)}`;
}

function resolveChannelPaths(meta, env = process.env) {
  const appData = env.APPDATA || '';
  const localAppData = env.LOCALAPPDATA || '';
  const dataDir = appData ? path.join(appData, meta.roamingFolder) : '';
  const localDir = localAppData ? path.join(localAppData, meta.localFolder) : '';
  const updateExePath = localDir ? path.join(localDir, 'Update.exe') : '';
  const settingsPath = dataDir ? path.join(dataDir, 'settings.json') : '';
  const backupPath = settingsPath ? `${settingsPath}.sn_backup.bak` : '';
  return { dataDir, localDir, updateExePath, settingsPath, backupPath };
}

function findDirectExePath(localDir, exeName, fsMod = fs) {
  if (!localDir || !fsMod.existsSync(localDir)) return '';
  try {
    const entries = fsMod.readdirSync(localDir, { withFileTypes: true });
    const appDirs = entries
      .filter((e) => e.isDirectory() && /^app-\d+\.\d+/i.test(e.name))
      .map((e) => e.name)
      .sort()
      .reverse();
    for (const dirName of appDirs) {
      const candidate = path.join(localDir, dirName, exeName);
      if (fsMod.existsSync(candidate)) return candidate;
    }
  } catch {}
  return '';
}

function isIntegratedGpuName(name) {
  const n = String(name || '').toLowerCase();
  return /\b(uhd|hd graphics|iris|radeon\(tm\) graphics|vega\s*\d+\s*mobile|integrated|microsoft basic)\b/.test(n) &&
    !/\b(rtx|gtx|rx\s*\d{3,4}|arc\s+[ab]\d{3})\b/.test(n);
}

/**
 * Pure GPU/VRAM-aware hardware acceleration & hardware video encoder recommendation.
 */
function recommendDiscordHwAccel(gpuInfo) {
  if (!gpuInfo || typeof gpuInfo !== 'object' || !gpuInfo.name) {
    return {
      recommendedValue: null,
      openH264RecommendedValue: null,
      encoder: '',
      encoderLabel: 'Unknown Encoder',
      supportsAv1: false,
      tone: 'info',
      label: 'Check Manually',
      reason: 'Could not read GPU details on this rig. Keep Hardware Acceleration On unless Discord video/UI stutters while gaming.'
    };
  }
  const name = String(gpuInfo.name).trim();
  const vramMb = Number(gpuInfo.vramMb) || 0;
  const vramLabel = vramMb > 0 ? `${Math.round(vramMb / 1024)} GB VRAM` : 'shared/unknown VRAM';

  const isNvidia = /\b(nvidia|geforce|rtx|gtx|quadro|titan)\b/i.test(name);
  const isAmd = /\b(amd|radeon|rx\s*\d{3,4})\b/i.test(name);
  const isIntelArc = /\bintel.*arc\s*[ab]\d{3}/i.test(name);
  const isIntel = isIntelArc || /\bintel\b/i.test(name);

  let encoder = '';
  let encoderLabel = 'Software Encode';
  if (isNvidia) {
    encoder = 'NVENC';
    encoderLabel = 'NVIDIA NVENC';
  } else if (isAmd && /\brx\s*[56789]\d{3}/i.test(name)) {
    encoder = 'AMF';
    encoderLabel = 'AMD AMF';
  } else if (isIntel) {
    encoder = 'QuickSync';
    encoderLabel = isIntelArc ? 'Intel Arc QuickSync' : 'Intel QuickSync';
  }

  const supportsAv1 =
    /\brtx\s*(4\d{3}|5\d{3})\b/i.test(name) ||
    /\brx\s*(7\d{3}|8\d{3}|9\d{3})\b/i.test(name) ||
    isIntelArc;

  const hasDiscreteEncode = Boolean(
    (isNvidia && !/\bgt\s*1030\b/i.test(name) && vramMb !== 2048) ||
    (isAmd && /\brx\s*[56789]\d{3}/i.test(name)) ||
    isIntelArc
  );

  if (isIntegratedGpuName(name)) {
    return {
      recommendedValue: false,
      openH264RecommendedValue: encoder ? false : null,
      encoder,
      encoderLabel,
      supportsAv1,
      tone: 'attention',
      label: 'Recommend Off (Integrated GPU)',
      reason: `${name} shares system memory with games and desktop apps. Turning Hardware Acceleration Off often prevents UI/stream stutters.`
    };
  }
  if (vramMb > 0 && vramMb <= 2048) {
    return {
      recommendedValue: false,
      openH264RecommendedValue: null,
      encoder,
      encoderLabel,
      supportsAv1,
      tone: 'attention',
      label: 'Recommend Off (Low VRAM)',
      reason: `${name} (${vramLabel}) has limited dedicated video memory. Keeping Discord on lightweight rendering leaves more VRAM for games.`
    };
  }
  if (vramMb >= 4096 || /\b(rtx|gtx\s*(?:16|10|9)\d{2}|rx\s*[56789]\d{3}|arc\s+[ab]\d{3})\b/i.test(name)) {
    const encSuffix = supportsAv1 ? `${encoderLabel} + AV1` : encoderLabel;
    return {
      recommendedValue: true,
      openH264RecommendedValue: hasDiscreteEncode ? false : null,
      encoder,
      encoderLabel,
      supportsAv1,
      tone: 'optimal',
      label: `Recommend On (${encSuffix})`,
      reason: `${name} (${vramLabel}) supports ${encSuffix} hardware video encode — turn Software OpenH264 Off to keep streams and UI on your GPU.`
    };
  }
  return {
    recommendedValue: null,
    openH264RecommendedValue: null,
    encoder,
    encoderLabel,
    supportsAv1,
    tone: 'info',
    label: 'Neutral (Test Either)',
    reason: `${name} (${vramLabel}) — keep Hardware Acceleration On for smooth scrolling, or turn Off if you see frame dips during streams.`
  };
}

function readJsonSettingsSafe(settingsPath, fsMod = fs) {
  if (!settingsPath || !fsMod.existsSync(settingsPath)) {
    return { exists: false, valid: true, data: {}, error: '' };
  }
  try {
    const raw = fsMod.readFileSync(settingsPath, 'utf8').replace(/^\uFEFF/, '');
    if (!raw.trim()) return { exists: true, valid: true, data: {}, error: '' };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { exists: true, valid: false, data: {}, error: 'settings.json is not a JSON object.' };
    }
    return { exists: true, valid: true, data: parsed, error: '' };
  } catch (err) {
    return { exists: true, valid: false, data: {}, error: err?.message || 'Malformed settings.json.' };
  }
}

function ensureFirstTouchBackup(settingsPath, backupPath, fsMod = fs) {
  if (!settingsPath || !backupPath) return false;
  if (!fsMod.existsSync(settingsPath)) return false;
  if (fsMod.existsSync(backupPath)) return true;
  try {
    fsMod.copyFileSync(settingsPath, backupPath);
    return true;
  } catch {
    return false;
  }
}

function isConfinedPath(rootDir, candidate) {
  if (!rootDir || !candidate) return false;
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(candidate);
  const prefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
  return resolvedTarget.toLowerCase().startsWith(prefix.toLowerCase());
}

function measureDirSafe(dirPath, fsMod = fs, depth = 0) {
  let bytes = 0;
  let files = 0;
  if (!dirPath || depth > 5 || !fsMod.existsSync(dirPath)) return { bytes, files };
  try {
    const st = fsMod.lstatSync(dirPath);
    if (st.isSymbolicLink() || !st.isDirectory()) return { bytes, files };
    for (const entry of fsMod.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      try {
        const lst = fsMod.lstatSync(full);
        if (lst.isSymbolicLink()) continue;
        if (lst.isDirectory()) {
          const sub = measureDirSafe(full, fsMod, depth + 1);
          bytes += sub.bytes;
          files += sub.files;
        } else if (lst.isFile()) {
          bytes += lst.size;
          files += 1;
        }
      } catch {}
    }
  } catch {}
  return { bytes, files };
}

function measureSafeCache(dataDir, fsMod = fs) {
  let totalBytes = 0;
  let totalFiles = 0;
  const dirs = [];
  if (!dataDir || !fsMod.existsSync(dataDir)) return { totalBytes, totalFiles, dirs };
  for (const name of SAFE_CACHE_DIRS) {
    const target = path.join(dataDir, name);
    if (!isConfinedPath(dataDir, target) || !fsMod.existsSync(target)) continue;
    const stats = measureDirSafe(target, fsMod);
    if (stats.bytes > 0 || stats.files > 0) {
      totalBytes += stats.bytes;
      totalFiles += stats.files;
      dirs.push({ name, path: target, bytes: stats.bytes, files: stats.files });
    }
  }
  return { totalBytes, totalFiles, dirs };
}

function purgeDirContentsSafe(rootDir, dirPath, fsMod = fs, depth = 0) {
  let freedBytes = 0;
  let deletedFiles = 0;
  let skippedLocked = 0;
  if (!isConfinedPath(rootDir, dirPath) || depth > 5 || !fsMod.existsSync(dirPath)) {
    return { freedBytes, deletedFiles, skippedLocked };
  }
  try {
    const st = fsMod.lstatSync(dirPath);
    if (st.isSymbolicLink() || !st.isDirectory()) return { freedBytes, deletedFiles, skippedLocked };
    for (const entry of fsMod.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (!isConfinedPath(rootDir, full)) continue;
      try {
        const lst = fsMod.lstatSync(full);
        if (lst.isSymbolicLink()) continue;
        if (lst.isDirectory()) {
          const sub = purgeDirContentsSafe(rootDir, full, fsMod, depth + 1);
          freedBytes += sub.freedBytes;
          deletedFiles += sub.deletedFiles;
          skippedLocked += sub.skippedLocked;
          try { fsMod.rmdirSync(full); } catch {}
        } else if (lst.isFile()) {
          const size = lst.size;
          fsMod.unlinkSync(full);
          freedBytes += size;
          deletedFiles += 1;
        }
      } catch {
        skippedLocked += 1;
      }
    }
  } catch {
    skippedLocked += 1;
  }
  return { freedBytes, deletedFiles, skippedLocked };
}

async function queryRunningDiscordProcesses(deps = {}) {
  if (typeof deps.queryRunningProcesses === 'function') {
    const res = await deps.queryRunningProcesses();
    return new Set(Array.from(res || []).map((n) => String(n).toLowerCase()));
  }
  if (process.platform !== 'win32') return new Set();
  try {
    const tasklist = resolveSystemBinary('tasklist.exe');
    const { stdout } = await execFileAsync(tasklist, ['/FO', 'CSV', '/NH'], { timeout: 3000, windowsHide: true });
    const found = new Set();
    for (const line of String(stdout || '').split(/\r?\n/)) {
      const m = line.match(/^"([^"]+)"/);
      if (m && /^discord(ptb|canary)?\.exe$/i.test(m[1])) {
        found.add(m[1].toLowerCase());
      }
    }
    return found;
  } catch {
    return new Set();
  }
}

async function queryPrimaryGpuHint(deps = {}) {
  if (Object.prototype.hasOwnProperty.call(deps, 'gpuInfo')) return deps.gpuInfo;
  if (typeof deps.getRigProfile === 'function') {
    try {
      const profile = await deps.getRigProfile();
      const gpus = Array.isArray(profile?.gpus) ? profile.gpus : [];
      const primary = gpus.find((g) => g?.isDiscrete) || gpus[0] || null;
      if (primary?.name) {
        return {
          name: String(primary.name),
          vramMb: Number(primary.vramMb || primary.vramMB || (primary.vramGB ? primary.vramGB * 1024 : 0)) || 0
        };
      }
    } catch {}
  }
  return null;
}

async function scanDiscordInstalls(deps = {}) {
  const fsMod = deps.fs || fs;
  const env = deps.env || process.env;
  const ledgerMod = deps.ledger || configLedger;
  const runningSet = await queryRunningDiscordProcesses(deps);
  const gpuInfo = await queryPrimaryGpuHint(deps);
  const hwRecommendation = recommendDiscordHwAccel(gpuInfo);
  const ledger = ledgerMod.readLedger(deps.userDataPath);
  const ledgerById = new Map((ledger.entries || []).map((e) => [e.id, e]));

  const channels = [];
  const leftoverChannels = [];

  for (const meta of DISCORD_CHANNELS) {
    const paths = resolveChannelPaths(meta, env);
    const directExe = findDirectExePath(paths.localDir, meta.exeName, fsMod);
    const hasUpdateExe = Boolean(paths.updateExePath && fsMod.existsSync(paths.updateExePath));
    const hasDataDir = Boolean(paths.dataDir && fsMod.existsSync(paths.dataDir));
    const hasExecutable = Boolean(directExe || hasUpdateExe);
    if (!hasExecutable && !hasDataDir) continue;

    const running = runningSet.has(meta.processName.toLowerCase());
    const cache = measureSafeCache(paths.dataDir, fsMod);

    if (!hasExecutable) {
      leftoverChannels.push({
        id: meta.id,
        name: meta.name,
        processName: meta.processName,
        installed: false,
        hasExecutable: false,
        installKind: 'leftover_data',
        cacheBytes: cache.totalBytes,
        cacheFiles: cache.totalFiles,
        cacheFolders: cache.dirs.map((d) => d.name)
      });
      continue;
    }

    const settingsInfo = readJsonSettingsSafe(paths.settingsPath, fsMod);
    const settings = Object.values(DISCORD_SETTING_DEFS).map((def) => {
      const hasExplicit = Object.prototype.hasOwnProperty.call(settingsInfo.data, def.jsonField);
      const currentValue = hasExplicit ? Boolean(settingsInfo.data[def.jsonField]) : def.defaultValue;
      const ledgerId = buildDiscordLedgerId(meta.id, def.key);
      const entry = ledgerById.get(ledgerId);
      const origValue = entry?.originalState && Object.prototype.hasOwnProperty.call(entry.originalState, 'value')
        ? entry.originalState.value
        : null;
      let recommendedValue = null;
      if (def.key === 'hardware_accel') recommendedValue = hwRecommendation.recommendedValue;
      else if (def.key === 'openh264_enabled') recommendedValue = hwRecommendation.openH264RecommendedValue;
      else if (def.key === 'startup') recommendedValue = false;
      return {
        key: def.key,
        jsonField: def.jsonField,
        label: def.label,
        description: def.description,
        value: currentValue,
        isDefault: !hasExplicit,
        recommendedValue,
        ledger: {
          id: ledgerId,
          hasBaseline: Boolean(entry),
          status: entry?.status || 'none',
          canRevert: Boolean(entry && entry.status === 'modified'),
          originalValue: origValue
        }
      };
    });

    channels.push({
      id: meta.id,
      name: meta.name,
      processName: meta.processName,
      installed: true,
      hasExecutable: true,
      installKind: 'active',
      running,
      settingsValid: settingsInfo.valid,
      settingsError: settingsInfo.error || '',
      hasBackup: Boolean(paths.backupPath && fsMod.existsSync(paths.backupPath)),
      cacheBytes: cache.totalBytes,
      cacheFiles: cache.totalFiles,
      cacheFolders: cache.dirs.map((d) => d.name),
      settings,
      canRevertAny: settings.some((s) => s.ledger.canRevert)
    });
  }

  let krispGuard = { active: false, driverName: '', message: '', editable: false };
  try {
    const voiceAudio = require('./voice-audio-optimizer');
    const companions = deps.audioCompanions || voiceAudio.detectInstalledAudioCompanions(env, fsMod);
    if (companions.nvidiaBroadcast) {
      krispGuard = {
        active: true,
        driverName: 'NVIDIA Broadcast',
        editable: false,
        message: 'NVIDIA Broadcast detected on this rig. Discord stores Krisp in its encrypted cloud-synced store — set Discord → Voice & Video → Noise Suppression to None so filters never double-process voice or waste CPU.'
      };
    } else if (companions.amdNoiseSuppression) {
      krispGuard = {
        active: true,
        driverName: 'AMD Noise Suppression',
        editable: false,
        message: 'AMD Software detected on this rig. If AMD Noise Suppression is turned on in Adrenalin, set Discord → Voice & Video → Noise Suppression to None to prevent double suppression.'
      };
    } else if (companions.intelAiAudio) {
      krispGuard = {
        active: true,
        driverName: 'Intel GPU Audio Driver',
        editable: false,
        message: 'Intel GPU audio driver detected. Keep only one noise suppressor active by setting Discord Krisp to None if vendor suppression is enabled.'
      };
    }
  } catch {}

  return {
    ok: true,
    scannedAt: new Date().toISOString(),
    gpu: gpuInfo || null,
    hwRecommendation,
    krispGuard,
    channels,
    leftoverChannels,
    checklist: DISCORD_VOICE_VIDEO_CHECKLIST,
    safeCacheDirs: [...SAFE_CACHE_DIRS]
  };
}

async function setDiscordSetting(payload = {}, deps = {}) {
  const fsMod = deps.fs || fs;
  const env = deps.env || process.env;
  const ledgerMod = deps.ledger || configLedger;
  const meta = getChannelMeta(payload.channel);
  const def = DISCORD_SETTING_DEFS[String(payload.settingKey || '').trim()];
  if (!meta) return { ok: false, error: 'Unsupported Discord channel.' };
  if (!def) return { ok: false, error: 'Unsupported Discord setting.' };

  const targetValue = Boolean(payload.value);
  const paths = resolveChannelPaths(meta, env);
  const hasExecutable = Boolean(findDirectExePath(paths.localDir, meta.exeName, fsMod) || (paths.updateExePath && fsMod.existsSync(paths.updateExePath)));
  if (!hasExecutable) return { ok: false, error: `${meta.name} is not installed on this rig.` };

  const runningSet = await queryRunningDiscordProcesses(deps);
  if (runningSet.has(meta.processName.toLowerCase()) && !payload.allowWhileRunning) {
    return { ok: false, requiresClose: true, channel: meta.id, processName: meta.processName, error: `${meta.name} is currently running.` };
  }

  const settingsInfo = readJsonSettingsSafe(paths.settingsPath, fsMod);
  if (!settingsInfo.valid) {
    return { ok: false, error: `Refused to overwrite malformed settings.json: ${settingsInfo.error}` };
  }

  const dir = path.dirname(paths.settingsPath);
  if (!fsMod.existsSync(dir)) fsMod.mkdirSync(dir, { recursive: true });
  ensureFirstTouchBackup(paths.settingsPath, paths.backupPath, fsMod);

  const hadExplicit = Object.prototype.hasOwnProperty.call(settingsInfo.data, def.jsonField);
  const prevValue = hadExplicit ? Boolean(settingsInfo.data[def.jsonField]) : def.defaultValue;
  const nextData = { ...settingsInfo.data, [def.jsonField]: targetValue };

  writeJsonAtomicSync(paths.settingsPath, nextData);

  if (!deps.skipLedger) {
    await ledgerMod.recordSuiteChange({
      id: buildDiscordLedgerId(meta.id, def.key),
      kind: DISCORD_LEDGER_KIND,
      target: `${meta.id}:${def.key}`,
      label: `${meta.name} · ${def.label}`,
      category: 'Discord & Audio',
      originalState: { channel: meta.id, settingKey: def.key, value: prevValue, hadExplicit },
      currentState: { channel: meta.id, settingKey: def.key, value: targetValue, hadExplicit: true },
      reversible: true
    }, deps.userDataPath);
  }

  return {
    ok: true,
    channel: meta.id,
    settingKey: def.key,
    value: targetValue,
    previousValue: prevValue,
    backupCreated: Boolean(paths.backupPath && fsMod.existsSync(paths.backupPath))
  };
}

async function revertDiscordSetting(payload = {}, deps = {}) {
  const ledgerMod = deps.ledger || configLedger;
  const meta = getChannelMeta(payload.channel);
  const def = DISCORD_SETTING_DEFS[String(payload.settingKey || '').trim()];
  if (!meta || !def) return { ok: false, error: 'Invalid Discord channel or setting.' };
  const ledgerId = buildDiscordLedgerId(meta.id, def.key);
  const res = await ledgerMod.revertLedgerEntry(ledgerId, { userDataPath: deps.userDataPath });
  return { ok: Boolean(res?.success || res?.ok), ...res };
}

async function revertManagedLedgerEntry(entry, deps = {}) {
  const fsMod = deps.fs || fs;
  const env = deps.env || process.env;
  const orig = entry?.originalState || {};
  const meta = getChannelMeta(orig.channel);
  const def = DISCORD_SETTING_DEFS[String(orig.settingKey || '').trim()];
  if (!meta || !def) return { success: false, error: 'Invalid Discord ledger entry.' };

  const paths = resolveChannelPaths(meta, env);
  const settingsInfo = readJsonSettingsSafe(paths.settingsPath, fsMod);
  if (!settingsInfo.valid) return { success: false, error: `Cannot restore malformed settings.json: ${settingsInfo.error}` };

  const nextData = { ...settingsInfo.data };
  if (orig.hadExplicit === false) {
    delete nextData[def.jsonField];
  } else {
    nextData[def.jsonField] = Boolean(orig.value);
  }
  writeJsonAtomicSync(paths.settingsPath, nextData);
  return { success: true, channel: meta.id, settingKey: def.key, value: Boolean(orig.value) };
}

async function revertAllDiscordChanges(channelFilter = '', deps = {}) {
  const ledgerMod = deps.ledger || configLedger;
  const ledger = ledgerMod.readLedger(deps.userDataPath);
  const filt = String(channelFilter || '').trim().toLowerCase();
  const entries = (ledger.entries || []).filter((e) => {
    if (e.kind !== DISCORD_LEDGER_KIND || e.status !== 'modified') return false;
    if (!filt) return true;
    return String(e.originalState?.channel || '').toLowerCase() === filt;
  });
  let revertedCount = 0;
  const errors = [];
  for (const e of entries) {
    const r = await ledgerMod.revertLedgerEntry(e.id, { userDataPath: deps.userDataPath });
    if (r?.success) revertedCount += 1;
    else errors.push(r?.error || e.id);
  }
  return { ok: errors.length === 0, revertedCount, errors };
}

async function cleanDiscordCache(channelId, deps = {}) {
  const fsMod = deps.fs || fs;
  const env = deps.env || process.env;
  const meta = getChannelMeta(channelId);
  if (!meta) return { ok: false, error: 'Unsupported Discord channel.' };
  const paths = resolveChannelPaths(meta, env);
  if (!paths.dataDir || !fsMod.existsSync(paths.dataDir)) {
    return { ok: false, error: `No cache directory found for ${meta.name}.` };
  }

  let freedBytes = 0;
  let deletedFiles = 0;
  let skippedLocked = 0;
  const cleanedDirs = [];

  for (const dirName of SAFE_CACHE_DIRS) {
    const target = path.join(paths.dataDir, dirName);
    if (!isConfinedPath(paths.dataDir, target) || !fsMod.existsSync(target)) continue;
    const res = purgeDirContentsSafe(paths.dataDir, target, fsMod);
    if (res.deletedFiles > 0) cleanedDirs.push(dirName);
    freedBytes += res.freedBytes;
    deletedFiles += res.deletedFiles;
    skippedLocked += res.skippedLocked;
  }

  return {
    ok: true,
    channel: meta.id,
    freedBytes,
    deletedFiles,
    skippedLocked,
    cleanedDirs
  };
}

/**
 * Graceful close via Windows WM_CLOSE / CloseMainWindow (never silent force-kill).
 */
async function closeDiscordGracefully(channelId, _deps = {}) {
  const meta = getChannelMeta(channelId);
  if (!meta) return { ok: false, error: 'Unsupported Discord channel.' };
  if (process.platform !== 'win32') {
    return { ok: true, stillRunning: false, closed: true };
  }
  try {
    const taskkill = resolveSystemBinary('taskkill.exe');
    await execFileAsync(taskkill, ['/IM', meta.processName], { timeout: 5000, windowsHide: true }).catch(() => null);
    await new Promise((r) => setTimeout(r, 1200));
    const remaining = await queryRunningDiscordProcesses();
    const stillRunning = remaining.has(meta.processName.toLowerCase());
    return {
      ok: true,
      closed: !stillRunning,
      stillRunning,
      message: stillRunning
        ? `${meta.name} is still running in the system tray. Right-click its tray icon and choose Quit.`
        : `${meta.name} closed gracefully.`
    };
  } catch (err) {
    return { ok: false, stillRunning: true, error: err?.message || 'Could not request graceful close.' };
  }
}

async function relaunchDiscord(channelId, deps = {}) {
  const fsMod = deps.fs || fs;
  const env = deps.env || process.env;
  const meta = getChannelMeta(channelId);
  if (!meta) return { ok: false, error: 'Unsupported Discord channel.' };
  const paths = resolveChannelPaths(meta, env);
  if (paths.updateExePath && fsMod.existsSync(paths.updateExePath)) {
    try {
      const child = spawn(paths.updateExePath, ['--processStart', meta.exeName], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false
      });
      child.unref();
      return { ok: true, channel: meta.id };
    } catch (err) {
      return { ok: false, error: err?.message || `Could not relaunch ${meta.name}.` };
    }
  }
  const direct = findDirectExePath(paths.localDir, meta.exeName, fsMod);
  if (direct) {
    try {
      const child = spawn(direct, [], { detached: true, stdio: 'ignore' });
      child.unref();
      return { ok: true, channel: meta.id };
    } catch (err) {
      return { ok: false, error: err?.message || `Could not relaunch ${meta.name}.` };
    }
  }
  return { ok: false, error: `Could not locate executable for ${meta.name}.` };
}

module.exports = {
  DISCORD_LEDGER_KIND,
  DISCORD_CHANNELS,
  SAFE_CACHE_DIRS,
  DISCORD_SETTING_DEFS,
  DISCORD_VOICE_VIDEO_CHECKLIST,
  getChannelMeta,
  buildDiscordLedgerId,
  recommendDiscordHwAccel,
  scanDiscordInstalls,
  setDiscordSetting,
  revertDiscordSetting,
  revertManagedLedgerEntry,
  revertAllDiscordChanges,
  cleanDiscordCache,
  closeDiscordGracefully,
  relaunchDiscord
};
