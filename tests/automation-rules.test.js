const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  TRIGGER_TYPES,
  ACTION_TYPES,
  STARTER_TEMPLATES,
  buildDryRunPreview,
  createAutomationRulesEngine
} = require('../electron/engines/automation-rules');
const ipcValidator = require('../electron/ipc-validator');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sn-auto-rules-'));
}

test('automation-rules exposes required trigger types, action types, and starter templates', () => {
  const triggerIds = TRIGGER_TYPES.map((t) => t.id);
  assert.deepEqual(triggerIds, [
    'game_launch',
    'game_exit',
    'idle_ac',
    'ram_threshold',
    'browser_ram_threshold',
    'gpu_temp_threshold',
    'vram_threshold'
  ]);

  const actionIds = ACTION_TYPES.map((a) => a.id);
  assert.ok(actionIds.includes('engage_gaming_ultra'));
  assert.ok(actionIds.includes('restore_defaults'));
  assert.ok(actionIds.includes('trim_idle_ram'));
  assert.ok(actionIds.includes('trim_browsers'));
  assert.ok(actionIds.includes('switch_dns'));
  assert.ok(actionIds.includes('dns_latency_check'));
  assert.ok(actionIds.includes('quick_clean_temp'));

  assert.equal(STARTER_TEMPLATES.length, 11);
  for (const tpl of STARTER_TEMPLATES) {
    assert.ok(tpl.templateId);
    assert.ok(tpl.name);
    assert.ok(tpl.trigger?.type);
    assert.ok(Array.isArray(tpl.actions) && tpl.actions.length >= 1);
  }
});

