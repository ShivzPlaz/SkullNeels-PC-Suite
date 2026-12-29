const fs = require('fs');
const path = require('path');
const { writeJsonAtomicSync } = require('./engine-utils');

const STATE_FILE_NAME = 'pregame-launchpad.json';
const MAX_HISTORY_ENTRIES = 12;

const STEP_DEFINITIONS = Object.freeze([
  {
    id: 'anti_cheat_guard',
    title: 'Anti-Cheat & Process Safety Check',
    description: 'Verifies no protected game or anti-cheat session conflicts before modifying background memory.',
    icon: 'security',
    category: 'Safety',
    reversible: false,
    defaultEnabled: true
  },
  {
    id: 'health_driver_check',
    title: 'System Health & GPU Driver Check',
    description: 'Read-only check for thermal headroom, free RAM, pending Windows reboot flags, and GPU driver status.',
    icon: 'health',
    category: 'Health',
    reversible: false,
    defaultEnabled: true
  },
  {
    id: 'ram_headroom',
    title: 'Idle RAM Headroom Trim',
    description: 'Reclaims stale background working sets strictly before a game starts (auto-skipped while playing).',
    icon: 'ram',
    category: 'Memory',
    reversible: false,
    defaultEnabled: true
  },
  {
    id: 'browser_trim',
    title: 'Background Browser Memory Sweep',
    description: 'Trims idle Chromium & Gecko tab memory without closing tabs or touching active foreground windows.',
    icon: 'browser',
    category: 'Browsers',
    reversible: false,
    defaultEnabled: true
  },
  {
    id: 'gaming_ultra',
    title: 'Gaming Ultra Mode & Power Plan',
    description: 'Captures your current Windows power profile and engages Gaming Ultra Mode with full 1-click rollback.',
    icon: 'gaming',
    category: 'Power',
    reversible: true,
    defaultEnabled: true
  },
  {
    id: 'dns_preflight',
    title: 'DNS & Latency Pre-Flight Probe',
    description: 'Measures active route responsiveness and confirms encrypted DNS readiness before match queues.',
    icon: 'dns',
    category: 'Network',
    reversible: false,
    defaultEnabled: true
  },
  {
    id: 'focus_shield',
    title: 'Background Focus Shield',
    description: 'Engages reversible quiet maintenance pause so scheduled background sweeps stay silent during play.',
    icon: 'work_focus',
    category: 'Automation',
    reversible: true,
    defaultEnabled: true
  }
]);

const VALID_STEP_IDS = new Set(STEP_DEFINITIONS.map((s) => s.id));
const DEFAULT_ENABLED_STEPS = Object.freeze(
  STEP_DEFINITIONS.reduce((acc, s) => {
    acc[s.id] = s.defaultEnabled;
    return acc;
  }, {})
);

function getDefaultState() {
  return {
    version: 1,
    autoTriggerEnabled: false,
    autoRestoreOnExit: true,
    rideTransitionEnabled: true,
    enabledSteps: { ...DEFAULT_ENABLED_STEPS },
    activeSession: null,
    history: []
  };
}

function normalizeEnabledSteps(raw) {
  const out = { ...DEFAULT_ENABLED_STEPS };
  if (raw && typeof raw === 'object') {
    for (const def of STEP_DEFINITIONS) {
      if (typeof raw[def.id] === 'boolean') {
        out[def.id] = raw[def.id];
      }
    }
  }
  return out;
}

function normalizeState(raw) {
  const base = getDefaultState();
  if (!raw || typeof raw !== 'object') return base;
  return {
    version: 1,
    autoTriggerEnabled: Boolean(raw.autoTriggerEnabled),
    autoRestoreOnExit: raw.autoRestoreOnExit !== undefined ? Boolean(raw.autoRestoreOnExit) : true,
    rideTransitionEnabled: raw.rideTransitionEnabled !== undefined ? Boolean(raw.rideTransitionEnabled) : true,
    enabledSteps: normalizeEnabledSteps(raw.enabledSteps),
    activeSession: raw.activeSession && typeof raw.activeSession === 'object' ? raw.activeSession : null,
    history: Array.isArray(raw.history) ? raw.history.slice(0, MAX_HISTORY_ENTRIES) : []
  };
}

