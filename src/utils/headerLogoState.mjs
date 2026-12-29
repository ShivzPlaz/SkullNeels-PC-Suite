const RIM_VARIANT_MAP = {
  'forged-carbon': 'aero-notch',
  'white-ruby': 'diamond-facet',
  'gold-bronze': 'fluted-crown',
  'gold-sovereign': 'fluted-crown',
  'glass-clear-milk': 'prism-chamfer',
  'glass-smoked-satin': 'prism-chamfer',
  'glass-mica-milk': 'prism-chamfer',
  'doomsday-latveria': 'armored-hex',
  'doomsday-volcanic': 'armored-hex',
  'doomsday-bunker': 'armored-hex',
  matrix: 'arc-reticle',
  cyberpunk: 'arc-reticle',
  'spiderman-classic': 'arc-reticle',
  'spiderman-symbiote': 'arc-reticle',
  'spiderman-spiderverse': 'arc-reticle',
  'ironman-mark85': 'arc-reticle',
  'ironman-jarvis': 'arc-reticle',
  'ironman-stark': 'arc-reticle'
};

export const ALL_LOGO_THEME_IDS = Object.freeze(Object.keys(RIM_VARIANT_MAP));

/**
 * Classifies live PC memory pressure from real sysStats into a semantic health ring state.
 * Never fabricates a metric when telemetry is unavailable.
 */
export function resolveLogoHealthState(sysStats, isLight = false) {
  const rawPct = sysStats?.memUsagePercent;
  const pct = Number(rawPct);

  if (!sysStats || rawPct === null || rawPct === undefined || !Number.isFinite(pct) || pct <= 0) {
    return {
      level: 'pending',
      percent: null,
      color: isLight ? '#64748b' : '#94a3b8',
      ringOpacity: isLight ? 0.42 : 0.44,
      label: 'Monitoring',
      detail: 'Reading live system memory pressure'
    };
  }

  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  if (clamped >= 85) {
    return {
      level: 'high',
      percent: clamped,
      color: isLight ? '#be123c' : '#fb7185',
      ringOpacity: 0.94,
      label: 'High load',
      detail: `Memory ${clamped}% used`
    };
  }
  if (clamped >= 65) {
    return {
      level: 'moderate',
      percent: clamped,
      color: isLight ? '#b45309' : '#fbbf24',
      ringOpacity: 0.9,
      label: 'Moderate load',
      detail: `Memory ${clamped}% used`
    };
  }
  return {
    level: 'normal',
    percent: clamped,
    color: isLight ? '#047857' : '#34d399',
    ringOpacity: 0.88,
    label: 'Healthy',
    detail: `Memory ${clamped}% used`
  };
}

/**
 * Maps each of the 18 themes to a subtle machined outer bezel rim silhouette.
 */
export function resolveLogoRimVariant(themeId) {
  return RIM_VARIANT_MAP[themeId] || 'aero-notch';
}

/**
 * Returns whether the outer rim silhouette orbits continuously or gently breathes to keep cardinal geometry aligned.
 */
export function resolveLogoRimMotion(variant) {
  if (variant === 'diamond-facet' || variant === 'armored-hex') {
    return 'breathe';
  }
  return 'orbit';
}
