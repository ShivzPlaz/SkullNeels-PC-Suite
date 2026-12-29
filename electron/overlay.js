const path = require('path');
const {
  DEFAULT_HUD_OPACITY,
  normalizeHudCorner,
  normalizeHudOpacity,
  normalizeHudOffset,
  validateHudHotkey,
  createHudWindowController
} = require('./hud-layout');
const {
  DEFAULT_TELEMETRY_DECK_CORNER,
  DEFAULT_TELEMETRY_DECK_HOTKEY,
  DEFAULT_HUD_SCALE,
  normalizeTelemetryDeckMode,
  normalizeHudScale,
  resolveActiveGameName,
  resolveGamePingForHud,
  resolveFrameGenInfo,
  computeRollingLongestFrameMs,
  analyzeHudBottleneck,
  getTelemetryDeckWindowSize
} = require('./hud-telemetry-deck');
const telemetryService = require('./engines/telemetry-service');

function buildStatsSig(mode, scale, corner, opacity, hotkey, activeGameName, gamePingMs, stats, disableBlur = false) {
  const base = `${mode}|${scale}|${corner}|${opacity}|${hotkey}|${activeGameName}|${gamePingMs ?? ''}|${disableBlur ? 'nb' : 'b'}`;
  if (!stats || typeof stats !== 'object') return `${base}|none`;
  return [
    base,
    stats.fps ?? '',
    stats.fpsCap ?? '',
    stats.renderedFps ?? '',
    stats.frameGenActive ? '1' : '0',
    stats.fgBadgeText ?? '',
    stats.fgMultiplier ?? '',
    stats.fgSource ?? '',
    stats.fgUnavailable ? '1' : '0',
    stats.telemetryBinaryValid === false ? '0' : '1',
    stats.telemetryBinaryStale ? '1' : '0',
    stats.telemetryBinaryReason ?? '',
    stats.avgFrameTimeMs ?? '',
    stats.fps1Low ?? '',
    stats.fps01Low ?? '',
    stats.fpsAdvisory || '',
    stats.cpuUsage ?? '',
    stats.cpuTemp ?? '',
    stats.gpuUsage ?? '',
    stats.gpuTemp ?? '',
    stats.ramUsage ?? '',
    stats.usedMemGB ?? '',
    stats.totalMemGB ?? '',
    stats.busiestThreadPct ?? '',
    stats.vramUsedGB ?? '',
    stats.vramTotalGB ?? '',
    stats.pingMs ?? '',
    stats.gamePingMs ?? '',
    stats.activePowerPlan ?? '',
    stats.activePriority ?? '',
    stats.gamingUltraStatus ?? '',
    stats.d3dFullscreen ? '1' : '0',
    stats.isOccluded ? '1' : '0'
  ].join('|');
}

