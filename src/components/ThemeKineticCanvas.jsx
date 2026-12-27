import React, { useEffect, useRef } from 'react';
import { getTheme3DProfile } from '../themes/theme3dProfiles.mjs';
import { computeThemeColorGrade, mulberry32 } from '../utils/stage3d/proceduralNoise.mjs';

/**
 * Pure, Art-Agnostic Atmospheric Optics Canvas for All 18 Collector Themes.
 *
 * ZERO hardcoded artwork coordinates, ZERO radar wedges, ZERO concentric rings,
 * ZERO CAD crosshairs, ZERO scanline bars, ZERO bezier tentacles, ZERO glitch rectangles.
 * Every theme renders soft pre-baked radial-gradient ambient particles (bokeh, embers,
 * spores, micro-glints, delicate rain) confined gracefully around the atmosphere +
 * seamless anti-banding procedural film grain.
 */

const spriteCache = new Map();

function getSoftGlowSprite(hexColor) {
  const cached = spriteCache.get(hexColor);
  if (cached) return cached;
  if (typeof document === 'undefined') return null;
  const size = 64;
  const half = size * 0.5;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const gctx = c.getContext('2d');
  if (!gctx) return null;

  const r = parseInt(hexColor.slice(1, 3), 16) || 255;
  const g = parseInt(hexColor.slice(3, 5), 16) || 255;
  const b = parseInt(hexColor.slice(5, 7), 16) || 255;

  const grad = gctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, `rgba(255, 255, 255, 0.92)`);
  grad.addColorStop(0.22, `rgba(${r}, ${g}, ${b}, 0.85)`);
  grad.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, 0.24)`);
  grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
  gctx.fillStyle = grad;
  gctx.fillRect(0, 0, size, size);

  spriteCache.set(hexColor, c);
  return c;
}

let cachedNoisePatternCanvas = null;
const cachedGrainPatterns = new WeakMap();

function getProceduralGrainCanvas() {
  if (cachedNoisePatternCanvas) return cachedNoisePatternCanvas;
  if (typeof document === 'undefined') return null;
  const size = 96;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const gctx = c.getContext('2d');
  if (!gctx) return null;
  const img = gctx.createImageData(size, size);
  const rand = mulberry32(88421);
  for (let i = 0; i < size * size; i++) {
    const v = Math.floor(rand() * 255);
    const p = i * 4;
    img.data[p] = v;
    img.data[p + 1] = v;
    img.data[p + 2] = v;
    img.data[p + 3] = 255;
  }
  gctx.putImageData(img, 0, 0);
  cachedNoisePatternCanvas = c;
  return cachedNoisePatternCanvas;
}

function getProceduralGrainPattern(ctx) {
  let pat = cachedGrainPatterns.get(ctx);
  if (pat) return pat;
  const grainCanvas = getProceduralGrainCanvas();
  if (!grainCanvas) return null;
  pat = ctx.createPattern(grainCanvas, 'repeat');
  if (pat) cachedGrainPatterns.set(ctx, pat);
  return pat;
}

/**
 * Seamless anti-banding procedural noise pass — preserves silky shadow gradients
 * across all dark and light themes without banding or harsh artifacts.
 */
function renderAtmosphericOptics(ctx, themeId, _t, vw, vh) {
  const profile = getTheme3DProfile(themeId);
  const grade = computeThemeColorGrade(profile);
  const grainOpacity = grade.isLight
    ? grade.filmGrainOpacity * 0.36
    : grade.filmGrainOpacity * 0.62;
  if (grainOpacity > 0.004 && vw > 0 && vh > 0) {
    const pat = getProceduralGrainPattern(ctx);
    if (pat) {
      ctx.save();
      ctx.globalAlpha = grainOpacity;
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, vw, vh);
      ctx.restore();
    }
  }
}

function drawMicroGlint(ctx, x, y, r, color, alpha) {
  if (alpha <= 0.02) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.quadraticCurveTo(r * 0.14, -r * 0.14, r, 0);
  ctx.quadraticCurveTo(r * 0.14, r * 0.14, 0, r);
  ctx.quadraticCurveTo(-r * 0.14, r * 0.14, -r, 0);
  ctx.quadraticCurveTo(-r * 0.14, -r * 0.14, 0, -r);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

const MATRIX_GLYPHS = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓ0123456789';

const THEME_OPTIC_PRESETS = {
  'forged-carbon': {
    mode: 'embers',
    colors: ['#ff8a3d', '#fbbf24', '#38bdf8'],
    count: 28,
    alphaScale: 0.42,
    sizeRange: [5, 13],
    riseSpeed: [0.024, 0.068],
    edgeBias: true,
    blend: 'lighter'
  },
  'white-ruby': {
    mode: 'glints',
    colors: ['#e11d48', '#fb7185', '#fecdd3'],
    count: 16,
    alphaScale: 0.34,
    sizeRange: [4, 10],
    riseSpeed: [0.008, 0.018],
    edgeBias: true,
    blend: 'source-over'
  },
  'gold-bronze': {
    mode: 'glints',
    colors: ['#f3c694', '#d99352', '#fde68a'],
    count: 22,
    alphaScale: 0.38,
    sizeRange: [4, 11],
    riseSpeed: [0.009, 0.022],
    edgeBias: true,
    blend: 'lighter'
  },
  'gold-sovereign': {
    mode: 'bokeh',
    colors: ['#facc15', '#fde047', '#f59e0b'],
    count: 24,
    alphaScale: 0.34,
    sizeRange: [5, 14],
    riseSpeed: [0.012, 0.028],
    edgeBias: true,
    blend: 'lighter'
  },
  'glass-clear-milk': {
    mode: 'glints',
    colors: ['#0284c7', '#38bdf8', '#7dd3fc'],
    count: 18,
    alphaScale: 0.28,
    sizeRange: [4, 10],
    riseSpeed: [0.007, 0.016],
    edgeBias: true,
    blend: 'source-over'
  },
  'glass-smoked-satin': {
    mode: 'bokeh',
    colors: ['#e2e8f0', '#94a3b8', '#bae6fd'],
    count: 20,
    alphaScale: 0.30,
    sizeRange: [5, 14],
    riseSpeed: [0.008, 0.020],
    edgeBias: true,
    blend: 'lighter'
  },
  'glass-mica-milk': {
    mode: 'glints',
    colors: ['#2563eb', '#60a5fa', '#93c5fd'],
    count: 18,
    alphaScale: 0.28,
    sizeRange: [4, 10],
    riseSpeed: [0.007, 0.016],
    edgeBias: true,
    blend: 'source-over'
  },
  'doomsday-latveria': {
    mode: 'embers',
    colors: ['#34d399', '#10b981', '#a7f3d0'],
    count: 26,
    alphaScale: 0.42,
    sizeRange: [5, 13],
    riseSpeed: [0.020, 0.052],
    edgeBias: true,
    blend: 'lighter'
  },
  'doomsday-volcanic': {
    mode: 'embers',
    colors: ['#fb923c', '#facc15', '#ef4444'],
    count: 34,
    alphaScale: 0.48,
    sizeRange: [5, 14],
    riseSpeed: [0.030, 0.082],
    edgeBias: true,
    blend: 'lighter'
  },
  'doomsday-bunker': {
    mode: 'bokeh',
    colors: ['#c084fc', '#a855f7', '#fbbf24'],
    count: 24,
    alphaScale: 0.36,
    sizeRange: [4, 12],
    riseSpeed: [0.010, 0.028],
    edgeBias: true,
    blend: 'lighter'
  },
  'matrix': {
    mode: 'edge-rain',
    colors: ['#22c55e', '#4ade80', '#bbf7d0'],
    count: 10,
    alphaScale: 0.36,
    sizeRange: [11, 13],
    riseSpeed: [0.16, 0.30],
    edgeBias: true,
    blend: 'lighter'
  },
  'cyberpunk': {
    mode: 'rain',
    colors: ['#22d3ee', '#f43f5e', '#e879f9'],
    count: 38,
    alphaScale: 0.24,
    sizeRange: [14, 30],
    riseSpeed: [0.42, 0.78],
    edgeBias: false,
    blend: 'lighter'
  },
  'spiderman-classic': {
    mode: 'bokeh',
    colors: ['#f87171', '#60a5fa', '#fde68a'],
    count: 20,
    alphaScale: 0.34,
    sizeRange: [4, 11],
    riseSpeed: [0.009, 0.024],
    edgeBias: true,
    blend: 'lighter'
  },
  'spiderman-symbiote': {
    mode: 'bokeh',
    colors: ['#f8fafc', '#cbd5e1', '#94a3b8'],
    count: 26,
    alphaScale: 0.32,
    sizeRange: [4, 12],
    riseSpeed: [0.012, 0.032],
    edgeBias: true,
    blend: 'lighter'
  },
  'spiderman-spiderverse': {
    mode: 'bokeh',
    colors: ['#22d3ee', '#f43f5e', '#facc15'],
    count: 26,
    alphaScale: 0.38,
    sizeRange: [5, 13],
    riseSpeed: [0.014, 0.036],
    edgeBias: true,
    blend: 'lighter',
    steppedFps: 12
  },
  'ironman-mark85': {
    mode: 'bokeh',
    colors: ['#38bdf8', '#7dd3fc', '#fbbf24'],
    count: 24,
    alphaScale: 0.36,
    sizeRange: [4, 11],
    riseSpeed: [0.012, 0.030],
    edgeBias: true,
    blend: 'lighter'
  },
  'ironman-jarvis': {
    mode: 'bokeh',
    colors: ['#22d3ee', '#67e8f9', '#fbbf24'],
    count: 24,
    alphaScale: 0.32,
    sizeRange: [4, 10],
    riseSpeed: [0.010, 0.026],
    edgeBias: true,
    blend: 'lighter'
  },
  'ironman-stark': {
    mode: 'bokeh',
    colors: ['#60a5fa', '#93c5fd', '#bae6fd'],
    count: 22,
    alphaScale: 0.30,
    sizeRange: [4, 10],
    riseSpeed: [0.009, 0.024],
    edgeBias: true,
    blend: 'lighter'
  }
};

function seedForTheme(themeId) {
  let h = 2166136261;
  for (let i = 0; i < themeId.length; i++) {
    h ^= themeId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createParticleState(themeId) {
  const preset = THEME_OPTIC_PRESETS[themeId] || THEME_OPTIC_PRESETS['forged-carbon'];
  const rng = mulberry32(seedForTheme(themeId));
  const range = (min, max) => min + rng() * (max - min);

  if (preset.mode === 'edge-rain') {
    // Minimal delicate Katakana rain softly drifting along far outer flanks only
    const half = Math.ceil(preset.count / 2);
    const cols = Array.from({ length: preset.count }, (_, i) => {
      const isLeft = i < half;
      const lane = isLeft ? i : i - half;
      const spread = 0.02 + (lane / Math.max(1, half - 1)) * 0.11;
      return {
        x: isLeft ? spread : 1 - spread,
        y: range(-0.4, 1.0),
        speed: range(preset.riseSpeed[0], preset.riseSpeed[1]),
        len: Math.floor(range(7, 13)),
        seed: Math.floor(rng() * 900)
      };
    });
    return { preset, cols };
  }

  if (preset.mode === 'rain') {
    // Fine diagonal ambient drizzle (low opacity, no horizontal spinner bars)
    const drops = Array.from({ length: preset.count }, (_, i) => ({
      x: range(-0.04, 1.08),
      y: range(0, 1),
      speed: range(preset.riseSpeed[0], preset.riseSpeed[1]),
      len: range(preset.sizeRange[0], preset.sizeRange[1]),
      color: preset.colors[i % preset.colors.length]
    }));
    return { preset, drops };
  }

  // Soft art-agnostic bokeh / embers / crystal glints confined gracefully around margins
  const particles = Array.from({ length: preset.count }, (_, i) => {
    const pickLeft = i % 2 === 0;
    const x = preset.edgeBias
      ? (pickLeft ? range(0.015, 0.23) : range(0.77, 0.985))
      : range(0.04, 0.96);
    const y = range(0.04, 0.96);
    const color = preset.colors[i % preset.colors.length];
    return {
      x,
      y,
      baseX: x,
      vx: range(-0.008, 0.008),
      vy: range(preset.riseSpeed[0], preset.riseSpeed[1]),
      size: range(preset.sizeRange[0], preset.sizeRange[1]),
      phase: range(0, Math.PI * 2),
      wobbleFreq: range(0.7, 1.6),
      wobbleAmp: range(0.006, 0.022),
      color,
      sprite: getSoftGlowSprite(color)
    };
  });

  return { preset, particles };
}

function renderFrame(ctx, themeId, state, t, dt, vw, vh, includeGrain = false) {
  ctx.clearRect(0, 0, vw, vh);
  if (includeGrain) {
    renderAtmosphericOptics(ctx, themeId, t, vw, vh);
  }

  const { preset } = state;
  const effT = preset.steppedFps ? Math.floor(t * preset.steppedFps) / preset.steppedFps : t;

  ctx.save();
  ctx.globalCompositeOperation = preset.blend || 'source-over';

  if (preset.mode === 'edge-rain') {
    const fontSize = Math.max(10, Math.round(Math.min(13, vw * 0.009)));
    ctx.font = `600 ${fontSize}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    for (const col of state.cols) {
      col.y += col.speed * dt;
      if (col.y - col.len * 0.026 > 1.06) {
        col.y = -0.06;
        col.seed = (col.seed + 17) % 991;
      }
      const px = col.x * vw;
      for (let k = 0; k < col.len; k++) {
        const ny = col.y - k * 0.026;
        if (ny < -0.03 || ny > 1.03) continue;
        const idx = Math.abs(Math.floor(col.seed + k * 7 + effT * (k === 0 ? 10 : 2.6))) % MATRIX_GLYPHS.length;
        const fade = Math.max(0, 1 - k / col.len);
        const edgeFade = Math.sin(Math.min(1, Math.max(0, ny)) * Math.PI);
        ctx.fillStyle = k === 0 ? '#dcfce7' : '#22c55e';
        ctx.globalAlpha = preset.alphaScale * fade * edgeFade * (k === 0 ? 1.1 : 0.72);
        ctx.fillText(MATRIX_GLYPHS[idx], px, ny * vh);
      }
    }
    ctx.restore();
    return;
  }

  if (preset.mode === 'rain') {
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.05;
    for (const d of state.drops) {
      d.y += d.speed * dt;
      d.x -= d.speed * 0.11 * dt;
      if (d.y > 1.04) {
        d.y = -0.05;
        d.x = ((d.x + 1.27) % 1.08);
      }
      const px = d.x * vw;
      const py = d.y * vh;
      const centerDist = Math.abs(d.x - 0.5) * 2;
      const flankWeight = 0.25 + 0.75 * Math.min(1, centerDist);
      ctx.strokeStyle = d.color;
      ctx.globalAlpha = preset.alphaScale * flankWeight;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + d.len * 0.12, py - d.len);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (preset.mode === 'glints') {
    for (const p of state.particles) {
      p.y -= p.vy * dt;
      if (p.y < 0.03) p.y = 0.97;
      const px = (p.baseX + Math.sin(effT * p.wobbleFreq + p.phase) * p.wobbleAmp) * vw;
      const py = p.y * vh;
      const twinkle = Math.pow(Math.max(0, Math.sin(effT * (1.2 + p.wobbleFreq) + p.phase)), 3);
      const vFade = Math.sin(p.y * Math.PI);
      const alpha = preset.alphaScale * vFade * (0.18 + twinkle * 0.82);

      if (p.sprite) {
        const sr = p.size * 1.45;
        ctx.globalAlpha = alpha * 0.55;
        ctx.drawImage(p.sprite, px - sr, py - sr, sr * 2, sr * 2);
      }
      drawMicroGlint(ctx, px, py, p.size * (0.58 + twinkle * 0.42), p.color, alpha);
    }
    ctx.restore();
    return;
  }

  // 'embers' and 'bokeh': soft pre-baked radial-gradient ambient orbs rising gently along margins
  for (const p of state.particles) {
    p.y -= p.vy * dt;
    if (p.y < 0.02) p.y = 0.98;
    const px = (p.baseX + Math.sin(effT * p.wobbleFreq + p.phase) * p.wobbleAmp) * vw;
    const py = p.y * vh;
    const pulse = 0.45 + 0.55 * Math.sin(effT * (preset.mode === 'embers' ? 3.2 : 1.6) + p.phase);
    const vFade = Math.sin(Math.min(1, Math.max(0, p.y)) * Math.PI);
    const alpha = preset.alphaScale * vFade * pulse;

    if (p.sprite && alpha > 0.015) {
      const r = preset.mode === 'embers' ? p.size * 0.9 : p.size * 1.25;
      ctx.globalAlpha = Math.min(0.85, alpha);
      ctx.drawImage(p.sprite, px - r, py - r, r * 2, r * 2);
    }
  }

  ctx.restore();
}

