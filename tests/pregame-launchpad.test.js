const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const {
  STEP_DEFINITIONS,
  computeReadinessPercent,
  createPreGameLaunchpad
} = require('../electron/engines/pregame-launchpad');
const ipcValidator = require('../electron/ipc-validator');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sn-launchpad-test-'));
}

test('Pre-Game Launchpad: manual run executes all 6 steps, computes savings, and records reversible ledger entries', async () => {
  const dir = makeTempDir();
  const ledgerEntries = [];
  const progressEvents = [];
  let ultraActive = false;
  let shieldActive = false;

  try {
    const lp = createPreGameLaunchpad({
      userDataPath: dir,
      isGameActive: async () => ({ active: false, gameName: '' }),
      trimSystemRam: async () => ({ ok: true, beforeMb: 14336, afterMb: 12698, freedMb: 1638 }),
      trimBrowserRam: async () => ({ ok: true, totalBeforeMb: 3870, totalAfterMb: 2770, totalFreedMb: 1100, trimmedProcessCount: 18 }),
      getGamingUltraStatus: async () => ({ active: ultraActive, powerScheme: ultraActive ? 'Gaming Ultra' : 'Balanced' }),
      setGamingUltraMode: async (enable) => {
        ultraActive = Boolean(enable);
        return { success: true, powerScheme: ultraActive ? 'Gaming Ultra' : 'Balanced' };
      },
      probeDnsLatency: async () => ({ ok: true, beforeMs: 28, afterMs: 19, presetName: 'Cloudflare', dohActive: true }),
      setFocusShield: async (enabled) => {
        shieldActive = Boolean(enabled);
        return { success: true, active: shieldActive };
      },
      recordLedger: async (entry) => { ledgerEntries.push(entry); },
      onProgress: (ev) => { progressEvents.push(ev); }
    });

    const res = await lp.runLaunchpad({ triggerSource: 'manual' });
    assert.equal(res.success, true);
    assert.equal(res.state.activeSession.status, 'ready');
    assert.equal(res.state.activeSession.readinessPercent, 100);
    assert.equal(res.state.activeSession.totalReclaimedMb, 2738);
    assert.equal(ultraActive, true);
    assert.equal(shieldActive, true);
    assert.equal(ledgerEntries.length, 2);
    assert.ok(progressEvents.length >= STEP_DEFINITIONS.length);

    // Individual step revert: gaming_ultra only
    const revUltra = await lp.revertStep('gaming_ultra');
    assert.equal(revUltra.success, true);
    assert.equal(ultraActive, false);
    assert.equal(shieldActive, true);
    assert.equal(revUltra.state.activeSession.activeReversibleCount, 1);

    // Revert all remaining (focus_shield)
    const revAll = await lp.revertAll('manual-restore');
    assert.equal(revAll.success, true);
    assert.equal(revAll.revertedCount, 1);
    assert.equal(shieldActive, false);
    assert.equal(revAll.state.activeSession.status, 'restored');
    assert.equal(revAll.state.activeSession.activeReversibleCount, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Pre-Game Launchpad: anti-cheat invariant skips RAM and browser trimming when game is active or auto-triggered', async () => {
  const dir = makeTempDir();
  let ramCalled = 0;
  let browserCalled = 0;
  let ultraActive = false;

  try {
    const lp = createPreGameLaunchpad({
      userDataPath: dir,
      isGameActive: async () => ({ active: true, gameName: 'Valorant' }),
      trimSystemRam: async () => { ramCalled += 1; return { ok: true, freedMb: 500 }; },
      trimBrowserRam: async () => { browserCalled += 1; return { ok: true, totalFreedMb: 400 }; },
      getGamingUltraStatus: async () => ({ active: ultraActive, powerScheme: 'Balanced' }),
      setGamingUltraMode: async (en) => { ultraActive = Boolean(en); return { success: true, powerScheme: ultraActive ? 'Gaming Ultra' : 'Balanced' }; },
      probeDnsLatency: async () => ({ ok: true, beforeMs: 22, afterMs: 22, presetName: 'Cloudflare', dohActive: true }),
      setFocusShield: async () => ({ success: true })
    });

    lp.configure({ autoTriggerEnabled: true, autoRestoreOnExit: true });
    const res = await lp.handleAutoGameEvent('game-started', { gameName: 'Valorant' });
    assert.equal(res.success, true);
    assert.equal(ramCalled, 0, 'RAM trim must NEVER run automatically while a game is active');
    assert.equal(browserCalled, 0, 'Browser trim must NEVER run automatically while a game is active');

    const ramStep = res.state.activeSession.steps.find((s) => s.id === 'ram_headroom');
    const brStep = res.state.activeSession.steps.find((s) => s.id === 'browser_trim');
    assert.equal(ramStep.status, 'skipped');
    assert.equal(brStep.status, 'skipped');
    assert.equal(res.state.activeSession.gameActiveDetected, true);

    // Auto-restore when game exits
    const exitRes = await lp.handleAutoGameEvent('game-exited', { gameName: 'Valorant' });
    assert.equal(exitRes.success, true);
    assert.equal(ultraActive, false);
    assert.equal(exitRes.state.activeSession.status, 'restored');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Pre-Game Launchpad: configuration persists atomically and honors disabled steps except anti_cheat_guard', async () => {
  const dir = makeTempDir();
  try {
    const lp1 = createPreGameLaunchpad({ userDataPath: dir });
    lp1.configure({
      autoTriggerEnabled: true,
      autoRestoreOnExit: false,
      enabledSteps: { browser_trim: false, anti_cheat_guard: false }
    });

    const lp2 = createPreGameLaunchpad({ userDataPath: dir });
    const st = lp2.getState();
    assert.equal(st.autoTriggerEnabled, true);
    assert.equal(st.autoRestoreOnExit, false);
    assert.equal(st.enabledSteps.browser_trim, false);

    const runRes = await lp2.runLaunchpad({ triggerSource: 'manual' });
    const guardStep = runRes.state.activeSession.steps.find((s) => s.id === 'anti_cheat_guard');
    const browserStep = runRes.state.activeSession.steps.find((s) => s.id === 'browser_trim');
    assert.equal(guardStep.status, 'done', 'anti_cheat_guard must always run');
    assert.equal(browserStep.status, 'skipped', 'disabled browser_trim must be skipped');
    assert.equal(computeReadinessPercent(runRes.state.activeSession.steps), 100);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Pre-Game Launchpad: IPC validator enforces strict step allowlist and argument types', () => {
  assert.equal(ipcValidator.validateChannelArgs('launchpad:getState', []).valid, true);
  assert.equal(ipcValidator.validateChannelArgs('launchpad:configure', [{ autoTriggerEnabled: true, enabledSteps: { browser_trim: false } }]).valid, true);
  assert.equal(ipcValidator.validateChannelArgs('launchpad:configure', [{ enabledSteps: { invalid_step: true } }]).valid, false);
  assert.equal(ipcValidator.validateChannelArgs('launchpad:run', [{ triggerSource: 'manual', gameName: 'TestGame' }]).valid, true);
  assert.equal(ipcValidator.validateChannelArgs('launchpad:run', [{ triggerSource: 'shell-exec' }]).valid, false);
  assert.equal(ipcValidator.validateChannelArgs('launchpad:revertStep', ['gaming_ultra']).valid, true);
  assert.equal(ipcValidator.validateChannelArgs('launchpad:revertStep', ['health_driver_check']).valid, true);
  assert.equal(ipcValidator.validateChannelArgs('launchpad:revertStep', ['__proto__']).valid, false);
  assert.equal(ipcValidator.validateChannelArgs('launchpad:revertAll', ['manual-restore']).valid, true);
});

test('Pre-Game Launchpad: health_driver_check reports read-only advisories without blocking Launchpad', async () => {
  const dir = makeTempDir();
  try {
    const lp = createPreGameLaunchpad({
      userDataPath: dir,
      checkSystemHealthAndDrivers: async () => ({
        ok: true,
        status: 'warning',
        freeRamGb: 2.1,
        gpuDriverLabel: 'RTX 4080',
        warnings: ['Low free RAM (2.1 GB available).', 'GPU already warm (82°C).']
      })
    });
    const res = await lp.runLaunchpad({ triggerSource: 'manual' });
    assert.equal(res.success, true);
    const step = res.state.activeSession.steps.find((s) => s.id === 'health_driver_check');
    assert.equal(step.status, 'done');
    assert.equal(step.savedLabel, '2 Advisory');
    assert.equal(step.beforeLabel, '2.1 GB free');
    assert.equal(step.afterLabel, 'RTX 4080');
    assert.match(step.detail, /Low free RAM/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Pre-Game Launchpad: UI, ForgedIcon, AppGuideModal, and browser shim are wired in sync', () => {
  const gaming = fs.readFileSync(path.join(root, 'src/tabs/GamingHubTab.jsx'), 'utf8');
  assert.match(gaming, /id:\s*'launchpad'/);
  assert.match(gaming, /PreGameLaunchpadPanel/);

  const icon = fs.readFileSync(path.join(root, 'src/components/ForgedIcon.jsx'), 'utf8');
  assert.match(icon, /case 'launchpad':/);

  const guide = fs.readFileSync(path.join(root, 'src/components/AppGuideModal.jsx'), 'utf8');
  assert.match(guide, /Launchpad/);
  assert.match(guide, /subTab:\s*'launchpad'/);

  const shim = fs.readFileSync(path.join(root, 'src/utils/webElectronShim.mjs'), 'utf8');
  assert.match(shim, /runLaunchpad:/);
  assert.match(shim, /revertLaunchpadStep:/);
  assert.match(shim, /revertLaunchpadAll:/);
});

test('Pre-Game Launchpad: live progress stream is monotonic and transitions cleanly to ready then restored', async () => {
  const dir = makeTempDir();
  const events = [];
  try {
    const lp = createPreGameLaunchpad({
      userDataPath: dir,
      isGameActive: async () => ({ active: false, gameName: '' }),
      trimSystemRam: async () => ({ ok: true, beforeMb: 12288, afterMb: 11264, freedMb: 1024 }),
      trimBrowserRam: async () => ({ ok: true, totalBeforeMb: 2048, totalAfterMb: 1536, totalFreedMb: 512, trimmedProcessCount: 8 }),
      getGamingUltraStatus: async () => ({ active: false, powerScheme: 'Balanced' }),
      setGamingUltraMode: async (en) => ({ success: true, powerScheme: en ? 'Gaming Ultra' : 'Balanced' }),
      probeDnsLatency: async () => ({ ok: true, beforeMs: 26, afterMs: 18, presetName: 'Cloudflare', dohActive: true }),
      setFocusShield: async (en) => ({ success: true, active: Boolean(en) }),
      onProgress: (ev) => events.push(ev)
    });

    const runRes = await lp.runLaunchpad({ triggerSource: 'manual' });
    assert.equal(runRes.success, true);

    // Every progress emission during run must have monotonic readiness 0..100
    let prevPct = 0;
    for (const ev of events) {
      assert.ok(ev.readinessPercent >= prevPct, `readinessPercent dropped from ${prevPct} to ${ev.readinessPercent}`);
      assert.ok(ev.readinessPercent <= 100);
      prevPct = ev.readinessPercent;
    }

    // Confirm step order & terminal ready event
    const runningIds = events.filter((e) => e.phase === 'running' && e.activeStepId && e.activeSession.steps.find((s) => s.id === e.activeStepId)?.status === 'running').map((e) => e.activeStepId);
    assert.deepEqual(runningIds, STEP_DEFINITIONS.map((s) => s.id));
    const readyEvent = events[events.length - 1];
    assert.equal(readyEvent.phase, 'ready');
    assert.equal(readyEvent.readinessPercent, 100);
    assert.equal(readyEvent.activeSession.totalReclaimedMb, 1536);
    assert.equal(readyEvent.activeSession.activeReversibleCount, 2);
    assert.equal(readyEvent.activeSession.revertedCount, 0);

    // Revert all emits final restored event with zero active rollbacks
    const revRes = await lp.revertAll('manual-restore');
    assert.equal(revRes.revertedCount, 2);
    const restoredEvent = events[events.length - 1];
    assert.equal(restoredEvent.phase, 'restored');
    assert.equal(restoredEvent.readinessPercent, 0);
    assert.equal(restoredEvent.activeSession.activeReversibleCount, 0);
    assert.equal(restoredEvent.activeSession.revertedCount, 2);
    assert.equal(restoredEvent.activeSession.totalReclaimedMb, 1536);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Pre-Game Launchpad: auto-restore respects autoRestoreOnExit=false and handles revert edge cases safely', async () => {
  const dir = makeTempDir();
  let ultraActive = false;
  let resolveSlowStep;
  const slowGate = new Promise((resolve) => { resolveSlowStep = resolve; });

  try {
    const lp = createPreGameLaunchpad({
      userDataPath: dir,
      isGameActive: async () => {
        await slowGate;
        return { active: false, gameName: '' };
      },
      getGamingUltraStatus: async () => ({ active: ultraActive, powerScheme: 'Balanced' }),
      setGamingUltraMode: async (en) => { ultraActive = Boolean(en); return { success: true, powerScheme: ultraActive ? 'Gaming Ultra' : 'Balanced' }; },
      setFocusShield: async () => ({ success: true })
    });

    // Empty session revertAll is idempotent
    const emptyRev = await lp.revertAll();
    assert.equal(emptyRev.success, true);
    assert.equal(emptyRev.revertedCount, 0);

    // Concurrent run guard
    const firstRunPromise = lp.runLaunchpad({ triggerSource: 'manual' });
    const concurrentRes = await lp.runLaunchpad({ triggerSource: 'manual' });
    assert.equal(concurrentRes.success, false);
    assert.match(concurrentRes.error, /already running/i);
    resolveSlowStep();
    const firstRun = await firstRunPromise;
    assert.equal(firstRun.success, true);
    assert.equal(ultraActive, true);

    // Non-reversible step revert rejected cleanly
    const nonRev = await lp.revertStep('ram_headroom');
    assert.equal(nonRev.success, false);

    // Double-revert of reversible step rejected cleanly
    assert.equal((await lp.revertStep('gaming_ultra')).success, true);
    assert.equal(ultraActive, false);
    assert.equal((await lp.revertStep('gaming_ultra')).success, false);

    // Disable autoRestoreOnExit: game-exited must leave focus_shield active
    lp.configure({ autoRestoreOnExit: false });
    const exitSkipped = await lp.handleAutoGameEvent('game-exited', { gameName: 'TestGame' });
    assert.equal(exitSkipped.handled, false);
    assert.equal(lp.getState().activeSession.status, 'ready');
    assert.equal(lp.getState().activeSession.activeReversibleCount, 1);

    // Re-enable autoRestoreOnExit: game-exited restores remaining step and updates history
    lp.configure({ autoRestoreOnExit: true });
    const exitRestored = await lp.handleAutoGameEvent('game-exited', { gameName: 'TestGame' });
    assert.equal(exitRestored.success, true);
    assert.equal(exitRestored.revertedCount, 1);
    assert.equal(exitRestored.state.activeSession.status, 'restored');
    assert.equal(exitRestored.state.history[0].status, 'restored');
    assert.equal(exitRestored.state.history[0].stepsReverted, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Non-FPS Background RAM Trim Guard & Launchpad Auto-Trigger Coordination', async () => {
  const {
    isFpsOrEsportsGame,
    isLiveAntiCheatRunning,
    canAllowBackgroundRamTrim
  } = require('../electron/engines/anticheat-guard');

  // FPS / esports titles are always hard-blocked
  for (const name of ['cs2.exe', 'Counter-Strike 2', 'VALORANT-Win64-Shipping.exe', 'r5apex.exe', 'FortniteClient-Win64-Shipping.exe', 'RainbowSix.exe']) {
    assert.equal(isFpsOrEsportsGame(name), true, `Expected FPS lock for ${name}`);
    const check = canAllowBackgroundRamTrim({ name, processName: name, allowBackgroundRamTrim: true });
    assert.equal(check.allowed, false, `Expected trim blocked for ${name}`);
  }

  // Non-FPS single-player titles can opt in when no anti-cheat is running
  const bg3 = { name: "Baldur's Gate 3", processName: 'bg3_dx11.exe', allowBackgroundRamTrim: true };
  assert.equal(isFpsOrEsportsGame(bg3.processName), false);
  assert.equal(canAllowBackgroundRamTrim(bg3, { runningProcessNames: ['chrome.exe', 'discord.exe'] }).allowed, true);
  // Default (not opted in) stays blocked
  assert.equal(canAllowBackgroundRamTrim({ ...bg3, allowBackgroundRamTrim: false }).allowed, false);
  // Live anti-cheat running blocks even opted-in non-FPS games
  assert.equal(isLiveAntiCheatRunning(['EasyAntiCheat_EOS.exe']), true);
  assert.equal(canAllowBackgroundRamTrim(bg3, { runningProcessNames: ['EasyAntiCheat_EOS.exe'] }).allowed, false);

  // Pre-Game Launchpad auto-trigger runs BOTH trims for opted-in non-FPS, and skips duplicate Gaming Ultra
  const dir = makeTempDir();
  try {
    let sysTrimCalls = 0;
    let brTrimCalls = 0;
    let ultraSetCalls = 0;
    const lp = createPreGameLaunchpad({
      userDataPath: dir,
      isGameActive: async () => ({
        active: true,
        gameName: 'Witcher 3',
        antiCheatRunning: false,
        isFpsGame: false,
        allowBackgroundRamTrim: true
      }),
      trimSystemRam: async () => { sysTrimCalls++; return { ok: true, freedMb: 640, beforeMb: 10240, afterMb: 9600 }; },
      trimBrowserRam: async () => { brTrimCalls++; return { ok: true, totalFreedMb: 320, totalBeforeMb: 1600, totalAfterMb: 1280, trimmedProcessCount: 5 }; },
      getGamingUltraStatus: async () => ({ active: false, powerScheme: 'Balanced' }),
      setGamingUltraMode: async () => { ultraSetCalls++; return { success: true }; },
      probeDnsLatency: async () => ({ ok: true, beforeMs: 20, afterMs: 18 }),
      setFocusShield: async () => ({ success: true })
    });
    lp.configure({ autoTriggerEnabled: true });

    const res = await lp.handleAutoGameEvent('game-started', {
      gameName: 'Witcher 3',
      allowBackgroundRamTrim: true,
      profileHandledUltra: true
    });
    assert.equal(res.success, true);
    assert.equal(sysTrimCalls, 1, 'Opted-in non-FPS auto-trigger must run system RAM trim');
    assert.equal(brTrimCalls, 1, 'Opted-in non-FPS auto-trigger must run browser RAM trim');
    assert.equal(ultraSetCalls, 0, 'Must not double-toggle Gaming Ultra when profile already handles it');

    const ramStep = res.state.activeSession.steps.find((s) => s.id === 'ram_headroom');
    const brStep = res.state.activeSession.steps.find((s) => s.id === 'browser_trim');
    const ultraStep = res.state.activeSession.steps.find((s) => s.id === 'gaming_ultra');
    assert.equal(ramStep.status, 'done');
    assert.equal(brStep.status, 'done');
    assert.equal(ultraStep.afterLabel, 'Handled by Profile');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // Regression: ipc-extended-routes.js must call real optimizer.flushRamWorkingSet() (never flushStandbyList),
  // convert real freedBytes/initialFreeGB/newFreeGB fields, pass userDataPath to setGamingUltraMode,
  // and check ALL running processes via tasklist.exe + parseTasklistCsvNames (never missing listRunningProcesses).
  const routesSrc = fs.readFileSync(path.join(root, 'electron/ipc-extended-routes.js'), 'utf8');
  assert.doesNotMatch(routesSrc, /flushStandbyList/, 'Non-existent optimizer.flushStandbyList must not be referenced');
  assert.doesNotMatch(routesSrc, /gameProfiles\.listRunningProcesses/, 'Non-existent gameProfiles.listRunningProcesses must not be referenced');
  assert.match(routesSrc, /optimizer\.flushRamWorkingSet/, 'Must wire real optimizer.flushRamWorkingSet');
  assert.match(routesSrc, /r\?\.freedBytes/, 'Must map real flushRamWorkingSet freedBytes field');
  assert.match(routesSrc, /r\?\.initialFreeGB/, 'Must map real flushRamWorkingSet initialFreeGB field');
  assert.match(routesSrc, /r\?\.newFreeGB/, 'Must map real flushRamWorkingSet newFreeGB field');
  assert.match(routesSrc, /queryAllRunningProcessNames\(gameProfiles\.parseTasklistCsvNames/, 'Must scan all running processes including anti-cheat services');
  assert.match(routesSrc, /optimizer\.setGamingUltraMode\(Boolean\(enable\), \{ userDataPath, skipLedger: true \}\)/, 'Must pass userDataPath to Launchpad setGamingUltraMode');

  // Hardening: minimized FPS/esports game in background blocks even opted-in non-FPS trim
  assert.equal(canAllowBackgroundRamTrim(bg3, { runningProcessNames: ['cs2.exe', 'chrome.exe'] }).allowed, false);

  // Hardening: flushRamWorkingSet coalesces concurrent invocations via in-flight promise
  const optSrc = fs.readFileSync(path.join(root, 'electron/engines/optimizer.js'), 'utf8');
  assert.match(optSrc, /let ramTrimInFlightPromise = null;/);

  // Hardening: game-exited arriving while auto-trigger run is still in-flight queues automatic revert
  const dir2 = makeTempDir();
  let releaseCheck;
  const checkGate = new Promise((resolve) => { releaseCheck = resolve; });
  try {
    const lp2 = createPreGameLaunchpad({
      userDataPath: dir2,
      isGameActive: async () => {
        await checkGate;
        return { active: true, gameName: 'Stardew', antiCheatRunning: false, isFpsGame: false, allowBackgroundRamTrim: true };
      },
      trimSystemRam: async () => ({ ok: true, freedMb: 0, beforeMb: 8192, afterMb: 8192, trimmedCount: 0 }),
      trimBrowserRam: async () => ({ ok: true, totalFreedMb: 0, totalBeforeMb: 0, totalAfterMb: 0, trimmedProcessCount: 0 }),
      getGamingUltraStatus: async () => ({ active: false, powerScheme: 'Balanced' }),
      setGamingUltraMode: async () => ({ success: true, powerScheme: 'Gaming Ultra' }),
      probeDnsLatency: async () => ({ ok: true, beforeMs: 20, afterMs: 20 }),
      setFocusShield: async () => ({ success: true })
    });
    lp2.configure({ autoTriggerEnabled: true, autoRestoreOnExit: true });
    const runPromise = lp2.handleAutoGameEvent('game-started', { gameName: 'Stardew', allowBackgroundRamTrim: true });
    const exitQueued = await lp2.handleAutoGameEvent('game-exited', { gameName: 'Stardew' });
    assert.equal(exitQueued.queued, true, 'Early game-exited must queue revert until in-flight run completes');
    releaseCheck();
    await runPromise;
    assert.equal(lp2.getState().activeSession.status, 'restored', 'Queued exit must auto-restore session cleanly');
  } finally {
    fs.rmSync(dir2, { recursive: true, force: true });
  }
});
