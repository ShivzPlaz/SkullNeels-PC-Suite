import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  COMPLETE_HOLD_MS,
  EXIT_TRANSITION_MS,
  MIN_RUNNING_DISPLAY_MS,
  SETTLE_DURATION_MS,
  resolveActionStageType
} from '../utils/actionStageRegistry.mjs';
import { useTheme } from '../context/ThemeContext';
import ActionStageLiteFallback from './ActionStageLiteFallback';

let cachedStage3DModule = null;
const loadStage3DModule = () => {
  if (!cachedStage3DModule) {
    cachedStage3DModule = import('./ActionStage3D');
  }
  return cachedStage3DModule;
};
const LazyActionStage3D = lazy(loadStage3DModule);

/**
 * 3-Phase Zero-Blank Action Stage Host:
 *  - Phase 1 (`running`): Shows immediately (Lite fallback cross-fades cleanly into 3D
 *    the instant WebGPU/WebGL2 Frame 0 is composited). Drives a smooth monotonic progress
 *    bar and guarantees at least MIN_RUNNING_DISPLAY_MS (1.8s) of real visible animation
 *    EVEN if the underlying action completes in 100ms.
 *  - Phase 2 (`settling`): Switches badge to `COMPLETE ×` ONLY after progress hits 100%,
 *    then holds visibly for COMPLETE_HOLD_MS (1.4s) so results are clearly readable.
 *  - Phase 3 (`exiting`): Smooth 240ms fade/scale transition back to `idle`.
 *  - Disposes the shared warm renderer immediately on `visualSleep` or `reduced_motion`.
 */