export default React.memo(function ThemeKineticCanvas({ themeId = 'forged-carbon', active = true }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!active) return undefined;
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return undefined;

    let vw = 0;
    let vh = 0;
    const resize = () => {
      const parent = canvas.parentElement;
      vw = Math.max(320, parent?.clientWidth || window.innerWidth || 1440);
      vh = Math.max(200, parent?.clientHeight || window.innerHeight || 900);
      const dpr = Math.min(1, window.devicePixelRatio || 1);
      canvas.width = Math.round(vw * dpr);
      canvas.height = Math.round(vh * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const state = createParticleState(themeId);
    let disposed = false;
    let rafId = 0;
    let lastTs = performance.now();
    let elapsed = 0;
    const isRainMode = state.preset.mode === 'rain' || state.preset.mode === 'edge-rain';
    const minFrameMs = state.preset.steppedFps
      ? Math.max(66, Math.round(1000 / state.preset.steppedFps))
      : (isRainMode ? 50 : 66);

    const shouldPause = () => {
      if (document.hidden) return true;
      if (document.documentElement.getAttribute('data-visual-sleep') === 'true') return true;
      if (typeof document.hasFocus === 'function' && !document.hasFocus()) return true;
      return false;
    };

    const stopLoop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const startLoop = () => {
      if (disposed || rafId || shouldPause()) return;
      lastTs = performance.now();
      rafId = window.requestAnimationFrame(tick);
    };

    const tick = (now) => {
      rafId = 0;
      if (disposed || shouldPause()) return;
      const deltaMs = now - lastTs;
      if (deltaMs >= minFrameMs) {
        lastTs = now;
        const dt = Math.min(0.08, deltaMs / 1000);
        elapsed += dt;
        renderFrame(ctx, themeId, state, elapsed, dt, vw, vh);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const syncLoopState = () => {
      if (shouldPause()) {
        stopLoop();
      } else {
        startLoop();
      }
    };

    // Draw first frame immediately with anti-banding grain, then animate sprites cleanly
    renderFrame(ctx, themeId, state, 0.4, 0.066, vw, vh, true);
    startLoop();

    let resizeObserver = null;
    const onResize = () => resize();
    if (typeof ResizeObserver === 'function' && canvas.parentElement) {
      resizeObserver = new ResizeObserver(onResize);
      resizeObserver.observe(canvas.parentElement);
    } else {
      window.addEventListener('resize', onResize, { passive: true });
    }

    let sleepObserver = null;
    if (typeof MutationObserver === 'function') {
      sleepObserver = new MutationObserver(syncLoopState);
      sleepObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-visual-sleep']
      });
    }

    document.addEventListener('visibilitychange', syncLoopState);
    window.addEventListener('focus', syncLoopState);
    window.addEventListener('blur', syncLoopState);

    return () => {
      disposed = true;
      stopLoop();
      if (resizeObserver) resizeObserver.disconnect();
      else window.removeEventListener('resize', onResize);
      if (sleepObserver) sleepObserver.disconnect();
      document.removeEventListener('visibilitychange', syncLoopState);
      window.removeEventListener('focus', syncLoopState);
      window.removeEventListener('blur', syncLoopState);
    };
  }, [themeId, active]);

  if (!active) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="theme-kinetic-canvas"
      data-kinetic-canvas-theme={themeId}
      className="theme-kinetic-canvas absolute inset-0 w-full h-full pointer-events-none"
    />
  );
});
