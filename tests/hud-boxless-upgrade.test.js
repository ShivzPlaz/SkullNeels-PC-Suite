const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const ROOT = path.resolve(__dirname, '..');
const hudLayout = require('../electron/hud-layout');
const overlayMod = require('../electron/overlay');
const trayMod = require('../electron/tray');
const ipcValidator = require('../electron/ipc-validator');

function makeEl(id, tag = 'div') {
  const attrs = new Map();
  const children = [];
  const el = {
    id,
    tagName: tag.toUpperCase(),
    textContent: '',
    title: '',
    style: {
      setProperty(k, v) { this[k] = String(v); },
      getPropertyValue(k) { return this[k] || ''; }
    },
    dataset: {},
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      contains(c) { return this._set.has(c); }
    },
    children,
    get firstChild() { return children[0] || null; },
    appendChild(child) { children.push(child); return child; },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      return child;
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    getBoundingClientRect() { return { width: 320, height: 34 }; },
    scrollWidth: 320,
    scrollHeight: 34
  };
  return el;
}

function createHudSandbox(elementIds) {
  const map = new Map();
  for (const id of elementIds) {
    map.set(id, makeEl(id));
  }
  const cssVars = new Map();
  const docEl = {
    style: {
      alignItems: '',
      justifyContent: '',
      setProperty(k, v) { cssVars.set(k, String(v)); },
      getPropertyValue(k) { return cssVars.get(k) || ''; }
    }
  };
  const listeners = new Map();
  const document = {
    documentElement: docEl,
    body: { style: { alignItems: '', justifyContent: '' } },
    getElementById(id) { return map.get(id) || null; },
    createElementNS(_ns, tag) { return makeEl('', tag); },
    addEventListener(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    fonts: null
  };

  let overlayCb = null;
  let netCb = null;
  const sizeNotifications = [];
  const windowObj = {
    document,
    hudBridge: {
      onOverlayPayload(cb) { overlayCb = cb; },
      onNetPayload(cb) { netCb = cb; },
      notifySize(sz) { sizeNotifications.push(sz); }
    },
    requestAnimationFrame(cb) { cb(); return 1; },
    cancelAnimationFrame() {}
  };
  windowObj.window = windowObj;
  windowObj.globalThis = windowObj;

  const ctx = vm.createContext(windowObj);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'electron', 'hud-theme.js'), 'utf8'), ctx);
  return {
    ctx,
    map,
    cssVars,
    sizeNotifications,
    emitDomReady() {
      for (const fn of (listeners.get('DOMContentLoaded') || [])) fn();
    },
    getOverlayCb: () => overlayCb,
    getNetCb: () => netCb
  };
}

function createMockElectronEnv() {
  const ipc = new EventEmitter();
  const scr = new EventEmitter();
  scr.getPrimaryDisplay = () => ({
    id: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1032 },
    scaleFactor: 1,
    rotation: 0
  });
  scr.getDisplayMatching = () => scr.getPrimaryDisplay();

  class FakeWin extends EventEmitter {
    constructor(opts) {
      super();
      this.opts = opts;
      this.bounds = { x: opts.x || 0, y: opts.y || 0, width: opts.width || 300, height: opts.height || 38 };
      this.visible = false;
      this.destroyed = false;
      this.resizable = Boolean(opts.resizable);
      this.sentMessages = [];
      this.webContents = Object.assign(new EventEmitter(), {
        send: (channel, payload) => this.sentMessages.push({ channel, payload }),
        setWindowOpenHandler: () => {}
      });
    }
    loadFile() {}
    isDestroyed() { return this.destroyed; }
    isVisible() { return this.visible; }
    showInactive() { this.visible = true; }
    hide() { this.visible = false; }
    destroy() { this.destroyed = true; this.visible = false; this.emit('closed'); }
    getBounds() { return { ...this.bounds }; }
    setBounds(b) { this.bounds = { ...b }; }
    setPosition(x, y) { this.bounds.x = x; this.bounds.y = y; }
    isResizable() { return this.resizable; }
    setResizable(r) { this.resizable = Boolean(r); }
    setIgnoreMouseEvents() {}
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    moveTop() {}
    getNativeWindowHandle() { return Buffer.alloc(8, 1); }
  }

  return {
    BrowserWindow: FakeWin,
    ipcMain: ipc,
    screen: scr,
    hudCoordinator: hudLayout.createHudStackCoordinator({ screen: scr })
  };
}

test('HUD Upgrade: layout normalization, vertical maxHeight headroom, and IPC validation', () => {
  assert.equal(hudLayout.normalizeHudLayout('vertical'), 'vertical');
  assert.equal(hudLayout.normalizeHudLayout('horizontal'), 'horizontal');
  assert.equal(hudLayout.normalizeHudLayout('diagonal'), 'horizontal');

  // Visual-only options do not keep an otherwise empty HUD visible
  assert.equal(hudLayout.hasAnyHudMetricEnabled({ sparkline: true, microBars: true, autoDimIdle: true }), false);
  assert.equal(hudLayout.hasAnyHudMetricEnabled({ sparkline: true, ram: true }), true);
  assert.equal(hudLayout.hasAnyHudMetricEnabled({ autoDimIdle: true, ping: true }), true);

  // Vertical stack height (e.g. 168px) fits without being clipped at 72px
  const fittedVertical = hudLayout.computeFittedHudSize({ width: 240, height: 38 }, { width: 210, height: 168, force: true });
  assert.ok(fittedVertical.height >= 168, `Expected vertical HUD height >= 168, got ${fittedVertical.height}`);

  // IPC validator accepts statsHudLayout horizontal/vertical and rejects invalid values
  assert.equal(ipcValidator.validateChannelArgs('tray:updateSettings', [{ statsHudLayout: 'vertical' }]).valid, true);
  assert.equal(ipcValidator.validateChannelArgs('tray:updateSettings', [{ statsHudLayout: 'horizontal' }]).valid, true);
  assert.equal(ipcValidator.validateChannelArgs('tray:updateSettings', [{ statsHudLayout: 'floating-card' }]).valid, false);
});

test('HUD Upgrade: hud-theme.js covers all 18 themes, ping tones, and layout switching', () => {
  const sb = createHudSandbox(['hudRoot']);
  const themeIds = Object.keys(sb.ctx.THEME_HUD);
  assert.equal(themeIds.length, 18, 'Expected all 18 themes in THEME_HUD');

  for (const id of themeIds) {
    const p = sb.ctx.THEME_HUD[id];
    for (const key of ['dl', 'ul', 'fps', 'spark', 'ram', 'badge', 'unit', 'label']) {
      assert.ok(typeof p[key] === 'string' && p[key].startsWith('#'), `Theme ${id} missing hex token ${key}`);
    }
  }

  assert.equal(sb.ctx.getPingTone(18).tier, 'normal');
  assert.equal(sb.ctx.getPingTone(64).tier, 'moderate');
  assert.equal(sb.ctx.getPingTone(135).tier, 'high');

  sb.ctx.setOverlayCorner('top-right');
  sb.ctx.setOverlayLayout('vertical');
  assert.equal(sb.map.get('hudRoot').dataset.layout, 'vertical');
  assert.equal(sb.map.get('hudRoot').dataset.align, 'right');

  sb.ctx.setOverlayCorner('bottom-left');
  assert.equal(sb.map.get('hudRoot').dataset.align, 'left');
});

test('HUD Upgrade: overlay-renderer.js unified deck modes, FG badge, rendered FPS, sparkline, and blank idle name', () => {
  const ids = [
    'deckRoot', 'cGameName', 'cGameSep', 'cFps', 'cFgBadge', 'cCpu', 'cCpuTemp', 'cGpu', 'cGpuTemp', 'cPingWrap', 'cPing',
    'iGameName', 'iSrcTag', 'iFps', 'iFgBadge', 'i1Low', 'iFt', 'iGpu', 'iGpuBar', 'iCpu', 'iCpuBar', 'iRam', 'iRamBar', 'impSparkArea', 'impSparkLine',
    'dGameName', 'dFps', 'dFgBadge', 'dSrc', 'dRealSub', 'dFt', 'dYMax', 'dYMid', 'detSparkArea', 'detSparkLine', 'd1Low', 'd01Low', 'dLongest',
    'dAdvWrap', 'dAdvTitle', 'dAdvHint', 'dGpuBar', 'dGpuVal', 'dCpuBar', 'dCpuVal', 'dWholeBar', 'dWholeVal',
    'dBusiestRow', 'dBusiestBar', 'dBusiestVal', 'dRamBar', 'dRamVal', 'dVramText', 'dVramSeg', 'dVramUsed', 'dVramOther',
    'dCpuTemp', 'dGpuTemp', 'dRamPool', 'dPingRow', 'dPing', 'dPowerPlan', 'dPriority', 'dUltraStatus', 'dPipe', 'dHotkeyHint'
  ];
  const sb = createHudSandbox(ids);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'electron', 'overlay-renderer.js'), 'utf8'), sb.ctx);
  sb.emitDomReady();

  const onPayload = sb.getOverlayCb();
  assert.equal(typeof onPayload, 'function');

  // Push Frame Gen samples in detailed mode
  const frameTimes = [8.2, 8.4, 8.3, 8.5, 22.0, 8.3];
  for (const ft of frameTimes) {
    onPayload({
      mode: 'detailed',
      scale: 1.15,
      opacity: 0.9,
      hotkey: 'Alt+Shift+P',
      activeGameName: 'Cyberpunk 2077',
      gamePingMs: null,
      frameGen: { displayedFps: 120, renderedFps: 60, isFrameGenActive: true },
      bottleneck: { headline: 'GPU is the limit', hint: 'Lower upscaling, shadows, or ray tracing', tone: 'amber' },
      stats: {
        fps: 120,
        renderedFps: 60,
        frameGenActive: true,
        avgFrameTimeMs: ft,
        fps1Low: 98,
        fps01Low: 82,
        cpuUsage: 42,
        cpuTemp: 68,
        gpuUsage: 96,
        gpuTemp: 72,
        ramUsage: 56,
        usedMemGB: 17.9,
        totalMemGB: 32.0,
        fpsSource: 'ETW Flip',
        activePowerPlan: 'ultimate_performance',
        activePriority: '0x26',
        gamingUltraStatus: 'Active'
      }
    });
  }

  assert.equal(sb.map.get('deckRoot').dataset.mode, 'detailed');
  assert.equal(sb.map.get('dPowerPlan').textContent, 'Ultimate Performance');
  assert.equal(sb.map.get('dPriority').textContent, 'High Foreground');
  assert.equal(sb.map.get('dUltraStatus').textContent, 'Active');
  assert.equal(sb.map.get('deckRoot').style.zoom, '1.15');
  assert.equal(sb.map.get('dGameName').textContent, 'Cyberpunk 2077');
  assert.equal(sb.map.get('dFps').textContent, '120');
  assert.equal(sb.map.get('dFgBadge').classList.contains('is-hidden'), false);
  assert.equal(sb.map.get('dFgBadge').textContent, 'FG 2x');
  assert.match(sb.map.get('dFgBadge').title, /Displayed 120 \/ Rendered 60/);
  assert.equal(sb.map.get('cFgBadge').classList.contains('is-hidden'), false);
  assert.equal(sb.map.get('cFgBadge').textContent, 'FG 2x');
  assert.equal(sb.map.get('iFgBadge').classList.contains('is-hidden'), false);
  assert.equal(sb.map.get('iFgBadge').textContent, 'FG 2x');
  assert.equal(sb.map.get('dRealSub').textContent, '60 rendered FPS');
  assert.equal(sb.map.get('dSrc').textContent, 'LIVE');
  assert.equal(sb.map.get('dPipe').textContent, 'Live');
  assert.ok(!/ETW|0-HOOK|Flip/i.test(sb.map.get('dSrc').textContent));
  assert.ok(!/ETW|0-HOOK|Flip/i.test(sb.map.get('dPipe').textContent));
  assert.equal(sb.map.get('dPingRow').classList.contains('is-hidden'), true);

  const linePts = sb.map.get('detSparkLine').getAttribute('points') || '';
  assert.equal(linePts.split(' ').length, frameTimes.length, `Expected ${frameTimes.length} sparkline points, got "${linePts}"`);
  // Hidden mode sparkline (impSparkLine) must NOT be rebuilt while Detailed mode is active
  assert.equal(sb.map.get('impSparkLine').getAttribute('points'), null);

  // Unknown hex / raw registry prefix must never leak onto HUD
  onPayload({
    mode: 'detailed',
    stats: { fps: 120, renderedFps: 60, activePowerPlan: 'SCHEME_MIN', activePriority: 'Win32PrioritySeparation=0x26', gamingUltraStatus: 'partial' }
  });
  assert.equal(sb.map.get('dPowerPlan').textContent, 'High Performance');
  assert.equal(sb.map.get('dPriority').textContent, 'High Foreground');
  assert.equal(sb.map.get('dUltraStatus').textContent, 'Partial');
  onPayload({
    mode: 'detailed',
    stats: { fps: 120, renderedFps: 60, activePowerPlan: '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c', activePriority: '0x16', gamingUltraStatus: 'off' }
  });
  assert.equal(sb.map.get('dPowerPlan').textContent, 'High Performance');
  assert.equal(sb.map.get('dPriority').textContent, 'Custom');
  assert.equal(sb.map.get('dUltraStatus').textContent, 'Off');

  // Idle / no Frame Gen hides game title separator and FG badges without hiding the HUD
  onPayload({
    mode: 'compact',
    activeGameName: '',
    gamePingMs: null,
    frameGen: { displayedFps: 144, renderedFps: 144, isFrameGenActive: false },
    stats: {
      fps: 144,
      avgFrameTimeMs: 6.9,
      cpuUsage: 20,
      cpuTemp: 48,
      gpuUsage: 15,
      gpuTemp: 40,
      ramUsage: 44,
      usedMemGB: 14.2
    }
  });
  assert.equal(sb.map.get('deckRoot').dataset.mode, 'compact');
  assert.equal(sb.map.get('cPingWrap').classList.contains('is-hidden'), true);
  assert.equal(sb.map.get('cGameName').textContent, '');
  assert.equal(sb.map.get('cGameSep').classList.contains('is-hidden'), true);
  assert.equal(sb.map.get('cFgBadge').classList.contains('is-hidden'), true);
  assert.equal(sb.map.get('cCpu').textContent, '20%');
  assert.equal(sb.map.get('cCpuTemp').textContent, '48°C');
  assert.equal(sb.map.get('cCpuTemp').classList.contains('is-hidden'), false);
  assert.equal(sb.map.get('cGpu').textContent, '15%');
  assert.equal(sb.map.get('cGpuTemp').textContent, '40°C');
  assert.equal(sb.map.get('cGpuTemp').classList.contains('is-hidden'), false);
  assert.equal(sb.map.get('dFgBadge').classList.contains('is-hidden'), true);

  // Repeated compact ticks with same layout shape must NOT spam notifySize IPC
  const sizeCountAfterSwitch = sb.sizeNotifications.length;
  const detPtsBeforeCompact = sb.map.get('detSparkLine').getAttribute('points');
  for (let tick = 0; tick < 5; tick++) {
    onPayload({
      mode: 'compact',
      activeGameName: '',
      gamePingMs: null,
      frameGen: { displayedFps: 140 + tick, renderedFps: 140 + tick, isFrameGenActive: false },
      stats: { fps: 140 + tick, avgFrameTimeMs: 7.0, cpuUsage: 21 + tick, cpuTemp: 49, gpuUsage: 16, gpuTemp: 41 }
    });
  }
  assert.equal(sb.sizeNotifications.length, sizeCountAfterSwitch, 'Compact ticks with unchanged layout shape must skip notifySize IPC');
  assert.equal(sb.map.get('impSparkLine').getAttribute('points'), null, 'Compact mode must not build Important SVG sparkline');
  assert.equal(sb.map.get('detSparkLine').getAttribute('points'), detPtsBeforeCompact, 'Compact mode must not rebuild Detailed SVG sparkline');
});

