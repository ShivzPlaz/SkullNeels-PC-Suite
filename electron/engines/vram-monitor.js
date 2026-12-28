'use strict';

const { execFile } = require('child_process');
const path = require('path');

/**
 * Parse `nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader,nounits`
 * Returns the adapter with the highest total VRAM (or highest used VRAM on tie).
 */
function parseNvidiaSmiVram(stdout) {
  const lines = String(stdout || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let best = null;
  for (const line of lines) {
    const parts = line.split(',').map((p) => Number.parseFloat(p.trim()));
    if (parts.length < 2) continue;
    const usedMiB = parts[0];
    const totalMiB = parts[1];
    if (!Number.isFinite(usedMiB) || !Number.isFinite(totalMiB) || totalMiB <= 0 || usedMiB < 0) continue;
    const clampedUsedMiB = Math.min(usedMiB, totalMiB);
    const totalGB = Number((totalMiB / 1024).toFixed(1));
    const usedGB = Number((clampedUsedMiB / 1024).toFixed(1));
    const pct = Math.max(0, Math.min(100, Math.round((clampedUsedMiB / totalMiB) * 100)));
    const candidate = {
      vramUsedGB: usedGB,
      vramTotalGB: totalGB,
      vramFreeGB: Number(Math.max(0, totalGB - usedGB).toFixed(1)),
      vramPercent: pct,
      vramSource: 'NVML'
    };
    if (!best || candidate.vramTotalGB > best.vramTotalGB || (candidate.vramTotalGB === best.vramTotalGB && candidate.vramUsedGB > best.vramUsedGB)) {
      best = candidate;
    }
  }
  return best;
}

/**
 * Parse Windows PowerShell JSON containing real-time dedicated GPU usage bytes
 * and 64-bit dedicated VRAM capacity (`qwMemorySize` / `AdapterRAM`).
 */
function parseWindowsVramJson(stdout) {
  const raw = String(stdout || '').trim();
  if (!raw) return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;

  const usedBytes = Number(data.usedBytes);
  const totalBytes = Number(data.totalBytes);
  const hasUsed = Number.isFinite(usedBytes) && usedBytes >= 0;
  const hasTotal = Number.isFinite(totalBytes) && totalBytes > 0;

  if (!hasUsed && !hasTotal) return null;

  const totalGB = hasTotal ? Number((totalBytes / (1024 ** 3)).toFixed(1)) : null;
  const rawUsedGB = hasUsed ? usedBytes / (1024 ** 3) : null;
  const usedGB = rawUsedGB !== null
    ? Number((totalGB !== null ? Math.min(rawUsedGB, totalGB) : rawUsedGB).toFixed(1))
    : null;
  const pct = (usedGB !== null && totalGB !== null && totalGB > 0)
    ? Math.max(0, Math.min(100, Math.round((usedGB / totalGB) * 100)))
    : null;
  const freeGB = (usedGB !== null && totalGB !== null)
    ? Number(Math.max(0, totalGB - usedGB).toFixed(1))
    : null;

  return {
    vramUsedGB: usedGB,
    vramTotalGB: totalGB,
    vramFreeGB: freeGB,
    vramPercent: pct,
    vramSource: 'DXGI'
  };
}

function buildWindowsVramPsScript() {
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    "$usedBytes = 0",
    "try {",
    "  $samples = (Get-Counter '\\GPU Adapter Memory(*)\\Dedicated Usage' -ErrorAction SilentlyContinue).CounterSamples",
    "  if ($samples) {",
    "    $maxVal = ($samples | Measure-Object -Property CookedValue -Maximum).Maximum",
    "    if ($maxVal -gt 0) { $usedBytes = [double]$maxVal }",
    "  }",
    "} catch {}",
    "$totalBytes = 0",
    "try {",
    "  $regPaths = 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*'",
    "  Get-ItemProperty -Path $regPaths -ErrorAction SilentlyContinue | ForEach-Object {",
    "    $qw = $_.'HardwareInformation.qwMemorySize'",
    "    if ($qw -is [byte[]] -and $qw.Length -ge 8) {",
    "      $val = [double][BitConverter]::ToUInt64($qw, 0)",
    "      if ($val -gt $totalBytes) { $totalBytes = $val }",
    "    } elseif ($null -ne $qw -and [double]$qw -gt $totalBytes) {",
    "      $totalBytes = [double]$qw",
    "    }",
    "  }",
    "} catch {}",
    "if ($totalBytes -le 0) {",
    "  try {",
    "    $wmiMax = (Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Measure-Object -Property AdapterRAM -Maximum).Maximum",
    "    if ($wmiMax -gt 0) { $totalBytes = [double]$wmiMax }",
    "  } catch {}",
    "}",
    "[pscustomobject]@{ usedBytes = [math]::Round($usedBytes); totalBytes = [math]::Round($totalBytes) } | ConvertTo-Json -Compress"
  ].join('\r\n');
}

