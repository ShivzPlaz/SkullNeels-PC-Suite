import React, { useEffect, useState } from 'react';
import { useTheme } from '../context/ThemeContext';

function vramColor(pct, isLight) {
  const n = Number(pct);
  if (!Number.isFinite(n) || n < 0) return isLight ? '#334155' : '#f1f5f9';
  if (n >= 85) return isLight ? '#991b1b' : '#f87171';
  if (n >= 70) return isLight ? '#9a3412' : '#fb923c';
  if (n >= 50) return isLight ? '#78350f' : '#facc15';
  return isLight ? '#065f46' : '#34d399';
}

function formatVramLabel(vram) {
  const used = Number(vram?.vramUsedGB);
  const total = Number(vram?.vramTotalGB);
  const hasUsed = Number.isFinite(used) && used >= 0 && vram?.vramUsedGB !== null && vram?.vramUsedGB !== undefined;
  const hasTotal = Number.isFinite(total) && total > 0;
  if (hasUsed && hasTotal) {
    const pct = Number.isFinite(Number(vram?.vramPercent))
      ? Math.max(0, Math.min(100, Math.round(Number(vram.vramPercent))))
      : Math.max(0, Math.min(100, Math.round((used / total) * 100)));
    return {
      text: `${used.toFixed(1)} / ${total.toFixed(1)} GB · ${pct}%`,
      pct,
      ready: true
    };
  }
  if (hasUsed && used > 0) {
    return { text: `${used.toFixed(1)} GB used`, pct: null, ready: true };
  }
  return { text: null, pct: null, ready: false };
}

/**
 * Isolated 1Hz VRAM telemetry leaf so parent tabs (Overview & Gaming Hub)
 * never re-render on hardware tick updates.
 */
const LiveVramReadout = React.memo(function LiveVramReadout({ variant = 'chip', isLight }) {
  const { theme } = useTheme();
  const effLight = isLight !== undefined ? Boolean(isLight) : Boolean(theme?.isLight);
  const [vram, setVram] = useState({
    vramUsedGB: null,
    vramTotalGB: null,
    vramPercent: null,
    vramSource: ''
  });

  useEffect(() => {
    let active = true;
    const apply = (hw) => {
      if (!active || !hw) return;
      const nextUsed = hw.vramUsedGB ?? null;
      const nextTotal = hw.vramTotalGB ?? null;
      const nextPct = hw.vramPercent ?? null;
      const nextSrc = hw.vramSource || '';
      setVram((prev) => {
        if (
          prev.vramUsedGB === nextUsed &&
          prev.vramTotalGB === nextTotal &&
          prev.vramPercent === nextPct &&
          prev.vramSource === nextSrc
        ) {
          return prev;
        }
        return {
          vramUsedGB: nextUsed,
          vramTotalGB: nextTotal,
          vramPercent: nextPct,
          vramSource: nextSrc
        };
      });
    };

    window.electronAPI?.getHardwareStats?.().then(apply).catch(() => {});
    const unsub = window.electronAPI?.onHardwareStats?.(apply);
    return () => {
      active = false;
      if (typeof unsub === 'function') unsub();
    };
  }, []);

  const info = formatVramLabel(vram);
  if (!info.ready) return null;

  const toneColor = info.pct !== null ? vramColor(info.pct, effLight) : (effLight ? '#075985' : '#67e8f9');

  if (variant === 'line') {
    return (
      <div
        className={`flex items-center justify-between gap-2 text-[10.5px] font-mono pt-1 border-t tabular-nums ${
          effLight ? 'border-slate-900/12' : 'border-white/[0.08]'
        }`}
        data-testid="overview-vram-line"
        title={vram.vramSource ? `Dedicated GPU memory (${vram.vramSource})` : 'Dedicated GPU memory'}
      >
        <span className={effLight ? 'text-slate-700 font-extrabold' : 'text-slate-200 font-extrabold'}>VRAM</span>
        <span className="font-black truncate" style={{ color: toneColor }}>
          {info.text}
        </span>
      </div>
    );
  }

  return (
    <span
      className={`text-[10px] font-mono font-black px-2 py-0.5 rounded-full border uppercase tracking-wider tabular-nums ${
        effLight ? 'bg-white/90 border-slate-900/18' : 'bg-black/55 border-white/[0.18]'
      }`}
      style={{ color: toneColor }}
      data-testid="launchpad-vram-chip"
      title={vram.vramSource ? `Live dedicated VRAM (${vram.vramSource})` : 'Live dedicated VRAM'}
    >
      VRAM {info.text}
    </span>
  );
});

export default LiveVramReadout;
