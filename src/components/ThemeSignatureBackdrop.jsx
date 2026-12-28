import React, { useEffect, useRef, useState } from 'react';
import { useTheme } from '../context/ThemeContext';
import { getThemeCollectorConfig } from '../themes/themeCollectorConfig.mjs';
import { getTheme3DProfile } from '../themes/theme3dProfiles.mjs';
import { computeThemeColorGrade } from '../utils/stage3d/proceduralNoise.mjs';
import {
  getThemeCollectorArtUrl,
  getThemeCollectorEmissionUrl,
  subscribeThemeArtLoaded
} from '../themes/themeCollectorArt';
import ThemeKineticHeroLayer, { ThemeStaticEmblemGlow } from './ThemeKineticHeroLayer';

/**
 * Pure 18-Theme Collector Backdrop Manifest.
 * Every theme stands on its own bespoke pre-rendered collector artwork plate paired
 * 1:1 with its pixel-exact emission bloom map (zero legacy SVG mixing, zero corner blobs).
 */
const COLLECTOR_BACKDROP_PROFILES = {
  'forged-carbon': { staticOpacity: 0.74, animatedOpacity: 0.82 },
  'white-ruby': { staticOpacity: 0.68, animatedOpacity: 0.76 },
  'gold-bronze': { staticOpacity: 0.78, animatedOpacity: 0.86 },
  'gold-sovereign': { staticOpacity: 0.76, animatedOpacity: 0.84 },
  'glass-clear-milk': { staticOpacity: 0.66, animatedOpacity: 0.74 },
  'glass-smoked-satin': { staticOpacity: 0.76, animatedOpacity: 0.84 },
  'glass-mica-milk': { staticOpacity: 0.68, animatedOpacity: 0.76 },
  'doomsday-latveria': { staticOpacity: 0.80, animatedOpacity: 0.88 },
  'doomsday-volcanic': { staticOpacity: 0.78, animatedOpacity: 0.86 },
  'doomsday-bunker': { staticOpacity: 0.78, animatedOpacity: 0.86 },
  'matrix': { staticOpacity: 0.78, animatedOpacity: 0.86 },
  'cyberpunk': { staticOpacity: 0.78, animatedOpacity: 0.86 },
  'spiderman-classic': { staticOpacity: 0.76, animatedOpacity: 0.84 },
  'spiderman-symbiote': { staticOpacity: 0.78, animatedOpacity: 0.86 },
  'spiderman-spiderverse': { staticOpacity: 0.80, animatedOpacity: 0.88 },
  'ironman-mark85': { staticOpacity: 0.82, animatedOpacity: 0.90 },
  'ironman-jarvis': { staticOpacity: 0.80, animatedOpacity: 0.88 },
  'ironman-stark': { staticOpacity: 0.78, animatedOpacity: 0.86 }
};

/**
 * Pure GPU-composited card preview used inside Themes Studio.
 * Uses the exact 1:1 pixel-matched emission map instead of fake corner gradients.
 */
export const ThemeBackdropPreview = React.memo(function ThemeBackdropPreview({
  themeId,
  animated = false
}) {
  const collectorCfg = getThemeCollectorConfig(themeId);
  const [, setArtRev] = useState(0);
  const artUrl = getThemeCollectorArtUrl(themeId);
  const emitUrl = getThemeCollectorEmissionUrl(themeId);
  const surgeMode = collectorCfg.emitSurgeMode || 'orbital-sweep';

  useEffect(() => {
    if (artUrl && emitUrl) return undefined;
    return subscribeThemeArtLoaded(() => setArtRev((n) => n + 1));
  }, [themeId, artUrl, emitUrl]);

  return (
    <div
      className={`absolute inset-0 pointer-events-none overflow-hidden ${
        animated ? 'theme-preview-animated' : 'theme-preview-static'
      }`}
      style={{ contain: 'strict', isolation: 'isolate' }}
    >
      {artUrl && (
        <img
          src={artUrl}
          alt=""
          decoding="async"
          loading="lazy"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover"
        />
      )}
      {emitUrl && (
        <img
          src={emitUrl}
          alt=""
          decoding="async"
          loading="lazy"
          referrerPolicy="no-referrer"
          className={`theme-emission-plate absolute inset-0 w-full h-full object-cover ${
            collectorCfg.isLight ? 'theme-emission-light' : 'theme-emission-screen'
          } ${animated ? `a1-emit-base theme-emit-surge-${surgeMode}` : 's1-emblem-breathe'}`}
        />
      )}
      <div
        className="absolute inset-0"
        style={{
          background: collectorCfg.isLight
            ? 'linear-gradient(180deg, rgba(255,255,255,0.04) 0%, rgba(15,23,42,0.16) 100%)'
            : 'linear-gradient(180deg, rgba(4,6,12,0.06) 0%, rgba(4,6,12,0.46) 100%)'
        }}
      />
    </div>
  );
});