test('HUD Upgrade: tray-widget-renderer.js dual sparkline bars, idle auto-dim, and color-coded live ping', () => {
  const ids = [
    'hudRoot', 'grpNetSpark', 'netSparkSvg', 'netSparkBars',
    'grpDl', 'dlVal', 'dlUnit', 'divDlUl',
    'grpUl', 'ulVal', 'ulUnit', 'divUlPing',
    'grpPing', 'pingVal', 'divPingSess',
    'grpSess', 'netTotal'
  ];
  const sb = createHudSandbox(ids);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'electron', 'tray-widget-renderer.js'), 'utf8'), sb.ctx);
  sb.emitDomReady();

  const onNet = sb.getNetCb();
  assert.equal(typeof onNet, 'function');

  // 1. Active traffic + ping enabled -> full brightness, sparkline bars populated, ping colored
  onNet({
    themeId: 'cyberpunk',
    opacity: 1.0,
    metrics: { ...hudLayout.DEFAULT_NET_HUD_METRICS, ping: true, autoDimIdle: true, sparkline: true },
    dl: '14.2', dlUnit: 'MB/s',
    ul: '1.8', ulUnit: 'MB/s',
    rawDownBps: 14200000,
    rawUpBps: 1800000,
    pingMs: 16,
    total: '1.4 GB'
  });

  assert.equal(sb.map.get('grpPing').style.display, 'inline-flex');
  assert.equal(sb.map.get('pingVal').textContent, '16');
  assert.equal(sb.map.get('pingVal').dataset.tier, 'normal');
  assert.equal(sb.map.get('hudRoot').dataset.idle, 'false');
  assert.equal(sb.map.get('hudRoot').style.opacity, '1');
  assert.equal(sb.map.get('netSparkBars').children.length, 16, 'Expected 8 paired DL+UL SVG rect bars');

  // 2. Three consecutive idle ticks (< 1024 B/s) -> smoothly auto-dims
  for (let i = 0; i < 3; i++) {
    onNet({
      dl: '0', dlUnit: 'B/s', ul: '0', ulUnit: 'B/s',
      rawDownBps: 120, rawUpBps: 40, pingMs: 118, total: '1.4 GB'
    });
  }
  assert.equal(sb.map.get('hudRoot').dataset.idle, 'true');
  assert.ok(Number(sb.map.get('hudRoot').style.opacity) < 0.5, 'HUD must dim when idle');
  assert.equal(sb.map.get('pingVal').dataset.tier, 'high');

  // 3. Sudden download burst -> immediately snaps back to full opacity
  onNet({
    dl: '5.4', dlUnit: 'MB/s', ul: '200', ulUnit: 'KB/s',
    rawDownBps: 5400000, rawUpBps: 200000, pingMs: 52, total: '1.5 GB'
  });
  assert.equal(sb.map.get('hudRoot').dataset.idle, 'false');
  assert.equal(sb.map.get('hudRoot').style.opacity, '1');
  assert.equal(sb.map.get('pingVal').dataset.tier, 'moderate');
});

