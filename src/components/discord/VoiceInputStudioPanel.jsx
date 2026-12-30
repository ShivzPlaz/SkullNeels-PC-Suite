import { useState, useEffect, useRef } from 'react';
import {
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Play,
  Square,
  Copy,
  Check,
  Activity,
  ExternalLink,
  Radio,
  AlertTriangle,
  SlidersHorizontal,
  Cpu,
  Zap,
  Sparkles,
  ChevronDown,
  ChevronRight,
  Plus,
  Pencil,
  Trash2,
  RefreshCw,
  X,
  Download,
  Upload,
  ArrowRight,
  AudioWaveform,
  Keyboard
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { useVoiceStudio } from '../../context/VoiceStudioContext';
import { VOICE_PRESETS, RING_BUFFER_PROFILES, isVirtualCableLabel, isGpuMicLabel } from '../../utils/voiceDspMath.mjs';
import SafetyTierBadge from '../SafetyTierBadge';
import DiscordBridgeWizardModal from './DiscordBridgeWizardModal';
import EqCurveGraph from './EqCurveGraph';

export default function VoiceInputStudioPanel() {
  const { theme } = useTheme();
  const isLight = Boolean(theme?.isLight);
  const borderCls = isLight ? 'border-slate-200' : 'border-white/[0.08]';
  const cardCls = isLight ? 'chrono-plate bg-white border-slate-200' : 'chrono-plate border-white/[0.08]';
  const wellCls = isLight ? 'bg-slate-50 border-slate-200' : 'chrono-well border-white/[0.08]';
  const btnCls = isLight
    ? 'bg-slate-100 border-slate-300 text-slate-800 hover:bg-slate-200'
    : 'chrono-well border-white/[0.12] text-slate-100 hover:border-white/25 hover:bg-white/[0.08]';

  const {
    prefs,
    updatePrefs,
    applyPreset,
    customPresets,
    saveCustomPreset,
    renameCustomPreset,
    deleteCustomPreset,
    exportCustomPresetsJson,
    importCustomPresetsJson,
    inputDevices,
    outputDevices,
    virtualCableOutputs,
    engine,
    fallbackChain,
    workletStats,
    ringHealth,
    rnnoiseReady,
    rnnoiseLoadNote,
    isActive,
    muted,
    bypassAll,
    reconnectState,
    retryReconnect,
    toggleMute,
    toggleBypassAll,
    listenMode,
    setListenMode,
    bridgeStatus,
    bridgeNote,
    inputDb,
    outputDb,
    gateOpen,
    liveRateHz,
    sampleRateWarning,
    dismissSampleRateWarning,
    statusNote,
    setStatusNote,
    errorNote,
    setErrorNote,
    micPermissionDenied,
    setMicPermissionDenied,
    wizardOpen,
    setWizardOpen,
    calibStep,
    calibSecondsLeft,
    calibration,
    recalibrateHint,
    dismissRecalibrateHint,
    runTwoStepCalibration,
    applyCalibration,
    recording,
    rawSampleUrl,
    cleanSampleUrl,
    recordSideBySideSample,
    startSession,
    stopSession,
    openMicPrivacy,
    openSoundSettings,
    openVbCableUrl,
    rawAnalyserRef,
    cleanAnalyserRef
  } = useVoiceStudio();

  // Collapsible card states for tighter above-the-fold layout
  const [routingOpen, setRoutingOpen] = useState(false);
  const [calibOpen, setCalibOpen] = useState(false);

  // Inline custom preset creation & renaming (zero window.prompt)
  const [creatingPreset, setCreatingPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [editingPresetId, setEditingPresetId] = useState('');
  const [editingName, setEditingName] = useState('');
  const [copiedDb, setCopiedDb] = useState(false);
  const canvasRef = useRef(null);
  const importInputRef = useRef(null);

  // Auto-open Calibration card when actively measuring or recording
  useEffect(() => {
    if (calibStep === 'quiet' || calibStep === 'speech' || recording) {
      setCalibOpen(true);
    }
  }, [calibStep, recording]);

  // Throttled ~30 FPS visualizer that pauses automatically when window is hidden/in tray
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const drawIdle = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const width = canvas.clientWidth || 320;
      const height = canvas.clientHeight || 68;
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      const g = canvas.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, width, height);
      g.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.16)' : 'rgba(226, 232, 240, 0.18)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(0, height / 2);
      g.lineTo(width, height / 2);
      g.stroke();
    };

    if (!isActive) {
      drawIdle();
      return undefined;
    }

    let rafId = 0;
    let lastDrawMs = 0;
    let rawBuf = null;
    let cleanBuf = null;
    let freqBuf = null;

    const renderFrame = (now) => {
      rafId = requestAnimationFrame(renderFrame);
      if (document.visibilityState !== 'visible') return;
      if (now - lastDrawMs < 33) return;
      lastDrawMs = now;

      const rawAn = rawAnalyserRef.current;
      const cleanAn = cleanAnalyserRef.current;
      if (!rawAn || !cleanAn) return;

      if (!rawBuf || rawBuf.length !== rawAn.fftSize) rawBuf = new Float32Array(rawAn.fftSize);
      if (!cleanBuf || cleanBuf.length !== cleanAn.fftSize) cleanBuf = new Float32Array(cleanAn.fftSize);
      if (!freqBuf || freqBuf.length !== cleanAn.frequencyBinCount) freqBuf = new Uint8Array(cleanAn.frequencyBinCount);

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const width = canvas.clientWidth || 320;
      const height = canvas.clientHeight || 68;
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      const g = canvas.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, width, height);

      const accent = getComputedStyle(canvas).getPropertyValue('--th-accent').trim() || '#f97316';
      if (prefs.vizMode === 'spectrum') {
        cleanAn.getByteFrequencyData(freqBuf);
        const bars = 36;
        const gap = 3;
        const barW = Math.max(2, (width - gap * (bars - 1)) / bars);
        for (let i = 0; i < bars; i += 1) {
          const idx = Math.floor((i / bars) * (freqBuf.length * 0.65));
          const v = freqBuf[idx] / 255;
          const bh = Math.max(3, v * (height - 8));
          g.fillStyle = accent;
          g.globalAlpha = 0.25 + v * 0.75;
          g.fillRect(i * (barW + gap), height - bh - 4, barW, bh);
        }
        g.globalAlpha = 1;
      } else {
        rawAn.getFloatTimeDomainData(rawBuf);
        cleanAn.getFloatTimeDomainData(cleanBuf);
        g.strokeStyle = isLight ? 'rgba(100,116,139,0.42)' : 'rgba(148,163,184,0.34)';
        g.lineWidth = 1.25;
        g.beginPath();
        for (let i = 0; i < rawBuf.length; i += 4) {
          const x = (i / (rawBuf.length - 1)) * width;
          const y = height / 2 + rawBuf[i] * (height * 0.44);
          if (i === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke();

        g.strokeStyle = accent;
        g.lineWidth = 2;
        g.beginPath();
        for (let i = 0; i < cleanBuf.length; i += 4) {
          const x = (i / (cleanBuf.length - 1)) * width;
          const y = height / 2 + cleanBuf[i] * (height * 0.44);
          if (i === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke();
      }
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [isActive, isLight, prefs.vizMode, rawAnalyserRef, cleanAnalyserRef]);

  const handleSaveNewPreset = (e) => {
    e.preventDefault();
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    saveCustomPreset(trimmed);
    setNewPresetName('');
    setCreatingPreset(false);
  };

  const handleCommitRename = (e) => {
    e.preventDefault();
    if (editingPresetId && editingName.trim()) {
      renameCustomPreset(editingPresetId, editingName.trim());
    }
    setEditingPresetId('');
    setEditingName('');
  };

  const handleCopyDb = () => {
    const val = calibration?.discordSensitivityDb ?? prefs.gateThresholdDb;
    navigator.clipboard?.writeText(`${val} dB`).catch(() => {});
    setCopiedDb(true);
    setTimeout(() => setCopiedDb(false), 1800);
  };

  const handleExportPresets = () => {
    if (customPresets.length === 0) {
      setStatusNote('Save a custom preset first before exporting.');
      return;
    }
    const json = exportCustomPresetsJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'skullneel-voice-presets.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setStatusNote(`Exported ${customPresets.length} custom preset${customPresets.length === 1 ? '' : 's'}.`);
  };

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      importCustomPresetsJson(text);
    } catch {
      setErrorNote('Could not read the selected preset JSON file.');
    }
  };

  const selectedMicObj = inputDevices.find((d) => d.deviceId === prefs.selectedDeviceId);
  const selectedOutObj = outputDevices.find((o) => o.deviceId === prefs.selectedOutputId);
  const outputIsVirtualCable = selectedOutObj ? isVirtualCableLabel(selectedOutObj.label) : false;
  const activeLatency = RING_BUFFER_PROFILES.find((p) => p.id === prefs.latencyProfile) || RING_BUFFER_PROFILES[1];
  const meterPct = (db) => Math.max(0, Math.min(100, Math.round(((db + 90) / 90) * 100)));
  const isCalibrating = calibStep === 'quiet' || calibStep === 'speech';
  const glitchCount = workletStats ? workletStats.underruns + workletStats.overruns : 0;

  const readinessItems = [
    {
      id: 'bridge',
      label: bridgeStatus === 'active' ? 'Bridge Live' : prefs.bridgeAutoOn ? 'Bridge Armed' : virtualCableOutputs.length > 0 ? 'Bridge Ready' : 'No Bridge',
      ok: bridgeStatus === 'active' || (virtualCableOutputs.length > 0 && prefs.bridgeAutoOn),
      warn: virtualCableOutputs.length === 0,
      onClick: () => setWizardOpen(true)
    },
    {
      id: 'rate',
      label: sampleRateWarning ? `${(sampleRateWarning.actualHz / 1000).toFixed(1)} kHz` : `${liveRateHz ? Math.round(liveRateHz / 1000) : 48} kHz`,
      ok: !sampleRateWarning,
      warn: Boolean(sampleRateWarning),
      onClick: openSoundSettings
    },
    {
      id: 'tone',
      label: prefs.toneGuardOn ? (isActive && workletStats ? `Tone ${workletStats.toneMatchPct}%` : 'Tone Guard') : 'Tone Off',
      ok: prefs.toneGuardOn && !bypassAll,
      warn: bypassAll,
      onClick: () => updatePrefs({ proMode: true })
    },
    {
      id: 'mic',
      label: micPermissionDenied ? 'Mic Blocked' : 'Mic Access',
      ok: !micPermissionDenied,
      warn: micPermissionDenied,
      onClick: micPermissionDenied ? openMicPrivacy : undefined
    }
  ];

  const signalChainNodes = [
    { id: 'mic', label: 'Mic', active: isActive },
    { id: 'sup', label: engine.gpuOffloadActive ? 'GPU Denoise' : 'RNNoise', active: isActive && !bypassAll && (engine.gpuOffloadActive || prefs.rnnoiseOn) },
    { id: 'gain', label: prefs.autoLevelOn ? 'Gain & Leveler' : 'Tone Gain', active: isActive && !bypassAll },
    { id: 'eq', label: 'EQ & De-Ess', active: isActive && !bypassAll && (prefs.eqOn || prefs.deEsserOn || prefs.highPassOn) },
    { id: 'out', label: 'Discord Bridge', active: isActive && bridgeStatus === 'active' }
  ];

  const routingSummary = [
    engine.shortLabel,
    `${activeLatency.delayMs} ms`,
    selectedMicObj?.label ? selectedMicObj.label.slice(0, 26) : 'Default Mic',
    selectedOutObj?.label ? `→ ${selectedOutObj.label.slice(0, 24)}` : '→ No Bridge'
  ].join(' · ');

  return (
    <div className="space-y-3">
      <DiscordBridgeWizardModal isOpen={wizardOpen} onClose={() => setWizardOpen(false)} />

      {/* Compact Above-the-Fold Hero: Transport + Presets */}
      <section className={`rounded-2xl border p-4 space-y-3 ${cardCls}`}>
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-2.5">
          <div className="min-w-0 flex-1 flex flex-wrap items-center gap-2">
            <h2 className="text-[15.5px] font-bold tracking-tight">Voice Input Studio</h2>
            <SafetyTierBadge
              entryId="voice_audio_hygiene"
              tier="safe_recommended"
              plainSummary="GPU-first noise suppression with ultra-light off-thread CPU RNNoise WASM fallback. 100% driver-free and anti-cheat safe."
              compact
            />
            <span
              title={engine.reason}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold ${
                engine.gpuOffloadActive
                  ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                  : isLight
                    ? 'bg-slate-100 border-slate-300 text-slate-700'
                    : 'bg-white/[0.06] border-white/15 text-slate-200'
              }`}
            >
              {engine.gpuOffloadActive ? <Zap className="w-3 h-3" aria-hidden="true" /> : <Cpu className="w-3 h-3" aria-hidden="true" />}
              {engine.shortLabel}
            </span>
            {engine.suggestedDeviceId && prefs.selectedDeviceId !== engine.suggestedDeviceId && (
              <button
                type="button"
                onClick={() => updatePrefs({ selectedDeviceId: engine.suggestedDeviceId })}
                className="text-[11px] font-semibold underline text-[var(--th-accent)] cursor-pointer"
              >
                Switch to GPU Mic
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className={`inline-flex p-0.5 rounded-lg border text-[11.5px] font-medium ${wellCls}`} role="group" aria-label="Studio layout mode">
              <button
                type="button"
                onClick={() => updatePrefs({ proMode: false })}
                className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${!prefs.proMode ? 'bg-[var(--th-accent)] text-slate-950 font-semibold' : ''}`}
              >
                Simple
              </button>
              <button
                type="button"
                onClick={() => updatePrefs({ proMode: true })}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md cursor-pointer transition-colors ${prefs.proMode ? 'bg-[var(--th-accent)] text-slate-950 font-semibold' : ''}`}
              >
                <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                Pro
              </button>
            </div>

            <button
              type="button"
              onClick={() => setWizardOpen(true)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[12px] font-semibold whitespace-nowrap cursor-pointer ${btnCls}`}
            >
              <Radio className="w-3.5 h-3.5 text-[var(--th-accent)]" aria-hidden="true" />
              Wizard
            </button>

            <button
              type="button"
              onClick={toggleBypassAll}
              aria-pressed={bypassAll}
              title="One-tap Raw vs Studio live comparison (Ctrl+Shift+B)"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[12px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                bypassAll ? 'bg-amber-500/20 border-amber-400/45 text-amber-300' : btnCls
              }`}
            >
              <AudioWaveform className="w-3.5 h-3.5" aria-hidden="true" />
              {bypassAll ? 'Bypassed' : 'Bypass All'}
            </button>

            {isActive && (
              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                title="Mute / Unmute (Ctrl+Shift+M)"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[12px] font-semibold whitespace-nowrap cursor-pointer ${
                  muted ? 'bg-amber-500/20 border-amber-400/40 text-amber-300' : btnCls
                }`}
              >
                {muted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                {muted ? 'Muted' : 'Mute'}
              </button>
            )}

            <button
              type="button"
              onClick={isActive || reconnectState !== 'idle' ? stopSession : () => startSession()}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[12px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                isActive || reconnectState !== 'idle'
                  ? (isLight ? 'bg-red-600 text-white hover:bg-red-700' : 'bg-red-500 text-white hover:bg-red-600')
                  : 'bg-[var(--th-accent)] text-slate-950 hover:opacity-95'
              }`}
            >
              {isActive || reconnectState !== 'idle' ? <Square className="w-3 h-3 fill-current" /> : <Mic className="w-3.5 h-3.5" />}
              {isActive ? 'Stop Studio' : reconnectState !== 'idle' ? 'Cancel Wait' : 'Start Live Engine'}
            </button>
          </div>
        </div>

        {/* Single-Glance Discord Voice Readiness Bar + Compact Signal Chain */}
        <div className={`rounded-xl border px-3 py-2 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 text-[11px] ${wellCls}`}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {readinessItems.map((item) => {
              const dotCls = item.warn ? 'bg-amber-400' : item.ok ? 'bg-emerald-400' : 'bg-slate-400';
              const inner = (
                <span className="inline-flex items-center gap-1.5 font-semibold whitespace-nowrap">
                  <span className={`w-1.5 h-1.5 rounded-full ${dotCls}`} aria-hidden="true" />
                  <span className={item.warn ? 'text-amber-300' : ''}>{item.label}</span>
                </span>
              );
              return item.onClick ? (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.onClick}
                  className="cursor-pointer hover:text-[var(--th-accent)] transition-colors"
                >
                  {inner}
                </button>
              ) : (
                <span key={item.id}>{inner}</span>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1 font-mono text-[10.5px]" aria-label="Voice signal chain">
            {signalChainNodes.map((node, idx) => (
              <span key={node.id} className="inline-flex items-center gap-1">
                <span
                  className={`px-1.5 py-0.5 rounded border transition-colors ${
                    node.active
                      ? 'border-[var(--th-accent)]/45 text-[var(--th-accent)]'
                      : bypassAll && isActive
                        ? 'border-amber-400/25 opacity-55'
                        : isLight
                          ? 'border-slate-200 text-slate-500'
                          : 'border-white/[0.08] text-slate-400'
                  }`}
                >
                  {node.label}
                </span>
                {idx < signalChainNodes.length - 1 && (
                  <ArrowRight className="w-2.5 h-2.5 opacity-45 shrink-0" aria-hidden="true" />
                )}
              </span>
            ))}
          </div>
        </div>

        {/* Presets Row: Built-in + Custom (Save / Rename / Delete) */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            {VOICE_PRESETS.map((p) => {
              const active = prefs.presetId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  title={p.desc}
                  onClick={() => applyPreset(p)}
                  className={`px-3 py-1.5 rounded-lg border text-[12px] font-semibold cursor-pointer transition-colors ${
                    active ? 'border-[var(--th-accent)]' : `${wellCls} hover:border-white/20`
                  }`}
                  style={active ? { backgroundColor: 'color-mix(in srgb, var(--th-accent) 16%, transparent)' } : undefined}
                >
                  {p.label}
                </button>
              );
            })}

            {customPresets.map((cp) => {
              const active = prefs.presetId === cp.id;
              if (editingPresetId === cp.id) {
                return (
                  <form key={cp.id} onSubmit={handleCommitRename} className="inline-flex items-center gap-1">
                    <input
                      type="text"
                      value={editingName}
                      onChange={(e) => setEditingName(e.target.value)}
                      maxLength={28}
                      aria-label="Rename custom preset"
                      autoFocus
                      className={`w-32 px-2 py-1 rounded-md border text-[12px] focus:outline-none focus:border-[var(--th-accent)] ${wellCls}`}
                    />
                    <button
                      type="submit"
                      aria-label="Save preset name"
                      className="p-1 rounded-md bg-[var(--th-accent)] text-slate-950 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => { setEditingPresetId(''); setEditingName(''); }}
                      aria-label="Cancel rename"
                      className={`p-1 rounded-md border cursor-pointer ${btnCls}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </form>
                );
              }
              return (
                <div
                  key={cp.id}
                  className={`inline-flex items-center rounded-lg border overflow-hidden transition-colors ${
                    active ? 'border-[var(--th-accent)]' : wellCls
                  }`}
                  style={active ? { backgroundColor: 'color-mix(in srgb, var(--th-accent) 16%, transparent)' } : undefined}
                >
                  <button
                    type="button"
                    onClick={() => applyPreset(cp)}
                    className="px-2.5 py-1.5 text-[12px] font-semibold cursor-pointer"
                  >
                    {cp.label}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setEditingPresetId(cp.id); setEditingName(cp.label); }}
                    aria-label={`Rename preset ${cp.label}`}
                    title="Rename preset"
                    className="px-1.5 py-1.5 opacity-70 hover:opacity-100 cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteCustomPreset(cp.id)}
                    aria-label={`Delete preset ${cp.label}`}
                    title="Delete preset"
                    className="pr-2 pl-0.5 py-1.5 opacity-70 hover:text-red-400 hover:opacity-100 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })}

            {creatingPreset ? (
              <form onSubmit={handleSaveNewPreset} className="inline-flex items-center gap-1 ml-auto">
                <input
                  type="text"
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  placeholder="Preset name..."
                  maxLength={28}
                  aria-label="New custom preset name"
                  autoFocus
                  className={`w-36 px-2.5 py-1 rounded-lg border text-[12px] focus:outline-none focus:border-[var(--th-accent)] ${wellCls}`}
                />
                <button
                  type="submit"
                  className="px-2.5 py-1 rounded-lg bg-[var(--th-accent)] text-slate-950 text-[12px] font-semibold cursor-pointer"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => { setCreatingPreset(false); setNewPresetName(''); }}
                  aria-label="Cancel save preset"
                  className={`p-1 rounded-lg border cursor-pointer ${btnCls}`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </form>
            ) : (
              <div className="ml-auto inline-flex items-center gap-1.5">
                <input
                  ref={importInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={handleImportFile}
                  className="hidden"
                  aria-label="Import custom voice presets JSON file"
                />
                <button
                  type="button"
                  onClick={handleExportPresets}
                  title="Export custom presets to JSON"
                  aria-label="Export presets JSON"
                  className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer ${btnCls}`}
                >
                  <Download className="w-3 h-3" />
                  Export
                </button>
                <button
                  type="button"
                  onClick={() => importInputRef.current?.click()}
                  title="Import custom presets from JSON"
                  aria-label="Import presets JSON"
                  className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer ${btnCls}`}
                >
                  <Upload className="w-3 h-3" />
                  Import
                </button>
                <button
                  type="button"
                  onClick={() => setCreatingPreset(true)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11.5px] font-semibold cursor-pointer ${btnCls}`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  Save Preset
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Gentle Re-Calibrate Prompt when Input Microphone Changes */}
      {recalibrateHint && (
        <div
          role="status"
          className={`px-3.5 py-2 rounded-xl border text-[12px] flex flex-wrap items-center justify-between gap-2 ${
            isLight ? 'bg-sky-50 border-sky-200 text-sky-900' : 'chrono-plate bg-sky-500/10 border-sky-400/35 text-sky-200'
          }`}
        >
          <span className="flex items-center gap-2 min-w-0 flex-1">
            <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Microphone changed — re-run quick 6s calibration for best gate &amp; gain trim.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setCalibOpen(true);
                dismissRecalibrateHint();
                if (isActive) runTwoStepCalibration();
              }}
              className={`px-2.5 py-1 rounded-md border text-[11.5px] font-semibold cursor-pointer ${
                isLight ? 'bg-white border-sky-300 text-sky-900' : 'bg-sky-400/15 border-sky-300/40 text-sky-100'
              }`}
            >
              Calibrate
            </button>
            <button
              type="button"
              onClick={dismissRecalibrateHint}
              aria-label="Dismiss recalibrate prompt"
              className="p-1 rounded-md hover:bg-sky-400/20 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* USB Mic Auto-Reconnect Banner */}
      {reconnectState !== 'idle' && (
        <div
          role="status"
          className={`px-3.5 py-2.5 rounded-xl border text-[12px] flex flex-wrap items-center justify-between gap-2 ${
            isLight ? 'bg-amber-50 border-amber-300 text-amber-900' : 'chrono-plate bg-amber-500/12 border-amber-400/40 text-amber-200'
          }`}
        >
          <span className="flex items-center gap-2 min-w-0 flex-1">
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${reconnectState === 'reconnecting' ? 'animate-spin' : ''}`} />
            {reconnectState === 'reconnecting'
              ? 'Microphone detected — reconnecting live stream...'
              : 'USB microphone disconnected — auto-reconnect will resume the instant you plug it back in.'}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={retryReconnect}
              className={`px-2.5 py-1 rounded-md border text-[11.5px] font-semibold cursor-pointer ${
                isLight ? 'bg-white border-amber-300 text-amber-900' : 'bg-amber-400/15 border-amber-300/40 text-amber-100'
              }`}
            >
              Retry Now
            </button>
            <button
              type="button"
              onClick={stopSession}
              aria-label="Cancel auto-reconnect"
              className="p-1 rounded-md hover:bg-amber-400/20 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 48 kHz Sample-Rate Mismatch Warning */}
      {sampleRateWarning && (
        <div
          role="alert"
          className={`px-3.5 py-2.5 rounded-xl border text-[12px] flex flex-wrap items-center justify-between gap-2 ${
            isLight ? 'bg-amber-50 border-amber-300 text-amber-900' : 'chrono-plate bg-amber-500/10 border-amber-400/35 text-amber-200'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <strong>{sampleRateWarning.title}</strong>
              <span className="ml-1.5 opacity-85">{sampleRateWarning.fix}</span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={openSoundSettings}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11.5px] font-semibold cursor-pointer ${
                isLight ? 'bg-white border-amber-300 text-amber-900' : 'bg-amber-400/15 border-amber-300/40 text-amber-100'
              }`}
            >
              Sound Settings
              <ExternalLink className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={dismissSampleRateWarning}
              aria-label="Dismiss sample rate warning"
              className="p-1 rounded-md hover:bg-amber-400/20 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Dismissible error / status alerts */}
      {errorNote && (
        <div
          role="alert"
          className={`px-3.5 py-2.5 rounded-xl border text-[12px] flex flex-wrap items-center justify-between gap-2 ${
            isLight ? 'bg-amber-50 border-amber-300 text-amber-900' : 'chrono-plate bg-amber-500/10 border-amber-400/35 text-amber-200'
          }`}
        >
          <span className="min-w-0 flex-1">{errorNote}</span>
          <div className="flex items-center gap-2 shrink-0">
            {micPermissionDenied && (
              <button
                type="button"
                onClick={openMicPrivacy}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11.5px] font-semibold cursor-pointer ${
                  isLight ? 'bg-white border-amber-300 text-amber-900' : 'bg-amber-400/15 border-amber-300/40 text-amber-100'
                }`}
              >
                Open Mic Privacy
                <ExternalLink className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => { setErrorNote(''); setMicPermissionDenied(false); }}
              aria-label="Dismiss error"
              className="p-1 rounded-md hover:bg-amber-400/20 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
      {(statusNote || bridgeNote || rnnoiseLoadNote) && !errorNote && reconnectState === 'idle' && (
        <div
          role="status"
          className={`px-3.5 py-2 rounded-xl border text-[12px] flex items-center justify-between gap-2 ${cardCls}`}
          style={{ color: 'var(--text-muted)' }}
        >
          <span className="min-w-0 flex-1">{statusNote || bridgeNote || rnnoiseLoadNote}</span>
          <button
            type="button"
            onClick={() => setStatusNote('')}
            aria-label="Dismiss status"
            className={`p-1 rounded-md shrink-0 cursor-pointer ${isLight ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-white/10 text-slate-300'}`}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Minimal Gamer-Clean Live Signal Monitor (Above the Fold) */}
      <section className={`rounded-2xl border p-4 space-y-3 ${cardCls}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Activity className="w-4 h-4 text-[var(--th-accent)]" aria-hidden="true" />
            <h3 className="text-[13.5px] font-bold">Live Signal</h3>
            <span
              className={`text-[11px] font-mono tabular-nums ${
                isActive && !muted && gateOpen ? 'text-emerald-400' : ''
              }`}
              style={!(isActive && !muted && gateOpen) ? { color: 'var(--text-muted)' } : undefined}
            >
              ● {isActive ? (muted ? 'Muted' : gateOpen ? 'Open' : 'Gated') : 'Idle'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className="text-[11px] font-mono tabular-nums"
              style={{ color: 'var(--text-muted)' }}
              title={
                workletStats
                  ? `DSP avg ${(workletStats.processUsAvg / 1000).toFixed(2)} ms / 2.67 ms (${workletStats.budgetPct}% budget) · Ring ${workletStats.ringFillPct}% full · Peak ${workletStats.peakDbfs} dBFS · ${ringHealth?.summary || ''}`
                  : engine.backendLabel
              }
            >
              {liveRateHz ? `${(liveRateHz / 1000).toFixed(0)} kHz` : '48 kHz'}
              {' · '}
              {workletStats ? `${workletStats.queueDelayMs} ms` : `${activeLatency.delayMs} ms`}
              {isActive && workletStats && (
                <>
                  {prefs.toneGuardOn && !bypassAll && (
                    <span className="text-emerald-400">{` · Tone ${workletStats.toneMatchPct}%`}</span>
                  )}
                  {prefs.autoLevelOn && !bypassAll && Number.isFinite(workletStats.levelerDb) && (
                    <span>{` · Lvl ${workletStats.levelerDb >= 0 ? '+' : ''}${workletStats.levelerDb.toFixed(1)} dB`}</span>
                  )}
                  <span className={glitchCount === 0 ? 'text-emerald-400' : 'text-amber-400'}>
                    {` · ${glitchCount === 0 ? '0 glitches' : `${glitchCount} glitches`}`}
                  </span>
                </>
              )}
            </span>

            <div className={`inline-flex p-0.5 rounded-lg border text-[11px] font-medium ${wellCls}`}>
              {['waveform', 'spectrum'].map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => updatePrefs({ vizMode: mode })}
                  className={`px-2 py-0.5 rounded-md capitalize cursor-pointer ${
                    prefs.vizMode === mode ? 'bg-[var(--th-accent)] text-slate-950 font-semibold' : ''
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className={`rounded-xl border px-2 py-1.5 overflow-hidden ${wellCls}`}>
          <canvas
            ref={canvasRef}
            className="w-full h-[68px] block"
            aria-label={`Live microphone ${prefs.vizMode} visualizer`}
          />
        </div>

        {/* Clean Minimal 2-Bar Raw vs Cleaned + Headphone Monitor */}
        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-3 items-center">
          <div className="grid grid-cols-2 gap-3 text-[11px] font-mono tabular-nums">
            <div>
              <div className="flex justify-between mb-1">
                <span style={{ color: 'var(--text-muted)' }}>Raw</span>
                <span>{Math.round(inputDb)} dB</span>
              </div>
              <div className={`h-1.5 rounded-full overflow-hidden ${isLight ? 'bg-slate-200' : 'bg-white/10'}`}>
                <div
                  className="h-full bg-slate-400 transition-transform duration-75 origin-left"
                  style={{ transform: `scaleX(${meterPct(inputDb) / 100})` }}
                />
              </div>
            </div>
            <div>
              <div className="flex justify-between mb-1">
                <span style={{ color: 'var(--text-muted)' }}>Cleaned</span>
                <span>{Math.round(outputDb)} dB</span>
              </div>
              <div className={`h-1.5 rounded-full overflow-hidden ${isLight ? 'bg-slate-200' : 'bg-white/10'}`}>
                <div
                  className="h-full bg-[var(--th-accent)] transition-transform duration-75 origin-left"
                  style={{ transform: `scaleX(${meterPct(outputDb) / 100})` }}
                />
              </div>
            </div>
          </div>

          <div className={`inline-flex p-0.5 rounded-lg border gap-0.5 shrink-0 ${wellCls}`} role="group" aria-label="Headphone monitor">
            {[
              { id: 'off', label: 'Mute', icon: VolumeX },
              { id: 'raw', label: 'Raw', icon: Volume2 },
              { id: 'clean', label: 'Clean', icon: Volume2 }
            ].map((m) => {
              const Icon = m.icon;
              const active = listenMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setListenMode(m.id)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11.5px] font-medium cursor-pointer ${
                    active ? 'bg-[var(--th-accent)] text-slate-950 font-semibold' : ''
                  }`}
                >
                  <Icon className="w-3 h-3" aria-hidden="true" />
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Collapsible Card 1: Routing & Acceleration */}
      <section className={`rounded-2xl border overflow-hidden ${cardCls}`}>
        <button
          type="button"
          aria-expanded={routingOpen}
          onClick={() => setRoutingOpen((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-white/[0.03] transition-colors"
        >
          <div className="flex items-center gap-2 min-w-0">
            {routingOpen ? <ChevronDown className="w-4 h-4 shrink-0 text-[var(--th-accent)]" /> : <ChevronRight className="w-4 h-4 shrink-0 opacity-70" />}
            <span className="text-[13.5px] font-bold">Routing &amp; Diagnostics</span>
            {!routingOpen && (
              <span className="text-[11.5px] truncate hidden sm:inline" style={{ color: 'var(--text-muted)' }}>
                {routingSummary}
              </span>
            )}
          </div>
          <span className={`text-[11px] font-semibold shrink-0 ${prefs.bridgeAutoOn && bridgeStatus === 'active' ? 'text-emerald-400' : ''}`} style={!(prefs.bridgeAutoOn && bridgeStatus === 'active') ? { color: 'var(--text-muted)' } : undefined}>
            {prefs.bridgeAutoOn ? (bridgeStatus === 'active' ? 'Bridge Live' : 'Bridge Armed') : 'Bridge Off'}
          </span>
        </button>

        {routingOpen && (
          <div className={`px-4 pb-4 pt-3 border-t space-y-3 ${borderCls}`}>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
              <div className="space-y-1">
                <label htmlFor="voice-engine-pref" className="block text-[11.5px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  Acceleration Priority
                </label>
                <select
                  id="voice-engine-pref"
                  value={prefs.enginePref}
                  onChange={(e) => updatePrefs({ enginePref: e.target.value })}
                  className={`w-full px-3 py-1.5 rounded-lg border text-[12px] cursor-pointer focus:outline-none focus:border-[var(--th-accent)] ${wellCls}`}
                  style={{ color: isLight ? '#0f172a' : '#f1f5f9' }}
                >
                  <option value="auto">Auto (GPU First → CPU Fallback)</option>
                  <option value="gpu_only">GPU Priority Only (CUDA / AMD / DirectML)</option>
                  <option value="cpu_rnnoise">Local CPU RNNoise WASM</option>
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="voice-latency-profile" className="block text-[11.5px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  Ring Buffer / Gaming Latency
                </label>
                <select
                  id="voice-latency-profile"
                  value={prefs.latencyProfile}
                  onChange={(e) => updatePrefs({ latencyProfile: e.target.value })}
                  className={`w-full px-3 py-1.5 rounded-lg border text-[12px] cursor-pointer focus:outline-none focus:border-[var(--th-accent)] ${wellCls}`}
                  style={{ color: isLight ? '#0f172a' : '#f1f5f9' }}
                >
                  {RING_BUFFER_PROFILES.map((rp) => (
                    <option key={rp.id} value={rp.id}>
                      {rp.label} ({rp.delayMs} ms queue)
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="voice-mic-select" className="block text-[11.5px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  Input Microphone
                </label>
                <select
                  id="voice-mic-select"
                  value={prefs.selectedDeviceId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    const found = inputDevices.find((d) => d.deviceId === nextId);
                    updatePrefs({ selectedDeviceId: nextId, selectedDeviceLabel: found?.label || '' });
                    if (isActive) setStatusNote('Microphone changed — stop & start the engine to switch inputs.');
                  }}
                  className={`w-full px-3 py-1.5 rounded-lg border text-[12px] cursor-pointer focus:outline-none focus:border-[var(--th-accent)] ${wellCls}`}
                  style={{ color: isLight ? '#0f172a' : '#f1f5f9' }}
                >
                  <option value="">System Default Microphone</option>
                  {inputDevices.map((d, idx) => (
                    <option key={d.deviceId || idx} value={d.deviceId}>
                      {d.label || `Microphone ${idx + 1}`}
                      {isGpuMicLabel(d.label) ? ' (GPU Denoise)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="voice-bridge-output" className="text-[11.5px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                    Discord Output Bridge
                  </label>
                  <button
                    type="button"
                    onClick={() => updatePrefs({ bridgeAutoOn: !prefs.bridgeAutoOn })}
                    className={`text-[11px] font-semibold cursor-pointer ${prefs.bridgeAutoOn ? 'text-emerald-400' : 'text-[var(--th-accent)]'}`}
                  >
                    {prefs.bridgeAutoOn ? (bridgeStatus === 'active' ? '● Live' : 'Armed') : 'Enable'}
                  </button>
                </div>
                <select
                  id="voice-bridge-output"
                  value={prefs.selectedOutputId}
                  onChange={(e) => updatePrefs({ selectedOutputId: e.target.value })}
                  className={`w-full px-3 py-1.5 rounded-lg border text-[12px] cursor-pointer focus:outline-none focus:border-[var(--th-accent)] ${wellCls}`}
                  style={{ color: isLight ? '#0f172a' : '#f1f5f9' }}
                >
                  <option value="">Select CABLE Input (Virtual Cable)...</option>
                  {outputDevices.map((d, idx) => (
                    <option key={d.deviceId || idx} value={d.deviceId}>
                      {d.label || `Audio Output ${idx + 1}`}
                      {isVirtualCableLabel(d.label) ? ' (Virtual Cable)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {prefs.selectedOutputId && !outputIsVirtualCable && (
              <div className="flex items-center gap-2 text-[11.5px] text-amber-400">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Selected output does not look like a virtual cable — routing to speakers can cause feedback.</span>
              </div>
            )}
            {virtualCableOutputs.length === 0 && (
              <div className={`rounded-xl border px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px] ${wellCls}`}>
                <span style={{ color: 'var(--text-muted)' }}>
                  No virtual cable detected yet. Install free signed <strong>VB-CABLE</strong> once so Discord can pick your cleaned mic.
                </span>
                <button
                  type="button"
                  onClick={openVbCableUrl}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11.5px] font-medium cursor-pointer ${btnCls}`}
                >
                  Get VB-CABLE
                  <ExternalLink className="w-3 h-3" />
                </button>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[12px]">
              <label className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border cursor-pointer ${wellCls}`}>
                <span className="min-w-0">
                  <span className="block font-semibold">Auto-start when bridge armed</span>
                  <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>Launch live processing automatically on app start</span>
                </span>
                <input
                  type="checkbox"
                  checked={Boolean(prefs.autoStartBridge)}
                  onChange={(e) => updatePrefs({ autoStartBridge: e.target.checked })}
                  className="accent-[var(--th-accent)] cursor-pointer shrink-0"
                />
              </label>

              <label className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border cursor-pointer ${wellCls}`}>
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 font-semibold">
                    <Keyboard className="w-3.5 h-3.5 text-[var(--th-accent)]" aria-hidden="true" />
                    Global shortcuts while live
                  </span>
                  <span className="block text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>Ctrl+Shift+M Mute · Ctrl+Shift+B Bypass</span>
                </span>
                <input
                  type="checkbox"
                  checked={Boolean(prefs.hotkeysEnabled)}
                  onChange={(e) => updatePrefs({ hotkeysEnabled: e.target.checked })}
                  className="accent-[var(--th-accent)] cursor-pointer shrink-0"
                />
              </label>
            </div>

            <div className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
              {engine.reason}
              {rnnoiseReady && !engine.gpuOffloadActive && ` · Backend: ${engine.backendLabel}`}
            </div>

            {/* GPU-First Fallback Chain & Ring Buffer Telemetry */}
            <div className={`rounded-xl border p-3 space-y-2 ${wellCls}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                <span className="font-semibold">Suppressor Fallback Pipeline</span>
                {ringHealth && (
                  <span className={`font-mono tabular-nums ${
                    ringHealth.grade === 'optimal' ? 'text-emerald-400' : ringHealth.grade === 'warn' ? 'text-amber-400' : 'text-red-400'
                  }`}>
                    {ringHealth.summary} · Ring {workletStats?.ringFillPct ?? 0}% · Peak {workletStats?.peakDbfs ?? -90} dBFS
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]">
                {fallbackChain.map((tier, idx) => (
                  <div
                    key={tier.id}
                    className={`px-2.5 py-1.5 rounded-lg border flex items-center justify-between gap-1.5 ${
                      tier.status === 'active'
                        ? 'border-emerald-400/45 bg-emerald-500/12 text-emerald-300'
                        : tier.status === 'ready'
                          ? 'border-[var(--th-accent)]/40 text-[var(--th-accent)]'
                          : isLight
                            ? 'border-slate-200 text-slate-500'
                            : 'border-white/[0.08] text-slate-400'
                    }`}
                  >
                    <span className="truncate">{idx + 1}. {tier.label}</span>
                    <span className="uppercase font-mono text-[10px] shrink-0">{tier.status}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Collapsible Card 2: Calibration & A/B Sample Test */}
      <section className={`rounded-2xl border overflow-hidden ${cardCls}`}>
        <button
          type="button"
          aria-expanded={calibOpen}
          onClick={() => setCalibOpen((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-white/[0.03] transition-colors"
        >
          <div className="flex items-center gap-2 min-w-0">
            {calibOpen ? <ChevronDown className="w-4 h-4 shrink-0 text-[var(--th-accent)]" /> : <ChevronRight className="w-4 h-4 shrink-0 opacity-70" />}
            <Sparkles className="w-3.5 h-3.5 text-[var(--th-accent)] shrink-0" aria-hidden="true" />
            <span className="text-[13.5px] font-bold">Auto-Calibration &amp; A/B Sample Test</span>
          </div>
          <span className="text-[11px] shrink-0" style={{ color: 'var(--text-muted)' }}>
            {calibration ? `Discord ${calibration.discordSensitivityDb} dB` : (rawSampleUrl ? 'Samples ready' : '6s calibrate · 5s test')}
          </span>
        </button>

        {calibOpen && (
          <div className={`px-4 pb-4 pt-3 border-t space-y-3 ${borderCls}`}>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!isActive || isCalibrating}
                onClick={runTwoStepCalibration}
                className={`px-3.5 py-1.5 rounded-lg border text-[12px] font-semibold whitespace-nowrap cursor-pointer disabled:opacity-45 ${btnCls}`}
              >
                {calibStep === 'quiet'
                  ? `Step 1/2: Quiet (${calibSecondsLeft}s)...`
                  : calibStep === 'speech'
                    ? `Step 2/2: Talk (${calibSecondsLeft}s)...`
                    : '2-Step Auto-Calibrate (6s)'}
              </button>
              <button
                type="button"
                disabled={!isActive || recording}
                onClick={recordSideBySideSample}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border text-[12px] font-semibold whitespace-nowrap cursor-pointer disabled:opacity-45 ${btnCls}`}
              >
                {recording ? <Square className="w-3 h-3 text-red-500" /> : <Play className="w-3.5 h-3.5" />}
                {recording ? 'Recording Dual (5s)...' : 'Record Raw vs Cleaned (5s)'}
              </button>
            </div>

            {calibration && (
              <div className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 text-[12px] ${wellCls}`}>
                <div className="font-mono tabular-nums text-[11.5px]">
                  Floor <strong>{calibration.noiseFloorDb} dB</strong> · Peak <strong>{calibration.speechPeakDb} dB</strong> · Gain <strong>{calibration.recommendedGainDb >= 0 ? '+' : ''}{calibration.recommendedGainDb} dB</strong> · Discord <strong>{calibration.discordSensitivityDb} dB</strong>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={applyCalibration}
                    className="px-3 py-1 rounded-md bg-[var(--th-accent)] text-slate-950 text-[11.5px] font-semibold cursor-pointer"
                  >
                    Apply
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyDb}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11.5px] font-medium cursor-pointer ${btnCls}`}
                  >
                    {copiedDb ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedDb ? 'Copied' : 'Copy dB'}
                  </button>
                </div>
              </div>
            )}

            {(rawSampleUrl || cleanSampleUrl) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className={`p-2.5 rounded-xl border space-y-1 ${wellCls}`}>
                  <div className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Raw Microphone</div>
                  <audio controls src={rawSampleUrl} className="w-full h-8" aria-label="Raw microphone 5 second recording" />
                </div>
                <div className={`p-2.5 rounded-xl border space-y-1 ${wellCls}`}>
                  <div className="text-[11px] font-semibold text-[var(--th-accent)]">Cleaned Output</div>
                  <audio controls src={cleanSampleUrl} className="w-full h-8" aria-label="Cleaned microphone 5 second recording" />
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Pro Audio Shaping Controls (toggled via Simple | Pro) */}
      {prefs.proMode && (
        <section className={`rounded-2xl border p-4 space-y-3.5 ${cardCls}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[14px] font-bold flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-[var(--th-accent)]" aria-hidden="true" />
              Pro Audio Shaping &amp; Neural Controls
            </h3>
            <span className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
              Live 48 kHz adjustments
            </span>
          </div>

          <EqCurveGraph
            highPassOn={prefs.highPassOn}
            highPassHz={prefs.highPassHz}
            eqOn={prefs.eqOn}
            eqLowDb={prefs.eqLowDb}
            eqMidDb={prefs.eqMidDb}
            eqHighDb={prefs.eqHighDb}
            deEsserOn={prefs.deEsserOn}
            deEsserDb={prefs.deEsserDb}
            bypassed={bypassAll}
            isLight={isLight}
            sampleRate={liveRateHz || 48000}
          />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            <div className={`rounded-xl border p-3.5 space-y-3 text-[12px] ${wellCls}`}>
              <label className="block">
                <div className="flex justify-between mb-1 font-mono tabular-nums">
                  <span>Input Gain Trim (Soft-Knee −0.5 dBFS)</span>
                  <span>{prefs.inputGainDb >= 0 ? '+' : ''}{prefs.inputGainDb.toFixed(1)} dB</span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={18}
                  step={0.5}
                  value={prefs.inputGainDb}
                  onChange={(e) => updatePrefs({ inputGainDb: Number(e.target.value) })}
                  className="w-full accent-[var(--th-accent)] cursor-pointer"
                />
              </label>

              <label className="block">
                <div className="flex justify-between mb-1 font-mono tabular-nums">
                  <span>Original Tone Preservation {prefs.toneGuardOn ? '' : '(Off)'}</span>
                  <span>{Math.round(prefs.tonePreserve * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  disabled={!prefs.toneGuardOn || engine.gpuOffloadActive}
                  value={prefs.tonePreserve}
                  onChange={(e) => updatePrefs({ tonePreserve: Number(e.target.value) })}
                  className="w-full accent-[var(--th-accent)] cursor-pointer disabled:opacity-40"
                />
              </label>

              <label className="block">
                <div className="flex justify-between mb-1 font-mono tabular-nums">
                  <span>RNNoise Strength {engine.gpuOffloadActive ? '(GPU Active)' : ''}</span>
                  <span>{Math.round(prefs.rnnoiseStrength * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  disabled={engine.gpuOffloadActive}
                  value={prefs.rnnoiseStrength}
                  onChange={(e) => updatePrefs({ rnnoiseStrength: Number(e.target.value) })}
                  className="w-full accent-[var(--th-accent)] cursor-pointer disabled:opacity-40"
                />
              </label>

              <label className="block">
                <div className="flex justify-between mb-1 font-mono tabular-nums">
                  <span>Noise Gate Threshold</span>
                  <span>{prefs.gateThresholdDb} dB</span>
                </div>
                <input
                  type="range"
                  min={-75}
                  max={-18}
                  step={1}
                  value={prefs.gateThresholdDb}
                  onChange={(e) => updatePrefs({ gateThresholdDb: Number(e.target.value) })}
                  className="w-full accent-[var(--th-accent)] cursor-pointer"
                />
              </label>

              <label className="block">
                <div className="flex justify-between mb-1 font-mono tabular-nums">
                  <span>High-Pass Rumble Filter</span>
                  <span>{prefs.highPassHz} Hz</span>
                </div>
                <input
                  type="range"
                  min={40}
                  max={180}
                  step={5}
                  value={prefs.highPassHz}
                  onChange={(e) => updatePrefs({ highPassHz: Number(e.target.value) })}
                  className="w-full accent-[var(--th-accent)] cursor-pointer"
                />
              </label>
            </div>

            <div className={`rounded-xl border p-3.5 space-y-3 text-[12px] ${wellCls}`}>
              <label className="block">
                <div className="flex justify-between mb-1 font-mono tabular-nums">
                  <span>Low Warmth (180 Hz)</span>
                  <span>{prefs.eqLowDb >= 0 ? '+' : ''}{prefs.eqLowDb.toFixed(1)} dB</span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={prefs.eqLowDb}
                  onChange={(e) => updatePrefs({ eqLowDb: Number(e.target.value) })}
                  className="w-full accent-[var(--th-accent)] cursor-pointer"
                />
              </label>

              <label className="block">
                <div className="flex justify-between mb-1 font-mono tabular-nums">
                  <span>Mid Clarity (1.8 kHz)</span>
                  <span>{prefs.eqMidDb >= 0 ? '+' : ''}{prefs.eqMidDb.toFixed(1)} dB</span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={prefs.eqMidDb}
                  onChange={(e) => updatePrefs({ eqMidDb: Number(e.target.value) })}
                  className="w-full accent-[var(--th-accent)] cursor-pointer"
                />
              </label>

              <label className="block">
                <div className="flex justify-between mb-1 font-mono tabular-nums">
                  <span>High Air (5 kHz)</span>
                  <span>{prefs.eqHighDb >= 0 ? '+' : ''}{prefs.eqHighDb.toFixed(1)} dB</span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={prefs.eqHighDb}
                  onChange={(e) => updatePrefs({ eqHighDb: Number(e.target.value) })}
                  className="w-full accent-[var(--th-accent)] cursor-pointer"
                />
              </label>

              <label className="block">
                <div className="flex justify-between mb-1 font-mono tabular-nums">
                  <span>De-Esser (6.5 kHz S-cut)</span>
                  <span>{prefs.deEsserDb.toFixed(1)} dB</span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={0}
                  step={0.5}
                  value={prefs.deEsserDb}
                  onChange={(e) => updatePrefs({ deEsserDb: Number(e.target.value) })}
                  className="w-full accent-[var(--th-accent)] cursor-pointer"
                />
              </label>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[12px]">
            {[
              { label: 'Smart Auto-Leveler', val: prefs.autoLevelOn, key: 'autoLevelOn' },
              { label: 'Voice Tone Guard', val: prefs.toneGuardOn, key: 'toneGuardOn' },
              { label: 'CPU RNNoise WASM', val: prefs.rnnoiseOn, key: 'rnnoiseOn' },
              { label: 'Soft Limiter (−0.5 dB)', val: prefs.limiterOn, key: 'limiterOn' },
              { label: '3-Band Voice EQ', val: prefs.eqOn, key: 'eqOn' },
              { label: 'De-Esser', val: prefs.deEsserOn, key: 'deEsserOn' },
              { label: 'High-Pass Filter', val: prefs.highPassOn, key: 'highPassOn' },
              { label: 'Adaptive Noise Gate', val: prefs.noiseGateOn, key: 'noiseGateOn' }
            ].map((item) => (
              <label
                key={item.key}
                className={`flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border cursor-pointer ${wellCls}`}
              >
                <span className="truncate">{item.label}</span>
                <input
                  type="checkbox"
                  checked={Boolean(item.val)}
                  onChange={(e) => updatePrefs({ [item.key]: e.target.checked })}
                  className="accent-[var(--th-accent)] cursor-pointer shrink-0"
                />
              </label>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
