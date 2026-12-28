const { spawn } = require('child_process');
const browserPolicyMatrix = require('./browser-policy-matrix');
const browserOptimizer = require('./browser-optimizer');
const {
  PS_PROTECTED_PROCESS_PATTERN,
  PS_PROTECTED_PATH_PATTERN,
  isProtectedProcessName,
  isProtectedPath
} = require('./anticheat-guard');
const { resolveSystemBinary, parseLastJsonPayload } = require('./engine-utils');

function sanitizeTrimErrorMessage(rawMessage = '', _code = null) {
  const lower = String(rawMessage || '').toLowerCase();
  if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('took too long')) {
    return 'Browser memory trim took too long. Close heavy tabs and try again.';
  }
  if (lower.includes('access is denied') || lower.includes('unauthorized') || lower.includes('privilege') || lower.includes('elevation')) {
    return 'Permission required to trim this browser window. Close elevated tabs or restart as Administrator.';
  }
  if (lower.includes('add-type') || lower.includes('csc') || lower.includes('compiler') || lower.includes('blocked')) {
    return 'Windows blocked the temporary memory helper. Close protected browser windows and try again.';
  }
  return 'Could not free browser memory right now. Close protected or elevated browser windows and try again.';
}

function buildTrimDiagnostic(rawMessage = '', code = null) {
  const raw = String(rawMessage || '').replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim();
  const redacted = raw
    .replace(/[A-Za-z]:\\Users\\[^\\/\s]+/gi, '%USERPROFILE%')
    .slice(0, 180);
  const lower = raw.toLowerCase();
  const numericCode = (code !== null && code !== undefined && Number.isFinite(Number(code))) ? Number(code) : null;
  let category = 'helper_error';
  let hint = 'Close elevated or protected browser windows and try again.';
  if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('took too long')) {
    category = 'timeout';
    hint = 'Close heavy background tabs or raise the Min Process Size filter, then retry.';
  } else if (lower.includes('access is denied') || lower.includes('unauthorized') || lower.includes('privilege') || lower.includes('elevation')) {
    category = 'access_denied';
    hint = 'The browser is running with higher privileges. Close elevated tabs or run the app as Administrator.';
  } else if (lower.includes('add-type') || lower.includes('csc') || lower.includes('compiler') || lower.includes('blocked')) {
    category = 'policy_blocked';
    hint = 'Security policy or antivirus blocked inline helper compilation. Retry after allowing standard PowerShell execution.';
  } else if (lower.includes('enoent') || lower.includes('could not start')) {
    category = 'spawn_failed';
    hint = 'Windows PowerShell could not be started from System32.';
  }
  return {
    category,
    exitCode: numericCode,
    hint,
    detail: redacted || (numericCode !== null ? `PowerShell exited with status ${numericCode}.` : 'No additional stderr output reported.')
  };
}

function summarizePowerShellError(stderr = '', code = null) {
  return sanitizeTrimErrorMessage(stderr, code);
}

function runPowerShellStdin(psBin, script, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const child = spawn(psBin, ['-NoProfile', '-NonInteractive', '-Command', '-'], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(val);
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      const err = new Error('Browser memory trim took too long. Close heavy tabs and try again.');
      err.diagnostic = buildTrimDiagnostic('timeout', null);
      finish(err);
    }, timeoutMs);
    if (child.stdout) {
      child.stdout.on('data', (chunk) => {
        if (stdout.length < 2 * 1024 * 1024) stdout += chunk.toString('utf8');
      });
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk) => {
        if (stderr.length < 64 * 1024) stderr += chunk.toString('utf8');
      });
    }
    child.on('error', (spawnErr) => {
      const err = new Error('Could not start the Windows memory helper. Please try again.');
      err.diagnostic = buildTrimDiagnostic(spawnErr?.message || 'could not start', null);
      finish(err);
    });
    child.on('close', (code) => {
      if (code !== 0 && !stdout.trim()) {
        const err = new Error(summarizePowerShellError(stderr, code));
        err.diagnostic = buildTrimDiagnostic(stderr, code);
        finish(err);
      } else {
        finish(null, { stdout, stderr, code });
      }
    });
    try {
      const normalized = String(script || '').replace(/\r?\n/g, '\r\n');
      child.stdin.write(`${normalized}\r\n\r\n`);
      child.stdin.end();
    } catch (writeErr) {
      const err = new Error('Could not send the memory trim request. Please try again.');
      err.diagnostic = buildTrimDiagnostic(writeErr?.message || 'stdin write failed', null);
      finish(err);
    }
  });
}