test('HUD Upgrade: unified overlay mode controller, net opt-in ping probe lifecycle, and strict CSP purity', async () => {
  // 1. Overlay controller mode/scale updates + signature differentiation
  const sigC = overlayMod.buildStatsSig('compact', 1.0, 'top-left', 0.85, 'Alt+Shift+P', 'CS2', 14, { fps: 144, ramUsage: 44 });
  const sigD = overlayMod.buildStatsSig('detailed', 1.0, 'top-left', 0.85, 'Alt+Shift+P', 'CS2', 14, { fps: 144, ramUsage: 44 });
  assert.notEqual(sigC, sigD);

  const ovEnv = createMockElectronEnv();
  const ov = overlayMod.createOverlayController({ ...ovEnv, telemetryService: { setHudHwnd() {} } });
  const ovWin = ov.createOrShowOverlay({ mode: 'compact', scale: 1.0 });
  ovWin.webContents.emit('did-finish-load');
  ovWin.sentMessages.length = 0;
  ov.updateOverlayMode('detailed');
  assert.equal(ov.getState().activeMode, 'detailed');
  assert.equal(ovWin.sentMessages.some((m) => m.payload?.mode === 'detailed'), true);
  ov.destroyOverlay();

  // 2. Net HUD opt-in ping probe runs ONLY when ping: true AND HUD visible
  const netEnv = createMockElectronEnv();
  let pingCalls = 0;
  const netHud = trayMod.createNetHudController({
    ...netEnv,
    telemetryService: { setHudHwnd() {} },
    pingIntervalMs: 5000,
    measurePing: async () => {
      pingCalls += 1;
      return 19;
    }
  });
  netHud.applySettings({
    showTraySpeedWidget: true,
    netHudMetrics: { ...hudLayout.DEFAULT_NET_HUD_METRICS, ping: false }
  });
  const netWin = netHud.getWindow();
  netWin.webContents.emit('did-finish-load');
  assert.equal(netHud.isPingActive(), false);
  assert.equal(pingCalls, 0);

  netHud.updateMetrics({ ...hudLayout.DEFAULT_NET_HUD_METRICS, ping: true });
  assert.equal(netHud.isPingActive(), true);
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(pingCalls >= 1);
  assert.equal(netWin.sentMessages.some((m) => m.payload?.pingMs === 19), true);

  netHud.updateMetrics({ ...hudLayout.DEFAULT_NET_HUD_METRICS, ping: false });
  assert.equal(netHud.isPingActive(), false);
  netHud.destroy();

  // 3. Strict CSP check on both HTML files; frosted glass blur on overlay.html, pure Boxless Halo OSD on tray-widget.html
  for (const rel of ['electron/overlay.html', 'electron/tray-widget.html']) {
    const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(html, /connect-src 'none'/);
    assert.match(html, /background:\s*transparent/);
    assert.match(html, /tabular-nums/);
  }
  const ovHtml = fs.readFileSync(path.join(ROOT, 'electron', 'overlay.html'), 'utf8');
  assert.equal(/backdrop-filter:\s*blur\(/i.test(ovHtml), true, 'overlay.html must use frosted glass backdrop-filter blur');
  const netHtml = fs.readFileSync(path.join(ROOT, 'electron', 'tray-widget.html'), 'utf8');
  assert.equal(/backdrop-filter/i.test(netHtml), false, 'tray-widget.html must have zero DWM backdrop-filter blur');
  assert.match(netHtml, /border:\s*none/, 'tray-widget.html must remain pure Boxless Halo OSD');
});

test('HUD Telemetry Regression: 6x Frame Gen reports real rendered FPS, real frame time, MAX 60S, GPU bottleneck, and non-fabricated Whole PC', () => {
  const deck = require('../electron/hud-telemetry-deck');
  const hardware = require('../electron/engines/hardware');

  // 1. resolveFrameGenInfo snaps 193/31 (~6.23x) and 188/31 (~6.06x) cleanly to FG 6x
  const fg6 = deck.resolveFrameGenInfo({ fps: 193, renderedFps: 31, frameGenActive: true });
  assert.equal(fg6.isFrameGenActive, true);
  assert.equal(fg6.multiplier, 6);
  assert.equal(fg6.badgeText, 'FG 6x');
  assert.equal(fg6.renderedFps, 31);
  assert.equal(fg6.displayedFps, 193);

  // 2. analyzeHudBottleneck reports "GPU is the limit" (NOT false "Frame-time variance detected")
  const adv = deck.analyzeHudBottleneck({
    fps: 193,
    renderedFps: 31,
    frameGenActive: true,
    fps1Low: 32,
    fps01Low: 31,
    gpuUsage: 94,
    cpuUsage: 86,
    ramUsage: 45
  });
  assert.equal(adv.headline, 'GPU is the limit');
  assert.equal(adv.tone, 'amber');

  // Even when GPU is below limit (85%), FG 6x must NOT falsely trigger frame-time variance from low1 / displayedFps
  const advNoFalseWarn = deck.analyzeHudBottleneck({
    fps: 193,
    renderedFps: 31,
    frameGenActive: true,
    fps1Low: 32,
    fps01Low: 31,
    gpuUsage: 85,
    cpuUsage: 67,
    ramUsage: 45
  });
  assert.equal(advNoFalseWarn.headline, 'Balanced frame pacing');

  // 3. hardware.js promotes avgFrameTimeMs to real frame time (>= 1000 / renderedFps) even if native line passed 5.3ms
  const mon = new hardware.LiveHardwareMonitor();
  mon.demandActive = true;
  mon.overlayActive = true;
  mon.handleHwLine('HW|0|86.0|68.0|94.0|62.0|193.0|ETW Flip|vodka.exe|RTX 5090|0|0|1|5.30|32.0|31.0|31.0|1');
  const hwLatest = mon.getLatest();
  assert.equal(hwLatest.fps, 193);
  assert.equal(hwLatest.renderedFps, 31);
  assert.equal(hwLatest.frameGenActive, true);
  assert.equal(hwLatest.fgBadgeText, 'FG 6x');
  assert.ok(hwLatest.avgFrameTimeMs >= 32.2 && hwLatest.avgFrameTimeMs <= 32.4, `Expected ~32.26ms real frame time, got ${hwLatest.avgFrameTimeMs}`);
  mon.stop();

  // 4. overlay.js tracks real frame time (~32.3ms) for MAX 60S when FG is active
  const ovEnv = createMockElectronEnv();
  const ov = overlayMod.createOverlayController({ ...ovEnv, telemetryService: { setHudHwnd() {} } });
  const ovWin = ov.createOrShowOverlay({
    mode: 'detailed',
    stats: { fps: 193, renderedFps: 31, frameGenActive: true, avgFrameTimeMs: 5.3, cpuUsage: 86, gpuUsage: 94 }
  });
  ovWin.webContents.emit('did-finish-load');
  const longest = ov.getState().longestFrameMs;
  assert.ok(longest >= 32.2 && longest <= 32.4, `Expected MAX 60S ~32.3ms, got ${longest}`);
  ov.destroyOverlay();

  // 5. overlay-renderer.js displays ACTUAL DISPLAYED, FG 6x, 31 rendered FPS, real frame time (~32.3 ms), and NO bogus (cpu+gpu)/2 Whole PC
  const ids = [
    'deckRoot', 'cGameName', 'cGameSep', 'cFps', 'cFgBadge', 'cCpu', 'cCpuTemp', 'cGpu', 'cGpuTemp', 'cPingWrap', 'cPing',
    'iGameName', 'iSrcTag', 'iFps', 'iFgBadge', 'i1Low', 'iFt', 'iGpu', 'iGpuBar', 'iCpu', 'iCpuBar', 'iRam', 'iRamBar', 'impSparkArea', 'impSparkLine',
    'dHeroLabel', 'dGameName', 'dFps', 'dFgBadge', 'dSrc', 'dRealSub', 'dFgStatus', 'dFt', 'dYMax', 'dYMid', 'detSparkArea', 'detSparkLine', 'd1Low', 'd01Low', 'dLongest',
    'dAdvWrap', 'dAdvTitle', 'dAdvHint', 'dGpuBar', 'dGpuVal', 'dCpuBar', 'dCpuVal', 'dRamBar', 'dRamVal', 'dWholeRow', 'dWholeBar', 'dWholeVal',
    'dBusiestRow', 'dBusiestBar', 'dBusiestVal', 'dVramText', 'dVramSeg', 'dVramUsed', 'dVramOther',
    'dCpuTemp', 'dGpuTemp', 'dRamPool', 'dPingRow', 'dPing', 'dPowerPlan', 'dPriority', 'dUltraStatus', 'dPipe', 'dHotkeyHint'
  ];
  const sb = createHudSandbox(ids);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'electron', 'overlay-renderer.js'), 'utf8'), sb.ctx);
  sb.emitDomReady();
  sb.getOverlayCb()({
    mode: 'detailed',
    activeGameName: 'vodka',
    frameGen: fg6,
    bottleneck: adv,
    longestFrameMs: 38.6,
    stats: {
      fps: 193,
      renderedFps: 31,
      frameGenActive: true,
      avgFrameTimeMs: 5.3,
      fps1Low: 32,
      fps01Low: 31,
      cpuUsage: 86,
      gpuUsage: 94,
      ramUsage: 45,
      usedMemGB: 27.9,
      totalMemGB: 61.4
    }
  });
  assert.equal(sb.map.get('dHeroLabel').textContent, 'ACTUAL DISPLAYED');
  assert.equal(sb.map.get('dFps').textContent, '193');
  assert.equal(sb.map.get('dFgBadge').textContent, 'FG 6x');
  assert.equal(sb.map.get('dRealSub').textContent, '31 rendered FPS');
  assert.equal(sb.map.get('dFgStatus').textContent, 'FG: 6x (2x–6x)');
  assert.equal(sb.map.get('dFt').textContent, '32.3 ms');
  assert.equal(sb.map.get('dLongest').textContent, '38.6 ms');
  assert.equal(sb.map.get('dAdvTitle').textContent, 'GPU is the limit');
  // Must NEVER fabricate Whole PC as (86 + 94) / 2 = 90%
  assert.equal(sb.map.get('dWholeVal').textContent, '86%');
  assert.equal(sb.map.get('dWholeRow').classList.contains('is-hidden'), true);

  // 6. C# telemetry_native.cs stays 100% C# 4.0 compatible and no longer hardcodes |-1.0|0
  const cs = fs.readFileSync(path.join(ROOT, 'electron', 'engines', 'telemetry_native.cs'), 'utf8');
  assert.ok(cs.includes('sample.RenderedFps = apiSample.Fps;'));
  assert.ok(cs.includes('sample.FrameGenActive = true;'));
  assert.ok(cs.includes('DetectBurstFrameGenLocked('));
  assert.doesNotMatch(cs, /\|\-1\.0\|0",/);
  assert.match(cs, /"HW\|.*\|\{14:F1\}\|\{15\}"/);
});

