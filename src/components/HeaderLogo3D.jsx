import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from '../context/ThemeContext';
import { getTheme3DProfile } from '../themes/theme3dProfiles.mjs';
import {
  resolveLogoHealthState,
  resolveLogoRimVariant,
  resolveLogoRimMotion
} from '../utils/headerLogoState.mjs';

function isLogoMotionDisabled() {
  if (typeof document === 'undefined') return true;
  const root = document.documentElement;
  if (root.getAttribute('data-visual-sleep') === 'true') return true;
  if (root.getAttribute('data-visual-mode') === 'reduced_motion') return true;
  try {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return true;
  } catch {}
  return false;
}

/**
 * Outer rim geometry lives strictly in r = 51..58 of a 120×120 viewBox,
 * leaving a crisp gap outside the 46px medallion (r ≈ 46 in this coordinate space).
 */
function RimSilhouette({ variant, trim, accent, secondary, isLight }) {
  const strokeTrim = isLight ? 'rgba(15, 23, 42, 0.36)' : trim;
  const tickOpacity = isLight ? 0.56 : 0.44;

  switch (variant) {
    case 'diamond-facet':
      return (
        <g aria-hidden="true">
          <circle cx="60" cy="60" r="53.5" fill="none" stroke={strokeTrim} strokeOpacity="0.24" strokeWidth="0.9" />
          <polygon points="60,2 63.4,6.4 60,10.8 56.6,6.4" fill={accent} opacity="0.94" />
          <polygon points="60,118 63.4,113.6 60,109.2 56.6,113.6" fill={accent} opacity="0.94" />
          <polygon points="2,60 6.4,56.6 10.8,60 6.4,63.4" fill={strokeTrim} opacity="0.78" />
          <polygon points="118,60 113.6,56.6 109.2,60 113.6,63.4" fill={strokeTrim} opacity="0.78" />
        </g>
      );
    case 'fluted-crown':
      return (
        <g aria-hidden="true">
          <circle
            cx="60"
            cy="60"
            r="54.2"
            fill="none"
            stroke={strokeTrim}
            strokeOpacity={tickOpacity}
            strokeWidth="2.0"
            strokeDasharray="1.8 5.29"
          />
          <circle cx="60" cy="60" r="51.2" fill="none" stroke={accent} strokeOpacity="0.58" strokeWidth="0.9" />
        </g>
      );
    case 'prism-chamfer':
      return (
        <g aria-hidden="true">
          <circle
            cx="60"
            cy="60"
            r="54.2"
            fill="none"
            stroke={secondary}
            strokeOpacity={isLight ? 0.62 : 0.72}
            strokeWidth="1.25"
            strokeDasharray="34 22.8"
            strokeLinecap="round"
          />
          <circle cx="60" cy="60" r="51.4" fill="none" stroke={strokeTrim} strokeOpacity="0.28" strokeWidth="0.8" />
        </g>
      );
    case 'armored-hex':
      return (
        <g aria-hidden="true">
          <polygon
            points="60,3 109.4,31.5 109.4,88.5 60,117 10.6,88.5 10.6,31.5"
            fill="none"
            stroke={strokeTrim}
            strokeOpacity={isLight ? 0.42 : 0.46}
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
          {[0, 60, 120, 180, 240, 300].map((deg) => {
            const rad = ((deg - 90) * Math.PI) / 180;
            const cx = 60 + Math.cos(rad) * 53.6;
            const cy = 60 + Math.sin(rad) * 53.6;
            return <circle key={deg} cx={cx} cy={cy} r="1.7" fill={accent} opacity="0.9" />;
          })}
        </g>
      );
    case 'arc-reticle':
      return (
        <g aria-hidden="true">
          <circle
            cx="60"
            cy="60"
            r="54.2"
            fill="none"
            stroke={accent}
            strokeOpacity={isLight ? 0.74 : 0.86}
            strokeWidth="1.45"
            strokeDasharray="62 23.1"
            strokeLinecap="round"
          />
          <circle cx="60" cy="5.8" r="2.0" fill={secondary} opacity="0.95" />
          <circle cx="60" cy="114.2" r="2.0" fill={secondary} opacity="0.95" />
        </g>
      );
    default: // 'aero-notch'
      return (
        <g aria-hidden="true">
          <circle
            cx="60"
            cy="60"
            r="54.2"
            fill="none"
            stroke={strokeTrim}
            strokeOpacity={tickOpacity}
            strokeWidth="1.2"
            strokeDasharray="28 18.4 3 18.4"
            strokeLinecap="round"
          />
          <circle cx="60" cy="5.8" r="1.8" fill={accent} opacity="0.92" />
          <circle cx="60" cy="114.2" r="1.8" fill={accent} opacity="0.92" />
        </g>
      );
  }
}

