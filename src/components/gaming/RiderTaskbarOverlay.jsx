import { useEffect, useRef } from 'react';
import hellcycleUrl from '../../assets/images/slade_ref_hellcycle_ltr_1798544842169.jpg';
import horseMidstanceUrl from '../../assets/images/slade_horse_pose_midstance_1798544973266.jpg';
import horseGatheredUrl from '../../assets/images/slade_horse_pose_gathered_1798544975418.jpg';
import horseExtendedUrl from '../../assets/images/slade_horse_pose_extended_1798544976146.jpg';
import {
  RIDE_STRIP_HEIGHT_PX,
  computeRideProgress,
  dampRideProgress,
  sampleGallopPose,
  detectHoofStrikes,
  computeWheelAngle,
  createRidePerfGovernor
} from '../../utils/rideTransitionState.mjs';
import { createRideVfxEngine } from './rideVfxEngine';

const spriteCache = new Map();

function hash1(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Converts a pure-black-backed artwork frame into an alpha-transparent canvas cutout.
 * Uses border-connected BFS flood fill so dark interior silhouettes (black horse coat,
 * spiked leather jacket, cowboy hat, duster) stay 100% opaque while exterior black matte
 * and faint edge smoke dissolve cleanly over both dark and light desktops.
 */
function buildTransparentCutout(img, options = {}) {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  // Crisp HD cutout (~4x supersampled for 130px taskbar strip so leather, chrome & skull teeth stay razor sharp!)
  const targetH = Math.min(480, h);
  const scale = targetH / h;
  const cw = Math.max(1, Math.round(w * scale));
  const ch = Math.max(1, Math.round(h * scale));

  const off = document.createElement('canvas');
  off.width = cw;
  off.height = ch;
  const ctx = off.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, cw, ch);

  const imgData = ctx.getImageData(0, 0, cw, ch);
  const d = imgData.data;
  const total = cw * ch;

  // Optionally extract the photorealistic blazing ground-fire trail strip from the bottom-left
  // of slade_ref_hellcycle_ltr so our full-screen tire track uses REAL movie fire texture.
  let fireStripCanvas = null;
  if (options.extractFireStrip) {
    const sx = 0;
    const sy = Math.round(ch * 0.72);
    const sw = Math.round(cw * 0.28);
    const sh = Math.round(ch * 0.22);
    fireStripCanvas = document.createElement('canvas');
    fireStripCanvas.width = sw;
    fireStripCanvas.height = sh;
    const fctx = fireStripCanvas.getContext('2d', { willReadFrequently: true });
    fctx.drawImage(off, sx, sy, sw, sh, 0, 0, sw, sh);
    const fd = fctx.getImageData(0, 0, sw, sh);
    const fp = fd.data;
    for (let y = 0; y < sh; y++) {
      // Soft feather top & bottom + left/right tile seam so scrolling looks completely organic
      const edgeY = Math.min(1, y / (sh * 0.35)) * Math.min(1, (sh - 1 - y) / (sh * 0.14));
      for (let x = 0; x < sw; x++) {
        const edgeX = Math.min(1, x / (sw * 0.18)) * Math.min(1, (sw - 1 - x) / (sw * 0.18));
        const p = (y * sw + x) * 4;
        const r = fp[p];
        const g = fp[p + 1];
        const b = fp[p + 2];
        const lum = Math.max(r, g, b);
        const warm = Math.max(0, r - b);
        // Convert black background directly to transparency via warmth + brightness
        const a = lum <= 14 ? 0 : Math.min(1, ((lum - 14) / 140) * (0.45 + warm / 180));
        fp[p + 3] = Math.round(a * edgeY * edgeX * 255);
      }
    }
    fctx.putImageData(fd, 0, 0);
  }

  const isBg = new Uint8Array(total);
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let qHead = 0;
  let qTail = 0;

  // Strictly flood-fill pure studio black (<= 11) connected to outer border so Ghost Rider's
  // black leather jacket, pants, fuel tank, and Carter Slade's black stallion stay 100% solid opaque!
  const pureBlackMax = 11;

  const trySeed = (idx) => {
    if (visited[idx]) return;
    const p = idx * 4;
    if (Math.max(d[p], d[p + 1], d[p + 2]) <= pureBlackMax) {
      visited[idx] = 1;
      queue[qTail++] = idx;
    }
  };

  for (let x = 0; x < cw; x++) {
    trySeed(x);
    trySeed((ch - 1) * cw + x);
  }
  for (let y = 0; y < ch; y++) {
    trySeed(y * cw);
    trySeed(y * cw + (cw - 1));
  }

  while (qHead < qTail) {
    const idx = queue[qHead++];
    isBg[idx] = 1;
    const x = idx % cw;
    const y = (idx - x) / cw;

    if (x > 0 && !visited[idx - 1]) {
      const p = (idx - 1) * 4;
      if (Math.max(d[p], d[p + 1], d[p + 2]) <= pureBlackMax) {
        visited[idx - 1] = 1;
        queue[qTail++] = idx - 1;
      }
    }
    if (x < cw - 1 && !visited[idx + 1]) {
      const p = (idx + 1) * 4;
      if (Math.max(d[p], d[p + 1], d[p + 2]) <= pureBlackMax) {
        visited[idx + 1] = 1;
        queue[qTail++] = idx + 1;
      }
    }
    if (y > 0 && !visited[idx - cw]) {
      const p = (idx - cw) * 4;
      if (Math.max(d[p], d[p + 1], d[p + 2]) <= pureBlackMax) {
        visited[idx - cw] = 1;
        queue[qTail++] = idx - cw;
      }
    }
    if (y < ch - 1 && !visited[idx + cw]) {
      const p = (idx + cw) * 4;
      if (Math.max(d[p], d[p + 1], d[p + 2]) <= pureBlackMax) {
        visited[idx + cw] = 1;
        queue[qTail++] = idx + cw;
      }
    }
  }

  // Smoothly dissolve only the baked studio smoke behind the Hellcycle (x < 0.36, never touching rider back at 0.38+)
  const featherRear = Boolean(options.featherRear);
  const featherStart = Math.round(cw * 0.14);
  const featherEnd = Math.round(cw * 0.28);
  const trimGroundY = options.trimGroundRatio ? Math.round(ch * options.trimGroundRatio) : ch;

  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const idx = y * cw + x;
      const p = idx * 4;
      const r = d[p];
      const g = d[p + 1];
      const b = d[p + 2];
      const maxC = Math.max(r, g, b);
      const warmth = Math.max(0, r - b);

      if (isBg[idx]) {
        d[p + 3] = 0;
      } else if (maxC < 42 && warmth < 16) {
        const nearBg =
          (x > 0 && isBg[idx - 1]) ||
          (x < cw - 1 && isBg[idx + 1]) ||
          (y > 0 && isBg[idx - cw]) ||
          (y < ch - 1 && isBg[idx + cw]);
        if (nearBg) {
          d[p + 3] = Math.round((maxC / 42) * 165);
        }
      }

      // Completely dissolve baked neutral-gray studio smoke behind rear wheel/skull (zero dirty blob edge!)
      if (featherRear && x < Math.round(cw * 0.385) && maxC < 102 && warmth < 26) {
        const isRearFlame = maxC > 120 || warmth >= 26;
        if (!isRearFlame) {
          d[p + 3] = 0;
        }
      }
      // Dissolve hazy gray smoke floating inside the empty gap between engine & front fork
      if (featherRear && x > Math.round(cw * 0.585) && x < Math.round(cw * 0.745) && y > Math.round(ch * 0.44) && y < Math.round(ch * 0.78) && maxC < 44 && warmth < 14) {
        d[p + 3] = Math.round(d[p + 3] * Math.max(0, (maxC - 16) / 28));
      }

      // Smoothly feather baked ground flame strictly left of the rear tire hub (~0.325)
      if (featherRear && x < featherEnd) {
        const isGroundStrip = y >= trimGroundY;
        const lowX = isGroundStrip ? featherStart + Math.round(cw * 0.03) : featherStart - Math.round(cw * 0.04);
        const highX = isGroundStrip ? featherEnd + Math.round(cw * 0.02) : featherEnd - Math.round(cw * 0.02);
        if (x <= lowX) {
          d[p + 3] = 0;
        } else if (x < highX) {
          const t = (x - lowX) / Math.max(1, highX - lowX);
          const smooth = t * t * (3 - 2 * t);
          d[p + 3] = Math.round(d[p + 3] * smooth);
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);

  if (options.preserveFullFrame) {
    return { canvas: off, width: cw, height: ch, origWidth: cw, origHeight: ch, cropOffset: { x: 0, y: 0 }, fireStrip: fireStripCanvas };
  }

  let minX = cw;
  let maxX = 0;
  let minY = ch;
  let maxY = 0;
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      if (d[(y * cw + x) * 4 + 3] > 28) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX <= minX || maxY <= minY) {
    return { canvas: off, width: cw, height: ch, origWidth: cw, origHeight: ch, cropOffset: { x: 0, y: 0 }, fireStrip: fireStripCanvas };
  }

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  const cropped = document.createElement('canvas');
  cropped.width = cropW;
  cropped.height = cropH;
  cropped.getContext('2d').drawImage(off, minX, minY, cropW, cropH, 0, 0, cropW, cropH);

  return {
    canvas: cropped,
    width: cropW,
    height: cropH,
    origWidth: cw,
    origHeight: ch,
    cropOffset: { x: minX, y: minY },
    fireStrip: fireStripCanvas
  };
}

