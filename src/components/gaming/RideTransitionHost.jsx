import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';

const RiderTaskbarOverlay = lazy(() => import('./RiderTaskbarOverlay'));

/**
 * Mounts RiderTaskbarOverlay only when actively playing.
 * - standalone={true}: Electron dedicated transparent taskbar BrowserWindow (?rideOverlay=1).
 * - standalone={false}: Browser Preview Mode listener mounted once at App root.
 */
export default function RideTransitionHost({ standalone = false }) {
  const [ride, setRide] = useState(null);
  const timersRef = useRef([]);

  const clearTimers = () => {
    for (const id of timersRef.current) clearTimeout(id);
    timersRef.current = [];
  };

  useEffect(() => {
    if (standalone) {
      const html = document.documentElement;
      const body = document.body;
      html.style.background = 'transparent';
      body.style.background = 'transparent';
      body.style.overflow = 'hidden';
      body.style.margin = '0';

      const unsub = window.electronAPI?.onRideTransition?.((payload) => {
        if (!payload || !payload.mode) return;
        const mode = payload.mode === 'exit' ? 'exit' : 'launch';
        const phase = payload.phase === 'complete' ? 'complete' : 'active';
        const runSeq = Number(payload.runSeq) || Date.now();
        const progress = Number.isFinite(Number(payload.progress)) && payload.progress !== null
          ? Math.max(0, Math.min(1, Number(payload.progress)))
          : null;
        setRide((prev) => {
          if (prev && prev.mode === mode && prev.runSeq === runSeq) {
            return {
              ...prev,
              phase,
              progress: progress !== null ? progress : prev.progress
            };
          }
          if (phase === 'complete' && prev && prev.mode === mode) {
            return { ...prev, phase: 'complete', progress: 1 };
          }
          return { mode, phase, runSeq, progress };
        });
      });

      return () => {
        clearTimers();
        try { unsub?.(); } catch {}
      };
    }

    // Browser Preview Mode: simulate real stepped apply/revert progress (0% -> 100%)
    const onPreview = (evt) => {
      const detail = evt?.detail || {};
      const mode = detail.mode === 'exit' ? 'exit' : 'launch';
      const runSeq = Date.now();
      clearTimers();
      setRide({ mode, phase: 'active', runSeq, progress: 0 });

      const steps = [
        { delayMs: 360, progress: 0.22 },
        { delayMs: 820, progress: 0.46 },
        { delayMs: 1320, progress: 0.72 },
        { delayMs: 1840, progress: 0.92 }
      ];
      for (const s of steps) {
        const id = setTimeout(() => {
          setRide((prev) => (prev && prev.runSeq === runSeq ? { ...prev, progress: s.progress } : prev));
        }, s.delayMs);
        timersRef.current.push(id);
      }

      const doneId = setTimeout(() => {
        setRide((prev) => (prev && prev.runSeq === runSeq ? { ...prev, phase: 'complete', progress: 1 } : prev));
      }, 2250);
      timersRef.current.push(doneId);
    };

    window.addEventListener('sn:ride-preview', onPreview);
    return () => {
      clearTimers();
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
        onComplete={handleComplete}
      />
    </Suspense>
  );
}