function readStateSync(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return getDefaultState();
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return normalizeState(raw);
  } catch {
    return getDefaultState();
  }
}

function saveStateSync(filePath, state) {
  if (!filePath) return state;
  const normalized = normalizeState(state);
  writeJsonAtomicSync(filePath, normalized, { backup: true, spaces: 2 });
  return normalized;
}

function createInitialStepEntry(def) {
  return {
    id: def.id,
    title: def.title,
    description: def.description,
    icon: def.icon,
    category: def.category,
    reversible: def.reversible,
    status: 'pending',
    beforeLabel: '',
    afterLabel: '',
    savedLabel: '',
    detail: '',
    reverted: false,
    revertedAt: null,
    previousSnapshot: null,
    durationMs: 0,
    reclaimedMb: 0
  };
}

function computeReadinessPercent(steps = []) {
  if (!Array.isArray(steps) || steps.length === 0) return 0;
  const finished = steps.filter((s) => s.status === 'done' || s.status === 'skipped' || s.status === 'reverted').length;
  return Math.round((finished / steps.length) * 100);
}

function summarizeReversibleCounts(session) {
  if (!session || !Array.isArray(session.steps)) {
    return { activeReversibleCount: 0, revertedCount: 0, totalReclaimedMb: 0 };
  }
  let activeReversibleCount = 0;
  let revertedCount = 0;
  let totalReclaimedMb = 0;
  for (const s of session.steps) {
    if (s.reclaimedMb && s.reclaimedMb > 0) totalReclaimedMb += Number(s.reclaimedMb) || 0;
    if (s.reversible && s.status === 'done' && !s.reverted) activeReversibleCount += 1;
    if (s.reversible && s.reverted) revertedCount += 1;
  }
  return {
    activeReversibleCount,
    revertedCount,
    totalReclaimedMb: Number(totalReclaimedMb.toFixed(1))
  };
}

