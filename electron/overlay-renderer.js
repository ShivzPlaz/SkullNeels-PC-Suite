(function () {
  var MAX_SAMPLES = 40;
  var MAX_60S_WINDOW_MS = 60000;
  var FG_MULT_CANDIDATES = [2, 3, 4, 5, 6];
  var _ftSamples = [];
  var _ftTimedSamples = [];
  var _mode = 'compact';
  var _scale = 1.0;

  // Lightweight caches to minimize DOM lookups, layout thrash, and style recalcs
  var _elCache = Object.create(null);
  var _prevText = Object.create(null);
  var _prevColor = Object.create(null);
  var _prevHidden = Object.create(null);
  var _snPrevTuneVals = { plan: '', pri: '', ultra: '' };
  var _snTuneTimers = Object.create(null);
  var _prevBarW = Object.create(null);
  var _prevBarBg = Object.create(null);
  var _prevAttr = Object.create(null);
  var _lastFgKey = '';
  var _lastLayoutKey = '';
  var _lastOpacity = '';
  var _lastRail = '';
  var _lastScale = '';
  var _lastCorner = '';
  var _lastBlurAttr = '';
  var _lastVisualModeAttr = '';
  var _lastFullscreenAttr = '';
  var _lastAdvTone = '';
  var _lastHotkey = undefined;
  var _lastGameName = null;
  var _impGraphVer = -1;
  var _detGraphVer = -1;
  var _graphVer = 0;
  var _lastImpStroke = '';
  var _lastDetStroke = '';
  var _lastFgAttr = '';
  var _lastFgStrength = '';
  var _lastFgDuration = '';
  var _customCurveColor = '';
  var _lastPulseColor = '';
  var _lastGridRgba = '';
  var PATH_POINTS = 28;
  var _pathAnimRaf = 0;
  var _pathAnimLastTs = 0;
  var _impAnim = { cur: null, target: null, ceiling: null, targetCeiling: null, w: 274, h: 26, stroke: '#22d3ee', glow: 'rgba(34,211,238,0.40)', fill: 'rgba(34,211,238,0.28)', showDot: false, lastX: 268 };
  var _detAnim = { cur: null, target: null, ceiling: null, targetCeiling: null, w: 250, h: 54, stroke: '#22d3ee', glow: 'rgba(34,211,238,0.40)', fill: 'rgba(34,211,238,0.28)', showDot: false, lastX: 244 };

  function $(id) {
    var el = _elCache[id];
    if (el !== undefined) return el;
    el = document.getElementById(id) || null;
    _elCache[id] = el;
    return el;
  }

  function setText(id, text) {
    var s = String(text);
    if (_prevText[id] === s) return;
    var el = $(id);
    if (!el) return;
    _prevText[id] = s;
    if (el.textContent !== s) el.textContent = s;
  }

  function setColor(id, color) {
    if (!color || _prevColor[id] === color) return;
    var el = $(id);
    if (!el) return;
    _prevColor[id] = color;
    if (el.style.color !== color) el.style.color = color;
  }

  function setHidden(id, hidden) {
    var h = Boolean(hidden);
    if (_prevHidden[id] === h) return;
    var el = $(id);
    if (!el) return;
    _prevHidden[id] = h;
    if (h) el.classList.add('is-hidden');
    else el.classList.remove('is-hidden');
  }

  function setAttr(el, key, attr, value) {
    var cacheKey = key + ':' + attr;
    if (_prevAttr[cacheKey] === value) return;
    _prevAttr[cacheKey] = value;
    el.setAttribute(attr, value);
  }

  function loadColor(pct) {
    var n = Number(pct);
    if (!Number.isFinite(n) || n < 0) return '#e2e8f0';
    if (n >= 85) return '#f87171';
    if (n >= 70) return '#fb923c';
    if (n >= 50) return '#facc15';
    return '#34d399';
  }

  function fpsColor(fps) {
    var n = Number(fps);
    if (!Number.isFinite(n) || n <= 0) return '#f1f5f9';
    if (n < 30) return '#f87171';
    if (n < 60) return '#facc15';
    if (n >= 120) return '#34d399';
    return '#ffffff';
  }

  function ftColor(ms) {
    var n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return '#f1f5f9';
    if (n > 33.4) return '#f87171';
    if (n > 16.8) return '#fb923c';
    if (n <= 8.5) return '#34d399';
    return '#22d3ee';
  }

  function tempColor(t) {
    var n = Number(t);
    if (!Number.isFinite(n) || n <= 0) return '#f1f5f9';
    if (n >= 85) return '#f87171';
    if (n >= 75) return '#fb923c';
    if (n >= 65) return '#facc15';
    return '#34d399';
  }

  function pingColor(ms) {
    var n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return '#f1f5f9';
    if (n >= 80) return '#f87171';
    if (n >= 40) return '#facc15';
    return '#34d399';
  }

  function railColorForHealth(advTone, ftVal) {
    if (advTone === 'danger' || (ftVal !== null && ftVal > 33.4)) return '#f87171';
    if (advTone === 'amber' || (ftVal !== null && ftVal > 16.8)) return '#fb923c';
    if (advTone === 'good') return '#34d399';
    return '#22d3ee';
  }

  function safeHex(val) {
    if (typeof val !== 'string') return '';
    var t = val.trim().toLowerCase();
    return /^#[0-9a-f]{6}$/.test(t) ? t : '';
  }

  function hexToRgba(hex, alpha) {
    var clean = safeHex(hex);
    if (!clean) return '';
    var r = parseInt(clean.slice(1, 3), 16);
    var g = parseInt(clean.slice(3, 5), 16);
    var b = parseInt(clean.slice(5, 7), 16);
    var a = Math.max(0, Math.min(1, Number.isFinite(Number(alpha)) ? Number(alpha) : 1));
    return 'rgba(' + r + ',' + g + ',' + b + ',' + (Math.round(a * 100) / 100) + ')';
  }

  function applyGraphTheme(root, theme) {
    if (!theme || typeof theme !== 'object') return;
    _customCurveColor = safeHex(theme.curveColor);
    var pulseHex = safeHex(theme.pulseColor) || '#fde047';
    if (pulseHex !== _lastPulseColor) {
      _lastPulseColor = pulseHex;
      if (root && root.style && typeof root.style.setProperty === 'function') {
        root.style.setProperty('--hud-fg-pulse-color', pulseHex);
      }
      var stopIds = ['impScanStop0', 'impScanStop1', 'impScanStop2', 'detScanStop0', 'detScanStop1', 'detScanStop2'];
      for (var s = 0; s < stopIds.length; s++) {
        var el = $(stopIds[s]);
        if (el) setAttr(el, stopIds[s], 'stop-color', pulseHex);
      }
      var impPulse = $('impFgPulsePath');
      if (impPulse) setAttr(impPulse, 'impFgPulsePath', 'stroke', pulseHex);
      var detPulse = $('detFgPulsePath');
      if (detPulse) setAttr(detPulse, 'detFgPulsePath', 'stroke', pulseHex);
    }
    var gridHex = safeHex(theme.gridColor) || '#ffffff';
    var rawOp = Number(theme.gridOpacity);
    var gridOp = Number.isFinite(rawOp) ? Math.max(0.04, Math.min(0.65, rawOp)) : 0.12;
    var gridRgba = hexToRgba(gridHex, gridOp);
    if (gridRgba && gridRgba !== _lastGridRgba) {
      _lastGridRgba = gridRgba;
      if (root && root.style && typeof root.style.setProperty === 'function') {
        root.style.setProperty('--hud-grid-color', gridRgba);
      }
    }
  }

  function graphColors(ftVal) {
    if (_customCurveColor) {
      return {
        stroke: _customCurveColor,
        glow: hexToRgba(_customCurveColor, 0.40),
        fill: hexToRgba(_customCurveColor, 0.28)
      };
    }
    if (ftVal !== null && ftVal > 33.4) return { stroke: '#f87171', glow: 'rgba(248,113,113,0.40)', fill: 'rgba(248,113,113,0.30)' };
    if (ftVal !== null && ftVal > 16.8) return { stroke: '#fb923c', glow: 'rgba(251,146,60,0.42)', fill: 'rgba(251,146,60,0.30)' };
    if (ftVal !== null && ftVal <= 8.5) return { stroke: '#34d399', glow: 'rgba(52,211,153,0.40)', fill: 'rgba(52,211,153,0.28)' };
    return { stroke: '#22d3ee', glow: 'rgba(34,211,238,0.40)', fill: 'rgba(34,211,238,0.28)' };
  }

  function setBar(id, pct, colorOverride) {
    var safe = pct > 0 ? (pct >= 100 ? 1 : pct / 100) : 0;
    var tStr = 'scaleX(' + safe.toFixed(3) + ')';
    var tChanged = _prevBarW[id] !== tStr;
    var cChanged = Boolean(colorOverride && _prevBarBg[id] !== colorOverride);
    if (!tChanged && !cChanged) return;
    var el = $(id);
    if (!el) return;
    if (tChanged) {
      _prevBarW[id] = tStr;
      el.style.transform = tStr;
    }
    if (cChanged) {
      _prevBarBg[id] = colorOverride;
      el.style.background = colorOverride;
      el.style.boxShadow = safe > 0.01 ? ('0 0 8px ' + colorOverride + '66') : 'none';
    } else if (tChanged) {
      el.style.boxShadow = (safe > 0.01 && _prevBarBg[id]) ? ('0 0 8px ' + _prevBarBg[id] + '66') : 'none';
    }
  }

  function buildAreaGraph(samples, w, h) {
    var len = samples.length;
    if (len < 2) {
      var yBase = h - 4;
      var flatLine = '0,' + yBase + ' ' + w + ',' + yBase;
      return {
        line: flatLine,
        area: '0,' + h + ' ' + flatLine + ' ' + w + ',' + h,
        yMax: 33,
        yMid: 17,
        lastX: w,
        lastY: yBase
      };
    }
    var ceiling = computeSampleCeiling(samples);
    var invCeil = 1 / ceiling;
    var usableH = h - 6;
    var usableW = Math.max(10, w - 6);
    var yBottom = h - 3;
    var step = usableW / (len - 1);
    var lineStr = '';
    var lastX = usableW;
    var lastY = yBottom;
    for (var j = 0; j < len; j++) {
      var x = Math.round(j * step * 10) / 10;
      var norm = samples[j] * invCeil;
      if (norm < 0) norm = 0;
      else if (norm > 1) norm = 1;
      var y = Math.round((yBottom - norm * usableH) * 10) / 10;
      if (j > 0) lineStr += ' ';
      lineStr += x + ',' + y;
      lastX = x;
      lastY = y;
    }
    return {
      line: lineStr,
      area: '0,' + h + ' ' + lineStr + ' ' + lastX + ',' + h,
      yMax: ceiling,
      yMid: Math.round(ceiling / 2),
      lastX: lastX,
      lastY: lastY
    };
  }

  function computeSampleCeiling(samples) {
    if (!Array.isArray(samples) || samples.length === 0) return 16;
    var sorted = samples.slice().sort(function (a, b) { return a - b; });
    var p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
    var p95Val = Math.max(16.6, sorted[p95Idx] || 16.6);
    return Math.max(16, Math.ceil(p95Val * 1.25));
  }

  function countFrameSpikes(timedSamples) {
    if (!Array.isArray(timedSamples) || timedSamples.length < 4) return 0;
    var vals = [];
    for (var i = 0; i < timedSamples.length; i++) {
      var v = timedSamples[i] && timedSamples[i].ms;
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) vals.push(v);
    }
    if (vals.length < 4) return 0;
    vals.sort(function (a, b) { return a - b; });
    var median = vals[Math.floor(vals.length / 2)] || 16.6;
    var threshold = Math.max(28, median * 1.75);
    var count = 0;
    for (var j = 0; j < vals.length; j++) {
      if (vals[j] > threshold) count++;
    }
    return count;
  }

  function resolveFgFlowMeta(badge) {
    var m = /([2-6])\s*x/i.exec(String(badge || ''));
    var mult = m ? Number(m[1]) : 2;
    var clamped = Math.max(2, Math.min(6, mult));
    var dur = (1.7 - ((clamped - 2) / 4) * 0.85).toFixed(2) + 's';
    return { strength: clamped + 'x', duration: dur };
  }

  function resampleTargetY(samples, h, count, ceilingOverride) {
    var yBottom = h - 3;
    var yBase = h - 4;
    var usableH = h - 6;
    var len = samples.length;
    var out = new Array(count);
    if (len < 2) {
      for (var k = 0; k < count; k++) out[k] = yBase;
      return out;
    }
    var ceiling = (typeof ceilingOverride === 'number' && ceilingOverride > 0)
      ? ceilingOverride
      : computeSampleCeiling(samples);
    var invCeil = 1 / ceiling;
    for (var j = 0; j < count; j++) {
      var t = (j / (count - 1)) * (len - 1);
      var idx0 = Math.floor(t);
      var idx1 = Math.min(len - 1, idx0 + 1);
      var frac = t - idx0;
      var val = samples[idx0] + (samples[idx1] - samples[idx0]) * frac;
      var norm = val * invCeil;
      if (norm < 0) norm = 0;
      else if (norm > 1) norm = 1;
      out[j] = yBottom - norm * usableH;
    }
    return out;
  }

  function buildSmoothPathFromY(ys, w, h) {
    var n = ys.length;
    var usableW = Math.max(10, w - 6);
    var yTop = 3;
    var yBottom = h - 3;
    if (n < 2) {
      var yb = h - 4;
      var flatD = 'M0,' + yb + ' L' + usableW + ',' + yb;
      return {
        line: flatD,
        area: flatD + ' L' + usableW + ',' + h + ' L0,' + h + ' Z',
        lastX: usableW,
        lastY: yb
      };
    }
    var step = usableW / (n - 1);
    var xs = new Array(n);
    for (var i = 0; i < n; i++) xs[i] = i * step;
    var d = 'M' + xs[0].toFixed(1) + ',' + ys[0].toFixed(1);
    for (var j = 0; j < n - 1; j++) {
      var p0y = j > 0 ? ys[j - 1] : ys[j];
      var p1x = xs[j];
      var p1y = ys[j];
      var p2x = xs[j + 1];
      var p2y = ys[j + 1];
      var p3y = j + 2 < n ? ys[j + 2] : ys[j + 1];
      var c1x = p1x + step / 3;
      var c2x = p2x - step / 3;
      var c1y = p1y + (p2y - p0y) / 6;
      var c2y = p2y - (p3y - p1y) / 6;
      if (c1y < yTop) c1y = yTop;
      else if (c1y > yBottom) c1y = yBottom;
      if (c2y < yTop) c2y = yTop;
      else if (c2y > yBottom) c2y = yBottom;
      d += ' C' + c1x.toFixed(1) + ',' + c1y.toFixed(1) + ' ' + c2x.toFixed(1) + ',' + c2y.toFixed(1) + ' ' + p2x.toFixed(1) + ',' + p2y.toFixed(1);
    }
    var lastX = Math.round(xs[n - 1] * 10) / 10;
    var lastY = Math.round(ys[n - 1] * 10) / 10;
    return {
      line: d,
      area: d + ' L' + lastX + ',' + h + ' L0,' + h + ' Z',
      lastX: lastX,
      lastY: lastY
    };
  }

  function canAnimatePaths() {
    if (_lastVisualModeAttr === 'lite' || _lastVisualModeAttr === 'reduced_motion' || _lastFullscreenAttr === 'true') {
      return false;
    }
    return typeof requestAnimationFrame === 'function';
  }

  function applySmoothPathsToDom(prefix, animState) {
    var svg = $(prefix + 'SparkSvg');
    var linePath = $(prefix + 'SparkPath');
    var glowPath = $(prefix + 'SparkGlowPath');
    var areaPath = $(prefix + 'SparkAreaPath');
    var fgPulsePath = $(prefix + 'FgPulsePath');
    var gradTop = $(prefix + 'GradTop');
    var beacon = $(prefix + 'SparkBeacon');
    var dot = $(prefix + 'SparkDot');
    if (!linePath && !glowPath && !areaPath) return;
    if (svg) setAttr(svg, prefix + 'SparkSvg', 'data-smooth', 'on');
    var built = buildSmoothPathFromY(animState.cur || animState.target, animState.w, animState.h);
    if (glowPath) {
      setAttr(glowPath, prefix + 'SparkGlowPath', 'd', built.line);
      setAttr(glowPath, prefix + 'SparkGlowPath', 'stroke', animState.glow);
    }
    if (linePath) {
      setAttr(linePath, prefix + 'SparkPath', 'd', built.line);
      setAttr(linePath, prefix + 'SparkPath', 'stroke', animState.stroke);
    }
    if (areaPath) {
      setAttr(areaPath, prefix + 'SparkAreaPath', 'd', built.area);
      setAttr(areaPath, prefix + 'SparkAreaPath', 'fill', gradTop ? ('url(#' + prefix + 'AreaGrad)') : animState.fill);
    }
    if (fgPulsePath) {
      setAttr(fgPulsePath, prefix + 'FgPulsePath', 'd', built.line);
    }
    if (animState.showDot && beacon) {
      setAttr(beacon, prefix + 'SparkBeacon', 'cx', built.lastX);
      setAttr(beacon, prefix + 'SparkBeacon', 'cy', built.lastY);
      setAttr(beacon, prefix + 'SparkBeacon', 'fill', animState.glow);
    }
    if (animState.showDot && dot) {
      setAttr(dot, prefix + 'SparkDot', 'cx', built.lastX);
      setAttr(dot, prefix + 'SparkDot', 'cy', built.lastY);
      setAttr(dot, prefix + 'SparkDot', 'stroke', animState.stroke);
    }
  }

  function stopPathAnimation() {
    if (_pathAnimRaf && _pathAnimRaf !== -1 && typeof cancelAnimationFrame === 'function') {
      try { cancelAnimationFrame(_pathAnimRaf); } catch (_e) {}
    }
    _pathAnimRaf = 0;
    _pathAnimLastTs = 0;
  }

  function stepPathAnimState(state, factor) {
    var moving = false;
    if (!state.cur || !state.target || state.cur.length !== state.target.length) {
      state.cur = state.target ? state.target.slice() : null;
    } else {
      for (var i = 0; i < state.target.length; i++) {
        var diff = state.target[i] - state.cur[i];
        if (Math.abs(diff) > 0.14) {
          state.cur[i] += diff * factor;
          moving = true;
        } else {
          state.cur[i] = state.target[i];
        }
      }
    }
    if (typeof state.targetCeiling === 'number' && Number.isFinite(state.targetCeiling)) {
      if (typeof state.ceiling !== 'number' || !Number.isFinite(state.ceiling)) {
        state.ceiling = state.targetCeiling;
      } else {
        var cDiff = state.targetCeiling - state.ceiling;
        if (Math.abs(cDiff) > 0.25) {
          state.ceiling += cDiff * factor;
          moving = true;
        } else {
          state.ceiling = state.targetCeiling;
        }
      }
    }
    return moving;
  }

  function tickPathAnimation(ts) {
    _pathAnimRaf = 0;
    var now = (typeof ts === 'number' && Number.isFinite(ts))
      ? ts
      : (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
    var dt = _pathAnimLastTs > 0 ? Math.min(80, Math.max(8, now - _pathAnimLastTs)) : 16;
    _pathAnimLastTs = now;
    var factor = 1 - Math.exp(-dt / 85);
    var activeMoving = false;
    if (_mode === 'important' && _impAnim.target) {
      activeMoving = stepPathAnimState(_impAnim, factor);
      applySmoothPathsToDom('imp', _impAnim);
    } else if (_mode === 'detailed' && _detAnim.target) {
      activeMoving = stepPathAnimState(_detAnim, factor);
      applySmoothPathsToDom('det', _detAnim);
      if (typeof _detAnim.ceiling === 'number' && Number.isFinite(_detAnim.ceiling)) {
        var yMaxDisp = Math.max(16, Math.round(_detAnim.ceiling));
        setText('dYMax', yMaxDisp);
        setText('dYMid', Math.round(yMaxDisp / 2));
      }
    } else {
      // Never continue animating hidden sparklines when switched to compact mode
      activeMoving = false;
    }
    if (activeMoving && canAnimatePaths()) {
      _pathAnimRaf = -1;
      var nextRaf = requestAnimationFrame(tickPathAnimation);
      if (_pathAnimRaf === -1) _pathAnimRaf = nextRaf;
    } else {
      _pathAnimLastTs = 0;
    }
  }

  function updateSmoothGraph(prefix, animState, samples, w, h, gColors, showDot, snapImmediate) {
    animState.w = w;
    animState.h = h;
    animState.stroke = gColors.stroke;
    animState.glow = gColors.glow;
    animState.fill = gColors.fill;
    animState.showDot = showDot;
    var targetCeiling = samples.length >= 2 ? computeSampleCeiling(samples) : 16;
    animState.targetCeiling = targetCeiling;
    var targetY = resampleTargetY(samples, h, PATH_POINTS, targetCeiling);
    animState.target = targetY;
    var shouldSnap = snapImmediate || !animState.cur || animState.cur.length !== targetY.length || !canAnimatePaths();
    if (shouldSnap) {
      animState.cur = targetY.slice();
      animState.ceiling = targetCeiling;
      applySmoothPathsToDom(prefix, animState);
      return;
    }
    if (typeof animState.ceiling !== 'number' || !Number.isFinite(animState.ceiling)) {
      animState.ceiling = targetCeiling;
    }
    applySmoothPathsToDom(prefix, animState);
    if (!_pathAnimRaf && typeof requestAnimationFrame === 'function') {
      _pathAnimRaf = -1;
      var rafId = requestAnimationFrame(tickPathAnimation);
      if (_pathAnimRaf === -1) _pathAnimRaf = rafId;
    }
  }

  function plainPowerPlan(v) {
    var s = String(v || '').trim();
    if (!s || /^unchanged$/i.test(s)) return '--';
    if (/ultimate[_\s-]*perf|e9a42b02-d5df-448d-aa00-03f14749eb61/i.test(s)) return 'Ultimate Performance';
    if (/high[_\s-]*perf|scheme_min|8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c/i.test(s)) return 'High Performance';
    if (/power[_\s-]*saver|scheme_max|a1841308-3541-4fab-bc81-f71556f20b4a/i.test(s)) return 'Power Saver';
    if (/balanced|scheme_balanced|381b4222-f694-41f0-9685-ff5bb260df2e/i.test(s)) return 'Balanced';
    var stripped = s
      .replace(/\s*\([0-9a-fA-F-]{36}\)\s*/g, '')
      .replace(/\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!stripped || /^0x[0-9a-f]+$/i.test(stripped) || /^power\s*scheme$/i.test(stripped)) return 'Custom';
    return stripped;
  }

  function plainPriority(v) {
    if (v === null || v === undefined || v === '') return '--';
    var s = String(v).trim();
    if (!s || /^unchanged$/i.test(s)) return '--';
    var cleaned = s.replace(/^win32priorityseparation\s*=\s*/i, '').replace(/\s*\([^)]*\)\s*/g, ' ').trim();
    if (/^0x26$/i.test(cleaned) || cleaned === '38' || /high[_\s-]*foreground/i.test(cleaned)) return 'High Foreground';
    if (/^0x28$/i.test(cleaned) || cleaned === '40') return 'High (Fixed)';
    if (/^0x24$/i.test(cleaned) || cleaned === '36') return 'High (Variable)';
    if (/^0x18$/i.test(cleaned) || cleaned === '24') return 'Long Fixed';
    if (/^0x1a$/i.test(cleaned) || cleaned === '26') return 'Background Favored';
    if (/^0x0?2$/i.test(cleaned) || cleaned === '2' || cleaned === '0' || /^balanced$/i.test(cleaned) || /^normal$/i.test(cleaned) || /^default$/i.test(cleaned)) return 'Balanced';
    if (/high/i.test(cleaned)) return 'High';
    if (/normal|default|standard/i.test(cleaned)) return 'Balanced';
    if (/^0x[0-9a-f]+$/i.test(cleaned) || /^\d+$/.test(cleaned)) return 'Custom';
    return cleaned.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Custom';
  }

  function syncAllFgBadges(isFgActive, badgeText, tooltip) {
    var key = isFgActive ? (badgeText + '|' + tooltip) : '0';
    if (key === _lastFgKey) return;
    _lastFgKey = key;
    var ids = ['cFgBadge', 'iFgBadge', 'dFgBadge'];
    for (var i = 0; i < ids.length; i++) {
      var el = $(ids[i]);
      if (!el) continue;
      if (isFgActive) {
        if (_prevHidden[ids[i]] !== false) {
          _prevHidden[ids[i]] = false;
          el.classList.remove('is-hidden');
        }
        if (el.textContent !== badgeText) el.textContent = badgeText;
        if (el.title !== tooltip) el.title = tooltip;
      } else {
        if (_prevHidden[ids[i]] !== true) {
          _prevHidden[ids[i]] = true;
          el.classList.add('is-hidden');
        }
      }
    }
  }

  function applyMode(mode) {
    var valid = (mode === 'off' || mode === 'compact' || mode === 'important' || mode === 'detailed')
      ? mode
      : 'compact';
    if (_mode === valid) return false;
    _mode = valid;
    var root = $('deckRoot');
    if (root) root.dataset.mode = valid;
    return true;
  }

  function applyScale(scale) {
    var s = Number(scale);
    if (!Number.isFinite(s)) return false;
    var clamped = Math.max(0.75, Math.min(1.5, Math.round(s * 100) / 100));
    var sStr = String(clamped);
    if (_lastScale === sStr) return false;
    _scale = clamped;
    _lastScale = sStr;
    var root = $('deckRoot');
    if (root) root.style.zoom = sStr;
    return true;
  }

  function resolveFgFast(hasFps, fpsVal, fgInfo, stats) {
    if (!hasFps) return { active: false, rendered: null, badge: '', tooltip: '' };
    // Fast path: reuse precomputed payload.frameGen without looping candidates
    if (fgInfo && typeof fgInfo === 'object' && typeof fgInfo.isFrameGenActive === 'boolean') {
      var preRend = Number(fgInfo.renderedFps);
      var rendVal = (preRend > 0 && Number.isFinite(preRend)) ? Math.round(preRend) : fpsVal;
      if (!fgInfo.isFrameGenActive) {
        return { active: false, rendered: rendVal, badge: '', tooltip: '' };
      }
      var preBadge = fgInfo.badgeText;
      var preRatio = Number(fgInfo.ratio);
      if (!preBadge) {
        var multVal = Number(fgInfo.multiplier);
        if (multVal >= 2 && Number.isFinite(multVal)) {
          preBadge = 'FG ' + Math.round(multVal) + 'x';
        } else if (rendVal > 0) {
          var rr = fpsVal / rendVal;
          var bestM = null;
          var bestErr = Infinity;
          for (var c = 0; c < FG_MULT_CANDIDATES.length; c++) {
            var n = FG_MULT_CANDIDATES[c];
            var rel = Math.abs(rr - n) / n;
            if (rel <= 0.12 && rel < bestErr) {
              bestM = n;
              bestErr = rel;
            }
          }
          preBadge = bestM !== null ? ('FG ' + bestM + 'x') : 'FG';
          if (!(preRatio > 0)) preRatio = Math.round(rr * 100) / 100;
        } else {
          preBadge = 'FG';
        }
      }
      var ratioStr = (preRatio > 0 && Number.isFinite(preRatio))
        ? preRatio.toFixed(2)
        : (rendVal > 0 ? (fpsVal / rendVal).toFixed(2) : '');
      return {
        active: true,
        rendered: rendVal,
        badge: preBadge,
        tooltip: 'Displayed ' + fpsVal + ' / Rendered ' + rendVal + ' FPS' + (ratioStr ? (' (~' + ratioStr + 'x)') : '')
      };
    }

    var statsObj = (stats && typeof stats === 'object') ? stats : {};
    // Fallback path when payload.frameGen is absent
    var rawR = Number(statsObj.renderedFps);
    var fbRend = (rawR > 0 && Number.isFinite(rawR)) ? Math.round(rawR) : fpsVal;
    var rawRatio = fbRend > 0 ? fpsVal / fbRend : 1;
    var active = Boolean(statsObj.frameGenActive === true || (fbRend > 0 && rawRatio >= 1.30 && (fpsVal - fbRend) >= 8));
    if (!active) return { active: false, rendered: fbRend, badge: '', tooltip: '' };
    var mult = null;
    if (fbRend > 0 && rawRatio >= 1.30) {
      var minErr = Infinity;
      for (var i = 0; i < FG_MULT_CANDIDATES.length; i++) {
        var cand = FG_MULT_CANDIDATES[i];
        var err = Math.abs(rawRatio - cand) / cand;
        if (err <= 0.12 && err < minErr) {
          mult = cand;
          minErr = err;
        }
      }
    }
    var badge = mult !== null ? ('FG ' + mult + 'x') : 'FG';
    return {
      active: true,
      rendered: fbRend,
      badge: badge,
      tooltip: 'Displayed ' + fpsVal + ' / Rendered ' + fbRend + ' FPS (~' + rawRatio.toFixed(2) + 'x)'
    };
  }

  function resetGraphSamples() {
    stopPathAnimation();
    _impAnim.cur = null;
    _impAnim.target = null;
    _impAnim.ceiling = null;
    _impAnim.targetCeiling = null;
    _detAnim.cur = null;
    _detAnim.target = null;
    _detAnim.ceiling = null;
    _detAnim.targetCeiling = null;
    if (_ftSamples.length > 0) {
      _ftSamples.length = 0;
      _graphVer++;
    }
    if (_ftTimedSamples.length > 0) {
      _ftTimedSamples.length = 0;
    }
  }

  function updatePayload(payload) {
    if (!payload || typeof payload !== 'object') return;
    var modeChanged = payload.mode ? applyMode(payload.mode) : false;
    var scaleChanged = (payload.scale !== undefined && payload.scale !== null) ? applyScale(payload.scale) : false;
    if (typeof payload.corner === 'string' && payload.corner && payload.corner !== _lastCorner) {
      _lastCorner = payload.corner;
      if (document.body && document.body.dataset) {
        document.body.dataset.corner = payload.corner;
      }
    }
    var root = $('deckRoot');
    if (payload.graphTheme && typeof payload.graphTheme === 'object') {
      applyGraphTheme(root, payload.graphTheme);
    }
    if (root) {
      var visualModeAttr = (typeof payload.visualMode === 'string' && payload.visualMode) ? payload.visualMode : 'full_3d';
      if (visualModeAttr !== _lastVisualModeAttr) {
        _lastVisualModeAttr = visualModeAttr;
        if (root.dataset) root.dataset.visualMode = visualModeAttr;
      }
      var fsAttr = payload.isFullscreen === true ? 'true' : 'false';
      if (fsAttr !== _lastFullscreenAttr) {
        _lastFullscreenAttr = fsAttr;
        if (root.dataset) root.dataset.fullscreen = fsAttr;
      }
      var blurDisabled = payload.disableBlur === true || visualModeAttr === 'lite' || visualModeAttr === 'reduced_motion' || payload.isFullscreen === true;
      var blurAttr = blurDisabled ? 'off' : 'on';
      if (blurAttr !== _lastBlurAttr) {
        _lastBlurAttr = blurAttr;
        if (root.dataset) root.dataset.blur = blurAttr;
      }
      if (!canAnimatePaths()) {
        stopPathAnimation();
      }
    }
    if (payload.opacity !== undefined && payload.opacity !== null && root) {
      var parsedOpacity = Number(payload.opacity);
      var clampedOpacity = Number.isFinite(parsedOpacity) ? Math.max(0, Math.min(1, parsedOpacity)) : 1;
      var opStr = String(clampedOpacity);
      if (opStr !== _lastOpacity) {
        _lastOpacity = opStr;
        // Text, numbers, icons & bars stay 100% opaque always — opacity controls glass BG only
        root.style.opacity = '1';
        if (root.style.setProperty) {
          var bgAlpha = clampedOpacity <= 0 ? '0.00' : Math.min(0.96, 0.50 + clampedOpacity * 0.46).toFixed(2);
          var bgAlphaAlt = clampedOpacity <= 0 ? '0.00' : Math.min(0.92, 0.44 + clampedOpacity * 0.48).toFixed(2);
          var borderAlpha = (clampedOpacity <= 0 ? 0 : Math.max(0.24, Math.min(0.42, 0.16 + clampedOpacity * 0.24))).toFixed(2);
          root.style.setProperty('--hud-bg-alpha', bgAlpha);
          root.style.setProperty('--hud-bg-alpha-alt', bgAlphaAlt);
          root.style.setProperty('--hud-border-alpha', borderAlpha);
        }
      }
    }
    if (payload.hotkey !== undefined && payload.hotkey !== _lastHotkey) {
      _lastHotkey = payload.hotkey;
      setText('dHotkeyHint', payload.hotkey ? ('Cycle: ' + payload.hotkey) : 'Hotkey disabled');
    }

    var stats = (payload.stats && typeof payload.stats === 'object') ? payload.stats : {};
    var activeGame = typeof payload.activeGameName === 'string' ? payload.activeGameName.trim() : '';
    var hasGame = activeGame.length > 0;
    if (activeGame !== _lastGameName) {
      var prevGame = _lastGameName;
      _lastGameName = activeGame;
      if (prevGame && activeGame && prevGame !== activeGame) {
        resetGraphSamples();
      }
      setText('cGameName', activeGame);
      setHidden('cGameSep', !hasGame);
      setText('iGameName', activeGame);
      setText('dGameName', activeGame);
    }

    var rawFps = Number(stats.fps);
    var hasFps = rawFps > 0 && Number.isFinite(rawFps);
    var fpsVal = hasFps ? Math.round(rawFps) : null;
    var fg = resolveFgFast(hasFps, fpsVal, payload.frameGen, stats);
    syncAllFgBadges(fg.active, fg.badge, fg.tooltip);
    var fgAttr = fg.active ? 'active' : 'off';
    if (root && fgAttr !== _lastFgAttr) {
      _lastFgAttr = fgAttr;
      if (root.dataset) root.dataset.fg = fgAttr;
    }
    if (root) {
      if (fg.active) {
        var fgFlow = resolveFgFlowMeta(fg.badge);
        if (fgFlow.strength !== _lastFgStrength) {
          _lastFgStrength = fgFlow.strength;
          if (root.dataset) root.dataset.fgStrength = fgFlow.strength;
        }
        if (fgFlow.duration !== _lastFgDuration) {
          _lastFgDuration = fgFlow.duration;
          if (root.style && typeof root.style.setProperty === 'function') {
            root.style.setProperty('--fg-flow-duration', fgFlow.duration);
          }
        }
      } else {
        if (_lastFgStrength !== '') {
          _lastFgStrength = '';
          if (root.dataset) root.dataset.fgStrength = '1x';
        }
        if (_lastFgDuration !== '') {
          _lastFgDuration = '';
          if (root.style && typeof root.style.setProperty === 'function') {
            root.style.setProperty('--fg-flow-duration', '1.70s');
          }
        }
      }
    }

    var rawFt = Number(stats.avgFrameTimeMs);
    var baseFt = hasFps
      ? ((rawFt > 0 && Number.isFinite(rawFt)) ? rawFt : (1000 / Math.max(1, fpsVal)))
      : null;
    var ftVal = (hasFps && fg.active && fg.rendered > 0)
      ? Math.max(baseFt || 0, 1000 / fg.rendered)
      : baseFt;

    if (payload.clearHistory) {
      resetGraphSamples();
    }
    if (ftVal !== null) {
      var clampedFt = ftVal < 1 ? 1 : (ftVal > 200 ? 200 : ftVal);
      _ftSamples.push(clampedFt);
      if (_ftSamples.length > MAX_SAMPLES) _ftSamples.shift();
      var sampleTs = Date.now();
      _ftTimedSamples.push({ ts: sampleTs, ms: clampedFt });
      while (_ftTimedSamples.length > 0 && (sampleTs - _ftTimedSamples[0].ts) > MAX_60S_WINDOW_MS) {
        _ftTimedSamples.shift();
      }
      _graphVer++;
    }

    var cpuNum = Number(stats.cpuUsage);
    var cpu = (stats.cpuUsage !== null && stats.cpuUsage !== undefined && Number.isFinite(cpuNum)) ? Math.round(cpuNum) : null;
    var gpuNum = Number(stats.gpuUsage);
    var gpu = (stats.gpuUsage !== null && stats.gpuUsage !== undefined && Number.isFinite(gpuNum)) ? Math.round(gpuNum) : null;
    var pingRaw = Number(payload.gamePingMs);
    var pingVal = (payload.gamePingMs !== null && payload.gamePingMs !== undefined && pingRaw > 0 && Number.isFinite(pingRaw))
      ? Math.round(pingRaw)
      : null;
    var cpuTempRaw = Number(stats.cpuTemp);
    var cpuTempNum = (cpuTempRaw > 0 && Number.isFinite(cpuTempRaw)) ? Math.round(cpuTempRaw) : null;
    var gpuTempRaw = Number(stats.gpuTemp);
    var gpuTempNum = (gpuTempRaw > 0 && Number.isFinite(gpuTempRaw)) ? Math.round(gpuTempRaw) : null;

    var adv = payload.bottleneck || { headline: 'System telemetry ready', hint: 'Launch a game to capture live frame pacing', tone: 'neutral' };
    var railHex = railColorForHealth(adv.tone, ftVal);
    if (root && railHex !== _lastRail) {
      _lastRail = railHex;
      root.style.setProperty('--hud-rail', railHex);
    }

    var layoutKey = _mode + '|' + _lastScale + '|' + (hasGame ? 1 : 0) + '|' + (fg.active ? fg.badge : '') + '|' + (pingVal !== null ? 1 : 0) + '|' + (cpuTempNum !== null ? 1 : 0) + '|' + (gpuTempNum !== null ? 1 : 0);

    // 1) Compact view — ONLY update when active
    if (_mode === 'compact') {
      setText('cFps', fpsVal !== null ? fpsVal : '--');
      setColor('cFps', fpsColor(fpsVal));
      setText('cCpu', cpu !== null ? (cpu + '%') : '--%');
      setColor('cCpu', cpu !== null ? loadColor(cpu) : '#cbd5e1');
      setHidden('cCpuTemp', cpuTempNum === null);
      if (cpuTempNum !== null) {
        setText('cCpuTemp', cpuTempNum + '°C');
        setColor('cCpuTemp', tempColor(cpuTempNum));
      }
      setText('cGpu', gpu !== null ? (gpu + '%') : '--%');
      setColor('cGpu', gpu !== null ? loadColor(gpu) : '#cbd5e1');
      setHidden('cGpuTemp', gpuTempNum === null);
      if (gpuTempNum !== null) {
        setText('cGpuTemp', gpuTempNum + '°C');
        setColor('cGpuTemp', tempColor(gpuTempNum));
      }
      setHidden('cPingWrap', pingVal === null);
      if (pingVal !== null) {
        setText('cPing', pingVal + 'ms');
        setColor('cPing', pingColor(pingVal));
      }
      if (modeChanged || scaleChanged || layoutKey !== _lastLayoutKey) {
        _lastLayoutKey = layoutKey;
        scheduleMeasure(modeChanged || scaleChanged);
      }
      return;
    }

    var low1Raw = Number(stats.fps1Low);
    var low1 = (hasFps && low1Raw > 0 && Number.isFinite(low1Raw)) ? Math.round(low1Raw) : null;
    var ramRaw = Number(stats.ramUsage);
    var ramPct = (stats.ramUsage !== null && stats.ramUsage !== undefined && Number.isFinite(ramRaw)) ? Math.round(ramRaw) : null;
    var gColors = graphColors(ftVal);

    // 2) Important view — ONLY update when active
    if (_mode === 'important') {
      setText('iFps', fpsVal !== null ? fpsVal : '--');
      setColor('iFps', fpsColor(fpsVal));
      setHidden('iSrcTag', !hasFps);
      if (hasFps) setText('iSrcTag', 'LIVE');
      setText('iFt', ftVal !== null ? (ftVal.toFixed(1) + ' ms') : '-- ms');
      setColor('iFt', ftColor(ftVal));
      setText('i1Low', low1 !== null ? low1 : '--');
      setColor('i1Low', fpsColor(low1));
      setText('iGpu', gpu !== null ? (gpu + '%') : '--%');
      setText('iCpu', cpu !== null ? (cpu + '%') : '--%');
      setText('iRam', ramPct !== null ? (ramPct + '%') : '--%');
      setColor('iGpu', gpu !== null ? loadColor(gpu) : '#cbd5e1');
      setColor('iCpu', cpu !== null ? loadColor(cpu) : '#cbd5e1');
      setColor('iRam', ramPct !== null ? loadColor(ramPct) : '#cbd5e1');
      setBar('iGpuBar', gpu || 0, loadColor(gpu));
      setBar('iCpuBar', cpu || 0, loadColor(cpu));
      setBar('iRamBar', ramPct || 0, loadColor(ramPct));
      if (_impGraphVer !== _graphVer || _lastImpStroke !== gColors.stroke) {
        _impGraphVer = _graphVer;
        _lastImpStroke = gColors.stroke;
        var impGraph = buildAreaGraph(_ftSamples, 274, 26);
        var impLine = $('impSparkLine');
        var impGlow = $('impSparkGlow');
        var impArea = $('impSparkArea');
        var impGradTop = $('impGradTop');
        var impGradBot = $('impGradBot');
        var impBeacon = $('impSparkBeacon');
        var impDot = $('impSparkDot');
        if (impGradTop) setAttr(impGradTop, 'impGradTop', 'stop-color', gColors.stroke);
        if (impGradBot) setAttr(impGradBot, 'impGradBot', 'stop-color', gColors.stroke);
        if (impGlow) {
          setAttr(impGlow, 'impSparkGlow', 'points', impGraph.line);
          setAttr(impGlow, 'impSparkGlow', 'stroke', gColors.glow);
        }
        if (impLine) {
          setAttr(impLine, 'impSparkLine', 'points', impGraph.line);
          setAttr(impLine, 'impSparkLine', 'stroke', gColors.stroke);
        }
        if (impArea) {
          setAttr(impArea, 'impSparkArea', 'points', impGraph.area);
          setAttr(impArea, 'impSparkArea', 'fill', impGradTop ? 'url(#impAreaGrad)' : gColors.fill);
        }
        var showImpDot = hasFps && _ftSamples.length >= 2;
        setHidden('impSparkBeacon', !showImpDot);
        setHidden('impSparkDot', !showImpDot);
        if (showImpDot && impBeacon) {
          setAttr(impBeacon, 'impSparkBeacon', 'cx', impGraph.lastX);
          setAttr(impBeacon, 'impSparkBeacon', 'cy', impGraph.lastY);
          setAttr(impBeacon, 'impSparkBeacon', 'fill', gColors.glow);
        }
        if (showImpDot && impDot) {
          setAttr(impDot, 'impSparkDot', 'cx', impGraph.lastX);
          setAttr(impDot, 'impSparkDot', 'cy', impGraph.lastY);
          setAttr(impDot, 'impSparkDot', 'stroke', gColors.stroke);
        }
        updateSmoothGraph('imp', _impAnim, _ftSamples, 274, 26, gColors, showImpDot, Boolean(payload.clearHistory || _ftSamples.length < 2));
      }
      if (modeChanged || scaleChanged || layoutKey !== _lastLayoutKey) {
        _lastLayoutKey = layoutKey;
        scheduleMeasure(modeChanged || scaleChanged);
      }
      return;
    }

    // 3) Detailed view
    if (_mode !== 'detailed') return;
    var low01Raw = Number(stats.fps01Low);
    var low01 = (hasFps && low01Raw > 0 && Number.isFinite(low01Raw)) ? Math.round(low01Raw) : null;
    var longestRaw = Number(payload.longestFrameMs);
    var nowMs = Date.now();
    while (_ftTimedSamples.length > 0 && (nowMs - _ftTimedSamples[0].ts) > MAX_60S_WINDOW_MS) {
      _ftTimedSamples.shift();
    }
    var rollingMax60s = null;
    for (var fi = 0; fi < _ftTimedSamples.length; fi++) {
      if (rollingMax60s === null || _ftTimedSamples[fi].ms > rollingMax60s) {
        rollingMax60s = _ftTimedSamples[fi].ms;
      }
    }
    var payloadLongest = (longestRaw > 0 && Number.isFinite(longestRaw)) ? longestRaw : null;
    var longest = hasFps
      ? (payloadLongest !== null && rollingMax60s !== null
          ? Math.max(payloadLongest, rollingMax60s)
          : (payloadLongest !== null ? payloadLongest : (rollingMax60s !== null ? rollingMax60s : ftVal)))
      : null;
    var osCpuRaw = Number(stats.osCpuUsage);
    var hasSeparateOsCpu = (stats.osCpuUsage !== null && stats.osCpuUsage !== undefined && Number.isFinite(osCpuRaw));
    var gameCpuRaw = Number(stats.gameCpuPct);
    var hasSeparateGameCpu = (stats.gameCpuPct !== null && stats.gameCpuPct !== undefined && Number.isFinite(gameCpuRaw));
    var wholePc = hasSeparateOsCpu ? Math.round(osCpuRaw) : cpu;
    var busRaw = Number(stats.busiestThreadPct);
    var busiest = (stats.busiestThreadPct !== null && stats.busiestThreadPct !== undefined && Number.isFinite(busRaw)) ? Math.round(busRaw) : null;
    var usedMemGB = Number(stats.usedMemGB);
    var totalMemGB = Number(stats.totalMemGB);
    var hasRamGb = usedMemGB > 0 && Number.isFinite(usedMemGB);
    var hasTotalGb = totalMemGB > 0 && Number.isFinite(totalMemGB);

    setText('dHeroLabel', fg.active ? 'ACTUAL DISPLAYED' : 'ACTUAL FPS');
    setText('dFps', fpsVal !== null ? fpsVal : '--');
    setColor('dFps', fpsColor(fpsVal));
    setText('dSrc', hasFps ? 'LIVE' : 'STANDBY');
    var helperMissing = stats.telemetryBinaryValid === false;
    var helperStale = stats.telemetryBinaryStale === true;
    var isFgUnavailable = Boolean(!fg.active && (stats.fgUnavailable === true || helperMissing || (helperStale && (!hasFps || stats.renderedFps === null || stats.renderedFps === undefined))));
    setText('dRealSub', isFgUnavailable ? '-- rendered FPS' : ((fg.rendered !== null ? fg.rendered : '--') + ' rendered FPS'));
    if (fg.active) {
      var fgStrength = fg.badge.replace(/^FG\s*/i, '').trim() || 'Active';
      setText('dFgStatus', 'FG: ' + fgStrength + ' (2x–6x)');
      setColor('dFgStatus', '#fde047');
    } else if (isFgUnavailable) {
      setText('dFgStatus', helperMissing ? 'FG: Unavailable (helper missing)' : 'FG: Unavailable (stale helper)');
      setColor('dFgStatus', '#fbbf24');
    } else {
      setText('dFgStatus', hasFps ? 'FG: Off · 1x Native' : 'FG: Off · Standby');
      setColor('dFgStatus', '#cbd5e1');
    }
    setText('dFt', ftVal !== null ? (ftVal.toFixed(1) + ' ms') : '-- ms');
    setColor('dFt', ftColor(ftVal));
    setText('d1Low', low1 !== null ? low1 : '--');
    setColor('d1Low', fpsColor(low1));
    setText('d01Low', low01 !== null ? low01 : '--');
    setColor('d01Low', fpsColor(low01));
    setText('dLongest', longest !== null ? (longest.toFixed(1) + ' ms') : '-- ms');
    setColor('dLongest', ftColor(longest));
    var spikeCount = countFrameSpikes(_ftTimedSamples);
    var dLongestEl = $('dLongest');
    if (dLongestEl) {
      setAttr(dLongestEl, 'dLongest', 'data-spikes', spikeCount > 0 ? String(spikeCount) : '0');
    }
    if (_detGraphVer !== _graphVer || _lastDetStroke !== gColors.stroke) {
      _detGraphVer = _graphVer;
      _lastDetStroke = gColors.stroke;
      var detGraph = buildAreaGraph(_ftSamples, 250, 54);
      var detLine = $('detSparkLine');
      var detGlow = $('detSparkGlow');
      var detArea = $('detSparkArea');
      var detGradTop = $('detGradTop');
      var detGradBot = $('detGradBot');
      var detBeacon = $('detSparkBeacon');
      var detDot = $('detSparkDot');
      if (detGradTop) setAttr(detGradTop, 'detGradTop', 'stop-color', gColors.stroke);
      if (detGradBot) setAttr(detGradBot, 'detGradBot', 'stop-color', gColors.stroke);
      if (detGlow) {
        setAttr(detGlow, 'detSparkGlow', 'points', detGraph.line);
        setAttr(detGlow, 'detSparkGlow', 'stroke', gColors.glow);
      }
      if (detLine) {
        setAttr(detLine, 'detSparkLine', 'points', detGraph.line);
        setAttr(detLine, 'detSparkLine', 'stroke', gColors.stroke);
      }
      if (detArea) {
        setAttr(detArea, 'detSparkArea', 'points', detGraph.area);
        setAttr(detArea, 'detSparkArea', 'fill', detGradTop ? 'url(#detAreaGrad)' : gColors.fill);
      }
      var showDetDot = hasFps && _ftSamples.length >= 2;
      setHidden('detSparkBeacon', !showDetDot);
      setHidden('detSparkDot', !showDetDot);
      if (showDetDot && detBeacon) {
        setAttr(detBeacon, 'detSparkBeacon', 'cx', detGraph.lastX);
        setAttr(detBeacon, 'detSparkBeacon', 'cy', detGraph.lastY);
        setAttr(detBeacon, 'detSparkBeacon', 'fill', gColors.glow);
      }
      if (showDetDot && detDot) {
        setAttr(detDot, 'detSparkDot', 'cx', detGraph.lastX);
        setAttr(detDot, 'detSparkDot', 'cy', detGraph.lastY);
        setAttr(detDot, 'detSparkDot', 'stroke', gColors.stroke);
      }
      updateSmoothGraph('det', _detAnim, _ftSamples, 250, 54, gColors, showDetDot, Boolean(payload.clearHistory || _ftSamples.length < 2));
      var detYDisplay = (typeof _detAnim.ceiling === 'number' && Number.isFinite(_detAnim.ceiling))
        ? Math.max(16, Math.round(_detAnim.ceiling))
        : detGraph.yMax;
      setText('dYMax', detYDisplay);
      setText('dYMid', Math.round(detYDisplay / 2));
    }

    var tone = adv.tone || 'neutral';
    if (tone !== _lastAdvTone) {
      _lastAdvTone = tone;
      var advWrap = $('dAdvWrap');
      if (advWrap) advWrap.dataset.tone = tone;
      var advTitleEl = $('dAdvTitle');
      if (advTitleEl) advTitleEl.dataset.tone = tone;
    }
    setText('dAdvTitle', adv.headline || '');
    setText('dAdvHint', adv.hint || '');

    setBar('dCpuBar', cpu || 0, cpu !== null ? loadColor(cpu) : '#94a3b8');
    setText('dCpuVal', cpu !== null ? (cpu + '%') : '--%');
    setColor('dCpuVal', cpu !== null ? loadColor(cpu) : '#f1f5f9');
    setBar('dGpuBar', gpu || 0, gpu !== null ? loadColor(gpu) : '#94a3b8');
    setText('dGpuVal', gpu !== null ? (gpu + '%') : '--%');
    setColor('dGpuVal', gpu !== null ? loadColor(gpu) : '#f1f5f9');
    setBar('dRamBar', ramPct || 0, ramPct !== null ? loadColor(ramPct) : '#94a3b8');
    setText('dRamVal', hasRamGb ? (usedMemGB.toFixed(1) + ' GB') : (ramPct !== null ? (ramPct + '%') : '--'));
    setColor('dRamVal', ramPct !== null ? loadColor(ramPct) : '#f1f5f9');
    var showWholeRow = Boolean((hasSeparateGameCpu && wholePc !== null) || (hasSeparateOsCpu && wholePc !== null && wholePc !== cpu));
    setHidden('dWholeRow', !showWholeRow);
    setBar('dWholeBar', wholePc || 0, wholePc !== null ? loadColor(wholePc) : '#94a3b8');
    setText('dWholeVal', wholePc !== null ? (wholePc + '%') : '--%');
    setColor('dWholeVal', wholePc !== null ? loadColor(wholePc) : '#f1f5f9');
    setHidden('dBusiestRow', busiest === null);
    if (busiest !== null) {
      setBar('dBusiestBar', busiest, loadColor(busiest));
      setText('dBusiestVal', busiest + '%');
      setColor('dBusiestVal', loadColor(busiest));
    }

    var vramUsed = Number(stats.vramUsedGB);
    var vramTotal = Number(stats.vramTotalGB);
    var hasVramTotal = Number.isFinite(vramTotal) && vramTotal > 0;
    var hasVramUsed = Number.isFinite(vramUsed) && vramUsed >= 0 && stats.vramUsedGB !== null && stats.vramUsedGB !== undefined;
    var hasVram = hasVramUsed && hasVramTotal;
    if (hasVram) {
      var vPct = Math.max(0, Math.min(100, Math.round((vramUsed / vramTotal) * 100)));
      var vColor = loadColor(vPct);
      setText('dVramText', vramUsed.toFixed(1) + ' / ' + vramTotal.toFixed(1) + ' GB · ' + vPct + '%');
      setColor('dVramText', vColor);
      setHidden('dVramSeg', false);
      setBar('dVramUsed', vPct, vColor);
      setBar('dVramOther', 0, '#94a3b8');
    } else if (hasVramUsed && vramUsed > 0) {
      setText('dVramText', vramUsed.toFixed(1) + ' GB used');
      setColor('dVramText', '#67e8f9');
      setHidden('dVramSeg', true);
    } else {
      setText('dVramText', hasVramTotal ? ('0.0 / ' + vramTotal.toFixed(1) + ' GB') : 'Reading...');
      setColor('dVramText', '#f1f5f9');
      setHidden('dVramSeg', !hasVramTotal);
      if (hasVramTotal) setBar('dVramUsed', 0, '#34d399');
    }

    setText('dCpuTemp', cpuTempNum !== null ? (cpuTempNum + '°C') : '--');
    setColor('dCpuTemp', tempColor(cpuTempNum));
    setText('dGpuTemp', gpuTempNum !== null ? (gpuTempNum + '°C') : '--');
    setColor('dGpuTemp', tempColor(gpuTempNum));
    setText('dRamPool', hasRamGb && hasTotalGb ? (usedMemGB.toFixed(1) + ' / ' + totalMemGB.toFixed(1) + ' GB') : '--');
    setHidden('dPingRow', pingVal === null);
    if (pingVal !== null) {
      setText('dPing', pingVal + ' ms');
      setColor('dPing', pingColor(pingVal));
    }

    var _prevTuneVals = _snPrevTuneVals;
    var _tuneTimers = _snTuneTimers;
    function setTuneValWithFlow(id, key, nextVal, nextColor) {
      var prevVal = _prevTuneVals[key];
      setText(id, nextVal);
      setColor(id, nextColor);
      if (prevVal && prevVal !== '--' && nextVal !== prevVal) {
        var el = $(id);
        if (el && el.classList && typeof setTimeout === 'function') {
          el.classList.add('is-transitioning');
          if (_tuneTimers[key] && typeof clearTimeout === 'function') clearTimeout(_tuneTimers[key]);
          _tuneTimers[key] = setTimeout(function () {
            try { el.classList.remove('is-transitioning'); } catch (_e) {}
            _tuneTimers[key] = 0;
          }, 480);
        }
      }
      _prevTuneVals[key] = nextVal;
    }

    var planText = plainPowerPlan(stats.activePowerPlan);
    var priText = plainPriority(stats.activePriority);
    var ultraRaw = String(stats.gamingUltraStatus || '').trim();
    var ultraText = /^active$|^on$|^true$/i.test(ultraRaw)
      ? 'Active'
      : (/^partial$/i.test(ultraRaw) ? 'Partial' : (/^off$|^false$/i.test(ultraRaw) ? 'Off' : '--'));
    setTuneValWithFlow('dPowerPlan', 'plan', planText, /ultimate/i.test(planText) ? '#4ade80' : (/high/i.test(planText) ? '#fde68a' : '#f8fafc'));
    setTuneValWithFlow('dPriority', 'pri', priText, /high/i.test(priText) ? '#4ade80' : '#f8fafc');
    setTuneValWithFlow('dUltraStatus', 'ultra', ultraText, ultraText === 'Active' ? '#4ade80' : (ultraText === 'Partial' ? '#fde047' : '#e2e8f0'));

    var tPhase = String(stats.tuneTransitionPhase || 'idle');
    var tProg = Number.isFinite(Number(stats.tuneTransitionProgress))
      ? Math.max(0, Math.min(1, Number(stats.tuneTransitionProgress)))
      : 0;
    var syncBar = $('dSyncBar');
    var syncFill = $('dSyncFill');
    if (syncBar && syncFill) {
      if (tPhase === 'applying' || tPhase === 'reverting') {
        syncBar.classList.add('is-active');
        syncBar.classList.toggle('is-reverting', tPhase === 'reverting');
        syncFill.style.transform = 'scaleX(' + tProg.toFixed(4) + ')';
      } else {
        syncBar.classList.remove('is-active');
        syncBar.classList.remove('is-reverting');
        syncFill.style.transform = 'scaleX(' + (tProg >= 0.99 ? '1' : '0') + ')';
      }
    }
    if (tPhase === 'applying') {
      setText('dPipe', 'Applying… ' + Math.round(tProg * 100) + '%');
    } else if (tPhase === 'reverting') {
      setText('dPipe', 'Reverting… ' + Math.round(tProg * 100) + '%');
    } else {
      setText('dPipe', hasFps ? 'Live' : 'Standby');
    }

    var detLayoutKey = layoutKey + '|' + (showWholeRow ? 1 : 0) + '|' + (busiest !== null ? 1 : 0) + '|' + (hasVram ? 1 : 0);
    if (modeChanged || scaleChanged || detLayoutKey !== _lastLayoutKey) {
      _lastLayoutKey = detLayoutKey;
      scheduleMeasure(modeChanged || scaleChanged);
    }
  }

  var _raf = 0;
  var _pendingForce = false;
  var _lastSentW = 0;
  var _lastSentH = 0;
  function scheduleMeasure(force) {
    if (!window.hudBridge || !window.hudBridge.notifySize) return;
    if (force === true) _pendingForce = true;
    if (_raf) cancelAnimationFrame(_raf);
    _raf = requestAnimationFrame(function () {
      _raf = 0;
      var useForce = _pendingForce;
      _pendingForce = false;
      try {
        var root = $('deckRoot');
        if (!root || _mode === 'off') return;
        var rect = root.getBoundingClientRect();
        // NOTE: root.style.zoom already scales getBoundingClientRect() in Chromium.
        // Do NOT multiply rect.width/height by _scale again (that double-scales).
        // Use max with scrollWidth/scrollHeight * _scale to prevent right-edge crop when constrained.
        var measuredW = Math.max(rect.width || 0, (root.scrollWidth || 0) * _scale);
        var measuredH = Math.max(rect.height || 0, (root.scrollHeight || 0) * _scale);
        if (measuredW > 0 && measuredH > 0) {
          var nextW = Math.ceil(measuredW) + 8;
          var nextH = Math.ceil(measuredH) + 6;
          if (!useForce && nextW === _lastSentW && nextH === _lastSentH) return;
          _lastSentW = nextW;
          _lastSentH = nextH;
          var sizePayload = { width: nextW, height: nextH };
          if (useForce) sizePayload.force = true;
          window.hudBridge.notifySize(sizePayload);
        }
      } catch (_e) {}
    });
  }

  function installResizeWatchers() {
    var root = $('deckRoot');
    if (root && typeof ResizeObserver !== 'undefined') {
      try {
        var ro = new ResizeObserver(function () {
          scheduleMeasure(false);
        });
        ro.observe(root);
      } catch (_e) {}
    }
    if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
      document.fonts.ready.then(function () {
        scheduleMeasure(false);
      }).catch(function () {});
    }
  }

  var _payloadRaf = 0;
  var _queuedPayload = null;
  var _queuedClearHistory = false;
  var _renderErrorCount = 0;

  function safeUpdatePayload(payload) {
    if (!payload || typeof payload !== 'object') return;
    try {
      updatePayload(payload);
      _renderErrorCount = 0;
    } catch (err) {
      _renderErrorCount++;
      // Reset volatile layout/DOM caches after a rendering error so the next tick repaints cleanly
      stopPathAnimation();
      _impAnim.cur = null;
      _detAnim.cur = null;
      _lastLayoutKey = '';
      _lastFgKey = '';
      _lastFgAttr = '';
      _impGraphVer = -1;
      _detGraphVer = -1;
      if (_renderErrorCount <= 3 && typeof console !== 'undefined' && console.warn) {
        try { console.warn('[HUD] Payload render error recovered:', err && err.message ? err.message : err); } catch (_e) {}
      }
    }
  }

  function flushQueuedPayload() {
    _payloadRaf = 0;
    var next = _queuedPayload;
    var shouldClear = _queuedClearHistory;
    _queuedPayload = null;
    _queuedClearHistory = false;
    if (!next) return;
    if (shouldClear && !next.clearHistory) {
      resetGraphSamples();
    }
    safeUpdatePayload(next);
  }

  function queuePayload(payload) {
    if (!payload || typeof payload !== 'object') return;
    if (payload.clearHistory) _queuedClearHistory = true;
    _queuedPayload = payload;
    if (_payloadRaf) return;
    if (typeof requestAnimationFrame === 'function') {
      _payloadRaf = -1;
      var rafId = requestAnimationFrame(flushQueuedPayload);
      if (_payloadRaf === -1) _payloadRaf = rafId;
    } else {
      flushQueuedPayload();
    }
  }

  if (window.hudBridge && window.hudBridge.onOverlayPayload) {
    window.hudBridge.onOverlayPayload(queuePayload);
  }

  document.addEventListener('DOMContentLoaded', function () {
    installResizeWatchers();
    scheduleMeasure(true);
    if (typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', function () {
        if (!document.hidden) {
          _lastLayoutKey = '';
          scheduleMeasure(true);
        }
      });
    }
  });
})();
