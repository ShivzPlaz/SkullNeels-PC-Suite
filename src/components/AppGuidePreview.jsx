import React from 'react';

const COMMON_PROPS = {
  viewBox: '0 0 220 44',
  className: 'w-full h-11 block',
  'aria-hidden': 'true'
};

/**
 * Lightweight, theme-reactive SVG preview vignette rendered inside each walkthrough step.
 * Uses only theme CSS variables so it adapts cleanly across all 18 light, dark, and glass themes.
 */
export default React.memo(function AppGuidePreview({ previewId = 'overview', isLight = false }) {
  const track = isLight ? 'rgba(15, 23, 42, 0.12)' : 'rgba(255, 255, 255, 0.12)';
  const soft = isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255, 255, 255, 0.06)';
  const ink = isLight ? 'rgba(15, 23, 42, 0.55)' : 'rgba(226, 232, 240, 0.6)';
  const accent = 'var(--th-accent)';
  const secondary = 'var(--th-secondary, var(--th-accent))';

  const renderGraphic = () => {
    switch (previewId) {
      case 'cleaner':
        return (
          <svg {...COMMON_PROPS}>
            <rect x="8" y="10" width="204" height="8" rx="4" fill={track} />
            <rect x="8" y="10" width="128" height="8" rx="4" fill={accent} opacity="0.88" />
            <rect x="138" y="10" width="38" height="8" rx="4" fill={secondary} opacity="0.6" />
            <rect x="8" y="25" width="76" height="6" rx="3" fill={soft} />
            <rect x="92" y="25" width="52" height="6" rx="3" fill={soft} />
            <circle cx="204" cy="28" r="5" fill={accent} opacity="0.22" />
            <path d="M201.5 28l1.8 1.8 3.5-3.6" fill="none" stroke={accent} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        );
      case 'storage':
        return (
          <svg {...COMMON_PROPS}>
            <circle cx="26" cy="22" r="14" fill="none" stroke={track} strokeWidth="6" />
            <circle cx="26" cy="22" r="14" fill="none" stroke={accent} strokeWidth="6" strokeDasharray="48 40" strokeLinecap="round" />
            <circle cx="26" cy="22" r="7" fill="none" stroke={secondary} strokeWidth="2.5" strokeDasharray="24 20" />
            <rect x="54" y="10" width="142" height="6" rx="3" fill={accent} opacity="0.78" />
            <rect x="54" y="20" width="106" height="6" rx="3" fill={secondary} opacity="0.58" />
            <rect x="54" y="30" width="72" height="5" rx="2.5" fill={track} />
          </svg>
        );
      case 'smart':
        return (
          <svg {...COMMON_PROPS}>
            <rect x="8" y="12" width="110" height="20" rx="5" fill={soft} stroke={track} strokeWidth="1" />
            <rect x="14" y="18" width="72" height="8" rx="4" fill={track} />
            <rect x="14" y="18" width="64" height="8" rx="4" fill={secondary} opacity="0.82" />
            <polyline points="128,30 144,24 160,26 176,18 192,20 212,13" fill="none" stroke={accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="212" cy="13" r="3" fill={accent} />
          </svg>
        );
      case 'optimizer':
        return (
          <svg {...COMMON_PROPS}>
            {[16, 48, 80, 112].map((x, i) => (
              <g key={x}>
                <rect x={x} y={10 + (i % 2) * 3} width="22" height={24 - (i % 2) * 3} rx="4" fill={track} />
                <rect x={x + 2} y={18 - (i === 2 ? 4 : 0)} width="18" height={14 + (i === 2 ? 4 : 0)} rx="3" fill={i === 2 ? accent : secondary} opacity={i === 2 ? 0.88 : 0.45} />
              </g>
            ))}
            <line x1="146" y1="22" x2="208" y2="22" stroke={track} strokeWidth="3" strokeLinecap="round" />
            <line x1="146" y1="22" x2="188" y2="22" stroke={accent} strokeWidth="3" strokeLinecap="round" />
            <circle cx="188" cy="22" r="4.5" fill={accent} />
          </svg>
        );
      case 'browsers':
        return (
          <svg {...COMMON_PROPS}>
            {[8, 56, 104, 152].map((x, i) => (
              <g key={x}>
                <rect x={x} y="9" width="42" height="26" rx="6" fill={soft} stroke={i === 0 ? accent : track} strokeWidth="1" />
                <circle cx={x + 11} cy="22" r="5" fill={i === 0 ? accent : i === 2 ? secondary : ink} opacity="0.72" />
                <rect x={x + 20} y="17" width="16" height="3.5" rx="1.75" fill={track} />
                <rect x={x + 20} y="23" width="11" height="3.5" rx="1.75" fill={track} />
              </g>
            ))}
          </svg>
        );
      case 'discord_audio':
        return (
          <svg {...COMMON_PROPS}>
            {[16, 28, 40, 52, 64, 76, 88, 100, 112, 124, 136, 148, 160, 172, 184, 196].map((x, i) => {
              const heights = [6, 10, 18, 26, 16, 28, 22, 12, 8, 14, 24, 30, 18, 10, 8, 6];
              const h = heights[i % heights.length];
              return (
                <rect
                  key={x}
                  x={x}
                  y={22 - h / 2}
                  width="6"
                  height={h}
                  rx="3"
                  fill={i >= 2 && i <= 13 ? (i % 3 === 0 ? secondary : accent) : track}
                  opacity={i >= 2 && i <= 13 ? 0.85 : 0.7}
                />
              );
            })}
          </svg>
        );
      case 'gaming':
        return (
          <svg {...COMMON_PROPS}>
            <line x1="8" y1="14" x2="212" y2="14" stroke={track} strokeDasharray="3 3" strokeWidth="1" />
            <line x1="8" y1="26" x2="212" y2="26" stroke={track} strokeDasharray="3 3" strokeWidth="1" />
            <path d="M8,32 C34,26 52,18 76,20 C102,22 122,10 148,13 C172,16 190,11 212,9 L212,38 L8,38 Z" fill={accent} opacity="0.16" />
            <path d="M8,32 C34,26 52,18 76,20 C102,22 122,10 148,13 C172,16 190,11 212,9" fill="none" stroke={accent} strokeWidth="2.2" strokeLinecap="round" />
            <path d="M8,35 C42,30 74,27 110,28 C144,29 178,24 212,23" fill="none" stroke={secondary} strokeWidth="1.4" strokeLinecap="round" opacity="0.82" />
          </svg>
        );
      case 'appstore':
        return (
          <svg {...COMMON_PROPS}>
            {[8, 60, 112, 164].map((x, i) => (
              <g key={x}>
                <rect x={x} y="8" width="46" height="28" rx="6" fill={soft} stroke={track} strokeWidth="1" />
                <rect x={x + 8} y="15" width="14" height="14" rx="4" fill={i === 1 ? accent : secondary} opacity={i === 1 ? 0.82 : 0.45} />
                <rect x={x + 26} y="17" width="13" height="3.5" rx="1.75" fill={track} />
                <rect x={x + 26} y="23" width="9" height="3.5" rx="1.75" fill={track} />
              </g>
            ))}
          </svg>
        );
      case 'apps':
        return (
          <svg {...COMMON_PROPS}>
            <rect x="8" y="13" width="52" height="18" rx="5" fill={soft} stroke={track} strokeWidth="1" />
            <path d="M64 22h22" stroke={accent} strokeWidth="1.8" strokeLinecap="round" />
            <rect x="90" y="13" width="52" height="18" rx="5" fill={soft} stroke={accent} strokeWidth="1" />
            <path d="M146 22h18" stroke={secondary} strokeWidth="1.8" strokeLinecap="round" />
            <rect x="168" y="13" width="44" height="18" rx="5" fill={soft} stroke={track} strokeWidth="1" />
            <rect x="18" y="20" width="32" height="4" rx="2" fill={ink} opacity="0.55" />
            <rect x="100" y="20" width="32" height="4" rx="2" fill={accent} opacity="0.78" />
            <rect x="178" y="20" width="24" height="4" rx="2" fill={secondary} opacity="0.78" />
          </svg>
        );
      case 'network':
        return (
          <svg {...COMMON_PROPS}>
            <path d="M22 22h176" stroke={track} strokeWidth="1.5" />
            <path d="M22 22h110" stroke={accent} strokeWidth="2" strokeLinecap="round" />
            {[22, 82, 132, 198].map((cx, i) => (
              <circle key={cx} cx={cx} cy="22" r={i === 2 ? 7 : 5} fill={i <= 2 ? (i === 2 ? accent : secondary) : track} opacity={i === 3 ? 1 : 0.85} />
            ))}
          </svg>
        );
      case 'speedtest':
        return (
          <svg {...COMMON_PROPS}>
            <path d="M22 36 A26 26 0 0 1 74 36" fill="none" stroke={track} strokeWidth="5" strokeLinecap="round" />
            <path d="M22 36 A26 26 0 0 1 65 18" fill="none" stroke={accent} strokeWidth="5" strokeLinecap="round" />
            <line x1="48" y1="35" x2="62" y2="21" stroke={ink} strokeWidth="2" strokeLinecap="round" />
            <path d="M92 31 C116 20 138 14 162 16 C182 18 196 12 212 10" fill="none" stroke={secondary} strokeWidth="2" strokeLinecap="round" />
            <path d="M92 36 C120 30 148 28 176 26 C192 25 202 22 212 21" fill="none" stroke={accent} strokeWidth="1.5" strokeLinecap="round" opacity="0.7" />
          </svg>
        );
      case 'security':
        return (
          <svg {...COMMON_PROPS}>
            <line x1="16" y1="22" x2="204" y2="22" stroke={track} strokeWidth="2" />
            {[24, 78, 134, 192].map((cx, i) => (
              <g key={cx}>
                <circle cx={cx} cy="22" r={i === 2 ? 8 : 5.5} fill={i === 2 ? accent : secondary} opacity={i === 3 ? 0.35 : 0.88} />
                <rect x={cx - 12} y="34" width="24" height="3.5" rx="1.75" fill={track} />
              </g>
            ))}
          </svg>
        );
      default:
        return (
          <svg {...COMMON_PROPS}>
            {[26, 78, 130].map((cx, i) => (
              <g key={cx}>
                <circle cx={cx} cy="22" r="13" fill="none" stroke={track} strokeWidth="4" />
                <circle
                  cx={cx}
                  cy="22"
                  r="13"
                  fill="none"
                  stroke={i === 0 ? accent : secondary}
                  strokeWidth="4"
                  strokeDasharray={`${[54, 42, 34][i]} 82`}
                  strokeLinecap="round"
                  opacity={i === 2 ? 0.65 : 0.9}
                />
              </g>
            ))}
            <rect x="156" y="13" width="52" height="5.5" rx="2.75" fill={track} />
            <rect x="156" y="22" width="38" height="5.5" rx="2.75" fill={accent} opacity="0.65" />
            <rect x="156" y="31" width="28" height="4" rx="2" fill={soft} />
          </svg>
        );
    }
  };

  return (
    <div
      className={`rounded-xl px-2.5 py-1.5 border ${
        isLight ? 'bg-slate-900/[0.03] border-slate-900/[0.08]' : 'bg-black/25 border-white/[0.08]'
      }`}
    >
      {renderGraphic()}
    </div>
  );
});
