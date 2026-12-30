import {
  Radio,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  SlidersHorizontal
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { useVoiceStudio } from '../../context/VoiceStudioContext';

/**
 * Dedicated 1-click VB-Audio Voicemeeter / standalone VB-CABLE installer helper card
 * for the Voice Input Studio fallback section.
 *
 * Anti-cheat & security invariants:
 *  - Zero custom kernel drivers (.sys) bundled inside SkullNeel's PC Suite
 *  - Zero %TEMP% elevated script execution
 *  - Voicemeeter installs strictly via allowlisted official Winget ID `VB-Audio.Voicemeeter`
 *  - Standalone VB-CABLE opens strictly `https://vb-audio.com/Cable/`
 */
export default function VirtualBridgeInstallerCard({ compact = false }) {
  const { theme } = useTheme();
  const isLight = Boolean(theme?.isLight);

  const {
    autoVoiceRoute,
    virtualCableOutputs,
    bridgeInstallState,
    bridgeInstallPct,
    bridgeInstallNote,
    installVoicemeeterBridge,
    openVbCableUrl,
    refreshDevices,
    openSoundSettings
  } = useVoiceStudio();

  const isInstalling = bridgeInstallState === 'installing' || bridgeInstallState === 'rescanning';
  const hasCable = virtualCableOutputs.length > 0;
  const hasVoicemeeter = virtualCableOutputs.some((c) => /voicemeeter/i.test(String(c?.label || '')));
  const hasVbCable = virtualCableOutputs.some((c) => /\b(cable input|vb-?audio|vb-?cable|hi-fi cable)\b/i.test(String(c?.label || '')));
  const needsRescanAfterInstall = bridgeInstallState === 'ready' && !hasVoicemeeter;

  const shellCls = isLight
    ? 'bg-amber-50/90 border-amber-300 text-amber-950'
    : 'chrono-plate bg-amber-500/8 border-amber-400/35 text-slate-100';
  const tileCls = isLight
    ? 'bg-white border-amber-200/90 text-slate-900'
    : 'chrono-well border-white/[0.1] text-slate-100';
  const btnCls = isLight
    ? 'bg-slate-100 border-slate-300 text-slate-800 hover:bg-slate-200'
    : 'chrono-well border-white/[0.14] text-slate-100 hover:border-white/25 hover:bg-white/[0.08]';
  const mutedColor = isLight ? '#78350f' : 'var(--text-muted)';

  return (
    <section
      role="region"
      aria-label="VB-CABLE and Voicemeeter bridge installer helper"
      className={`rounded-2xl border p-4 space-y-3.5 ${shellCls}`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-bold">
            <Radio className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
            <span>1-Click Virtual Bridge Installer (Voicemeeter / VB-CABLE)</span>
            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10.5px] font-semibold ${
              isLight ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-emerald-500/12 border-emerald-400/30 text-emerald-300'
            }`}>
              <ShieldCheck className="w-3 h-3" aria-hidden="true" />
              Anti-Cheat Safe · WHQL
            </span>
          </div>
          <p className="text-[12px] leading-relaxed" style={{ color: mutedColor }}>
            {hasCable
              ? `Detected ${virtualCableOutputs.map((c) => c.label).join(', ')}. You can reinstall or switch bridges below anytime.`
              : 'No NVIDIA Broadcast or AMD Noise Suppression virtual mic was detected. Add a free WHQL-signed virtual audio bridge so Discord can select your cleaned Voice Studio mic.'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => refreshDevices({ unlockLabels: true })}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[12px] font-medium whitespace-nowrap cursor-pointer ${btnCls}`}
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Re-Scan Devices
          </button>
          {!compact && (
            <button
              type="button"
              onClick={openSoundSettings}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[12px] font-medium whitespace-nowrap cursor-pointer ${btnCls}`}
              title="Open Windows Sound Settings"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              Sound Settings
            </button>
          )}
        </div>
      </div>

      {/* Two-Option Installer Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {/* Option 1: 1-Click Winget Install for VB-Audio Voicemeeter */}
        <div className={`rounded-xl border p-3.5 flex flex-col justify-between gap-3 ${tileCls}`}>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-bold">VB-Audio Voicemeeter</span>
              <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold uppercase border ${
                hasVoicemeeter
                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-400/35'
                  : needsRescanAfterInstall
                    ? 'bg-amber-500/15 text-amber-400 border-amber-400/35'
                    : 'bg-[var(--th-accent)]/15 text-[var(--th-accent)] border-[var(--th-accent)]/35'
              }`}>
                {hasVoicemeeter ? 'Detected' : needsRescanAfterInstall ? 'Reboot / Re-Scan' : 'Recommended · 1-Click'}
              </span>
            </div>
            <p className="text-[11.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              Free, WHQL-signed virtual audio bridge installed directly via official Windows Package Manager (<span className="font-mono">VB-Audio.Voicemeeter</span>). Auto-rescans devices when done.
            </p>
          </div>
          <button
            type="button"
            disabled={isInstalling}
            onClick={installVoicemeeterBridge}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--th-accent)] text-slate-950 text-[12px] font-semibold cursor-pointer disabled:opacity-55 hover:opacity-95 transition-opacity"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            {bridgeInstallState === 'installing'
              ? `Installing Voicemeeter (${bridgeInstallPct}%)...`
              : bridgeInstallState === 'rescanning'
                ? 'Re-Scanning Audio Devices...'
                : hasVoicemeeter
                  ? 'Detected — Reinstall'
                  : needsRescanAfterInstall
                    ? 'Installed — Reboot or Re-Scan'
                    : '1-Click Install Voicemeeter'}
          </button>
        </div>

        {/* Option 2: Standalone VB-CABLE (Official VB-Audio Portal) */}
        <div className={`rounded-xl border p-3.5 flex flex-col justify-between gap-3 ${tileCls}`}>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-bold">VB-CABLE (Standalone)</span>
              <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold uppercase border ${
                hasVbCable
                  ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-400'
                  : isLight ? 'bg-slate-100 border-slate-200 text-slate-600' : 'bg-white/[0.06] border-white/15 text-slate-300'
              }`}>
                {hasVbCable ? 'Detected' : 'Official Portal'}
              </span>
            </div>
            <p className="text-[11.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              Simple single virtual mic cable (no mixer UI). Standalone VB-CABLE is not on Winget, so this opens VB-Audio&apos;s official page — install it, then click Re-Scan Devices.
            </p>
          </div>
          <button
            type="button"
            onClick={openVbCableUrl}
            className={`w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border text-[12px] font-semibold cursor-pointer ${btnCls}`}
          >
            Get Official VB-CABLE
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Live Install Progress Bar */}
      {bridgeInstallState !== 'idle' && (
        <div className={`rounded-xl border px-3 py-2.5 space-y-1.5 ${tileCls}`}>
          <div className="flex items-center justify-between gap-2 text-[11.5px]">
            <span className={`flex items-center gap-1.5 min-w-0 ${
              bridgeInstallState === 'error'
                ? 'text-red-400'
                : bridgeInstallState === 'ready'
                  ? 'text-emerald-400'
                  : ''
            }`}>
              {bridgeInstallState === 'ready' && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
              {bridgeInstallState === 'error' && <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
              <span className="truncate">{bridgeInstallNote}</span>
            </span>
            {(isInstalling || bridgeInstallState === 'ready') && (
              <span className="font-mono tabular-nums shrink-0">{bridgeInstallPct}%</span>
            )}
          </div>
          {(isInstalling || bridgeInstallState === 'ready') && (
            <div className={`h-1.5 rounded-full overflow-hidden ${isLight ? 'bg-slate-200' : 'bg-white/10'}`}>
              <div
                className={`h-full w-full origin-left transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${bridgeInstallState === 'ready' ? 'bg-emerald-400' : 'bg-[var(--th-accent)]'}`}
                style={{ transform: `scaleX(${(Math.max(0, Math.min(100, Number(bridgeInstallPct) || 0)) / 100).toFixed(4)})` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Quick 3-Step Verification Strip */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px]" style={{ color: mutedColor }}>
        <span><strong>1.</strong> Install Voicemeeter or VB-CABLE</span>
        <span><strong>2.</strong> Click <strong>Re-Scan Devices</strong></span>
        <span><strong>3.</strong> Pick <strong>{autoVoiceRoute?.discordInputDevice || 'Voicemeeter Out / CABLE Output'}</strong> in Discord</span>
      </div>
    </section>
  );
}
