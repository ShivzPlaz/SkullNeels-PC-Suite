const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeJsonAtomicSync } = require('./engine-utils');
const { verifyReadBack } = require('./action-verifier');

const STATE_FILE_NAME = 'automation-rules.json';
const MAX_RULES = 40;
const MAX_LOG_ENTRIES = 60;

const TRIGGER_TYPES = Object.freeze([
  { id: 'game_launch', label: 'Game launches', description: 'Fires when a tracked game process starts (RAM trim auto-guarded).' },
  { id: 'game_exit', label: 'Game exits', description: 'Fires when a tracked game session closes.' },
  { id: 'idle_ac', label: 'PC idle on AC power', description: 'Fires after the system stays idle while plugged in.' },
  { id: 'ram_threshold', label: 'System RAM crosses %', description: 'Fires when memory usage stays above your chosen threshold.' },
  { id: 'browser_ram_threshold', label: 'Browser RAM crosses MB', description: 'Fires when open browsers exceed your chosen MB budget.' },
  { id: 'gpu_temp_threshold', label: 'GPU temp crosses °C', description: 'Fires when GPU temperature hits your thermal threshold.' },
  { id: 'vram_threshold', label: 'GPU VRAM crosses %', description: 'Fires when dedicated GPU memory usage hits your budget.' }
]);

const ACTION_TYPES = Object.freeze([
  { id: 'engage_gaming_ultra', label: 'Engage Gaming Ultra Mode', reversible: true, category: 'Power', description: 'Captures current power plan and engages Gaming Ultra.' },
  { id: 'restore_defaults', label: 'Restore Defaults', reversible: false, category: 'Power', description: 'Reverts active Gaming Ultra and Focus Shield overrides.' },
  { id: 'trim_idle_ram', label: 'Trim Idle RAM Safely', reversible: false, category: 'Memory', gameGuarded: true, description: 'Reclaims idle working sets (auto-skipped during active gameplay).' },
  { id: 'trim_browsers', label: 'Trim Background Browsers', reversible: false, category: 'Browsers', gameGuarded: true, description: 'Trims idle Chromium & Gecko tab memory without closing tabs.' },
  { id: 'switch_dns', label: 'Switch DNS Preset', reversible: true, category: 'Network', description: 'Switches active adapter DNS with original preset saved for undo.' },
  { id: 'dns_latency_check', label: 'Run DNS Latency Check', reversible: false, category: 'Network', description: 'Read-only ping probe verifying resolver responsiveness.' },
  { id: 'quick_clean_temp', label: 'Quick Clean Temp Cache', reversible: false, category: 'Cleanup', description: 'Safely sweeps stale user temp files with zero system file risk.' }
]);

const VALID_TRIGGER_IDS = new Set(TRIGGER_TYPES.map((t) => t.id));
const VALID_ACTION_IDS = new Set(ACTION_TYPES.map((a) => a.id));
const VALID_DNS_PRESETS = new Set(['cloudflare', 'quad9', 'adguard', 'dhcp']);
const ACTION_META_MAP = new Map(ACTION_TYPES.map((a) => [a.id, a]));