/**
 * Pure Unobstructed Header Emblem with Separated Animated Outer Rings (Header.jsx ONLY).
 * Zero fake eye overlays — the painted orange skull eye slits and highlights in /public/logo.png
 * stay 100% razor sharp, framed outside by precision animated outer rings and live health arc.
 */
export default function HeaderLogo3D({ size = 46, sysStats = null }) {
  const { themeId } = useTheme();
  const profile = getTheme3DProfile(themeId);
  const stageRef = useRef(null);
  const rafRef = useRef(0);
  const pendingRef = useRef({ x: 0, y: 0 });
  const [pulseSeq, setPulseSeq] = useState(0);

  const accent = profile?.coreColor || '#ff6a1a';
  const secondary = profile?.secondaryColor || '#22f3c4';
  const trim = profile?.trimColor || '#dce4ef';
  const isLight = Boolean(profile?.isLight);

  const health = useMemo(() => resolveLogoHealthState(sysStats, isLight), [sysStats, isLight]);
  const rimVariant = useMemo(() => resolveLogoRimVariant(themeId), [themeId]);
  const rimMotion = useMemo(() => resolveLogoRimMotion(rimVariant), [rimVariant]);

  useEffect(() => {
    return () => {
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, []);

  const handlePointerMove = useCallback((e) => {
    if (!stageRef.current || isLogoMotionDisabled()) return;
    pendingRef.current.x = e.clientX;
    pendingRef.current.y = e.clientY;
    if (rafRef.current) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = 0;
      const el = stageRef.current;
      if (!el || isLogoMotionDisabled()) return;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = Math.max(-1, Math.min(1, ((pendingRef.current.x - rect.left) / rect.width - 0.5) * 2));
      const ny = Math.max(-1, Math.min(1, ((pendingRef.current.y - rect.top) / rect.height - 0.5) * 2));
      el.style.setProperty('--hlogo-rx', `${(-ny * 14).toFixed(2)}deg`);
      el.style.setProperty('--hlogo-ry', `${(nx * 14).toFixed(2)}deg`);
      el.style.setProperty('--hlogo-gx', `${((nx * 0.5 + 0.5) * 100).toFixed(1)}%`);
      el.style.setProperty('--hlogo-gy', `${((ny * 0.5 + 0.5) * 100).toFixed(1)}%`);
    });
  }, []);

  const handlePointerLeave = useCallback(() => {
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    const el = stageRef.current;
    if (!el) return;
    el.style.setProperty('--hlogo-rx', '0deg');
    el.style.setProperty('--hlogo-ry', '0deg');
    el.style.setProperty('--hlogo-gx', '35%');
    el.style.setProperty('--hlogo-gy', '25%');
  }, []);

  const handlePulseClick = useCallback(() => {
    setPulseSeq((n) => n + 1);
  }, []);

  const px = `${Number(size) || 46}px`;
  const tooltipText = `SkullNeel's PC Suite · ${health.label} (${health.detail}) — Click for pulse`;

  return (
    <button
      ref={stageRef}
      type="button"
      onClick={handlePulseClick}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      data-testid="header-logo-3d"
      data-logo-theme={profile?.id || themeId}
      data-logo-rim={rimVariant}
      data-logo-health={health.level}
      data-pulse-seq={pulseSeq}
      title={tooltipText}
      aria-label={tooltipText}
      className="sn-hlogo-stage relative shrink-0 select-none flex items-center justify-center rounded-full cursor-pointer bg-transparent border-0 p-0 focus-visible:outline-2 focus-visible:outline-offset-[9px] focus-visible:outline-[var(--th-accent)]"
      style={{
        width: px,
        height: px,
        '--hlogo-accent': accent,
        '--hlogo-secondary': secondary,
        '--hlogo-trim': trim,
        '--hlogo-health': health.color
      }}
    >
      {/* Layer 0: Restrained edge ambient halo behind medallion */}
      <span
        aria-hidden="true"
        className="sn-hlogo-aura pointer-events-none absolute -inset-2.5 rounded-full"
        style={{
          background: `radial-gradient(circle, transparent 54%, ${accent}${isLight ? '1c' : '2c'} 70%, ${health.color}${isLight ? '10' : '16'} 82%, transparent 94%)`
        }}
      />

      {/* Layer 1A: Outer theme-unique animated rim silhouette (clean breathing gap outside artwork) */}
      <svg
        aria-hidden="true"
        viewBox="0 0 120 120"
        className={`pointer-events-none absolute -inset-[7px] w-[calc(100%+14px)] h-[calc(100%+14px)] overflow-visible ${
          rimMotion === 'breathe' ? 'sn-hlogo-rim-breathe' : 'sn-hlogo-rim-orbit'
        }`}
      >
        <RimSilhouette
          variant={rimVariant}
          trim={trim}
          accent={accent}
          secondary={secondary}
          isLight={isLight}
        />
      </svg>

      {/* Layer 1B: Counter-rotating live health-tinted traveling arc cleanly outside artwork bezel */}
      <svg
        aria-hidden="true"
        viewBox="0 0 120 120"
        className="sn-hlogo-health-arc pointer-events-none absolute -inset-[7px] w-[calc(100%+14px)] h-[calc(100%+14px)] overflow-visible"
      >
        <circle
          cx="60"
          cy="60"
          r="48.5"
          fill="none"
          stroke={health.color}
          strokeOpacity={health.ringOpacity * 0.22}
          strokeWidth="1.0"
        />
        <circle
          cx="60"
          cy="60"
          r="48.5"
          fill="none"
          stroke={health.color}
          strokeOpacity={health.ringOpacity}
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeDasharray="68 84 22 130.7"
        />
        <circle cx="60" cy="11.5" r="1.65" fill={health.color} opacity="0.96" />
      </svg>

      {/* Layer 2: Tactile click shockwave ripple (replays cleanly on click only) */}
      {pulseSeq > 0 && (
        <span
          key={pulseSeq}
          aria-hidden="true"
          className="sn-hlogo-click-ripple pointer-events-none absolute -inset-2 rounded-full"
          style={{
            border: `1.8px solid ${accent}`,
            boxShadow: `0 0 10px ${health.color}`
          }}
        />
      )}

      {/* Layer 3: Crisp 46px Tiltable Medallion — 100% pure unobstructed artwork */}
      <span
        key={pulseSeq > 0 ? `core-${pulseSeq}` : 'core-idle'}
        className={`sn-hlogo-core relative w-full h-full rounded-full overflow-hidden flex items-center justify-center ${
          pulseSeq > 0 ? 'sn-hlogo-core-press' : ''
        }`}
        style={{
          boxShadow: isLight
            ? '0 3px 10px -2px rgba(15, 23, 42, 0.26)'
            : '0 4px 14px -2px rgba(0, 0, 0, 0.72)'
        }}
      >
        <img
          src="./logo.png"
          alt=""
          draggable={false}
          className="relative w-full h-full object-contain select-none pointer-events-none"
        />

        {/* Rim-masked cursor-reactive specular catchlight (never hazes the skull face or eyes) */}
        <span
          aria-hidden="true"
          className="sn-hlogo-catchlight pointer-events-none absolute inset-0 rounded-full"
        />

        {/* Narrow sapphire crystal sheen sweep */}
        <span
          aria-hidden="true"
          className="sn-hlogo-sheen pointer-events-none absolute inset-0 rounded-full"
        />
      </span>
    </button>
  );
}
