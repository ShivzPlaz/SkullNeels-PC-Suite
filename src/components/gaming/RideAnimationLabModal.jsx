import { useEffect, useRef, useState } from 'react';
import {
  X,
  Play,
  Pause,
  RotateCcw,
  Repeat,
  Flame,
  SlidersHorizontal
} from 'lucide-react';
import RiderTaskbarOverlay from './RiderTaskbarOverlay';
import { RIDE_STRIP_HEIGHT_PX } from '../../utils/rideTransitionState.mjs';

const BACKDROPS = [
  { id: 'dark', label: 'Dark Desktop', bg: '#0c1118', bar: '#05080d', border: 'rgba(255,255,255,0.08)' },
  { id: 'slate', label: 'Warm Slate', bg: '#272b35', bar: '#181b22', border: 'rgba(255,255,255,0.12)' },
  { id: 'light', label: 'Light Desktop', bg: '#e9eef5', bar: '#cfd7e3', border: 'rgba(15,23,42,0.12)' }
];

const SPEEDS = [0.1, 0.25, 0.5, 1];

const SIM_STEPS = [
  { pct: 0.0, delayMs: 0, label: 'Queued' },
  { pct: 0.18, delayMs: 420, label: 'Power plan & core parking' },
  { pct: 0.44, delayMs: 1150, label: 'Background processes' },
  { pct: 0.72, delayMs: 1980, label: 'Timer & network priority' },
  { pct: 0.92, delayMs: 2850, label: 'Verifying state' },
  { pct: 1.0, delayMs: 3650, label: 'Complete' }
];

const REVERT_STEPS = [
  { pct: 0.0, delayMs: 0, label: 'Game closed — restoring' },
  { pct: 0.22, delayMs: 380, label: 'Resuming suspended apps' },
  { pct: 0.52, delayMs: 1080, label: 'Restoring power & timer' },
  { pct: 0.78, delayMs: 1840, label: 'Clearing launch hooks' },
  { pct: 0.92, delayMs: 2560, label: 'Final check' },
  { pct: 1.0, delayMs: 3250, label: 'Restored' }
];

/**
 * Interactive Preview & Testing Lab for the 130px taskbar ride overlays.
 * All controls live outside the live 130px canvas so the overlay itself stays
 * completely pure and free of debug chrome.
 */
