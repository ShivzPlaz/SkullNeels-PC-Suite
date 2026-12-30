import { useMemo } from 'react';
import { computeEqResponseCurve } from '../../utils/suppressorEngine.mjs';

const VIEW_W = 760;
const VIEW_H = 116;
const PAD_L = 32;
const PAD_R = 14;
const PAD_T = 10;
const PAD_B = 20;
const PLOT_W = VIEW_W - PAD_L - PAD_R;
const PLOT_H = VIEW_H - PAD_T - PAD_B;
const F_MIN = 40;
const F_MAX = 16000;
const DB_MIN = -18;
const DB_MAX = 15;

function freqToX(hz) {
  const clamped = Math.max(F_MIN, Math.min(F_MAX, hz));
  const t = Math.log(clamped / F_MIN) / Math.log(F_MAX / F_MIN);
  return PAD_L + t * PLOT_W;
}

function dbToY(db) {
  const clamped = Math.max(DB_MIN, Math.min(DB_MAX, db));
  const t = (DB_MAX - clamped) / (DB_MAX - DB_MIN);
  return PAD_T + t * PLOT_H;
}

const FREQ_TICKS = [
  { hz: 100, label: '100' },
  { hz: 1000, label: '1k' },
  { hz: 5000, label: '5k' },
  { hz: 10000, label: '10k' }
];

const DB_TICKS = [12, 0, -12];

export default function EqCurveGraph({
  highPassOn = true,
  highPassHz = 85,
  eqOn = true,
  eqLowDb = 0,
  eqMidDb = 0,
  eqHighDb = 0,
  deEsserOn = true,
  deEsserDb = 0,
  bypassed = false,
  isLight = false,
  sampleRate = 48000
}) {
  const curve = useMemo(() => {
    if (bypassed) {
      return [
        { hz: F_MIN, db: 0 },
        { hz: F_MAX, db: 0 }
      ];
    }
    return computeEqResponseCurve(
      { highPassOn, highPassHz, eqOn, eqLowDb, eqMidDb, eqHighDb, deEsserOn, deEsserDb },
      72,
      sampleRate
    );
  }, [highPassOn, highPassHz, eqOn, eqLowDb, eqMidDb, eqHighDb, deEsserOn, deEsserDb, bypassed, sampleRate]);

  const { linePath, areaPath, dots } = useMemo(() => {
    const pts = curve.map((p) => `${freqToX(p.hz).toFixed(1)},${dbToY(p.db).toFixed(1)}`);
    const line = `M ${pts.join(' L ')}`;
    const yZero = dbToY(0).toFixed(1);
    const xFirst = freqToX(curve[0].hz).toFixed(1);
    const xLast = freqToX(curve[curve.length - 1].hz).toFixed(1);
    const area = `${line} L ${xLast},${yZero} L ${xFirst},${yZero} Z`;

    const bandDots = [];
    if (!bypassed) {
      if (highPassOn) bandDots.push({ id: 'hp', hz: highPassHz, label: `${highPassHz}Hz` });
      if (eqOn) {
        bandDots.push({ id: 'low', hz: 180, label: 'Low' });
        bandDots.push({ id: 'mid', hz: 1800, label: 'Mid' });
        bandDots.push({ id: 'high', hz: 5000, label: 'High' });
      }
      if (deEsserOn && deEsserDb < -0.1) bandDots.push({ id: 'deess', hz: 6500, label: 'S-cut' });
    }

    const mappedDots = bandDots.map((d) => {
      let nearest = curve[0];
      let bestDist = Infinity;
      for (const p of curve) {
        const dist = Math.abs(Math.log(p.hz / Math.max(F_MIN, d.hz)));
        if (dist < bestDist) {
          bestDist = dist;
          nearest = p;
        }
      }
      return { id: d.id, x: freqToX(d.hz), y: dbToY(nearest.db), label: d.label };
    });

    return { linePath: line, areaPath: area, dots: mappedDots };
  }, [curve, bypassed, highPassOn, highPassHz, eqOn, deEsserOn, deEsserDb]);

  const gridStroke = isLight ? 'rgba(15, 23, 42, 0.10)' : 'rgba(226, 232, 240, 0.10)';
  const zeroStroke = isLight ? 'rgba(15, 23, 42, 0.24)' : 'rgba(226, 232, 240, 0.22)';
  const labelColor = isLight ? 'rgba(51, 65, 85, 0.78)' : 'rgba(148, 163, 184, 0.85)';

  return (
    <div
      className={`rounded-xl border px-3 py-2 space-y-1 ${
        isLight ? 'bg-slate-50 border-slate-200' : 'chrono-well border-white/[0.08]'
      }`}
    >
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-semibold" style={{ color: 'var(--text-muted)' }}>
          Frequency Response Curve
        </span>
        <span className={`font-mono tabular-nums ${bypassed ? 'text-amber-400' : ''}`} style={!bypassed ? { color: 'var(--text-muted)' } : undefined}>
          {bypassed ? 'Bypassed (Flat 0 dB)' : '40 Hz – 16 kHz'}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        className="w-full h-[116px] block select-none"
        role="img"
        aria-label={bypassed ? 'EQ curve flat while bypassed' : 'Live microphone EQ frequency response curve'}
      >
        <defs>
          <linearGradient id="snEqCurveFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--th-accent)" stopOpacity={bypassed ? '0.04' : '0.28'} />
            <stop offset="100%" stopColor="var(--th-accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {FREQ_TICKS.map((t) => {
          const x = freqToX(t.hz);
          return (
            <g key={t.hz}>
              <line x1={x} y1={PAD_T} x2={x} y2={VIEW_H - PAD_B} stroke={gridStroke} strokeWidth="1" />
              <text
                x={x}
                y={VIEW_H - 6}
                textAnchor="middle"
                fontSize="9"
                fill={labelColor}
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {t.label}
              </text>
            </g>
          );
        })}

        {DB_TICKS.map((db) => {
          const y = dbToY(db);
          return (
            <g key={db}>
              <line
                x1={PAD_L}
                y1={y}
                x2={VIEW_W - PAD_R}
                y2={y}
                stroke={db === 0 ? zeroStroke : gridStroke}
                strokeWidth="1"
                strokeDasharray={db === 0 ? undefined : '2 3'}
              />
              <text
                x={PAD_L - 4}
                y={y + 3}
                textAnchor="end"
                fontSize="8.5"
                fill={labelColor}
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {db > 0 ? `+${db}` : db}
              </text>
            </g>
          );
        })}

        <path d={areaPath} fill="url(#snEqCurveFill)" />
        <path
          d={linePath}
          fill="none"
          stroke={bypassed ? (isLight ? '#94a3b8' : '#64748b') : 'var(--th-accent)'}
          strokeWidth={bypassed ? '1.5' : '2.25'}
          strokeDasharray={bypassed ? '4 3' : undefined}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {dots.map((d) => (
          <circle
            key={d.id}
            cx={d.x}
            cy={d.y}
            r="3"
            fill={isLight ? '#ffffff' : '#0f172a'}
            stroke="var(--th-accent)"
            strokeWidth="1.75"
          />
        ))}
      </svg>
    </div>
  );
}
