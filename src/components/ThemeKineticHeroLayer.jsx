import React, { useEffect, useState } from 'react';
import { getThemeCollectorConfig } from '../themes/themeCollectorConfig.mjs';
import { getThemeCollectorEmissionUrl, subscribeThemeArtLoaded } from '../themes/themeCollectorArt';
import ThemeKineticCanvas from './ThemeKineticCanvas';

/**
 * Smart Adaptive Glow Breathing Profiles (all 18 themes).
 * Zero inverted dim masks (no gray haze). Pure deep-black base artwork paired with
 * additive screen core emission, soft blurred HDR bloom halo, and anisotropic flow surge.
 */
const THEME_BREATH_PROFILES = {
  'forged-carbon': { emitPeak: 1.00, haloPeak: 0.78, haloBlur: '10px', sat: 1.46, breathDur: '5.0s', surgeDur: '5.4s', anisoAngle: '108deg' },
  'white-ruby': { emitPeak: 0.90, haloPeak: 0.62, haloBlur: '12px', sat: 1.72, breathDur: '4.8s', surgeDur: '5.8s', anisoAngle: '132deg' },
  'gold-bronze': { emitPeak: 0.98, haloPeak: 0.72, haloBlur: '11px', sat: 1.42, breathDur: '5.6s', surgeDur: '6.0s', anisoAngle: '122deg' },
  'gold-sovereign': { emitPeak: 0.96, haloPeak: 0.72, haloBlur: '11px', sat: 1.40, breathDur: '5.8s', surgeDur: '6.2s', anisoAngle: '128deg' },
  'glass-clear-milk': { emitPeak: 0.74, haloPeak: 0.48, haloBlur: '11px', sat: 1.52, breathDur: '6.0s', surgeDur: '6.4s', anisoAngle: '118deg' },
  'glass-smoked-satin': { emitPeak: 0.96, haloPeak: 0.68, haloBlur: '10px', sat: 1.42, breathDur: '5.4s', surgeDur: '5.8s', anisoAngle: '96deg' },
  'glass-mica-milk': { emitPeak: 0.72, haloPeak: 0.46, haloBlur: '11px', sat: 1.48, breathDur: '6.2s', surgeDur: '6.6s', anisoAngle: '114deg' },
  'doomsday-latveria': { emitPeak: 1.00, haloPeak: 0.82, haloBlur: '11px', sat: 1.50, breathDur: '5.2s', surgeDur: '5.6s', anisoAngle: '136deg' },
  'doomsday-volcanic': { emitPeak: 1.00, haloPeak: 0.86, haloBlur: '12px', sat: 1.54, breathDur: '5.4s', surgeDur: '5.0s', anisoAngle: '0deg' },
  'doomsday-bunker': { emitPeak: 1.00, haloPeak: 0.76, haloBlur: '10px', sat: 1.48, breathDur: '4.8s', surgeDur: '5.4s', anisoAngle: '105deg' },
  'matrix': { emitPeak: 0.98, haloPeak: 0.74, haloBlur: '9px', sat: 1.46, breathDur: '4.4s', surgeDur: '4.6s', anisoAngle: '180deg' },
  'cyberpunk': { emitPeak: 1.00, haloPeak: 0.84, haloBlur: '11px', sat: 1.58, breathDur: '3.9s', surgeDur: '4.2s', anisoAngle: '112deg' },
  'spiderman-classic': { emitPeak: 0.98, haloPeak: 0.72, haloBlur: '10px', sat: 1.48, breathDur: '4.6s', surgeDur: '5.0s', anisoAngle: '124deg' },
  'spiderman-symbiote': { emitPeak: 1.00, haloPeak: 0.78, haloBlur: '10px', sat: 1.42, breathDur: '5.0s', surgeDur: '5.2s', anisoAngle: '102deg' },
  'spiderman-spiderverse': { emitPeak: 1.00, haloPeak: 0.82, haloBlur: '10px', sat: 1.56, breathDur: '3.8s', surgeDur: '4.0s', anisoAngle: '130deg' },
  'ironman-mark85': { emitPeak: 1.00, haloPeak: 0.84, haloBlur: '11px', sat: 1.50, breathDur: '4.2s', surgeDur: '4.8s', anisoAngle: '110deg' },
  'ironman-jarvis': { emitPeak: 1.00, haloPeak: 0.78, haloBlur: '10px', sat: 1.48, breathDur: '4.0s', surgeDur: '4.6s', anisoAngle: '106deg' },
  'ironman-stark': { emitPeak: 0.98, haloPeak: 0.74, haloBlur: '10px', sat: 1.46, breathDur: '4.6s', surgeDur: '5.0s', anisoAngle: '180deg' }
};

function getBreathVars(themeId) {
  const p = THEME_BREATH_PROFILES[themeId] || THEME_BREATH_PROFILES['forged-carbon'];
  return {
    '--sn-emit-peak': String(p.emitPeak),
    '--sn-halo-peak': String(p.haloPeak),
    '--sn-halo-blur': p.haloBlur,
    '--sn-emit-sat': String(p.sat),
    '--sn-breath-dur': p.breathDur,
    '--sn-surge-dur': p.surgeDur,
    '--sn-aniso-angle': p.anisoAngle
  };
}