export default function RideAnimationLabModal({ isOpen, onClose, isLight = false, accentColor = '#ff5a1f' }) {
  const [mode, setMode] = useState('exit');
  const [backdropId, setBackdropId] = useState('dark');
  const [treadmill, setTreadmill] = useState(true);
  const [paused, setPaused] = useState(false);
  const [timeScale, setTimeScale] = useState(1);
  const [scrubMode, setScrubMode] = useState(false);
  const [scrubValue, setScrubValue] = useState(0.5);
  const [livePct, setLivePct] = useState(50);
  const [runSeq, setRunSeq] = useState(1);
  const [simProgress, setSimProgress] = useState(null);
  const [simPhase, setSimPhase] = useState('active');
  const [simLabel, setSimLabel] = useState('');
  const timersRef = useRef([]);

  const clearSimTimers = () => {
    for (const id of timersRef.current) clearTimeout(id);
    timersRef.current = [];
  };

  useEffect(() => {
    if (!isOpen) clearSimTimers();
    return () => clearSimTimers();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const backdrop = BACKDROPS.find((b) => b.id === backdropId) || BACKDROPS[0];

  const handleModeChange = (nextMode) => {
    clearSimTimers();
    setSimProgress(null);
    setSimLabel('');
    setSimPhase('active');
    setMode(nextMode);
    setRunSeq((n) => n + 1);
  };

  const handleToggleTreadmill = () => {
    clearSimTimers();
    setSimProgress(null);
    setSimLabel('');
    setScrubMode(false);
    setTreadmill((prev) => !prev);
    setRunSeq((n) => n + 1);
  };

  const handleScrub = (val) => {
    clearSimTimers();
    setSimProgress(null);
    setSimLabel('');
    setTreadmill(false);
    setScrubMode(true);
    setPaused(true);
    setScrubValue(val);
    setLivePct(Math.round(val * 100));
  };

  const handleSimulateSteps = (targetMode) => {
    clearSimTimers();
    setTreadmill(false);
    setScrubMode(false);
    setPaused(false);
    setTimeScale(1);
    setMode(targetMode);
    setSimPhase('active');
    setSimProgress(0);
    setSimLabel(targetMode === 'launch' ? SIM_STEPS[0].label : REVERT_STEPS[0].label);
    setRunSeq((n) => n + 1);

    const steps = targetMode === 'launch' ? SIM_STEPS : REVERT_STEPS;
    steps.forEach((step) => {
      if (step.delayMs === 0) return;
      const id = window.setTimeout(() => {
        setSimProgress(step.pct);
        setSimLabel(step.label);
        if (step.pct >= 1) {
          setSimPhase('complete');
        }
      }, step.delayMs);
      timersRef.current.push(id);
    });
  };

  const surfaceCls = isLight
    ? 'bg-slate-50 border-slate-900/15 text-slate-900'
    : 'bg-[#0c1118] border-white/12 text-slate-100';
  const chipInactive = isLight
    ? 'bg-white border-slate-900/15 text-slate-700 hover:bg-slate-100'
    : 'bg-white/[0.05] border-white/12 text-slate-300 hover:bg-white/[0.1]';
  const chipActive = 'bg-orange-500/20 border-orange-400/60 text-orange-300';
  const chipActiveLight = 'bg-orange-500/15 border-orange-600/50 text-orange-700';

  const getChipClass = (active) =>
    `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer whitespace-nowrap ${
      active ? (isLight ? chipActiveLight : chipActive) : chipInactive
    }`;

  return (
    <div
      data-testid="ride-lab-modal"
      className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-black/70"
      onClick={(e) => { if (e.target === e.currentTarget) onClose?.(); }}
    >
      <div className={`w-full max-w-5xl rounded-2xl border shadow-2xl overflow-hidden ${surfaceCls}`}>
        {/* Header */}
        <div className={`flex items-center justify-between px-5 py-3.5 border-b ${isLight ? 'border-slate-900/10' : 'border-white/10'}`}>
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="w-4 h-4" style={{ color: accentColor }} />
            <div>
              <h3 className="text-sm font-extrabold tracking-tight">Taskbar Ride Test Lab</h3>
              <p className={`text-[11px] ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                Inspect the 130px Hellcycle &amp; 3D Phantom Horse animations at any speed, frame, or desktop tone.
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="ride-lab-close-btn"
            onClick={onClose}
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${chipInactive}`}
            aria-label="Close Test Lab"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Live 130px Preview Stage over selectable desktop backdrop + simulated taskbar */}
        <div
          data-testid="ride-lab-stage"
          data-backdrop={backdrop.id}
          className="relative w-full transition-colors duration-200 select-none"
          style={{ backgroundColor: backdrop.bg }}
        >
          <div className="h-16" />
          <div style={{ height: `${RIDE_STRIP_HEIGHT_PX}px` }} className="relative w-full overflow-hidden">
            <RiderTaskbarOverlay
              mode={mode}
              phase={simPhase}
              progress={simProgress}
              runSeq={runSeq}
              embedded
              paused={paused}
              timeScale={timeScale}
              treadmill={treadmill}
              scrubProgress={scrubMode ? scrubValue : null}
              onProgressReport={setLivePct}
            />
          </div>
          {/* Simulated OS taskbar bar */}
          <div
            className="h-9 w-full flex items-center justify-center gap-3 border-t"
            style={{ backgroundColor: backdrop.bar, borderColor: backdrop.border }}
          >
            <div className="w-4 h-4 rounded-sm opacity-60" style={{ backgroundColor: backdropId === 'light' ? '#3b82f6' : '#60a5fa' }} />
            <div className="w-16 h-2 rounded-full opacity-25" style={{ backgroundColor: backdropId === 'light' ? '#0f172a' : '#f8fafc' }} />
            <div className="w-4 h-4 rounded-sm opacity-25" style={{ backgroundColor: backdropId === 'light' ? '#0f172a' : '#f8fafc' }} />
            <div className="w-4 h-4 rounded-sm opacity-25" style={{ backgroundColor: backdropId === 'light' ? '#0f172a' : '#f8fafc' }} />
          </div>
        </div>

        {/* Control Deck */}
        <div className="p-5 space-y-4">
          {/* Row 1: Scene, Backdrop, Loop Mode */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="ride-lab-mode-exit"
                onClick={() => handleModeChange('exit')}
                className={getChipClass(mode === 'exit')}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Exit · 3D Horse
              </button>
              <button
                type="button"
                data-testid="ride-lab-mode-launch"
                onClick={() => handleModeChange('launch')}
                className={getChipClass(mode === 'launch')}
              >
                <Flame className="w-3.5 h-3.5" />
                Launch · Hellcycle
              </button>
              <button
                type="button"
                data-testid="ride-lab-treadmill-toggle"
                onClick={handleToggleTreadmill}
                className={getChipClass(treadmill)}
              >
                <Repeat className="w-3.5 h-3.5" />
                Loop in Place
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {BACKDROPS.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  data-testid={`ride-lab-bg-${b.id}`}
                  onClick={() => setBackdropId(b.id)}
                  className={getChipClass(backdropId === b.id)}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full border border-white/30 shrink-0"
                    style={{ backgroundColor: b.bg }}
                  />
                  {b.label}
                </button>
              ))}
            </div>
          </div>

          {/* Row 2: Scrubber + Play/Pause + Speed */}
          <div className={`rounded-xl border p-3.5 space-y-3 ${isLight ? 'bg-white border-slate-900/10' : 'bg-black/30 border-white/10'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="ride-lab-play-pause"
                  onClick={() => {
                    if (paused && scrubMode) setScrubMode(false);
                    setPaused((p) => !p);
                  }}
                  className={getChipClass(!paused)}
                >
                  {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  {paused ? 'Play' : 'Pause'}
                </button>
                <div className="flex items-center gap-1">
                  {SPEEDS.map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      data-testid={`ride-lab-speed-${String(spd).replace('.', '_')}`}
                      onClick={() => { setTimeScale(spd); setPaused(false); }}
                      className={getChipClass(timeScale === spd)}
                    >
                      {spd}×
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
                {simLabel && (
                  <span className={`font-sans text-[11px] font-semibold ${isLight ? 'text-orange-700' : 'text-orange-300'}`}>
                    {simLabel}
                  </span>
                )}
                <span data-testid="ride-lab-progress-readout" className="font-bold">
                  {mode === 'launch' ? 'L→R' : 'R→L'} {scrubMode ? Math.round(scrubValue * 100) : livePct}%
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-[11px] font-mono tabular-nums opacity-60">0%</span>
              <input
                type="range"
                data-testid="ride-lab-scrubber"
                min={0}
                max={100}
                step={0.5}
                value={scrubMode ? scrubValue * 100 : livePct}
                onChange={(e) => handleScrub(Number(e.target.value) / 100)}
                style={{ accentColor }}
                className="flex-1 cursor-pointer"
                aria-label="Scrub animation progress from 0 to 100 percent"
              />
              <span className="text-[11px] font-mono tabular-nums opacity-60">100%</span>
            </div>
          </div>

          {/* Row 3: Real Stepped Timing Check */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className={`text-[11px] ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
              Timing check replays real uneven apply/revert steps so the rider holds before 100% until every change completes.
            </p>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="ride-lab-sim-launch"
                onClick={() => handleSimulateSteps('launch')}
                className={getChipClass(false)}
              >
                <Play className="w-3.5 h-3.5" />
                Simulate Launch Steps
              </button>
              <button
                type="button"
                data-testid="ride-lab-sim-revert"
                onClick={() => handleSimulateSteps('exit')}
                className={getChipClass(false)}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Simulate Revert Steps
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
