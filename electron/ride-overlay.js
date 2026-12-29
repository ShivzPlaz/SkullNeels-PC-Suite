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

function resolveOverlayLoadTarget(baseUrl, fallbackHtmlPath) {
  const raw = String(baseUrl || '').trim();
  if (raw.startsWith('http://') || raw.startsWith('https://')) {
    try {
      const u = new URL(raw);
      u.searchParams.set('rideOverlay', '1');
      return { kind: 'url', value: u.toString() };
    } catch {
      const sep = raw.includes('?') ? '&' : '?';
      return { kind: 'url', value: `${raw}${sep}rideOverlay=1` };
    }
  }
  // For file:// URIs (packaged app.asar on Windows, paths with spaces/apostrophes)
  // or empty baseUrl, NEVER pass a file:// URI to BrowserWindow.loadFile() —
  // always load the real filesystem path via loadFile(..., { query }).
  if (!raw || raw.startsWith('file://')) {
    return { kind: 'file', value: fallbackHtmlPath, query: { rideOverlay: '1' } };
  }
  return { kind: 'file', value: raw, query: { rideOverlay: '1' } };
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

    const fallbackHtmlPath = path.join(__dirname, '..', 'dist', 'index.html');
    const target = resolveOverlayLoadTarget(getAppUrl(), fallbackHtmlPath);
    const onLoadErr = (err) => {
      console.error('[ride-overlay] failed to load overlay:', err?.message || err);
      destroyOverlay();
    };
    if (target.kind === 'url') {
      win.loadURL(target.value).catch(onLoadErr);
    } else {
      win.loadFile(target.value, { query: target.query }).catch(onLoadErr);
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
    const progress = (payload.progress !== null && payload.progress !== undefined && Number.isFinite(Number(payload.progress)))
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
  const getPending = () => pendingPayload;

  return {
    trigger,
    updateProgress,
    complete,
    cancel,
    handleFinished,
    destroyOverlay,
    getActiveRunId,
    getPending,
    computeOverlayBounds
  };
}

/**
 * Coordinates parallel apply/revert tasks (e.g. 'profile' and 'launchpad')
 * with the active taskbar ride run so the ride starts when changes begin,
 * advances smoothly with real progress, and completes only when all active
 * tasks finish (or safety timeout triggers).
 */
function createRideSyncCoordinator() {
  let runId = 0;
  let mode = null;
  const pending = new Set();
  const taskProgress = new Map();

  const begin = (nextMode, tasks = [], nextRunId = 0) => {
    mode = nextMode === 'exit' ? 'exit' : 'launch';
    runId = Number(nextRunId) || 0;
    pending.clear();
    taskProgress.clear();
    for (const t of tasks) {
      if (t) {
        pending.add(t);
        taskProgress.set(t, 0);
      }
    }
    return { mode, runId, pendingCount: pending.size };
  };

  const reportProgress = (expectedMode, task, progress, expectedRunId = null) => {
    if (!mode || mode !== expectedMode) return null;
    if (expectedRunId !== null && expectedRunId !== undefined && Number(expectedRunId) !== runId) return null;
    if (task && pending.has(task)) {
      const clamped = Math.max(0, Math.min(0.95, Number(progress) || 0));
      taskProgress.set(task, Math.max(taskProgress.get(task) || 0, clamped));
    }
    if (taskProgress.size === 0) return null;
    let sum = 0;
    for (const v of taskProgress.values()) sum += v;
    return Math.max(0, Math.min(0.95, sum / taskProgress.size));
  };

  const finishTask = (expectedMode, task, expectedRunId = null) => {
    if (!mode || mode !== expectedMode) return { matched: false, allDone: false, progress: null };
    if (expectedRunId !== null && expectedRunId !== undefined && Number(expectedRunId) !== runId) {
      return { matched: false, allDone: false, progress: null };
    }
    if (task && pending.has(task)) {
      pending.delete(task);
      taskProgress.set(task, 1);
    }
    const allDone = pending.size === 0;
    let sum = 0;
    for (const v of taskProgress.values()) sum += v;
    const progress = allDone ? 1 : (taskProgress.size > 0 ? Math.min(0.95, sum / taskProgress.size) : 0);
    if (allDone) {
      mode = null;
      taskProgress.clear();
    }
    return { matched: true, allDone, progress };
  };

  const reset = () => {
    mode = null;
    runId = 0;
    pending.clear();
    taskProgress.clear();
  };

  const getState = () => ({
    mode,
    runId,
    pendingTasks: [...pending]
  });

  return { begin, reportProgress, finishTask, reset, getState };
}

module.exports = {
  RIDE_STRIP_HEIGHT_PX,
  computeOverlayBounds,
  resolveOverlayLoadTarget,
  createRideOverlayController,
  createRideSyncCoordinator
};
