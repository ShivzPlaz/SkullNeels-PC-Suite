import { Mic, MicOff, Radio, Square, AudioWaveform } from 'lucide-react';
import { useVoiceStudio } from '../../context/VoiceStudioContext';
import { useTheme } from '../../context/ThemeContext';

export default function VoiceStudioFloatingPill({ activeTab, onOpenStudio }) {
  const { isActive, muted, bypassAll, reconnectState, toggleMute, toggleBypassAll, stopSession, autoVoiceRoute, bridgeStatus } = useVoiceStudio();
  const { theme } = useTheme();
  const isLight = Boolean(theme?.isLight);

  if ((!isActive && reconnectState === 'idle') || activeTab === 'discord_audio') return null;

  const isWaiting = reconnectState !== 'idle';
  const badgeLabel = bypassAll ? 'RAW' : autoVoiceRoute?.gpuComputeActive ? 'GPU' : 'AUTO';

  return (
    <div
      role="status"
      aria-label="Active Voice Input Studio controls"
      className={`fixed bottom-4 right-4 z-[900] flex items-center gap-2 px-3 py-2 rounded-2xl border shadow-2xl backdrop-blur-md ${
        isLight
          ? 'bg-white/95 border-slate-300 text-slate-900'
          : 'chrono-plate border-white/15 text-slate-100'
      }`}
    >
      <span
        className={`w-2 h-2 rounded-full shrink-0 ${
          isWaiting || muted || bypassAll ? 'bg-amber-400' : bridgeStatus === 'active' ? 'bg-emerald-400' : 'bg-[var(--th-accent)]'
        }${isWaiting ? ' animate-pulse' : ''}`}
        aria-hidden="true"
      />
      <button
        type="button"
        onClick={onOpenStudio}
        className="flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer hover:text-[var(--th-accent)] transition-colors whitespace-nowrap"
        title="Return to Voice Input Studio"
      >
        <Radio className="w-3.5 h-3.5 text-[var(--th-accent)]" aria-hidden="true" />
        <span>{isWaiting ? 'Mic Reconnecting' : bypassAll ? 'Raw Mic' : 'Voice Live'}</span>
        <span
          className={`px-1.5 py-0.5 rounded text-[10px] font-mono uppercase ${
            autoVoiceRoute?.gpuComputeActive && !bypassAll
              ? 'bg-emerald-500/20 text-emerald-300'
              : bypassAll
                ? 'bg-amber-500/20 text-amber-300'
                : isLight
                  ? 'bg-slate-200 text-slate-700'
                  : 'bg-white/10 text-slate-300'
          }`}
        >
          {badgeLabel}
        </span>
      </button>

      {isActive && (
        <button
          type="button"
          onClick={toggleBypassAll}
          aria-label={bypassAll ? 'Resume Voice Studio processing' : 'Bypass all Voice Studio processing'}
          title={bypassAll ? 'Resume Processing (Ctrl+Shift+B)' : 'Bypass All (Ctrl+Shift+B)'}
          className={`p-1.5 rounded-lg border cursor-pointer transition-colors ${
            bypassAll
              ? 'bg-amber-500/20 border-amber-400/40 text-amber-300'
              : isLight
                ? 'bg-slate-100 border-slate-300 hover:bg-slate-200'
                : 'bg-white/[0.06] border-white/10 hover:bg-white/15'
          }`}
        >
          <AudioWaveform className="w-3.5 h-3.5" />
        </button>
      )}

      <button
        type="button"
        onClick={toggleMute}
        aria-label={muted ? 'Unmute Voice Studio microphone' : 'Mute Voice Studio microphone'}
        title={muted ? 'Unmute (Ctrl+Shift+M)' : 'Mute (Ctrl+Shift+M)'}
        className={`p-1.5 rounded-lg border cursor-pointer transition-colors ${
          muted
            ? 'bg-amber-500/20 border-amber-400/40 text-amber-300'
            : isLight
              ? 'bg-slate-100 border-slate-300 hover:bg-slate-200'
              : 'bg-white/[0.06] border-white/10 hover:bg-white/15'
        }`}
      >
        {muted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
      </button>

      <button
        type="button"
        onClick={stopSession}
        aria-label="Stop Voice Studio"
        title="Stop Voice Studio"
        className={`p-1.5 rounded-lg border cursor-pointer transition-colors ${
          isLight
            ? 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'
            : 'bg-red-500/15 border-red-400/30 text-red-300 hover:bg-red-500/25'
        }`}
      >
        <Square className="w-3 h-3 fill-current" />
      </button>
    </div>
  );
}
