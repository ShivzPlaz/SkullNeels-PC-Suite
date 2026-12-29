import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  RotateCcw,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
  Play,
  History,
  CheckCircle2,
  Loader2,
  MinusCircle,
  ArrowRight,
  Zap,
  SlidersHorizontal
} from 'lucide-react';
import Icon3D from '../Icon3D';
import LaunchpadReactor3D from './LaunchpadReactor3D';
import RideAnimationLabModal from './RideAnimationLabModal';
import LiveVramReadout from '../LiveVramReadout';
import { useTheme } from '../../context/ThemeContext';
import { useActionModal } from '../../context/ActionModalContext';

const STATUS_BADGE_MAP = {
  pending: { label: 'READY', tone: 'neutral' },
  running: { label: 'RUNNING', tone: 'active' },
  done: { label: 'DONE', tone: 'ok' },
  skipped: { label: 'SKIPPED', tone: 'muted' },
  reverted: { label: 'RESTORED', tone: 'warn' }
};

function badgeClasses(tone, isLight) {
  if (tone === 'ok') {
    return isLight
      ? 'bg-emerald-600/12 text-emerald-700 border-emerald-600/35'
      : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40';
  }
  if (tone === 'active') {
    return isLight
      ? 'bg-sky-600/12 text-sky-700 border-sky-600/35'
      : 'bg-sky-500/18 text-sky-200 border-sky-400/45';
  }
  if (tone === 'warn') {
    return isLight
      ? 'bg-amber-600/14 text-amber-800 border-amber-600/35'
      : 'bg-amber-500/15 text-amber-300 border-amber-400/40';
  }
  if (tone === 'muted') {
    return isLight
      ? 'bg-slate-500/10 text-slate-600 border-slate-500/25'
      : 'bg-white/[0.06] text-slate-400 border-white/[0.12]';
  }
  return isLight
    ? 'bg-slate-900/[0.05] text-slate-700 border-slate-900/15'
    : 'bg-white/[0.05] text-slate-300 border-white/[0.12]';
}

