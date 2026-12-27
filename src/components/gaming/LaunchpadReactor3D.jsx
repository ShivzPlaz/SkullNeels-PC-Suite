import React, { useMemo, useRef, useState } from 'react';
import { useTheme } from '../../context/ThemeContext';

const STEP_ANGLE_POSITIONS = [0, 60, 120, 180, 240, 300];

function statusToRingColor(status, accentHex, isLight) {
  if (status === 'done') return accentHex;
  if (status === 'running') return isLight ? '#0284c7' : '#38bdf8';
  if (status === 'skipped') return isLight ? '#64748b' : '#94a3b8';
  if (status === 'reverted') return isLight ? '#d97706' : '#fbbf24';
  return isLight ? 'rgba(15, 23, 42, 0.16)' : 'rgba(255, 255, 255, 0.12)';
}

export default function LaunchpadReactor3D({
  phase = 'standby',
  readinessPercent = 0,
  steps = [],
  pulseSeq = 0,
  flashSeq = 0,
  gameActiveDetected = false,
  reclaimedMb = 0
}) {
  const { theme } = useTheme();
  const isLight = Boolean(theme?.isLight);
  const frameRef = useRef(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });

  const palette = useMemo(() => {
    const p = theme?.iconPalette || {};
    const accent = p.accent?.[1] || '#ff5500';
    const accentHot = p.accent?.[0] || '#ffb347';
    const glow = p.glowColor || accent;
    const metalBright = p.bright?.[0] || (isLight ? '#475569' : '#e2e8f0');
    const metalMid = p.mid?.[1] || (isLight ? '#64748b' : '#64748b');
    const well = p.wellFill || (isLight ? '#f8fafc' : '#090d14');
    return { accent, accentHot, glow, metalBright, metalMid, well };
  }, [theme, isLight]);

  const pct = Math.max(0, Math.min(100, Number(readinessPercent) || 0));
  const radius = 84;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (pct / 100) * circumference;

  const isRunning = phase === 'running';
  const isReady = phase === 'ready';
  const isRestored = phase === 'restored';

  const statusHeadline = isRunning
    ? 'IGNITING'
    : isReady
      ? gameActiveDetected ? 'GUARDED' : 'READY'
      : isRestored
        ? 'RESTORED'
        : 'STANDBY';

  const statusSub = isRunning
    ? 'EXECUTING SEQUENCE'
    : isReady
      ? reclaimedMb > 0 ? `-${Math.round(reclaimedMb)} MB FREE` : 'ALL CHECKS CLEAR'
      : isRestored
        ? 'DEFAULTS ACTIVE'
        : 'READY TO LAUNCH';

  const handlePointerMove = (e) => {
    const el = frameRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    setTilt({
      rx: Number((-ny * 6.5).toFixed(2)),
      ry: Number((nx * 6.5).toFixed(2))
    });
  };

  const handlePointerLeave = () => {
    setTilt({ rx: 0, ry: 0 });
  };

  const ticks = useMemo(() => Array.from({ length: 36 }, (_, i) => i * 10), []);

  return (
    <div
      ref={frameRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      data-testid="launchpad-reactor-3d"
      data-phase={phase}
      className="relative flex items-center justify-center w-[228px] h-[228px] sm:w-[248px] sm:h-[248px] shrink-0 select-none"
      style={{ perspective: '860px' }}
    >
      {/* Soundless theme-matched ambient aura */}
      <div
        className="absolute inset-3 rounded-full pointer-events-none transition-opacity duration-500"
        style={{
          background: `radial-gradient(circle, ${palette.glow}${isReady ? (isLight ? '28' : '44') : isRunning ? (isLight ? '2e' : '4d') : (isLight ? '14' : '22')} 0%, transparent 68%)`,
          filter: 'blur(18px)'
        }}
        aria-hidden="true"
      />

      {/* Soundless step-transition shockwave pulse */}
      {pulseSeq > 0 && (
        <div
          key={`pulse-${pulseSeq}`}
          className="absolute inset-2 rounded-full pointer-events-none lp-pulse-ring"
          style={{
            border: `2px solid ${palette.accentHot}`,
            boxShadow: `0 0 24px ${palette.glow}88`
          }}
          aria-hidden="true"
        />
      )}

      {/* Soundless completion flash burst */}
      {flashSeq > 0 && (
        <div
          key={`flash-${flashSeq}`}
          className="absolute inset-0 rounded-full pointer-events-none lp-complete-flash"
          style={{
            background: `radial-gradient(circle, ${palette.accentHot}66 0%, ${palette.glow}33 38%, transparent 72%)`
          }}
          aria-hidden="true"
        />
      )}

      {/* 3D Tilting Machined Gimbal Assembly */}
      <div
        className="relative w-full h-full flex items-center justify-center transition-transform duration-200 ease-out"
        style={{
          transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
          transformStyle: 'preserve-3d'
        }}
      >
        {/* Outer Counter-Rotating Titanium Vernier Ring */}
        <svg
          viewBox="0 0 240 240"
          className={`absolute inset-0 w-full h-full ${isRunning ? 'lp-spin-cw-fast' : 'lp-spin-cw-slow'}`}
          aria-hidden="true"
        >
          <circle
            cx="120"
            cy="120"
            r="111"
            fill="none"
            stroke={isLight ? 'rgba(15,23,42,0.18)' : 'rgba(255,255,255,0.14)'}
            strokeWidth="1.2"
            strokeDasharray="6 6"
          />
          {ticks.map((deg) => {
            const major = deg % 90 === 0;
            const mid = deg % 30 === 0;
            const rad = (deg * Math.PI) / 180;
            const r1 = major ? 102 : mid ? 105 : 108;
            const r2 = 113;
            return (
              <line
                key={deg}
                x1={120 + r1 * Math.cos(rad)}
                y1={120 + r1 * Math.sin(rad)}
                x2={120 + r2 * Math.cos(rad)}
                y2={120 + r2 * Math.sin(rad)}
                stroke={major ? palette.accent : (isLight ? 'rgba(15,23,42,0.34)' : 'rgba(226,232,240,0.35)')}
                strokeWidth={major ? '2.2' : '1.1'}
                strokeLinecap="round"
              />
            );
          })}
        </svg>

        {/* Inner Counter-Rotating Plasma Arc */}
        <div
          className={`absolute inset-[18px] rounded-full pointer-events-none ${isRunning ? 'lp-spin-ccw-fast' : 'lp-spin-ccw-slow'}`}
          style={{
            background: `conic-gradient(from 0deg, transparent 0deg, ${palette.accent} 42deg, ${palette.accentHot} 58deg, transparent 88deg, transparent 180deg, ${palette.glow}aa 220deg, transparent 268deg)`,
            WebkitMask: 'radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2px))',
            mask: 'radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2px))',
            opacity: isRunning ? 1 : isReady ? 0.85 : 0.45
          }}
          aria-hidden="true"
        />

        {/* Step Nodes & Radial Readiness Ring */}
        <svg viewBox="0 0 240 240" className="absolute inset-0 w-full h-full" aria-hidden="true">
          <defs>
            <linearGradient id="lpArcGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={palette.accentHot} />
              <stop offset="100%" stopColor={palette.accent} />
            </linearGradient>
          </defs>

          {/* Recessed base track */}
          <circle
            cx="120"
            cy="120"
            r={radius}
            fill="none"
            stroke={isLight ? 'rgba(15,23,42,0.12)' : 'rgba(255,255,255,0.09)'}
            strokeWidth="7"
          />

          {/* Live animated progress arc */}
          <circle
            cx="120"
            cy="120"
            r={radius}
            fill="none"
            stroke="url(#lpArcGrad)"
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            transform="rotate(-90 120 120)"
            style={{
              transition: 'stroke-dashoffset 420ms cubic-bezier(0.22, 1, 0.36, 1)',
              filter: isLight ? 'none' : `drop-shadow(0 0 8px ${palette.glow}88)`
            }}
          />

          {/* 6 Orbiting Step Aperture Nodes */}
          {STEP_ANGLE_POSITIONS.map((deg, idx) => {
            const st = steps[idx]?.status || 'pending';
            const rad = ((deg - 90) * Math.PI) / 180;
            const nx = 120 + 96 * Math.cos(rad);
            const ny = 120 + 96 * Math.sin(rad);
            const fill = statusToRingColor(st, palette.accent, isLight);
            return (
              <g key={deg}>
                <circle
                  cx={nx}
                  cy={ny}
                  r={st === 'running' ? 6.2 : 4.6}
                  fill={fill}
                  stroke={isLight ? '#ffffff' : '#090d14'}
                  strokeWidth="1.6"
                  style={{ transition: 'all 260ms ease' }}
                />
              </g>
            );
          })}
        </svg>

        {/* Central Recessed Chamber Core */}
        <div
          className="relative flex flex-col items-center justify-center rounded-full border shadow-inner w-[132px] h-[132px] sm:w-[144px] sm:h-[144px]"
          style={{
            transform: 'translateZ(20px)',
            background: isLight
              ? 'radial-gradient(circle at 35% 28%, #ffffff 0%, #f1f5f9 65%, #e2e8f0 100%)'
              : `radial-gradient(circle at 35% 28%, #1a2232 0%, ${palette.well} 72%, #05070c 100%)`,
            borderColor: isReady
              ? `${palette.accent}99`
              : isRunning
                ? `${palette.accentHot}88`
                : isLight ? 'rgba(15,23,42,0.16)' : 'rgba(255,255,255,0.16)',
            boxShadow: isReady
              ? `0 0 28px ${palette.glow}${isLight ? '33' : '55'}, inset 0 2px 10px ${isLight ? 'rgba(255,255,255,0.85)' : 'rgba(0,0,0,0.75)'}`
              : `inset 0 2px 12px ${isLight ? 'rgba(15,23,42,0.1)' : 'rgba(0,0,0,0.78)'}`
          }}
        >
          <span
            className="text-[9.5px] font-mono font-bold tracking-[0.22em] uppercase"
            style={{ color: isReady || isRunning ? palette.accent : (isLight ? '#475569' : '#94a3b8') }}
          >
            {statusHeadline}
          </span>
          <span
            className="text-[36px] sm:text-[40px] leading-none font-black font-mono tabular-nums tracking-tight mt-0.5"
            style={{ color: isLight ? '#0f172a' : '#ffffff' }}
          >
            {pct}
            <span className="text-base font-bold opacity-65 ml-0.5">%</span>
          </span>
          <span
            className="text-[9px] font-mono tracking-[0.12em] uppercase mt-1.5 text-center px-2 truncate max-w-full"
            style={{ color: isLight ? '#334155' : '#cbd5e1' }}
          >
            {statusSub}
          </span>
        </div>
      </div>
    </div>
  );
}