const STARTER_TEMPLATES = Object.freeze([
  {
    templateId: 'tpl-competitive-launch',
    name: 'Competitive Launch Boost',
    description: 'Boosts power plan and verifies DNS latency whenever a game starts (zero mid-game RAM flush).',
    trigger: { type: 'game_launch', gameName: '' },
    actions: [
      { type: 'engage_gaming_ultra' },
      { type: 'dns_latency_check' }
    ],
    cooldownMinutes: 2
  },
  {
    templateId: 'tpl-post-game-cooldown',
    name: 'Post-Game Cool-Down',
    description: 'Restores Balanced power and safely trims idle background RAM right after a game exits.',
    trigger: { type: 'game_exit', gameName: '' },
    actions: [
      { type: 'restore_defaults' },
      { type: 'trim_idle_ram' }
    ],
    cooldownMinutes: 2
  },
  {
    templateId: 'tpl-browser-relief',
    name: 'Heavy Browser Relief',
    description: 'Trims background browser memory automatically when open tabs exceed 4 GB (skipped mid-game).',
    trigger: { type: 'browser_ram_threshold', thresholdMb: 4096 },
    actions: [
      { type: 'trim_browsers' }
    ],
    cooldownMinutes: 15
  },
  {
    templateId: 'tpl-idle-ac-refresh',
    name: 'Idle AC Refresh',
    description: 'Sweeps stale temp files and trims idle RAM after 15 minutes idle on AC power.',
    trigger: { type: 'idle_ac', idleMinutes: 15 },
    actions: [
      { type: 'quick_clean_temp' },
      { type: 'trim_idle_ram' }
    ],
    cooldownMinutes: 60
  },
  {
    templateId: 'tpl-gpu-thermal-guard',
    name: 'GPU Thermal Guard',
    description: 'Restores Balanced power when GPU temperature reaches 83°C to ease sustained heat and fan noise.',
    trigger: { type: 'gpu_temp_threshold', thresholdC: 83 },
    actions: [
      { type: 'restore_defaults' }
    ],
    cooldownMinutes: 10
  },
  {
    templateId: 'tpl-vram-relief',
    name: 'VRAM Pressure Relief',
    description: 'Trims idle background browser memory when VRAM climbs past 85% (auto-skipped mid-game).',
    trigger: { type: 'vram_threshold', thresholdPct: 85 },
    actions: [
      { type: 'trim_browsers' },
      { type: 'trim_idle_ram' }
    ],
    cooldownMinutes: 15
  },
  {
    templateId: 'tpl-streaming-prep',
    name: 'Low-Latency Network Prep',
    description: 'Switches to Cloudflare DNS and verifies latency before competitive sessions or streams.',
    trigger: { type: 'game_launch', gameName: '' },
    actions: [
      { type: 'switch_dns', preset: 'cloudflare' },
      { type: 'dns_latency_check' }
    ],
    cooldownMinutes: 5
  },
  {
    templateId: 'tpl-desktop-resume',
    name: 'Quiet Desktop Resume',
    description: 'Reverts power tweaks and restores automatic DHCP DNS when you finish a gaming session.',
    trigger: { type: 'game_exit', gameName: '' },
    actions: [
      { type: 'restore_defaults' },
      { type: 'switch_dns', preset: 'dhcp' }
    ],
    cooldownMinutes: 2
  },
  {
    templateId: 'tpl-deep-memory-relief',
    name: 'Deep Memory Cool-Down',
    description: 'Frees idle background RAM and browser tab memory together when browser usage passes 6 GB.',
    trigger: { type: 'browser_ram_threshold', thresholdMb: 6144 },
    actions: [
      { type: 'trim_browsers' },
      { type: 'trim_idle_ram' }
    ],
    cooldownMinutes: 20
  },
  {
    templateId: 'tpl-thermal-browser-ease',
    name: 'Thermal Relief & Trim',
    description: 'Drops back to Balanced power and trims idle background memory if GPU hits 86°C.',
    trigger: { type: 'gpu_temp_threshold', thresholdC: 86 },
    actions: [
      { type: 'restore_defaults' },
      { type: 'trim_browsers' }
    ],
    cooldownMinutes: 10
  },
  {
    templateId: 'tpl-idle-temp-sweep',
    name: 'Idle Temp Sweep Only',
    description: 'Quietly cleans leftover temporary files after 30 minutes idle on AC power (keeps RAM untouched).',
    trigger: { type: 'idle_ac', idleMinutes: 30 },
    actions: [
      { type: 'quick_clean_temp' }
    ],
    cooldownMinutes: 120
  }
]);