test('HUD IPC Bridge E2E: telemetry HW| lines -> LiveHardwareMonitor -> overlay -> hud:payload -> overlay-renderer (2x–6x, dynamic, native 1x, stale |-1.0|0)', () => {
  const hardware = require('../electron/engines/hardware');

  // Static contract check on main.js, telemetry-service.js, preload.js, and hud-preload.js
  const tsSrc = fs.readFileSync(path.join(ROOT, 'electron', 'engines', 'telemetry-service.js'), 'utf8');
  assert.match(tsSrc, /this\.emit\('hw',\s*line\)/, 'telemetry-service must forward raw HW| lines intact');

  const mainSrc = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf8');
  assert.match(mainSrc, /function enrichStatsForOverlay[\s\S]*?\.\.\.base,/);
  assert.match(mainSrc, /hwOut\?\.renderedFps/);
  assert.match(mainSrc, /hwOut\?\.frameGenActive/);
  assert.match(mainSrc, /hwOut\?\.fgBadgeText/);
  assert.match(mainSrc, /hwOut\?\.fgMultiplier/);
  assert.match(mainSrc, /overlay\.updateOverlayStats\(enrichStatsForOverlay\(hw\)\)/);

  const preloadSrc = fs.readFileSync(path.join(ROOT, 'electron', 'preload.js'), 'utf8');
  assert.match(preloadSrc, /'system:hardwareStats'/);
  const hudPreloadSrc = fs.readFileSync(path.join(ROOT, 'electron', 'hud-preload.js'), 'utf8');
  assert.match(hudPreloadSrc, /'hud:payload'/);

  // buildStatsSig must invalidate cache when FG strength or rendered FPS changes
  const sig2x = overlayMod.buildStatsSig('detailed', 1.0, 'top-left', 0.85, 'Alt+Shift+P', 'Game', null, {
    fps: 120, renderedFps: 60, frameGenActive: true, fgBadgeText: 'FG 2x', fgMultiplier: 2, avgFrameTimeMs: 16.7
  });
  const sig4x = overlayMod.buildStatsSig('detailed', 1.0, 'top-left', 0.85, 'Alt+Shift+P', 'Game', null, {
    fps: 240, renderedFps: 60, frameGenActive: true, fgBadgeText: 'FG 4x', fgMultiplier: 4, avgFrameTimeMs: 16.7
  });
  const sigRend = overlayMod.buildStatsSig('detailed', 1.0, 'top-left', 0.85, 'Alt+Shift+P', 'Game', null, {
    fps: 240, renderedFps: 40, frameGenActive: true, fgBadgeText: 'FG 6x', fgMultiplier: 6, avgFrameTimeMs: 25.0
  });
  assert.notEqual(sig2x, sig4x);
  assert.notEqual(sig4x, sigRend);

  // Wire full JS/IPC pipeline: telemetryService -> LiveHardwareMonitor -> overlayController -> hud:payload -> overlay-renderer
  const fakeTelemetry = new EventEmitter();
  fakeTelemetry.setHudHwnd = () => {};
  const mon = new hardware.LiveHardwareMonitor();
  mon.demandActive = true;
  mon.overlayActive = true;

  const ovEnv = createMockElectronEnv();
  const ov = overlayMod.createOverlayController({ ...ovEnv, telemetryService: fakeTelemetry });
  const ovWin = ov.createOrShowOverlay({ mode: 'detailed', scale: 1.0 });
  ovWin.webContents.emit('did-finish-load');

  const ids = [
    'deckRoot', 'cGameName', 'cGameSep', 'cFps', 'cFgBadge', 'cCpu', 'cCpuTemp', 'cGpu', 'cGpuTemp', 'cPingWrap', 'cPing',
    'iGameName', 'iSrcTag', 'iFps', 'iFgBadge', 'i1Low', 'iFt', 'iGpu', 'iGpuBar', 'iCpu', 'iCpuBar', 'iRam', 'iRamBar', 'impSparkArea', 'impSparkLine',
    'dHeroLabel', 'dGameName', 'dFps', 'dFgBadge', 'dSrc', 'dRealSub', 'dFgStatus', 'dFt', 'dYMax', 'dYMid', 'detSparkArea', 'detSparkLine', 'd1Low', 'd01Low', 'dLongest',
    'dAdvWrap', 'dAdvTitle', 'dAdvHint', 'dGpuBar', 'dGpuVal', 'dCpuBar', 'dCpuVal', 'dRamBar', 'dRamVal', 'dWholeRow', 'dWholeBar', 'dWholeVal',
    'dBusiestRow', 'dBusiestBar', 'dBusiestVal', 'dVramText', 'dVramSeg', 'dVramUsed', 'dVramOther',
    'dCpuTemp', 'dGpuTemp', 'dRamPool', 'dPingRow', 'dPing', 'dPowerPlan', 'dPriority', 'dUltraStatus', 'dPipe', 'dHotkeyHint'
  ];
  const sb = createHudSandbox(ids);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'electron', 'overlay-renderer.js'), 'utf8'), sb.ctx);
  sb.emitDomReady();
  const onPayload = sb.getOverlayCb();

  fakeTelemetry.on('hw', (line) => mon.handleHwLine(line));
  mon.on('stats', (hw) => ov.updateOverlayStats(hw));

  const cases = [
    { label: '2x', disp: 120, rend: 60, fg: 1, ftIn: 8.33, expectBadge: 'FG 2x', expectStatus: 'FG: 2x (2x–6x)', expectFt: '16.7 ms', expectHero: 'ACTUAL DISPLAYED', expectRendText: '60 rendered FPS', expectActive: true, expectMult: 2, expectHwRend: 60 },
    { label: '3x', disp: 180, rend: 60, fg: 1, ftIn: 5.56, expectBadge: 'FG 3x', expectStatus: 'FG: 3x (2x–6x)', expectFt: '16.7 ms', expectHero: 'ACTUAL DISPLAYED', expectRendText: '60 rendered FPS', expectActive: true, expectMult: 3, expectHwRend: 60 },
    { label: '4x', disp: 240, rend: 60, fg: 1, ftIn: 4.17, expectBadge: 'FG 4x', expectStatus: 'FG: 4x (2x–6x)', expectFt: '16.7 ms', expectHero: 'ACTUAL DISPLAYED', expectRendText: '60 rendered FPS', expectActive: true, expectMult: 4, expectHwRend: 60 },
    { label: '5x', disp: 155, rend: 31, fg: 1, ftIn: 6.45, expectBadge: 'FG 5x', expectStatus: 'FG: 5x (2x–6x)', expectFt: '32.3 ms', expectHero: 'ACTUAL DISPLAYED', expectRendText: '31 rendered FPS', expectActive: true, expectMult: 5, expectHwRend: 31 },
    { label: '6x', disp: 188, rend: 31, fg: 1, ftIn: 5.32, expectBadge: 'FG 6x', expectStatus: 'FG: 6x (2x–6x)', expectFt: '32.3 ms', expectHero: 'ACTUAL DISPLAYED', expectRendText: '31 rendered FPS', expectActive: true, expectMult: 6, expectHwRend: 31 },
    { label: 'dynamic', disp: 100, rend: 60, fg: 1, ftIn: 10.0, expectBadge: 'FG ~1.7x', expectStatus: 'FG: ~1.7x (2x–6x)', expectFt: '16.7 ms', expectHero: 'ACTUAL DISPLAYED', expectRendText: '60 rendered FPS', expectActive: true, expectMult: null, expectHwRend: 60 },
    { label: 'native-1x', disp: 144, rend: 144, fg: 0, ftIn: 6.94, expectBadge: '', expectStatus: 'FG: Off · 1x Native', expectFt: '6.9 ms', expectHero: 'ACTUAL FPS', expectRendText: '144 rendered FPS', expectActive: false, expectMult: null, expectHwRend: 144 },
    { label: 'stale-placeholder', disp: 193, rend: -1.0, fg: 0, ftIn: 5.18, expectBadge: '', expectStatus: 'FG: Unavailable (stale helper)', expectFt: '5.2 ms', expectHero: 'ACTUAL FPS', expectRendText: '-- rendered FPS', expectActive: false, expectMult: null, expectHwRend: null }
  ];

  for (const tc of cases) {
    ovWin.sentMessages.length = 0;
    const line = `HW|0|67.0|65.0|94.0|62.0|${tc.disp.toFixed(1)}|ETW Flip|testgame.exe|RTX 5090|0|0|1|${tc.ftIn.toFixed(2)}|30.0|26.0|${tc.rend.toFixed(1)}|${tc.fg}`;
    fakeTelemetry.emit('hw', line);

    const hw = mon.getLatest();
    assert.equal(hw.fps, tc.disp, `[${tc.label}] hw.fps`);
    assert.equal(hw.renderedFps, tc.expectHwRend, `[${tc.label}] hw.renderedFps`);
    assert.equal(hw.frameGenActive, tc.expectActive, `[${tc.label}] hw.frameGenActive`);
    assert.equal(hw.fgMultiplier, tc.expectMult, `[${tc.label}] hw.fgMultiplier`);
    assert.equal(hw.fgBadgeText, tc.expectBadge, `[${tc.label}] hw.fgBadgeText`);
    if (tc.label === 'stale-placeholder') {
      assert.equal(hw.fgUnavailable, true, '[stale-placeholder] hw.fgUnavailable');
      assert.equal(hw.fgRatio, null, '[stale-placeholder] hw.fgRatio must be null, never 1');
    }

    const lastMsg = ovWin.sentMessages.filter((m) => m.channel === 'hud:payload').pop();
    assert.ok(lastMsg, `[${tc.label}] expected hud:payload message`);
    if (tc.label === 'stale-placeholder') {
      assert.equal(lastMsg.payload.frameGen.renderedFps, null, '[stale-placeholder] frameGen.renderedFps must not substitute displayedFps');
      assert.equal(lastMsg.payload.frameGen.fgUnavailable, true, '[stale-placeholder] frameGen.fgUnavailable');
    }
    onPayload(lastMsg.payload);

    assert.equal(sb.map.get('dHeroLabel').textContent, tc.expectHero, `[${tc.label}] dHeroLabel`);
    assert.equal(sb.map.get('dFps').textContent, String(tc.disp), `[${tc.label}] dFps`);
    assert.equal(sb.map.get('dRealSub').textContent, tc.expectRendText, `[${tc.label}] dRealSub`);
    assert.equal(sb.map.get('dFgStatus').textContent, tc.expectStatus, `[${tc.label}] dFgStatus`);
    assert.equal(sb.map.get('dFt').textContent, tc.expectFt, `[${tc.label}] dFt`);
    assert.equal(sb.map.get('dFgBadge').classList.contains('is-hidden'), !tc.expectActive, `[${tc.label}] dFgBadge visibility`);
    if (tc.expectActive) {
      assert.equal(sb.map.get('dFgBadge').textContent, tc.expectBadge, `[${tc.label}] dFgBadge`);
      assert.equal(sb.map.get('cFgBadge').textContent, tc.expectBadge, `[${tc.label}] cFgBadge`);
      assert.equal(sb.map.get('iFgBadge').textContent, tc.expectBadge, `[${tc.label}] iFgBadge`);
    }
  }

  mon.stop();
  ov.destroyOverlay();
});

test('HUD Stale Helper Notice & Live Trend Charts: fgUnavailable, missing stamp, missing binary, standby notice, and live subscription', () => {
  const deck = require('../electron/hud-telemetry-deck');
  const hardware = require('../electron/engines/hardware');
  const telemetryService = require('../electron/engines/telemetry-service');

  // 1. telemetryService.getBinaryStatus flags missing_source_stamp as stale and invalid binary as valid: false
  const tmpSvc = new telemetryService.NativeTelemetryService();
  tmpSvc.verifyPrebuiltBinary = () => ({ valid: true, exePath: '/fake/sn_telemetry.exe', sha256: 'a'.repeat(64) });
  tmpSvc.resolvePrebuiltSourceStamp = () => '/nonexistent/sn_telemetry.src.sha256';
  const missingStampStatus = tmpSvc.getBinaryStatus();
  assert.equal(missingStampStatus.valid, true);
  assert.equal(missingStampStatus.stale, true);
  assert.equal(missingStampStatus.reason, 'missing_source_stamp');

  tmpSvc.verifyPrebuiltBinary = () => ({ valid: false, exePath: null, sha256: '' });
  const missingBinStatus = tmpSvc.getBinaryStatus();
  assert.equal(missingBinStatus.valid, false);
  assert.equal(missingBinStatus.stale, false);
  assert.equal(missingBinStatus.reason, 'missing_or_unverified_binary');

  // 2. LiveHardwareMonitor.getLatest() exposes binary status even BEFORE first HW| line arrives
  const origGetBinaryStatus = telemetryService.getBinaryStatus;
  let initialLatest;
  const mon = new hardware.LiveHardwareMonitor();
  try {
    telemetryService.getBinaryStatus = () => ({
      valid: true,
      stale: true,
      reason: 'source_hash_mismatch',
      exeSha256: 'a'.repeat(64)
    });
    mon.invalidateBinaryStatusCache();
    initialLatest = mon.getLatest();
  } finally {
    telemetryService.getBinaryStatus = origGetBinaryStatus;
    mon.stop();
  }
  assert.equal(initialLatest.fgUnavailable, true);
  assert.equal(initialLatest.telemetryBinaryStale, true);
  assert.equal(initialLatest.telemetryBinaryReason, 'source_hash_mismatch');
  assert.equal(initialLatest.telemetryBinaryValid, true);

  // 3. resolveFrameGenInfo does NOT substitute displayedFps as renderedFps when stale/unavailable
  const fgStale = deck.resolveFrameGenInfo({ fps: 193, renderedFps: null, frameGenActive: false, telemetryBinaryStale: true });
  assert.equal(fgStale.renderedFps, null);
  assert.equal(fgStale.fgUnavailable, true);
  assert.equal(fgStale.isFrameGenActive, false);
  const fgMissing = deck.resolveFrameGenInfo({ fps: 144, renderedFps: null, frameGenActive: false, telemetryBinaryValid: false });
  assert.equal(fgMissing.renderedFps, null);
  assert.equal(fgMissing.fgUnavailable, true);

  // 4. analyzeHudBottleneck surfaces standby fallback notices for stale and missing helper
  const advStale = deck.analyzeHudBottleneck({ fps: null, telemetryBinaryStale: true, telemetryBinaryValid: true });
  assert.equal(advStale.headline, 'Telemetry helper stale');
  assert.equal(advStale.tone, 'amber');
  const advMissing = deck.analyzeHudBottleneck({ fps: null, telemetryBinaryValid: false });
  assert.equal(advMissing.headline, 'Telemetry helper unavailable');
  assert.equal(advMissing.tone, 'amber');

  // 5. Signature invalidation covers valid/stale/reason
  const sigFresh = overlayMod.buildStatsSig('detailed', 1.0, 'top-left', 0.85, 'Alt+Shift+P', 'Game', null, {
    fps: 144, renderedFps: 144, frameGenActive: false, fgUnavailable: false, telemetryBinaryValid: true, telemetryBinaryStale: false, telemetryBinaryReason: ''
  });
  const sigStale = overlayMod.buildStatsSig('detailed', 1.0, 'top-left', 0.85, 'Alt+Shift+P', 'Game', null, {
    fps: 144, renderedFps: null, frameGenActive: false, fgUnavailable: true, telemetryBinaryValid: true, telemetryBinaryStale: true, telemetryBinaryReason: 'source_hash_mismatch'
  });
  const sigMissing = overlayMod.buildStatsSig('detailed', 1.0, 'top-left', 0.85, 'Alt+Shift+P', 'Game', null, {
    fps: null, renderedFps: null, frameGenActive: false, fgUnavailable: true, telemetryBinaryValid: false, telemetryBinaryStale: false, telemetryBinaryReason: 'missing_or_unverified_binary'
  });
  assert.notEqual(sigFresh, sigStale);
  assert.notEqual(sigStale, sigMissing);

  const mainSrc = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf8');
  assert.match(mainSrc, /hwOut\?\.telemetryBinaryValid/);
  assert.match(mainSrc, /hwOut\?\.telemetryBinaryReason/);

  // 6. overlay-renderer displays explicit FG unavailable state in gameplay, standby stale, and missing helper states
  const ids = [
    'deckRoot', 'cGameName', 'cGameSep', 'cFps', 'cFgBadge', 'cCpu', 'cCpuTemp', 'cGpu', 'cGpuTemp', 'cPingWrap', 'cPing',
    'iGameName', 'iSrcTag', 'iFps', 'iFgBadge', 'i1Low', 'iFt', 'iGpu', 'iGpuBar', 'iCpu', 'iCpuBar', 'iRam', 'iRamBar', 'impSparkArea', 'impSparkLine',
    'dHeroLabel', 'dGameName', 'dFps', 'dFgBadge', 'dSrc', 'dRealSub', 'dFgStatus', 'dFt', 'dYMax', 'dYMid', 'detSparkArea', 'detSparkLine', 'd1Low', 'd01Low', 'dLongest',
    'dAdvWrap', 'dAdvTitle', 'dAdvHint', 'dGpuBar', 'dGpuVal', 'dCpuBar', 'dCpuVal', 'dRamBar', 'dRamVal', 'dWholeRow', 'dWholeBar', 'dWholeVal',
    'dBusiestRow', 'dBusiestBar', 'dBusiestVal', 'dVramText', 'dVramSeg', 'dVramUsed', 'dVramOther',
    'dCpuTemp', 'dGpuTemp', 'dRamPool', 'dPingRow', 'dPing', 'dPowerPlan', 'dPriority', 'dUltraStatus', 'dPipe', 'dHotkeyHint'
  ];
  const sb = createHudSandbox(ids);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'electron', 'overlay-renderer.js'), 'utf8'), sb.ctx);
  sb.emitDomReady();
  sb.getOverlayCb()({
    mode: 'detailed',
    activeGameName: 'TestGame',
    frameGen: { displayedFps: 193, renderedFps: null, isFrameGenActive: false, fgUnavailable: true },
    stats: { fps: 193, renderedFps: null, frameGenActive: false, fgUnavailable: true, telemetryBinaryValid: true, telemetryBinaryStale: true, cpuUsage: 55, gpuUsage: 92 }
  });
  assert.equal(sb.map.get('dRealSub').textContent, '-- rendered FPS');
  assert.equal(sb.map.get('dFgStatus').textContent, 'FG: Unavailable (stale helper)');

  sb.getOverlayCb()({
    mode: 'detailed',
    activeGameName: '',
    frameGen: { displayedFps: null, renderedFps: null, isFrameGenActive: false },
    bottleneck: advStale,
    stats: { fps: null, renderedFps: null, frameGenActive: false, fgUnavailable: false, telemetryBinaryValid: true, telemetryBinaryStale: true }
  });
  assert.equal(sb.map.get('dRealSub').textContent, '-- rendered FPS');
  assert.equal(sb.map.get('dFgStatus').textContent, 'FG: Unavailable (stale helper)');
  assert.equal(sb.map.get('dAdvTitle').textContent, 'Telemetry helper stale');

  sb.getOverlayCb()({
    mode: 'detailed',
    activeGameName: '',
    frameGen: { displayedFps: null, renderedFps: null, isFrameGenActive: false },
    bottleneck: advMissing,
    stats: { fps: null, renderedFps: null, frameGenActive: false, fgUnavailable: true, telemetryBinaryValid: false, telemetryBinaryStale: false, telemetryBinaryReason: 'missing_or_unverified_binary' }
  });
  assert.equal(sb.map.get('dFgStatus').textContent, 'FG: Unavailable (helper missing)');
  assert.equal(sb.map.get('dAdvTitle').textContent, 'Telemetry helper unavailable');

  // 7. Shared TelemetryFallbackNotice handles all fallback states and is wired into HudStyleGallery and FrameTimeAnalyticsCard
  const noticeSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'gaming', 'TelemetryFallbackNotice.jsx'), 'utf8');
  assert.match(noticeSrc, /stale-telemetry-notice/);
  assert.match(noticeSrc, /telemetryBinaryValid === false/);
  assert.match(noticeSrc, /missing_source_stamp/);

  const gallerySrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'gaming', 'HudStyleGallery.jsx'), 'utf8');
  assert.match(gallerySrc, /<TelemetryFallbackNotice/);
  assert.match(gallerySrc, /onHardwareStats/);
  assert.match(gallerySrc, /<LiveTelemetryTrendCharts/);

  const ftSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'optimizer', 'FrameTimeAnalyticsCard.jsx'), 'utf8');
  assert.match(ftSrc, /<TelemetryFallbackNotice/);
  assert.match(ftSrc, /onHardwareStats/);

  const routesSrc = fs.readFileSync(path.join(ROOT, 'electron', 'ipc-extended-routes.js'), 'utf8');
  assert.match(routesSrc, /telemetryBinaryValid:/);
  assert.match(routesSrc, /missing_source_stamp/);
});

