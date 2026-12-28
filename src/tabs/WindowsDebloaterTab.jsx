import { useState, useEffect } from 'react';
import { 
  Zap, 
  CheckCircle2, 
  RefreshCw, 
  Loader2, 
  RotateCcw,
  BatteryWarning,
  CheckSquare,
  Square
} from 'lucide-react';
import SafetyCheckpointModal from '../components/SafetyCheckpointModal';
import Icon3D from '../components/Icon3D';
import SafetyTierBadge from '../components/SafetyTierBadge';
import StickyActionBar from '../components/StickyActionBar';
import OptimizerInfoTooltip from '../components/optimizer/OptimizerInfoTooltip';
import { useActionModal } from '../context/ActionModalContext';
import { useSafetyAndRig, isLaptopRig } from '../hooks/useSafetyAndRig';
import { getTabCache, patchTabCache } from '../utils/tabDataCache';

export default function WindowsDebloaterTab({ onLog, isAdmin, embedded = false }) {
  const { runActionModal, showToast, hasLastReport, reopenLastReport } = useActionModal();
  const { safetyMetadata, rigProfile, refreshRigProfile, resolveSafety } = useSafetyAndRig();
  const [selectedDebloatIds, setSelectedDebloatIds] = useState(() => new Set());
  const isLaptop = isLaptopRig(rigProfile);
  const [debloaters, setDebloaters] = useState(() => getTabCache('debloaters')?.debloaters || []);
  const [isLoading, setIsLoading] = useState(false);
  const [tweakInProgress, setTweakInProgress] = useState(null);

  // Safety Checkpoint Modal State
  const [isCheckpointModalOpen, setIsCheckpointModalOpen] = useState(false);
  const [isCreatingCheckpoint, setIsCreatingCheckpoint] = useState(false);
  const [pendingTweakAction, setPendingTweakAction] = useState(null);

  useEffect(() => {
    loadDebloaters(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadDebloaters = async (force = true) => {
    const cached = getTabCache('debloaters');
    if (force || !cached?.debloaters?.length) setIsLoading(true);
    try {
      if (window.electronAPI) {
        const pTweaks = Promise.resolve(window.electronAPI.getDebloaterTweaks?.()).then((tweaks) => {
          const safeList = Array.isArray(tweaks) ? tweaks.filter(Boolean) : [];
          setDebloaters(safeList);
          patchTabCache('debloaters', { debloaters: safeList });
        }).catch(() => {});

        const pRig = force ? refreshRigProfile() : Promise.resolve();

        await Promise.all([pTweaks, pRig]);
      }
    } catch (e) {
      console.error('Error loading debloaters:', e);
    } finally {
      setIsLoading(false);
    }
  };

  const handleApplyDebloater = (tweak) => {
    setPendingTweakAction({
      type: 'single',
      enable: true,
      tweak,
      title: tweak.name,
      desc: `Applying Windows speed optimization: "${tweak.name}" (${tweak.reclaimImpact}).`
    });
    setIsCheckpointModalOpen(true);
  };

  const handleRevertDebloater = (tweak) => {
    runDebloaterSequence([tweak], false);
  };

  const handleDebloatAllSafe = () => {
    const unappliedSafe = debloaters.filter(
      (d) => !d.isApplied && resolveTweakSafety(d).tier === 'safe_recommended'
    );
    if (unappliedSafe.length === 0) {
      showToast?.({
        title: 'No Safe-Recommended Tweaks Pending',
        statusLabel: 'UP TO DATE',
        type: 'info',
        message: 'All safe-recommended debloater tweaks are already applied. Caution/advanced tweaks must be selected individually.'
      });
      return;
    }

    setPendingTweakAction({
      type: 'batch',
      enable: true,
      tweaks: unappliedSafe,
      title: 'Apply All Safe-Recommended Windows Debloaters',
      desc: `Optimizing ${unappliedSafe.length} safe-recommended Windows settings. Caution/advanced tweaks are excluded and must be applied individually.`
    });
    setIsCheckpointModalOpen(true);
  };

  const handleRevertAll = () => {
    const applied = debloaters.filter(d => d.isApplied);
    const targets = applied.length > 0 ? applied : debloaters;
    if (targets.length === 0) return;

    setPendingTweakAction({
      type: 'batch',
      enable: false,
      tweaks: targets,
      title: 'Revert All Debloater Changes to Windows Defaults',
      desc: `Restoring ${targets.length} Windows service, privacy, power, and UI settings back to factory Windows defaults.`
    });
    setIsCheckpointModalOpen(true);
  };

  const runDebloaterSequence = async (tweaks, enable = true) => {
    if (!Array.isArray(tweaks) || tweaks.length === 0) return;
    const isBatch = tweaks.length > 1;
    const verb = enable ? 'Applying' : 'Reverting';

    if (!isBatch) {
      const tweak = tweaks[0];
      setTweakInProgress(tweak.id);
      onLog?.({
        title: `${verb} Debloater: ${tweak.name}`,
        type: 'info',
        message: `${enable ? 'Optimizing' : 'Restoring to default'}: ${tweak.description}`
      });

      try {
        const res = await window.electronAPI?.setDebloaterTweak?.(tweak.id, enable);
        if (res?.success) {
          const msg = enable
            ? `Optimization verified active (${tweak.reclaimImpact}).`
            : `Restored Windows default settings for "${tweak.name}".`;
          onLog?.({
            title: `Debloater ${enable ? 'Applied' : 'Reverted'}: ${tweak.name}`,
            type: 'success',
            message: `Successfully updated ${tweak.name}. Impact: ${tweak.reclaimImpact}.`
          });
          showToast({
            title: `${tweak.name} ${enable ? 'Applied' : 'Reverted'}`,
            statusLabel: enable ? 'APPLIED' : 'REVERTED',
            type: enable ? 'success' : 'info',
            message: msg
          });
        } else {
          const errMsg = res?.error || 'Requires Administrator privileges to modify Windows system policies or services.';
          onLog?.({ title: 'Debloater Action Failed', type: 'error', message: errMsg });
          showToast({
            title: `${tweak.name} Failed`,
            statusLabel: 'FAILED',
            type: 'error',
            message: errMsg,
            requiresAdmin: true
          });
        }
        const updated = await window.electronAPI?.getDebloaterTweaks?.();
        if (Array.isArray(updated)) setDebloaters(updated);
      } catch (e) {
        onLog?.({ title: 'Debloater Error', type: 'error', message: e.message });
        showToast({
          title: 'Debloater Error',
          statusLabel: 'ERROR',
          type: 'error',
          message: e.message || `Failed to update ${tweak.name}.`,
          requiresAdmin: !isAdmin
        });
      } finally {
        setTweakInProgress(null);
      }
      return;
    }

    await runActionModal({
      title: isBatch
        ? `Windows Debloater Batch — ${enable ? 'Apply Optimizations' : 'Revert to Defaults'}`
        : `${verb}: ${tweaks[0].name}`,
      subtitle: `${tweaks.length} Windows kernel & performance tweak(s)`,
      iconName: 'debloaters',
      mode: 'actions',
      steps: tweaks.map(t => ({
        id: t.id,
        name: t.name,
        detailBadge: t.reclaimImpact,
        pendingMessage: `Queued to ${enable ? 'apply' : 'revert'}: ${t.name}`
      })),
      executor: async ({ startStep, finishStep, setNote, signal }) => {
        for (let i = 0; i < tweaks.length; i++) {
          if (signal?.aborted) break;
          const tweak = tweaks[i];
          setTweakInProgress(tweak.id);
          startStep(i, `${verb} (${i + 1}/${tweaks.length}): ${tweak.name}...`);
          onLog?.({
            title: `${verb} Debloater: ${tweak.name}`,
            type: 'info',
            message: `${enable ? 'Optimizing' : 'Restoring to default'}: ${tweak.description}`
          });

          try {
            const res = await window.electronAPI?.setDebloaterTweak?.(tweak.id, enable);
            if (res?.success) {
              const msg = enable
                ? `Optimization verified active (${tweak.reclaimImpact}).`
                : `Restored Windows default settings for "${tweak.name}".`;
              finishStep(i, {
                category: 'debloater',
                name: tweak.name,
                success: true,
                reverted: !enable,
                detailBadge: tweak.reclaimImpact,
                message: msg
              });
              onLog?.({
                title: `Debloater ${enable ? 'Applied' : 'Reverted'}: ${tweak.name}`,
                type: 'success',
                message: `Successfully updated ${tweak.name}. Impact: ${tweak.reclaimImpact}.`
              });
            } else {
              const errMsg = res?.error || 'Requires Administrator privileges to modify Windows system policies or services.';
              finishStep(i, {
                category: 'debloater',
                name: tweak.name,
                success: false,
                error: errMsg,
                requiresAdmin: true,
                detailBadge: tweak.reclaimImpact
              });
              onLog?.({ title: 'Debloater Action Failed', type: 'error', message: errMsg });
            }
          } catch (e) {
            finishStep(i, {
              category: 'debloater',
              name: tweak.name,
              success: false,
              error: e.message,
              requiresAdmin: !isAdmin,
              detailBadge: tweak.reclaimImpact
            });
            onLog?.({ title: 'Debloater Error', type: 'error', message: e.message });
          } finally {
            setTweakInProgress(null);
          }
        }
        setNote('Refreshing verified Windows tweak telemetry...');
        const updated = await window.electronAPI?.getDebloaterTweaks?.();
        if (Array.isArray(updated)) setDebloaters(updated);
      }
    });
  };

  const handleProceedWithCheckpoint = async () => {
    if (!pendingTweakAction) return;
    const action = pendingTweakAction;
    setIsCreatingCheckpoint(true);

    onLog?.({
      title: 'Creating Safety Checkpoint',
      type: 'info',
      message: `Creating Windows Restore Point before ${action.title}...`
    });

    try {
      const res = await window.electronAPI?.createRestorePoint?.(action.desc || 'Pre-Debloat Checkpoint');
      if (res?.success) {
        onLog?.({
          title: 'Safety Checkpoint Created',
          type: 'success',
          message: `Restore Point created successfully: "${action.desc}"`
        });
      }
      await window.electronAPI?.recordActionCheckpoint?.({
        actionName: action.title,
        actionCategory: 'Windows Debloaters',
        actionDescription: action.desc,
        checkpointCreated: Boolean(res?.success),
        checkpointDescription: res?.success ? (action.desc || 'Pre-Debloat Checkpoint') : null,
        status: res?.success ? 'Checkpoint Created' : 'Proceeded (Restore Failed)'
      });
    } catch (e) {
      console.warn(e);
    } finally {
      setIsCreatingCheckpoint(false);
      setIsCheckpointModalOpen(false);
    }

    if (action.type === 'single') {
      await runDebloaterSequence([action.tweak], action.enable !== false);
    } else if (action.type === 'batch' || action.type === 'all') {
      await runDebloaterSequence(action.tweaks, action.enable !== false);
    }
    setPendingTweakAction(null);
  };

  const handleProceedWithoutCheckpoint = async () => {
    if (!pendingTweakAction) return;
    const action = pendingTweakAction;
    setIsCheckpointModalOpen(false);

    try {
      await window.electronAPI?.recordActionCheckpoint?.({
        actionName: action.title,
        actionCategory: 'Windows Debloaters',
        actionDescription: action.desc,
        checkpointCreated: false,
        checkpointDescription: null,
        status: 'Direct Proceed'
      });
    } catch {}

    if (action.type === 'single') {
      await runDebloaterSequence([action.tweak], action.enable !== false);
    } else if (action.type === 'batch' || action.type === 'all') {
      await runDebloaterSequence(action.tweaks, action.enable !== false);
    }
    setPendingTweakAction(null);
  };

  const resolveTweakSafety = (tweak) => {
    const entries = safetyMetadata?.entries || {};
    const key =
      tweak?.safety?.id ||
      (entries[`debloat_${tweak.id}`] ? `debloat_${tweak.id}` : null) ||
      (tweak.id === 'delivery_optimization' && !entries[tweak.id]?.category?.includes?.('Debloat')
        ? 'delivery_optimization_tweak'
        : tweak.id);
    return resolveSafety(key, tweak);
  };

  const activeCount = debloaters.filter(d => d.isApplied).length;

  return (
    <div className="w-full max-w-[104rem] mx-auto space-y-5 lg:space-y-6 font-sans">
      
      {/* Header Bar */}
      <div className={`flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${embedded ? 'pb-2' : 'border-b border-white/[0.08] pb-4'}`}>
        <div>
          <div className="flex items-center space-x-3">
            {!embedded && <Icon3D name="debloaters" size={34} active />}
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className={`${embedded ? 'text-sm' : 'text-base'} font-extrabold text-white tracking-wider uppercase font-sans`}>
                  Windows OS Debloater &amp; Privacy Tweaks
                </h2>
                <span className="chrono-badge bg-[rgba(var(--th-accent-rgb),0.15)] text-[var(--accent-text)] border border-[rgba(var(--th-accent-rgb),0.4)] font-mono rounded-full">
                  {activeCount} / {debloaters.length} OPTIMIZED
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Reversible Windows privacy, telemetry, indexing, and UI responsiveness tweaks with optional restore checkpoints. Gaming Ultra Mode lives in Gaming Hub.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {hasLastReport && (
            <button
              type="button"
              onClick={reopenLastReport}
              className="px-3 py-1.5 rounded-xl chrono-btn-subtle text-[11px] font-mono font-bold text-slate-300 hover:text-white transition cursor-pointer whitespace-nowrap"
            >
              LAST REPORT
            </button>
          )}
          <button
            onClick={() => loadDebloaters(true)}
            disabled={isLoading}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl chrono-btn-subtle text-xs font-mono font-bold text-slate-300 transition cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-[var(--accent-text)]' : ''}`} />
            <span>SCAN TWEAKS</span>
          </button>

          <button
            onClick={handleRevertAll}
            disabled={activeCount === 0 || Boolean(tweakInProgress)}
            className={`flex items-center space-x-2 px-3.5 py-2 rounded-xl text-xs font-mono font-bold uppercase tracking-wider transition whitespace-nowrap ${
              activeCount === 0 || Boolean(tweakInProgress)
                ? 'chrono-well border border-white/[0.06] text-slate-500 cursor-not-allowed'
                : 'chrono-btn-subtle border-amber-500/50 text-amber-300 hover:bg-amber-500 hover:text-black cursor-pointer'
            }`}
            title="Restore all applied debloaters back to Windows default settings"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>REVERT ALL ({activeCount})</span>
          </button>

          <button
            onClick={handleDebloatAllSafe}
            disabled={debloaters.every(d => d.isApplied) || Boolean(tweakInProgress)}
            className={`flex items-center space-x-2 px-4 py-2 rounded-xl text-xs font-mono font-bold uppercase tracking-wider transition whitespace-nowrap ${
              debloaters.every(d => d.isApplied) || Boolean(tweakInProgress)
                ? 'chrono-well border border-white/[0.06] text-slate-500 cursor-not-allowed'
                : 'chrono-btn cursor-pointer'
            }`}
          >
            <Zap className="w-3.5 h-3.5 fill-current" />
            <span>{debloaters.every(d => d.isApplied) ? 'ALL TWEAKS ACTIVE' : 'APPLY ALL OPTIMIZATIONS'}</span>
          </button>
        </div>
      </div>

      {/* Performance & Speed Acceleration Tweaks (Gaming Ultra Mode lives in Gaming Hub) */}

      {/* 2. Debloaters Performance Grid */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-mono font-bold text-slate-500 uppercase tracking-widest">
            PERFORMANCE & SPEED ACCELERATION TWEAKS ({debloaters.length})
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4">
          {debloaters.map(tweak => {
            const isBusy = tweakInProgress === tweak.id;
            const tweakSafety = resolveTweakSafety(tweak);
            const isLaptopHibernationWarning = tweak.id === 'hibernation' && isLaptop;

            return (
              <div
                key={tweak.id}
                data-search-target={tweak.id === 'hibernation' ? 'debloater-hibernation' : undefined}
                className={`chrono-list-row p-4 rounded-2xl border transition-all flex flex-col justify-between space-y-3.5 ${
                  tweak.isApplied
                    ? 'chrono-plate border-emerald-500/50 shadow-[0_0_15px_rgba(16,185,129,0.12)]'
                    : isLaptopHibernationWarning
                    ? 'chrono-well border-amber-500/50'
                    : selectedDebloatIds.has(tweak.id)
                    ? 'chrono-well border-[rgba(var(--th-accent-rgb),0.6)]'
                    : 'chrono-well border-white/[0.08]'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <button
                        type="button"
                        disabled={tweak.isApplied}
                        onClick={() => setSelectedDebloatIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(tweak.id)) next.delete(tweak.id);
                          else next.add(tweak.id);
                          return next;
                        })}
                        aria-label={`Select ${tweak.name}`}
                        className={`mt-0.5 shrink-0 ${tweak.isApplied ? 'opacity-30 cursor-not-allowed' : 'cursor-pointer text-[var(--accent-text)]'}`}
                      >
                        {selectedDebloatIds.has(tweak.id) ? <CheckSquare className="w-4 h-4 text-[var(--accent-text)]" /> : <Square className="w-4 h-4 text-slate-600" />}
                      </button>
                      <span className="text-xs font-bold text-white leading-tight block">
                        {tweak.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <OptimizerInfoTooltip
                        title={tweak.name}
                        safetyTier={isLaptopHibernationWarning ? 'caution' : (tweakSafety?.tier || 'safe_recommended')}
                        recommendation={
                          isLaptopHibernationWarning
                            ? 'Caution on laptops: disabling hibernation removes Fast Startup and critical-battery auto-hibernate. Best reserved for AC desktops.'
                            : (tweakSafety?.plainSummary || `Safe, reversible ${tweak.category || 'Windows'} tweak. Click REVERT CHANGES anytime to restore Windows default behavior.`)
                        }
                        osImpact={`${tweak.reclaimImpact || 'Reduces background OS overhead'}. ${tweak.description || ''}`}
                        subsystem={tweakSafety?.nativeMethod || `Windows Policy / Registry (${tweak.category || 'System'})`}
                      />
                      <span className="text-[9px] font-mono font-bold text-slate-400 bg-black/60 px-2 py-0.5 rounded border border-white/10 shrink-0">
                        {tweak.category}
                      </span>
                    </div>
                  </div>

                  <p className="text-[11px] text-slate-400 leading-relaxed font-sans">
                    {tweak.description}
                  </p>

                  <div className="flex items-center space-x-2 pt-0.5 font-mono text-[10px]">
                    <span className="text-slate-500 font-bold uppercase">
                      {tweak.id === 'hibernation' ? 'hiberfil.sys:' : 'Impact:'}
                    </span>
                    <span className="text-[var(--accent-text)] bg-[rgba(var(--th-accent-rgb),0.1)] px-2 py-0.5 rounded border border-[rgba(var(--th-accent-rgb),0.3)] font-bold">
                      {tweak.reclaimImpact}
                    </span>
                  </div>

                  {isLaptopHibernationWarning && (
                    <div className="safety-chip flex items-start gap-1.5 px-2.5 py-1.5 rounded-lg border font-sans text-[10.5px] font-semibold" data-chip-tone="warning">
                      <BatteryWarning className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        Laptop Warning: Disabling hibernation disables Windows Fast Startup and prevents hibernate-on-critical-battery protection.
                      </span>
                    </div>
                  )}

                  <SafetyTierBadge
                    compact
                    safety={tweakSafety}
                    onLog={onLog}
                    showToast={showToast}
                  />
                </div>

                <div className="pt-2.5 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center space-x-1.5 font-mono text-[11px]">
                    {tweak.isApplied ? (
                      <span className="text-emerald-400 font-bold flex items-center space-x-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                        <span>DEBLOATED</span>
                      </span>
                    ) : (
                      <span className="text-slate-500 italic">Windows Default (Active)</span>
                    )}
                  </div>

                  <div className="flex items-center space-x-2">
                    <button
                      type="button"
                      onClick={() => handleRevertDebloater(tweak)}
                      disabled={isBusy}
                      title={tweak.isApplied ? `Revert "${tweak.name}" back to Windows Default` : `Restore Windows Default settings for "${tweak.name}"`}
                      className={`px-3 py-1.5 rounded-xl text-xs font-mono font-bold transition flex items-center space-x-1.5 cursor-pointer ${
                        tweak.isApplied
                          ? 'bg-amber-950/75 hover:bg-amber-500 border border-amber-500/60 text-amber-300 hover:text-black shadow-[0_0_12px_rgba(245,158,11,0.2)]'
                          : 'chrono-btn-subtle text-slate-400 hover:text-white border-white/10'
                      }`}
                    >
                      {isBusy && tweak.isApplied ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" />
                      )}
                      <span>REVERT CHANGES</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleApplyDebloater(tweak)}
                      disabled={isBusy || tweak.isApplied}
                      className={`px-3 py-1.5 rounded-xl text-xs font-mono font-bold transition flex items-center space-x-1.5 ${
                        tweak.isApplied
                          ? 'bg-emerald-950/75 border border-emerald-500/50 text-emerald-300 cursor-default'
                          : 'chrono-btn cursor-pointer'
                      }`}
                    >
                      {isBusy && !tweak.isApplied ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : tweak.isApplied ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                          <span>APPLIED</span>
                        </>
                      ) : (
                        <>
                          <Zap className="w-3.5 h-3.5" />
                          <span>APPLY DEBLOAT</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <StickyActionBar
        selectedCount={selectedDebloatIds.size}
        totalCount={debloaters.length}
        selectionLabel="tweaks selected"
        onSafeRecommended={() => {
          const safeIds = new Set(
            debloaters
              .filter((t) => !t.isApplied && resolveTweakSafety(t).tier === 'safe_recommended')
              .map((t) => t.id)
          );
          setSelectedDebloatIds(safeIds);
        }}
        onSelectAll={() => setSelectedDebloatIds(new Set(debloaters.filter((t) => !t.isApplied).map((t) => t.id)))}
        onClear={() => setSelectedDebloatIds(new Set())}
        primaryAction={{
          label: tweakInProgress ? 'APPLYING...' : 'APPLY SELECTED',
          onClick: () => {
            const selectedTargets = debloaters.filter((t) => selectedDebloatIds.has(t.id) && !t.isApplied);
            if (selectedTargets.length === 0) return;
            setPendingTweakAction({
              type: 'batch',
              enable: true,
              tweaks: selectedTargets,
              title: `Apply ${selectedTargets.length} Selected Debloater Tweaks`,
              desc: `Applying ${selectedTargets.length} selected Windows debloater tweak(s).`
            });
            setIsCheckpointModalOpen(true);
            setSelectedDebloatIds(new Set());
          },
          disabled: Boolean(tweakInProgress) || selectedDebloatIds.size === 0,
          icon: <Zap className="w-3.5 h-3.5" />
        }}
      />

      {/* Safety Checkpoint Modal */}
      {isCheckpointModalOpen && (
        <SafetyCheckpointModal
          isOpen={isCheckpointModalOpen}
          actionName={pendingTweakAction?.title || 'Windows Debloater Optimization'}
          actionDescription={pendingTweakAction?.desc || 'Applying Windows registry and system debloating optimizations.'}
          onConfirmWithCheckpoint={handleProceedWithCheckpoint}
          onProceedWithout={handleProceedWithoutCheckpoint}
          isCreating={isCreatingCheckpoint}
          onCancel={() => {
            setIsCheckpointModalOpen(false);
            setPendingTweakAction(null);
          }}
        />
      )}

    </div>
  );
}
