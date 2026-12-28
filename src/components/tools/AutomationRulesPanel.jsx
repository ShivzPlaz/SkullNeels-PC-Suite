import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Workflow,
  Plus,
  Play,
  Pause,
  RotateCcw,
  Trash2,
  Pencil,
  ShieldCheck,
  Eye,
  X,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Sparkles,
  ArrowRight,
  History
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { useActionModal } from '../../context/ActionModalContext';

const DNS_PRESET_OPTIONS = [
  { id: 'cloudflare', label: 'Cloudflare (1.1.1.1)' },
  { id: 'quad9', label: 'Quad9 (Threat Block)' },
  { id: 'adguard', label: 'AdGuard (Ad Block)' },
  { id: 'dhcp', label: 'System DHCP' }
];

const EMPTY_FORM = {
  id: null,
  name: '',
  description: '',
  triggerType: 'game_launch',
  gameName: '',
  idleMinutes: 15,
  thresholdPct: 80,
  thresholdMb: 4096,
  thresholdC: 83,
  cooldownMinutes: 10,
  selectedActions: ['engage_gaming_ultra'],
  dnsPreset: 'cloudflare'
};

function formatTriggerSummary(trigger) {
  if (!trigger) return 'Game launches';
  switch (trigger.type) {
    case 'game_launch':
      return trigger.gameName ? `Game launches: ${trigger.gameName}` : 'Any game launches';
    case 'game_exit':
      return trigger.gameName ? `Game exits: ${trigger.gameName}` : 'Any game exits';
    case 'idle_ac':
      return `Idle ${trigger.idleMinutes || 15}m on AC power`;
    case 'ram_threshold':
      return `System RAM ≥ ${trigger.thresholdPct || 80}%`;
    case 'browser_ram_threshold':
      return `Browser RAM ≥ ${Math.round(((trigger.thresholdMb || 4096) / 1024) * 10) / 10} GB`;
    case 'gpu_temp_threshold':
      return `GPU temp ≥ ${trigger.thresholdC || 83}°C`;
    case 'vram_threshold':
      return `GPU VRAM ≥ ${trigger.thresholdPct || 85}%`;
    default:
      return trigger.type;
  }
}

function formatTimestamp(iso) {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Never';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formFromRule(rule) {
  if (!rule) return { ...EMPTY_FORM };
  const actions = Array.isArray(rule.actions) ? rule.actions : [];
  const dnsAct = actions.find((a) => a.type === 'switch_dns');
  return {
    id: rule.id || null,
    name: rule.name || '',
    description: rule.description || '',
    triggerType: rule.trigger?.type || 'game_launch',
    gameName: rule.trigger?.gameName || '',
    idleMinutes: rule.trigger?.idleMinutes ?? 15,
    thresholdPct: rule.trigger?.thresholdPct ?? (rule.trigger?.type === 'vram_threshold' ? 85 : 80),
    thresholdMb: rule.trigger?.thresholdMb ?? 4096,
    thresholdC: rule.trigger?.thresholdC ?? 83,
    cooldownMinutes: rule.cooldownMinutes ?? 10,
    selectedActions: actions.map((a) => a.type),
    dnsPreset: dnsAct?.preset || 'cloudflare'
  };
}

function payloadFromForm(form) {
  const trigger = { type: form.triggerType };
  if (form.triggerType === 'game_launch' || form.triggerType === 'game_exit') {
    trigger.gameName = form.gameName.trim();
  } else if (form.triggerType === 'idle_ac') {
    trigger.idleMinutes = Number(form.idleMinutes) || 15;
  } else if (form.triggerType === 'ram_threshold') {
    trigger.thresholdPct = Number(form.thresholdPct) || 80;
  } else if (form.triggerType === 'browser_ram_threshold') {
    trigger.thresholdMb = Number(form.thresholdMb) || 4096;
  } else if (form.triggerType === 'gpu_temp_threshold') {
    trigger.thresholdC = Number(form.thresholdC) || 83;
  } else if (form.triggerType === 'vram_threshold') {
    trigger.thresholdPct = Number(form.thresholdPct) || 85;
  }

  const actions = form.selectedActions.map((type) => (
    type === 'switch_dns' ? { type, preset: form.dnsPreset || 'cloudflare' } : { type }
  ));

  return {
    ...(form.id ? { id: form.id } : {}),
    name: form.name.trim() || 'Custom Automation Rule',
    description: form.description.trim(),
    enabled: true,
    trigger,
    actions,
    cooldownMinutes: Number(form.cooldownMinutes) || 0
  };
}