test('HUD Hardening: error boundaries, rAF coalescing, stale-sig prevention, GPU transition recovery, and IPC fallbacks', () => {
  // 1. overlay-renderer.js: rAF coalescing preserves clearHistory, error boundary recovers, and game switch resets sparkline
  const ids = [
    'deckRoot', 'cGameName', 'cGameSep', 'cFps', 'cFgBadge', 'cCpu', 'cCpuTemp', 'cGpu', 'cGpuTemp', 'cPingWrap', 'cPing',
    'dGameName', 'dFps', 'dFgBadge', 'dSrc', 'dRealSub', 'dFgStatus', 'dFt', 'dYMax', 'dYMid', 'detSparkArea', 'detSparkLine',
    'd1Low', 'd01Low', 'dLongest', 'dAdvWrap', 'dAdvTitle', 'dAdvHint', 'dGpuBar', 'dGpuVal', 'dCpuBar', 'dCpuVal',
    'dWholeBar', 'dWholeVal', 'dBusiestRow', 'dBusiestBar', 'dBusiestVal', 'dRamBar', 'dRamVal',
    'dVramText', 'dVramSeg', 'dVramUsed', 'dVramOther', 'dCpuTemp', 'dGpuTemp', 'dRamPool',
    'dPingRow', 'dPing', 'dPowerPlan', 'dPriority', 'dUltraStatus', 'dPipe', 'dHotkeyHint'
  ];
  const pendingRafs = [];
  const sb = createHudSandbox(ids);
  sb.ctx.requestAnimationFrame = (cb) => {
    pendingRafs.push(cb);
    return pendingRafs.length;
  };
  sb.ctx.cancelAnimationFrame = () => {};
  const flushRaf = () => {
    while (pendingRafs.length > 0) {
      const fn = pendingRafs.shift();
      fn();
    }
  };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'electron', 'overlay-renderer.js'), 'utf8'), sb.ctx);
  sb.emitDomReady();
  flushRaf();
  const onPayload = sb.getOverlayCb();

  // Seed Game A with 3 samples
  for (let i = 0; i < 3; i++) {
    onPayload({ mode: 'detailed', activeGameName: 'Game A', stats: { fps: 120, avgFrameTimeMs: 8.3 + i * 0.2, cpuUsage: 40, gpuUsage: 80 } });
    flushRaf();
  }
  assert.equal((sb.map.get('detSparkLine').getAttribute('points') || '').split(' ').length, 3);

  // Coalesced burst: intermediate clearHistory must survive even if final payload omits clearHistory
  onPayload({ mode: 'detailed', activeGameName: 'Game A', clearHistory: true, stats: { fps: 90, avgFrameTimeMs: 11.1, cpuUsage: 50, gpuUsage: 90 } });
  onPayload({ mode: 'detailed', activeGameName: 'Game A', stats: { fps: 144, avgFrameTimeMs: 6.9, cpuUsage: 45, gpuUsage: 85 } });
  flushRaf();
  assert.equal(sb.map.get('dFps').textContent, '144');
  // After clearHistory + 1 sample, sparkline renders flat 2-point baseline
  assert.equal((sb.map.get('detSparkLine').getAttribute('points') || '').split(' ').length, 2);

  // Game A -> Game B resets prior samples
  onPayload({ mode: 'detailed', activeGameName: 'Game A', stats: { fps: 100, avgFrameTimeMs: 10, cpuUsage: 50, gpuUsage: 80 } });
  flushRaf();
  onPayload({ mode: 'detailed', activeGameName: 'Game A', stats: { fps: 105, avgFrameTimeMs: 9.5, cpuUsage: 50, gpuUsage: 80 } });
  flushRaf();
  onPayload({ mode: 'detailed', activeGameName: 'Game A', stats: { fps: 110, avgFrameTimeMs: 9.1, cpuUsage: 50, gpuUsage: 80 } });
  flushRaf();
  assert.equal((sb.map.get('detSparkLine').getAttribute('points') || '').split(' ').length, 4);
  onPayload({ mode: 'detailed', activeGameName: 'Game B', stats: { fps: 60, avgFrameTimeMs: 16.6, cpuUsage: 30, gpuUsage: 60 } });
  flushRaf();
  assert.equal(sb.map.get('dGameName').textContent, 'Game B');
  assert.equal((sb.map.get('detSparkLine').getAttribute('points') || '').split(' ').length, 2);

  // Error boundary: malformed payload with throwing getter must NOT break next valid tick
  const badPayload = { mode: 'detailed', activeGameName: 'Game B' };
  Object.defineProperty(badPayload, 'stats', {
    get() { throw new Error('Simulated GPU transition DOM failure'); }
  });
  assert.doesNotThrow(() => {
    onPayload(badPayload);
    flushRaf();
  });
  onPayload({ mode: 'detailed', activeGameName: 'Game B', stats: { fps: 75, avgFrameTimeMs: 13.3, cpuUsage: 35, gpuUsage: 65 } });
  flushRaf();
  assert.equal(sb.map.get('dFps').textContent, '75');

  // 2. overlay.js: failed sendPayload must NOT poison lastPushedSig; refreshAfterGpuTransition forces clean repaint
  const ovEnv = createMockElectronEnv();
  const ov = overlayMod.createOverlayController({ ...ovEnv, telemetryService: { setHudHwnd() {} } });
  const ovWin = ov.createOrShowOverlay({ mode: 'detailed', scale: 1.0 });
  ovWin.webContents.emit('did-finish-load');
  ovWin.sentMessages.length = 0;

  let shouldFailSend = true;
  const origSend = ovWin.webContents.send;
  ovWin.webContents.send = (ch, pl) => {
    if (shouldFailSend) throw new Error('IPC channel busy');
    return origSend(ch, pl);
  };
  const sigBeforeFail = ov.getState().lastPushedSig;
  const tick = { fps: 120, renderedFps: 60, frameGenActive: true, cpuUsage: 42, gpuUsage: 94, fpsApp: 'Cyberpunk2077.exe' };
  assert.doesNotThrow(() => ov.updateOverlayStats(tick));
  const sigAfterFail = ov.getState().lastPushedSig;
  assert.equal(sigAfterFail, sigBeforeFail, 'Failed sendPayload must not commit lastPushedSig');

  shouldFailSend = false;
  ov.updateOverlayStats(tick);
  assert.ok(ovWin.sentMessages.length >= 1, 'Next identical tick must retry after failed send');
  assert.notEqual(ov.getState().lastPushedSig, sigBeforeFail, 'Successful sendPayload must commit new lastPushedSig');

  // Malformed stats input must not throw
  assert.doesNotThrow(() => ov.updateOverlayStats(null));
  assert.doesNotThrow(() => ov.updateOverlayStats('invalid'));

  // refreshAfterGpuTransition clears occlusion/cache and force-pushes
  ov.updateOverlayOcclusion(true);
  ovWin.sentMessages.length = 0;
  ov.updateOverlayStats({ ...tick, fps: 144 });
  assert.equal(ovWin.sentMessages.length, 0);
  ov.refreshAfterGpuTransition();
  assert.equal(ov.getState().isOccluded, false);
  assert.ok(ovWin.sentMessages.some((m) => m.payload?.stats?.fps === 144), 'refreshAfterGpuTransition must repaint fresh state');
  ov.destroyOverlay();

  // 3. hud-layout.js: hud:resize ignores null/malformed events & sendPayload respects webContents.isDestroyed()
  const hudEnv = createMockElectronEnv();
  const ctrl = hudLayout.createHudWindowController({
    hudKey: 'stats',
    channel: 'hud:payload',
    htmlPath: '',
    shouldBeVisible: () => true,
    deps: hudEnv
  });
  const hw = ctrl.createOrShow();
  hw.webContents.emit('did-finish-load');
  assert.doesNotThrow(() => hudEnv.ipcMain.emit('hud:resize', null, null));
  assert.doesNotThrow(() => hudEnv.ipcMain.emit('hud:resize', { sender: hw.webContents }, 'bad'));
  hw.webContents.isDestroyed = () => true;
  assert.equal(ctrl.sendPayload({ mode: 'compact' }), false);
  ctrl.destroy();

  // 4. hardware.js: non-string guard, percentage clamping, GPU adapter switch resets stale gpuTemp
  const { LiveHardwareMonitor } = require('../electron/engines/hardware');
  const mon = new LiveHardwareMonitor();
  try {
    mon.setDemand(true);
    assert.doesNotThrow(() => mon.handleHwLine(null));
    assert.doesNotThrow(() => mon.handleHwLine(12345));
    mon.handleHwLine('HW|0|150|0|200|74|120|DXGI|Game.exe|AMD Radeon RX 7800 XT|0|0|0|8.33|90|75|60|1');
    assert.equal(mon.getLatest().cpuUsage, 100);
    assert.equal(mon.getLatest().gpuUsage, 100);
    assert.equal(mon.getLatest().gpuTemp, 74);
    // Switch GPU adapter without temp reading -> stale AMD temp must not leak onto NVIDIA reading
    mon.handleHwLine('HW|0|40|0|85|0|120|DXGI|Game.exe|NVIDIA GeForce RTX 4080|0|0|0|8.33|90|75|60|1');
    assert.equal(mon.getLatest().gpuName, 'NVIDIA GeForce RTX 4080');
    assert.equal(mon.getLatest().gpuTemp, null);
  } finally {
    mon.stop();
  }

  // 5. Structural assertions: telemetry-service per-line try/catch, main.js GPU child-process-gone recovery & IPC fallbacks
  const telSrc = fs.readFileSync(path.join(ROOT, 'electron', 'engines', 'telemetry-service.js'), 'utf8');
  assert.match(telSrc, /Telemetry line listener error:/);
  assert.match(telSrc, /this\.procStartedAt = 0;\s*\n\s*this\.lastOutputAt = 0;/);

  const mainSrc = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf8');
  assert.match(mainSrc, /app\.on\('child-process-gone'/);
  assert.match(mainSrc, /overlay\.refreshAfterGpuTransition\?\.\(\)/);
  assert.match(mainSrc, /mainWindow\.webContents\.send\('system:hardwareStats',\s*hwOut\);\s*\n\s*lastSentHwSig = hwSig;/);
  assert.match(mainSrc, /telemetry_read_error/);

  const extSrc = fs.readFileSync(path.join(ROOT, 'electron', 'ipc-extended-routes.js'), 'utf8');
  assert.match(extSrc, /Frame-time session unavailable/);
  assert.match(extSrc, /Failed to export frame-time CSV/);
});