function makeId(prefix = 'rule') {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

function getDefaultState() {
  return {
    version: 1,
    paused: false,
    rules: [],
    executionLog: []
  };
}

function normalizeTrigger(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const type = VALID_TRIGGER_IDS.has(src.type) ? src.type : 'game_launch';
  const out = { type };
  if (type === 'game_launch' || type === 'game_exit') {
    out.gameName = typeof src.gameName === 'string' ? src.gameName.trim().slice(0, 80) : '';
  } else if (type === 'idle_ac') {
    const mins = Number(src.idleMinutes);
    out.idleMinutes = Number.isFinite(mins) ? Math.max(5, Math.min(240, Math.round(mins))) : 15;
  } else if (type === 'ram_threshold') {
    const pct = Number(src.thresholdPct);
    out.thresholdPct = Number.isFinite(pct) ? Math.max(50, Math.min(95, Math.round(pct))) : 80;
  } else if (type === 'browser_ram_threshold') {
    const mb = Number(src.thresholdMb);
    out.thresholdMb = Number.isFinite(mb) ? Math.max(1024, Math.min(16384, Math.round(mb))) : 4096;
  } else if (type === 'gpu_temp_threshold') {
    const c = Number(src.thresholdC);
    out.thresholdC = Number.isFinite(c) ? Math.max(60, Math.min(98, Math.round(c))) : 83;
  } else if (type === 'vram_threshold') {
    const pct = Number(src.thresholdPct);
    out.thresholdPct = Number.isFinite(pct) ? Math.max(50, Math.min(98, Math.round(pct))) : 85;
  }
  return out;
}

function normalizeActions(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const type = typeof item === 'string' ? item : item?.type;
    if (!VALID_ACTION_IDS.has(type) || seen.has(type)) continue;
    seen.add(type);
    const entry = { type };
    if (type === 'switch_dns') {
      const preset = typeof item === 'object' ? String(item.preset || 'cloudflare').toLowerCase() : 'cloudflare';
      entry.preset = VALID_DNS_PRESETS.has(preset) ? preset : 'cloudflare';
    }
    out.push(entry);
    if (out.length >= 6) break;
  }
  return out;
}

function normalizeRule(raw, existing = null) {
  const nowIso = new Date().toISOString();
  const src = raw && typeof raw === 'object' ? raw : {};
  const id = typeof src.id === 'string' && src.id.trim()
    ? src.id.trim().slice(0, 64)
    : (existing?.id || makeId('rule'));
  const name = typeof src.name === 'string' && src.name.trim()
    ? src.name.trim().slice(0, 80)
    : 'Untitled Rule';
  const trigger = normalizeTrigger(src.trigger);
  const actions = normalizeActions(src.actions);
  const cooldownRaw = Number(src.cooldownMinutes);
  const cooldownMinutes = Number.isFinite(cooldownRaw) ? Math.max(0, Math.min(240, Math.round(cooldownRaw))) : 10;

  return {
    id,
    name,
    description: typeof src.description === 'string' ? src.description.trim().slice(0, 180) : '',
    enabled: src.enabled !== undefined ? Boolean(src.enabled) : true,
    trigger,
    actions,
    cooldownMinutes,
    lastRunAt: existing?.lastRunAt || null,
    runCount: Number(existing?.runCount) || 0,
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso
  };
}

function normalizeState(raw) {
  if (!raw || typeof raw !== 'object') return getDefaultState();
  const rules = Array.isArray(raw.rules)
    ? raw.rules.slice(0, MAX_RULES).map((r) => normalizeRule(r, r))
    : [];
  const executionLog = Array.isArray(raw.executionLog)
    ? raw.executionLog.slice(0, MAX_LOG_ENTRIES)
    : [];
  return {
    version: 1,
    paused: Boolean(raw.paused),
    rules,
    executionLog
  };
}

function readStateSync(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return getDefaultState();
    return normalizeState(JSON.parse(fs.readFileSync(filePath, 'utf8')));
  } catch {
    return getDefaultState();
  }
}

function writeStateSync(filePath, state) {
  if (!filePath) return state;
  const norm = normalizeState(state);
  writeJsonAtomicSync(filePath, norm, { backup: true, spaces: 2 });
  return norm;
}

