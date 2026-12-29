/**
 * Pure SVG smooth path math utilities for real-time telemetry HUD graphs.
 * Fixed-topology resampling keeps cubic Bezier command counts constant so
 * every tick morphs smoothly without snapping when sample counts grow.
 */

export const DEFAULT_PATH_POINTS = 28;

/**
 * Linearly resample an array of numeric samples onto `count` evenly spaced Y positions.
 * @param {number[]} samples
 * @param {object} opts
 * @returns {number[]}
 */
export function resampleSeriesY(samples, {
  count = DEFAULT_PATH_POINTS,
  height = 62,
  padY = 6,
  minVal = 0,
  maxVal = 100
} = {}) {
  const safeCount = Math.max(2, Math.floor(count));
  const yTop = padY;
  const yBottom = Math.max(padY + 1, height - padY);
  const innerH = yBottom - yTop;
  const out = new Array(safeCount);
  const len = Array.isArray(samples) ? samples.length : 0;

  if (len === 0) {
    for (let k = 0; k < safeCount; k += 1) out[k] = yBottom;
    return out;
  }

  const span = Math.max(1e-6, maxVal - minVal);
  if (len === 1) {
    const norm = Math.max(0, Math.min(1, (samples[0] - minVal) / span));
    const y = yBottom - norm * innerH;
    for (let k = 0; k < safeCount; k += 1) out[k] = y;
    return out;
  }

  for (let j = 0; j < safeCount; j += 1) {
    const t = (j / (safeCount - 1)) * (len - 1);
    const i0 = Math.floor(t);
    const i1 = Math.min(len - 1, i0 + 1);
    const frac = t - i0;
    const val = samples[i0] + (samples[i1] - samples[i0]) * frac;
    const norm = Math.max(0, Math.min(1, (val - minVal) / span));
    out[j] = yBottom - norm * innerH;
  }
  return out;
}

/**
 * Build clamped Catmull-Rom cubic Bezier line & closed area SVG paths from Y coordinates.
 * @param {number[]} ys
 * @param {object} opts
 * @returns {{ line: string, area: string, lastX: number, lastY: number }}
 */
export function buildSmoothPathsFromY(ys, {
  width = 260,
  height = 62,
  padX = 4,
  padY = 6
} = {}) {
  const n = Array.isArray(ys) ? ys.length : 0;
  const yTop = padY;
  const yBottom = Math.max(padY + 1, height - padY);
  const innerW = Math.max(10, width - padX * 2);

  if (n < 2) {
    const flatLine = `M${padX},${yBottom} L${padX + innerW},${yBottom}`;
    return {
      line: flatLine,
      area: `${flatLine} L${padX + innerW},${height} L${padX},${height} Z`,
      lastX: padX + innerW,
      lastY: yBottom
    };
  }

  const step = innerW / (n - 1);
  let d = `M${padX.toFixed(1)},${ys[0].toFixed(1)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const p0y = i > 0 ? ys[i - 1] : ys[i];
    const p1x = padX + i * step;
    const p1y = ys[i];
    const p2x = padX + (i + 1) * step;
    const p2y = ys[i + 1];
    const p3y = i + 2 < n ? ys[i + 2] : ys[i + 1];

    const c1x = p1x + step / 3;
    const c2x = p2x - step / 3;
    const c1y = Math.max(yTop, Math.min(yBottom, p1y + (p2y - p0y) / 6));
    const c2y = Math.max(yTop, Math.min(yBottom, p2y - (p3y - p1y) / 6));
    d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2x.toFixed(1)},${p2y.toFixed(1)}`;
  }

  const lastX = Number((padX + innerW).toFixed(1));
  const lastY = Number(ys[n - 1].toFixed(1));
  return {
    line: d,
    area: `${d} L${lastX},${height} L${padX.toFixed(1)},${height} Z`,
    lastX,
    lastY
  };
}

/**
 * Exponentially ease current Y array toward target Y array.
 * Returns `{ next, moving }` so callers stop rAF once delta <= epsilon (0% idle CPU).
 */