test('IPC Bridge Batching, Stale Listener Cleanup & Missing Sensor Fallback Recovery', () => {
  // 1. preload.js: dedupe, idempotent unsub, batchPerFrame coalescing, rAF cancel on unmount, error isolation
  const makePreloadSandbox = (relPath) => {
    const ipc = new EventEmitter();
    let exposed = null;
    const rafQueue = [];
    const cancelled = new Set();
    let nextRafId = 1;
    const ctx = vm.createContext({
      Map,
      Set,
      Number,
      Boolean,
      Object,
      console,
      require(mod) {
        assert.equal(mod, 'electron', `${relPath} must only require("electron")`);
        return {
          contextBridge: { exposeInMainWorld: (_name, api) => { exposed = api; } },
          ipcRenderer: {
            on: (ch, fn) => ipc.on(ch, fn),
            removeListener: (ch, fn) => ipc.removeListener(ch, fn),
            invoke: () => Promise.resolve(null),
            send: () => {}
          }
        };
      },
      requestAnimationFrame(cb) {
        const id = nextRafId++;
        rafQueue.push({ id, cb });
        return id;
      },
      cancelAnimationFrame(id) {
        cancelled.add(id);
      }
    });
    vm.runInContext(fs.readFileSync(path.join(ROOT, relPath), 'utf8'), ctx);
    const flush = () => {
      while (rafQueue.length > 0) {
        const item = rafQueue.shift();
        if (!cancelled.has(item.id)) item.cb();
      }
    };
    return { ipc, api: exposed, flush, cancelled };
  };

  const mainBridge = makePreloadSandbox('electron/preload.js');
  // Non-function callback installs zero listeners
  const noopUnsub = mainBridge.api.onHardwareStats(null);
  assert.equal(typeof noopUnsub, 'function');
  assert.equal(mainBridge.ipc.listenerCount('system:hardwareStats'), 0);
  noopUnsub();

  // Duplicate mount with same callback reference shares 1 underlying ipcRenderer listener
  const received = [];
  const cb = (hw) => received.push(hw.fps);
  const unsub1 = mainBridge.api.onHardwareStats(cb);
  const unsub2 = mainBridge.api.onHardwareStats(cb);
  assert.equal(mainBridge.ipc.listenerCount('system:hardwareStats'), 1);

  // Throwing sibling listener must not break healthy listener
  const unsubBad = mainBridge.api.onHardwareStats(() => { throw new Error('unmounted throw'); });
  assert.equal(mainBridge.ipc.listenerCount('system:hardwareStats'), 2);

  // 5-tick burst coalesces to latest value per frame
  for (const fps of [60, 75, 90, 120, 144]) {
    mainBridge.ipc.emit('system:hardwareStats', {}, { fps });
  }
  assert.equal(received.length, 0, 'Batched ticks wait for animation frame');
  assert.doesNotThrow(() => mainBridge.flush());
  assert.deepEqual(received, [144]);

  // Double unsub on unsub1 is idempotent and keeps unsub2 active until released
  unsub1();
  unsub1();
  assert.equal(mainBridge.ipc.listenerCount('system:hardwareStats'), 2);

  // Unsubscribing while a batched frame is pending cancels rAF — zero stale callback fires
  mainBridge.ipc.emit('system:hardwareStats', {}, { fps: 240 });
  unsub2();
  unsubBad();
  assert.equal(mainBridge.ipc.listenerCount('system:hardwareStats'), 0);
  mainBridge.flush();
  assert.deepEqual(received, [144], 'No stale callback may fire after unsubscribe');

  // 2. hud-preload.js: dedupe, error isolation, non-finite notifySize dropped
  const hudBridge = makePreloadSandbox('electron/hud-preload.js');
  const sentResizes = [];
  hudBridge.ipc.on('hud:resize', () => {});
  const badPayload = () => { throw new Error('boom'); };
  const hReceived = [];
  const hGood = (p) => hReceived.push(p.mode);
  const huBad = hudBridge.api.onOverlayPayload(badPayload);
  const huGood1 = hudBridge.api.onOverlayPayload(hGood);
  const huGood2 = hudBridge.api.onOverlayPayload(hGood);
  assert.equal(hudBridge.ipc.listenerCount('hud:payload'), 2);
  assert.doesNotThrow(() => hudBridge.ipc.emit('hud:payload', {}, { mode: 'compact' }));
  assert.deepEqual(hReceived, ['compact']);
  huBad(); huGood1(); huGood2();
  assert.equal(hudBridge.ipc.listenerCount('hud:payload'), 0);
  assert.doesNotThrow(() => hudBridge.api.notifySize({ width: NaN, height: 40 }));
  assert.doesNotThrow(() => hudBridge.api.notifySize(null));
  assert.equal(sentResizes.length, 0);

  // 3. tray-widget-renderer.js: rAF coalescing preserves remeasure and recovers from throwing payload
  const netIds = ['hudRoot', 'grpNetSpark', 'netSparkSvg', 'netSparkBars', 'grpDl', 'dlVal', 'dlUnit', 'grpUl', 'ulVal', 'ulUnit', 'grpPing', 'pingVal', 'grpSess', 'netTotal'];
  const nsb = createHudSandbox(netIds);
  const netRafs = [];
  nsb.ctx.requestAnimationFrame = (fn) => { netRafs.push(fn); return netRafs.length; };
  nsb.ctx.cancelAnimationFrame = () => {};
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'electron', 'tray-widget-renderer.js'), 'utf8'), nsb.ctx);
  nsb.emitDomReady();
  while (netRafs.length) netRafs.shift()();
  const badNet = { dl: '1', ul: '1' };
  Object.defineProperty(badNet, 'metrics', { get() { throw new Error('net dom transition'); } });
  nsb.getNetCb()(badNet);
  assert.doesNotThrow(() => { while (netRafs.length) netRafs.shift()(); });
  nsb.getNetCb()({ dl: '5.5', dlUnit: 'MB/s', ul: '1.2', ulUnit: 'MB/s', remeasure: true });
  nsb.getNetCb()({ dl: '9.9', dlUnit: 'MB/s', ul: '2.0', ulUnit: 'MB/s' });
  while (netRafs.length) netRafs.shift()();
  assert.equal(nsb.map.get('dlVal').textContent, '9.9');

  // 4. telemetry-service.js emitStatus error isolation & hardware.js missing sensor channel fallback hooks
  const telSvc = require('../electron/engines/telemetry-service');
  const { LiveHardwareMonitor } = require('../electron/engines/hardware');
  const badStatusListener = () => { throw new Error('status listener failure'); };
  telSvc.on('status', badStatusListener);
  try {
    assert.doesNotThrow(() => telSvc.emitStatus({ state: 'stalled', silentMs: 7000 }));
  } finally {
    telSvc.removeListener('status', badStatusListener);
  }

  const origSetHw = telSvc.setHwDemand;
  const origSetFps = telSvc.setFpsDemand;
  telSvc.setHwDemand = () => {};
  telSvc.setFpsDemand = () => {};
  const mon = new LiveHardwareMonitor();
  const hookEvents = [];
  const unsubTempHook = mon.registerFallbackHook('cpuTemp', (evt) => hookEvents.push(evt));
  const unsubHelperHook = mon.registerFallbackHook('helper', (evt) => hookEvents.push(evt));
  const unsubThrowHook = mon.registerFallbackHook('helper', () => { throw new Error('hook boom'); });
  try {
    const statusListenersBefore = telSvc.listenerCount('status');
    mon.setDemand(true);
    // 3 consecutive ticks missing cpuTemp trigger fallback hook once (cooldown respected)
    mon.handleHwLine('HW|0|45|0|60|65|120|DXGI|Game.exe|NVIDIA GeForce RTX 4080|0|0|0|8.33|90|75|60|1');
    mon.handleHwLine('HW|0|46|0|62|66|120|DXGI|Game.exe|NVIDIA GeForce RTX 4080|0|0|0|8.33|90|75|60|1');
    assert.equal(hookEvents.filter((e) => e.channel === 'cpuTemp').length, 0);
    mon.handleHwLine('HW|0|47|0|64|67|120|DXGI|Game.exe|NVIDIA GeForce RTX 4080|0|0|0|8.33|90|75|60|1');
    assert.equal(hookEvents.filter((e) => e.channel === 'cpuTemp').length, 1);
    assert.equal(mon.getSensorHealth().cpuTemp, 'missing');
    // 4th tick stays rate-limited
    mon.handleHwLine('HW|0|48|0|65|68|120|DXGI|Game.exe|NVIDIA GeForce RTX 4080|0|0|0|8.33|90|75|60|1');
    assert.equal(hookEvents.filter((e) => e.channel === 'cpuTemp').length, 1);

    // Helper stall clears stale FPS/FG, falls back to OS CPU, and invokes helper hook without throwing
    assert.doesNotThrow(() => mon.handleTelemetryStatus({ state: 'stalled' }));
    assert.equal(mon.getLatest().fps, null);
    assert.equal(mon.getLatest().renderedFps, null);
    assert.equal(mon.getLatest().fgUnavailable, true);
    assert.equal(mon.getLatest().source, 'User-Mode OS Fallback');
    assert.equal(mon.getSensorHealth().helper, 'stalled');
    assert.equal(hookEvents.filter((e) => e.channel === 'helper').length, 1);

    // stop() cleans up both hw and status listeners and watchdog timer
    unsubTempHook(); unsubHelperHook(); unsubThrowHook();
    mon.stop();
    assert.equal(telSvc.listenerCount('status'), statusListenersBefore - 1);
    assert.equal(mon.staleSensorTimer, null);
  } finally {
    telSvc.setHwDemand = origSetHw;
    telSvc.setFpsDemand = origSetFps;
  }

  // 5. vram-monitor.js exposes resetFallback() & React panels guard rapid unmount
  const { createVramSampler } = require('../electron/engines/vram-monitor');
  const sampler = createVramSampler({ platform: 'linux' });
  assert.equal(typeof sampler.resetFallback, 'function');
  assert.doesNotThrow(() => sampler.resetFallback());

  const launchpadSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'gaming', 'PreGameLaunchpadPanel.jsx'), 'utf8');
  assert.match(launchpadSrc, /if \(!active \|\| !payload\) return;/);
  const profilesSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'optimizer', 'GameProfilesPanel.jsx'), 'utf8');
  assert.match(profilesSrc, /if \(active && next && typeof next === 'object'\)/);
});