function buildDryRunPreview(rule, context = {}) {
  const norm = normalizeRule(rule, rule);
  const gameActive = Boolean(context.gameActive) || norm.trigger.type === 'game_launch';
  const steps = norm.actions.map((action) => {
    const meta = ACTION_META_MAP.get(action.type) || { label: action.type, reversible: false, gameGuarded: false };
    const blockedByGameGuard = Boolean(meta.gameGuarded && gameActive);
    return {
      type: action.type,
      label: action.type === 'switch_dns' ? `${meta.label} (${(action.preset || 'cloudflare').toUpperCase()})` : meta.label,
      verdict: blockedByGameGuard ? 'skipped_guarded' : 'will_run',
      reversible: Boolean(meta.reversible && !blockedByGameGuard),
      reason: blockedByGameGuard
        ? 'Anti-cheat safe: RAM/browser trim is automatically skipped while a game is active.'
        : meta.reversible
          ? 'Captures previous value first so this change can be undone in 1 click.'
          : 'Safe non-destructive user-mode operation.'
    };
  });

  return {
    ruleId: norm.id,
    ruleName: norm.name,
    trigger: norm.trigger,
    gameActive,
    willRunCount: steps.filter((s) => s.verdict === 'will_run').length,
    guardedSkipCount: steps.filter((s) => s.verdict === 'skipped_guarded').length,
    reversibleCount: steps.filter((s) => s.reversible).length,
    steps
  };
}