/**
 * Animated Option A1 — Vivid Pure-Black HDR Core Glow + Outward Bloom Halo + Anisotropic Flow.
 *
 * Uses each theme's 1:1 pre-baked emission map directly via pure screen blend on dark themes
 * (black = 100% transparent, zero gray haze) and hue-preserving multiply on light themes:
 *   1) Layer A (core glow) breathes vividly from deep rest to full HDR peak.
 *   2) Layer A2 (bloom halo) radiates soft outward colored light in sync (cached GPU blur, opacity-only).
 *   3) Layer B (anisotropic surge) flows along each theme's light direction with seamless 0->peak->0 fades.
 *   4) Layer C (kinetic canvas) adds bespoke subtle particles/rain/embers.
 * Auto-freezes cleanly to 0% GPU/CPU during fullscreen games (visualSleep).
 */
export default React.memo(function ThemeKineticHeroLayer({ themeId = 'forged-carbon', emitUrl: emitUrlProp = null }) {
  const cfg = getThemeCollectorConfig(themeId);
  const [, setArtRev] = useState(0);
  const emitUrl = emitUrlProp || getThemeCollectorEmissionUrl(themeId);
  useEffect(() => {
    if (emitUrl) return undefined;
    return subscribeThemeArtLoaded(() => setArtRev((n) => n + 1));
  }, [themeId, emitUrl]);
  const surgeMode = cfg.emitSurgeMode || 'orbital-sweep';
  const breathVars = getBreathVars(themeId);

  return (
    <div
      data-kinetic-hero={themeId}
      data-emit-surge-mode={surgeMode}
      data-adaptive-glow="true"
      aria-hidden="true"
      style={breathVars}
      className="theme-kinetic-hero-layer absolute inset-0 pointer-events-none overflow-hidden"
    >
      {/* Layer A: Vivid pixel-exact core emissive breathing */}
      {emitUrl && (
        <img
          src={emitUrl}
          alt=""
          decoding="async"
          referrerPolicy="no-referrer"
          data-emission-map={themeId}
          className={`theme-emission-plate a1-emit-base absolute inset-0 w-full h-full object-cover ${
            cfg.isLight ? 'theme-emission-light' : 'theme-emission-screen'
          }`}
        />
      )}

      {/* Layer A2: Soft outward radiant HDR bloom halo (opacity-only GPU animation) */}
      {emitUrl && (
        <img
          src={emitUrl}
          alt=""
          decoding="async"
          referrerPolicy="no-referrer"
          data-emission-halo={themeId}
          className={`theme-emission-plate a1-emit-halo absolute inset-0 w-full h-full object-cover ${
            cfg.isLight ? 'theme-emission-halo-light' : 'theme-emission-halo-dark'
          }`}
        />
      )}

      {/* Layer B: Anisotropic directional traveling surge over ONLY the exact emissive pixels */}
      {emitUrl && (
        <img
          src={emitUrl}
          alt=""
          decoding="async"
          referrerPolicy="no-referrer"
          data-emission-surge={surgeMode}
          className={`theme-emission-plate theme-emit-surge theme-emit-surge-${surgeMode} absolute inset-0 w-full h-full object-cover ${
            cfg.isLight ? 'theme-emission-light' : 'theme-emission-screen'
          }`}
        />
      )}

      {/* Layer C: Bespoke 18-Theme Real-Time Kinetic Canvas (locked via exact object-cover coordinates) */}
      <ThemeKineticCanvas themeId={themeId} active />
    </div>
  );
});

/**
 * Static Option S1 — Vivid Pure-Black Emissive Breathing Glow ONLY.
 * Zero gray haze, zero particles, zero sweeping.
 * ONLY the real glowing features breathe smoothly on a GPU opacity-only loop.
 */
export const ThemeStaticEmblemGlow = React.memo(function ThemeStaticEmblemGlow({ themeId = 'forged-carbon', emitUrl: emitUrlProp = null }) {
  const cfg = getThemeCollectorConfig(themeId);
  const [, setArtRev] = useState(0);
  const emitUrl = emitUrlProp || getThemeCollectorEmissionUrl(themeId);
  useEffect(() => {
    if (emitUrl) return undefined;
    return subscribeThemeArtLoaded(() => setArtRev((n) => n + 1));
  }, [themeId, emitUrl]);
  const breathVars = getBreathVars(themeId);

  return (
    <div
      data-static-emblem-glow={themeId}
      data-adaptive-glow="true"
      aria-hidden="true"
      style={breathVars}
      className="theme-static-emblem-glow absolute inset-0 pointer-events-none overflow-hidden"
    >
      {emitUrl && (
        <img
          src={emitUrl}
          alt=""
          decoding="async"
          referrerPolicy="no-referrer"
          data-emission-map={themeId}
          className={`theme-emission-plate s1-emblem-breathe absolute inset-0 w-full h-full object-cover ${
            cfg.isLight ? 'theme-emission-light' : 'theme-emission-screen'
          }`}
        />
      )}
      {emitUrl && (
        <img
          src={emitUrl}
          alt=""
          decoding="async"
          referrerPolicy="no-referrer"
          data-emission-halo={themeId}
          className={`theme-emission-plate s1-emblem-halo absolute inset-0 w-full h-full object-cover ${
            cfg.isLight ? 'theme-emission-halo-light' : 'theme-emission-halo-dark'
          }`}
        />
      )}
    </div>
  );
});