test('HUD Smooth SVG Paths: cubic Bezier morphing, FG pulse state, rAF interpolation, and lite/fullscreen snapping', () => {
  const ids = [
    'deckRoot', 'cGameName', 'cGameSep', 'cFps', 'cFgBadge', 'cCpu', 'cCpuTemp', 'cGpu', 'cGpuTemp', 'cPingWrap', 'cPing',
    'iGameName', 'iSrcTag', 'iFps', 'iFgBadge', 'i1Low', 'iFt', 'iGpu', 'iGpuBar', 'iCpu', 'iCpuBar', 'iRam', 'iRamBar',
    'impSparkSvg', 'impSparkArea', 'impSparkGlow', 'impSparkLine', 'impSparkAreaPath', 'impSparkGlowPath', 'impSparkPath', 'impFgPulsePath', 'impGradTop', 'impGradBot', 'impSparkBeacon', 'impSparkDot',
    'dHeroLabel', 'dGameName', 'dFps', 'dFgBadge', 'dSrc', 'dRealSub', 'dFgStatus', 'dFt', 'dYMax', 'dYMid',
    'detSparkSvg', 'detSparkArea', 'detSparkGlow', 'detSparkLine', 'detSparkAreaPath', 'detSparkGlowPath', 'detSparkPath', 'detFgPulsePath', 'detGradTop', 'detGradBot', 'detSparkBeacon', 'detSparkDot',
    'd1Low', 'd01Low', 'dLongest', 'dAdvWrap', 'dAdvTitle', 'dAdvHint', 'dGpuBar', 'dGpuVal', 'dCpuBar', 'dCpuVal',
    'dWholeBar', 'dWholeVal', 'dBusiestRow', 'dBusiestBar', 'dBusiestVal', 'dRamBar', 'dRamVal',
    'dVramText', 'dVramSeg', 'dVramUsed', 'dVramOther', 'dCpuTemp', 'dGpuTemp', 'dRamPool',
    'dPingRow', 'dPing', 'dPowerPlan', 'dPriority', 'dUltraStatus', 'dPipe', 'dHotkeyHint'
  ];

  const pendingRafs = [];
  const sb = createHudSandbox(ids);
  let simTime = 100;
  sb.ctx.requestAnimationFrame = (cb) => {
    pendingRafs.push(cb);
    return pendingRafs.length;
  };
  sb.ctx.cancelAnimationFrame = () => {};
  const stepRaf = () => {
    simTime += 24;
    const batch = pendingRafs.splice(0, pendingRafs.length);
    for (const fn of batch) fn(simTime);
  };

  vm.runInContext(fs.readFileSync(path.join(ROOT, 'electron', 'overlay-renderer.js'), 'utf8'), sb.ctx);
  sb.emitDomReady();
  stepRaf();
  const onPayload = sb.getOverlayCb();

  // Seed 3 samples in Detailed mode with Frame Gen active
  for (const ft of [8.3, 8.5, 8.2]) {
    onPayload({
      mode: 'detailed',
      visualMode: 'full_3d',
      isFullscreen: false,
      activeGameName: 'Cyberpunk 2077',
      frameGen: { displayedFps: 180, renderedFps: 60, isFrameGenActive: true, badgeText: 'FG 3x', multiplier: 3 },
      stats: { fps: 180, renderedFps: 60, frameGenActive: true, avgFrameTimeMs: ft, cpuUsage: 55, gpuUsage: 94 }
    });
    stepRaf();
  }

  assert.equal(sb.map.get('deckRoot').dataset.fg, 'active');
  assert.equal(sb.map.get('deckRoot').dataset.fgStrength, '3x');
  assert.equal(sb.map.get('deckRoot').style.getPropertyValue('--fg-flow-duration') || sb.map.get('deckRoot').style['--fg-flow-duration'], '1.49s');
  assert.equal(sb.map.get('detSparkSvg').getAttribute('data-smooth'), 'on');
  const dInitial = sb.map.get('detSparkPath').getAttribute('d') || '';
  assert.match(dInitial, /^M[\d.]+,[\d.]+\s+C/, 'Smooth path must emit cubic Bezier curves');
  assert.equal(sb.map.get('detFgPulsePath').getAttribute('d'), dInitial);
  assert.equal(sb.map.get('detSparkGlowPath').getAttribute('d'), dInitial);
  assert.match(sb.map.get('detSparkAreaPath').getAttribute('d') || '', /Z$/);

  // Inject sharp frame-time spike at FG 6x -> path & Y ceiling morph smoothly and pulse speeds up
  onPayload({
    mode: 'detailed',
    visualMode: 'full_3d',
    isFullscreen: false,
    activeGameName: 'Cyberpunk 2077',
    frameGen: { displayedFps: 180, renderedFps: 30, isFrameGenActive: true, badgeText: 'FG 6x', multiplier: 6 },
    stats: { fps: 180, renderedFps: 30, frameGenActive: true, avgFrameTimeMs: 32.0, cpuUsage: 58, gpuUsage: 96 }
  });
  stepRaf(); // flushes queuePayload and renders initial pre-ease frame
  assert.equal(sb.map.get('deckRoot').dataset.fgStrength, '6x');
  assert.equal(sb.map.get('deckRoot').style.getPropertyValue('--fg-flow-duration') || sb.map.get('deckRoot').style['--fg-flow-duration'], '0.85s');
  const dBeforeEase = sb.map.get('detSparkPath').getAttribute('d');
  const yMaxBeforeEase = Number(sb.map.get('dYMax').textContent);
  assert.ok(pendingRafs.length > 0, 'Smooth morph must schedule rAF ticks after spike');
  stepRaf(); // first eased frame
  const dMidEase = sb.map.get('detSparkPath').getAttribute('d');
  const yMaxMidEase = Number(sb.map.get('dYMax').textContent);
  assert.notEqual(dMidEase, dBeforeEase, 'First rAF ease frame must move curve toward target');
  assert.ok(yMaxMidEase >= yMaxBeforeEase, 'Ceiling must ease upward during spike');
  let safety = 0;
  while (pendingRafs.length > 0 && safety < 50) {
    stepRaf();
    safety++;
  }
  const dSettled = sb.map.get('detSparkPath').getAttribute('d');
  const yMaxSettled = Number(sb.map.get('dYMax').textContent);
  assert.notEqual(dSettled, dMidEase, 'Curve must settle smoothly past intermediate frame');
  assert.equal(yMaxSettled, 42, 'Y-axis ceiling must settle cleanly at Math.ceil(P95 * 1.25)');
  assert.equal(pendingRafs.length, 0, 'rAF loop must stop once curve settles (0% idle CPU)');

  // Legacy polyline points remain accurate & hidden Important path stays untouched
  assert.equal((sb.map.get('detSparkLine').getAttribute('points') || '').split(' ').length, 4);
  assert.equal(sb.map.get('impSparkPath').getAttribute('d'), null);

  // Fullscreen / lite mode disables FG morph scheduling and snaps cleanly (layout measure rAF may still run once)
  onPayload({
    mode: 'detailed',
    visualMode: 'lite',
    isFullscreen: true,
    activeGameName: 'Cyberpunk 2077',
    frameGen: { displayedFps: 120, renderedFps: 120, isFrameGenActive: false },
    stats: { fps: 120, renderedFps: 120, frameGenActive: false, avgFrameTimeMs: 12.0, cpuUsage: 40, gpuUsage: 80 }
  });
  stepRaf(); // flush payload (snaps path immediately)
  assert.equal(sb.map.get('deckRoot').dataset.fg, 'off');
  assert.equal(sb.map.get('deckRoot').dataset.fgStrength, '1x');
  const dAfterSnap = sb.map.get('detSparkPath').getAttribute('d');
  while (pendingRafs.length > 0) stepRaf(); // drain layout measure rAF if queued
  assert.equal(sb.map.get('detSparkPath').getAttribute('d'), dAfterSnap, 'Lite/fullscreen mode must snap immediately with zero path morphing');

  // Verify overlay.html normalized pathLength, clipPaths, and LiveTelemetryTrendCharts Frame Gen Pacing graph
  const htmlSrc = fs.readFileSync(path.join(ROOT, 'electron', 'overlay.html'), 'utf8');
  for (const token of ['impSparkPath', 'impSparkGlowPath', 'impSparkAreaPath', 'impFgPulsePath', 'detSparkPath', 'detSparkGlowPath', 'detSparkAreaPath', 'detFgPulsePath', 'hudFgFlow', 'data-fg="active"', 'pathLength="100"', 'impGraphClip', 'detGraphClip', '--fg-flow-duration']) {
    assert.ok(htmlSrc.includes(token), `overlay.html missing ${token}`);
  }
  assert.match(htmlSrc, /data-fullscreen="true"[\s\S]*?\.hud-fg-pulse/);

  const trendsSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'gaming', 'LiveTelemetryTrendCharts.jsx'), 'utf8');
  assert.match(trendsSrc, /buildSmoothPaths/);
  assert.match(trendsSrc, /id="frame-pacing"/);
  assert.match(trendsSrc, /sn-fg-flow-pulse/);
  assert.match(trendsSrc, /pathLength="100"/);
  assert.match(trendsSrc, /telemetryGraphPaths\.mjs/);
});

test('telemetryGraphPaths pure math: fixed-topology resampling, cubic Bezier, lerp convergence, and FG flow cadence', async () => {
  const {
    DEFAULT_PATH_POINTS,
    resampleSeriesY,
    buildSmoothPathsFromY,
    stepLerpArray,
    computeFgFlowDurationSec
  } = await import('../src/utils/telemetryGraphPaths.mjs');

  const yShort = resampleSeriesY([6.9, 8.2], { count: DEFAULT_PATH_POINTS, height: 62, padY: 6, minVal: 4, maxVal: 24 });
  const yLong = resampleSeriesY([6.9, 7.4, 8.8, 12.1, 7.0, 9.5, 6.5], { count: DEFAULT_PATH_POINTS, height: 62, padY: 6, minVal: 4, maxVal: 24 });
  assert.equal(yShort.length, DEFAULT_PATH_POINTS);
  assert.equal(yLong.length, DEFAULT_PATH_POINTS);

  const pShort = buildSmoothPathsFromY(yShort, { width: 260, height: 62, padX: 4, padY: 6 });
  const pLong = buildSmoothPathsFromY(yLong, { width: 260, height: 62, padX: 4, padY: 6 });
  assert.equal((pShort.line.match(/ C/g) || []).length, DEFAULT_PATH_POINTS - 1);
  assert.equal((pLong.line.match(/ C/g) || []).length, DEFAULT_PATH_POINTS - 1);
  assert.match(pLong.area, /Z$/);

  let cur = yShort.slice();
  let moving = true;
  let steps = 0;
  while (moving && steps < 60) {
    const out = stepLerpArray(cur, yLong, 0.28, 0.14);
    cur = out.next;
    moving = out.moving;
    steps++;
  }
  assert.equal(moving, false, 'Interpolation must terminate cleanly');
  assert.ok(steps >= 4 && steps < 40, `Expected smooth convergence steps, got ${steps}`);
  assert.deepEqual(cur, yLong);

  assert.equal(computeFgFlowDurationSec(2), 1.7);
  assert.equal(computeFgFlowDurationSec(4), 1.27);
  assert.equal(computeFgFlowDurationSec(6), 0.85);
  assert.ok(computeFgFlowDurationSec(6) < computeFgFlowDurationSec(2));
});