function createOverlayController(deps = {}) {
  const telSvc = deps.telemetryService || telemetryService;
  let activeMode = 'off';
  let activeScale = DEFAULT_HUD_SCALE;
  let activeCorner = DEFAULT_TELEMETRY_DECK_CORNER;
  let activeOpacity = 0.85;
  let activeOffsetX = 0;
  let activeOffsetY = 0;
  let activeHotkey = DEFAULT_TELEMETRY_DECK_HOTKEY;
  let activeVisualMode = 'full_3d';
  let activeGraphTheme = { curveColor: '', pulseColor: '#fde047', gridColor: '#ffffff', gridOpacity: 0.12 };
  let isOccluded = false;
  let pendingOcclusionSync = false;
  let appVersion = '';
  let latestStats = null;
  let ftHistory = [];
  let lastFtGameApp = '';
  let lastPushedSig = '';
  let wasD3dFullscreen = false;

  const isBlurDisabled = () => {
    const modeOff = activeVisualMode === 'lite' || activeVisualMode === 'reduced_motion';
    const isFs = Boolean(latestStats && latestStats.d3dFullscreen);
    return modeOff || isFs;
  };

  const getMarginsForCorner = () => ({ marginX: 14, marginY: 12, offsetX: activeOffsetX, offsetY: activeOffsetY });

  const recordSample = (stats) => {
    if (!stats || typeof stats !== 'object') return;
    const appKey = typeof stats.fpsApp === 'string' ? stats.fpsApp.trim().toLowerCase() : '';
    if (appKey && lastFtGameApp && appKey !== lastFtGameApp) {
      ftHistory.length = 0;
    }
    if (appKey) lastFtGameApp = appKey;
    const now = Date.now();
    const fps = Number(stats.fps);
    const hasLiveFps = Number.isFinite(fps) && fps > 0;
    const rawAvgFt = Number(stats.avgFrameTimeMs);
    const baseMs = hasLiveFps
      ? ((Number.isFinite(rawAvgFt) && rawAvgFt > 0) ? rawAvgFt : (1000 / fps))
      : 0;
    const fg = hasLiveFps ? getCachedFrameGen(stats) : null;
    const ms = (hasLiveFps && fg && fg.isFrameGenActive && fg.renderedFps > 0)
      ? Math.max(baseMs, 1000 / fg.renderedFps)
      : baseMs;
    if (ms > 0) {
      ftHistory.push({ ts: now, ms });
      const cutoff = now - 60000;
      while (ftHistory.length > 0 && ftHistory[0].ts < cutoff) {
        ftHistory.shift();
      }
      if (ftHistory.length > 180) {
        ftHistory.splice(0, ftHistory.length - 180);
      }
    } else if (ftHistory.length > 0) {
      ftHistory.length = 0;
    }
  };

  let lastFgStatsRef = null;
  let lastFgResult = null;
  const getCachedFrameGen = (stats) => {
    if (!stats || typeof stats !== 'object') return resolveFrameGenInfo({});
    if (stats === lastFgStatsRef && lastFgResult) return lastFgResult;
    lastFgStatsRef = stats;
    lastFgResult = resolveFrameGenInfo(stats);
    return lastFgResult;
  };

  const buildFullPayload = (preResolvedName, preResolvedPing) => {
    const s = latestStats || {};
    const activeGameName = preResolvedName !== undefined ? preResolvedName : resolveActiveGameName(s);
    const gamePingMs = preResolvedPing !== undefined ? preResolvedPing : resolveGamePingForHud(s, activeGameName);
    const frameGen = getCachedFrameGen(s);
    const hasLiveFps = Number.isFinite(Number(s.fps)) && Number(s.fps) > 0;
    return {
      mode: activeMode,
      scale: normalizeHudScale(activeScale, DEFAULT_HUD_SCALE),
      corner: activeCorner,
      opacity: normalizeHudOpacity(activeOpacity, DEFAULT_HUD_OPACITY),
      hotkey: activeHotkey,
      disableBlur: isBlurDisabled(),
      visualMode: activeVisualMode,
      graphTheme: activeGraphTheme,
      isFullscreen: Boolean(s.d3dFullscreen),
      activeGameName,
      gamePingMs,
      frameGen,
      clearHistory: !hasLiveFps,
      longestFrameMs: (activeMode === 'detailed' && hasLiveFps) ? computeRollingLongestFrameMs(ftHistory, 60000) : null,
      bottleneck: analyzeHudBottleneck(s),
      stats: s
    };
  };

  let hudWinCtrl = null;

  const resetRenderCaches = () => {
    lastPushedSig = '';
    lastFgStatsRef = null;
    lastFgResult = null;
    wasD3dFullscreen = false;
  };

  const pushOverlayData = (force = false) => {
    if (activeMode === 'off') {
      hudWinCtrl.hide();
      return false;
    }
    if (isOccluded && !force) {
      pendingOcclusionSync = true;
      return false;
    }
    if (!hudWinCtrl.isDomReady()) return false;
    const s = (latestStats && typeof latestStats === 'object') ? latestStats : {};
    const scale = normalizeHudScale(activeScale, DEFAULT_HUD_SCALE);
    const opacity = normalizeHudOpacity(activeOpacity, DEFAULT_HUD_OPACITY);
    const activeGameName = resolveActiveGameName(s);
    const gamePingMs = resolveGamePingForHud(s, activeGameName);
    const disableBlur = isBlurDisabled();
    const nextSig = buildStatsSig(
      activeMode,
      scale,
      activeCorner,
      opacity,
      activeHotkey,
      activeGameName,
      gamePingMs,
      latestStats,
      disableBlur
    );
    if (!force && nextSig === lastPushedSig) return true;
    let sent = false;
    try {
      sent = Boolean(hudWinCtrl.sendPayload(buildFullPayload(activeGameName, gamePingMs)));
    } catch {
      sent = false;
    }
    if (sent) {
      pendingOcclusionSync = false;
      lastPushedSig = nextSig;
    } else {
      pendingOcclusionSync = true;
    }
    return sent;
  };

  hudWinCtrl = createHudWindowController({
    hudKey: 'stats',
    channel: 'hud:payload',
    htmlPath: path.join(__dirname, 'overlay.html'),
    defaultCorner: DEFAULT_TELEMETRY_DECK_CORNER,
    defaultSize: getTelemetryDeckWindowSize('compact', DEFAULT_HUD_SCALE),
    getCorner: () => activeCorner,
    getOpacity: () => activeOpacity,
    getMargins: getMarginsForCorner,
    shouldBeVisible: () => activeMode !== 'off',
    onDomReady: () => pushOverlayData(true),
    onVisible: () => pushOverlayData(true),
    onResetState: () => resetRenderCaches(),
    onHudHwndChange: (key, hwnd) => telSvc.setHudHwnd(key, hwnd),
    onCrashLoopExhausted: ({ reason, exitCode }) => {
      activeMode = 'off';
      resetRenderCaches();
      const title = 'Performance HUD Disabled';
      const body = `Telemetry HUD stopped after repeated renderer crashes (${reason}, exit code ${exitCode}). Re-enable it from Settings or Tray when ready.`;
      if (typeof deps.notifyUser === 'function') {
        try { deps.notifyUser(title, body); } catch {}
        return;
      }
      try {
        const { Notification } = require('electron');
        if (Notification && typeof Notification.isSupported === 'function' && Notification.isSupported()) {
          new Notification({ title, body }).show();
        }
      } catch {}
    },
    getDisplayPayload: () => buildFullPayload(),
    deps
  });

  const createOrShowOverlay = ({
    mode,
    scale,
    corner,
    opacity,
    offsetX,
    offsetY,
    hotkey,
    version,
    stats
  } = {}) => {
    if (mode !== undefined) {
      const next = normalizeTelemetryDeckMode(mode, 'compact');
      activeMode = next === 'off' ? 'compact' : next;
    } else if (activeMode === 'off') {
      activeMode = 'compact';
    }
    if (scale !== undefined && scale !== null) activeScale = normalizeHudScale(scale, DEFAULT_HUD_SCALE);
    if (corner) activeCorner = normalizeHudCorner(corner, DEFAULT_TELEMETRY_DECK_CORNER);
    if (opacity !== undefined && opacity !== null) activeOpacity = normalizeHudOpacity(opacity, DEFAULT_HUD_OPACITY);
    if (offsetX !== undefined && offsetX !== null) activeOffsetX = normalizeHudOffset(offsetX, 0);
    if (offsetY !== undefined && offsetY !== null) activeOffsetY = normalizeHudOffset(offsetY, 0);
    if (hotkey !== undefined) {
      const hv = validateHudHotkey(hotkey);
      if (hv.valid) activeHotkey = hv.hotkey;
    }
    if (version !== undefined) appVersion = String(version || '');
    if (stats && typeof stats === 'object') {
      latestStats = stats;
      recordSample(stats);
    }

    const win = hudWinCtrl.createOrShow();
    if (win && hudWinCtrl.isDomReady()) {
      hudWinCtrl.reanchor({ remeasure: true });
      pushOverlayData(true);
    }
    return win;
  };

  const destroyOverlay = () => {
    activeMode = 'off';
    resetRenderCaches();
    lastFtGameApp = '';
    ftHistory.length = 0;
    hudWinCtrl.destroy();
  };

  const updateOverlayMode = (mode) => {
    activeMode = normalizeTelemetryDeckMode(mode, 'off');
    if (activeMode === 'off') {
      hudWinCtrl.destroy();
      return null;
    }
    const win = hudWinCtrl.createOrShow();
    if (win && hudWinCtrl.isDomReady()) {
      hudWinCtrl.reanchor({ remeasure: true });
      pushOverlayData(true);
    }
    return win;
  };

  const updateOverlayScale = (scale) => {
    activeScale = normalizeHudScale(scale, DEFAULT_HUD_SCALE);
    if (hudWinCtrl.getWindow() && activeMode !== 'off') {
      hudWinCtrl.reanchor({ remeasure: true });
      pushOverlayData(true);
    }
  };

  const updateOverlayStats = (stats) => {
    const safeStats = (stats && typeof stats === 'object') ? stats : null;
    latestStats = safeStats;
    // Sync native occlusion signal when telemetry provides it
    if (safeStats && (typeof safeStats.isOccluded === 'boolean' || typeof safeStats.occluded === 'boolean')) {
      const nextOcc = safeStats.isOccluded === true || safeStats.occluded === true;
      if (nextOcc !== isOccluded) {
        isOccluded = nextOcc;
        if (!isOccluded && pendingOcclusionSync && activeMode !== 'off') {
          pendingOcclusionSync = false;
          pushOverlayData(true);
        }
      }
    }
    // Track frame-time history only when Detailed mode could consume MAX 60S or active HUD needs it
    if (activeMode === 'detailed' && safeStats) {
      recordSample(safeStats);
    }
    if (activeMode === 'off') return;
    const win = hudWinCtrl.getWindow();
    if (!win || win.isDestroyed() || !hudWinCtrl.isDomReady()) return;
    if (isOccluded) {
      pendingOcclusionSync = true;
      return;
    }

    const becameVisible = hudWinCtrl.showInactiveAndTrack();
    const isFs = Boolean(safeStats && safeStats.d3dFullscreen);
    const fsTransition = isFs !== wasD3dFullscreen;
    wasD3dFullscreen = isFs;
    pushOverlayData(becameVisible || fsTransition);
    if (becameVisible || fsTransition) {
      hudWinCtrl.bumpTopmostIfVisible();
    }
  };

  const updateOverlayCorner = (corner) => {
    activeCorner = normalizeHudCorner(corner, DEFAULT_TELEMETRY_DECK_CORNER);
    if (hudWinCtrl.getWindow() && activeMode !== 'off') {
      hudWinCtrl.reanchor({ remeasure: true });
      pushOverlayData(true);
    }
  };

  const updateOverlayOpacity = (opacity) => {
    activeOpacity = normalizeHudOpacity(opacity, DEFAULT_HUD_OPACITY);
    if (hudWinCtrl.getWindow() && activeMode !== 'off') {
      pushOverlayData(true);
    }
  };

  const updateOverlayOffsets = (offsetX, offsetY) => {
    if (offsetX !== undefined && offsetX !== null) activeOffsetX = normalizeHudOffset(offsetX, activeOffsetX);
    if (offsetY !== undefined && offsetY !== null) activeOffsetY = normalizeHudOffset(offsetY, activeOffsetY);
    if (hudWinCtrl.getWindow() && activeMode !== 'off') {
      hudWinCtrl.reanchor({ remeasure: false });
    }
  };

  const updateOverlayHotkey = (hotkey) => {
    const hv = validateHudHotkey(hotkey);
    if (hv.valid) {
      activeHotkey = hv.hotkey;
      if (hudWinCtrl.getWindow() && activeMode !== 'off') {
        pushOverlayData(true);
      }
    }
  };

  const updateOverlayVisualMode = (visualMode) => {
    const clean = typeof visualMode === 'string' ? visualMode.trim().toLowerCase() : '';
    const nextMode = ['full_3d', 'lite', 'reduced_motion'].includes(clean) ? clean : 'full_3d';
    if (nextMode === activeVisualMode) return;
    activeVisualMode = nextMode;
    if (hudWinCtrl.getWindow() && activeMode !== 'off') {
      pushOverlayData(true);
    }
  };

  const updateOverlayGraphTheme = (theme) => {
    if (!theme || typeof theme !== 'object') return;
    const hexRe = /^#[0-9a-f]{6}$/i;
    const next = { ...activeGraphTheme };
    if (typeof theme.curveColor === 'string') {
      const c = theme.curveColor.trim().toLowerCase();
      next.curveColor = (c === '' || hexRe.test(c)) ? c : activeGraphTheme.curveColor;
    }
    if (typeof theme.pulseColor === 'string' && hexRe.test(theme.pulseColor.trim())) {
      next.pulseColor = theme.pulseColor.trim().toLowerCase();
    }
    if (typeof theme.gridColor === 'string' && hexRe.test(theme.gridColor.trim())) {
      next.gridColor = theme.gridColor.trim().toLowerCase();
    }
    if (theme.gridOpacity !== undefined && Number.isFinite(Number(theme.gridOpacity))) {
      next.gridOpacity = Number(Math.max(0.04, Math.min(0.65, Number(theme.gridOpacity))).toFixed(2));
    }
    if (JSON.stringify(next) === JSON.stringify(activeGraphTheme)) return;
    activeGraphTheme = next;
    if (hudWinCtrl.getWindow() && activeMode !== 'off') {
      pushOverlayData(true);
    }
  };

  const updateOverlayOcclusion = (occluded) => {
    const nextOcc = Boolean(occluded);
    if (nextOcc === isOccluded) return;
    isOccluded = nextOcc;
    if (!isOccluded && pendingOcclusionSync && activeMode !== 'off') {
      pendingOcclusionSync = false;
      pushOverlayData(true);
      hudWinCtrl.bumpTopmostIfVisible();
    }
  };

  // Compatibility no-ops for legacy call sites until all tests migrate
  const bumpTopmostIfVisible = () => {
    if (activeMode === 'off') {
      hudWinCtrl.hide();
      return;
    }
    hudWinCtrl.bumpTopmostIfVisible();
  };

  const refreshAfterGpuTransition = () => {
    resetRenderCaches();
    isOccluded = false;
    pendingOcclusionSync = false;
    if (activeMode === 'off') return;
    if (hudWinCtrl.getWindow() && !hudWinCtrl.getWindow().isDestroyed()) {
      hudWinCtrl.reanchor({ remeasure: true });
      pushOverlayData(true);
      hudWinCtrl.bumpTopmostIfVisible();
    } else {
      hudWinCtrl.createOrShow();
    }
  };

  const isOverlayVisible = () => activeMode !== 'off' && hudWinCtrl.isVisible();

  return {
    createOrShowOverlay,
    destroyOverlay,
    updateOverlayMode,
    updateOverlayScale,
    updateOverlayStats,
    updateOverlayCorner,
    updateOverlayOpacity,
    updateOverlayOffsets,
    updateOverlayHotkey,
    updateOverlayVisualMode,
    updateOverlayGraphTheme,
    updateOverlayOcclusion,
    refreshAfterGpuTransition,
    updateOverlayTheme: () => {},
    updateOverlayFontSize: () => {},
    updateOverlayLayout: () => {},
    updateOverlayMetrics: () => {},
    bumpTopmostIfVisible,
    isOverlayVisible,
    getWindow: () => hudWinCtrl.getWindow(),
    getCoordinator: () => hudWinCtrl.getCoordinator(),
    getState: () => ({
      activeMode,
      overlayWanted: activeMode !== 'off',
      activeScale,
      activeCorner,
      activeOpacity,
      activeOffsetX,
      activeOffsetY,
      activeHotkey,
      activeVisualMode,
      activeGraphTheme,
      disableBlur: isBlurDisabled(),
      isOccluded,
      longestFrameMs: computeRollingLongestFrameMs(ftHistory, 60000),
      lastPushedSig
    })
  };
}

const defaultOverlay = createOverlayController();

module.exports = {
  ...defaultOverlay,
  createOverlayController,
  buildStatsSig
};
