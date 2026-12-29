import { useEffect, useRef, useState } from 'react';
import { Activity, Cpu, Thermometer, HardDrive, Sparkles, Palette, RotateCcw } from 'lucide-react';
import {
  DEFAULT_PATH_POINTS,
  DEFAULT_GRAPH_THEME,
  GRAPH_THEME_PRESETS,
  resampleSeriesY,
  buildSmoothPathsFromY,
  stepLerpArray,
  computeFgFlowDurationSec,
  normalizeGraphTheme,
  getGraphThemeGridRgba,
  hexToRgba
} from '../../utils/telemetryGraphPaths.mjs';

const MAX_SAMPLES = 60;
const CHART_W = 260;
const CHART_H = 62;
const PAD_X = 4;
const PAD_Y = 6;
const STORAGE_KEY = 'sn_fg_graph_theme_v1';

function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function loadSavedGraphTheme() {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_GRAPH_THEME };
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_GRAPH_THEME };
    return normalizeGraphTheme(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_GRAPH_THEME };
  }
}

function buildSmoothPaths(ys) {
  return buildSmoothPathsFromY(ys, { width: CHART_W, height: CHART_H, padX: PAD_X, padY: PAD_Y });
}

function AreaTrendChart({
  id,
  label,
  values = [],
  unit = '',
  maxBound = 100,
  minBound = 0,
  stroke = '#22d3ee',
  accentTextClass = 'text-cyan-300',
  accentColorStyle = undefined,
  subtitle = '',
  headerBadge = null,
  fgFlowActive = false,
  fgMultiplier = 2,
  pulseColor = '#fde047',
  gridStroke = 'rgba(255,255,255,0.12)',
  formatValue = (v) => `${Math.round(v)}${unit}`,
  icon: Icon = Activity,
  hint = ''
}) {
  const clean = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  const latest = clean.length > 0 ? clean[clean.length - 1] : null;
  const minVal = clean.length > 0 ? Math.min(...clean) : null;
  const maxVal = clean.length > 0 ? Math.max(...clean) : null;

  const dynMin = clean.length > 0 ? Math.min(minBound, ...clean) : minBound;
  const dynMax = clean.length > 0 ? Math.max(maxBound, ...clean) : maxBound;
  const innerH = CHART_H - PAD_Y * 2;
  const gradId = `sn-live-trend-${id}`;
  const scanGradId = `sn-live-scan-${id}`;
  const clipId = `sn-live-clip-${id}`;

  const areaRef = useRef(null);
  const glowRef = useRef(null);
  const lineRef = useRef(null);
  const fgPulseRef = useRef(null);
  const pingRef = useRef(null);
  const dotRef = useRef(null);

  const animRef = useRef({
    cur: null,
    target: null,
    rafId: 0,
    lastTs: 0
  });

  // Fixed-topology rAF morphing directly on SVG nodes (0 React re-renders per frame)
  useEffect(() => {
    if (clean.length < 2) {
      if (animRef.current.rafId) {
        cancelAnimationFrame(animRef.current.rafId);
        animRef.current.rafId = 0;
      }
      animRef.current.cur = null;
      animRef.current.target = null;
      return undefined;
    }

    const targetY = resampleSeriesY(clean, {
      count: DEFAULT_PATH_POINTS,
      height: CHART_H,
      padY: PAD_Y,
      minVal: dynMin,
      maxVal: dynMax
    });

    const applyPaths = (ys) => {
      const built = buildSmoothPaths(ys);
      if (areaRef.current) areaRef.current.setAttribute('d', built.area);
      if (glowRef.current) glowRef.current.setAttribute('d', built.line);
      if (lineRef.current) lineRef.current.setAttribute('d', built.line);
      if (fgPulseRef.current) fgPulseRef.current.setAttribute('d', built.line);
      if (pingRef.current) {
        pingRef.current.setAttribute('cx', String(built.lastX));
        pingRef.current.setAttribute('cy', String(built.lastY));
      }
      if (dotRef.current) {
        dotRef.current.setAttribute('cx', String(built.lastX));
        dotRef.current.setAttribute('cy', String(built.lastY));
      }
    };

    const st = animRef.current;
    st.target = targetY;

    const rootMode = typeof document !== 'undefined' ? document.documentElement?.dataset?.visualMode : '';
    const disableMotion = prefersReducedMotion() || rootMode === 'lite' || rootMode === 'reduced_motion';

    if (disableMotion || !st.cur || st.cur.length !== targetY.length || typeof requestAnimationFrame !== 'function') {
      st.cur = targetY.slice();
      applyPaths(st.cur);
      return undefined;
    }

    const tick = (ts) => {
      st.rafId = 0;
      const now = typeof ts === 'number' && Number.isFinite(ts) ? ts : Date.now();
      const dt = st.lastTs > 0 ? Math.min(80, Math.max(8, now - st.lastTs)) : 16;
      st.lastTs = now;
      const factor = 1 - Math.exp(-dt / 90);
      const res = stepLerpArray(st.cur, st.target, factor, 0.14);
      st.cur = res.next;
      applyPaths(st.cur);
      if (res.moving) {
        st.rafId = requestAnimationFrame(tick);
      } else {
        st.lastTs = 0;
      }
    };

    if (!st.rafId) {
      st.rafId = requestAnimationFrame(tick);
    }

    return undefined;
  });

  useEffect(() => () => {
    if (animRef.current.rafId) {
      cancelAnimationFrame(animRef.current.rafId);
      animRef.current.rafId = 0;
    }
  }, []);

  const initialY = clean.length >= 2
    ? resampleSeriesY(clean, {
      count: DEFAULT_PATH_POINTS,
      height: CHART_H,
      padY: PAD_Y,
      minVal: dynMin,
      maxVal: dynMax
    })
    : [];
  const initialPaths = buildSmoothPaths(initialY);
  const flowDurSec = computeFgFlowDurationSec(fgMultiplier);

  return (
    <div
      data-testid={`live-trend-${id}`}
      data-fg-flow={fgFlowActive ? 'active' : 'off'}
      className="chrono-well border border-white/10 rounded-xl p-3 space-y-2"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Icon className={`w-3.5 h-3.5 shrink-0 ${accentTextClass}`} style={accentColorStyle} />
          <span className="text-[10.5px] font-mono font-bold uppercase tracking-wider text-slate-200 truncate">
            {label}
          </span>
          {hint && (
            <span
              title={hint}
              aria-label={`${label} explanation`}
              className="inline-flex shrink-0 text-slate-400 hover:text-slate-200 cursor-help text-[9.5px] font-mono font-bold w-3.5 h-3.5 rounded-full border border-white/15 items-center justify-center leading-none"
            >
              ?
            </span>
          )}
          {headerBadge}
        </div>
        <span
          className={`text-sm font-mono font-extrabold tabular-nums shrink-0 ${accentTextClass}`}
          style={accentColorStyle}
        >
          {latest !== null ? formatValue(latest) : `--${unit}`}
        </span>
      </div>

      <div className="rounded-lg bg-black/45 border border-white/[0.06] px-1.5 py-1">
        {clean.length >= 2 ? (
          <svg
            role="img"
            aria-label={`${label} live trend`}
            viewBox={`0 0 ${CHART_W} ${CHART_H}`}
            className="w-full h-14 overflow-visible"
            preserveAspectRatio="none"
            data-smooth="on"
          >
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={stroke} stopOpacity="0.34" />
                <stop offset="100%" stopColor={stroke} stopOpacity="0.02" />
              </linearGradient>
              <linearGradient id={scanGradId} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor={pulseColor} stopOpacity="0" />
                <stop offset="50%" stopColor={pulseColor} stopOpacity="0.22" />
                <stop offset="100%" stopColor={pulseColor} stopOpacity="0" />
              </linearGradient>
              <clipPath id={clipId}>
                <rect x="0" y="0" width={CHART_W} height={CHART_H} />
              </clipPath>
            </defs>
            <line
              className="sn-grid-line-pulse sn-grid-line-pulse--1"
              x1={PAD_X}
              y1={PAD_Y + innerH * 0.25}
              x2={CHART_W - PAD_X}
              y2={PAD_Y + innerH * 0.25}
              stroke={gridStroke}
              strokeDasharray="2 4"
              strokeWidth="0.75"
              data-grid-line="true"
            />
            <line
              className="sn-grid-line-pulse sn-grid-line-pulse--2"
              x1={PAD_X}
              y1={PAD_Y + innerH / 2}
              x2={CHART_W - PAD_X}
              y2={PAD_Y + innerH / 2}
              stroke={gridStroke}
              strokeDasharray="3 3"
              strokeWidth="1"
              data-grid-line="true"
            />
            <line
              className="sn-grid-line-pulse sn-grid-line-pulse--3"
              x1={PAD_X}
              y1={PAD_Y + innerH * 0.75}
              x2={CHART_W - PAD_X}
              y2={PAD_Y + innerH * 0.75}
              stroke={gridStroke}
              strokeDasharray="2 4"
              strokeWidth="0.75"
              data-grid-line="true"
            />
            {fgFlowActive && (
              <g clipPath={`url(#${clipId})`}>
                <rect
                  className="sn-fg-scan-sweep"
                  x="0"
                  y="0"
                  width={CHART_W}
                  height={CHART_H}
                  fill={`url(#${scanGradId})`}
                />
              </g>
            )}
            <path ref={areaRef} d={initialPaths.area} fill={`url(#${gradId})`} />
            <path
              ref={glowRef}
              d={initialPaths.line}
              fill="none"
              stroke={hexToRgba(stroke, 0.3)}
              strokeWidth="4.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              ref={lineRef}
              d={initialPaths.line}
              fill="none"
              stroke={stroke}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {fgFlowActive && (
              <path
                ref={fgPulseRef}
                data-testid={`live-trend-${id}-fg-pulse`}
                className="sn-fg-flow-pulse"
                pathLength="100"
                d={initialPaths.line}
                stroke={pulseColor}
                strokeWidth="2.2"
                style={{ '--sn-fg-flow-dur': `${flowDurSec}s` }}
              />
            )}
            <circle
              ref={pingRef}
              cx={initialPaths.lastX}
              cy={initialPaths.lastY}
              r="5"
              fill={stroke}
              opacity="0.25"
              className="animate-ping"
              style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
            />
            <circle
              ref={dotRef}
              cx={initialPaths.lastX}
              cy={initialPaths.lastY}
              r="2.8"
              fill="#ffffff"
              stroke={stroke}
              strokeWidth="1.4"
            />
          </svg>
        ) : (
          <div className="relative h-14 rounded-lg overflow-hidden flex flex-col items-center justify-center gap-1 select-none">
            <svg viewBox="0 0 240 48" className="absolute inset-0 w-full h-full opacity-45 pointer-events-none" aria-hidden="true">
              <line x1="0" y1="12" x2="240" y2="12" stroke="rgba(255,255,255,0.08)" strokeDasharray="3 4" />
              <line x1="0" y1="24" x2="240" y2="24" stroke={stroke} strokeOpacity="0.32" strokeDasharray="4 4" />
              <line x1="0" y1="36" x2="240" y2="36" stroke="rgba(255,255,255,0.08)" strokeDasharray="3 4" />
              <circle cx="120" cy="24" r="2.2" fill={stroke} opacity="0.8" />
            </svg>
            <div className="relative flex items-center gap-1.5 text-[10px] font-mono text-slate-300">
              <span
                className="w-1.5 h-1.5 rounded-full animate-pulse"
                style={{ backgroundColor: stroke }}
                aria-hidden="true"
              />
              <span>Listening for live telemetry ({clean.length}/2)</span>
            </div>
            <span className="relative text-[9px] font-mono text-slate-500">
              Open a game or wait one poll tick to begin tracing
            </span>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400 tabular-nums">
        <span className="truncate">{subtitle || `${clean.length}/${MAX_SAMPLES} samples`}</span>
        <span className="shrink-0 whitespace-nowrap">
          {minVal !== null && maxVal !== null
            ? `${formatValue(minVal)}–${formatValue(maxVal)}`
            : 'No samples'}
        </span>
      </div>
    </div>
  );
}

export default function LiveTelemetryTrendCharts({
  hwStats = null,
  graphTheme = null,
  onChangeGraphTheme = null
}) {
  const bufRef = useRef({
    frameTimeMs: [],
    vramPct: [],
    gpuTemp: [],
    cpuTemp: [],
    lastSig: ''
  });
  const [series, setSeries] = useState({ frameTimeMs: [], vramPct: [], gpuTemp: [], cpuTemp: [] });
  const [localTheme, setLocalTheme] = useState(loadSavedGraphTheme);

  const activeTheme = normalizeGraphTheme(graphTheme || localTheme);
  const gridStroke = getGraphThemeGridRgba(activeTheme);

  const updateGraphTheme = (patch) => {
    const next = normalizeGraphTheme({ ...activeTheme, ...patch });
    setLocalTheme(next);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      }
    } catch {}
    onChangeGraphTheme?.(next);
  };

  useEffect(() => {
    if (!hwStats || typeof hwStats !== 'object') return;
    const rawFps = Number(hwStats.fps);
    const rawFt = Number(hwStats.avgFrameTimeMs);
    const ftVal = Number.isFinite(rawFt) && rawFt > 0 && rawFt <= 200
      ? rawFt
      : (Number.isFinite(rawFps) && rawFps > 0 ? Math.min(200, Math.max(1, 1000 / rawFps)) : NaN);

    const rawVramPct = Number(hwStats.vramPercent);
    const hasVramTotal = Number(hwStats.vramTotalGB) > 0 && Number.isFinite(Number(hwStats.vramTotalGB));
    const derivedVramPct = hasVramTotal && Number.isFinite(Number(hwStats.vramUsedGB))
      ? Math.max(0, Math.min(100, (Number(hwStats.vramUsedGB) / Number(hwStats.vramTotalGB)) * 100))
      : NaN;
    const vramPctVal = Number.isFinite(rawVramPct) && rawVramPct >= 0
      ? rawVramPct
      : derivedVramPct;
    const gpuTempVal = Number(hwStats.gpuTemp);
    const cpuTempVal = Number(hwStats.cpuTemp);

    const tickKey = `${hwStats.updatedAt || ''}|${Number.isFinite(ftVal) ? ftVal.toFixed(1) : 'x'}|${Number.isFinite(vramPctVal) ? vramPctVal.toFixed(1) : 'x'}|${Number.isFinite(gpuTempVal) ? gpuTempVal.toFixed(1) : 'x'}|${Number.isFinite(cpuTempVal) ? cpuTempVal.toFixed(1) : 'x'}`;
    if (tickKey === bufRef.current.lastSig) return;
    bufRef.current.lastSig = tickKey;

    let changed = false;
    if (Number.isFinite(ftVal) && ftVal > 0 && ftVal <= 200) {
      bufRef.current.frameTimeMs = [...bufRef.current.frameTimeMs.slice(-(MAX_SAMPLES - 1)), ftVal];
      changed = true;
    }
    if (Number.isFinite(vramPctVal) && vramPctVal >= 0 && vramPctVal <= 100) {
      bufRef.current.vramPct = [...bufRef.current.vramPct.slice(-(MAX_SAMPLES - 1)), vramPctVal];
      changed = true;
    }
    if (Number.isFinite(gpuTempVal) && gpuTempVal > 0 && gpuTempVal <= 125) {
      bufRef.current.gpuTemp = [...bufRef.current.gpuTemp.slice(-(MAX_SAMPLES - 1)), gpuTempVal];
      changed = true;
    }
    if (Number.isFinite(cpuTempVal) && cpuTempVal > 0 && cpuTempVal <= 125) {
      bufRef.current.cpuTemp = [...bufRef.current.cpuTemp.slice(-(MAX_SAMPLES - 1)), cpuTempVal];
      changed = true;
    }

    if (changed) {
      setSeries({
        frameTimeMs: bufRef.current.frameTimeMs,
        vramPct: bufRef.current.vramPct,
        gpuTemp: bufRef.current.gpuTemp,
        cpuTemp: bufRef.current.cpuTemp
      });
    }
  }, [hwStats]);

  const vramUsed = Number(hwStats?.vramUsedGB);
  const vramTotal = Number(hwStats?.vramTotalGB);
  const vramSubtitle = Number.isFinite(vramUsed) && Number.isFinite(vramTotal) && vramTotal > 0
    ? `${vramUsed.toFixed(1)} / ${vramTotal.toFixed(1)} GB`
    : 'GPU Memory';

  const fpsVal = Number(hwStats?.fps);
  const hasFps = Number.isFinite(fpsVal) && fpsVal > 0;
  const renderedVal = Number(hwStats?.renderedFps);
  const hasRendered = Number.isFinite(renderedVal) && renderedVal > 0;
  const rawMult = Number(hwStats?.fgMultiplier);
  const derivedMult = hasFps && hasRendered ? Math.round(fpsVal / renderedVal) : 1;
  const fgMult = Number.isFinite(rawMult) && rawMult >= 2 ? Math.round(rawMult) : derivedMult;
  const fgUnavailable = Boolean(
    hwStats?.fgUnavailable === true
    || hwStats?.telemetryBinaryValid === false
    || (hwStats?.telemetryBinaryStale === true && !hwStats?.frameGenActive)
  );
  const fgActive = Boolean(hasFps && !fgUnavailable && (hwStats?.frameGenActive === true || fgMult >= 2));

  const pacingStroke = activeTheme.curveColor || (fgActive ? '#facc15' : '#22d3ee');
  const pacingAccentStyle = activeTheme.curveColor ? { color: activeTheme.curveColor } : undefined;
  const isDefaultTheme = (
    activeTheme.curveColor === DEFAULT_GRAPH_THEME.curveColor
    && activeTheme.pulseColor === DEFAULT_GRAPH_THEME.pulseColor
    && activeTheme.gridColor === DEFAULT_GRAPH_THEME.gridColor
    && activeTheme.gridOpacity === DEFAULT_GRAPH_THEME.gridOpacity
  );

  const pacingSubtitle = fgUnavailable
    ? 'FG unavailable'
    : fgActive && hasRendered
      ? `${Math.round(renderedVal)} → ${Math.round(fpsVal)} FPS`
      : hasFps
        ? `Native ${Math.round(fpsVal)} FPS`
        : 'Frame pacing';

  const pacingBadge = fgActive ? (
    <span className="rounded border border-amber-400/45 bg-amber-950/60 px-1.5 py-0.5 text-[9px] font-mono font-bold text-amber-200 uppercase shrink-0">
      FG {Math.max(2, Math.min(6, fgMult))}x
    </span>
  ) : fgUnavailable ? (
    <span className="rounded border border-amber-500/40 bg-amber-950/50 px-1.5 py-0.5 text-[9px] font-mono font-bold text-amber-300 uppercase shrink-0">
      FG N/A
    </span>
  ) : null;

  return (
    <section
      data-testid="live-telemetry-trends"
      aria-label="Real-time frame pacing, GPU VRAM and temperature trend graphs"
      className="chrono-plate rounded-2xl p-4 sm:p-5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-[var(--accent-text)]" />
          <h3 className="text-sm font-extrabold uppercase tracking-wider text-white">
            Live Frame Gen, VRAM &amp; Thermal Trends
          </h3>
        </div>
        <span className="text-[10px] font-mono text-slate-400">
          Rolling {MAX_SAMPLES}-sample user-mode window · Smooth rAF Bezier curves
        </span>
      </div>

      {/* Real-Time SVG Chart Color Customization Strip */}
      <div
        data-testid="fg-graph-theme-controls"
        className="chrono-well border border-white/10 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-slate-300 mr-1">
            <Palette className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
            <span>Chart Theme</span>
          </span>
          {GRAPH_THEME_PRESETS.map((preset) => {
            const active = (
              activeTheme.curveColor === preset.curveColor
              && activeTheme.pulseColor === preset.pulseColor
              && activeTheme.gridColor === preset.gridColor
              && activeTheme.gridOpacity === preset.gridOpacity
            );
            const swatch = preset.curveColor || '#22d3ee';
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={active}
                onClick={() => updateGraphTheme({
                  curveColor: preset.curveColor,
                  pulseColor: preset.pulseColor,
                  gridColor: preset.gridColor,
                  gridOpacity: preset.gridOpacity
                })}
                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[10px] font-mono font-bold cursor-pointer transition whitespace-nowrap ${
                  active
                    ? 'border-cyan-400/70 bg-cyan-950/35 text-white'
                    : 'border-white/10 bg-black/30 text-slate-300 hover:border-white/25 hover:text-white'
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ background: preset.curveColor ? swatch : 'linear-gradient(135deg, #22d3ee 0%, #facc15 100%)' }}
                />
                <span>{preset.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3 font-mono text-[10px]">
          <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
            <span>Curve</span>
            <input
              type="color"
              aria-label="Frame generation curve color"
              data-testid="fg-curve-color-input"
              value={activeTheme.curveColor || '#facc15'}
              onChange={(e) => updateGraphTheme({ curveColor: e.target.value })}
              className="w-5 h-5 rounded border border-white/20 bg-transparent cursor-pointer p-0"
            />
          </label>
          <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
            <span>FG Pulse</span>
            <input
              type="color"
              aria-label="Frame generation pulse color"
              data-testid="fg-pulse-color-input"
              value={activeTheme.pulseColor}
              onChange={(e) => updateGraphTheme({ pulseColor: e.target.value })}
              className="w-5 h-5 rounded border border-white/20 bg-transparent cursor-pointer p-0"
            />
          </label>
          <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
            <span>Grid</span>
            <input
              type="color"
              aria-label="Telemetry chart grid line color"
              data-testid="fg-grid-color-input"
              value={activeTheme.gridColor}
              onChange={(e) => updateGraphTheme({ gridColor: e.target.value })}
              className="w-5 h-5 rounded border border-white/20 bg-transparent cursor-pointer p-0"
            />
          </label>
          <label className="inline-flex items-center gap-1.5 text-slate-300">
            <span>Alpha</span>
            <input
              type="range"
              min="0.04"
              max="0.65"
              step="0.02"
              aria-label="Telemetry chart grid line opacity"
              data-testid="fg-grid-opacity-slider"
              value={activeTheme.gridOpacity}
              onChange={(e) => updateGraphTheme({ gridOpacity: Number(e.target.value) })}
              className="w-16 accent-cyan-400 cursor-pointer h-1.5"
            />
            <span className="text-slate-400 w-7 tabular-nums text-right">
              {Math.round(activeTheme.gridOpacity * 100)}%
            </span>
          </label>
          <button
            type="button"
            disabled={isDefaultTheme}
            onClick={() => updateGraphTheme(DEFAULT_GRAPH_THEME)}
            aria-label="Reset chart colors to default"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-white/10 bg-black/30 text-slate-300 hover:text-white hover:border-white/25 cursor-pointer transition disabled:opacity-40 disabled:cursor-default"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        <AreaTrendChart
          id="frame-pacing"
          label="Frame Pacing"
          values={series.frameTimeMs}
          unit="ms"
          minBound={4}
          maxBound={24}
          stroke={pacingStroke}
          accentTextClass={activeTheme.curveColor ? '' : (fgActive ? 'text-amber-300' : 'text-cyan-300')}
          accentColorStyle={pacingAccentStyle}
          subtitle={pacingSubtitle}
          headerBadge={pacingBadge}
          fgFlowActive={fgActive}
          fgMultiplier={fgMult}
          pulseColor={activeTheme.pulseColor}
          gridStroke={gridStroke}
          formatValue={(v) => `${v.toFixed(1)}ms`}
          icon={Sparkles}
          hint="Time between frames in milliseconds. Lower and flatter means smoother motion — 16.7ms is 60 FPS and 8.3ms is 120 FPS."
        />
        <AreaTrendChart
          id="vram"
          label="GPU VRAM"
          values={series.vramPct}
          unit="%"
          minBound={0}
          maxBound={100}
          stroke="#22d3ee"
          accentTextClass="text-cyan-300"
          subtitle={vramSubtitle}
          gridStroke={gridStroke}
          icon={HardDrive}
          hint="How full your graphics card memory is. Staying below 90% prevents textures from swapping out and causing stutters."
        />
        <AreaTrendChart
          id="gpu-temp"
          label="GPU Temp"
          values={series.gpuTemp}
          unit="°C"
          minBound={30}
          maxBound={90}
          stroke="#fb923c"
          accentTextClass="text-orange-300"
          subtitle="GPU sensor"
          gridStroke={gridStroke}
          icon={Thermometer}
          hint="Graphics card temperature while working. Under 80°C is comfortable; sustained peaks near 85–90°C may reduce boost speeds."
        />
        <AreaTrendChart
          id="cpu-temp"
          label="CPU Temp"
          values={series.cpuTemp}
          unit="°C"
          minBound={30}
          maxBound={95}
          stroke="#34d399"
          accentTextClass="text-emerald-300"
          subtitle="ACPI / MAHM"
          gridStroke={gridStroke}
          icon={Cpu}
          hint="Processor temperature reported by your PC sensors. Lower steady values leave more headroom for smooth turbo performance."
        />
      </div>
    </section>
  );
}
