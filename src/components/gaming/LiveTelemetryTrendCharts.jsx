import { useEffect, useRef, useState } from 'react';
import { Activity, Cpu, Thermometer, HardDrive } from 'lucide-react';

const MAX_SAMPLES = 60;

function AreaTrendChart({
  id,
  label,
  values = [],
  unit = '',
  maxBound = 100,
  minBound = 0,
  stroke = '#22d3ee',
  accentTextClass = 'text-cyan-300',
  subtitle = '',
  icon: Icon = Activity
}) {
  const clean = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  const latest = clean.length > 0 ? clean[clean.length - 1] : null;
  const minVal = clean.length > 0 ? Math.min(...clean) : null;
  const maxVal = clean.length > 0 ? Math.max(...clean) : null;

  const width = 260;
  const height = 62;
  const padX = 4;
  const padY = 6;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const dynMin = clean.length > 0 ? Math.min(minBound, ...clean) : minBound;
  const dynMax = clean.length > 0 ? Math.max(maxBound, ...clean) : maxBound;
  const span = Math.max(1, dynMax - dynMin);

  const coords = clean.map((val, idx) => {
    const x = clean.length === 1
      ? padX + innerW
      : padX + (idx / Math.max(1, clean.length - 1)) * innerW;
    const norm = (val - dynMin) / span;
    const y = padY + innerH - norm * innerH;
    return [Number(x.toFixed(1)), Number(y.toFixed(1))];
  });

  const linePoints = coords.map(([x, y]) => `${x},${y}`).join(' ');
  const areaPoints = coords.length >= 2
    ? `${coords[0][0]},${padY + innerH} ${linePoints} ${coords[coords.length - 1][0]},${padY + innerH}`
    : '';
  const lastPt = coords.length > 0 ? coords[coords.length - 1] : null;
  const gradId = `sn-live-trend-${id}`;

  return (
    <div
      data-testid={`live-trend-${id}`}
      className="chrono-well border border-white/10 rounded-xl p-3 space-y-2"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Icon className={`w-3.5 h-3.5 shrink-0 ${accentTextClass}`} />
          <span className="text-[10.5px] font-mono font-bold uppercase tracking-wider text-slate-200 truncate">
            {label}
          </span>
        </div>
        <span className={`text-sm font-mono font-extrabold tabular-nums ${accentTextClass}`}>
          {latest !== null ? `${Math.round(latest)}${unit}` : `--${unit}`}
        </span>
      </div>

      <div className="rounded-lg bg-black/45 border border-white/[0.06] px-1.5 py-1">
        {clean.length >= 2 ? (
          <svg
            role="img"
            aria-label={`${label} live trend`}
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-14 overflow-visible"
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={stroke} stopOpacity="0.34" />
                <stop offset="100%" stopColor={stroke} stopOpacity="0.02" />
              </linearGradient>
            </defs>
            <line x1={padX} y1={padY + innerH / 2} x2={width - padX} y2={padY + innerH / 2} stroke="rgba(255,255,255,0.08)" strokeDasharray="3 3" strokeWidth="1" />
            <polygon points={areaPoints} fill={`url(#${gradId})`} />
            <polyline
              fill="none"
              stroke={stroke}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={linePoints}
            />
            {lastPt && (
              <circle cx={lastPt[0]} cy={lastPt[1]} r="2.8" fill={stroke} />
            )}
          </svg>
        ) : (
          <div className="h-14 flex items-center justify-center text-[10px] font-mono text-slate-400">
            Waiting for live sensor ticks ({clean.length}/2)
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400 tabular-nums">
        <span className="truncate">{subtitle || `${clean.length}/${MAX_SAMPLES} samples`}</span>
        <span>
          {minVal !== null && maxVal !== null
            ? `Min ${Math.round(minVal)}${unit} · Peak ${Math.round(maxVal)}${unit}`
            : 'No samples yet'}
        </span>
      </div>
    </div>
  );
}

export default function LiveTelemetryTrendCharts({ hwStats = null }) {
  const bufRef = useRef({
    vramPct: [],
    gpuTemp: [],
    cpuTemp: [],
    lastSig: ''
  });
  const [series, setSeries] = useState({ vramPct: [], gpuTemp: [], cpuTemp: [] });

  useEffect(() => {
    if (!hwStats || typeof hwStats !== 'object') return;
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

    const tickKey = `${hwStats.updatedAt || ''}|${Number.isFinite(vramPctVal) ? vramPctVal.toFixed(1) : 'x'}|${Number.isFinite(gpuTempVal) ? gpuTempVal.toFixed(1) : 'x'}|${Number.isFinite(cpuTempVal) ? cpuTempVal.toFixed(1) : 'x'}`;
    if (tickKey === bufRef.current.lastSig) return;
    bufRef.current.lastSig = tickKey;

    let changed = false;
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
    : 'GPU Memory Utilization';

  return (
    <section
      data-testid="live-telemetry-trends"
      aria-label="Real-time GPU VRAM and temperature trend graphs"
      className="chrono-plate rounded-2xl p-4 sm:p-5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-[var(--accent-text)]" />
          <h3 className="text-sm font-extrabold uppercase tracking-wider text-white">
            Live GPU VRAM &amp; Thermal Trends
          </h3>
        </div>
        <span className="text-[10px] font-mono text-slate-400">
          Rolling {MAX_SAMPLES}-sample user-mode window
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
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
          icon={HardDrive}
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
          subtitle="User-mode GPU sensor"
          icon={Thermometer}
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
          subtitle="User-mode ACPI / MAHM"
          icon={Cpu}
        />
      </div>
    </section>
  );
}
