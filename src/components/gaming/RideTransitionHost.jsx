import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import hellcycleUrl from '../../assets/images/slade_ref_hellcycle_ltr_1798544842169.jpg';
import horseMidstanceUrl from '../../assets/images/slade_horse_pose_midstance_1798544973266.jpg';
import horseGatheredUrl from '../../assets/images/slade_horse_pose_gathered_1798544975418.jpg';
import horseExtendedUrl from '../../assets/images/slade_horse_pose_extended_1798544976146.jpg';

const RiderTaskbarOverlay = lazy(() => import('./RiderTaskbarOverlay'));

// Pre-warm image decoding on idle so the first launch/exit trigger never stalls!
function warmRideImages() {
  for (const url of [hellcycleUrl, horseMidstanceUrl, horseGatheredUrl, horseExtendedUrl]) {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
  }
}

/**
 * Mounts RiderTaskbarOverlay only when actively playing.
 * - standalone={true}: Electron dedicated transparent taskbar BrowserWindow (?rideOverlay=1).
 * - standalone={false}: Browser Preview Mode listener mounted once at App root.
 *
 * Uses a mutable `liveStateRef` for frame-by-frame progress updates so zero React
 * re-renders occur mid-ride (eliminates 60Hz reconciliation stutter!).
 */
export default function RideTransitionHost({ standalone = false }) {
  const [ride, setRide] = useState(null);
  const liveStateRef = useRef({ mode: 'launch', phase: 'active', progress: 0, runSeq: 0 });
  const timersRef = useRef([]);

  const clearTimers = () => {
    for (const id of timersRef.current) clearTimeout(id);
    timersRef.current = [];
  };

  useEffect(() => {
    // Warm image decode on idle (never blocks initial app boot)
    let idleId = 0;
    if (typeof window !== 'undefined') {
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(warmRideImages, { timeout: 2200 });
      } else {
        idleId = window.setTimeout(warmRideImages, 1500);
      }
    }
    return () => {
      if (typeof window !== 'undefined' && idleId) {
        if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idleId);
        else clearTimeout(idleId);
      }
    };
  }, []);

  useEffect(() => {
    if (standalone) {
      const html = document.documentElement;
      const body = document.body;
      html.style.background = 'transparent';
      body.style.background = 'transparent';
      body.style.overflow = 'hidden';
      body.style.margin = '0';

      let disposed = false;
      const applyPayload = (payload) => {
        if (disposed || !payload || !payload.mode) return;
        const mode = payload.mode === 'exit' ? 'exit' : 'launch';
        const phase = payload.phase === 'complete' ? 'complete' : 'active';
        const runSeq = Number(payload.runSeq) || Date.now();
        const progress = Number.isFinite(Number(payload.progress)) && payload.progress !== null
          ? Math.max(0, Math.min(1, Number(payload.progress)))
          : null;

        const prev = liveStateRef.current;
        const sameRun = prev && prev.mode === mode && prev.runSeq === runSeq;
        // Reject stale backward progress (e.g. delayed getPendingRideTransition resolving after newer push)
        if (sameRun && prev.phase === 'complete' && phase !== 'complete') return;
        const nextProgress = progress !== null
          ? (sameRun && phase === 'active' && prev.progress !== null ? Math.max(prev.progress, progress) : progress)
          : (sameRun ? prev.progress : (phase === 'complete' ? 1 : null));
        liveStateRef.current = {
          mode,
          phase,
          runSeq,
          progress: nextProgress
        };

        // Only trigger React state when starting a new run or transitioning to 'complete'
        setRide((cur) => {
          if (cur && cur.mode === mode && cur.runSeq === runSeq && cur.phase === phase) {
            return cur;
          }
          if (phase === 'complete' && cur && cur.mode === mode) {
            return { ...cur, phase: 'complete', progress: 1 };
          }
          return { mode, phase, runSeq, progress };
        });
      };

      const unsub = window.electronAPI?.onRideTransition?.(applyPayload);
      // Pull any payload already queued before React mounted (eliminates did-finish-load race)
      window.electronAPI?.getPendingRideTransition?.().then(applyPayload).catch(() => {});

      return () => {
        disposed = true;
        clearTimers();
        try { unsub?.(); } catch {}
      };
    }

    // Browser Preview Mode: zero-React-rerender continuous 60fps progress curve!
    let rafId = 0;
    const onPreview = (evt) => {
      const detail = evt?.detail || {};
      const mode = detail.mode === 'exit' ? 'exit' : 'launch';
      const runSeq = Date.now();
      clearTimers();
      if (rafId) cancelAnimationFrame(rafId);

      liveStateRef.current = { mode, phase: 'active', runSeq, progress: 0 };
      setRide({ mode, phase: 'active', runSeq, progress: 0 });

      const activeMs = 2350;
      const tStart = performance.now();
      const step = (now) => {
        const elapsed = now - tStart;
        const u = Math.min(1, elapsed / activeMs);
        // Smooth ease-in-out glide up to 0.94, then hand off cleanly to 'complete'
        const eased = u < 0.5
          ? 2 * u * u
          : 1 - Math.pow(-2 * u + 2, 2) / 2;
        if (u < 1) {
          liveStateRef.current.progress = eased * 0.94;
          rafId = requestAnimationFrame(step);
        } else {
          rafId = 0;
          liveStateRef.current.phase = 'complete';
          liveStateRef.current.progress = 1;
          setRide((prev) => (prev && prev.runSeq === runSeq ? { ...prev, phase: 'complete', progress: 1 } : prev));
        }
      };
      rafId = requestAnimationFrame(step);
    };

    window.addEventListener('sn:ride-preview', onPreview);
    return () => {
      clearTimers();
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('sn:ride-preview', onPreview);
    };
  }, [standalone]);

  const handleComplete = useCallback(() => {
    clearTimers();
    setRide(null);
    if (standalone) {
      window.electronAPI?.notifyRideFinished?.().catch?.(() => {});
    }
  }, [standalone]);

  if (!ride) return null;

  return (
    <Suspense fallback={null}>
      <RiderTaskbarOverlay
        mode={ride.mode}
        phase={ride.phase}
        runSeq={ride.runSeq}
        progress={ride.progress}
        liveStateRef={liveStateRef}
        onComplete={handleComplete}
      />
    </Suspense>
  );
}