const ALLOWED_BROWSER_IDS = Object.freeze(Object.keys(browserPolicyMatrix.BROWSER_CAPABILITIES));
const ALLOWED_BROWSER_ID_SET = new Set(ALLOWED_BROWSER_IDS);
const MIN_WORKING_SET_MAX_MB = 4096;

let memoryTrimInFlight = false;

/**
 * Validates, lowercases, and deduplicates selected browser IDs against the strict allowlist.
 */
function normalizeSelectedBrowserIds(browserIds) {
  if (!Array.isArray(browserIds)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of browserIds) {
    const id = String(raw || '').trim().toLowerCase();
    if (!id || !ALLOWED_BROWSER_ID_SET.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Normalizes memory trim options with safe bounds and defaults.
 */
function normalizeTrimOptions(options = {}) {
  const src = options && typeof options === 'object' ? options : {};
  const protectForeground = src.protectForeground !== undefined ? Boolean(src.protectForeground) : true;
  const rawMin = Number(src.minWorkingSetMb);
  const minWorkingSetMb = Number.isFinite(rawMin)
    ? Math.max(0, Math.min(MIN_WORKING_SET_MAX_MB, Math.round(rawMin)))
    : 0;
  return { protectForeground, minWorkingSetMb };
}

/**
 * Filters candidate browser processes strictly against anti-cheat, OS, self, foreground, and size guards.
 */
function filterEligibleProcesses(processes = [], options = {}) {
  const {
    protectForeground = true,
    foregroundPid = 0,
    selfPid = process.pid,
    minWorkingSetMb = 0
  } = options;
  const minBytes = Math.max(0, Number(minWorkingSetMb) || 0) * 1024 * 1024;

  const eligible = [];
  const skipped = [];
  let foregroundSkippedCount = 0;

  for (const proc of processes) {
    if (!proc) continue;
    const pid = Number(proc.pid);
    const name = String(proc.name || '').trim();
    const exePath = String(proc.path || '').trim();
    const wsBytes = Math.max(0, Number(proc.ws) || 0);

    if (!Number.isInteger(pid) || pid <= 4 || pid === Number(selfPid)) {
      skipped.push({ pid, name, reason: 'system_or_self' });
      continue;
    }
    if (protectForeground && foregroundPid > 0 && pid === Number(foregroundPid)) {
      foregroundSkippedCount += 1;
      skipped.push({ pid, name, reason: 'foreground_active' });
      continue;
    }
    if (isProtectedProcessName(name) || (exePath && isProtectedPath(exePath))) {
      skipped.push({ pid, name, reason: 'protected_guard' });
      continue;
    }
    if (minBytes > 0 && wsBytes < minBytes) {
      skipped.push({ pid, name, reason: 'below_threshold' });
      continue;
    }
    eligible.push({ pid, name, path: exePath, ws: wsBytes });
  }

  return { eligible, skipped, foregroundSkippedCount };
}

/**
 * Queries the active foreground window PID on Windows using user-mode Win32 APIs.
 */
async function queryForegroundPidWin32() {
  if (process.platform !== 'win32') return 0;
  const psBin = resolveSystemBinary('powershell.exe');
  const csSource = [
    'using System;',
    'using System.Runtime.InteropServices;',
    'public static class SnFgQuery {',
    '  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
    '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);',
    '  public static uint GetPid() {',
    '    uint pid = 0;',
    '    IntPtr w = GetForegroundWindow();',
    '    if (w != IntPtr.Zero) GetWindowThreadProcessId(w, out pid);',
    '    return pid;',
    '  }',
    '}'
  ].join('\n');
  const csB64 = Buffer.from(csSource, 'utf8').toString('base64');
  const script = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `$src = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${csB64}'))`,
    'if (-not ([System.Management.Automation.PSTypeName]"SnFgQuery").Type) { Add-Type -TypeDefinition $src -ErrorAction SilentlyContinue | Out-Null }',
    'Write-Output ([SnFgQuery]::GetPid())',
    ''
  ].join('\r\n');
  try {
    const { stdout } = await runPowerShellStdin(psBin, script, 4000);
    const parsed = Number(String(stdout || '').trim().split(/\r?\n/).pop());
    return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

/**
 * Builds the 2-step least-privilege user-mode PowerShell trim script for explicitly selected browser PIDs.
 * Step 1 validates each PID's live image name/path read-only via PROCESS_QUERY_LIMITED_INFORMATION (0x1000).
 * Step 2 re-opens only verified eligible PIDs with PROCESS_SET_QUOTA (0x0100) to invoke EmptyWorkingSet.
 */
function buildBrowserMemoryTrimScript(pids = [], options = {}) {
  const safePids = [...new Set(
    (Array.isArray(pids) ? pids : [])
      .map((p) => Number(p))
      .filter((p) => Number.isInteger(p) && p > 4)
  )];
  const protectFg = options.protectForeground !== false;
  const selfPid = Number.isInteger(Number(options.selfPid)) ? Number(options.selfPid) : 0;
  const pidLiteral = safePids.join(',');
  const procPatLiteral = String(PS_PROTECTED_PROCESS_PATTERN).replace(/'/g, "''");
  const pathPatLiteral = String(PS_PROTECTED_PATH_PATTERN).replace(/'/g, "''");

  const csSource = `using System;
using System.Text;
using System.Runtime.InteropServices;

public static class SnBrowserMemTrim {
  const uint PROCESS_SET_QUOTA = 0x0100;
  const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, int dwProcessId);

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool CloseHandle(IntPtr hObject);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool QueryFullProcessImageNameW(IntPtr hProcess, int dwFlags, StringBuilder lpExeName, ref uint lpdwSize);

  [DllImport("psapi.dll", SetLastError = true)]
  public static extern int EmptyWorkingSet(IntPtr hProcess);

  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);

  public static uint GetForegroundPid() {
    uint pid = 0;
    IntPtr hWnd = GetForegroundWindow();
    if (hWnd != IntPtr.Zero) GetWindowThreadProcessId(hWnd, out pid);
    return pid;
  }

  public static string QueryExePath(int pid) {
    IntPtr hQuery = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (hQuery == IntPtr.Zero) return "";
    try {
      var sb = new StringBuilder(1024);
      uint cap = (uint)sb.Capacity;
      if (QueryFullProcessImageNameW(hQuery, 0, sb, ref cap) && cap > 0) {
        return sb.ToString();
      }
      return "";
    } finally {
      CloseHandle(hQuery);
    }
  }

  public static bool TrimPid(int pid) {
    if (pid <= 4) return false;
    IntPtr hTrim = OpenProcess(PROCESS_SET_QUOTA, false, pid);
    if (hTrim == IntPtr.Zero) return false;
    try {
      return EmptyWorkingSet(hTrim) != 0;
    } finally {
      CloseHandle(hTrim);
    }
  }
}`;
  const csB64 = Buffer.from(csSource, 'utf8').toString('base64');

  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    'try {',
    `  $targetPids = @(${pidLiteral})`,
    `  $protectFg = $${protectFg ? 'true' : 'false'}`,
    `  $selfPid = ${selfPid}`,
    `  $acProcPat = '${procPatLiteral}'`,
    `  $acPathPat = '${pathPatLiteral}'`,
    "  $allowedExePat = '^(?:chrome|msedge|brave|vivaldi|opera|arc|firefox|waterfox|librewolf|zen)$'",
    `  $src = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${csB64}'))`,
    '  if (-not ([System.Management.Automation.PSTypeName]"SnBrowserMemTrim").Type) { Add-Type -TypeDefinition $src -ErrorAction Stop | Out-Null }',
    '  $fgPid = if ($protectFg) { [SnBrowserMemTrim]::GetForegroundPid() } else { 0 }',
    '  $trimmedPids = New-Object System.Collections.Generic.List[int]',
    '  $skipped = New-Object System.Collections.Generic.List[object]',
    '  foreach ($pidVal in $targetPids) {',
    '    $pidInt = [int]$pidVal',
    "    if ($pidInt -le 4 -or $pidInt -eq $selfPid -or $pidInt -eq $PID) { $skipped.Add([pscustomobject]@{ pid = $pidInt; reason = 'system_or_self' }); continue }",
    "    if ($protectFg -and $fgPid -ne 0 -and $pidInt -eq [int]$fgPid) { $skipped.Add([pscustomobject]@{ pid = $pidInt; reason = 'foreground_active' }); continue }",
    '    $exePath = [SnBrowserMemTrim]::QueryExePath($pidInt)',
    "    if ([string]::IsNullOrWhiteSpace($exePath)) { $skipped.Add([pscustomobject]@{ pid = $pidInt; reason = 'access_denied_or_exited' }); continue }",
    '    $token = [System.IO.Path]::GetFileNameWithoutExtension($exePath).ToLowerInvariant()',
    "    if ($token -match $acProcPat -or $exePath -match $acPathPat) { $skipped.Add([pscustomobject]@{ pid = $pidInt; reason = 'protected_guard' }); continue }",
    "    if ($token -notmatch $allowedExePat) { $skipped.Add([pscustomobject]@{ pid = $pidInt; reason = 'non_browser_exe' }); continue }",
    "    if ([SnBrowserMemTrim]::TrimPid($pidInt)) { $trimmedPids.Add($pidInt) } else { $skipped.Add([pscustomobject]@{ pid = $pidInt; reason = 'trim_failed' }) }",
    '  }',
    '  [pscustomobject]@{ ok = $true; foregroundPid = [int]$fgPid; trimmedPids = @($trimmedPids); skipped = @($skipped) } | ConvertTo-Json -Compress -Depth 4',
    '} catch {',
    '  [pscustomobject]@{ ok = $false; foregroundPid = 0; trimmedPids = @(); skipped = @(); error = [string]$_.Exception.Message } | ConvertTo-Json -Compress -Depth 3',
    '}',
    ''
  ].join('\r\n');
}

async function defaultTrimPidsWin32(pids = [], options = {}) {
  if (process.platform !== 'win32' || pids.length === 0) {
    return { foregroundPid: 0, trimmedPids: [], skipped: [] };
  }
  const psBin = resolveSystemBinary('powershell.exe');
  const script = buildBrowserMemoryTrimScript(pids, options);
  const { stdout, stderr } = await runPowerShellStdin(psBin, script, 15000);
  const parsed = parseLastJsonPayload(stdout, null);
  if (!parsed || typeof parsed !== 'object') {
    const err = new Error(summarizePowerShellError(stderr));
    err.diagnostic = buildTrimDiagnostic(stderr || 'Helper returned no JSON payload.', null);
    throw err;
  }
  if (parsed.ok === false) {
    const err = new Error(sanitizeTrimErrorMessage(parsed.error || stderr));
    err.diagnostic = buildTrimDiagnostic(parsed.error || stderr, null);
    throw err;
  }
  return {
    foregroundPid: Number(parsed.foregroundPid || 0),
    trimmedPids: Array.isArray(parsed.trimmedPids) ? parsed.trimmedPids.map((n) => Number(n)).filter(Number.isInteger) : [],
    skipped: Array.isArray(parsed.skipped) ? parsed.skipped : []
  };
}

function bytesToMb(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return 0;
  return Number((n / (1024 * 1024)).toFixed(1));
}

function sumWorkingSetBytes(procs = []) {
  return procs.reduce((acc, p) => acc + Math.max(0, Number(p?.ws) || 0), 0);
}

/**
 * Dedicated on-demand memory management routine to free working-set RAM
 * across explicitly selected browser instances (100% user-mode, anti-cheat safe).
 */
async function freeSelectedBrowserMemory(browserIds = [], options = {}) {
  const selectedIds = normalizeSelectedBrowserIds(browserIds);
  if (selectedIds.length === 0) {
    return {
      ok: false,
      error: 'Select at least one supported browser to free memory.'
    };
  }

  const platform = options.platform || process.platform;
  const hasInjectedRunner = typeof options.trimPidsFn === 'function';
  if (platform !== 'win32' && !hasInjectedRunner) {
    return {
      ok: false,
      unsupported: true,
      selectedBrowserIds: selectedIds,
      error: 'Live browser working-set trimming requires the Windows desktop app.'
    };
  }

  if (memoryTrimInFlight) {
    return {
      ok: false,
      error: 'A browser memory trim routine is already running.'
    };
  }

  const { protectForeground, minWorkingSetMb } = normalizeTrimOptions(options);
  const nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();
  const startedAt = nowFn();

  const resolveBrowsersFn = typeof options.resolveBrowsersFn === 'function'
    ? options.resolveBrowsersFn
    : () => browserOptimizer.resolveInstalledBrowsers();
  const queryProcessesFn = typeof options.queryProcessesFn === 'function'
    ? options.queryProcessesFn
    : (names) => browserOptimizer.queryRunningBrowserProcesses(names);
  const trimPidsFn = hasInjectedRunner ? options.trimPidsFn : defaultTrimPidsWin32;
  const getForegroundPidFn = typeof options.getForegroundPidFn === 'function'
    ? options.getForegroundPidFn
    : (protectForeground ? queryForegroundPidWin32 : async () => 0);

  memoryTrimInFlight = true;
  try {
    const installed = resolveBrowsersFn() || [];
    const byId = new Map(installed.map((b) => [String(b.id || '').toLowerCase(), b]));
    const targets = selectedIds
      .map((id) => byId.get(id) || { id, name: browserPolicyMatrix.getBrowserCapabilities(id)?.name || id, processName: null })
      .filter(Boolean);

    const processNames = [...new Set(
      targets.map((b) => String(b.processName || '').trim()).filter(Boolean)
    )];

    const beforeProcMap = processNames.length > 0 ? await queryProcessesFn(processNames) : new Map();
    const foregroundPid = protectForeground ? await getForegroundPidFn() : 0;

    const browserPlans = [];
    const allEligiblePids = [];

    for (const browser of targets) {
      const matched = browser.processName
        ? browserOptimizer.splitMatchingProcesses(browser, beforeProcMap)
        : [];
      const beforeBytes = sumWorkingSetBytes(matched);

      if (matched.length === 0) {
        browserPlans.push({
          browser,
          matched: [],
          eligible: [],
          skipped: [],
          foregroundSkippedCount: 0,
          beforeBytes: 0,
          initialStatus: 'closed'
        });
        continue;
      }

      const filtered = filterEligibleProcesses(matched, {
        protectForeground,
        foregroundPid,
        selfPid: options.selfPid !== undefined ? options.selfPid : process.pid,
        minWorkingSetMb
      });

      for (const p of filtered.eligible) {
        allEligiblePids.push(p.pid);
      }

      let initialStatus = 'pending';
      if (filtered.eligible.length === 0) {
        if (filtered.foregroundSkippedCount > 0 && filtered.foregroundSkippedCount === matched.length) {
          initialStatus = 'active_protected';
        } else if (filtered.skipped.every((s) => s.reason === 'below_threshold')) {
          initialStatus = 'below_threshold';
        } else if (filtered.skipped.some((s) => s.reason === 'protected_guard')) {
          initialStatus = 'protected_skipped';
        } else {
          initialStatus = 'no_eligible_processes';
        }
      }

      browserPlans.push({
        browser,
        matched,
        eligible: filtered.eligible,
        skipped: filtered.skipped,
        foregroundSkippedCount: filtered.foregroundSkippedCount,
        beforeBytes,
        initialStatus
      });
    }

    const uniqueEligiblePids = [...new Set(allEligiblePids)];
    let trimResult = { foregroundPid, trimmedPids: [], skipped: [] };
    if (uniqueEligiblePids.length > 0) {
      trimResult = await trimPidsFn(uniqueEligiblePids, {
        protectForeground,
        selfPid: options.selfPid !== undefined ? options.selfPid : process.pid
      });
    }

    const trimmedSet = new Set((trimResult?.trimmedPids || []).map((n) => Number(n)));
    const nativeSkipByPid = new Map();
    for (const s of trimResult?.skipped || []) {
      nativeSkipByPid.set(Number(s?.pid), String(s?.reason || 'skipped'));
    }

    const afterProcMap = uniqueEligiblePids.length > 0 && processNames.length > 0
      ? await queryProcessesFn(processNames)
      : beforeProcMap;

    let totalBeforeBytes = 0;
    let totalAfterBytes = 0;
    let totalTrimmedCount = 0;
    let totalSkippedCount = 0;
    let totalForegroundSkipped = 0;
    const perBrowser = [];

    for (const plan of browserPlans) {
      const { browser, matched, eligible, skipped, foregroundSkippedCount, beforeBytes, initialStatus } = plan;
      if (initialStatus === 'closed') {
        perBrowser.push({
          browserId: browser.id,
          name: browser.name,
          status: 'closed',
          beforeBytes: 0,
          afterBytes: 0,
          freedBytes: 0,
          beforeMb: 0,
          afterMb: 0,
          freedMb: 0,
          reclaimPct: 0,
          processCount: 0,
          trimmedCount: 0,
          skippedCount: 0,
          foregroundSkippedCount: 0
        });
        continue;
      }

      const afterMatched = browser.processName
        ? browserOptimizer.splitMatchingProcesses(browser, afterProcMap)
        : [];
      const afterBytes = afterMatched.length > 0 ? sumWorkingSetBytes(afterMatched) : beforeBytes;
      const freedBytes = Math.max(0, beforeBytes - afterBytes);

      let browserTrimmed = 0;
      let browserSkipped = skipped.length;
      let browserFgSkipped = foregroundSkippedCount;

      for (const proc of eligible) {
        if (trimmedSet.has(proc.pid)) {
          browserTrimmed += 1;
        } else {
          browserSkipped += 1;
          if (nativeSkipByPid.get(proc.pid) === 'foreground_active') {
            browserFgSkipped += 1;
          }
        }
      }

      const status = browserTrimmed > 0
        ? 'trimmed'
        : (initialStatus !== 'pending' ? initialStatus : (browserFgSkipped > 0 ? 'active_protected' : 'no_eligible_processes'));
      const reclaimPct = beforeBytes > 0 ? Math.round((freedBytes / beforeBytes) * 100) : 0;

      totalBeforeBytes += beforeBytes;
      totalAfterBytes += afterBytes;
      totalTrimmedCount += browserTrimmed;
      totalSkippedCount += browserSkipped;
      totalForegroundSkipped += browserFgSkipped;

      perBrowser.push({
        browserId: browser.id,
        name: browser.name,
        status,
        beforeBytes,
        afterBytes,
        freedBytes,
        beforeMb: bytesToMb(beforeBytes),
        afterMb: bytesToMb(afterBytes),
        freedMb: bytesToMb(freedBytes),
        reclaimPct,
        processCount: matched.length,
        trimmedCount: browserTrimmed,
        skippedCount: browserSkipped,
        foregroundSkippedCount: browserFgSkipped
      });
    }

    const totalFreedBytes = Math.max(0, totalBeforeBytes - totalAfterBytes);
    const reclaimPct = totalBeforeBytes > 0 ? Math.round((totalFreedBytes / totalBeforeBytes) * 100) : 0;
    const endedAt = nowFn();

    return {
      ok: true,
      selectedBrowserIds: selectedIds,
      protectForeground,
      minWorkingSetMb,
      totalBeforeBytes,
      totalAfterBytes,
      totalFreedBytes,
      totalBeforeMb: bytesToMb(totalBeforeBytes),
      totalAfterMb: bytesToMb(totalAfterBytes),
      totalFreedMb: bytesToMb(totalFreedBytes),
      reclaimPct,
      trimmedProcessCount: totalTrimmedCount,
      skippedProcessCount: totalSkippedCount,
      foregroundSkippedCount: totalForegroundSkipped,
      durationMs: Math.max(0, endedAt - startedAt),
      trimmedAt: new Date(endedAt).toISOString(),
      perBrowser
    };
  } catch (err) {
    return {
      ok: false,
      selectedBrowserIds: selectedIds,
      error: sanitizeTrimErrorMessage(err?.message || ''),
      diagnostic: err?.diagnostic || buildTrimDiagnostic(err?.message || '', null)
    };
  } finally {
    memoryTrimInFlight = false;
  }
}

module.exports = {
  ALLOWED_BROWSER_IDS,
  MIN_WORKING_SET_MAX_MB,
  normalizeSelectedBrowserIds,
  normalizeTrimOptions,
  filterEligibleProcesses,
  buildBrowserMemoryTrimScript,
  freeSelectedBrowserMemory
};