export default function ActionStageHost({
  active = false,
  actionType = 'clean',
  iconName = '',
  title = '',
  mode = '',
  items = [],
  progressPct = 0,
  speedMbps = 0,
  stage = 'running',
  outcomeCode = '',
  metricValue = null,
  metricUnit = '',
  metricLabel = '',
  metricDecimals = 0,
  statusLabel = '',
  compact = false,
  className = ''
}) {
  const { effectiveVisualMode, visualSleep } = useTheme();
  const [stagePhase, setStagePhase] = useState(active ? 'running' : 'idle');
  const [isExiting, setIsExiting] = useState(false);
  const [isStageRevealed, setIsStageRevealed] = useState(false);
  const [displayProgress, setDisplayProgress] = useState(active ? Math.max(6, Number(progressPct || 0)) : 0);

  const prevActiveRef = useRef(active);
  const activeRef = useRef(active);
  const displayProgressRef = useRef(active ? Math.max(6, Number(progressPct || 0)) : 0);
  const firstFrameAtRef = useRef(null);
  const pendingCompleteRef = useRef(false);
  const timersRef = useRef({ runHold: 0, completeHold: 0, exit: 0, safety: 0, rampRaf: 0 });

  activeRef.current = active;

  const clearAllTimers = useCallback(() => {
    const t = timersRef.current;
    if (t.runHold) { clearTimeout(t.runHold); t.runHold = 0; }
    if (t.completeHold) { clearTimeout(t.completeHold); t.completeHold = 0; }
    if (t.exit) { clearTimeout(t.exit); t.exit = 0; }
    if (t.safety) { clearTimeout(t.safety); t.safety = 0; }
    if (t.rampRaf) { cancelAnimationFrame(t.rampRaf); t.rampRaf = 0; }
  }, []);

  const beginExitToIdle = useCallback(() => {
    clearAllTimers();
    setIsExiting(true);
    timersRef.current.exit = setTimeout(() => {
      timersRef.current.exit = 0;
      setIsExiting(false);
      setIsStageRevealed(false);
      setStagePhase('idle');
      setDisplayProgress(0);
      firstFrameAtRef.current = null;
      pendingCompleteRef.current = false;
    }, EXIT_TRANSITION_MS);
  }, [clearAllTimers]);

  const enterCompletePhase = useCallback(() => {
    const t = timersRef.current;
    if (t.runHold) { clearTimeout(t.runHold); t.runHold = 0; }
    if (t.safety) { clearTimeout(t.safety); t.safety = 0; }
    if (t.rampRaf) { cancelAnimationFrame(t.rampRaf); t.rampRaf = 0; }
    pendingCompleteRef.current = false;
    setDisplayProgress(100);
    setStagePhase('settling');
    setIsExiting(false);
    const holdMs = Math.max(COMPLETE_HOLD_MS, SETTLE_DURATION_MS);
    t.completeHold = setTimeout(() => {
      t.completeHold = 0;
      beginExitToIdle();
    }, holdMs);
  }, [beginExitToIdle]);

  const scheduleCompleteAfterMinRun = useCallback(() => {
    const t = timersRef.current;
    if (t.runHold) { clearTimeout(t.runHold); t.runHold = 0; }
    if (t.safety) { clearTimeout(t.safety); t.safety = 0; }

    const startTs = firstFrameAtRef.current;
    if (!startTs) {
      // Wait for real Frame 0 presentation before counting down the running showcase
      pendingCompleteRef.current = true;
      t.safety = setTimeout(() => {
        t.safety = 0;
        if (pendingCompleteRef.current) {
          firstFrameAtRef.current = performance.now();
          t.runHold = setTimeout(enterCompletePhase, MIN_RUNNING_DISPLAY_MS);
        }
      }, 1500);
      return;
    }

    const elapsedVisible = Math.max(0, performance.now() - startTs);
    const remainingRunMs = Math.max(0, MIN_RUNNING_DISPLAY_MS - elapsedVisible);
    if (remainingRunMs <= 16) {
      enterCompletePhase();
    } else {
      pendingCompleteRef.current = true;
      t.runHold = setTimeout(enterCompletePhase, remainingRunMs);
    }
  }, [enterCompletePhase]);

  const handleFirstFrame = useCallback(() => {
    if (!firstFrameAtRef.current) {
      firstFrameAtRef.current = performance.now();
    }
    // Wait one rAF so the browser commits the collapsed 0fr/opacity-0 state before sliding open smoothly.
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        setIsStageRevealed(true);
      });
    } else {
      setIsStageRevealed(true);
    }
    if (pendingCompleteRef.current && !activeRef.current) {
      scheduleCompleteAfterMinRun();
    }
  }, [scheduleCompleteAfterMinRun]);

  const handleDismiss = useCallback(() => {
    beginExitToIdle();
  }, [beginExitToIdle]);

  // Prefetch the lazy 3D JS chunk on browser idle (allocates ZERO GPU/VRAM)
  // so clicking any action button never stalls on a Suspense download.
  useEffect(() => {
    if (visualSleep || effectiveVisualMode !== 'full_3d' || cachedStage3DModule) {
      return undefined;
    }
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(() => {
        loadStage3DModule().catch(() => {});
      }, { timeout: 2000 });
      return () => {
        try { window.cancelIdleCallback?.(id); } catch {}
      };
    }
    const tid = setTimeout(() => {
      loadStage3DModule().catch(() => {});
    }, 1200);
    return () => clearTimeout(tid);
  }, [visualSleep, effectiveVisualMode]);

  // Immediately tear down any warm GPU renderer on visualSleep or reduced_motion
  useEffect(() => {
    if (visualSleep || effectiveVisualMode === 'reduced_motion') {
      if (cachedStage3DModule) {
        cachedStage3DModule
          .then((mod) => mod?.disposeWarmStageRenderer?.())
          .catch(() => {});
      }
    }
  }, [visualSleep, effectiveVisualMode]);

  // Keep displayProgress monotonic and smoothly ramped up to 94% while in 'running' phase
  useEffect(() => {
    if (stagePhase !== 'running') return undefined;
    const timers = timersRef.current;
    const targetFromParent = Math.max(6, Math.min(98, Number(progressPct || 0)));
    const nextFloor = Math.max(displayProgressRef.current, targetFromParent);
    displayProgressRef.current = nextFloor;
    setDisplayProgress(nextFloor);

    const startVal = nextFloor;
    const rampCeiling = Math.max(94, targetFromParent);
    if (startVal >= rampCeiling - 0.1) return undefined;

    const startMs = performance.now();
    const tick = (now) => {
      if (stagePhase !== 'running') return;
      const elapsed = now - startMs;
      const eased = 1 - Math.exp(-elapsed / 1800);
      const syntheticPct = Math.min(rampCeiling, startVal + (rampCeiling - startVal) * eased);
      const monotonic = Math.max(displayProgressRef.current, syntheticPct);
      displayProgressRef.current = monotonic;
      setDisplayProgress(monotonic);
      if (monotonic < rampCeiling - 0.2) {
        timers.rampRaf = requestAnimationFrame(tick);
      }
    };
    timers.rampRaf = requestAnimationFrame(tick);
    return () => {
      if (timers.rampRaf) {
        cancelAnimationFrame(timers.rampRaf);
        timers.rampRaf = 0;
      }
    };
  }, [stagePhase, progressPct]);

  useEffect(() => {
    if (visualSleep || effectiveVisualMode === 'reduced_motion') {
      clearAllTimers();
      pendingCompleteRef.current = false;
      firstFrameAtRef.current = null;
      displayProgressRef.current = 0;
      setIsExiting(false);
      setIsStageRevealed(false);
      setStagePhase('idle');
      setDisplayProgress(0);
      prevActiveRef.current = active;
      return undefined;
    }

    if (active) {
      clearAllTimers();
      pendingCompleteRef.current = false;
      setIsExiting(false);
      if (!prevActiveRef.current) {
        firstFrameAtRef.current = effectiveVisualMode === 'lite' ? performance.now() : null;
        setIsStageRevealed(effectiveVisualMode === 'lite');
        const initialPct = Math.max(6, Math.min(90, Number(progressPct || 0)));
        displayProgressRef.current = initialPct;
        setDisplayProgress(initialPct);
      }
      setStagePhase('running');
    } else if (prevActiveRef.current && !active) {
      // Action finished: keep running animation visible until MIN_RUNNING_DISPLAY_MS elapses
      // (after Frame 0 is composited), THEN transition cleanly to COMPLETE at 100%.
      if (effectiveVisualMode === 'lite' && !firstFrameAtRef.current) {
        firstFrameAtRef.current = performance.now();
      }
      scheduleCompleteAfterMinRun();
    }

    prevActiveRef.current = active;
    return undefined;
  }, [active, visualSleep, effectiveVisualMode, progressPct, clearAllTimers, scheduleCompleteAfterMinRun]);

  useEffect(() => () => clearAllTimers(), [clearAllTimers]);

  if (visualSleep || effectiveVisualMode === 'reduced_motion' || stagePhase === 'idle') {
    return null;
  }

  const resolvedType = resolveActionStageType({ actionType, iconName, title, mode, items });
  const isVisible = effectiveVisualMode === 'lite' ? !isExiting : (isStageRevealed && !isExiting);
  // Keep the 3D container completely collapsed until Frame 0 is 100% loaded & rendered
  // so ONLY the single 3D animation slides open — NEVER a 2D fallback animation first.
  const wrapperClass = `grid will-change-[grid-template-rows,opacity,transform] transition-[grid-template-rows,opacity,transform] duration-[320ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
    isVisible
      ? 'grid-rows-[1fr] opacity-100 translate-y-0 scale-100'
      : 'grid-rows-[0fr] opacity-0 -translate-y-1 scale-[0.99]'
  }`;
  const effectivePct = stagePhase === 'settling' ? 100 : displayProgress;

  if (effectiveVisualMode === 'lite') {
    return (
      <div className={wrapperClass}>
        <div className="overflow-hidden min-h-0">
          <ActionStageLiteFallback
            actionType={resolvedType}
            phase={stagePhase}
            progressPct={effectivePct}
            metricValue={metricValue}
            metricUnit={metricUnit}
            metricLabel={metricLabel}
            metricDecimals={metricDecimals}
            statusLabel={statusLabel}
            compact={compact}
            className={className}
            onDismiss={stagePhase === 'settling' ? handleDismiss : null}
          />
        </div>
      </div>
    );
  }

  return (
    <div className={wrapperClass}>
      <div className="overflow-hidden min-h-0">
        <Suspense fallback={null}>
          <LazyActionStage3D
            actionType={resolvedType}
            phase={stagePhase}
            progressPct={effectivePct}
            speedMbps={speedMbps}
            stage={stage}
            outcomeCode={outcomeCode}
            metricValue={metricValue}
            metricUnit={metricUnit}
            metricLabel={metricLabel}
            metricDecimals={metricDecimals}
            statusLabel={statusLabel}
            compact={compact}
            className={className}
            onFirstFrame={handleFirstFrame}
            onDismiss={stagePhase === 'settling' ? handleDismiss : null}
          />
        </Suspense>
      </div>
    </div>
  );
}
