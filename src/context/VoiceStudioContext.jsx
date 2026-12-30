import { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  VOICE_PREFS_STORAGE_KEY,
  CUSTOM_PRESETS_STORAGE_KEY,
  VOICE_PRESETS,
  RING_BUFFER_PROFILES,
  DEFAULT_VOICE_PREFS,
  sanitizeVoicePrefs,
  sanitizeCustomPresets,
  sanitizePresetName,
  createCustomPreset,
  exportPresetsJson,
  parseImportedPresetsJson,
  matchReconnectMic,
  checkSampleRateMismatch,
  isVirtualCableLabel,
  dbToGain,
  rmsToDb,
  resolveProcessingEngine,
  computeTwoStepCalibration
} from '../utils/voiceDspMath.mjs';
import {
  evaluateRingBufferHealth,
  buildSuppressorFallbackChain
} from '../utils/suppressorEngine.mjs';

const VoiceStudioContext = createContext(null);

function loadStoredPrefs() {
  try {
    const raw = window.localStorage?.getItem(VOICE_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_VOICE_PREFS };
    return sanitizeVoicePrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_VOICE_PREFS };
  }
}

function saveStoredPrefs(prefs) {
  try {
    window.localStorage?.setItem(VOICE_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {}
}

function loadCustomPresets() {
  try {
    const raw = window.localStorage?.getItem(CUSTOM_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    return sanitizeCustomPresets(JSON.parse(raw));
  } catch {
    return [];
  }
}

function saveCustomPresets(list) {
  try {
    window.localStorage?.setItem(CUSTOM_PRESETS_STORAGE_KEY, JSON.stringify(list));
  } catch {}
}

export function VoiceStudioProvider({ children, onLog }) {
  const [prefs, setPrefs] = useState(loadStoredPrefs);
  const [customPresets, setCustomPresets] = useState(loadCustomPresets);
  const [audioStatus, setAudioStatus] = useState(null);
  const [inputDevices, setInputDevices] = useState([]);
  const [outputDevices, setOutputDevices] = useState([]);

  // Session & bridge status
  const [isActive, setIsActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [bypassAll, setBypassAll] = useState(false);
  const [reconnectState, setReconnectState] = useState('idle'); // 'idle' | 'waiting' | 'reconnecting'
  const [listenMode, setListenMode] = useState('off'); // 'off' | 'raw' | 'clean'
  const [bridgeStatus, setBridgeStatus] = useState('idle'); // 'idle' | 'active' | 'unsupported' | 'error'
  const [bridgeNote, setBridgeNote] = useState('');
  const [rnnoiseReady, setRnnoiseReady] = useState(false);
  const [rnnoiseLoadNote, setRnnoiseLoadNote] = useState('');
  const [gpuProbe, setGpuProbe] = useState(null);
  const [workletStats, setWorkletStats] = useState(null);

  // Throttled live meters (~12 Hz)
  const [inputDb, setInputDb] = useState(-90);
  const [outputDb, setOutputDb] = useState(-90);
  const [gateOpen, setGateOpen] = useState(false);
  const [vadScore, setVadScore] = useState(0);
  const [liveRateHz, setLiveRateHz] = useState(null);
  const [trackRateHz, setTrackRateHz] = useState(null);
  const [liveLatencyMs, setLiveLatencyMs] = useState(null);

  // User feedback & modals
  const [statusNote, setStatusNote] = useState('');
  const [errorNote, setErrorNote] = useState('');
  const [micPermissionDenied, setMicPermissionDenied] = useState(false);
  const [sampleRateDismissedKey, setSampleRateDismissedKey] = useState('');
  const [wizardOpen, setWizardOpen] = useState(false);

  // 2-step calibration state
  const [calibStep, setCalibStep] = useState('idle'); // 'idle' | 'quiet' | 'speech' | 'done'
  const [calibSecondsLeft, setCalibSecondsLeft] = useState(0);
  const [calibration, setCalibration] = useState(null);
  const [recalibrateHint, setRecalibrateHint] = useState(false);

  // Side-by-side 5s raw vs cleaned recording
  const [recording, setRecording] = useState(false);
  const [rawSampleUrl, setRawSampleUrl] = useState('');
  const [cleanSampleUrl, setCleanSampleUrl] = useState('');

  // Persistent refs for real-time audio graph (zero React re-renders inside audio callback)
  const ctxRef = useRef(null);
  const streamRef = useRef(null);
  const timerRef = useRef(0);
  const bridgeAudioRef = useRef(null);
  const bridgeDestRef = useRef(null);
  const rawRecDestRef = useRef(null);
  const rawAnalyserRef = useRef(null);
  const cleanAnalyserRef = useRef(null);
  const inputGainRef = useRef(null);
  const hpNodeRef = useRef(null);
  const rnnoiseNodeRef = useRef(null);
  const eqLowRef = useRef(null);
  const eqMidRef = useRef(null);
  const eqHighRef = useRef(null);
  const deEsserRef = useRef(null);
  const gateGainRef = useRef(null);
  const limiterRef = useRef(null);
  const muteGainRef = useRef(null);
  const cleanMonitorGainRef = useRef(null);
  const rawMonitorGainRef = useRef(null);
  const gateStateRef = useRef(false);
  const vadRef = useRef(0);
  const rawRecRef = useRef(null);
  const cleanRecRef = useRef(null);
  const rawSampleUrlRef = useRef('');
  const cleanSampleUrlRef = useRef('');
  const calibTimerRef = useRef(0);
  const calibDataRef = useRef({ phase: 'idle', quiet: [], speech: [] });
  const recTimerRef = useRef(0);
  const onLogRef = useRef(onLog);
  const wasmBytesRef = useRef(null);
  const manualStopRef = useRef(false);
  const reconnectTargetRef = useRef({ active: false, deviceId: '', deviceLabel: '' });
  const reconnectingRef = useRef(false);
  const startSessionRef = useRef(null);
  const autoStartedRef = useRef(false);
  const lastCalibMicRef = useRef('');

  useEffect(() => {
    onLogRef.current = onLog;
  }, [onLog]);

  useEffect(() => {
    rawSampleUrlRef.current = rawSampleUrl;
  }, [rawSampleUrl]);

  useEffect(() => {
    cleanSampleUrlRef.current = cleanSampleUrl;
  }, [cleanSampleUrl]);

  // Persist prefs & custom presets
  useEffect(() => {
    saveStoredPrefs(prefs);
  }, [prefs]);

  useEffect(() => {
    saveCustomPresets(customPresets);
  }, [customPresets]);

  const updatePrefs = useCallback((patch) => {
    setPrefs((prev) => sanitizeVoicePrefs({ ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) }));
  }, []);

  const applyPreset = useCallback((presetOrId) => {
    const p = typeof presetOrId === 'string'
      ? (VOICE_PRESETS.find((x) => x.id === presetOrId) || customPresets.find((x) => x.id === presetOrId))
      : presetOrId;
    if (!p) return;
    updatePrefs({
      presetId: p.id,
      rnnoiseOn: typeof p.rnnoiseOn === 'boolean' ? p.rnnoiseOn : true,
      rnnoiseStrength: p.rnnoiseStrength,
      toneGuardOn: typeof p.toneGuardOn === 'boolean' ? p.toneGuardOn : prefs.toneGuardOn,
      tonePreserve: Number.isFinite(p.tonePreserve) ? p.tonePreserve : prefs.tonePreserve,
      autoLevelOn: typeof p.autoLevelOn === 'boolean' ? p.autoLevelOn : prefs.autoLevelOn,
      inputGainDb: p.inputGainDb,
      limiterOn: typeof p.limiterOn === 'boolean' ? p.limiterOn : true,
      highPassOn: typeof p.highPassOn === 'boolean' ? p.highPassOn : true,
      highPassHz: p.hpHz ?? p.highPassHz,
      eqOn: typeof p.eqOn === 'boolean' ? p.eqOn : true,
      eqLowDb: p.eqLowDb,
      eqMidDb: p.eqMidDb,
      eqHighDb: p.eqHighDb,
      deEsserOn: typeof p.deEsserOn === 'boolean' ? p.deEsserOn : true,
      deEsserDb: p.deEsserDb,
      noiseGateOn: typeof p.noiseGateOn === 'boolean' ? p.noiseGateOn : true,
      gateThresholdDb: p.gateDb ?? p.gateThresholdDb
    });
  }, [updatePrefs, customPresets, prefs.toneGuardOn, prefs.tonePreserve, prefs.autoLevelOn]);

  const saveCustomPreset = useCallback((name) => {
    const created = createCustomPreset(name, liveSettingsRef.current.prefs);
    setCustomPresets((prev) => {
      const next = [...prev, created].slice(-12);
      return next;
    });
    updatePrefs({ presetId: created.id });
    setStatusNote(`Saved custom preset "${created.label}".`);
    return created;
  }, [updatePrefs]);

  const renameCustomPreset = useCallback((id, newName) => {
    const label = sanitizePresetName(newName, '');
    if (!label) return false;
    let found = false;
    setCustomPresets((prev) => prev.map((p) => {
      if (p.id !== id) return p;
      found = true;
      return { ...p, label };
    }));
    if (found) setStatusNote(`Renamed preset to "${label}".`);
    return found;
  }, []);

  const deleteCustomPreset = useCallback((id) => {
    setCustomPresets((prev) => prev.filter((p) => p.id !== id));
    setPrefs((prev) => (prev.presetId === id ? { ...prev, presetId: 'balanced' } : prev));
    setStatusNote('Deleted custom preset.');
  }, []);

  const exportCustomPresetsJson = useCallback(() => {
    return exportPresetsJson(customPresets);
  }, [customPresets]);

  const importCustomPresetsJson = useCallback((jsonText) => {
    const res = parseImportedPresetsJson(jsonText, customPresets);
    if (!res.ok) {
      setErrorNote(res.error);
      return res;
    }
    setCustomPresets(res.presets);
    setStatusNote(`Imported ${res.addedCount} custom preset${res.addedCount === 1 ? '' : 's'}.`);
    return res;
  }, [customPresets]);

  const dismissRecalibrateHint = useCallback(() => {
    setRecalibrateHint(false);
  }, []);

  // Fetch GPU / installed audio companion status once
  const refreshAudioStatus = useCallback(async () => {
    if (!window.electronAPI?.getAudioStatus) return null;
    try {
      const res = await window.electronAPI.getAudioStatus();
      if (res && res.ok) setAudioStatus(res);
      return res;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    refreshAudioStatus();
  }, [refreshAudioStatus]);

  // Non-blocking WebGPU high-performance adapter probe (D3D12 / Vulkan discrete GPU check)
  useEffect(() => {
    let cancelled = false;
    async function probeWebGpu() {
      if (typeof navigator === 'undefined' || !navigator.gpu?.requestAdapter) {
        if (!cancelled) setGpuProbe({ available: false, isFallback: true, label: '' });
        return;
      }
      try {
        const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
        if (!adapter || cancelled) return;
        const info = adapter.info || {};
        const desc = [info.vendor, info.architecture, info.description].filter(Boolean).join(' ').trim();
        const isFallback = Boolean(adapter.isFallbackAdapter || /swiftshader|warp|software/i.test(desc));
        if (!cancelled) {
          setGpuProbe({
            available: true,
            isFallback,
            label: desc || (isFallback ? 'Software Adapter' : 'Hardware Compute Adapter')
          });
        }
      } catch {
        if (!cancelled) setGpuProbe({ available: false, isFallback: true, label: '' });
      }
    }
    probeWebGpu();
    return () => { cancelled = true; };
  }, []);

  // Enumerate input/output audio devices, auto-pick VB-CABLE, and auto-reconnect unplugged USB mic
  const refreshDevices = useCallback(async () => {
    if (!navigator?.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const mics = list.filter((d) => d.kind === 'audioinput');
      const outs = list.filter((d) => d.kind === 'audiooutput');
      setInputDevices(mics);
      setOutputDevices(outs);
      setPrefs((prev) => {
        if (prev.selectedOutputId && outs.some((o) => o.deviceId === prev.selectedOutputId)) {
          return prev;
        }
        const cable = outs.find((o) => isVirtualCableLabel(o.label));
        return cable ? { ...prev, selectedOutputId: cable.deviceId } : prev;
      });

      const target = reconnectTargetRef.current;
      if (target.active && !reconnectingRef.current && startSessionRef.current) {
        const matched = matchReconnectMic(mics, target.deviceId, target.deviceLabel);
        if (matched) {
          reconnectingRef.current = true;
          setReconnectState('reconnecting');
          setStatusNote(`Reconnecting ${matched.label || 'microphone'}...`);
          updatePrefs({ selectedDeviceId: matched.deviceId, selectedDeviceLabel: matched.label || target.deviceLabel });
          try {
            await startSessionRef.current({
              isReconnect: true,
              overrideDeviceId: matched.deviceId,
              overrideDeviceLabel: matched.label || target.deviceLabel
            });
          } finally {
            reconnectingRef.current = false;
          }
        }
      }
    } catch {}
  }, [updatePrefs]);

  useEffect(() => {
    refreshDevices();
    const md = navigator?.mediaDevices;
    if (!md?.addEventListener) return undefined;
    md.addEventListener('devicechange', refreshDevices);
    return () => md.removeEventListener('devicechange', refreshDevices);
  }, [refreshDevices]);

  const virtualCableOutputs = useMemo(
    () => outputDevices.filter((o) => isVirtualCableLabel(o.label)),
    [outputDevices]
  );

  // GPU-first, CPU-fallback resolver (CUDA/Tensor, AMD Compute, DirectML/Vulkan WebGPU -> CPU RNNoise)
  const engine = useMemo(() => {
    const guidance = audioStatus?.guidance || {};
    return resolveProcessingEngine({
      enginePref: prefs.enginePref,
      gpuName: audioStatus?.gpuName || guidance?.gpuName || '',
      hasTensorCoreGpu: Boolean(guidance?.hasTensorCoreGpu),
      hasAmdRx: Boolean(guidance?.hasAmdRx),
      gpuHardware: guidance?.gpuHardware || null,
      webGpuAdapter: gpuProbe,
      installedOptions: Array.isArray(guidance?.options) ? guidance.options : [],
      inputDevices,
      selectedDeviceId: prefs.selectedDeviceId
    });
  }, [audioStatus, gpuProbe, prefs.enginePref, prefs.selectedDeviceId, inputDevices]);

  const rawSampleRateCheck = useMemo(() => checkSampleRateMismatch({
    contextRateHz: liveRateHz,
    trackRateHz,
    windowsDefaultRateHz: audioStatus?.defaultMic?.sampleRateHz
  }), [liveRateHz, trackRateHz, audioStatus?.defaultMic?.sampleRateHz]);

  const sampleRateWarning = useMemo(() => {
    if (!rawSampleRateCheck.mismatch) return null;
    const key = `${rawSampleRateCheck.source}:${rawSampleRateCheck.actualHz}`;
    if (sampleRateDismissedKey === key) return null;
    return { ...rawSampleRateCheck, key };
  }, [rawSampleRateCheck, sampleRateDismissedKey]);

  const dismissSampleRateWarning = useCallback(() => {
    if (sampleRateWarning?.key) setSampleRateDismissedKey(sampleRateWarning.key);
  }, [sampleRateWarning]);

  const activeLatencyProfile = useMemo(
    () => RING_BUFFER_PROFILES.find((p) => p.id === prefs.latencyProfile) || RING_BUFFER_PROFILES[1],
    [prefs.latencyProfile]
  );

  const ringHealth = useMemo(() => {
    if (!workletStats) return null;
    return evaluateRingBufferHealth({
      ...workletStats,
      targetDelayMs: activeLatencyProfile.delayMs
    });
  }, [workletStats, activeLatencyProfile.delayMs]);

  const fallbackChain = useMemo(() => {
    const guidance = audioStatus?.guidance || {};
    return buildSuppressorFallbackChain({
      computeBackend: engine.computeBackend,
      gpuOffloadActive: engine.gpuOffloadActive,
      isDiscreteGpu: engine.isDiscreteGpu,
      hasTensorCoreGpu: Boolean(guidance?.hasTensorCoreGpu),
      hasAmdRx: Boolean(guidance?.hasAmdRx),
      rnnoiseReady
    });
  }, [audioStatus, engine, rnnoiseReady]);

  const liveSettingsRef = useRef({ prefs, listenMode, muted, bypassAll, engine });
  useEffect(() => {
    liveSettingsRef.current = { prefs, listenMode, muted, bypassAll, engine };
  }, [prefs, listenMode, muted, bypassAll, engine]);

  // Apply VB-CABLE output routing
  const applyBridgeSink = useCallback(async (enabled, targetSinkId) => {
    const audioEl = bridgeAudioRef.current;
    const dest = bridgeDestRef.current;
    if (!enabled || !dest || !audioEl) {
      if (audioEl) {
        try {
          audioEl.pause();
          audioEl.srcObject = null;
        } catch {}
      }
      setBridgeStatus('idle');
      setBridgeNote('');
      return;
    }
    if (!targetSinkId) {
      setBridgeStatus('idle');
      setBridgeNote('Choose a virtual cable output (like CABLE Input) to send your cleaned mic to Discord.');
      try {
        audioEl.pause();
        audioEl.srcObject = null;
      } catch {}
      return;
    }
    if (typeof audioEl.setSinkId !== 'function') {
      setBridgeStatus('unsupported');
      setBridgeNote('Output routing (setSinkId) requires the Windows Desktop app or Chromium.');
      return;
    }
    try {
      await audioEl.setSinkId(targetSinkId);
      audioEl.srcObject = dest.stream;
      audioEl.volume = 1.0;
      await audioEl.play();
      setBridgeStatus('active');
      setBridgeNote('Live 48 kHz processed mic is streaming to your Discord virtual cable.');
    } catch (err) {
      setBridgeStatus('error');
      setBridgeNote(err?.message || 'Could not route audio to the selected output device.');
    }
  }, []);

  useEffect(() => {
    if (isActive) {
      applyBridgeSink(prefs.bridgeAutoOn, prefs.selectedOutputId);
    } else if (bridgeAudioRef.current) {
      try {
        bridgeAudioRef.current.pause();
        bridgeAudioRef.current.srcObject = null;
      } catch {}
      setBridgeStatus('idle');
    }
  }, [isActive, prefs.bridgeAutoOn, prefs.selectedOutputId, applyBridgeSink]);

  // Sync live DSP parameters smoothly without restarting mic stream
  useEffect(() => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    const t = ctx.currentTime;
    const hasWorklet = Boolean(rnnoiseNodeRef.current);
    const activeBypass = Boolean(bypassAll);
    if (inputGainRef.current) {
      // Feed RNNoise clean nominal signal for accurate VAD; worklet applies soft-knee gain post-denoise
      inputGainRef.current.gain.setTargetAtTime(activeBypass || hasWorklet ? 1.0 : dbToGain(prefs.inputGainDb), t, 0.02);
    }
    if (hpNodeRef.current) {
      hpNodeRef.current.frequency.setTargetAtTime(!activeBypass && prefs.highPassOn ? prefs.highPassHz : 20, t, 0.025);
    }
    if (eqLowRef.current && eqMidRef.current && eqHighRef.current) {
      eqLowRef.current.gain.setTargetAtTime(!activeBypass && prefs.eqOn ? prefs.eqLowDb : 0, t, 0.025);
      eqMidRef.current.gain.setTargetAtTime(!activeBypass && prefs.eqOn ? prefs.eqMidDb : 0, t, 0.025);
      eqHighRef.current.gain.setTargetAtTime(!activeBypass && prefs.eqOn ? prefs.eqHighDb : 0, t, 0.025);
    }
    if (deEsserRef.current) {
      deEsserRef.current.gain.setTargetAtTime(!activeBypass && prefs.deEsserOn ? prefs.deEsserDb : 0, t, 0.025);
    }
    if (limiterRef.current) {
      // When Bypass All is on or limiter disabled, keep compressor strictly flat
      const useLim = !activeBypass && prefs.limiterOn;
      const thresh = !useLim ? 0 : (prefs.toneGuardOn ? -1.0 : -6.0);
      const ratio = !useLim ? 1 : (prefs.toneGuardOn ? 20 : 12);
      limiterRef.current.threshold.setTargetAtTime(thresh, t, 0.02);
      limiterRef.current.ratio.setTargetAtTime(ratio, t, 0.02);
    }
    if (muteGainRef.current) {
      muteGainRef.current.gain.setTargetAtTime(muted ? 0 : 1, t, 0.012);
    }
    if (cleanMonitorGainRef.current && rawMonitorGainRef.current) {
      cleanMonitorGainRef.current.gain.setTargetAtTime(listenMode === 'clean' && !muted ? 0.85 : 0, t, 0.02);
      rawMonitorGainRef.current.gain.setTargetAtTime(listenMode === 'raw' && !muted ? 0.85 : 0, t, 0.02);
    }
    if (rnnoiseNodeRef.current) {
      try {
        rnnoiseNodeRef.current.port.postMessage({
          type: 'config',
          enabled: Boolean(!activeBypass && engine.useCpuRnnoise && prefs.rnnoiseOn && !muted),
          bypassAll: activeBypass,
          autoLevelOn: prefs.autoLevelOn,
          strength: prefs.rnnoiseStrength,
          toneGuardOn: prefs.toneGuardOn,
          tonePreserve: prefs.tonePreserve,
          outputGain: dbToGain(prefs.inputGainDb),
          latencyProfile: prefs.latencyProfile
        });
      } catch {}
    }
  }, [prefs, muted, bypassAll, listenMode, engine.useCpuRnnoise]);

  // Keep Electron tray alive & unthrottled only while studio is live
  useEffect(() => {
    window.electronAPI?.setVoiceStudioActive?.(isActive)?.catch?.(() => {});
  }, [isActive]);

  // Sync OS-level global hotkeys preference (registered in Electron only while studio is active)
  useEffect(() => {
    window.electronAPI?.setVoiceStudioHotkeys?.(Boolean(prefs.hotkeysEnabled))?.catch?.(() => {});
  }, [prefs.hotkeysEnabled]);

  // Prompt gently for re-calibration if selected input mic changes after a calibration
  useEffect(() => {
    if (!calibration || !lastCalibMicRef.current) return;
    const currentKey = prefs.selectedDeviceId || prefs.selectedDeviceLabel || '';
    if (currentKey && currentKey !== lastCalibMicRef.current) {
      setRecalibrateHint(true);
    }
  }, [prefs.selectedDeviceId, prefs.selectedDeviceLabel, calibration]);

  const cancelCalibration = useCallback(() => {
    if (calibTimerRef.current) {
      clearInterval(calibTimerRef.current);
      calibTimerRef.current = 0;
    }
    calibDataRef.current = { phase: 'idle', quiet: [], speech: [] };
    setCalibStep('idle');
    setCalibSecondsLeft(0);
  }, []);

  const teardownAudioGraph = useCallback((preserveReconnect = false) => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = 0;
    }
    if (recTimerRef.current) {
      clearTimeout(recTimerRef.current);
      recTimerRef.current = 0;
    }
    cancelCalibration();
    if (bridgeAudioRef.current) {
      try {
        bridgeAudioRef.current.pause();
        bridgeAudioRef.current.srcObject = null;
      } catch {}
    }
    [rawRecRef, cleanRecRef].forEach((ref) => {
      if (ref.current && ref.current.state !== 'inactive') {
        try { ref.current.stop(); } catch {}
      }
      ref.current = null;
    });
    if (rnnoiseNodeRef.current) {
      try { rnnoiseNodeRef.current.port.postMessage({ type: 'dispose' }); } catch {}
      try { rnnoiseNodeRef.current.disconnect(); } catch {}
      rnnoiseNodeRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try { t.onended = null; } catch {}
        t.stop();
      });
      streamRef.current = null;
    }
    if (ctxRef.current) {
      ctxRef.current.close().catch(() => {});
      ctxRef.current = null;
    }
    bridgeDestRef.current = null;
    rawRecDestRef.current = null;
    rawAnalyserRef.current = null;
    cleanAnalyserRef.current = null;
    inputGainRef.current = null;
    hpNodeRef.current = null;
    eqLowRef.current = null;
    eqMidRef.current = null;
    eqHighRef.current = null;
    deEsserRef.current = null;
    gateGainRef.current = null;
    limiterRef.current = null;
    muteGainRef.current = null;
    cleanMonitorGainRef.current = null;
    rawMonitorGainRef.current = null;
    vadRef.current = 0;
    setVadScore(0);
    setWorkletStats(null);
    setRnnoiseReady(false);
    setIsActive(false);
    setMuted(false);
    setBypassAll(false);
    setBridgeStatus('idle');
    setLiveRateHz(null);
    setTrackRateHz(null);
    setLiveLatencyMs(null);
    setRecording(false);
    setInputDb(-90);
    setOutputDb(-90);
    setGateOpen(false);
    if (!preserveReconnect) {
      reconnectTargetRef.current = { active: false, deviceId: '', deviceLabel: '' };
      setReconnectState('idle');
      window.electronAPI?.setVoiceStudioActive?.(false)?.catch?.(() => {});
    }
  }, [cancelCalibration]);

  const stopSession = useCallback(() => {
    manualStopRef.current = true;
    teardownAudioGraph(false);
  }, [teardownAudioGraph]);

  useEffect(() => () => {
    manualStopRef.current = true;
    teardownAudioGraph(false);
    if (rawSampleUrlRef.current) URL.revokeObjectURL(rawSampleUrlRef.current);
    if (cleanSampleUrlRef.current) URL.revokeObjectURL(cleanSampleUrlRef.current);
  }, [teardownAudioGraph]);

  const startSession = useCallback(async (opts = {}) => {
    const isReconnect = Boolean(opts?.isReconnect);
    if (isActive && !isReconnect) return;
    manualStopRef.current = false;
    setErrorNote('');
    setMicPermissionDenied(false);
    if (!isReconnect) setStatusNote('');
    setRnnoiseLoadNote('');
    if (!navigator?.mediaDevices?.getUserMedia) {
      setErrorNote('Microphone capture is unavailable in this environment.');
      return;
    }
    const { prefs: curPrefs, listenMode: curListen, engine: curEngine } = liveSettingsRef.current;
    const targetDeviceId = typeof opts?.overrideDeviceId === 'string' ? opts.overrideDeviceId : curPrefs.selectedDeviceId;

    try {
      const audioConstraints = {
        noiseSuppression: curPrefs.webrtcNs,
        echoCancellation: curPrefs.echoCancel,
        autoGainControl: curPrefs.autoGain,
        channelCount: 1,
        sampleRate: 48000,
        latency: 0.01
      };
      if (targetDeviceId) {
        audioConstraints.deviceId = { ideal: targetDeviceId };
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      streamRef.current = stream;

      const primaryTrack = stream.getAudioTracks()[0];
      const detectedLabel = opts?.overrideDeviceLabel || primaryTrack?.label || curPrefs.selectedDeviceLabel || '';
      const detectedTrackRate = Number(primaryTrack?.getSettings?.()?.sampleRate) || null;
      setTrackRateHz(detectedTrackRate);
      if (detectedLabel && detectedLabel !== curPrefs.selectedDeviceLabel) {
        updatePrefs({ selectedDeviceLabel: detectedLabel });
      }
      reconnectTargetRef.current = { active: false, deviceId: targetDeviceId || '', deviceLabel: detectedLabel };
      setReconnectState('idle');

      // Watch for USB mic unplug / hardware disconnect so we auto-reconnect cleanly on replug
      if (primaryTrack) {
        primaryTrack.onended = () => {
          if (manualStopRef.current) return;
          reconnectTargetRef.current = {
            active: true,
            deviceId: targetDeviceId || '',
            deviceLabel: primaryTrack.label || detectedLabel
          };
          teardownAudioGraph(true);
          setReconnectState('waiting');
          setStatusNote(`${primaryTrack.label || 'Microphone'} disconnected — waiting to auto-reconnect when plugged back in.`);
          onLogRef.current?.({
            title: 'Microphone disconnected',
            type: 'warn',
            message: 'Voice Studio is waiting for your USB mic to reconnect.'
          });
        };
      }

      refreshDevices();

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const profileCfg = RING_BUFFER_PROFILES.find((p) => p.id === curPrefs.latencyProfile) || RING_BUFFER_PROFILES[1];
      let ctx;
      try {
        ctx = new AudioCtx({ latencyHint: profileCfg.latencyHint, sampleRate: 48000 });
      } catch {
        ctx = new AudioCtx({ latencyHint: 'interactive' });
      }
      ctxRef.current = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }

      const source = ctx.createMediaStreamSource(stream);

      // Raw signal tap (for Raw meter, Headphone A/B monitor, and dual sample recorder)
      const rawAnalyser = ctx.createAnalyser();
      rawAnalyser.fftSize = 512;
      rawAnalyserRef.current = rawAnalyser;
      const rawMonitor = ctx.createGain();
      rawMonitor.gain.value = curListen === 'raw' ? 0.85 : 0;
      rawMonitorGainRef.current = rawMonitor;
      const rawRecDest = ctx.createMediaStreamDestination();
      rawRecDestRef.current = rawRecDest;

      source.connect(rawAnalyser);
      rawAnalyser.connect(rawMonitor);
      rawMonitor.connect(ctx.destination);
      source.connect(rawRecDest);

      // Processed chain: Input Gain -> High-Pass -> RNNoise WASM (when CPU fallback) -> 3-Band EQ -> De-Esser -> Gate -> Soft Limiter -> Mute
      const inputGain = ctx.createGain();
      inputGain.gain.value = dbToGain(curPrefs.inputGainDb);
      inputGainRef.current = inputGain;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = curPrefs.highPassOn ? curPrefs.highPassHz : 20;
      hp.Q.value = 0.707;
      hpNodeRef.current = hp;

      // Optional dedicated AudioWorklet RNNoise WASM processor (zero allocations on audio thread)
      let rnnoiseNode = null;
      if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
        try {
          await ctx.audioWorklet.addModule('./rnnoise-worklet.js');
          if (!wasmBytesRef.current) {
            const resp = await fetch('./rnnoise.wasm');
            if (resp.ok) wasmBytesRef.current = await resp.arrayBuffer();
          }
          if (wasmBytesRef.current) {
            rnnoiseNode = new AudioWorkletNode(ctx, 'rnnoise-worklet', {
              numberOfInputs: 1,
              numberOfOutputs: 1,
              outputChannelCount: [1],
                processorOptions: {
                  enabled: Boolean(!liveSettingsRef.current.bypassAll && curEngine.useCpuRnnoise && curPrefs.rnnoiseOn),
                  bypassAll: Boolean(liveSettingsRef.current.bypassAll),
                  autoLevelOn: curPrefs.autoLevelOn,
                  strength: curPrefs.rnnoiseStrength,
                  toneGuardOn: curPrefs.toneGuardOn,
                  tonePreserve: curPrefs.tonePreserve,
                  outputGain: dbToGain(curPrefs.inputGainDb),
                  latencyProfile: curPrefs.latencyProfile
                }
              });
              rnnoiseNode.port.onmessage = (ev) => {
                const msg = ev.data;
                if (!msg) return;
                if (msg.type === 'ready') {
                  setRnnoiseReady(Boolean(msg.ok));
                } else if (msg.type === 'vad') {
                  vadRef.current = Number(msg.value) || 0;
                } else if (msg.type === 'stats') {
                  if (document.visibilityState === 'visible') {
                    setWorkletStats({
                      processUsAvg: msg.processUsAvg,
                      processUsPeak: msg.processUsPeak,
                      budgetPct: msg.budgetPct,
                      queueDelayMs: msg.queueDelayMs,
                      ringFillPct: msg.ringFillPct ?? 0,
                      underruns: msg.underruns,
                      overruns: msg.overruns,
                      toneMatchPct: msg.toneMatchPct ?? 100,
                      activeMixPct: msg.activeMixPct ?? Math.round(curPrefs.rnnoiseStrength * 100),
                      peakDbfs: msg.peakDbfs ?? -90,
                      levelerDb: msg.levelerDb ?? 0,
                      latencyProfile: msg.latencyProfile
                    });
                  }
                } else if (msg.type === 'error') {
                  setRnnoiseLoadNote(msg.message || 'RNNoise worklet bypassed.');
                }
              };
              // Keep inputGain transparent so RNNoise VAD sees clean nominal audio
              inputGain.gain.value = 1.0;
              // Send a cloned ArrayBuffer so cached bytes stay intact across restarts
              const copy = wasmBytesRef.current.slice(0);
              rnnoiseNode.port.postMessage({ type: 'init', wasmBytes: copy }, [copy]);
              rnnoiseNode.port.postMessage({
                type: 'config',
                enabled: Boolean(!liveSettingsRef.current.bypassAll && curEngine.useCpuRnnoise && curPrefs.rnnoiseOn),
                bypassAll: Boolean(liveSettingsRef.current.bypassAll),
                autoLevelOn: curPrefs.autoLevelOn,
                strength: curPrefs.rnnoiseStrength,
                toneGuardOn: curPrefs.toneGuardOn,
                tonePreserve: curPrefs.tonePreserve,
                outputGain: dbToGain(curPrefs.inputGainDb),
                latencyProfile: curPrefs.latencyProfile
              });
              rnnoiseNodeRef.current = rnnoiseNode;
          }
        } catch {
          rnnoiseNode = null;
          setRnnoiseReady(false);
          setRnnoiseLoadNote('RNNoise AudioWorklet unavailable here — running lightweight Web Audio filters.');
        }
      }

      const eqLow = ctx.createBiquadFilter();
      eqLow.type = 'lowshelf';
      eqLow.frequency.value = 180;
      eqLow.gain.value = curPrefs.eqOn ? curPrefs.eqLowDb : 0;
      eqLowRef.current = eqLow;

      const eqMid = ctx.createBiquadFilter();
      eqMid.type = 'peaking';
      eqMid.frequency.value = 1800;
      eqMid.Q.value = 1.0;
      eqMid.gain.value = curPrefs.eqOn ? curPrefs.eqMidDb : 0;
      eqMidRef.current = eqMid;

      const eqHigh = ctx.createBiquadFilter();
      eqHigh.type = 'highshelf';
      eqHigh.frequency.value = 5000;
      eqHigh.gain.value = curPrefs.eqOn ? curPrefs.eqHighDb : 0;
      eqHighRef.current = eqHigh;

      const deEsser = ctx.createBiquadFilter();
      deEsser.type = 'peaking';
      deEsser.frequency.value = 6500;
      deEsser.Q.value = 2.2;
      deEsser.gain.value = curPrefs.deEsserOn ? curPrefs.deEsserDb : 0;
      deEsserRef.current = deEsser;

      const gate = ctx.createGain();
      gate.gain.value = 1;
      gateGainRef.current = gate;

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = curPrefs.limiterOn ? -6 : 0;
      limiter.knee.value = 6;
      limiter.ratio.value = curPrefs.limiterOn ? 12 : 1;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.06;
      limiterRef.current = limiter;

      const muteGain = ctx.createGain();
      muteGain.gain.value = 1;
      muteGainRef.current = muteGain;

      const cleanAnalyser = ctx.createAnalyser();
      cleanAnalyser.fftSize = 512;
      cleanAnalyserRef.current = cleanAnalyser;

      const cleanMonitor = ctx.createGain();
      cleanMonitor.gain.value = curListen === 'clean' ? 0.85 : 0;
      cleanMonitorGainRef.current = cleanMonitor;

      const bridgeDest = ctx.createMediaStreamDestination();
      bridgeDestRef.current = bridgeDest;

      // Connect graph cleanly
      source.connect(inputGain);
      inputGain.connect(hp);
      if (rnnoiseNode) {
        hp.connect(rnnoiseNode);
        rnnoiseNode.connect(eqLow);
      } else {
        hp.connect(eqLow);
      }
      eqLow.connect(eqMid);
      eqMid.connect(eqHigh);
      eqHigh.connect(deEsser);
      deEsser.connect(gate);
      gate.connect(limiter);
      limiter.connect(muteGain);
      muteGain.connect(cleanAnalyser);
      cleanAnalyser.connect(cleanMonitor);
      cleanMonitor.connect(ctx.destination);
      cleanAnalyser.connect(bridgeDest);

      const baseLat = Number(ctx.baseLatency) || 0;
      const outLat = Number(ctx.outputLatency) || 0;
      const totalLatMs = baseLat + outLat > 0 ? Math.round((baseLat + outLat) * 1000 * 10) / 10 : null;
      setLiveRateHz(ctx.sampleRate);
      setLiveLatencyMs(totalLatMs);

      // Low-load ~12 Hz (80 ms) meter + adaptive gate + calibration sampling loop
      const rawBuf = new Float32Array(rawAnalyser.fftSize);
      const cleanBuf = new Float32Array(cleanAnalyser.fftSize);
      timerRef.current = window.setInterval(() => {
        if (!rawAnalyserRef.current || !cleanAnalyserRef.current || !ctxRef.current) return;
        rawAnalyserRef.current.getFloatTimeDomainData(rawBuf);
        cleanAnalyserRef.current.getFloatTimeDomainData(cleanBuf);

        let sumRaw = 0;
        for (let i = 0; i < rawBuf.length; i += 1) sumRaw += rawBuf[i] * rawBuf[i];
        const rawDbVal = rmsToDb(Math.sqrt(sumRaw / rawBuf.length));

        let sumClean = 0;
        for (let i = 0; i < cleanBuf.length; i += 1) sumClean += cleanBuf[i] * cleanBuf[i];
        const cleanDbVal = rmsToDb(Math.sqrt(sumClean / cleanBuf.length));

        const s = liveSettingsRef.current;
        const shouldOpen = s.bypassAll || !s.prefs.noiseGateOn || rawDbVal >= s.prefs.gateThresholdDb;
        if (shouldOpen !== gateStateRef.current) {
          gateStateRef.current = shouldOpen;
          setGateOpen(shouldOpen);
        }
        const targetGain = shouldOpen ? 1.0 : 0.06;
        gateGainRef.current?.gain.setTargetAtTime(targetGain, ctxRef.current.currentTime, shouldOpen ? 0.005 : 0.055);

        if (calibDataRef.current.phase === 'quiet') {
          calibDataRef.current.quiet.push(rawDbVal);
        } else if (calibDataRef.current.phase === 'speech') {
          calibDataRef.current.speech.push(rawDbVal);
        }

        // Skip React UI meter re-renders while window is minimized/hidden in tray
        if (document.visibilityState === 'visible') {
          setInputDb(rawDbVal);
          setOutputDb(cleanDbVal);
          setVadScore(vadRef.current);
        }
      }, 80);

      setIsActive(true);
      setMuted(false);
      if (curPrefs.bridgeAutoOn && curPrefs.selectedOutputId) {
        await applyBridgeSink(true, curPrefs.selectedOutputId);
      }
      setStatusNote(
        curEngine.gpuOffloadActive
          ? `Running in GPU Priority mode (${curEngine.shortLabel}) at ${(ctx.sampleRate / 1000).toFixed(0)} kHz — CPU RNNoise bypassed.`
          : `Running lightweight CPU RNNoise WASM fallback at ${(ctx.sampleRate / 1000).toFixed(0)} kHz${totalLatMs !== null ? ` (~${totalLatMs} ms)` : ''} — stays live in tray.`
      );
      onLogRef.current?.({
        title: 'Voice Studio started',
        type: 'info',
        message: `${curEngine.label} active at ${ctx.sampleRate} Hz.`
      });
    } catch (err) {
      const denied = err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError';
      setMicPermissionDenied(denied);
      setErrorNote(
        denied
          ? 'Microphone permission was denied. Allow mic access in Windows Privacy settings to start Voice Studio.'
          : (err?.message || 'Could not start microphone session.')
      );
      stopSession();
    }
  }, [isActive, refreshDevices, applyBridgeSink, stopSession, teardownAudioGraph, updatePrefs]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => !prev);
  }, []);

  const toggleBypassAll = useCallback(() => {
    setBypassAll((prev) => !prev);
  }, []);

  // Listen to safe OS-level global shortcuts from Electron main process
  useEffect(() => {
    const unsub = window.electronAPI?.onVoiceStudioHotkey?.((payload) => {
      if (!payload || !isActive) return;
      if (payload.action === 'toggle_mute') {
        setMuted((prev) => !prev);
      } else if (payload.action === 'toggle_bypass') {
        setBypassAll((prev) => !prev);
      }
    });
    return typeof unsub === 'function' ? unsub : undefined;
  }, [isActive]);

  // 2-step calibration: Step 1 quiet floor (3s) -> Step 2 normal talking (3s)
  const runTwoStepCalibration = useCallback(() => {
    if (!isActive || calibStep === 'quiet' || calibStep === 'speech') return;
    cancelCalibration();
    setCalibration(null);
    setRecalibrateHint(false);
    calibDataRef.current = { phase: 'quiet', quiet: [], speech: [] };
    setCalibStep('quiet');
    setCalibSecondsLeft(3);
    setStatusNote('Step 1/2: Stay quiet for 3 seconds to measure your room noise floor...');

    let ticks = 0;
    calibTimerRef.current = window.setInterval(() => {
      ticks += 1;
      if (ticks < 3) {
        setCalibSecondsLeft(3 - ticks);
        return;
      }
      if (ticks === 3) {
        calibDataRef.current.phase = 'speech';
        setCalibStep('speech');
        setCalibSecondsLeft(3);
        setStatusNote('Step 2/2: Talk normally for 3 seconds so we can balance your gain & gate...');
        return;
      }
      if (ticks < 6) {
        setCalibSecondsLeft(6 - ticks);
        return;
      }
      clearInterval(calibTimerRef.current);
      calibTimerRef.current = 0;
      const { quiet, speech } = calibDataRef.current;
      calibDataRef.current = { phase: 'idle', quiet: [], speech: [] };
      const res = computeTwoStepCalibration(quiet, speech);
      lastCalibMicRef.current = liveSettingsRef.current.prefs.selectedDeviceId || liveSettingsRef.current.prefs.selectedDeviceLabel || '';
      setRecalibrateHint(false);
      setCalibration(res);
      setCalibStep('done');
      setCalibSecondsLeft(0);
      setStatusNote(`Calibration ready: Gate ${res.recommendedGateDb} dB · Gain ${res.recommendedGainDb >= 0 ? '+' : ''}${res.recommendedGainDb} dB · Discord ${res.discordSensitivityDb} dB.`);
    }, 1000);
  }, [isActive, calibStep, cancelCalibration]);

  const applyCalibration = useCallback(() => {
    if (!calibration) return;
    updatePrefs({
      noiseGateOn: true,
      gateThresholdDb: calibration.recommendedGateDb,
      inputGainDb: calibration.recommendedGainDb
    });
    setStatusNote(`Applied calibrated gate (${calibration.recommendedGateDb} dB) and input gain (${calibration.recommendedGainDb >= 0 ? '+' : ''}${calibration.recommendedGainDb} dB).`);
  }, [calibration, updatePrefs]);

  // Dual synchronized 5-second Raw vs Cleaned recording
  const recordSideBySideSample = useCallback(() => {
    const rawStream = rawRecDestRef.current?.stream;
    const cleanStream = bridgeDestRef.current?.stream;
    if (!rawStream || !cleanStream || recording || typeof MediaRecorder === 'undefined') return;
    try {
      const rawChunks = [];
      const cleanChunks = [];
      const mrRaw = new MediaRecorder(rawStream);
      const mrClean = new MediaRecorder(cleanStream);
      rawRecRef.current = mrRaw;
      cleanRecRef.current = mrClean;

      let doneCount = 0;
      const finishCheck = () => {
        doneCount += 1;
        if (doneCount < 2) return;
        if (rawSampleUrlRef.current) URL.revokeObjectURL(rawSampleUrlRef.current);
        if (cleanSampleUrlRef.current) URL.revokeObjectURL(cleanSampleUrlRef.current);
        setRawSampleUrl(URL.createObjectURL(new Blob(rawChunks, { type: mrRaw.mimeType || 'audio/webm' })));
        setCleanSampleUrl(URL.createObjectURL(new Blob(cleanChunks, { type: mrClean.mimeType || 'audio/webm' })));
        setRecording(false);
        setStatusNote('Raw vs Cleaned 5-second side-by-side samples are ready to play.');
      };

      mrRaw.ondataavailable = (e) => { if (e.data.size > 0) rawChunks.push(e.data); };
      mrClean.ondataavailable = (e) => { if (e.data.size > 0) cleanChunks.push(e.data); };
      mrRaw.onstop = finishCheck;
      mrClean.onstop = finishCheck;

      setRecording(true);
      setStatusNote('Recording simultaneous 5s Raw & Cleaned samples — speak normally...');
      mrRaw.start();
      mrClean.start();
      recTimerRef.current = window.setTimeout(() => {
        if (mrRaw.state !== 'inactive') mrRaw.stop();
        if (mrClean.state !== 'inactive') mrClean.stop();
      }, 5000);
    } catch {
      setRecording(false);
      setErrorNote('Side-by-side recording is unavailable in this browser.');
    }
  }, [recording]);

  useEffect(() => {
    startSessionRef.current = startSession;
  }, [startSession]);

  // Opt-in auto-start once on launch when bridge is armed & autoStartBridge is enabled
  useEffect(() => {
    if (autoStartedRef.current) return;
    if (prefs.bridgeAutoOn && prefs.autoStartBridge && !isActive && startSessionRef.current) {
      autoStartedRef.current = true;
      startSessionRef.current();
    }
  }, [prefs.bridgeAutoOn, prefs.autoStartBridge, isActive]);

  const retryReconnect = useCallback(() => {
    startSession({ isReconnect: true });
  }, [startSession]);

  const openMicPrivacy = useCallback(() => {
    window.electronAPI?.openWindowsSettings?.('ms-settings:privacy-microphone').catch(() => {});
  }, []);

  const openSoundSettings = useCallback(() => {
    window.electronAPI?.openWindowsSettings?.('ms-settings:sound').catch(() => {});
  }, []);

  const openVbCableUrl = useCallback(() => {
    window.electronAPI?.openExternalUrl?.('https://vb-audio.com/Cable/').catch(() => {});
  }, []);

  const value = useMemo(() => ({
    prefs,
    updatePrefs,
    applyPreset,
    customPresets,
    saveCustomPreset,
    renameCustomPreset,
    deleteCustomPreset,
    exportCustomPresetsJson,
    importCustomPresetsJson,
    audioStatus,
    refreshAudioStatus,
    inputDevices,
    outputDevices,
    virtualCableOutputs,
    refreshDevices,
    engine,
    fallbackChain,
    gpuProbe,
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
    vadScore,
    liveRateHz,
    trackRateHz,
    liveLatencyMs,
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
    cancelCalibration,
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
  }), [
    prefs,
    updatePrefs,
    applyPreset,
    customPresets,
    saveCustomPreset,
    renameCustomPreset,
    deleteCustomPreset,
    exportCustomPresetsJson,
    importCustomPresetsJson,
    audioStatus,
    refreshAudioStatus,
    inputDevices,
    outputDevices,
    virtualCableOutputs,
    refreshDevices,
    engine,
    fallbackChain,
    gpuProbe,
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
    bridgeStatus,
    bridgeNote,
    inputDb,
    outputDb,
    gateOpen,
    vadScore,
    liveRateHz,
    trackRateHz,
    liveLatencyMs,
    sampleRateWarning,
    dismissSampleRateWarning,
    statusNote,
    errorNote,
    micPermissionDenied,
    wizardOpen,
    calibStep,
    calibSecondsLeft,
    calibration,
    recalibrateHint,
    dismissRecalibrateHint,
    runTwoStepCalibration,
    cancelCalibration,
    applyCalibration,
    recording,
    rawSampleUrl,
    cleanSampleUrl,
    recordSideBySideSample,
    startSession,
    stopSession,
    openMicPrivacy,
    openSoundSettings,
    openVbCableUrl
  ]);

  return (
    <VoiceStudioContext.Provider value={value}>
      {/* Single persistent hidden bridge <audio> element kept alive across tabs & tray */}
      <audio ref={bridgeAudioRef} hidden playsInline aria-hidden="true" />
      {children}
    </VoiceStudioContext.Provider>
  );
}

export function useVoiceStudio() {
  const ctx = useContext(VoiceStudioContext);
  if (!ctx) {
    throw new Error('useVoiceStudio must be used within VoiceStudioProvider');
  }
  return ctx;
}