export default function AutomationRulesPanel({ onLog }) {
  const { theme } = useTheme();
  const isLight = Boolean(theme?.isLight);
  const accentColor = theme?.iconPalette?.accent?.[1] || '#ff5500';
  const accentPrimary = theme?.iconPalette?.accent?.[0] || accentColor;
  const accentGlow = theme?.iconPalette?.glowColor || accentColor;
  const { showToast } = useActionModal();

  const [state, setState] = useState({
    paused: false,
    rules: [],
    executionLog: [],
    triggerTypes: [],
    actionTypes: [],
    starterTemplates: []
  });
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [formError, setFormError] = useState('');
  const [dryRunPreview, setDryRunPreview] = useState(null);
  const dryRunRef = useRef(null);

  useEffect(() => {
    if (dryRunPreview && dryRunRef.current) {
      dryRunRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [dryRunPreview]);

  const loadState = useCallback(async () => {
    try {
      const next = await window.electronAPI?.getAutomationState?.();
      if (next && typeof next === 'object') {
        setState(next);
      }
    } catch (err) {
      console.error('Failed to load automation rules:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadState();
    const unsub = window.electronAPI?.onAutomationUpdated?.((next) => {
      if (next && typeof next === 'object') setState(next);
    });
    return () => {
      if (typeof unsub === 'function') unsub();
    };
  }, [loadState]);

  const cardSurface = isLight
    ? 'bg-white/90 border-slate-200/90 shadow-sm'
    : 'bg-[#0e1117]/80 border-white/[0.08]';
  const subtleSurface = isLight
    ? 'bg-slate-50 border-slate-200/80'
    : 'bg-black/25 border-white/[0.07]';
  const textPrimary = isLight ? 'text-slate-900' : 'text-white';
  const textMuted = isLight ? 'text-slate-600' : 'text-slate-400';
  const inputSurface = isLight
    ? 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-slate-500'
    : 'bg-[#0a0d12] border-white/[0.12] text-white placeholder:text-slate-500 focus:border-white/30';

  const activeCount = state.rules.filter((r) => r.enabled).length;
  const reversibleLogCount = state.executionLog.filter((l) => l.reversible && !l.undone).length;

  const getActionMeta = (type) => state.actionTypes.find((a) => a.id === type) || { id: type, label: type, reversible: false, gameGuarded: false };

  const hasGuardedActionSelected = form.selectedActions.some((id) => getActionMeta(id).gameGuarded);

  const handleToggleGlobalPause = async () => {
    const nextPaused = !state.paused;
    setBusyId('global-pause');
    try {
      const res = await window.electronAPI?.configureAutomation?.({ paused: nextPaused });
      if (res?.state) setState(res.state);
      showToast?.(nextPaused ? 'All automation rules paused' : 'Automation engine resumed', nextPaused ? 'warning' : 'success');
      onLog?.(nextPaused ? 'Automation rules paused globally' : 'Automation rules resumed');
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenNew = () => {
    setForm({ ...EMPTY_FORM });
    setFormError('');
    setDryRunPreview(null);
    setBuilderOpen(true);
  };

  const handleEditRule = (rule) => {
    setForm(formFromRule(rule));
    setFormError('');
    setDryRunPreview(null);
    setBuilderOpen(true);
  };

  const handleToggleAction = (actionId) => {
    setForm((prev) => {
      const exists = prev.selectedActions.includes(actionId);
      const next = exists
        ? prev.selectedActions.filter((id) => id !== actionId)
        : [...prev.selectedActions, actionId];
      return { ...prev, selectedActions: next };
    });
    setFormError('');
  };

  const handleSaveForm = async (e) => {
    e?.preventDefault?.();
    if (form.selectedActions.length === 0) {
      setFormError('Select at least one THEN action for this rule.');
      return;
    }
    setBusyId('save-form');
    try {
      const payload = payloadFromForm(form);
      const res = await window.electronAPI?.saveAutomationRule?.(payload);
      if (res?.success === false) {
        setFormError(res.error || 'Could not save automation rule.');
        return;
      }
      if (res?.state) setState(res.state);
      setBuilderOpen(false);
      setForm({ ...EMPTY_FORM });
      setFormError('');
      showToast?.(form.id ? 'Automation rule updated' : 'Automation rule created', 'success');
      onLog?.(`Saved automation rule: ${payload.name}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleAddTemplate = async (tpl) => {
    setBusyId(tpl.templateId);
    try {
      const res = await window.electronAPI?.saveAutomationRule?.({
        name: tpl.name,
        description: tpl.description,
        enabled: true,
        trigger: tpl.trigger,
        actions: tpl.actions,
        cooldownMinutes: tpl.cooldownMinutes ?? 10
      });
      if (res?.state) setState(res.state);
      if (res?.success !== false) {
        showToast?.(`Added template: ${tpl.name}`, 'success');
        onLog?.(`Added automation template: ${tpl.name}`);
      } else {
        showToast?.(res?.error || 'Could not add template', 'error');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleRuleEnabled = async (rule) => {
    setBusyId(`toggle-${rule.id}`);
    try {
      const res = await window.electronAPI?.saveAutomationRule?.({
        ...rule,
        enabled: !rule.enabled
      });
      if (res?.state) setState(res.state);
      showToast?.(`${rule.name} ${rule.enabled ? 'disabled' : 'enabled'}`, 'info');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteRule = async (rule) => {
    setBusyId(`del-${rule.id}`);
    try {
      const res = await window.electronAPI?.deleteAutomationRule?.(rule.id);
      if (res?.state) setState(res.state);
      if (dryRunPreview?.ruleId === rule.id) setDryRunPreview(null);
      showToast?.(`Deleted rule: ${rule.name}`, 'info');
      onLog?.(`Deleted automation rule: ${rule.name}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleDryRun = async (ruleOrPayload) => {
    setBusyId('dry-run');
    try {
      const res = await window.electronAPI?.dryRunAutomationRule?.(ruleOrPayload, {});
      if (res?.success && res.preview) {
        setDryRunPreview(res.preview);
      } else {
        showToast?.(res?.error || 'Dry-run preview unavailable', 'error');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleRunNow = async (rule) => {
    setBusyId(`run-${rule.id}`);
    try {
      const res = await window.electronAPI?.runAutomationRule?.(rule.id, {
        triggerSource: rule.trigger?.type || 'manual',
        gameActive: rule.trigger?.type === 'game_launch'
      });
      if (res?.state) setState(res.state);
      if (res?.success !== false) {
        showToast?.(`Executed "${rule.name}"`, 'success');
        onLog?.(`Ran automation rule: ${rule.name}`);
      } else {
        showToast?.(res?.error || 'Rule execution failed', 'error');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleUndoLog = async (entry) => {
    setBusyId(`undo-${entry.id}`);
    try {
      const res = await window.electronAPI?.undoAutomationExecution?.(entry.id);
      if (res?.state) setState(res.state);
      if (res?.success !== false) {
        showToast?.(`Undid "${entry.ruleName}" (${res?.revertedCount ?? 1} restored)`, 'success');
        onLog?.(`Reverted automation run: ${entry.ruleName}`);
      } else {
        showToast?.(res?.error || 'Nothing reversible to undo', 'warning');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleClearLog = async () => {
    setBusyId('clear-log');
    try {
      const res = await window.electronAPI?.clearAutomationLog?.();
      if (res?.state) setState(res.state);
      showToast?.('Execution log cleared', 'info');
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className={`rounded-2xl border p-8 text-center text-sm ${cardSurface} ${textMuted}`}>
        Loading automation rules...
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="automation-rules-panel">
      {/* Cinematic Hero Banner */}
      <section className={`relative overflow-hidden rounded-2xl border p-5 sm:p-6 ${cardSurface}`}>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 h-64 w-64 rounded-full blur-3xl opacity-25 sn-cinematic-aurora"
          style={{ background: `radial-gradient(circle, ${accentGlow} 0%, transparent 70%)` }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-28 -left-16 h-56 w-56 rounded-full blur-3xl opacity-20 sn-cinematic-aurora"
          style={{ background: `radial-gradient(circle, ${accentPrimary} 0%, transparent 70%)` }}
        />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border"
                style={{
                  borderColor: 'rgba(var(--th-accent-rgb), 0.33)',
                  background: 'rgba(var(--th-accent-rgb), 0.09)',
                  color: 'var(--accent-text)'
                }}
              >
                <Workflow className="h-4.5 w-4.5" />
              </span>
              <h3 className={`text-lg font-extrabold tracking-tight ${textPrimary}`}>
                Smart Automation Rules
              </h3>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-mono font-bold uppercase tracking-wider ${
                  state.paused
                    ? isLight
                      ? 'border-amber-300 bg-amber-50 text-amber-700'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                    : isLight
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                      : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                }`}
                data-testid="automation-status-pill"
              >
                <span
                  className={`h-2 w-2 rounded-full ${state.paused ? 'bg-amber-500' : 'bg-emerald-500 sn-node-pulse'}`}
                />
                {state.paused ? 'Paused' : `${activeCount} Active`}
              </span>
            </div>
            <p className={`text-xs sm:text-sm leading-relaxed ${textMuted}`}>
              Build user-mode <strong className={textPrimary}>IF trigger → THEN action</strong> rules with built-in anti-cheat guards, dry-run previews, starter templates, and one-click undo.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleToggleGlobalPause}
              disabled={busyId === 'global-pause'}
              className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                isLight
                  ? 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                  : 'border-white/[0.14] bg-white/[0.04] text-slate-100 hover:bg-white/[0.08]'
              }`}
              data-testid="automation-pause-toggle"
            >
              {state.paused ? <Play className="h-3.5 w-3.5" style={{ color: 'var(--accent-text)' }} /> : <Pause className="h-3.5 w-3.5" />}
              {state.paused ? 'Resume All' : 'Pause All'}
            </button>

            <button
              type="button"
              onClick={handleOpenNew}
              className="chrono-btn inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold cursor-pointer"
              data-testid="automation-new-rule-btn"
            >
              <Plus className="h-3.5 w-3.5" />
              New Rule
            </button>
          </div>
        </div>

        {/* Animated Conduit Flow Strip */}
        <div className={`relative z-10 mt-5 grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr_auto_1fr] items-center gap-2 rounded-xl border p-3 ${subtleSurface}`}>
          <div className="flex items-center gap-2 text-xs">
            <span className="h-2 w-2 rounded-full sn-node-pulse" style={{ background: accentColor }} />
            <span className={`font-mono font-bold uppercase tracking-wider ${textPrimary}`}>IF Trigger</span>
            <span className={`truncate ${textMuted}`}>Game, Idle AC, RAM</span>
          </div>
          <div
            aria-hidden="true"
            className="hidden sm:block h-[2px] w-10 rounded-full auto-conduit-flow"
            style={{ backgroundImage: `linear-gradient(90deg, ${accentColor}22, ${accentColor}, ${accentColor}22)` }}
          />
          <div className="flex items-center gap-2 text-xs">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
            <span className={`font-mono font-bold uppercase tracking-wider ${textPrimary}`}>Guard</span>
            <span className={`truncate ${textMuted}`}>No mid-game RAM trim</span>
          </div>
          <div
            aria-hidden="true"
            className="hidden sm:block h-[2px] w-10 rounded-full auto-conduit-flow"
            style={{ backgroundImage: `linear-gradient(90deg, ${accentColor}22, ${accentColor}, ${accentColor}22)` }}
          />
          <div className="flex items-center gap-2 text-xs">
            <RotateCcw className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-text)' }} />
            <span className={`font-mono font-bold uppercase tracking-wider ${textPrimary}`}>THEN Action</span>
            <span className={`truncate ${textMuted}`}>{reversibleLogCount > 0 ? `${reversibleLogCount} undo ready` : 'Undo logged'}</span>
          </div>
        </div>
      </section>

      {/* Starter Templates Strip */}
      <section className="space-y-2.5">
        <div className={`flex items-center justify-between rounded-xl border px-3.5 py-2 backdrop-blur-md ${cardSurface}`}>
          <h4 className={`flex items-center gap-2 text-xs font-mono font-bold uppercase tracking-wider ${textPrimary}`}>
            <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--accent-text)' }} />
            Starter Templates
          </h4>
          <span className={`text-[11px] font-mono ${textMuted}`}>One-click ready presets</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {state.starterTemplates.map((tpl) => (
            <article
              key={tpl.templateId}
              className={`auto-card-sheen flex flex-col justify-between rounded-xl border p-3.5 transition ${cardSurface}`}
            >
              <div className="space-y-1.5">
                <h5 className={`text-sm font-bold ${textPrimary}`}>{tpl.name}</h5>
                <p className={`text-[11px] leading-relaxed ${textMuted}`}>{tpl.description}</p>
              </div>
              <div className="mt-3 flex items-center justify-between gap-2 pt-2 border-t border-current/10">
                <span className={`text-[10px] font-mono uppercase tracking-wider ${textMuted}`}>
                  {formatTriggerSummary(tpl.trigger)}
                </span>
                <button
                  type="button"
                  onClick={() => handleAddTemplate(tpl)}
                  disabled={busyId === tpl.templateId}
                  className="shrink-0 inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition cursor-pointer hover:brightness-110"
                  style={{
                    borderColor: 'rgba(var(--th-accent-rgb), 0.33)',
                    background: 'rgba(var(--th-accent-rgb), 0.09)',
                    color: 'var(--accent-text)'
                  }}
                >
                  <Plus className="h-3 w-3" />
                  Add
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Inline Rule Builder Form */}
      {builderOpen && (
        <form
          onSubmit={handleSaveForm}
          className={`rounded-2xl border p-5 space-y-4 ${cardSurface}`}
          data-testid="automation-builder-form"
        >
          <div className="flex items-center justify-between gap-3">
            <h4 className={`text-sm font-extrabold uppercase tracking-wider ${textPrimary}`}>
              {form.id ? 'Edit Automation Rule' : 'Create Automation Rule'}
            </h4>
            <button
              type="button"
              onClick={() => setBuilderOpen(false)}
              aria-label="Close rule builder"
              className={`rounded-lg p-1.5 transition cursor-pointer ${isLight ? 'hover:bg-slate-100 text-slate-500' : 'hover:bg-white/[0.08] text-slate-400'}`}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className={`text-xs font-semibold ${textPrimary}`}>Rule Name</span>
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="e.g. Esports Launch Mode"
                maxLength={80}
                className={`w-full rounded-xl border px-3 py-2 text-xs outline-none ${inputSurface}`}
              />
            </label>

            <label className="block space-y-1.5">
              <span className={`text-xs font-semibold ${textPrimary}`}>Cooldown (minutes)</span>
              <input
                type="number"
                min={0}
                max={240}
                value={form.cooldownMinutes}
                onChange={(e) => setForm((p) => ({ ...p, cooldownMinutes: e.target.value }))}
                className={`w-full rounded-xl border px-3 py-2 text-xs font-mono outline-none ${inputSurface}`}
              />
            </label>
          </div>

          {/* IF Trigger Picker */}
          <div className={`rounded-xl border p-4 space-y-3 ${subtleSurface}`}>
            <span className="text-[11px] font-mono font-bold uppercase tracking-wider" style={{ color: 'var(--accent-text)' }}>
              Step 1 · IF Trigger
            </span>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <label className="block space-y-1.5">
                <span className={`text-xs font-semibold ${textPrimary}`}>Event</span>
                <select
                  value={form.triggerType}
                  onChange={(e) => setForm((p) => ({ ...p, triggerType: e.target.value }))}
                  className={`w-full rounded-xl border px-3 py-2 text-xs outline-none ${inputSurface}`}
                >
                  {state.triggerTypes.map((t) => (
                    <option key={t.id} value={t.id}>{t.label}</option>
                  ))}
                </select>
              </label>

              {(form.triggerType === 'game_launch' || form.triggerType === 'game_exit') && (
                <label className="block space-y-1.5">
                  <span className={`text-xs font-semibold ${textPrimary}`}>Game Filter (optional)</span>
                  <input
                    type="text"
                    value={form.gameName}
                    onChange={(e) => setForm((p) => ({ ...p, gameName: e.target.value }))}
                    placeholder="Leave blank for any tracked game"
                    maxLength={80}
                    className={`w-full rounded-xl border px-3 py-2 text-xs outline-none ${inputSurface}`}
                  />
                </label>
              )}

              {form.triggerType === 'idle_ac' && (
                <label className="block space-y-1.5">
                  <span className={`text-xs font-semibold ${textPrimary}`}>Idle Minutes on AC (5–240)</span>
                  <input
                    type="number"
                    min={5}
                    max={240}
                    value={form.idleMinutes}
                    onChange={(e) => setForm((p) => ({ ...p, idleMinutes: e.target.value }))}
                    className={`w-full rounded-xl border px-3 py-2 text-xs font-mono outline-none ${inputSurface}`}
                  />
                </label>
              )}

              {form.triggerType === 'ram_threshold' && (
                <label className="block space-y-1.5">
                  <span className={`text-xs font-semibold ${textPrimary}`}>RAM Usage Threshold % (50–95)</span>
                  <input
                    type="number"
                    min={50}
                    max={95}
                    value={form.thresholdPct}
                    onChange={(e) => setForm((p) => ({ ...p, thresholdPct: e.target.value }))}
                    className={`w-full rounded-xl border px-3 py-2 text-xs font-mono outline-none ${inputSurface}`}
                  />
                </label>
              )}

              {form.triggerType === 'browser_ram_threshold' && (
                <label className="block space-y-1.5">
                  <span className={`text-xs font-semibold ${textPrimary}`}>Browser RAM Threshold MB (1024–16384)</span>
                  <input
                    type="number"
                    min={1024}
                    max={16384}
                    step={256}
                    value={form.thresholdMb}
                    onChange={(e) => setForm((p) => ({ ...p, thresholdMb: e.target.value }))}
                    className={`w-full rounded-xl border px-3 py-2 text-xs font-mono outline-none ${inputSurface}`}
                  />
                </label>
              )}

              {form.triggerType === 'gpu_temp_threshold' && (
                <label className="block space-y-1.5">
                  <span className={`text-xs font-semibold ${textPrimary}`}>GPU Temperature Threshold °C (60–98)</span>
                  <input
                    type="number"
                    min={60}
                    max={98}
                    value={form.thresholdC}
                    onChange={(e) => setForm((p) => ({ ...p, thresholdC: e.target.value }))}
                    className={`w-full rounded-xl border px-3 py-2 text-xs font-mono outline-none ${inputSurface}`}
                  />
                </label>
              )}

              {form.triggerType === 'vram_threshold' && (
                <label className="block space-y-1.5">
                  <span className={`text-xs font-semibold ${textPrimary}`}>GPU VRAM Threshold % (50–98)</span>
                  <input
                    type="number"
                    min={50}
                    max={98}
                    value={form.thresholdPct}
                    onChange={(e) => setForm((p) => ({ ...p, thresholdPct: e.target.value }))}
                    className={`w-full rounded-xl border px-3 py-2 text-xs font-mono outline-none ${inputSurface}`}
                  />
                </label>
              )}
            </div>
          </div>

          {/* THEN Actions Picker */}
          <div className={`rounded-xl border p-4 space-y-3 ${subtleSurface}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-mono font-bold uppercase tracking-wider" style={{ color: 'var(--accent-text)' }}>
                Step 2 · THEN Actions
              </span>
              {hasGuardedActionSelected && (
                <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-mono font-bold ${
                  isLight
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                    : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                }`}>
                  <ShieldCheck className="h-3 w-3" />
                  Anti-Cheat Guard Active (skipped while gaming)
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {state.actionTypes.map((act) => {
                const checked = form.selectedActions.includes(act.id);
                return (
                  <label
                    key={act.id}
                    className={`flex items-start gap-2.5 rounded-xl border p-3 cursor-pointer transition ${
                      checked
                        ? isLight ? 'bg-white border-slate-400 shadow-xs' : 'bg-white/[0.06] border-white/25'
                        : isLight ? 'bg-white/60 border-slate-200 hover:border-slate-300' : 'bg-black/20 border-white/[0.07] hover:border-white/15'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => handleToggleAction(act.id)}
                      style={{ accentColor }}
                      className="mt-0.5 h-4 w-4 rounded cursor-pointer"
                    />
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`text-xs font-bold ${textPrimary}`}>{act.label}</span>
                        {act.reversible && (
                          <span className="rounded px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase bg-sky-500/15 text-sky-500 border border-sky-500/30">
                            Undo
                          </span>
                        )}
                      </div>
                      <p className={`text-[11px] leading-snug ${textMuted}`}>{act.description}</p>
                    </div>
                  </label>
                );
              })}
            </div>

            {form.selectedActions.includes('switch_dns') && (
              <label className="block max-w-xs space-y-1.5 pt-1">
                <span className={`text-xs font-semibold ${textPrimary}`}>Target DNS Preset</span>
                <select
                  value={form.dnsPreset}
                  onChange={(e) => setForm((p) => ({ ...p, dnsPreset: e.target.value }))}
                  className={`w-full rounded-xl border px-3 py-2 text-xs outline-none ${inputSurface}`}
                >
                  {DNS_PRESET_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>{opt.label}</option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {formError && (
            <p className="flex items-center gap-1.5 text-xs font-semibold text-rose-500">
              <AlertTriangle className="h-3.5 w-3.5" />
              {formError}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => handleDryRun(payloadFromForm(form))}
              disabled={busyId === 'dry-run' || form.selectedActions.length === 0}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                isLight
                  ? 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                  : 'border-white/[0.14] bg-white/[0.04] text-slate-100 hover:bg-white/[0.08]'
              }`}
              data-testid="automation-builder-dryrun"
            >
              <Eye className="h-3.5 w-3.5" />
              Dry-Run Preview
            </button>
            <button
              type="button"
              onClick={() => setBuilderOpen(false)}
              className={`rounded-xl border px-3.5 py-2 text-xs font-semibold cursor-pointer ${
                isLight
                  ? 'border-slate-300 text-slate-700 hover:bg-slate-50'
                  : 'border-white/[0.12] text-slate-300 hover:bg-white/[0.06]'
              }`}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyId === 'save-form'}
              className="chrono-btn rounded-xl px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-60"
              data-testid="automation-save-rule-btn"
            >
              {form.id ? 'Save Changes' : 'Save Rule'}
            </button>
          </div>
        </form>
      )}

      {/* Dry-Run Preview Drawer */}
      {dryRunPreview && (
        <section
          ref={dryRunRef}
          className={`rounded-2xl border p-4 sm:p-5 space-y-3 ${cardSurface}`}
          data-testid="automation-dryrun-panel"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Eye className="h-4 w-4" style={{ color: 'var(--accent-text)' }} />
              <h4 className={`text-sm font-bold ${textPrimary}`}>
                Dry-Run Preview: {dryRunPreview.ruleName}
              </h4>
              <span className={`rounded-full border px-2 py-0.5 text-[10px] font-mono font-bold uppercase ${
                isLight ? 'border-sky-300 bg-sky-50 text-sky-700' : 'border-sky-500/35 bg-sky-500/10 text-sky-300'
              }`}>
                Zero OS Changes
              </span>
            </div>
            <button
              type="button"
              onClick={() => setDryRunPreview(null)}
              aria-label="Close dry-run preview"
              className={`rounded-lg p-1 cursor-pointer ${isLight ? 'hover:bg-slate-100 text-slate-500' : 'hover:bg-white/[0.08] text-slate-400'}`}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-wrap gap-2 text-[11px] font-mono">
            <span className={`rounded-lg border px-2.5 py-1 ${isLight ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'}`}>
              WILL RUN: {dryRunPreview.willRunCount}
            </span>
            <span className={`rounded-lg border px-2.5 py-1 ${isLight ? 'border-amber-300 bg-amber-50 text-amber-700' : 'border-amber-500/30 bg-amber-500/10 text-amber-300'}`}>
              SKIPPED (Anti-Cheat Safe): {dryRunPreview.guardedSkipCount}
            </span>
            <span className={`rounded-lg border px-2.5 py-1 ${isLight ? 'border-sky-300 bg-sky-50 text-sky-700' : 'border-sky-500/30 bg-sky-500/10 text-sky-300'}`}>
              REVERSIBLE: {dryRunPreview.reversibleCount}
            </span>
          </div>

          <div className="space-y-2">
            {dryRunPreview.steps.map((step, idx) => (
              <div
                key={`${step.type}-${idx}`}
                className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 ${subtleSurface}`}
              >
                <div className="space-y-0.5">
                  <div className={`text-xs font-bold ${textPrimary}`}>{step.label}</div>
                  <div className={`text-[11px] ${textMuted}`}>{step.reason}</div>
                </div>
                <span
                  className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[10px] font-mono font-bold uppercase ${
                    step.verdict === 'skipped_guarded'
                      ? isLight ? 'border-amber-300 bg-amber-50 text-amber-700' : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                      : step.reversible
                        ? isLight ? 'border-sky-300 bg-sky-50 text-sky-700' : 'border-sky-500/40 bg-sky-500/10 text-sky-300'
                        : isLight ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  }`}
                >
                  {step.verdict === 'skipped_guarded'
                    ? 'SKIPPED (Anti-Cheat Safe)'
                    : step.reversible
                      ? 'REVERSIBLE'
                      : 'WILL RUN'}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Active Rules List */}
      <section className="space-y-3">
        <div className={`flex items-center justify-between rounded-xl border px-3.5 py-2 backdrop-blur-md ${cardSurface}`}>
          <h4 className={`text-xs font-mono font-bold uppercase tracking-wider ${textPrimary}`}>
            Configured Rules ({state.rules.length})
          </h4>
        </div>

        {state.rules.length === 0 ? (
          <div className={`rounded-2xl border p-8 text-center space-y-2 ${cardSurface}`}>
            <p className={`text-sm font-bold ${textPrimary}`}>No automation rules yet</p>
            <p className={`text-xs ${textMuted}`}>Add a starter template above or click New Rule to create your first pipeline.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3" data-testid="automation-rules-list">
            {state.rules.map((rule) => (
              <article
                key={rule.id}
                className={`auto-card-sheen rounded-2xl border p-4 sm:p-5 transition ${cardSurface} ${rule.enabled ? '' : 'opacity-70'}`}
                data-testid={`automation-rule-${rule.id}`}
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-2.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(rule.enabled)}
                          onChange={() => handleToggleRuleEnabled(rule)}
                          disabled={busyId === `toggle-${rule.id}`}
                          aria-label={`Enable rule ${rule.name}`}
                          style={{ accentColor }}
                          className="h-4 w-4 rounded cursor-pointer"
                        />
                        <span className={`text-sm font-extrabold ${textPrimary}`}>{rule.name}</span>
                      </label>
                      <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-mono ${
                        isLight ? 'border-slate-300 bg-slate-50 text-slate-600' : 'border-white/[0.1] bg-white/[0.03] text-slate-300'
                      }`}>
                        <Clock className="h-2.5 w-2.5" />
                        {rule.cooldownMinutes}m cooldown
                      </span>
                      <span className={`text-[11px] font-mono ${textMuted}`}>
                        Runs: {rule.runCount || 0} · Last: {formatTimestamp(rule.lastRunAt)}
                      </span>
                    </div>

                    {/* Visual IF -> GUARD -> THEN Pipeline */}
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono font-bold"
                        style={{
                          borderColor: 'rgba(var(--th-accent-rgb), 0.27)',
                          background: 'rgba(var(--th-accent-rgb), 0.07)',
                          color: 'var(--accent-text)'
                        }}
                      >
                        IF {formatTriggerSummary(rule.trigger)}
                      </span>
                      <span
                        aria-hidden="true"
                        className="hidden sm:inline-block h-[2px] w-7 rounded-full auto-conduit-flow"
                        style={{ backgroundImage: `linear-gradient(90deg, ${accentColor}22, ${accentColor}, ${accentColor}22)` }}
                      />
                      <ArrowRight className="sm:hidden h-3 w-3 opacity-60" />
                      <span className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-mono font-bold uppercase ${
                        isLight ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                      }`}>
                        <ShieldCheck className="h-3 w-3" />
                        Guard
                      </span>
                      <span
                        aria-hidden="true"
                        className="hidden sm:inline-block h-[2px] w-7 rounded-full auto-conduit-flow"
                        style={{ backgroundImage: `linear-gradient(90deg, ${accentColor}22, ${accentColor}, ${accentColor}22)` }}
                      />
                      <ArrowRight className="sm:hidden h-3 w-3 opacity-60" />
                      <div className="flex flex-wrap items-center gap-1.5">
                        {rule.actions.map((act, i) => {
                          const meta = getActionMeta(act.type);
                          return (
                            <span
                              key={`${act.type}-${i}`}
                              className={`rounded-lg border px-2.5 py-1 font-semibold ${
                                isLight ? 'border-slate-200 bg-slate-50 text-slate-800' : 'border-white/[0.1] bg-white/[0.04] text-slate-200'
                              }`}
                            >
                              {act.type === 'switch_dns' ? `${meta.label} (${(act.preset || 'cloudflare').toUpperCase()})` : meta.label}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Action Controls */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleDryRun(rule.id)}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                        isLight
                          ? 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          : 'border-white/[0.12] bg-white/[0.03] text-slate-200 hover:bg-white/[0.08]'
                      }`}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Dry-Run
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRunNow(rule)}
                      disabled={busyId === `run-${rule.id}`}
                      className="chrono-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Run Now
                    </button>
                    <button
                      type="button"
                      onClick={() => handleEditRule(rule)}
                      aria-label={`Edit ${rule.name}`}
                      className={`rounded-xl border p-1.5 cursor-pointer ${
                        isLight
                          ? 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                          : 'border-white/[0.12] bg-white/[0.03] text-slate-300 hover:bg-white/[0.08]'
                      }`}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteRule(rule)}
                      disabled={busyId === `del-${rule.id}`}
                      aria-label={`Delete ${rule.name}`}
                      className={`rounded-xl border p-1.5 cursor-pointer ${
                        isLight
                          ? 'border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100'
                          : 'border-rose-500/25 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                      }`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Execution & Undo Log */}
      <section className={`rounded-2xl border p-4 sm:p-5 space-y-3 ${cardSurface}`} data-testid="automation-undo-log">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className={`flex items-center gap-2 text-xs font-mono font-bold uppercase tracking-wider ${textPrimary}`}>
            <History className="h-4 w-4" style={{ color: 'var(--accent-text)' }} />
            Execution &amp; Undo Log ({state.executionLog.length})
          </h4>
          {state.executionLog.length > 0 && (
            <button
              type="button"
              onClick={handleClearLog}
              disabled={busyId === 'clear-log'}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                isLight ? 'border-slate-300 text-slate-600 hover:bg-slate-50' : 'border-white/[0.12] text-slate-300 hover:bg-white/[0.06]'
              }`}
            >
              Clear Log
            </button>
          )}
        </div>

        {state.executionLog.length === 0 ? (
          <p className={`text-xs ${textMuted}`}>
            No executions logged yet. Click Dry-Run or Run Now on any rule to inspect per-step results and reversible undo controls.
          </p>
        ) : (
          <div className="space-y-2.5">
            {state.executionLog.map((entry) => (
              <article key={entry.id} className={`rounded-xl border p-3.5 space-y-2 ${subtleSurface}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <CheckCircle2
                      className={`h-3.5 w-3.5 ${entry.undone ? 'text-sky-500' : 'text-emerald-500'}`}
                    />
                    <span className={`text-xs font-bold ${textPrimary}`}>{entry.ruleName}</span>
                    <span className={`rounded border px-1.5 py-0.5 text-[10px] font-mono uppercase ${
                      isLight ? 'border-slate-300 bg-white text-slate-600' : 'border-white/[0.1] bg-white/[0.04] text-slate-300'
                    }`}>
                      {entry.triggerSource}
                    </span>
                    <span className={`text-[11px] font-mono ${textMuted}`}>
                      {formatTimestamp(entry.timestamp)}
                    </span>
                  </div>

                  {entry.reversible && !entry.undone && (
                    <button
                      type="button"
                      onClick={() => handleUndoLog(entry)}
                      disabled={busyId === `undo-${entry.id}`}
                      className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold cursor-pointer hover:brightness-110"
                      style={{
                        borderColor: 'rgba(var(--th-accent-rgb), 0.33)',
                        background: 'rgba(var(--th-accent-rgb), 0.09)',
                        color: 'var(--accent-text)'
                      }}
                    >
                      <RotateCcw className="h-3 w-3" />
                      Undo
                    </button>
                  )}

                  {entry.undone && (
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-mono font-bold uppercase ${
                      isLight ? 'border-sky-300 bg-sky-50 text-sky-700' : 'border-sky-500/35 bg-sky-500/10 text-sky-300'
                    }`}>
                      REVERTED
                    </span>
                  )}
                </div>

                <div className="space-y-1.5 pl-5">
                  {(entry.steps || []).map((step, i) => (
                    <div key={`${entry.id}-${i}`} className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className={textMuted}>
                        <strong className={textPrimary}>{step.label}:</strong> {step.summary}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[9px] font-mono font-bold uppercase ${
                          step.status === 'reverted'
                            ? isLight ? 'border-sky-300 bg-sky-50 text-sky-700' : 'border-sky-500/35 bg-sky-500/10 text-sky-300'
                            : step.status === 'skipped'
                              ? isLight ? 'border-amber-300 bg-amber-50 text-amber-700' : 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                              : step.status === 'failed'
                                ? isLight ? 'border-rose-300 bg-rose-50 text-rose-700' : 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                                : isLight ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                        }`}
                      >
                        {step.status}
                      </span>
                    </div>
                  ))}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