export function stepLerpArray(cur, target, factor = 0.28, epsilon = 0.14) {
  if (!Array.isArray(target) || target.length === 0) {
    return { next: [], moving: false };
  }
  if (!Array.isArray(cur) || cur.length !== target.length) {
    return { next: target.slice(), moving: false };
  }
  const f = Math.max(0.01, Math.min(1, factor));
  const next = new Array(target.length);
  let moving = false;
  for (let i = 0; i < target.length; i += 1) {
    const diff = target[i] - cur[i];
    if (Math.abs(diff) > epsilon) {
      next[i] = cur[i] + diff * f;
      moving = true;
    } else {
      next[i] = target[i];
    }
  }
  return { next, moving };
}

/**
 * Map Frame Generation strength (2x-6x) to seamless SVG pulse animation duration in seconds.
 * Higher multipliers sweep faster for instant visual differentiation.
 */
export function computeFgFlowDurationSec(multiplier) {
  const m = Number(multiplier);
  if (!Number.isFinite(m) || m < 2) return 1.7;
  const clamped = Math.max(2, Math.min(6, m));
  const duration = 1.7 - ((clamped - 2) / 4) * 0.85;
  return Number(duration.toFixed(2));
}

export const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

export const DEFAULT_GRAPH_THEME = Object.freeze({
  curveColor: '',
  pulseColor: '#fde047',
  gridColor: '#ffffff',
  gridOpacity: 0.12
});

export const GRAPH_THEME_PRESETS = Object.freeze([
  Object.freeze({ id: 'auto', label: 'Auto', curveColor: '', pulseColor: '#fde047', gridColor: '#ffffff', gridOpacity: 0.12 }),
  Object.freeze({ id: 'cyan', label: 'Cyber Cyan', curveColor: '#22d3ee', pulseColor: '#facc15', gridColor: '#22d3ee', gridOpacity: 0.22 }),
  Object.freeze({ id: 'ember', label: 'Forge Ember', curveColor: '#fb923c', pulseColor: '#fde047', gridColor: '#f97316', gridOpacity: 0.22 }),
  Object.freeze({ id: 'emerald', label: 'Emerald Sync', curveColor: '#34d399', pulseColor: '#a7f3d0', gridColor: '#10b981', gridOpacity: 0.22 }),
  Object.freeze({ id: 'violet', label: 'Neon Violet', curveColor: '#a78bfa', pulseColor: '#f472b6', gridColor: '#8b5cf6', gridOpacity: 0.24 })
]);

export function normalizeHexColor(val, fallback = '') {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim().toLowerCase();
  if (!trimmed) return '';
  return HEX_COLOR_RE.test(trimmed) ? trimmed : fallback;
}

export function hexToRgba(hex, alpha = 1) {
  const clean = normalizeHexColor(hex, '#22d3ee');
  const a = Math.max(0, Math.min(1, Number.isFinite(Number(alpha)) ? Number(alpha) : 1));
  const r = parseInt(clean.slice(1, 3), 16);
  const g = parseInt(clean.slice(3, 5), 16);
  const b = parseInt(clean.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${Number(a.toFixed(2))})`;
}

export function normalizeGraphTheme(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawCurve = typeof src.curveColor === 'string' ? src.curveColor.trim().toLowerCase() : '';
  const curveColor = rawCurve === '' ? '' : normalizeHexColor(rawCurve, DEFAULT_GRAPH_THEME.curveColor);
  const pulseColor = normalizeHexColor(src.pulseColor, DEFAULT_GRAPH_THEME.pulseColor) || DEFAULT_GRAPH_THEME.pulseColor;
  const gridColor = normalizeHexColor(src.gridColor, DEFAULT_GRAPH_THEME.gridColor) || DEFAULT_GRAPH_THEME.gridColor;
  const rawOp = Number(src.gridOpacity);
  const gridOpacity = Number.isFinite(rawOp)
    ? Number(Math.max(0.04, Math.min(0.65, rawOp)).toFixed(2))
    : DEFAULT_GRAPH_THEME.gridOpacity;
  return { curveColor, pulseColor, gridColor, gridOpacity };
}

export function getGraphThemeGridRgba(theme) {
  const norm = normalizeGraphTheme(theme);
  return hexToRgba(norm.gridColor, norm.gridOpacity);
}