function createAutomationRulesEngine(options = {}) {
  const userDataPath = typeof options.userDataPath === 'string' && options.userDataPath.trim()
    ? options.userDataPath.trim()
    : '';
  const statePath = userDataPath ? path.join(userDataPath, STATE_FILE_NAME) : '';

  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();
  const isGameActiveFn = typeof options.isGameActive === 'function' ? options.isGameActive : async () => ({ active: false });
  const getGamingUltraFn = typeof options.getGamingUltraStatus === 'function' ? options.getGamingUltraStatus : async () => ({ active: false, powerScheme: 'Balanced' });
  const setGamingUltraFn = typeof options.setGamingUltraMode === 'function' ? options.setGamingUltraMode : async () => ({ success: false });
  const restoreDefaultsFn = typeof options.restoreDefaults === 'function' ? options.restoreDefaults : async () => ({ success: true, revertedCount: 0 });
  const trimRamFn = typeof options.trimIdleRam === 'function' ? options.trimIdleRam : async () => ({ ok: true, freedMb: 0 });
  const trimBrowsersFn = typeof options.trimBrowsers === 'function' ? options.trimBrowsers : async () => ({ ok: true, totalFreedMb: 0 });
  const getCurrentDnsFn = typeof options.getCurrentDns === 'function' ? options.getCurrentDns : async () => ({ presetId: 'dhcp', presetName: 'System DHCP' });
  const switchDnsFn = typeof options.switchDns === 'function' ? options.switchDns : async (preset) => ({ success: true, presetName: preset });
  const probeDnsFn = typeof options.probeDnsLatency === 'function' ? options.probeDnsLatency : async () => ({ ok: true, pingMs: null, presetName: 'System DNS' });
  const quickCleanFn = typeof options.quickCleanTemp === 'function' ? options.quickCleanTemp : async () => ({ success: true, freedMb: 0 });
  const recordLedgerFn = typeof options.recordLedger === 'function' ? options.recordLedger : async () => {};
  const emitUpdateFn = typeof options.onUpdate === 'function' ? options.onUpdate : () => {};

  let state = readStateSync(statePath);

  function persistAndEmit() {
    state = writeStateSync(statePath, state);
    try {
      emitUpdateFn(getState());
    } catch {}
  }

  function getState() {
    return {
      paused: state.paused,
      rules: state.rules.map((r) => ({ ...r, trigger: { ...r.trigger }, actions: r.actions.map((a) => ({ ...a })) })),
      executionLog: state.executionLog.map((e) => ({ ...e, steps: Array.isArray(e.steps) ? e.steps.map((s) => ({ ...s })) : [] })),
      triggerTypes: TRIGGER_TYPES,
      actionTypes: ACTION_TYPES,
      starterTemplates: STARTER_TEMPLATES
    };
  }

  function configure(patch = {}) {
    if (patch && typeof patch.paused === 'boolean') {
      state.paused = patch.paused;
      persistAndEmit();
    }
    return { success: true, state: getState() };
  }

  function saveRule(ruleInput) {
    if (!ruleInput || typeof ruleInput !== 'object') {
      return { success: false, error: 'Rule definition is required.', state: getState() };
    }
    const existing = ruleInput.id ? state.rules.find((r) => r.id === ruleInput.id) : null;
    if (!existing && state.rules.length >= MAX_RULES) {
      return { success: false, error: `Maximum of ${MAX_RULES} rules reached.`, state: getState() };
    }
    const next = normalizeRule(ruleInput, existing);
    if (next.actions.length === 0) {
      return { success: false, error: 'Select at least one THEN action for this rule.', state: getState() };
    }
    if (existing) {
      state.rules = state.rules.map((r) => (r.id === existing.id ? next : r));
    } else {
      state.rules = [next, ...state.rules];
    }
    persistAndEmit();
    return { success: true, rule: next, state: getState() };
  }

  function deleteRule(ruleId) {
    const before = state.rules.length;
    state.rules = state.rules.filter((r) => r.id !== ruleId);
    if (state.rules.length === before) {
      return { success: false, error: 'Rule not found.', state: getState() };
    }
    persistAndEmit();
    return { success: true, deletedId: ruleId, state: getState() };
  }

  async function dryRun(ruleOrId, overrideContext = {}) {
    const target = typeof ruleOrId === 'string'
      ? state.rules.find((r) => r.id === ruleOrId)
      : ruleOrId;
    if (!target) {
      return { success: false, error: 'Rule not found for dry-run preview.' };
    }
    const gameRes = overrideContext.gameActive !== undefined
      ? { active: Boolean(overrideContext.gameActive) }
      : await isGameActiveFn().catch(() => ({ active: false }));
    return {
      success: true,
      preview: buildDryRunPreview(target, { gameActive: Boolean(gameRes?.active) })
    };
  }

  async function executeRuleInternal(rule, runContext = {}) {
    const triggerSource = runContext.triggerSource || 'manual';
    const isGameLaunchEvent = triggerSource === 'game_launch' || runContext.gameActive === true;
    const guardState = await isGameActiveFn().catch(() => ({ active: false }));
    const gameActive = isGameLaunchEvent || Boolean(guardState?.active);
    const allowBgTrimWhileGaming = Boolean(
      gameActive &&
      (guardState?.allowBackgroundRamTrim === true || runContext.allowBackgroundRamTrim === true) &&
      !guardState?.antiCheatRunning &&
      !guardState?.isFpsGame
    );

    const stepResults = [];
    let anyReversible = false;

    for (const action of rule.actions) {
      const meta = ACTION_META_MAP.get(action.type) || { label: action.type, reversible: false, gameGuarded: false };

      if (meta.gameGuarded && gameActive && !allowBgTrimWhileGaming) {
        stepResults.push({
          type: action.type,
          label: meta.label,
          status: 'skipped',
          summary: 'Skipped automatically while a game is active (anti-cheat safe).',
          reversible: false,
          undone: false
        });
        continue;
      }

      if (action.type === 'engage_gaming_ultra') {
        const prev = await getGamingUltraFn().catch(() => ({ active: false, powerScheme: 'Balanced' }));
        if (prev?.active) {
          stepResults.push({
            type: action.type,
            label: meta.label,
            status: 'done',
            summary: 'Already engaged — left unchanged.',
            reversible: false,
            undone: false
          });
        } else {
          const res = await setGamingUltraFn(true).catch((e) => ({ success: false, error: e?.message }));
          const ok = res?.success !== false;
          let readBack = null;
          if (ok) {
            readBack = await verifyReadBack({
              label: 'engage_gaming_ultra',
              readFn: getGamingUltraFn,
              expected: true,
              matchesFn: (st) => Boolean(st?.active) === true,
              retries: 1,
              delayMs: 25
            });
            anyReversible = true;
            await recordLedgerFn({
              category: 'automation_rule',
              label: `Rule "${rule.name}" — Gaming Ultra Mode`,
              reverted: false,
              reversible: true,
              originalState: { active: false, powerScheme: prev?.powerScheme || 'Balanced' },
              currentState: { active: readBack.verified, powerScheme: res?.powerScheme || 'Gaming Ultra' }
            }).catch(() => {});
          }
          const verified = ok && Boolean(readBack?.verified);
          stepResults.push({
            type: action.type,
            label: meta.label,
            status: !ok ? 'failed' : (verified ? 'done' : 'failed'),
            verified,
            summary: !ok
              ? (res?.error || 'Could not engage Gaming Ultra.')
              : verified
                ? `${prev?.powerScheme || 'Balanced'} → ${res?.powerScheme || 'Gaming Ultra'} (verified)`
                : `Read-back mismatch: Gaming Ultra did not stay active.`,
            reversible: ok,
            undone: false,
            previousSnapshot: ok ? { gamingUltraActive: false, powerScheme: prev?.powerScheme || 'Balanced' } : null
          });
        }
      } else if (action.type === 'restore_defaults') {
        const res = await restoreDefaultsFn('automation-rule').catch((e) => ({ success: false, error: e?.message }));
        stepResults.push({
          type: action.type,
          label: meta.label,
          status: res?.success === false ? 'failed' : 'done',
          summary: res?.success === false ? (res?.error || 'Restore failed.') : `Restored ${res?.revertedCount ?? 0} override(s) to default.`,
          reversible: false,
          undone: false
        });
      } else if (action.type === 'trim_idle_ram') {
        const res = await trimRamFn({ allowWhileGaming: allowBgTrimWhileGaming }).catch((e) => ({ ok: false, error: e?.message }));
        const mb = Math.round(Number(res?.freedMb ?? res?.freedMB ?? 0) || 0);
        const skipped = Boolean(res?.skipped || res?.ok === false);
        stepResults.push({
          type: action.type,
          label: meta.label,
          status: skipped ? 'skipped' : 'done',
          summary: skipped ? (res?.reason || res?.error || 'Unavailable.') : `Reclaimed ${mb} MB idle working set.`,
          reversible: false,
          undone: false
        });
      } else if (action.type === 'trim_browsers') {
        const res = await trimBrowsersFn({ allowWhileGaming: allowBgTrimWhileGaming }).catch((e) => ({ ok: false, error: e?.message }));
        const mb = Math.round(Number(res?.totalFreedMb ?? res?.freedMb ?? 0) || 0);
        const skipped = Boolean(res?.skipped || res?.ok === false);
        stepResults.push({
          type: action.type,
          label: meta.label,
          status: skipped ? 'skipped' : 'done',
          summary: skipped ? (res?.reason || res?.error || 'No eligible browser tabs.') : `Trimmed ${mb} MB across background browsers.`,
          reversible: false,
          undone: false
        });
      } else if (action.type === 'switch_dns') {
        const prev = await getCurrentDnsFn().catch(() => ({ presetId: 'dhcp', presetName: 'System DHCP' }));
        const targetPreset = action.preset || 'cloudflare';
        const res = await switchDnsFn(targetPreset).catch((e) => ({ success: false, error: e?.message }));
        const ok = res?.success !== false;
        let readBack = null;
        if (ok) {
          readBack = await verifyReadBack({
            label: 'switch_dns',
            readFn: getCurrentDnsFn,
            expected: targetPreset,
            matchesFn: (st, exp) => String(st?.presetId || '').toLowerCase() === String(exp).toLowerCase(),
            retries: 1,
            delayMs: 25
          });
          anyReversible = true;
          await recordLedgerFn({
            category: 'automation_rule',
            label: `Rule "${rule.name}" — DNS (${targetPreset.toUpperCase()})`,
            reverted: false,
            reversible: true,
            originalState: { presetId: prev?.presetId || 'dhcp' },
            currentState: { presetId: readBack.verified ? targetPreset : (readBack.actual?.presetId || prev?.presetId || 'dhcp') }
          }).catch(() => {});
        }
        const verified = ok && Boolean(readBack?.verified);
        stepResults.push({
          type: action.type,
          label: `${meta.label} (${targetPreset.toUpperCase()})`,
          status: !ok ? 'failed' : (verified ? 'done' : 'failed'),
          verified,
          summary: !ok
            ? (res?.error || 'DNS switch failed.')
            : verified
              ? `${prev?.presetName || 'DHCP'} → ${res?.presetName || targetPreset.toUpperCase()} (verified)`
              : `Read-back mismatch: expected ${targetPreset.toUpperCase()}, got ${String(readBack?.actual?.presetId || 'unknown').toUpperCase()}.`,
          reversible: ok,
          undone: false,
          previousSnapshot: ok ? { presetId: prev?.presetId || 'dhcp', presetName: prev?.presetName || 'System DHCP' } : null
        });
      } else if (action.type === 'dns_latency_check') {
        const res = await probeDnsFn().catch((e) => ({ ok: false, error: e?.message }));
        stepResults.push({
          type: action.type,
          label: meta.label,
          status: res?.ok === false ? 'skipped' : 'done',
          summary: res?.ok === false ? (res?.error || 'Probe offline.') : `${res?.presetName || 'DNS'} responded${res?.pingMs ? ` (${Math.round(res.pingMs)} ms)` : ''}.`,
          reversible: false,
          undone: false
        });
      } else if (action.type === 'quick_clean_temp') {
        const res = await quickCleanFn().catch((e) => ({ success: false, error: e?.message }));
        const mb = Math.round(Number(res?.freedMb ?? res?.freedMB ?? 0) || 0);
        stepResults.push({
          type: action.type,
          label: meta.label,
          status: res?.success === false ? 'failed' : 'done',
          summary: res?.success === false ? (res?.error || 'Cleanup skipped.') : `Swept ${mb} MB stale temp files.`,
          reversible: false,
          undone: false
        });
      }
    }

    const nowMs = nowFn();
    const logEntry = {
      id: makeId('log'),
      ruleId: rule.id,
      ruleName: rule.name,
      triggerSource,
      gameActive,
      timestamp: new Date(nowMs).toISOString(),
      steps: stepResults,
      reversible: anyReversible,
      undone: false,
      undoneAt: null
    };

    state.rules = state.rules.map((r) => (
      r.id === rule.id
        ? { ...r, lastRunAt: logEntry.timestamp, runCount: (Number(r.runCount) || 0) + 1 }
        : r
    ));
    state.executionLog = [logEntry, ...state.executionLog].slice(0, MAX_LOG_ENTRIES);
    persistAndEmit();
    return { success: true, logEntry, state: getState() };
  }

  async function runRule(ruleId, runContext = {}) {
    const rule = state.rules.find((r) => r.id === ruleId);
    if (!rule) {
      return { success: false, error: 'Rule not found.', state: getState() };
    }
    return await executeRuleInternal(rule, { ...runContext, triggerSource: runContext.triggerSource || 'manual' });
  }

  async function undoExecution(logId) {
    const entry = state.executionLog.find((e) => e.id === logId);
    if (!entry) {
      return { success: false, error: 'Execution record not found.', state: getState() };
    }
    if (!entry.reversible || entry.undone) {
      return { success: false, error: 'This execution has no active reversible changes.', state: getState() };
    }

    let revertedCount = 0;
    for (const step of [...entry.steps].reverse()) {
      if (!step.reversible || step.undone || !step.previousSnapshot) continue;
      if (step.type === 'engage_gaming_ultra') {
        await setGamingUltraFn(Boolean(step.previousSnapshot.gamingUltraActive)).catch(() => {});
        step.undone = true;
        step.status = 'reverted';
        step.summary = `Restored ${step.previousSnapshot.powerScheme || 'Balanced'}.`;
        revertedCount += 1;
        await recordLedgerFn({
          category: 'automation_rule',
          label: `Rule "${entry.ruleName}" — Gaming Ultra Mode`,
          reverted: true,
          reversible: true,
          originalState: { active: false },
          currentState: { active: false }
        }).catch(() => {});
      } else if (step.type === 'switch_dns') {
        const restorePreset = step.previousSnapshot.presetId || 'dhcp';
        await switchDnsFn(restorePreset).catch(() => {});
        step.undone = true;
        step.status = 'reverted';
        step.summary = `Restored ${step.previousSnapshot.presetName || restorePreset.toUpperCase()}.`;
        revertedCount += 1;
        await recordLedgerFn({
          category: 'automation_rule',
          label: `Rule "${entry.ruleName}" — DNS Restore`,
          reverted: true,
          reversible: true,
          originalState: { presetId: restorePreset },
          currentState: { presetId: restorePreset }
        }).catch(() => {});
      }
    }

    entry.undone = true;
    entry.undoneAt = new Date(nowFn()).toISOString();
    persistAndEmit();
    return { success: true, revertedCount, state: getState() };
  }

  function clearLog() {
    state.executionLog = [];
    persistAndEmit();
    return { success: true, state: getState() };
  }

  function matchesRuleTrigger(rule, eventType, payload = {}) {
    if (!rule.enabled || rule.trigger.type !== eventType) return false;
    const nowMs = nowFn();
    if (rule.cooldownMinutes > 0 && rule.lastRunAt) {
      const elapsedMs = nowMs - Date.parse(rule.lastRunAt);
      if (Number.isFinite(elapsedMs) && elapsedMs < rule.cooldownMinutes * 60 * 1000) {
        return false;
      }
    }
    if (eventType === 'game_launch' || eventType === 'game_exit') {
      const filter = (rule.trigger.gameName || '').trim().toLowerCase();
      if (filter && !String(payload.gameName || '').toLowerCase().includes(filter)) {
        return false;
      }
      return true;
    }
    if (eventType === 'idle_ac') {
      if (!payload.onAcPower) return false;
      return (Number(payload.idleMinutes) || 0) >= (rule.trigger.idleMinutes || 15);
    }
    if (eventType === 'ram_threshold') {
      return (Number(payload.ramPct) || 0) >= (rule.trigger.thresholdPct || 80);
    }
    if (eventType === 'browser_ram_threshold') {
      return (Number(payload.browserRamMb) || 0) >= (rule.trigger.thresholdMb || 4096);
    }
    if (eventType === 'gpu_temp_threshold') {
      return (Number(payload.gpuTemp) || 0) >= (rule.trigger.thresholdC || 83);
    }
    if (eventType === 'vram_threshold') {
      return (Number(payload.vramPct) || 0) >= (rule.trigger.thresholdPct || 85);
    }
    return false;
  }

  async function handleEvent(eventType, payload = {}) {
    if (state.paused || !VALID_TRIGGER_IDS.has(eventType)) {
      return { triggeredCount: 0, results: [] };
    }
    const matching = state.rules.filter((r) => matchesRuleTrigger(r, eventType, payload));
    const results = [];
    for (const rule of matching) {
      const res = await executeRuleInternal(rule, {
        triggerSource: eventType,
        gameActive: eventType === 'game_launch' || Boolean(payload.gameActive)
      });
      results.push(res);
    }
    return { triggeredCount: results.length, results };
  }

  return {
    getState,
    configure,
    saveRule,
    deleteRule,
    dryRun,
    runRule,
    undoExecution,
    clearLog,
    handleEvent
  };
}

module.exports = {
  STATE_FILE_NAME,
  TRIGGER_TYPES,
  ACTION_TYPES,
  STARTER_TEMPLATES,
  VALID_TRIGGER_IDS,
  VALID_ACTION_IDS,
  buildDryRunPreview,
  createAutomationRulesEngine
};