export default function PreGameLaunchpadPanel({ onLog }) {
  const { theme } = useTheme();
  const isLight = Boolean(theme?.isLight);
  const { showToast } = useActionModal();

  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isRunning, setIsRunning] = useState(false);
  const [busyStepId, setBusyStepId] = useState(null);
  const [isRevertingAll, setIsRevertingAll] = useState(false);
  const [undoDrawerOpen, setUndoDrawerOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [labOpen, setLabOpen] = useState(false);
  const [pulseSeq, setPulseSeq] = useState(0);
  const [flashSeq, setFlashSeq] = useState(0);
  const prevStepKeyRef = useRef('');

  const accentColor = theme?.iconPalette?.accent?.[1] || '#ff5500';
  const accentGlow = theme?.iconPalette?.glowColor || accentColor;

  const loadState = useCallback(async () => {
    try {
      const api = window.electronAPI;
      if (typeof api?.getLaunchpadState === 'function') {
        const res = await api.getLaunchpadState();
        if (res && typeof res === 'object') {
          setState(res);
        }
      }
    } catch {}
    setLoading(false);
  }, []);

  useEffect(() => {
    let active = true;
    loadState();
    const api = window.electronAPI;
    let unsub = null;
    if (typeof api?.onLaunchpadProgress === 'function') {
      unsub = api.onLaunchpadProgress((payload) => {
        if (!active || !payload) return;
        const stepKey = `${payload.sessionId}:${payload.activeStepId}:${payload.readinessPercent}:${payload.phase}`;
        if (stepKey !== prevStepKeyRef.current) {
          prevStepKeyRef.current = stepKey;
          setPulseSeq((n) => n + 1);
          if (payload.phase === 'ready') {
            setFlashSeq((n) => n + 1);
            setUndoDrawerOpen(true);
          }
        }
        if (payload.activeSession) {
          setState((prev) => ({
            ...(prev || {}),
            activeSession: payload.activeSession,
            runInFlight: payload.phase === 'running'
          }));
        }
      });
    }
    return () => {
      active = false;
      try { unsub?.(); } catch {}
    };
  }, [loadState]);

  const activeSession = state?.activeSession || null;
  const stepDefinitions = useMemo(() => state?.stepDefinitions || [], [state]);
  const enabledSteps = useMemo(() => state?.enabledSteps || {}, [state]);

  const displaySteps = useMemo(() => {
    if (activeSession?.steps && Array.isArray(activeSession.steps) && activeSession.steps.length > 0) {
      return activeSession.steps;
    }
    return stepDefinitions.map((d) => ({
      ...d,
      status: enabledSteps[d.id] === false && d.id !== 'anti_cheat_guard' ? 'skipped' : 'pending',
      beforeLabel: '',
      afterLabel: '',
      savedLabel: '',
      detail: '',
      reverted: false
    }));
  }, [activeSession, stepDefinitions, enabledSteps]);

  const phase = isRunning || activeSession?.status === 'running'
    ? 'running'
    : activeSession?.status === 'ready'
      ? 'ready'
      : activeSession?.status === 'restored'
        ? 'restored'
        : 'standby';

  const readinessPercent = activeSession?.status === 'restored'
    ? 0
    : activeSession?.readinessPercent ?? 0;

  const activeReversibleSteps = useMemo(
    () => (activeSession?.steps || []).filter((s) => s.reversible && s.status === 'done' && !s.reverted),
    [activeSession]
  );

  const totalReclaimedMb = activeSession?.totalReclaimedMb ?? 0;

  const handleToggleConfig = async (patch) => {
    try {
      const res = await window.electronAPI?.configureLaunchpad?.(patch);
      if (res?.state) {
        setState(res.state);
      }
    } catch {}
  };

  const handleToggleStep = async (stepId) => {
    if (stepId === 'anti_cheat_guard' || isRunning) return;
    const nextVal = enabledSteps[stepId] === false;
    await handleToggleConfig({ enabledSteps: { [stepId]: nextVal } });
  };

  const handlePreviewRide = async (mode) => {
    const safeMode = mode === 'exit' ? 'exit' : 'launch';
    try {
      if (typeof window.electronAPI?.previewRideTransition === 'function') {
        await window.electronAPI.previewRideTransition(safeMode);
      } else {
        window.dispatchEvent(new CustomEvent('sn:ride-preview', { detail: { mode: safeMode, phase: 'active' } }));
      }
    } catch {}
  };

  const handleRun = async (opts = {}) => {
    if (isRunning) return;
    setIsRunning(true);
    setPulseSeq((n) => n + 1);
    try {
      const res = await window.electronAPI?.runLaunchpad?.(opts);
      if (res?.state) {
        setState(res.state);
      }
      if (res?.success) {
        setFlashSeq((n) => n + 1);
        setUndoDrawerOpen(true);
        const mb = res.state?.activeSession?.totalReclaimedMb ?? 0;
        const msg = opts.triggerSource === 'auto-game-launch'
          ? 'Pre-Game Launchpad ran in anti-cheat-safe mode (RAM trim skipped).'
          : `Pre-Game Launchpad ready${mb > 0 ? ` — ${Math.round(mb)} MB reclaimed.` : '.'}`;
        showToast?.(msg, 'success');
        onLog?.(msg);
      } else if (res?.error) {
        showToast?.(res.error, 'error');
      }
    } catch (err) {
      showToast?.(err?.message || 'Pre-Game Launchpad failed.', 'error');
    } finally {
      setIsRunning(false);
    }
  };

  const handleRevertStep = async (stepId) => {
    if (busyStepId || isRunning) return;
    setBusyStepId(stepId);
    try {
      const res = await window.electronAPI?.revertLaunchpadStep?.(stepId);
      if (res?.state) setState(res.state);
      if (res?.success) {
        setPulseSeq((n) => n + 1);
        showToast?.('Step restored to its captured original value.', 'success');
        onLog?.(`Launchpad reverted step: ${stepId}`);
      } else if (res?.error) {
        showToast?.(res.error, 'error');
      }
    } catch (err) {
      showToast?.(err?.message || 'Could not revert step.', 'error');
    } finally {
      setBusyStepId(null);
    }
  };

  const handleRevertAll = async () => {
    if (isRevertingAll || isRunning) return;
    setIsRevertingAll(true);
    try {
      const res = await window.electronAPI?.revertLaunchpadAll?.('manual-restore');
      if (res?.state) setState(res.state);
      if (res?.success) {
        setPulseSeq((n) => n + 1);
        const count = res.revertedCount ?? 0;
        const msg = count > 0
          ? `Restored ${count} active change${count === 1 ? '' : 's'} back to defaults.`
          : 'All Launchpad defaults were already active.';
        showToast?.(msg, 'success');
        onLog?.(msg);
      }
    } catch (err) {
      showToast?.(err?.message || 'Could not restore all changes.', 'error');
    } finally {
      setIsRevertingAll(false);
    }
  };

  if (loading && !state) {
    return (
      <div className="chrono-plate rounded-2xl p-8 flex items-center justify-center gap-3 text-xs font-mono text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading Pre-Game Launchpad…
      </div>
    );
  }

  return (
    <div className="space-y-5 font-sans" data-testid="pregame-launchpad-panel">
      {/* Flagship Hero Deck: Animated 3D Reactor + Controls + Auto-Trigger */}
      <div className="chrono-plate rounded-2xl p-5 sm:p-6 relative overflow-hidden">
        <div
          className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full opacity-25 blur-3xl"
          style={{ background: accentGlow }}
          aria-hidden="true"
        />

        <div className="relative flex flex-col xl:flex-row items-center gap-6">
          {/* Animated 3D Theme-Matched Progress Centerpiece */}
          <LaunchpadReactor3D
            phase={phase}
            readinessPercent={readinessPercent}
            steps={displaySteps}
            pulseSeq={pulseSeq}
            flashSeq={flashSeq}
            gameActiveDetected={Boolean(activeSession?.gameActiveDetected)}
            reclaimedMb={totalReclaimedMb}
          />

          {/* Main Launch Controls & Trigger Settings */}
          <div className="flex-1 min-w-0 w-full space-y-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className={`text-lg sm:text-xl font-black uppercase tracking-wider ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  Pre-Game Launchpad
                </h3>
                <span
                  className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border uppercase tracking-wider"
                  style={{
                    borderColor: 'rgba(var(--th-accent-rgb), 0.45)',
                    color: 'var(--accent-text)',
                    background: 'rgba(var(--th-accent-rgb), 0.14)'
                  }}
                >
                  Auto-Restore Engine
                </span>
                {phase === 'ready' && (
                  <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border uppercase tracking-wider ${badgeClasses('ok', isLight)}`}>
                    {activeSession?.gameActiveDetected ? 'Guarded Mode Active' : 'Rig Ready'}
                  </span>
                )}
                <LiveVramReadout variant="chip" isLight={isLight} />
              </div>
              <p className={`text-xs sm:text-[13px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-slate-300'}`}>
                One-click pre-flight sequence that checks anti-cheat safety, trims idle RAM &amp; background browsers strictly before launch, engages Gaming Ultra Mode, probes DNS latency, and saves every reversible setting for instant rollback.
              </p>
            </div>

            {/* Primary & Secondary Action Buttons */}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => handleRun({ triggerSource: 'manual' })}
                disabled={isRunning || isRevertingAll}
                data-testid="launchpad-run-btn"
                className="chrono-btn inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-extrabold text-xs uppercase tracking-[0.12em] cursor-pointer disabled:opacity-60 active:scale-[0.99]"
              >
                {isRunning ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Preparing Rig…
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-current" />
                    {phase === 'ready' ? 'Re-Run Launchpad' : 'Prepare Rig for Game'}
                  </>
                )}
              </button>

              {activeReversibleSteps.length > 0 && (
                <button
                  type="button"
                  onClick={handleRevertAll}
                  disabled={isRunning || isRevertingAll}
                  data-testid="launchpad-revert-all-btn"
                  className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-xs uppercase tracking-[0.1em] border transition-colors cursor-pointer disabled:opacity-60 ${
                    isLight
                      ? 'bg-white border-amber-600/45 text-amber-800 hover:bg-amber-50'
                      : 'bg-amber-500/12 border-amber-400/45 text-amber-200 hover:bg-amber-500/20'
                  }`}
                >
                  {isRevertingAll ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="w-3.5 h-3.5" />
                  )}
                  Restore All ({activeReversibleSteps.length})
                </button>
              )}

              <button
                type="button"
                onClick={() => setUndoDrawerOpen((v) => !v)}
                data-testid="launchpad-undo-toggle"
                className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl font-bold text-xs uppercase tracking-[0.08em] border transition-colors cursor-pointer ${
                  isLight
                    ? 'bg-white/80 border-slate-900/15 text-slate-800 hover:bg-slate-100'
                    : 'bg-white/[0.05] border-white/[0.12] text-slate-200 hover:bg-white/[0.1]'
                }`}
              >
                Undo Summary
                {undoDrawerOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            </div>

            {/* Auto-Trigger & Auto-Restore Automation Controls */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              <label
                className={`flex items-start gap-3 rounded-xl border p-3 cursor-pointer transition-colors ${
                  isLight
                    ? 'bg-white/65 border-slate-900/10 hover:border-slate-900/20'
                    : 'bg-black/25 border-white/[0.08] hover:border-white/[0.16]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={Boolean(state?.autoTriggerEnabled)}
                  onChange={(e) => handleToggleConfig({ autoTriggerEnabled: e.target.checked })}
                  style={{ accentColor }}
                  className="mt-0.5 w-4 h-4 cursor-pointer"
                />
                <div className="min-w-0">
                  <div className={`text-xs font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                    Auto-trigger on game launch
                  </div>
                  <div className={`text-[11px] leading-snug mt-0.5 ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                    Runs your checklist automatically on game launch (RAM &amp; browser trim run only for opted-in non-FPS games with no anti-cheat).
                  </div>
                </div>
              </label>

              <label
                className={`flex items-start gap-3 rounded-xl border p-3 cursor-pointer transition-colors ${
                  isLight
                    ? 'bg-white/65 border-slate-900/10 hover:border-slate-900/20'
                    : 'bg-black/25 border-white/[0.08] hover:border-white/[0.16]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={state?.autoRestoreOnExit !== false}
                  onChange={(e) => handleToggleConfig({ autoRestoreOnExit: e.target.checked })}
                  style={{ accentColor }}
                  className="mt-0.5 w-4 h-4 cursor-pointer"
                />
                <div className="min-w-0">
                  <div className={`text-xs font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                    Auto-restore on game exit
                  </div>
                  <div className={`text-[11px] leading-snug mt-0.5 ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                    Reverts Gaming Ultra &amp; Focus Shield cleanly when your session ends.
                  </div>
                </div>
              </label>
            </div>

            {/* Taskbar Ride Transition HUD Toggle & Instant Preview Controls */}
            <div
              className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border p-3 transition-colors ${
                isLight
                  ? 'bg-white/65 border-slate-900/10 hover:border-slate-900/20'
                  : 'bg-black/25 border-white/[0.08] hover:border-white/[0.16]'
              }`}
            >
              <label className="flex items-start gap-3 cursor-pointer min-w-0 flex-1">
                <input
                  type="checkbox"
                  data-testid="ride-transition-toggle"
                  checked={state?.rideTransitionEnabled !== false}
                  onChange={(e) => handleToggleConfig({ rideTransitionEnabled: e.target.checked })}
                  style={{ accentColor }}
                  className="mt-0.5 w-4 h-4 cursor-pointer shrink-0"
                />
                <div className="min-w-0">
                  <div className={`text-xs font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                    Taskbar ride animation
                  </div>
                  <div className={`text-[11px] leading-snug mt-0.5 ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                    Runs silently above the taskbar when Auto-trigger or a Game Profile switches (bike on launch, horse on exit).
                  </div>
                </div>
              </label>

              <div className="flex items-center gap-2 shrink-0 pl-7 sm:pl-0">
                <button
                  type="button"
                  data-testid="ride-preview-launch-btn"
                  onClick={() => handlePreviewRide('launch')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isLight
                      ? 'bg-white border-slate-900/15 text-slate-800 hover:bg-slate-100'
                      : 'bg-white/[0.06] border-white/[0.12] text-slate-100 hover:bg-white/[0.12]'
                  }`}
                >
                  <Play className="w-3 h-3" />
                  Preview Launch
                </button>
                <button
                  type="button"
                  data-testid="ride-preview-exit-btn"
                  onClick={() => handlePreviewRide('exit')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isLight
                      ? 'bg-white border-slate-900/15 text-slate-800 hover:bg-slate-100'
                      : 'bg-white/[0.06] border-white/[0.12] text-slate-100 hover:bg-white/[0.12]'
                  }`}
                >
                  <RotateCcw className="w-3 h-3" />
                  Preview Exit
                </button>
                <button
                  type="button"
                  data-testid="ride-open-lab-btn"
                  onClick={() => setLabOpen(true)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isLight
                      ? 'bg-orange-500/12 border-orange-600/35 text-orange-800 hover:bg-orange-500/20'
                      : 'bg-orange-500/15 border-orange-400/40 text-orange-200 hover:bg-orange-500/25'
                  }`}
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  Test Lab
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Expandable Undo Summary Drawer */}
      {undoDrawerOpen && (
        <div
          data-testid="launchpad-undo-drawer"
          className={`rounded-2xl border p-4 sm:p-5 space-y-3 transition-all ${
            isLight
              ? 'bg-white/85 border-slate-900/15 shadow-sm'
              : 'bg-black/40 border-white/[0.12]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4" style={{ color: accentColor }} />
              <h4 className={`text-xs font-extrabold uppercase tracking-[0.12em] ${isLight ? 'text-slate-900' : 'text-white'}`}>
                Undo &amp; Rollback Summary
              </h4>
              {activeSession && (
                <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${badgeClasses('muted', isLight)}`}>
                  {activeSession.triggerSource === 'auto-game-launch' ? 'Auto Game Trigger' : 'Manual Pre-Flight'}
                </span>
              )}
            </div>
            {activeReversibleSteps.length > 0 && (
              <button
                type="button"
                onClick={handleRevertAll}
                disabled={isRevertingAll || isRunning}
                className="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold uppercase tracking-wider underline cursor-pointer disabled:opacity-50"
                style={{ color: accentColor }}
              >
                <RotateCcw className="w-3 h-3" />
                Revert All Active
              </button>
            )}
          </div>

          {!activeSession ? (
            <p className={`text-xs font-mono ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
              No active Launchpad session yet. Run &ldquo;Prepare Rig for Game&rdquo; to capture a rollback snapshot before launching.
            </p>
          ) : (
            <div className="space-y-2">
              <div className={`grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center`}>
                <div className={`rounded-xl border px-3 py-2 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/[0.03] border-white/[0.08]'}`}>
                  <div className="text-[10px] font-mono uppercase text-slate-400">RAM Saved</div>
                  <div className={`text-sm font-black font-mono tabular-nums ${isLight ? 'text-slate-900' : 'text-white'}`}>
                    {totalReclaimedMb > 0 ? `-${Math.round(totalReclaimedMb)} MB` : '0 MB'}
                  </div>
                </div>
                <div className={`rounded-xl border px-3 py-2 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/[0.03] border-white/[0.08]'}`}>
                  <div className="text-[10px] font-mono uppercase text-slate-400">Active Rollbacks</div>
                  <div className={`text-sm font-black font-mono tabular-nums ${isLight ? 'text-slate-900' : 'text-white'}`}>
                    {activeReversibleSteps.length}
                  </div>
                </div>
                <div className={`rounded-xl border px-3 py-2 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/[0.03] border-white/[0.08]'}`}>
                  <div className="text-[10px] font-mono uppercase text-slate-400">Restored</div>
                  <div className={`text-sm font-black font-mono tabular-nums ${isLight ? 'text-slate-900' : 'text-white'}`}>
                    {activeSession.revertedCount ?? 0}
                  </div>
                </div>
                <div className={`rounded-xl border px-3 py-2 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/[0.03] border-white/[0.08]'}`}>
                  <div className="text-[10px] font-mono uppercase text-slate-400">Safety Policy</div>
                  <div className={`text-xs font-extrabold font-mono uppercase mt-0.5 ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                    100% User-Mode
                  </div>
                </div>
              </div>

              <div className={`divide-y border rounded-xl overflow-hidden ${isLight ? 'divide-slate-200 border-slate-200' : 'divide-white/[0.06] border-white/[0.08]'}`}>
                {(activeSession.steps || [])
                  .filter((s) => s.reversible && (s.status === 'done' || s.status === 'reverted'))
                  .map((s) => (
                    <div
                      key={s.id}
                      className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 ${
                        isLight ? 'bg-white border-b border-slate-100 last:border-b-0' : 'bg-white/[0.02]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className={`text-xs font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          {s.title}
                        </div>
                        <div className={`text-[11px] font-mono ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                          {s.beforeLabel || 'Default'} → {s.reverted ? 'Restored' : (s.afterLabel || 'Active')}
                        </div>
                      </div>
                      {s.reverted ? (
                        <span className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded-lg border ${badgeClasses('warn', isLight)}`}>
                          RESTORED
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleRevertStep(s.id)}
                          disabled={busyStepId === s.id || isRunning}
                          data-testid={`launchpad-revert-${s.id}`}
                          className={`inline-flex items-center gap-1 text-[10.5px] font-mono font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg border cursor-pointer disabled:opacity-50 ${
                            isLight
                              ? 'border-slate-300 text-slate-800 hover:bg-slate-100'
                              : 'border-white/[0.16] text-slate-200 hover:bg-white/[0.1]'
                          }`}
                        >
                          {busyStepId === s.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3" />}
                          Revert
                        </button>
                      )}
                    </div>
                  ))}
                {(activeSession.steps || []).filter((s) => s.reversible && (s.status === 'done' || s.status === 'reverted')).length === 0 && (
                  <div className={`px-3.5 py-3 text-xs font-mono ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                    No system-wide reversible overrides were applied in this run.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Live Step Tracker with Per-Step Before/After Savings Badges */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <Zap className="w-3.5 h-3.5" style={{ color: accentColor }} />
            <h4 className={`text-xs font-extrabold uppercase tracking-[0.14em] ${isLight ? 'text-slate-900' : 'text-white'}`}>
              Live Pre-Flight Step Tracker ({displaySteps.length})
            </h4>
          </div>
          <span className={`text-[10.5px] font-mono px-2.5 py-0.5 rounded-lg border ${isLight ? 'bg-white/85 text-slate-700 font-semibold border-slate-900/12' : 'bg-black/60 text-slate-200 border-white/15 backdrop-blur-sm'}`}>
            Toggle individual steps before running
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {displaySteps.map((step, idx) => {
            const meta = STATUS_BADGE_MAP[step.status] || STATUS_BADGE_MAP.pending;
            const isLockedGuard = step.id === 'anti_cheat_guard';
            const isChecked = isLockedGuard || enabledSteps[step.id] !== false;
            const isStepRunning = step.status === 'running';
            const canRevert = step.reversible && step.status === 'done' && !step.reverted;

            return (
              <div
                key={step.id}
                data-testid={`launchpad-step-${step.id}`}
                data-status={step.status}
                className={`chrono-plate rounded-2xl p-4 relative overflow-hidden transition-all duration-300 ${
                  isStepRunning ? 'ring-1 ring-sky-400/60' : ''
                }`}
              >
                {isStepRunning && (
                  <div className="absolute inset-x-0 top-0 h-[2px] lp-step-sweep" style={{ background: accentColor }} />
                )}

                <div className="flex items-start gap-3">
                  <div className="mt-0.5 shrink-0">
                    <Icon3D name={step.icon || 'gaming'} size={30} active={step.status === 'done' || isStepRunning} />
                  </div>

                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className={`text-[10px] font-mono font-bold ${isLight ? 'text-slate-600' : 'text-slate-300'}`}>
                            0{idx + 1}
                          </span>
                          <h5 className={`text-[13px] font-extrabold tracking-tight truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            {step.title}
                          </h5>
                        </div>
                        <p className={`text-[11px] leading-snug mt-0.5 ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                          {step.detail || step.description}
                        </p>
                      </div>

                      <input
                        type="checkbox"
                        checked={isChecked}
                        disabled={isLockedGuard || isRunning}
                        onChange={() => handleToggleStep(step.id)}
                        aria-label={`Toggle ${step.title}`}
                        style={{ accentColor }}
                        className="mt-1 w-4 h-4 shrink-0 cursor-pointer disabled:opacity-50"
                      />
                    </div>

                    {/* Per-Step Status + Before/After Savings + Individual Revert */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`inline-flex items-center gap-1 text-[9.5px] font-mono font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${badgeClasses(meta.tone, isLight)}`}>
                          {step.status === 'running' && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                          {step.status === 'done' && <CheckCircle2 className="w-2.5 h-2.5" />}
                          {step.status === 'skipped' && <MinusCircle className="w-2.5 h-2.5" />}
                          {step.status === 'reverted' && <RotateCcw className="w-2.5 h-2.5" />}
                          {meta.label}
                        </span>

                        {(step.beforeLabel || step.afterLabel) && (
                          <span
                            className={`inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-full border tabular-nums ${
                              isLight
                                ? 'bg-slate-900/[0.04] border-slate-900/12 text-slate-700'
                                : 'bg-white/[0.04] border-white/[0.1] text-slate-300'
                            }`}
                          >
                            <span>{step.beforeLabel || '—'}</span>
                            <ArrowRight className="w-2.5 h-2.5 opacity-60" />
                            <span className="font-bold">{step.afterLabel || '—'}</span>
                          </span>
                        )}

                        {step.savedLabel && (
                          <span
                            className="text-[10px] font-mono font-extrabold px-2 py-0.5 rounded-full border tabular-nums"
                            style={{
                              borderColor: 'rgba(var(--th-accent-rgb), 0.4)',
                              color: step.status === 'skipped' ? (isLight ? '#475569' : '#94a3b8') : 'var(--accent-text)',
                              background: step.status === 'skipped' ? 'transparent' : 'rgba(var(--th-accent-rgb), 0.12)'
                            }}
                          >
                            {step.savedLabel}
                          </span>
                        )}
                      </div>

                      {canRevert && (
                        <button
                          type="button"
                          onClick={() => handleRevertStep(step.id)}
                          disabled={busyStepId === step.id || isRunning}
                          className={`inline-flex items-center gap-1 text-[10px] font-mono font-bold uppercase tracking-wider px-2 py-0.5 rounded-lg border cursor-pointer disabled:opacity-50 ${
                            isLight
                              ? 'border-amber-600/40 text-amber-800 hover:bg-amber-50'
                              : 'border-amber-400/40 text-amber-200 hover:bg-amber-500/15'
                          }`}
                        >
                          <RotateCcw className="w-2.5 h-2.5" />
                          Revert
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Collapsible Recent Launchpad Runs */}
      {Array.isArray(state?.history) && state.history.length > 0 && (
        <div className="chrono-plate rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            className="w-full flex items-center justify-between px-4 py-3 text-left cursor-pointer"
          >
            <span className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.12em]">
              <History className="w-3.5 h-3.5 text-[var(--accent-text)]" />
              Recent Launchpad Runs ({state.history.length})
            </span>
            {historyOpen ? <ChevronUp className="w-4 h-4 opacity-70" /> : <ChevronDown className="w-4 h-4 opacity-70" />}
          </button>
          {historyOpen && (
            <div className="divide-y divide-white/[0.06] border-t border-white/[0.08]">
              {state.history.slice(0, 6).map((h) => (
                <div key={h.sessionId} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[11px] font-mono">
                  <div className={isLight ? 'text-slate-700' : 'text-slate-300'}>
                    {new Date(h.startedAt).toLocaleString()} ·{' '}
                    <span className="uppercase">{h.triggerSource === 'auto-game-launch' ? 'Auto' : 'Manual'}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {h.totalReclaimedMb > 0 && (
                      <span className="font-bold text-[var(--accent-text)]">
                        -{Math.round(h.totalReclaimedMb)} MB
                      </span>
                    )}
                    <span className={`px-2 py-0.5 rounded-full border uppercase text-[9.5px] font-bold ${badgeClasses(h.status === 'restored' ? 'warn' : 'ok', isLight)}`}>
                      {h.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <RideAnimationLabModal
        isOpen={labOpen}
        onClose={() => setLabOpen(false)}
        isLight={isLight}
        accentColor={accentColor}
      />
    </div>
  );
}