function createPreGameLaunchpad(options = {}) {
  const userDataPath = typeof options.userDataPath === 'string' && options.userDataPath.trim()
    ? options.userDataPath.trim()
    : '';
  const statePath = userDataPath ? path.join(userDataPath, STATE_FILE_NAME) : '';

  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();
  const isGameActiveFn = typeof options.isGameActive === 'function' ? options.isGameActive : async () => ({ active: false, gameName: '' });
  const checkHealthDriversFn = typeof options.checkSystemHealthAndDrivers === 'function'
    ? options.checkSystemHealthAndDrivers
    : async () => ({ ok: true, status: 'ok', warnings: [], summary: 'No pending warnings detected.' });
  const trimSystemRamFn = typeof options.trimSystemRam === 'function' ? options.trimSystemRam : async () => ({ ok: false, skipped: true, reason: 'unavailable' });
  const trimBrowserRamFn = typeof options.trimBrowserRam === 'function' ? options.trimBrowserRam : async () => ({ ok: false, skipped: true, reason: 'unavailable' });
  const getGamingUltraFn = typeof options.getGamingUltraStatus === 'function' ? options.getGamingUltraStatus : async () => ({ active: false, powerScheme: 'Balanced' });
  const setGamingUltraFn = typeof options.setGamingUltraMode === 'function' ? options.setGamingUltraMode : async () => ({ success: false });
  const probeDnsLatencyFn = typeof options.probeDnsLatency === 'function' ? options.probeDnsLatency : async () => ({ ok: true, beforeMs: null, afterMs: null, presetName: 'System DNS' });
  const setFocusShieldFn = typeof options.setFocusShield === 'function' ? options.setFocusShield : async (enabled) => ({ success: true, active: Boolean(enabled) });
  const recordLedgerFn = typeof options.recordLedger === 'function' ? options.recordLedger : async () => {};
  const emitProgressFn = typeof options.onProgress === 'function' ? options.onProgress : () => {};

  let state = readStateSync(statePath);
  let runInFlight = false;
  let pendingExitReason = null;

  function persist() {
    saveStateSync(statePath, state);
  }

  function buildPublicState(extra = {}) {
    const counts = summarizeReversibleCounts(state.activeSession);
    return {
      stepDefinitions: STEP_DEFINITIONS,
      autoTriggerEnabled: state.autoTriggerEnabled,
      autoRestoreOnExit: state.autoRestoreOnExit,
      rideTransitionEnabled: state.rideTransitionEnabled !== false,
      enabledSteps: { ...state.enabledSteps },
      activeSession: state.activeSession ? {
        ...state.activeSession,
        steps: state.activeSession.steps.map((s) => ({ ...s })),
        ...counts
      } : null,
      history: state.history.slice(0, MAX_HISTORY_ENTRIES),
      runInFlight,
      ...extra
    };
  }

  function getState() {
    return buildPublicState();
  }

  function configure(patch = {}) {
    if (patch && typeof patch === 'object') {
      if (typeof patch.autoTriggerEnabled === 'boolean') {
        state.autoTriggerEnabled = patch.autoTriggerEnabled;
      }
      if (typeof patch.autoRestoreOnExit === 'boolean') {
        state.autoRestoreOnExit = patch.autoRestoreOnExit;
      }
      if (typeof patch.rideTransitionEnabled === 'boolean') {
        state.rideTransitionEnabled = patch.rideTransitionEnabled;
      }
      if (patch.enabledSteps && typeof patch.enabledSteps === 'object') {
        state.enabledSteps = normalizeEnabledSteps({
          ...state.enabledSteps,
          ...patch.enabledSteps
        });
      }
      persist();
    }
    return { success: true, state: getState() };
  }

  function archiveSession(session, endReason = 'completed') {
    if (!session) return;
    const counts = summarizeReversibleCounts(session);
    const entry = {
      sessionId: session.sessionId,
      startedAt: session.startedAt,
      endedAt: new Date(nowFn()).toISOString(),
      triggerSource: session.triggerSource,
      gameName: session.gameName || '',
      status: endReason,
      totalReclaimedMb: counts.totalReclaimedMb,
      stepsDone: session.steps.filter((s) => s.status === 'done').length,
      stepsSkipped: session.steps.filter((s) => s.status === 'skipped').length,
      stepsReverted: counts.revertedCount
    };
    state.history = [entry, ...state.history.filter((h) => h.sessionId !== entry.sessionId)].slice(0, MAX_HISTORY_ENTRIES);
  }

  async function runLaunchpad(runOptions = {}) {
    if (runInFlight) {
      return { success: false, error: 'Pre-Game Launchpad sequence is already running.', state: getState() };
    }
    const triggerSource = runOptions.triggerSource === 'auto-game-launch' ? 'auto-game-launch' : 'manual';
    const requestedGameName = typeof runOptions.gameName === 'string' ? runOptions.gameName.trim().slice(0, 80) : '';
    const isAutoTrigger = triggerSource === 'auto-game-launch';
    const requestedAllowTrim = Boolean(runOptions.allowBackgroundRamTrim);
    const profileHandledUltra = Boolean(runOptions.profileHandledUltra);

    runInFlight = true;
    const startedAtMs = nowFn();
    const sessionId = `lp-${startedAtMs}`;
    const steps = STEP_DEFINITIONS.map(createInitialStepEntry);
    const session = {
      sessionId,
      startedAt: new Date(startedAtMs).toISOString(),
      completedAt: null,
      triggerSource,
      gameName: requestedGameName,
      status: 'running',
      readinessPercent: 0,
      gameActiveDetected: false,
      activeStepId: null,
      steps
    };
    state.activeSession = session;

    const notify = (activeStepId = null) => {
      session.activeStepId = activeStepId;
      session.readinessPercent = computeReadinessPercent(session.steps);
      try {
        emitProgressFn({
          phase: session.status,
          sessionId,
          activeStepId,
          readinessPercent: session.readinessPercent,
          activeSession: buildPublicState().activeSession
        });
      } catch {}
    };

    try {
      let gameActiveDetected = isAutoTrigger;
      let allowTrimWhileGaming = requestedAllowTrim;
      let detectedGameName = requestedGameName;
      let trimGuardReason = '';

      for (const step of session.steps) {
        const enabled = state.enabledSteps[step.id] !== false;
        const stepStartMs = nowFn();

        if (!enabled && step.id !== 'anti_cheat_guard') {
          step.status = 'skipped';
          step.detail = 'Disabled in your Launchpad checklist.';
          step.durationMs = Math.max(0, nowFn() - stepStartMs);
          notify(step.id);
          continue;
        }

        step.status = 'running';
        notify(step.id);

        try {
          if (step.id === 'anti_cheat_guard') {
            const guardRes = await isGameActiveFn().catch(() => ({ active: false, gameName: '' }));
            const active = Boolean(guardRes?.active) || isAutoTrigger;
            const antiCheatRunning = Boolean(guardRes?.antiCheatRunning);
            const isFpsGame = Boolean(guardRes?.isFpsGame);
            const optedInTrim = guardRes?.allowBackgroundRamTrim === true || requestedAllowTrim;
            gameActiveDetected = active;
            allowTrimWhileGaming = Boolean(active && optedInTrim && !antiCheatRunning && !isFpsGame);
            trimGuardReason = guardRes?.trimGuardReason
              || (antiCheatRunning
                ? 'Active anti-cheat service detected in background.'
                : (isFpsGame
                  ? 'Blocked for FPS / esports titles to protect frame pacing and anti-cheat.'
                  : 'Per-game background RAM trim is off (enable it on this Game Profile for non-FPS games).'));
            session.gameActiveDetected = active;
            if (!detectedGameName && guardRes?.gameName) {
              detectedGameName = String(guardRes.gameName).trim().slice(0, 80);
              session.gameName = detectedGameName;
            }
            step.status = 'done';
            step.beforeLabel = active ? 'Game Active' : 'Idle Desktop';
            step.afterLabel = 'User-Mode Safe';
            step.savedLabel = !active
              ? 'All Steps Safe'
              : (allowTrimWhileGaming ? 'BG Trim Opt-In' : 'RAM Trim Guarded');
            step.detail = !active
              ? 'No active game or anti-cheat conflict detected. Full pre-game preparation cleared.'
              : (allowTrimWhileGaming
                ? `Active non-FPS game${detectedGameName ? ` (${detectedGameName})` : ''} with opt-in background trim enabled. Game, foreground window, and protected apps are skipped.`
                : `Detected active session${detectedGameName ? ` (${detectedGameName})` : ''}. ${trimGuardReason}`);
          } else if (step.id === 'health_driver_check') {
            const hdRes = await checkHealthDriversFn().catch((err) => ({ ok: false, warnings: [], error: err?.message }));
            const warnings = Array.isArray(hdRes?.warnings) ? hdRes.warnings.filter(Boolean) : [];
            if (hdRes?.ok === false) {
              step.status = 'skipped';
              step.savedLabel = 'Unavailable';
              step.detail = hdRes?.error || 'System health & driver check unavailable in this environment.';
            } else {
              step.status = 'done';
              const freeGb = Number.isFinite(Number(hdRes?.freeRamGb)) ? `${Number(hdRes.freeRamGb).toFixed(1)} GB free` : '';
              const driverLabel = hdRes?.gpuDriverLabel ? String(hdRes.gpuDriverLabel) : 'User-Mode OK';
              step.beforeLabel = freeGb || 'Read-Only Scan';
              step.afterLabel = driverLabel;
              step.savedLabel = warnings.length > 0 ? `${warnings.length} Advisory` : 'All Clear';
              step.detail = warnings.length > 0
                ? warnings.join(' · ')
                : (hdRes?.summary || 'Thermals, free RAM, reboot flags, and GPU telemetry look ready.');
            }
          } else if (step.id === 'ram_headroom') {
            // Skip mid-game RAM trimming unless explicitly opted in for a non-FPS / non-anti-cheat game
            if (gameActiveDetected && !allowTrimWhileGaming) {
              step.status = 'skipped';
              step.beforeLabel = 'Game Running';
              step.afterLabel = 'Untouched';
              step.savedLabel = 'Anti-Cheat Safe';
              step.detail = trimGuardReason || 'Skipped automatically while a game is active.';
            } else {
              const res = await trimSystemRamFn({ allowWhileGaming: allowTrimWhileGaming }).catch((err) => ({ ok: false, error: err?.message }));
              const freedMb = Number(res?.freedMb ?? res?.reclaimedMb ?? 0) || 0;
              const beforeMb = Number(res?.beforeMb ?? 0) || 0;
              const afterMb = Number(res?.afterMb ?? 0) || (beforeMb > 0 ? Math.max(0, beforeMb - freedMb) : 0);
              if (res?.skipped || res?.ok === false || res?.success === false) {
                step.status = 'skipped';
                step.savedLabel = 'Skipped';
                step.detail = res?.reason || res?.error || 'System RAM trim unavailable in this environment.';
              } else {
                const trimmedCnt = Number(res?.trimmedCount);
                const hasTrimCount = Number.isFinite(trimmedCnt);
                step.status = 'done';
                step.reclaimedMb = Number(freedMb.toFixed(1));
                step.beforeLabel = beforeMb > 0 ? `${(beforeMb / 1024).toFixed(1)} GB` : 'Active';
                step.afterLabel = afterMb > 0 ? `${(afterMb / 1024).toFixed(1)} GB` : (freedMb > 0 || (hasTrimCount && trimmedCnt > 0) ? 'Trimmed' : 'No Idle RAM');
                step.savedLabel = freedMb > 0 ? `-${freedMb.toFixed(0)} MB` : (hasTrimCount && trimmedCnt === 0 ? '0 MB' : 'Trimmed');
                step.detail = freedMb <= 0 && hasTrimCount && trimmedCnt === 0
                  ? 'No eligible idle background processes had reclaimable working-set memory.'
                  : (allowTrimWhileGaming
                    ? 'Trimmed idle background memory during non-FPS game (skipped game, foreground window, and protected apps).'
                    : 'Reclaimed stale background working sets without touching protected processes.');
              }
            }
          } else if (step.id === 'browser_trim') {
            if (gameActiveDetected && !allowTrimWhileGaming) {
              step.status = 'skipped';
              step.beforeLabel = 'Game Running';
              step.afterLabel = 'Untouched';
              step.savedLabel = 'Anti-Cheat Safe';
              step.detail = trimGuardReason || 'Skipped automatically while a game is active to keep foreground gameplay uninterrupted.';
            } else {
              const res = await trimBrowserRamFn({ allowWhileGaming: allowTrimWhileGaming }).catch((err) => ({ ok: false, error: err?.message }));
              const freedMb = Number(res?.totalFreedMb ?? res?.freedMb ?? 0) || 0;
              const beforeMb = Number(res?.totalBeforeMb ?? res?.beforeMb ?? 0) || 0;
              const afterMb = Number(res?.totalAfterMb ?? res?.afterMb ?? 0) || 0;
              if (res?.skipped || res?.ok === false) {
                step.status = 'skipped';
                step.savedLabel = 'Skipped';
                step.detail = res?.reason || res?.error || 'No eligible background browser processes found.';
              } else {
                step.status = 'done';
                step.reclaimedMb = Number(freedMb.toFixed(1));
                step.beforeLabel = beforeMb > 0 ? `${(beforeMb / 1024).toFixed(2)} GB` : 'Open Tabs';
                step.afterLabel = afterMb > 0 ? `${(afterMb / 1024).toFixed(2)} GB` : 'Trimmed';
                step.savedLabel = freedMb > 0 ? `-${freedMb.toFixed(0)} MB` : '0 MB';
                step.detail = `Trimmed ${res?.trimmedProcessCount ?? 0} background browser process(es) with all tabs kept open.`;
              }
            }
          } else if (step.id === 'gaming_ultra') {
            const prev = await getGamingUltraFn().catch(() => ({ active: false, powerScheme: 'Balanced' }));
            const prevActive = Boolean(prev?.active);
            const prevScheme = prev?.powerScheme || prev?.powerPlan || 'Balanced';
            if (prevActive || profileHandledUltra) {
              step.status = 'done';
              step.reversible = false;
              step.beforeLabel = prevScheme;
              step.afterLabel = profileHandledUltra ? 'Handled by Profile' : 'Already Engaged';
              step.savedLabel = 'Active';
              step.detail = profileHandledUltra
                ? 'Gaming Ultra Mode is managed by your active Game Profile (auto-reverts on exit) — avoided duplicate toggle.'
                : 'Gaming Ultra Mode was already active before Launchpad ran — left unchanged.';
            } else {
              const applied = await setGamingUltraFn(true).catch((err) => ({ success: false, error: err?.message }));
              if (applied?.success === false) {
                step.status = 'skipped';
                step.savedLabel = 'Needs Admin';
                step.detail = applied?.error || 'Could not engage Gaming Ultra Mode (check administrator privileges).';
              } else {
                step.status = 'done';
                step.reversible = true;
                step.previousSnapshot = { gamingUltraActive: false, powerScheme: prevScheme };
                step.beforeLabel = prevScheme;
                step.afterLabel = applied?.powerScheme || applied?.powerPlan || 'Gaming Ultra';
                step.savedLabel = 'Reversible';
                step.detail = 'Engaged Gaming Ultra power profile with original scheme saved for 1-click auto-restore.';
                await recordLedgerFn({
                  category: 'gaming_launchpad',
                  label: 'Pre-Game Launchpad — Gaming Ultra Mode',
                  reverted: false,
                  reversible: true,
                  originalState: { active: false, powerScheme: prevScheme },
                  currentState: { active: true, powerScheme: step.afterLabel }
                }).catch(() => {});
              }
            }
          } else if (step.id === 'dns_preflight') {
            const dnsRes = await probeDnsLatencyFn().catch((err) => ({ ok: false, error: err?.message }));
            if (dnsRes?.ok === false) {
              step.status = 'skipped';
              step.savedLabel = 'Offline';
              step.detail = dnsRes?.error || 'DNS probe unavailable offline.';
            } else {
              const beforeMs = Number.isFinite(Number(dnsRes?.beforeMs)) ? Number(dnsRes.beforeMs) : null;
              const afterMs = Number.isFinite(Number(dnsRes?.afterMs)) ? Number(dnsRes.afterMs) : beforeMs;
              const delta = beforeMs !== null && afterMs !== null ? Math.max(0, beforeMs - afterMs) : 0;
              step.status = 'done';
              step.beforeLabel = beforeMs !== null ? `${Math.round(beforeMs)} ms` : 'Probing';
              step.afterLabel = afterMs !== null ? `${Math.round(afterMs)} ms` : (dnsRes?.presetName || 'OK');
              step.savedLabel = delta > 0 ? `-${Math.round(delta)} ms` : (dnsRes?.dohActive ? 'DoH Ready' : 'Verified');
              step.detail = `Active resolver: ${dnsRes?.presetName || 'System DNS'}${dnsRes?.dohActive ? ' (Encrypted DoH active)' : ''}.`;
            }
          } else if (step.id === 'focus_shield') {
            const shieldRes = await setFocusShieldFn(true, { sessionId, gameName: detectedGameName }).catch((err) => ({ success: false, error: err?.message }));
            if (shieldRes?.success === false) {
              step.status = 'skipped';
              step.savedLabel = 'Skipped';
              step.detail = shieldRes?.error || 'Could not enable Focus Shield.';
            } else {
              step.status = 'done';
              step.reversible = true;
              step.previousSnapshot = { focusShieldActive: false };
              step.beforeLabel = 'Normal Alerts';
              step.afterLabel = 'Shield Active';
              step.savedLabel = 'Reversible';
              step.detail = 'Scheduled background sweeps paused cleanly until you exit or click Restore All.';
              await recordLedgerFn({
                category: 'gaming_launchpad',
                label: 'Pre-Game Launchpad — Focus Shield',
                reverted: false,
                reversible: true,
                originalState: { focusShieldActive: false },
                currentState: { focusShieldActive: true }
              }).catch(() => {});
            }
          }
        } catch (err) {
          step.status = 'skipped';
          step.savedLabel = 'Fallback';
          step.detail = err?.message || 'Step skipped safely.';
        }

        step.durationMs = Math.max(0, nowFn() - stepStartMs);
        notify(step.id);
      }

      session.status = 'ready';
      session.activeStepId = null;
      session.completedAt = new Date(nowFn()).toISOString();
      session.readinessPercent = 100;
      archiveSession(session, 'ready');
      persist();
      emitProgressFn({
        phase: 'ready',
        sessionId,
        activeStepId: null,
        readinessPercent: 100,
        activeSession: buildPublicState().activeSession
      });

      return {
        success: true,
        sessionId,
        state: getState()
      };
    } finally {
      runInFlight = false;
      if (pendingExitReason && state.autoRestoreOnExit && state.activeSession?.status === 'ready') {
        const queuedReason = pendingExitReason;
        pendingExitReason = null;
        await revertAll(queuedReason).catch(() => {});
      } else {
        pendingExitReason = null;
      }
    }
  }

  async function revertSingleStepInternal(step) {
    if (!step || !step.reversible || step.status !== 'done' || step.reverted) {
      return { reverted: false, reason: 'Step is not active or not reversible.' };
    }
    const snap = step.previousSnapshot || {};
    if (step.id === 'gaming_ultra') {
      await setGamingUltraFn(Boolean(snap.gamingUltraActive)).catch(() => ({ success: false }));
      step.reverted = true;
      step.revertedAt = new Date(nowFn()).toISOString();
      step.status = 'reverted';
      step.savedLabel = 'Restored';
      step.detail = `Restored ${snap.powerScheme || 'Balanced'} power profile.`;
      await recordLedgerFn({
        category: 'gaming_launchpad',
        label: 'Pre-Game Launchpad — Gaming Ultra Mode',
        reverted: true,
        reversible: true,
        originalState: { active: false, powerScheme: snap.powerScheme || 'Balanced' },
        currentState: { active: false, powerScheme: snap.powerScheme || 'Balanced' }
      }).catch(() => {});
      return { reverted: true };
    }
    if (step.id === 'focus_shield') {
      await setFocusShieldFn(false, { sessionId: state.activeSession?.sessionId || '' }).catch(() => ({ success: false }));
      step.reverted = true;
      step.revertedAt = new Date(nowFn()).toISOString();
      step.status = 'reverted';
      step.savedLabel = 'Restored';
      step.detail = 'Background Focus Shield disengaged — normal maintenance schedule restored.';
      await recordLedgerFn({
        category: 'gaming_launchpad',
        label: 'Pre-Game Launchpad — Focus Shield',
        reverted: true,
        reversible: true,
        originalState: { focusShieldActive: false },
        currentState: { focusShieldActive: false }
      }).catch(() => {});
      return { reverted: true };
    }
    return { reverted: false, reason: 'No revert handler for step.' };
  }

  async function revertStep(stepId) {
    if (!VALID_STEP_IDS.has(stepId)) {
      return { success: false, error: `Unknown Launchpad step: ${stepId}`, state: getState() };
    }
    if (!state.activeSession) {
      return { success: false, error: 'No active Launchpad session to revert.', state: getState() };
    }
    const step = state.activeSession.steps.find((s) => s.id === stepId);
    const res = await revertSingleStepInternal(step);
    if (!res.reverted) {
      return { success: false, error: res.reason, state: getState() };
    }
    const counts = summarizeReversibleCounts(state.activeSession);
    if (counts.activeReversibleCount === 0) {
      state.activeSession.status = 'restored';
      archiveSession(state.activeSession, 'restored');
    }
    persist();
    emitProgressFn({
      phase: state.activeSession.status,
      sessionId: state.activeSession.sessionId,
      activeStepId: null,
      readinessPercent: state.activeSession.readinessPercent,
      activeSession: buildPublicState().activeSession
    });
    return { success: true, revertedStepId: stepId, state: getState() };
  }

  async function revertAll(reason = 'manual-restore') {
    if (!state.activeSession) {
      emitProgressFn({
        phase: 'restored',
        sessionId: '',
        activeStepId: null,
        readinessPercent: 0,
        revertPercent: 100,
        activeSession: null
      });
      return { success: true, revertedCount: 0, skippedCount: 0, state: getState() };
    }
    let revertedCount = 0;
    let skippedCount = 0;
    const reversed = [...state.activeSession.steps].reverse();
    const reversibleSteps = reversed.filter((s) => s.reversible && s.status === 'done' && !s.reverted);
    const totalRev = Math.max(1, reversibleSteps.length);
    let doneRev = 0;
    for (const step of reversibleSteps) {
      emitProgressFn({
        phase: 'reverting',
        sessionId: state.activeSession.sessionId,
        activeStepId: step.id,
        readinessPercent: state.activeSession.readinessPercent,
        revertPercent: Math.round((doneRev / totalRev) * 100),
        activeSession: buildPublicState().activeSession
      });
      const res = await revertSingleStepInternal(step);
      if (res.reverted) revertedCount += 1;
      else skippedCount += 1;
      doneRev += 1;
      emitProgressFn({
        phase: 'reverting',
        sessionId: state.activeSession.sessionId,
        activeStepId: step.id,
        readinessPercent: state.activeSession.readinessPercent,
        revertPercent: Math.round((doneRev / totalRev) * 100),
        activeSession: buildPublicState().activeSession
      });
    }
    state.activeSession.status = 'restored';
    state.activeSession.restoredAt = new Date(nowFn()).toISOString();
    state.activeSession.restoreReason = reason;
    archiveSession(state.activeSession, 'restored');
    persist();
    emitProgressFn({
      phase: 'restored',
      sessionId: state.activeSession.sessionId,
      activeStepId: null,
      readinessPercent: 0,
      revertPercent: 100,
      activeSession: buildPublicState().activeSession
    });
    return {
      success: true,
      revertedCount,
      skippedCount,
      reason,
      state: getState()
    };
  }

  async function handleAutoGameEvent(event, payload = {}) {
    if (event === 'game-started' && state.autoTriggerEnabled) {
      pendingExitReason = null;
      if (runInFlight) return { handled: false, reason: 'in-flight' };
      return await runLaunchpad({
        triggerSource: 'auto-game-launch',
        gameName: payload.gameName || '',
        allowBackgroundRamTrim: Boolean(payload.allowBackgroundRamTrim),
        profileHandledUltra: Boolean(payload.profileHandledUltra)
      });
    }
    if (event === 'game-exited' && state.autoRestoreOnExit) {
      if (runInFlight) {
        // Game closed before auto-trigger finished: queue automatic revert right after completion
        pendingExitReason = 'auto-game-exit';
        return { handled: true, queued: true, reason: 'queued-until-run-finishes' };
      }
      if (state.activeSession?.status === 'ready') {
        return await revertAll('auto-game-exit');
      }
    }
    return { handled: false };
  }

  return {
    getState,
    configure,
    runLaunchpad,
    revertStep,
    revertAll,
    handleAutoGameEvent
  };
}

module.exports = {
  STATE_FILE_NAME,
  STEP_DEFINITIONS,
  VALID_STEP_IDS,
  DEFAULT_ENABLED_STEPS,
  computeReadinessPercent,
  summarizeReversibleCounts,
  createPreGameLaunchpad
};
