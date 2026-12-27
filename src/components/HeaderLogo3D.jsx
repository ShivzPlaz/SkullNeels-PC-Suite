import React, { useCallback, useEffect, useRef } from 'react';
import { useTheme } from '../context/ThemeContext';
import { getTheme3DProfile } from '../themes/theme3dProfiles.mjs';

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
 * Blender / Unreal-Grade Animated Header Emblem (Header.jsx ONLY).
 * Leaves /public/logo.png untouched for HUD overlay, favicon, and installer.
 * 100% GPU-composited (zero extra WebGL context), theme-reactive across all 18 themes.
 */
export default function HeaderLogo3D({ size = 40 }) {
  const { themeId } = useTheme();
  const profile = getTheme3DProfile(themeId);
  const stageRef = useRef(null);
  const rafRef = useRef(0);
  const pendingRef = useRef({ x: 0, y: 0 });

  const accent = profile?.coreColor || '#ff6a1a';
  const secondary = profile?.secondaryColor || '#22f3c4';
  const trim = profile?.trimColor || '#dce4ef';
  const isLight = Boolean(profile?.isLight);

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
      el.style.setProperty('--hlogo-rx', `${(-ny * 18).toFixed(2)}deg`);
      el.style.setProperty('--hlogo-ry', `${(nx * 18).toFixed(2)}deg`);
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

  const px = `${Number(size) || 40}px`;

  return (
    <div
      ref={stageRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      data-testid="header-logo-3d"
      data-logo-theme={profile?.id || themeId}
      className="sn-hlogo-stage relative shrink-0 select-none flex items-center justify-center"
      style={{
        width: px,
        height: px,
        '--hlogo-accent': accent,
        '--hlogo-secondary': secondary,
        '--hlogo-trim': trim
      }}
    >
      {/* Volumetric ambient rim aura */}
      <div
        aria-hidden="true"
        className="sn-hlogo-aura pointer-events-none absolute -inset-1.5 rounded-full"
        style={{
          background: `radial-gradient(circle, ${accent}${isLight ? '38' : '52'} 0%, ${secondary}${isLight ? '18' : '22'} 48%, transparent 74%)`
        }}
      />

      {/* Counter-rotating machined orbital vernier & plasma arcs */}
      <svg
        aria-hidden="true"
        viewBox="0 0 100 100"
        className="sn-hlogo-orbit-cw pointer-events-none absolute -inset-[3px] w-[calc(100%+6px)] h-[calc(100%+6px)] overflow-visible"
      >
        <defs>
          <linearGradient id="snHlogoArcA" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={accent} stopOpacity="1" />
            <stop offset="65%" stopColor={secondary} stopOpacity="0.85" />
            <stop offset="100%" stopColor={secondary} stopOpacity="0" />
          </linearGradient>
          <linearGradient id="snHlogoArcB" x1="1" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor={trim} stopOpacity="0.92" />
            <stop offset="55%" stopColor={accent} stopOpacity="0.7" />
            <stop offset="100%" stopColor={accent} stopOpacity="0" />
          </linearGradient>
        </defs>
        {/* Outer precision vernier hairlines */}
        <circle
          cx="50"
          cy="50"
          r="48"
          fill="none"
          stroke={trim}
          strokeOpacity={isLight ? '0.42' : '0.30'}
          strokeWidth="0.9"
          strokeDasharray="2 6.38"
        />
        {/* Primary plasma telemetry arc */}
        <circle
          cx="50"
          cy="50"
          r="46"
          fill="none"
          stroke="url(#snHlogoArcA)"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeDasharray="58 232"
        />
        {/* Opposing machined rim arc */}
        <circle
          cx="50"
          cy="50"
          r="46"
          fill="none"
          stroke="url(#snHlogoArcB)"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeDasharray="38 252"
          strokeDashoffset="-145"
        />
      </svg>

      {/* Secondary inner gyroscopic ring rotating counter-clockwise */}
      <svg
        aria-hidden="true"
        viewBox="0 0 100 100"
        className="sn-hlogo-orbit-ccw pointer-events-none absolute inset-0 w-full h-full"
      >
        <circle
          cx="50"
          cy="50"
          r="42.5"
          fill="none"
          stroke={secondary}
          strokeOpacity={isLight ? '0.35' : '0.48'}
          strokeWidth="0.8"
          strokeDasharray="12 20 3 16"
        />
        <circle cx="50" cy="7.5" r="1.8" fill={accent} />
        <circle cx="50" cy="92.5" r="1.4" fill={secondary} />
      </svg>

      {/* 3D Tiltable Core Skull Emblem Container */}
      <div className="sn-hlogo-core relative w-full h-full rounded-full overflow-hidden flex items-center justify-center">
        <img
          src="./logo.png"
          alt="SkullNeel's PC Suite Emblem"
          draggable={false}
          className="relative w-full h-full object-contain select-none pointer-events-none"
          style={{
            filter: isLight
              ? 'contrast(1.06) drop-shadow(0 2px 5px rgba(15,23,42,0.35))'
              : 'contrast(1.08) brightness(1.04) drop-shadow(0 2px 6px rgba(0,0,0,0.85))'
          }}
        />

        {/* Dual theme-reactive ocular embers precisely aligned with skull eye sockets */}
        <span
          aria-hidden="true"
          className="sn-hlogo-eye pointer-events-none absolute rounded-full"
          style={{
            left: '36.5%',
            top: '43.2%',
            width: '13%',
            height: '8.5%',
            transform: 'translate(-50%, -50%) rotate(12deg)',
            background: `radial-gradient(ellipse at center, #ffffff 0%, ${accent} 44%, transparent 78%)`,
            boxShadow: `0 0 6px 1px ${accent}`,
            mixBlendMode: 'screen'
          }}
        />
        <span
          aria-hidden="true"
          className="sn-hlogo-eye sn-hlogo-eye-r pointer-events-none absolute rounded-full"
          style={{
            left: '63.5%',
            top: '43.2%',
            width: '13%',
            height: '8.5%',
            transform: 'translate(-50%, -50%) rotate(-12deg)',
            background: `radial-gradient(ellipse at center, #ffffff 0%, ${accent} 44%, transparent 78%)`,
            boxShadow: `0 0 6px 1px ${accent}`,
            mixBlendMode: 'screen'
          }}
        />

        {/* Dynamic interactive specular rim catchlight */}
        <span
          aria-hidden="true"
          className="sn-hlogo-catchlight pointer-events-none absolute inset-0 rounded-full"
        />

        {/* Periodic diagonal metallic sheen sweep clipped cleanly to bezel */}
        <span
          aria-hidden="true"
          className="sn-hlogo-sheen pointer-events-none absolute inset-0 rounded-full"
        />
      </div>
    </div>
  );
}
