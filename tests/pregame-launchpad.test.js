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
  assert.equal(ipcValidator.validateChannelArgs('launchpad:revertStep', ['__proto__']).valid, false);
  assert.equal(ipcValidator.validateChannelArgs('launchpad:revertAll', ['manual-restore']).valid, true);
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
