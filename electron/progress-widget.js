const path = require('path');

const WIDGET_WIDTH = 348;
const WIDGET_HEIGHT = 122;
const WIDGET_DUAL_HEIGHT = 152;
const WIDGET_MARGIN = 16;

function createProgressWidgetController({ BrowserWindow, screen }) {
  let win = null;
  let ready = false;
  let lastPayload = null;

  const getWidgetHeight = (payload) => (
    payload && (payload.downloadPct !== undefined || payload.installPct !== undefined)
      ? WIDGET_DUAL_HEIGHT
      : WIDGET_HEIGHT
  );

  const positionBottomRight = (targetWin, heightPx = WIDGET_HEIGHT) => {
    try {
      const display = screen.getPrimaryDisplay();
      const wa = display?.workArea || { x: 0, y: 0, width: 1280, height: 720 };
      const x = Math.round(wa.x + wa.width - WIDGET_WIDTH - WIDGET_MARGIN);
      const y = Math.round(wa.y + wa.height - heightPx - WIDGET_MARGIN);
      targetWin.setBounds({ x, y, width: WIDGET_WIDTH, height: heightPx }, false);
    } catch {}
  };

  const sendPayload = () => {
    if (!win || win.isDestroyed() || !ready || !lastPayload) return;
    try {
      win.webContents.send('progressWidget:payload', lastPayload);
    } catch {}
  };

  const ensureWindow = () => {
    if (win && !win.isDestroyed()) return win;
    ready = false;
    win = new BrowserWindow({
      width: WIDGET_WIDTH,
      height: WIDGET_HEIGHT,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      focusable: true,
      show: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(__dirname, 'progress-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false
      }
    });

    win.setAlwaysOnTop(true, 'floating');
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    positionBottomRight(win);

    win.loadFile(path.join(__dirname, 'progress-widget.html')).catch(() => {});
    win.webContents.once('did-finish-load', () => {
      ready = true;
      sendPayload();
      if (win && !win.isDestroyed()) {
        positionBottomRight(win, getWidgetHeight(lastPayload));
        win.showInactive();
      }
    });
    win.on('closed', () => {
      win = null;
      ready = false;
    });
    return win;
  };

  const update = (payload) => {
    if (!payload || typeof payload !== 'object') {
      destroy();
      return { visible: false };
    }
    lastPayload = { ...payload };
    if (!payload.active || !payload.minimized) {
      destroy();
      return { visible: false };
    }
    const targetH = getWidgetHeight(lastPayload);
    const target = ensureWindow();
    if (ready && !target.isDestroyed()) {
      positionBottomRight(target, targetH);
      sendPayload();
      if (!target.isVisible()) {
        target.showInactive();
      }
    }
    return { visible: true };
  };

  const destroy = () => {
    lastPayload = null;
    ready = false;
    if (win && !win.isDestroyed()) {
      try {
        win.destroy();
      } catch {}
    }
    win = null;
    return { visible: false };
  };

  const isVisible = () => Boolean(win && !win.isDestroyed() && win.isVisible());
  const isSender = (wc) => Boolean(win && !win.isDestroyed() && wc && win.webContents === wc);

  return {
    update,
    destroy,
    isVisible,
    isSender
  };
}

module.exports = {
  createProgressWidgetController
};