function loadCutout(url, options = {}) {
  const key = `${url}|${options.featherRear ? 1 : 0}|${options.extractFireStrip ? 1 : 0}|${options.trimGroundRatio || 1}|${options.preserveFullFrame ? 1 : 0}`;
  if (spriteCache.has(key)) return spriteCache.get(key);

  const promise = new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      try {
        resolve(buildTransparentCutout(img, options));
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = reject;
    img.src = url;
  });

  spriteCache.set(key, promise);
  return promise;
}

function isReducedMotionPreferred() {
  if (typeof window === 'undefined') return false;
  if (document.documentElement?.getAttribute('data-visual-mode') === 'reduced_motion') return true;
  try {
    return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  } catch {
    return false;
  }
}

/**
 * Draws a soft feathered radial smoke puff (never a hard flat circle).
 */
function drawSoftSmokePuff(ctx, x, y, r, alpha) {
  if (alpha <= 0.005 || r <= 1) return;
  const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
  grad.addColorStop(0, `rgba(38, 28, 24, ${alpha})`);
  grad.addColorStop(0.5, `rgba(28, 22, 20, ${alpha * 0.45})`);
  grad.addColorStop(1, 'rgba(20, 16, 14, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Draws an individual molten C-shaped burning horseshoe hoofprint with soft billowing
 * radial fire glow — ZERO sharp geometric triangles, ZERO flat connecting bar.
 */
function drawHorseshoePrint(ctx, x, y, life, size, timeSec, seed) {
  if (life <= 0.01) return;
  const flicker = 0.84 + Math.sin(timeSec * 19 + seed * 4.3) * 0.16;

  // Soft radial ember scorch pool hugging the ground line
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1.28, 0.34);
  const glowR = size * 2.2;
  const glow = ctx.createRadialGradient(0, 0, 1, 0, 0, glowR);
  glow.addColorStop(0, `rgba(255, 218, 98, ${life * 0.85 * flicker})`);
  glow.addColorStop(0.36, `rgba(255, 102, 16, ${life * 0.56})`);
  glow.addColorStop(0.75, `rgba(180, 32, 0, ${life * 0.2})`);
  glow.addColorStop(1, 'rgba(180, 20, 0, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, glowR, 0, Math.PI * 2);
  ctx.fill();

  // Crisp C-shaped glowing horseshoe rim opening backward toward right
  ctx.lineCap = 'round';
  ctx.strokeStyle = `rgba(255, 118, 20, ${Math.min(1, life * 1.05)})`;
  ctx.lineWidth = Math.max(3.0, size * 0.4);
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.82, Math.PI * 0.25, Math.PI * 1.75);
  ctx.stroke();

  // Incandescent yellow-white inner horseshoe filament
  ctx.strokeStyle = `rgba(255, 248, 190, ${life * 0.94 * flicker})`;
  ctx.lineWidth = Math.max(1.3, size * 0.18);
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.82, Math.PI * 0.34, Math.PI * 1.66);
  ctx.stroke();
  ctx.restore();

  // Soft billowing vertical flame glow puffs rising directly from fresh horseshoe prints
  if (life > 0.14) {
    const f = Math.min(1, (life - 0.14) / 0.78);
    ctx.save();
    for (let i = 0; i < 3; i++) {
      const rise = (6 + i * 5 + Math.sin(timeSec * 16 + seed + i * 2.1) * 3) * f;
      const fx = x + (i - 1) * (size * 0.44) + Math.sin(timeSec * 12 + i * 1.9 + seed) * 2.5;
      const fr = (7 + hash1(seed + i * 3.3) * 6) * f;
      const pGrad = ctx.createRadialGradient(fx, y - rise * 0.6, 0.5, fx, y - rise, fr);
      pGrad.addColorStop(0, `rgba(255, 240, 155, ${0.72 * f * flicker})`);
      pGrad.addColorStop(0.45, `rgba(255, 118, 18, ${0.46 * f})`);
      pGrad.addColorStop(1, 'rgba(180, 22, 0, 0)');
      ctx.fillStyle = pGrad;
      ctx.beginPath();
      ctx.arc(fx, y - rise, fr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

/**
 * Draws an animated flaming wheel energy core melted seamlessly into a painted Hellcycle wheel hub.
 */
function drawFlamingWheel(ctx, cx, cy, r, angle, alpha) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.globalCompositeOperation = 'screen';

  const grad = ctx.createRadialGradient(0, 0, r * 0.45, 0, 0, r * 1.12);
  grad.addColorStop(0, 'rgba(255, 100, 12, 0)');
  grad.addColorStop(0.58, `rgba(255, 150, 32, ${0.34 * alpha})`);
  grad.addColorStop(0.84, `rgba(255, 228, 124, ${0.52 * alpha})`);
  grad.addColorStop(1, 'rgba(255, 60, 0, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.12, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = `rgba(255, 195, 75, ${0.36 * alpha})`;
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI * 2) / 6;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r * 0.34, Math.sin(a) * r * 0.34);
    ctx.lineTo(Math.cos(a) * r * 0.90, Math.sin(a) * r * 0.90);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Draws a photorealistic, SINGLE blazing motorcycle tire-track ribbon hugging the ground line
 * using the extracted real movie fire texture + dual soft pulsing heat layers.
 */
function drawSingleFireTrack(ctx, startX, endX, groundY, timeSec, alpha, fireStrip) {
  const x0 = Math.min(startX, endX);
  const x1 = Math.max(startX, endX);
  const span = x1 - x0;
  if (span < 4 || alpha <= 0.01) return;

  ctx.save();
  ctx.globalCompositeOperation = 'screen';

  // Soft scorched ember underlay along the single narrow track line
  const bloomGrad = ctx.createLinearGradient(0, groundY - 22, 0, groundY + 4);
  bloomGrad.addColorStop(0, 'rgba(255, 60, 0, 0)');
  bloomGrad.addColorStop(0.7, `rgba(255, 95, 14, ${0.28 * alpha})`);
  bloomGrad.addColorStop(0.9, `rgba(255, 190, 58, ${0.58 * alpha})`);
  bloomGrad.addColorStop(1, 'rgba(255, 55, 0, 0)');
  ctx.fillStyle = bloomGrad;
  ctx.fillRect(x0, groundY - 22, span, 26);

  // Tile the extracted REAL photorealistic fire texture cleanly across the tire trail
  if (fireStrip && fireStrip.width > 8 && fireStrip.height > 8) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, groundY - 48, span, 54);
    ctx.clip();

    const drawH = 38;
    const drawW = Math.max(60, Math.round((fireStrip.width / fireStrip.height) * drawH));
    const scrollA = -((timeSec * 140) % drawW);
    const scrollB = -((timeSec * 92 + drawW * 0.42) % drawW);

    // Layer A: primary roaring fire ribbon
    ctx.globalAlpha = 0.92 * alpha;
    for (let tx = x0 + scrollA - drawW; tx < x1 + drawW; tx += drawW * 0.72) {
      const waveH = drawH * (0.86 + Math.sin(timeSec * 14 + tx * 0.04) * 0.16);
      ctx.drawImage(fireStrip, tx, groundY - waveH + 7, drawW, waveH);
    }

    // Layer B: counter-phased glowing tongue variation so tiling never repeats visibly
    ctx.globalAlpha = 0.56 * alpha;
    for (let tx = x0 + scrollB - drawW; tx < x1 + drawW; tx += drawW * 0.85) {
      const waveH = drawH * 1.12 * (0.78 + Math.cos(timeSec * 11 + tx * 0.055) * 0.2);
      ctx.drawImage(fireStrip, tx, groundY - waveH + 8, drawW * 0.92, waveH);
    }
    ctx.restore();
  }

  // Single razor-sharp molten tire contact filament (strictly one narrow line!)
  const trackGrad = ctx.createLinearGradient(x0, groundY, x1, groundY);
  trackGrad.addColorStop(0, `rgba(255, 86, 12, ${0.42 * alpha})`);
  trackGrad.addColorStop(0.55, `rgba(255, 160, 34, ${0.92 * alpha})`);
  trackGrad.addColorStop(0.92, `rgba(255, 232, 132, ${alpha})`);
  trackGrad.addColorStop(1, `rgba(255, 252, 224, ${alpha})`);
  ctx.fillStyle = trackGrad;
  ctx.fillRect(x0, groundY - 2.8, span, 3.8);

  ctx.fillStyle = `rgba(255, 250, 214, ${0.86 * alpha})`;
  ctx.fillRect(x0, groundY - 1.3, span, 1.5);

  ctx.restore();
}

/**
 * Pure visual, silent, click-through 130px taskbar ride overlay.
 * Renders via Three.js WebGL2 PBR / Ray-Marched Fire / Planar Reflection /
 * Instanced Embers & SSS Smoke / ACES Filmic Bloom engine (with automatic 2D fallback).
 * Horizontal travel coordinates directly with real apply/revert progress:
 *   - Launch: Left edge (0%) -> Right edge (100%)
 *   - Exit:   Right edge (0%) -> Left edge (100%)
 */
export default function RiderTaskbarOverlay({
  mode = 'launch',
  phase = 'active',
  progress = null,
  liveStateRef = null,
  runSeq = 0,
  embedded = false,
  paused = false,
  timeScale = 1,
  treadmill = false,
  scrubProgress = null,
  gallopPhaseOverride = null,
  onProgressReport,
  onComplete
}) {
  const hostRef = useRef(null);
  const canvasElRef = useRef(null);
  const phaseRef = useRef(phase);
  const progressRef = useRef(progress);
  const pausedRef = useRef(paused);
  const timeScaleRef = useRef(timeScale);
  const treadmillRef = useRef(treadmill);
  const scrubRef = useRef(scrubProgress);
  const gallopOverrideRef = useRef(gallopPhaseOverride);
  const onProgressReportRef = useRef(onProgressReport);
  const completeAtRef = useRef(null);
  const completeStartProgressRef = useRef(null);
  const onCompleteRef = useRef(onComplete);
  const startTimeRef = useRef(0);

  useEffect(() => { onCompleteRef.current = onComplete; }, [onComplete]);
  useEffect(() => { onProgressReportRef.current = onProgressReport; }, [onProgressReport]);
  useEffect(() => { pausedRef.current = paused; }, [paused]);
  useEffect(() => { timeScaleRef.current = Math.max(0.05, Math.min(2, Number(timeScale) || 1)); }, [timeScale]);
  useEffect(() => { treadmillRef.current = treadmill; }, [treadmill]);
  useEffect(() => { scrubRef.current = scrubProgress; }, [scrubProgress]);
  useEffect(() => { gallopOverrideRef.current = gallopPhaseOverride; }, [gallopPhaseOverride]);

  useEffect(() => {
    progressRef.current = progress;
  }, [progress]);

  useEffect(() => {
    phaseRef.current = phase;
    if (canvasElRef.current) {
      canvasElRef.current.setAttribute('data-ride-phase', phase);
    }
    if (phase === 'complete' && completeAtRef.current === null && startTimeRef.current > 0) {
      completeAtRef.current = performance.now() - startTimeRef.current;
    }
  }, [phase]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    const mountFreshCanvas = (rendererLabel, tierLabel, pctLabel = '0') => {
      const next = document.createElement('canvas');
      next.setAttribute('data-testid', embedded ? 'ride-lab-overlay' : 'ride-taskbar-overlay');
      next.setAttribute('data-ride-mode', mode);
      next.setAttribute('data-ride-phase', phaseRef.current);
      next.setAttribute('data-ride-progress', pctLabel);
      if (rendererLabel) next.setAttribute('data-ride-renderer', rendererLabel);
      if (tierLabel) next.setAttribute('data-ride-tier', tierLabel);
      next.setAttribute('aria-hidden', 'true');
      next.className = 'block w-full h-full pointer-events-none select-none';
      next.style.width = '100%';
      next.style.height = `${RIDE_STRIP_HEIGHT_PX}px`;
      host.innerHTML = '';
      host.appendChild(next);
      canvasElRef.current = next;
      return next;
    };

    // Create a fresh canvas per run so WebGL2 <-> 2D context fallback never conflicts
    let activeCanvas = mountFreshCanvas('', 'full', '0');

    let cancelled = false;
    let cancelFrame = null;
    let vfxEngine = null;
    let ctx2d = null;
    let perfGov = null;
    let currentTier = 'full';
    let fallbackPending = false;
    const reducedMotion = isReducedMotionPreferred();

    const particles = [];
    const smokePuffs = [];
    const hoofprints = [];
    let lastStampX = null;
    let stampParity = 0;
    let lastSpawnSimMs = 0;
    let smoothedProgress = 0;
    let progressVel = 0;
    let simElapsedMs = 0;
    let gallopPhase01 = 0;
    let scrollX = 0;
    let lastReportMs = 0;

    const getDims = () => {
      if (embedded && host) {
        return {
          cssW: Math.max(320, Math.round(host.clientWidth || window.innerWidth)),
          cssH: RIDE_STRIP_HEIGHT_PX
        };
      }
      return {
        cssW: Math.max(320, window.innerWidth),
        cssH: RIDE_STRIP_HEIGHT_PX
      };
    };

    let dims = getDims();
    const applyResize = () => {
      dims = getDims();
      if (vfxEngine) {
        vfxEngine.resize(dims.cssW, dims.cssH);
      } else if (ctx2d) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        activeCanvas.width = Math.round(dims.cssW * dpr);
        activeCanvas.height = Math.round(dims.cssH * dpr);
        ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };
    window.addEventListener('resize', applyResize);

    const switchToCanvas2DFallback = () => {
      if (cancelled || !vfxEngine) return;
      try { vfxEngine.dispose(); } catch {}
      vfxEngine = null;
      currentTier = 'canvas2d';
      fallbackPending = false;
      activeCanvas = mountFreshCanvas('canvas2d', 'canvas2d', String(Math.round(smoothedProgress * 100)));
      ctx2d = activeCanvas.getContext('2d');
      applyResize();
    };

    const loadSprites = async () => {
      if (mode === 'exit') {
        const [mid, gath, ext] = await Promise.all([
          loadCutout(horseMidstanceUrl, { preserveFullFrame: true }),
          loadCutout(horseGatheredUrl, { preserveFullFrame: true }),
          loadCutout(horseExtendedUrl, { preserveFullFrame: true })
        ]);
        return { kind: 'horse', frames: [mid, gath, ext] };
      }
      const bike = await loadCutout(hellcycleUrl, {
        featherRear: true,
        extractFireStrip: true,
        trimGroundRatio: 0.72
      });
      return { kind: 'bike', frames: [bike] };
    };

    const spawnEmber = (x, y, vx, vy, size, lifeMs) => {
      if (particles.length > 220) particles.shift();
      particles.push({
        x, y, vx, vy, size,
        life: lifeMs,
        maxLife: lifeMs,
        hot: Math.random() > 0.34
      });
    };

    const spawnSmoke = (x, y, vx, vy, radius, lifeMs, heat = 0.85) => {
      if (smokePuffs.length > 44) smokePuffs.shift();
      smokePuffs.push({
        x, y, vx, vy, r: radius,
        life: lifeMs,
        maxLife: lifeMs,
        seed: Math.random() * 10,
        rot: Math.random() * Math.PI * 2,
        heat
      });
    };

    completeAtRef.current = phaseRef.current === 'complete' ? 0 : null;
    completeStartProgressRef.current = null;
    startTimeRef.current = performance.now();
    let prevNow = startTimeRef.current;

    loadSprites()
      .then((sprites) => {
        if (cancelled) return;

        // Initialize Three.js WebGL2 PBR/Ray-Marched/Instanced VFX Engine; fallback gracefully to 2D
        if (!reducedMotion) {
          try {
            vfxEngine = createRideVfxEngine(activeCanvas, sprites, {
              onContextLost: () => {
                perfGov?.markContextLost?.();
                fallbackPending = true;
              }
            });
            vfxEngine.resize(dims.cssW, dims.cssH);
            perfGov = createRidePerfGovernor({
              isSoftwareGl: false,
              warmupFrames: 6,
              leanThresholdMs: 22,
              fallbackThresholdMs: 38,
              fallbackConsecutive: 12
            });
            currentTier = vfxEngine.isSoftwareGl ? 'lean' : 'full';
            activeCanvas.setAttribute('data-ride-renderer', 'webgl2');
            activeCanvas.setAttribute('data-ride-tier', currentTier);
          } catch {
            vfxEngine = null;
            currentTier = 'canvas2d';
            ctx2d = activeCanvas.getContext('2d');
            activeCanvas.setAttribute('data-ride-renderer', 'canvas2d');
            activeCanvas.setAttribute('data-ride-tier', 'canvas2d');
            applyResize();
          }
        } else {
          currentTier = 'reduced';
          ctx2d = activeCanvas.getContext('2d');
          activeCanvas.setAttribute('data-ride-renderer', 'reduced');
          activeCanvas.setAttribute('data-ride-tier', 'reduced');
          applyResize();
        }

        let smoothElapsedMs = 0;
        let firstTickSeen = false;
        startTimeRef.current = performance.now();
        prevNow = startTimeRef.current;

        const schedule = (fn) => {
          if (vfxEngine) {
            cancelFrame = vfxEngine.scheduleNextFrame(fn);
          } else {
            const id = requestAnimationFrame(fn);
            cancelFrame = () => cancelAnimationFrame(id);
          }
        };

        const tick = (now) => {
          if (cancelled) return;
          if (!firstTickSeen) {
            firstTickSeen = true;
            startTimeRef.current = now;
            prevNow = now;
            if (phaseRef.current === 'complete' && completeAtRef.current === null) {
              completeAtRef.current = 0;
            }
          }
          const rawDtMs = Math.min(48, Math.max(4, now - prevNow));
          prevNow = now;
          const isPaused = pausedRef.current;
          if (!isPaused) smoothElapsedMs += rawDtMs;

          // Live 3-tier FPS governor (skip artificial software-GL pacing interval so shader visuals stay testable)
          if (fallbackPending && vfxEngine) {
            switchToCanvas2DFallback();
          } else if (vfxEngine && perfGov && !vfxEngine.isSoftwareGl && !isPaused) {
            const nextTier = perfGov.sampleFrameMs(rawDtMs);
            if (nextTier !== currentTier) {
              if (nextTier === 'canvas2d') {
                switchToCanvas2DFallback();
              } else {
                currentTier = nextTier;
                activeCanvas.setAttribute('data-ride-tier', currentTier);
              }
            }
          }

          const isTreadmill = treadmillRef.current;
          const scale = timeScaleRef.current;
          const dtMs = isPaused ? 0 : rawDtMs * scale;
          const dt = dtMs / 1000;
          simElapsedMs += dtMs;
          const timeSec = simElapsedMs / 1000;

          const manualScrub = scrubRef.current;
          const hasScrub = manualScrub !== null && Number.isFinite(Number(manualScrub));
          let targetP = 0;
          let trailAlpha = 1;
          let done = false;

          if (isTreadmill) {
            targetP = 0.5;
            smoothedProgress = 0.5;
            trailAlpha = 1;
          } else if (hasScrub) {
            targetP = Math.max(0, Math.min(1, Number(manualScrub)));
            smoothedProgress = targetP;
            trailAlpha = 1;
          } else {
            const live = liveStateRef?.current;
            const livePhase = (live && live.runSeq === runSeq) ? live.phase : phaseRef.current;
            const liveProg = (live && live.runSeq === runSeq && live.progress !== null) ? live.progress : progressRef.current;
            if (livePhase === 'complete' && completeAtRef.current === null) {
              completeAtRef.current = smoothElapsedMs;
              completeStartProgressRef.current = smoothedProgress;
            }
            const state = computeRideProgress({
              elapsedMs: smoothElapsedMs,
              phase: livePhase,
              completeAtMs: completeAtRef.current,
              targetProgress: liveProg,
              startProgress: livePhase === 'complete' ? completeStartProgressRef.current : null
            });
            targetP = state.progress;
            trailAlpha = state.trailAlpha;
            done = state.done;

            if (!isPaused) {
              // Critically damped spring-velocity smoothing synced to livePhase (never stale phaseRef)
              const dtStep = Math.min(0.05, Math.max(0.004, rawDtMs / 1000));
              const omega = livePhase === 'complete' ? 10.5 : 8.2;
              const diff = targetP - smoothedProgress;
              const accel = (diff * omega * omega) - (2.0 * omega * progressVel);
              progressVel += accel * dtStep;
              smoothedProgress = Math.max(0, Math.min(1, smoothedProgress + progressVel * dtStep));
              // Also keep gentle floor blend for huge frame skips
              const fallback = dampRideProgress(smoothedProgress, targetP, 6.0, dtStep);
              if (Math.abs(fallback - smoothedProgress) > 0.14) smoothedProgress = fallback;
            }
            if (livePhase === 'complete' && targetP >= 0.999 && Math.abs(1 - smoothedProgress) < 0.004) {
              smoothedProgress = 1;
              progressVel = 0;
            }
          }

          const pctInt = Math.round(smoothedProgress * 100);
          activeCanvas.setAttribute('data-ride-progress', String(pctInt));
          if (onProgressReportRef.current && now - lastReportMs > 60) {
            lastReportMs = now;
            onProgressReportRef.current(pctInt);
          }

          const { cssW, cssH } = dims;
          const groundYFromBottom = 16;
          const groundYTopDown = cssH - groundYFromBottom;

          // Scroll cracked asphalt world in treadmill mode (opposite rider travel direction)
          const scrollDeltaPx = isTreadmill && !isPaused
            ? (mode === 'exit' ? -310 * dt : 310 * dt)
            : 0;
          scrollX += scrollDeltaPx;

          // Step particle & smoke physics (frozen cleanly when paused for frame inspection)
          if (dt > 0) {
            for (let i = particles.length - 1; i >= 0; i--) {
              const pt = particles[i];
              pt.life -= dtMs;
              if (pt.life <= 0) { particles.splice(i, 1); continue; }
              pt.x += pt.vx * dt - (isTreadmill ? scrollDeltaPx : 0);
              pt.y += pt.vy * dt;
              pt.vy += 94 * dt;
            }
            for (let i = smokePuffs.length - 1; i >= 0; i--) {
              const s = smokePuffs[i];
              s.life -= dtMs;
              if (s.life <= 0) { smokePuffs.splice(i, 1); continue; }
              s.x += s.vx * dt - (isTreadmill ? scrollDeltaPx : 0);
              s.y += s.vy * dt;
              s.r += 14 * dt;
              s.rot += 0.25 * dt;
            }
          }

          if (reducedMotion && ctx2d) {
            const fade = phaseRef.current === 'complete' ? trailAlpha : Math.min(1, simElapsedMs / 250 + (hasScrub ? 1 : 0));
            const sprite = sprites.frames[0];
            const drawH = cssH - 8;
            const drawW = (sprite.width / sprite.height) * drawH;
            ctx2d.clearRect(0, 0, cssW, cssH);
            ctx2d.save();
            ctx2d.globalAlpha = fade;
            if (sprites.kind === 'bike') {
              drawSingleFireTrack(ctx2d, cssW * 0.16, cssW * 0.52, groundYTopDown, 0, fade, sprite.fireStrip);
              ctx2d.drawImage(sprite.canvas, (cssW - drawW) / 2, groundYTopDown - drawH + 4, drawW, drawH);
            } else {
              for (let i = 0; i < 7; i++) {
                drawHorseshoePrint(ctx2d, cssW * 0.54 + i * 44, groundYTopDown - (i % 2) * 2.5, fade * (1 - i * 0.11), 11, 0, i * 1.7);
              }
              ctx2d.drawImage(sprite.canvas, (cssW - drawW) / 2, groundYTopDown - drawH + 4, drawW, drawH);
            }
            ctx2d.restore();
            if (done && !embedded) { onCompleteRef.current?.(); return; }
            schedule(tick);
            return;
          }

          if (sprites.kind === 'bike') {
            // LAUNCH: Left edge (0%) -> Right edge (100%) — enlarged hero presence inside 130px strip
            const sprite = sprites.frames[0];
            const drawH = Math.round(cssH - 6);
            const drawW = Math.round((sprite.width / sprite.height) * drawH);
            const anchorX = smoothedProgress * cssW;
            const exitPush = (!isTreadmill && !hasScrub && phaseRef.current === 'complete')
              ? Math.max(0, (targetP - 0.92) / 0.08) * (drawW * 0.42)
              : 0;
            const riderX = isTreadmill ? (cssW - drawW) * 0.5 : (anchorX - drawW * 0.70 + exitPush);
            const bounce = Math.sin(timeSec * 36) * 0.7 + Math.sin(timeSec * 19) * 0.45;
            const riderYFromBottom = groundYFromBottom - 4 - bounce;

            // Exact wheel hubs mapped from original sprite fractions accounting for rear crop
            const sScale = drawW / sprite.width;
            const toX = (origFrac) => riderX + (sprite.origWidth * origFrac - sprite.cropOffset.x) * sScale;
            const toYBottom = (origFracTop) => riderYFromBottom + (sprite.cropOffset.y + sprite.height - sprite.origHeight * origFracTop) * sScale;
            const rearWheelX = toX(0.325);
            const rearWheelYBottom = toYBottom(0.768);
            const frontWheelX = toX(0.822);
            const frontWheelYBottom = toYBottom(0.768);
            const wheelR = drawH * 0.165;
            const angle = computeWheelAngle((isTreadmill ? scrollX : (riderX + drawW)), wheelR);
            const trailEnd = Math.min(cssW, Math.max(0, rearWheelX + 6));

            if (!isPaused && simElapsedMs - lastSpawnSimMs > 22 && (isTreadmill || smoothedProgress < 0.995)) {
              lastSpawnSimMs = simElapsedMs;
              spawnSmoke(rearWheelX - 24, groundYTopDown - 14 - Math.random() * 14, -68 - Math.random() * 48, -16 - Math.random() * 20, 14 + Math.random() * 13, 720, 0.92);
              for (let i = 0; i < 4; i++) {
                spawnEmber(
                  rearWheelX - Math.random() * 26,
                  groundYTopDown - 4 - Math.random() * 16,
                  -135 - Math.random() * 195,
                  -22 - Math.random() * 92,
                  1.5 + Math.random() * 1.9,
                  360 + Math.random() * 420
                );
              }
              spawnEmber(
                toX(0.45),
                cssH - toYBottom(0.24) + Math.random() * 8,
                -145 - Math.random() * 105,
                -12 - Math.random() * 26,
                1.2 + Math.random() * 1.5,
                280 + Math.random() * 220
              );
            }

            if (vfxEngine) {
              vfxEngine.renderFrame({
                cssW,
                cssH,
                timeSec,
                trailAlpha,
                groundYFromBottom,
                poseIndex: 0,
                riderX,
                riderYFromBottom,
                drawW,
                drawH,
                riderPitch: 0,
                bobNorm: Math.max(0, Math.min(1, (bounce + 1.2) / 2.4)),
                scrollX: isTreadmill ? scrollX : 0,
                trailEndX: trailEnd,
                wheelRear: [rearWheelX, rearWheelYBottom],
                wheelFront: [frontWheelX, frontWheelYBottom],
                wheelRadius: wheelR,
                wheelAngle: angle,
                hoofprints: [],
                particles,
                smokePuffs,
                leanMode: currentTier === 'lean'
              });
            } else if (ctx2d) {
              ctx2d.clearRect(0, 0, cssW, cssH);
              const spriteYTop = cssH - riderYFromBottom - drawH;
              drawSingleFireTrack(ctx2d, 0, trailEnd, groundYTopDown, timeSec, trailAlpha, sprite.fireStrip);
              for (let i = 0; i < smokePuffs.length; i++) {
                const s = smokePuffs[i];
                drawSoftSmokePuff(ctx2d, s.x, s.y, s.r, (s.life / s.maxLife) * 0.22 * trailAlpha);
              }
              ctx2d.drawImage(sprite.canvas, riderX, spriteYTop, drawW, drawH);
              drawFlamingWheel(ctx2d, rearWheelX, cssH - rearWheelYBottom, wheelR, angle, 0.84 * trailAlpha);
              drawFlamingWheel(ctx2d, frontWheelX, cssH - frontWheelYBottom, wheelR * 0.96, angle, 0.78 * trailAlpha);
            }
          } else {
            // EXIT: Right edge (0%) -> Left edge (100%) with REAL 3D articulated galloping Phantom Horse
            const has3D = Boolean(vfxEngine && vfxEngine.has3DHorse);
            const drawH = Math.round(cssH - 6);
            const fallbackSprite = sprites.frames[0];
            const drawW = Math.round(has3D ? drawH * 1.95 : (fallbackSprite.width / fallbackSprite.height) * drawH);
            const anchorX = (1 - smoothedProgress) * cssW;
            const exitPush = (!isTreadmill && !hasScrub && phaseRef.current === 'complete')
              ? Math.max(0, (targetP - 0.92) / 0.08) * (drawW * 0.42)
              : 0;
            const riderCenterXPx = isTreadmill ? cssW * 0.5 : (anchorX + drawW * 0.14 - exitPush);
            const riderX = riderCenterXPx - drawW * 0.5;

            // Advance continuous 4-beat gallop phase (scrubbable in Test Lab!)
            const phaseOverride = gallopOverrideRef.current;
            if (phaseOverride !== null && Number.isFinite(Number(phaseOverride))) {
              gallopPhase01 = ((Number(phaseOverride) % 1) + 1) % 1;
            } else if (hasScrub && !isTreadmill) {
              // Scrubbing 0 -> 1 steps through ~3.5 full gallop cycles for inspecting every stride!
              gallopPhase01 = ((smoothedProgress * 3.5) % 1 + 1) % 1;
            } else if (!isPaused) {
              gallopPhase01 = (gallopPhase01 + dt * 2.15) % 1;
            }

            let bobNorm = 0;
            let riderPitch = 0;
            let poseIdx2D = 0;

            if (has3D) {
              // Scroll existing hoofprints rightward under the horse in treadmill mode
              if (isTreadmill && scrollDeltaPx !== 0) {
                for (let i = 0; i < hoofprints.length; i++) {
                  hoofprints[i].x -= scrollDeltaPx;
                }
              }

              const horseState = vfxEngine.updateHorsePose({
                cssW,
                cssH,
                groundYFromBottom,
                riderCenterXPx,
                gallopPhase01,
                timeSec,
                trailAlpha
              });
              if (horseState) {
                bobNorm = horseState.pose.airborneNorm;
                // Detect exact downward hoof-strike moments and emit craters at projected hoof X/Y!
                if (!isPaused) {
                  const strikes = detectHoofStrikes(horseState.prevGrounded, horseState.pose.legs);
                  for (let s = 0; s < strikes.length; s++) {
                    const legKey = strikes[s];
                    const hp = horseState.hoovesPx[legKey];
                    if (hp && hp.x > -24 && hp.x < cssW + 24 && !hoofprints.some((p) => Math.abs(p.x - hp.x) < 36)) {
                      hoofprints.push({
                        x: hp.x,
                        y: groundYTopDown - (legKey.endsWith('L') ? 1.8 : -0.6),
                        life: 1,
                        maxLife: 4800,
                        size: legKey.startsWith('fore') ? 11.4 : 10.6,
                        seed: Math.random() * 12 + s * 3.1
                      });
                      for (let i = 0; i < 6; i++) {
                        spawnEmber(
                          hp.x + (Math.random() - 0.5) * 14,
                          groundYTopDown - 2,
                          72 + Math.random() * 135,
                          -36 - Math.random() * 94,
                          1.4 + Math.random() * 2.0,
                          380 + Math.random() * 440
                        );
                      }
                    }
                  }
                  if (hoofprints.length > 24) hoofprints.splice(0, hoofprints.length - 24);
                }

                // Rhythmically stamp distinct movie-style fiery horseshoe prints along the trail behind the horse
                // (prevents overlapping clusters that blow out into yellow blobs and keeps treadmill mode alive!)
                if (!isPaused && !hasScrub) {
                  const leadX = riderCenterXPx + 58;
                  let minStampedX = Infinity;
                  for (let i = 0; i < hoofprints.length; i++) {
                    if (hoofprints[i].x < minStampedX) minStampedX = hoofprints[i].x;
                  }
                  const trailEndX = Math.min(cssW - 14, cssW * 0.96);
                  const stepPx = 68;
                  if (isTreadmill) {
                    if (minStampedX === Infinity || minStampedX > leadX + stepPx) {
                      hoofprints.push({
                        x: leadX,
                        y: groundYTopDown - (stampParity % 2 ? 2.2 : -0.6),
                        life: 1.0,
                        maxLife: 3400,
                        size: 11,
                        seed: stampParity * 2.3 + 0.5
                      });
                      stampParity++;
                      if (hoofprints.length > 14) hoofprints.splice(0, hoofprints.length - 14);
                    }
                  } else if (smoothedProgress > 0.04 && (minStampedX === Infinity || minStampedX - leadX >= stepPx)) {
                    const startX = minStampedX === Infinity ? trailEndX : Math.min(trailEndX, minStampedX - stepPx);
                    for (let sx = startX; sx >= leadX; sx -= stepPx) {
                      const distFrac = Math.min(1, Math.max(0, (sx - leadX) / Math.max(180, cssW * 0.72)));
                      hoofprints.push({
                        x: sx,
                        y: groundYTopDown - (stampParity % 2 ? 2.2 : -0.6),
                        life: Math.max(0.24, 1 - distFrac * 0.68),
                        maxLife: 4600,
                        size: stampParity % 2 ? 11.2 : 10.6,
                        seed: stampParity * 2.4 + 0.7
                      });
                      stampParity++;
                    }
                    if (hoofprints.length > 16) hoofprints.splice(0, hoofprints.length - 16);
                  }
                }

                // When scrubbing backwards/forwards, seed realistic trailing crater line behind horse
                if (hasScrub && !isTreadmill && hoofprints.length < 4) {
                  for (let k = 0; k < 8; k++) {
                    const sx = riderCenterXPx + 56 + k * 74;
                    if (sx < cssW - 12) {
                      hoofprints.push({
                        x: sx,
                        y: groundYTopDown - (k % 2 ? 1.6 : -0.6),
                        life: Math.max(0.22, 1 - k * 0.1),
                        maxLife: 4800,
                        size: 11,
                        seed: k * 2.7
                      });
                    }
                  }
                }
              }
            } else {
              // Graceful 2D fallback (3-pose flipbook)
              const gallop = sampleGallopPose(simElapsedMs, 380);
              poseIdx2D = gallop.poseIndex;
              riderPitch = gallop.pitchRad;
              bobNorm = Math.max(0, Math.min(1, -gallop.yBobPx / 6.0));
              const hoofWorldX = riderX + drawW * 0.44;
              if (lastStampX === null && smoothedProgress > 0.01) lastStampX = hoofWorldX;
              const stepPx = 94 + Math.round(hash1(stampParity * 7.3) * 28);
              while (!isPaused && lastStampX !== null && lastStampX - hoofWorldX >= stepPx && lastStampX > 0 && lastStampX < cssW + 18) {
                lastStampX -= stepPx;
                hoofprints.push({
                  x: lastStampX,
                  y: groundYTopDown - (stampParity % 2 ? 2.4 : -0.5),
                  life: 1,
                  maxLife: 4600,
                  size: 11,
                  seed: stampParity * 2.13
                });
                stampParity++;
              }
            }

            // Age hoofprints smoothly
            if (dtMs > 0) {
              for (let i = hoofprints.length - 1; i >= 0; i--) {
                const hp = hoofprints[i];
                hp.life -= dtMs / hp.maxLife;
                if (hp.life <= 0 || hp.x > cssW + 80) hoofprints.splice(i, 1);
              }
            }

            if (!isPaused && simElapsedMs - lastSpawnSimMs > 28 && (isTreadmill || smoothedProgress < 0.995)) {
              lastSpawnSimMs = simElapsedMs;
              spawnSmoke(riderCenterXPx + drawW * 0.24, groundYTopDown - 14 - Math.random() * 14, 62 + Math.random() * 42, -14 - Math.random() * 16, 12 + Math.random() * 12, 680, 0.78);
              spawnEmber(
                riderCenterXPx + drawW * 0.30,
                groundYTopDown - drawH * 0.56 + (Math.random() - 0.5) * 14,
                108 + Math.random() * 140,
                -16 - Math.random() * 44,
                1.3 + Math.random() * 1.8,
                340 + Math.random() * 320
              );
              spawnEmber(
                riderCenterXPx - drawW * 0.06,
                groundYTopDown - drawH * 0.84 + Math.random() * 8,
                96 + Math.random() * 92,
                -10 - Math.random() * 20,
                1.1 + Math.random() * 1.4,
                250 + Math.random() * 220
              );
            }

            if (vfxEngine) {
              vfxEngine.renderFrame({
                cssW,
                cssH,
                timeSec,
                trailAlpha,
                groundYFromBottom,
                poseIndex: poseIdx2D,
                riderX,
                riderYFromBottom: groundYFromBottom,
                drawW,
                drawH,
                riderPitch,
                bobNorm,
                scrollX: isTreadmill ? scrollX : 0,
                trailEndX: 0,
                hoofprints,
                particles,
                smokePuffs,
                leanMode: currentTier === 'lean'
              });
            } else if (ctx2d) {
              const sprite = sprites.frames[poseIdx2D];
              const spriteYTop = groundYTopDown - drawH + 4;
              ctx2d.clearRect(0, 0, cssW, cssH);
              ctx2d.save();
              ctx2d.globalCompositeOperation = 'screen';
              for (let i = 0; i < hoofprints.length; i++) {
                const hp = hoofprints[i];
                drawHorseshoePrint(ctx2d, hp.x, hp.y, hp.life * trailAlpha, hp.size, timeSec, hp.seed);
              }
              ctx2d.restore();
              for (let i = 0; i < smokePuffs.length; i++) {
                const s = smokePuffs[i];
                drawSoftSmokePuff(ctx2d, s.x, s.y, s.r, (s.life / s.maxLife) * 0.19 * trailAlpha);
              }
              ctx2d.save();
              const pivX = riderX + drawW * 0.42;
              const pivY = spriteYTop + drawH * 0.54;
              ctx2d.translate(pivX, pivY);
              ctx2d.rotate(riderPitch);
              ctx2d.drawImage(sprite.canvas, riderX - pivX, spriteYTop - pivY, drawW, drawH);
              ctx2d.restore();
            }
          }

          if (ctx2d && !vfxEngine) {
            ctx2d.save();
            ctx2d.globalCompositeOperation = 'screen';
            ctx2d.lineCap = 'round';
            for (let i = 0; i < particles.length; i++) {
              const pt = particles[i];
              const t = pt.life / pt.maxLife;
              ctx2d.strokeStyle = pt.hot
                ? `rgba(255, 232, 138, ${t * trailAlpha})`
                : `rgba(255, 114, 20, ${t * trailAlpha})`;
              ctx2d.lineWidth = Math.max(1.0, pt.size * (0.5 + t * 0.5));
              ctx2d.beginPath();
              ctx2d.moveTo(pt.x, pt.y);
              ctx2d.lineTo(pt.x - pt.vx * 0.038, pt.y - pt.vy * 0.038);
              ctx2d.stroke();
            }
            ctx2d.restore();
          }

          if (done && !embedded && !isTreadmill && !hasScrub) {
            if (vfxEngine) vfxEngine.clear();
            else if (ctx2d) ctx2d.clearRect(0, 0, cssW, cssH);
            onCompleteRef.current?.();
            return;
          }
          schedule(tick);
        };

        schedule(tick);
      })
      .catch(() => {
        if (!cancelled) onCompleteRef.current?.();
      });

    return () => {
      cancelled = true;
      window.removeEventListener('resize', applyResize);
      if (typeof cancelFrame === 'function') cancelFrame();
      if (vfxEngine) {
        try { vfxEngine.dispose(); } catch {}
        vfxEngine = null;
      }
      canvasElRef.current = null;
      host.innerHTML = '';
    };
  }, [mode, runSeq, embedded, liveStateRef]);

  return (
    <div
      ref={hostRef}
      className={embedded
        ? 'relative w-full pointer-events-none select-none overflow-hidden'
        : 'fixed bottom-0 inset-x-0 pointer-events-none select-none z-[9999]'}
      style={{ height: `${RIDE_STRIP_HEIGHT_PX}px` }}
    />
  );
}