export default React.memo(function ThemeSignatureBackdrop() {
  const {
    themeId,
    effectiveVisualMode,
    effectiveThemeMotion,
    prefersReducedMotion,
    visualSleep
  } = useTheme();
  const containerRef = useRef(null);
  const prevThemeRef = useRef(themeId);
  const [themePulse, setThemePulse] = useState(false);

  const isKineticAnimated =
    effectiveThemeMotion === 'animated' &&
    effectiveVisualMode !== 'reduced_motion' &&
    !prefersReducedMotion &&
    !visualSleep;

  useEffect(() => {
    if (prevThemeRef.current === themeId) return undefined;
    prevThemeRef.current = themeId;
    if (!isKineticAnimated) return undefined;
    setThemePulse(true);
    const timer = window.setTimeout(() => setThemePulse(false), 540);
    return () => window.clearTimeout(timer);
  }, [themeId, isKineticAnimated]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;

    if (!isKineticAnimated) {
      el.style.setProperty('--theme-px', '0');
      el.style.setProperty('--theme-py', '0');
      el.style.setProperty('--theme-mx', '50%');
      el.style.setProperty('--theme-my', '50%');
      return undefined;
    }

    let rafId = 0;
    let nextX = 0.5;
    let nextY = 0.5;
    let lastCommittedX = 0.78;
    let lastCommittedY = 0.26;
    let lastCommitTs = 0;

    const commitPointer = (ts) => {
      rafId = 0;
      const node = containerRef.current;
      if (!node || document.hidden) return;
      if (ts && lastCommitTs && (ts - lastCommitTs) < 32) {
        return;
      }
      if (
        Math.abs(nextX - lastCommittedX) < 0.008 &&
        Math.abs(nextY - lastCommittedY) < 0.008
      ) {
        return;
      }
      lastCommitTs = ts || performance.now();
      lastCommittedX = nextX;
      lastCommittedY = nextY;
      const px = ((nextX - 0.5) * 2).toFixed(3);
      const py = ((nextY - 0.5) * 2).toFixed(3);
      node.style.setProperty('--theme-px', px);
      node.style.setProperty('--theme-py', py);
      node.style.setProperty('--theme-mx', `${(nextX * 100).toFixed(1)}%`);
      node.style.setProperty('--theme-my', `${(nextY * 100).toFixed(1)}%`);
    };

    const handlePointerMove = (event) => {
      if (document.hidden || (typeof document.hasFocus === 'function' && !document.hasFocus())) {
        return;
      }
      const vw = window.innerWidth || 1440;
      const vh = window.innerHeight || 900;
      nextX = Math.max(0, Math.min(1, event.clientX / vw));
      nextY = Math.max(0, Math.min(1, event.clientY / vh));
      if (!rafId) {
        rafId = window.requestAnimationFrame(commitPointer);
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isKineticAnimated]);

  const collectorCfg = getThemeCollectorConfig(themeId);
  const opticalGrade = computeThemeColorGrade(getTheme3DProfile(themeId));
  const profile = COLLECTOR_BACKDROP_PROFILES[themeId] || COLLECTOR_BACKDROP_PROFILES['forged-carbon'];
  const [, setArtRev] = useState(0);
  const artUrl = getThemeCollectorArtUrl(themeId);
  const emitUrl = getThemeCollectorEmissionUrl(themeId);
  const showStaticGlow = !isKineticAnimated && !visualSleep && !prefersReducedMotion && effectiveVisualMode !== 'reduced_motion';

  useEffect(() => {
    if (artUrl && emitUrl) return undefined;
    return subscribeThemeArtLoaded(() => setArtRev((n) => n + 1));
  }, [themeId, artUrl, emitUrl]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      data-theme-backdrop={themeId}
      data-theme-motion-active={isKineticAnimated ? 'animated' : 'static'}
      data-theme-pulse={themePulse ? 'true' : 'false'}
      data-pure-collector="true"
      data-optical-tonemap="aces-filmic"
      style={{
        '--sn-grade-contrast': String(opticalGrade.contrast),
        '--sn-grade-sat': String(opticalGrade.saturation),
        '--sn-fresnel-hex': opticalGrade.accentHex,
        '--sn-bloom-hex': opticalGrade.secondaryHex
      }}
      className="theme-signature-backdrop absolute inset-0 pointer-events-none overflow-hidden z-[1] select-none"
    >
      {/* Layer 1: Unified Parallax Stage — Scrim sits BETWEEN base art & crisp breathing emission so the entire BG glows clearly */}
      <div className={isKineticAnimated ? 'theme-parallax-layer absolute inset-0' : 'absolute inset-0'}>
        {artUrl && (
          <img
            src={artUrl}
            alt=""
            decoding="async"
            referrerPolicy="no-referrer"
            className="theme-collector-art-plate absolute inset-0 w-full h-full object-cover"
            style={{
              opacity: collectorCfg.isLight
                ? (isKineticAnimated ? Math.min(0.92, profile.animatedOpacity + 0.08) : Math.min(0.90, profile.staticOpacity + 0.10))
                : (isKineticAnimated ? Math.max(0.62, profile.animatedOpacity - 0.10) : Math.max(0.60, profile.staticOpacity - 0.08))
            }}
          />
        )}

        {/* Base-level readability scrim keeps shadows deep & text razor readable while pure HDR emission glows vividly above */}
        <div
          className="absolute inset-0"
          style={{
            background: collectorCfg.scrimGradient,
            opacity: collectorCfg.isLight ? 0.56 : 0.70
          }}
        />

        {/* Pixel-Exact Emission + Kinetic Canvas breathe crisply across the ENTIRE background (top, bottom, left, right, center) */}
        {isKineticAnimated ? (
          <ThemeKineticHeroLayer themeId={themeId} emitUrl={emitUrl} />
        ) : showStaticGlow ? (
          <ThemeStaticEmblemGlow themeId={themeId} emitUrl={emitUrl} />
        ) : null}
      </div>

      {/* Layer 2b: Gentle top-header legibility scrim + subtle edge AO vignette */}
      <div
        className="sn-optical-ao-vignette absolute inset-0"
        style={{
          background: collectorCfg.isLight
            ? 'linear-gradient(180deg, rgba(248, 251, 255, 0.34) 0%, transparent 24%), radial-gradient(ellipse 92% 90% at 50% 50%, transparent 66%, rgba(15, 23, 42, 0.08) 100%)'
            : 'linear-gradient(180deg, rgba(4, 6, 12, 0.44) 0%, rgba(4, 6, 12, 0.14) 20%, transparent 34%), radial-gradient(ellipse 92% 90% at 50% 50%, transparent 64%, rgba(2, 4, 10, 0.24) 100%)'
        }}
      />

      {/* Layer 3: Subtle Cursor Luminance Aura (Animated A1 only, centered neutrally until pointer moves) */}
      {isKineticAnimated && <div className="theme-interactive-aura" />}

      <div className="theme-switch-wave" />
    </div>
  );
});
