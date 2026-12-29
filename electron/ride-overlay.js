/** @type {Record<string, any>} */
let electronMod = {};
try {
  electronMod = require('electron');
} catch {}
const { BrowserWindow, screen } = (electronMod && typeof electronMod === 'object') ? electronMod : {};
const path = require('path');

const RIDE_STRIP_HEIGHT_PX = 130;

function computeOverlayBounds(workArea) {
  const wa = workArea && typeof workArea === 'object'
    ? workArea
    : { x: 0, y: 0, width: 1280, height: 720 };
  const x = Math.round(Number(wa.x) || 0);
  const w = Math.max(320, Math.round(Number(wa.width) || 1280));
  const waTop = Math.round(Number(wa.y) || 0);
  const waH = Math.max(RIDE_STRIP_HEIGHT_PX, Math.round(Number(wa.height) || 720));
  return {
    x,
    y: waTop + waH - RIDE_STRIP_HEIGHT_PX,
    width: w,
    height: RIDE_STRIP_HEIGHT_PX
  };
}

/**
 * Dedicated frameless, transparent, click-through taskbar overlay controller.
 * Strictly anti-cheat safe: sandbox: true, focusable: false, setIgnoreMouseEvents(true)
 * without mouse forwarding. Auto-destroys immediately after the ride finishes.
 */
function createRideOverlayController(options = {}) {
  const getPreloadPath = typeof options.getPreloadPath === 'function'
    ? options.getPreloadPath
    : () => path.join(__dirname, 'preload.js');
  const getAppUrl = typeof options.getAppUrl === 'function' ? options.getAppUrl : () => '';

  let win = null;
  let pendingPayload = null;
  let destroyTimer = null;
  let activeRunId = 0;

  const clearDestroyTimer = () => {
    if (destroyTimer) {
      clearTimeout(destroyTimer);
      destroyTimer = null;
    }
  };

  const destroyOverlay = () => {
    clearDestroyTimer();
    if (win && !win.isDestroyed()) {
      try { win.destroy(); } catch {}
    }
    win = null;
    pendingPayload = null;
  };

  const scheduleFallbackDestroy = (ms = 14000) => {
    clearDestroyTimer();
    destroyTimer = setTimeout(() => destroyOverlay(), ms);
    destroyTimer.unref?.();
  };

  const sendPayload = (payload) => {
    pendingPayload = payload;
    if (win && !win.isDestroyed() && win.webContents && !win.webContents.isLoading()) {
      try {
        win.webContents.send('gaming:rideTransition', payload);
      } catch {}
    }
  };

  const ensureWindow = () => {
    if (!BrowserWindow || !screen) return null;
    if (win && !win.isDestroyed()) {
      try {
        const display = screen.getPrimaryDisplay();
        const bounds = computeOverlayBounds(display?.workArea);
        win.setBounds(bounds);
        win.setIgnoreMouseEvents(true);
        win.setAlwaysOnTop(true, 'screen-saver');
      } catch {}
      return win;
    }

    const display = screen.getPrimaryDisplay();
    const bounds = computeOverlayBounds(display?.workArea);

    win = new BrowserWindow({
      ...bounds,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      closable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      show: false,
      webPreferences: {
        preload: getPreloadPath(),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    });

    win.setIgnoreMouseEvents(true);
    try { win.setAlwaysOnTop(true, 'screen-saver'); } catch {}
    try { win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch {}

    win.webContents.on('did-finish-load', () => {
      if (!win || win.isDestroyed()) return;
      try { win.showInactive(); } catch {}
      if (pendingPayload) {
        try { win.webContents.send('gaming:rideTransition', pendingPayload); } catch {}
      }
    });

    win.on('closed', () => {
      clearDestroyTimer();
      win = null;
    });

    const baseUrl = String(getAppUrl() || '').trim();
    if (baseUrl.startsWith('http://') || baseUrl.startsWith('https://')) {
      const sep = baseUrl.includes('?') ? '&' : '?';
      win.loadURL(`${baseUrl}${sep}rideOverlay=1`).catch(() => destroyOverlay());
    } else if (baseUrl) {
      win.loadFile(baseUrl, { query: { rideOverlay: '1' } }).catch(() => destroyOverlay());
    } else {
      win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), { query: { rideOverlay: '1' } }).catch(() => destroyOverlay());
    }

    return win;
  };

  const isStaleRun = (runId) => {
    if (runId === null || runId === undefined) return false;
    return Number(runId) !== activeRunId;
  };

  const trigger = (payload = {}) => {
    clearDestroyTimer();
    const runId = ++activeRunId;
    const mode = payload.mode === 'exit' ? 'exit' : 'launch';
    const phase = payload.phase === 'complete' ? 'complete' : 'active';
    const progress = Number.isFinite(Number(payload.progress))
      ? Math.max(0, Math.min(1, Number(payload.progress)))
      : null;
    const nextPayload = {
      mode,
      phase,
      progress,
      runId,
      runSeq: Number(payload.runSeq) || runId
    };

    if (!BrowserWindow || !screen) {
      return { ok: true, mode, phase, progress, runId, headless: true };
    }
    ensureWindow();
    sendPayload(nextPayload);
    scheduleFallbackDestroy(phase === 'complete' ? 6000 : 45000);
    return { ok: true, mode, phase, progress, runId };
  };

  const updateProgress = (mode, progress = 0, runId = null) => {
    if (isStaleRun(runId)) return false;
    if (!win || win.isDestroyed()) return false;
    const clamped = Math.max(0, Math.min(1, Number(progress) || 0));
    sendPayload({
      mode: mode === 'exit' ? 'exit' : (pendingPayload?.mode || 'launch'),
      phase: 'active',
      progress: clamped,
      runId: activeRunId,
      runSeq: pendingPayload?.runSeq || activeRunId
    });
    scheduleFallbackDestroy(45000);
    return true;
  };

  const complete = (mode, runId = null) => {
    if (isStaleRun(runId)) return false;
    if (!win || win.isDestroyed()) return false;
    sendPayload({
      mode: mode === 'exit' ? 'exit' : (pendingPayload?.mode || 'launch'),
      phase: 'complete',
      progress: 1,
      runId: activeRunId,
      runSeq: pendingPayload?.runSeq || activeRunId
    });
    scheduleFallbackDestroy(6000);
    return true;
  };

  const cancel = (runId = null) => {
    if (isStaleRun(runId)) return false;
    activeRunId += 1;
    destroyOverlay();
    return true;
  };

  const handleFinished = (runId = null) => {
    if (isStaleRun(runId)) return;
    clearDestroyTimer();
    const finishedRunId = activeRunId;
    destroyTimer = setTimeout(() => {
      if (activeRunId === finishedRunId) destroyOverlay();
    }, 120);
    destroyTimer.unref?.();
  };

  const getActiveRunId = () => activeRunId;

  return {
    trigger,
    updateProgress,
    complete,
    cancel,
    handleFinished,
    destroyOverlay,
    getActiveRunId,
    computeOverlayBounds
  };
}

module.exports = {
  RIDE_STRIP_HEIGHT_PX,
  computeOverlayBounds,
  createRideOverlayController
};