test('automation-rules fires gpu_temp_threshold and vram_threshold triggers with IPC validation', async () => {
  const dir = makeTempDir();
  try {
    let restoreCalls = 0;
    let browserTrimCalls = 0;
    const engine = createAutomationRulesEngine({
      userDataPath: dir,
      restoreDefaults: async () => { restoreCalls += 1; return { success: true, revertedCount: 1 }; },
      trimBrowsers: async () => { browserTrimCalls += 1; return { ok: true, totalFreedMb: 640 }; }
    });

    const gpuRule = engine.saveRule({
      name: 'GPU Thermal Guard',
      trigger: { type: 'gpu_temp_threshold', thresholdC: 83 },
      actions: [{ type: 'restore_defaults' }],
      cooldownMinutes: 5
    });
    assert.equal(gpuRule.success, true);

    const vramRule = engine.saveRule({
      name: 'VRAM Relief',
      trigger: { type: 'vram_threshold', thresholdPct: 85 },
      actions: [{ type: 'trim_browsers' }],
      cooldownMinutes: 5
    });
    assert.equal(vramRule.success, true);

    assert.equal((await engine.handleEvent('gpu_temp_threshold', { gpuTemp: 75 })).triggeredCount, 0);
    assert.equal((await engine.handleEvent('gpu_temp_threshold', { gpuTemp: 84 })).triggeredCount, 1);
    assert.equal(restoreCalls, 1);

    assert.equal((await engine.handleEvent('vram_threshold', { vramPct: 70, gameActive: false })).triggeredCount, 0);
    assert.equal((await engine.handleEvent('vram_threshold', { vramPct: 88, gameActive: false })).triggeredCount, 1);
    assert.equal(browserTrimCalls, 1);

    assert.equal(ipcValidator.validateChannelArgs('automation:saveRule', [{
      name: 'Thermal Test',
      trigger: { type: 'gpu_temp_threshold', thresholdC: 82 },
      actions: [{ type: 'restore_defaults' }]
    }]).valid, true);
    assert.equal(ipcValidator.validateChannelArgs('automation:saveRule', [{
      name: 'VRAM Test',
      trigger: { type: 'vram_threshold', thresholdPct: 97 },
      actions: [{ type: 'trim_browsers' }]
    }]).valid, true);
    assert.equal(ipcValidator.validateChannelArgs('automation:saveRule', [{
      name: 'Bad Temp',
      trigger: { type: 'gpu_temp_threshold', thresholdC: 120 },
      actions: [{ type: 'restore_defaults' }]
    }]).valid, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('buildDryRunPreview enforces anti-cheat guard on RAM and browser trim during game_launch or gameActive', () => {
  const rule = {
    name: 'Unsafe Launch Attempt',
    trigger: { type: 'game_launch', gameName: '' },
    actions: [
      { type: 'engage_gaming_ultra' },
      { type: 'trim_idle_ram' },
      { type: 'trim_browsers' },
      { type: 'switch_dns', preset: 'cloudflare' }
    ]
  };
  const preview = buildDryRunPreview(rule, { gameActive: false });
  assert.equal(preview.gameActive, true);
  assert.equal(preview.guardedSkipCount, 2);
  assert.equal(preview.willRunCount, 2);
  assert.equal(preview.reversibleCount, 2);
  assert.equal(preview.steps.find((s) => s.type === 'trim_idle_ram').verdict, 'skipped_guarded');
  assert.equal(preview.steps.find((s) => s.type === 'trim_browsers').verdict, 'skipped_guarded');
  assert.equal(preview.steps.find((s) => s.type === 'switch_dns').reversible, true);
});

test('rule CRUD, atomic persistence across restart, cooldown guard, and global pause work', async () => {
  const dir = makeTempDir();
  try {
    let clock = Date.parse('2026-12-27T10:00:00.000Z');
    let ultraCalls = 0;

    const engine = createAutomationRulesEngine({
      userDataPath: dir,
      now: () => clock,
      setGamingUltraMode: async (enable) => {
        ultraCalls += 1;
        return { success: true, powerScheme: enable ? 'Gaming Ultra' : 'Balanced' };
      }
    });

    // Reject rule with zero actions
    const bad = engine.saveRule({ name: 'Empty', trigger: { type: 'game_launch' }, actions: [] });
    assert.equal(bad.success, false);

    // Save valid rule
    const saved = engine.saveRule({
      name: 'Launch Boost',
      trigger: { type: 'game_launch', gameName: 'Valorant' },
      actions: [{ type: 'engage_gaming_ultra' }],
      cooldownMinutes: 5
    });
    assert.equal(saved.success, true);
    const ruleId = saved.rule.id;

    // Non-matching game does not trigger
    const miss = await engine.handleEvent('game_launch', { gameName: 'Minecraft', gameActive: true });
    assert.equal(miss.triggeredCount, 0);

    // Matching game triggers
    const hit1 = await engine.handleEvent('game_launch', { gameName: 'VALORANT', gameActive: true });
    assert.equal(hit1.triggeredCount, 1);
    assert.equal(ultraCalls, 1);

    // Cooldown prevents immediate re-trigger
    clock += 60 * 1000;
    const hitCooldown = await engine.handleEvent('game_launch', { gameName: 'Valorant', gameActive: true });
    assert.equal(hitCooldown.triggeredCount, 0);

    // After cooldown expires, paused engine blocks triggers
    clock += 6 * 60 * 1000;
    engine.configure({ paused: true });
    const hitPaused = await engine.handleEvent('game_launch', { gameName: 'Valorant', gameActive: true });
    assert.equal(hitPaused.triggeredCount, 0);

    // Unpause -> reload fresh engine instance -> rule & pause state persist
    engine.configure({ paused: false });
    const reloaded = createAutomationRulesEngine({ userDataPath: dir, now: () => clock });
    const st = reloaded.getState();
    assert.equal(st.paused, false);
    assert.equal(st.rules.length, 1);
    assert.equal(st.rules[0].id, ruleId);
    assert.equal(st.rules[0].runCount, 1);
    assert.equal(st.executionLog.length, 1);

    // Delete rule
    const del = reloaded.deleteRule(ruleId);
    assert.equal(del.success, true);
    assert.equal(reloaded.getState().rules.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runRule skips RAM/browser trim while gaming and undoExecution reverts reversible steps with ledger entries', async () => {
  const dir = makeTempDir();
  try {
    let ultraActive = false;
    let currentDns = { presetId: 'dhcp', presetName: 'System DHCP' };
    let trimRamCalls = 0;
    let trimBrowserCalls = 0;
    const ledgerEntries = [];

    const engine = createAutomationRulesEngine({
      userDataPath: dir,
      isGameActive: async () => ({ active: true }),
      getGamingUltraStatus: async () => ({ active: ultraActive, powerScheme: ultraActive ? 'Gaming Ultra' : 'Balanced' }),
      setGamingUltraMode: async (enable) => {
        ultraActive = Boolean(enable);
        return { success: true, powerScheme: ultraActive ? 'Gaming Ultra' : 'Balanced' };
      },
      getCurrentDns: async () => ({ ...currentDns }),
      switchDns: async (preset) => {
        currentDns = { presetId: preset, presetName: preset.toUpperCase() };
        return { success: true, presetName: currentDns.presetName };
      },
      trimIdleRam: async () => {
        trimRamCalls += 1;
        return { ok: true, freedMb: 512 };
      },
      trimBrowsers: async () => {
        trimBrowserCalls += 1;
        return { ok: true, totalFreedMb: 256 };
      },
      recordLedger: async (entry) => {
        ledgerEntries.push(entry);
      }
    });

    const saved = engine.saveRule({
      name: 'Full Test Rule',
      trigger: { type: 'ram_threshold', thresholdPct: 75 },
      actions: [
        { type: 'engage_gaming_ultra' },
        { type: 'switch_dns', preset: 'cloudflare' },
        { type: 'trim_idle_ram' },
        { type: 'trim_browsers' }
      ],
      cooldownMinutes: 0
    });

    const runRes = await engine.runRule(saved.rule.id, { triggerSource: 'ram_threshold' });
    assert.equal(runRes.success, true);
    assert.equal(ultraActive, true);
    assert.equal(currentDns.presetId, 'cloudflare');
    // Anti-cheat guard MUST block RAM/browser trim while game is active
    assert.equal(trimRamCalls, 0);
    assert.equal(trimBrowserCalls, 0);
    assert.equal(runRes.logEntry.steps.find((s) => s.type === 'trim_idle_ram').status, 'skipped');
    assert.equal(runRes.logEntry.steps.find((s) => s.type === 'trim_browsers').status, 'skipped');
    assert.equal(runRes.logEntry.reversible, true);
    assert.equal(ledgerEntries.length, 2);

    // Undo restores both Gaming Ultra and DNS
    const undoRes = await engine.undoExecution(runRes.logEntry.id);
    assert.equal(undoRes.success, true);
    assert.equal(undoRes.revertedCount, 2);
    assert.equal(ultraActive, false);
    assert.equal(currentDns.presetId, 'dhcp');
    assert.equal(ledgerEntries.filter((e) => e.reverted).length, 2);

    // Second undo is rejected cleanly
    const secondUndo = await engine.undoExecution(runRes.logEntry.id);
    assert.equal(secondUndo.success, false);

    // Clear log
    const cleared = engine.clearLog();
    assert.equal(cleared.success, true);
    assert.equal(cleared.state.executionLog.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ipc-validator validates automation channels strictly', () => {
  assert.equal(ipcValidator.validateChannelArgs('automation:getState', []).valid, true);
  assert.equal(ipcValidator.validateChannelArgs('automation:configure', [{ paused: true }]).valid, true);
  assert.equal(ipcValidator.validateChannelArgs('automation:saveRule', [{
    name: 'Valid Rule',
    trigger: { type: 'game_launch', gameName: '' },
    actions: [{ type: 'engage_gaming_ultra' }],
    cooldownMinutes: 5
  }]).valid, true);
  assert.equal(ipcValidator.validateChannelArgs('automation:deleteRule', ['rule-abc123']).valid, true);
  assert.equal(ipcValidator.validateChannelArgs('automation:clearLog', []).valid, true);

  assert.equal(ipcValidator.validateChannelArgs('automation:configure', [{ paused: 'yes' }]).valid, false);
  assert.equal(ipcValidator.validateChannelArgs('automation:deleteRule', ['']).valid, false);
});

test('UI panel, ForgedIcon, AdvancedToolsTab, AppGuideModal, preload, and web shim are wired in sync', () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

  const panel = read('src/components/tools/AutomationRulesPanel.jsx');
  assert.match(panel, /automation-conduit|auto-conduit-flow/);
  assert.match(panel, /auto-card-sheen/);
  assert.match(panel, /sn-cinematic-aurora/);
  assert.match(panel, /undoAutomationExecution/);
  assert.match(panel, /dryRunAutomationRule/);

  const advTab = read('src/tabs/AdvancedToolsTab.jsx');
  assert.match(advTab, /AutomationRulesPanel/);
  assert.match(advTab, /apps:\s*'automation'/);
  assert.match(advTab, /id:\s*'automation'/);

  const icon = read('src/components/ForgedIcon.jsx');
  assert.match(icon, /case 'automation_rules':/);

  const guide = read('src/components/AppGuideModal.jsx');
  assert.match(guide, /subTab:\s*'automation'/);

  const preload = read('electron/preload.js');
  assert.match(preload, /getAutomationState/);
  assert.match(preload, /undoAutomationExecution/);
  assert.match(preload, /onAutomationUpdated/);

  const shim = read('src/utils/webElectronShim.mjs');
  assert.match(shim, /sn_automation_rules_v1/);
  assert.match(shim, /dryRunAutomationRule/);
  assert.match(shim, /undoAutomationExecution/);

  const routes = read('electron/ipc-extended-routes.js');
  assert.match(routes, /optimizer\.flushRamWorkingSet/);
  assert.match(routes, /cleaner\.quickCleanCache/);
  assert.match(routes, /dns\.revertToDefaultDns/);
  assert.match(routes, /dns\.setDnsServers/);
});