test('HUD Graph Color Theme: helpers, IPC validation, overlay CSS vars, and LiveTelemetryTrendCharts controls', async () => {
  const {
    DEFAULT_GRAPH_THEME,
    GRAPH_THEME_PRESETS,
    hexToRgba,
    normalizeGraphTheme,
    getGraphThemeGridRgba
  } = await import('../src/utils/telemetryGraphPaths.mjs');

  assert.ok(GRAPH_THEME_PRESETS.length >= 5);
  assert.equal(hexToRgba('#a78bfa', 0.25), 'rgba(167,139,250,0.25)');
  const normed = normalizeGraphTheme({ curveColor: '#A78BFA', pulseColor: 'bad', gridColor: '#10B981', gridOpacity: 2 });
  assert.deepEqual(normed, {
    curveColor: '#a78bfa',
    pulseColor: DEFAULT_GRAPH_THEME.pulseColor,
    gridColor: '#10b981',
    gridOpacity: 0.65
  });
  assert.equal(getGraphThemeGridRgba(normed), 'rgba(16,185,129,0.65)');

  // Strict IPC validation
  const { validateChannelArgs } = require('../electron/ipc-validator');
  const okRes = validateChannelArgs('tray:updateSettings', [{
    hudGraphTheme: { curveColor: '#A78BFA', pulseColor: '#F472B6', gridColor: '#8B5CF6', gridOpacity: 0.24 }
  }]);
  assert.equal(okRes.valid, true);
  assert.deepEqual(okRes.value[0].hudGraphTheme, {
    curveColor: '#a78bfa',
    pulseColor: '#f472b6',
    gridColor: '#8b5cf6',
    gridOpacity: 0.24
  });
  assert.equal(validateChannelArgs('tray:updateSettings', [{ hudGraphTheme: { curveColor: 'red' } }]).valid, false);
  assert.equal(validateChannelArgs('tray:updateSettings', [{ hudGraphTheme: { pulseColor: '#fff' } }]).valid, false);
  assert.equal(validateChannelArgs('tray:updateSettings', [{ hudGraphTheme: { gridOpacity: Number.NaN } }]).valid, false);

  // Overlay renderer applies curve, pulse, scan stop, and grid colors live & restores auto mode
  const ids = [
    'deckRoot', 'cGameName', 'cGameSep', 'cFps', 'cFgBadge', 'cCpu', 'cCpuTemp', 'cGpu', 'cGpuTemp', 'cPingWrap', 'cPing',
    'iGameName', 'iSrcTag', 'iFps', 'iFgBadge', 'i1Low', 'iFt', 'iGpu', 'iGpuBar', 'iCpu', 'iCpuBar', 'iRam', 'iRamBar',
    'impSparkSvg', 'impSparkArea', 'impSparkGlow', 'impSparkLine', 'impSparkAreaPath', 'impSparkGlowPath', 'impSparkPath', 'impFgPulsePath', 'impGradTop', 'impGradBot', 'impScanStop0', 'impScanStop1', 'impScanStop2', 'impSparkBeacon', 'impSparkDot',
    'dHeroLabel', 'dGameName', 'dFps', 'dFgBadge', 'dSrc', 'dRealSub', 'dFgStatus', 'dFt', 'dYMax', 'dYMid',
    'detSparkSvg', 'detSparkArea', 'detSparkGlow', 'detSparkLine', 'detSparkAreaPath', 'detSparkGlowPath', 'detSparkPath', 'detFgPulsePath', 'detGradTop', 'detGradBot', 'detScanStop0', 'detScanStop1', 'detScanStop2', 'detSparkBeacon', 'detSparkDot',
    'd1Low', 'd01Low', 'dLongest', 'dAdvWrap', 'dAdvTitle', 'dAdvHint', 'dGpuBar', 'dGpuVal', 'dCpuBar', 'dCpuVal',
    'dWholeBar', 'dWholeVal', 'dBusiestRow', 'dBusiestBar', 'dBusiestVal', 'dRamBar', 'dRamVal',
    'dVramText', 'dVramSeg', 'dVramUsed', 'dVramOther', 'dCpuTemp', 'dGpuTemp', 'dRamPool',
    'dPingRow', 'dPing', 'dPowerPlan', 'dPriority', 'dUltraStatus', 'dPipe', 'dHotkeyHint'
  ];
  const pendingRafs = [];
  const sb = createHudSandbox(ids);
  sb.ctx.requestAnimationFrame = (cb) => { pendingRafs.push(cb); return pendingRafs.length; };
  sb.ctx.cancelAnimationFrame = () => {};
  const flush = () => {
    const batch = pendingRafs.splice(0, pendingRafs.length);
    for (const fn of batch) fn(120);
  };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'electron', 'overlay-renderer.js'), 'utf8'), sb.ctx);
  sb.emitDomReady();
  flush();
  const onPayload = sb.getOverlayCb();

  for (const ft of [7.2, 7.8]) {
    onPayload({
      mode: 'detailed',
      activeGameName: 'Cyberpunk 2077',
      graphTheme: { curveColor: '#a78bfa', pulseColor: '#f472b6', gridColor: '#8b5cf6', gridOpacity: 0.24 },
      frameGen: { displayedFps: 180, renderedFps: 60, isFrameGenActive: true, badgeText: 'FG 3x', multiplier: 3 },
      stats: { fps: 180, renderedFps: 60, frameGenActive: true, avgFrameTimeMs: ft, cpuUsage: 50, gpuUsage: 90 }
    });
    flush();
  }
  assert.equal(sb.map.get('detSparkPath').getAttribute('stroke'), '#a78bfa');
  assert.equal(sb.map.get('detFgPulsePath').getAttribute('stroke'), '#f472b6');
  assert.equal(sb.map.get('detScanStop1').getAttribute('stop-color'), '#f472b6');
  assert.equal(sb.map.get('deckRoot').style.getPropertyValue('--hud-grid-color'), 'rgba(139,92,246,0.24)');

  // Resetting curveColor back to '' restores automatic frame-time health color (#22d3ee at ~16.7ms rendered frame time)
  onPayload({
    mode: 'detailed',
    activeGameName: 'Cyberpunk 2077',
    graphTheme: { curveColor: '', pulseColor: '#fde047', gridColor: '#ffffff', gridOpacity: 0.12 },
    frameGen: { displayedFps: 180, renderedFps: 60, isFrameGenActive: true, badgeText: 'FG 3x', multiplier: 3 },
    stats: { fps: 180, renderedFps: 60, frameGenActive: true, avgFrameTimeMs: 7.5, cpuUsage: 50, gpuUsage: 90 }
  });
  flush();
  assert.equal(sb.map.get('detSparkPath').getAttribute('stroke'), '#22d3ee');
  assert.equal(sb.map.get('detFgPulsePath').getAttribute('stroke'), '#fde047');
  assert.equal(sb.map.get('deckRoot').style.getPropertyValue('--hud-grid-color'), 'rgba(255,255,255,0.12)');

  const htmlSrc = fs.readFileSync(path.join(ROOT, 'electron', 'overlay.html'), 'utf8');
  for (const tok of ['--hud-grid-color', '--hud-fg-pulse-color', 'impScanStop1', 'detScanStop1']) {
    assert.ok(htmlSrc.includes(tok), `overlay.html missing ${tok}`);
  }
  const trendsSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'gaming', 'LiveTelemetryTrendCharts.jsx'), 'utf8');
  for (const tok of ['fg-graph-theme-controls', 'fg-curve-color-input', 'fg-pulse-color-input', 'fg-grid-color-input', 'fg-grid-opacity-slider', 'GRAPH_THEME_PRESETS']) {
    assert.ok(trendsSrc.includes(tok), `LiveTelemetryTrendCharts.jsx missing ${tok}`);
  }
});

test('HUD Telemetry Grid Lines: smooth staggered opacity pulse with reduced-motion/lite/fullscreen/sleep gates', () => {
  const htmlSrc = fs.readFileSync(path.join(ROOT, 'electron', 'overlay.html'), 'utf8');
  assert.match(htmlSrc, /@keyframes\s+hudGridPulse/);
  assert.match(htmlSrc, /\.hud-graph-grid\s*\{[\s\S]*?animation:\s*hudGridPulse\s+3\.2s\s+ease-in-out\s+infinite/);
  assert.match(htmlSrc, /\.hud-graph-grid:nth-of-type\(2\)\s*\{\s*animation-delay:\s*0\.45s;/);
  assert.match(htmlSrc, /\.hud-graph-grid:nth-of-type\(3\)\s*\{\s*animation-delay:\s*0\.9s;/);
  assert.match(htmlSrc, /data-visual-mode="lite"\]\s+\.hud-graph-grid[\s\S]*?data-visual-mode="reduced_motion"\]\s+\.hud-graph-grid[\s\S]*?data-fullscreen="true"\]\s+\.hud-graph-grid\s*\{[\s\S]*?animation:\s*none\s*!important;[\s\S]*?opacity:\s*1\s*!important;/);

  const cssSrc = fs.readFileSync(path.join(ROOT, 'src', 'index.css'), 'utf8');
  assert.match(cssSrc, /@keyframes\s+snGridLinePulse/);
  assert.match(cssSrc, /\.sn-grid-line-pulse--1\s*\{\s*--sn-grid-delay:\s*0s;/);
  assert.match(cssSrc, /\.sn-grid-line-pulse--2\s*\{\s*--sn-grid-delay:\s*0\.45s;/);
  assert.match(cssSrc, /\.sn-grid-line-pulse--3\s*\{\s*--sn-grid-delay:\s*0\.9s;/);
  assert.match(cssSrc, /:root:not\(\[data-visual-mode="lite"\]\):not\(\[data-visual-mode="reduced_motion"\]\):not\(\[data-visual-sleep="true"\]\)\s+\.sn-grid-line-pulse\s*\{[\s\S]*?animation:\s*snGridLinePulse\s+3\.2s\s+ease-in-out\s+var\(--sn-grid-delay,\s*0s\)\s+infinite;/);
  assert.match(cssSrc, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.sn-grid-line-pulse\s*\{\s*animation:\s*none\s*!important;\s*opacity:\s*1\s*!important;/);
  assert.match(cssSrc, /:root\[data-visual-sleep="true"\]\s*:is\([^)]*\.sn-grid-line-pulse/);

  const trendsSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'gaming', 'LiveTelemetryTrendCharts.jsx'), 'utf8');
  for (const cls of ['sn-grid-line-pulse--1', 'sn-grid-line-pulse--2', 'sn-grid-line-pulse--3']) {
    assert.match(trendsSrc, new RegExp(`<line\\b[^>]*className="sn-grid-line-pulse ${cls}"[^>]*data-grid-line="true"[^>]*/>`), `LiveTelemetryTrendCharts.jsx missing ${cls} on data-grid-line`);
  }
});