function defaultExecFile(bin, args, opts) {
  return new Promise((resolve) => {
    try {
      const child = execFile(
        bin,
        args,
        { windowsHide: true, timeout: opts?.timeout || 3000, maxBuffer: 256 * 1024 },
        (err, stdout) => {
          resolve({ ok: !err, stdout: String(stdout || '') });
        }
      );
      if (opts?.stdinText && child && child.stdin) {
        child.stdin.on('error', () => {});
        child.stdin.end(opts.stdinText, 'utf8');
      }
    } catch {
      resolve({ ok: false, stdout: '' });
    }
  });
}

function resolveSystemPowerShell() {
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  return path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/**
 * Throttled, non-overlapping, 100% user-mode GPU VRAM sampler.
 * Uses `nvidia-smi` fast path first, falling back to Windows GPU Adapter Memory
 * performance counters + 64-bit `qwMemorySize` registry total for AMD/Intel GPUs.
 */
function createVramSampler({
  platform = process.platform,
  runCommand = defaultExecFile,
  pollIntervalMs = 2500
} = {}) {
  let cache = {
    vramUsedGB: null,
    vramTotalGB: null,
    vramFreeGB: null,
    vramPercent: null,
    vramSource: '',
    updatedAt: 0
  };
  let inFlight = false;
  let preferPsFallback = false;
  let nvidiaMissingUntil = 0;

  const queryOnce = async () => {
    if (platform !== 'win32') return null;

    const now = Date.now();
    if (!preferPsFallback || now >= nvidiaMissingUntil) {
      const nv = await runCommand(
        'nvidia-smi',
        ['--query-gpu=memory.used,memory.total', '--format=csv,noheader,nounits'],
        { timeout: 1800 }
      );
      if (nv?.ok) {
        const parsed = parseNvidiaSmiVram(nv.stdout);
        if (parsed) {
          preferPsFallback = false;
          return parsed;
        }
      }
      preferPsFallback = true;
      nvidiaMissingUntil = now + 60000;
    }

    const psRes = await runCommand(
      resolveSystemPowerShell(),
      ['-NoProfile', '-NonInteractive', '-Command', '-'],
      { timeout: 3500, stdinText: `${buildWindowsVramPsScript()}\r\n` }
    );
    if (psRes?.ok) {
      return parseWindowsVramJson(psRes.stdout);
    }
    return null;
  };

  const refreshAsync = (force = false) => {
    if (platform !== 'win32' || inFlight) return;
    const now = Date.now();
    if (!force && cache.updatedAt > 0 && (now - cache.updatedAt) < pollIntervalMs) return;
    inFlight = true;
    void queryOnce()
      .then((res) => {
        if (res) {
          cache = { ...res, updatedAt: Date.now() };
        } else if (cache.updatedAt === 0) {
          cache = { ...cache, updatedAt: Date.now() };
        }
      })
      .catch(() => {})
      .finally(() => {
        inFlight = false;
      });
  };

  const getCached = () => ({
    vramUsedGB: cache.vramUsedGB,
    vramTotalGB: cache.vramTotalGB,
    vramFreeGB: cache.vramFreeGB,
    vramPercent: cache.vramPercent,
    vramSource: cache.vramSource,
    updatedAt: cache.updatedAt
  });

  const resetFallback = () => {
    preferPsFallback = false;
    nvidiaMissingUntil = 0;
  };

  return {
    refreshAsync,
    getCached,
    pollOnce: queryOnce,
    resetFallback
  };
}

module.exports = {
  parseNvidiaSmiVram,
  parseWindowsVramJson,
  buildWindowsVramPsScript,
  createVramSampler
};
