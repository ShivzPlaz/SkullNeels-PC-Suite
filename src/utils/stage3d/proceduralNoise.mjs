/**
 * Pure, Deterministic Procedural Noise, PBR Map, Flow Map, Caustics,
 * HDRI Sky Radiance & ACES Filmic Tone-Mapping Library.
 *
 * Zero DOM / Three.js imports so Node `node:test` can verify every mathematical
 * invariant directly.
 */

export function clamp01(v) {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function hexToRgb01(hex, fallback = [1, 1, 1]) {
  if (typeof hex !== 'string') return fallback.slice();
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return fallback.slice();
  const n = parseInt(clean, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function rgb01ToHex(r, g, b) {
  const toByte = (v) => Math.max(0, Math.min(255, Math.round(clamp01(v) * 255)));
  return (
    '#' +
    [toByte(r), toByte(g), toByte(b)]
      .map((c) => c.toString(16).padStart(2, '0'))
      .join('')
  );
}

export function mulberry32(seed = 1337) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashPeriodic2D(ix, iy, periodX, periodY, seed) {
  const px = ((ix % periodX) + periodX) % periodX;
  const py = ((iy % periodY) + periodY) % periodY;
  let h = (px * 374761393 + py * 668265263 + (seed | 0) * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Seamless tileable 2D value noise in [0, 1].
 */
export function valueNoise2D(u, v, period = 8, seed = 101) {
  const p = Math.max(1, Math.round(period));
  const x = u * p;
  const y = v * p;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = fade(x - x0);
  const fy = fade(y - y0);

  const n00 = hashPeriodic2D(x0, y0, p, p, seed);
  const n10 = hashPeriodic2D(x0 + 1, y0, p, p, seed);
  const n01 = hashPeriodic2D(x0, y0 + 1, p, p, seed);
  const n11 = hashPeriodic2D(x0 + 1, y0 + 1, p, p, seed);

  return lerp(lerp(n00, n10, fx), lerp(n01, n11, fx), fy);
}

/**
 * Seamless tileable Fractional Brownian Motion (FBM) in [0, 1].
 */
export function fbm2D(u, v, { octaves = 4, basePeriod = 4, lacunarity = 2, gain = 0.5, seed = 101 } = {}) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let period = Math.max(1, Math.round(basePeriod));
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2D(u, v, period, seed + i * 37) * amp;
    norm += amp;
    amp *= gain;
    period = Math.max(1, Math.round(period * lacunarity));
  }
  return norm > 0 ? clamp01(sum / norm) : 0;
}

/**
 * Seamless tileable ridged multifractal noise in [0, 1].
 */
export function ridged2D(u, v, { octaves = 4, basePeriod = 4, seed = 211 } = {}) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let period = Math.max(1, Math.round(basePeriod));
  for (let i = 0; i < octaves; i++) {
    const n = valueNoise2D(u, v, period, seed + i * 53);
    const ridge = 1 - Math.abs(n * 2 - 1);
    sum += ridge * ridge * amp;
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return norm > 0 ? clamp01(sum / norm) : 0;
}

/**
 * Seamless tileable Voronoi cellular distance helper returning { f1, f2, edge }.
 */
export function voronoi2D(u, v, cells = 6, seed = 313) {
  const c = Math.max(2, Math.round(cells));
  const gx = u * c;
  const gy = v * c;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;

  let f1 = 1e9;
  let f2 = 1e9;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const rx = hashPeriodic2D(ix + dx, iy + dy, c, c, seed);
      const ry = hashPeriodic2D(ix + dx, iy + dy, c, c, seed + 97);
      const px = dx + rx - fx;
      const py = dy + ry - fy;
      const d = Math.hypot(px, py);
      if (d < f1) {
        f2 = f1;
        f1 = d;
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  const edge = Math.max(0, f2 - f1);
  return { f1, f2, edge };
}

/**
 * Water / optical caustics interference intensity in [0, 1].
 */
export function voronoiCaustic2D(u, v, cells = 6, seed = 313) {
  const a = voronoi2D(u, v, cells, seed);
  const b = voronoi2D(u + 0.37, v + 0.61, cells * 2, seed + 709);
  const ridgeA = Math.pow(clamp01(1 - a.edge * 2.35), 2.4);
  const ridgeB = Math.pow(clamp01(1 - b.edge * 2.8), 2.6) * 0.55;
  return clamp01(ridgeA * 0.85 + ridgeB * 0.65);
}

/**
 * Builds an OpenGL tangent-space unit normal map (Uint8 RGBA) from a scalar height field [0,1].
 */
export function generateNormalMapData(height, size, strength = 2.4) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      // Sobel 3x3 gradient for crisp artifact-free micro-bevels
      const tl = height[ym * size + xm];
      const tc = height[ym * size + x];
      const tr = height[ym * size + xp];
      const ml = height[y * size + xm];
      const mr = height[y * size + xp];
      const bl = height[yp * size + xm];
      const bc = height[yp * size + x];
      const br = height[yp * size + xp];

      const gx = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
      const gy = (bl + 2 * bc + br) - (tl + 2 * tc + tr);
      const nx = -gx * strength * 0.25;
      const ny = -gy * strength * 0.25;
      const nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);

      const p = (y * size + x) * 4;
      data[p] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      data[p + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      data[p + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      data[p + 3] = 255;
    }
  }
  return data;
}

/**
 * Builds a linear roughness map (Uint8 RGBA grayscale) from a height field [0,1].
 */
export function generateRoughnessMapData(height, size, roughBase = 120, roughSpan = 96) {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const r = Math.max(12, Math.min(255, Math.round(roughBase + height[i] * roughSpan)));
    const p = i * 4;
    data[p] = r;
    data[p + 1] = r;
    data[p + 2] = r;
    data[p + 3] = 255;
  }
  return data;
}

/**
 * Builds a linear cavity Ambient Occlusion (AO) map (Uint8 RGBA) from a height field [0,1].
 * Crevices surrounded by higher neighbors darken smoothly to ground recessed micro-detail.
 */
export function generateAoMapData(height, size, strength = 0.85) {
  const data = new Uint8Array(size * size * 4);
  const dirs = [
    [-1, 0], [1, 0], [0, -1], [0, 1],
    [-2, -2], [2, -2], [-2, 2], [2, 2]
  ];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const h0 = height[y * size + x];
      let occ = 0;
      for (const [dx, dy] of dirs) {
        const sx = (x + dx + size) % size;
        const sy = (y + dy + size) % size;
        const diff = height[sy * size + sx] - h0;
        if (diff > 0) occ += diff;
      }
      const ao = clamp01(1 - (occ / dirs.length) * strength * 2.4);
      const byte = Math.max(48, Math.min(255, Math.round(ao * 255)));
      const p = (y * size + x) * 4;
      data[p] = byte;
      data[p + 1] = byte;
      data[p + 2] = byte;
      data[p + 3] = 255;
    }
  }
  return data;
}

/**
 * Builds a seamless dual-octave water/optical caustics DataTexture buffer (Uint8 RGBA).
 */
export function generateCausticsMapData(size = 128, cells = 6, seed = 313) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const c = voronoiCaustic2D(u, v, cells, seed);
      const val = Math.round(clamp01(c) * 255);
      // Slight spectral chromatic dispersion across RGB channels for optical realism
      const rShift = voronoiCaustic2D(u + 0.006, v, cells, seed);
      const bShift = voronoiCaustic2D(u - 0.006, v + 0.004, cells, seed);
      const p = (y * size + x) * 4;
      data[p] = Math.round(clamp01(rShift) * 255);
      data[p + 1] = val;
      data[p + 2] = Math.round(clamp01(bShift) * 255);
      data[p + 3] = 255;
    }
  }
  return data;
}

/**
 * Builds a seamless divergence-free curl-noise 2D flow map (Uint8 RGBA).
 * RG channels encode normalized velocity vector [-1, 1] -> [0, 255].
 * B channel encodes flow magnitude in [0, 255].
 */
export function generateFlowMapData(size = 128, basePeriod = 4, seed = 557) {
  const data = new Uint8Array(size * size * 4);
  const eps = 1 / size;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const nRight = fbm2D(u + eps, v, { octaves: 3, basePeriod, seed });
      const nLeft = fbm2D(u - eps, v, { octaves: 3, basePeriod, seed });
      const nUp = fbm2D(u, v + eps, { octaves: 3, basePeriod, seed });
      const nDown = fbm2D(u, v - eps, { octaves: 3, basePeriod, seed });

      // Curl of scalar potential psi: (dpsi/dy, -dpsi/dx)
      const dx = (nUp - nDown) / (2 * eps);
      const dy = -(nRight - nLeft) / (2 * eps);
      const mag = Math.hypot(dx, dy);
      const nx = mag > 1e-6 ? dx / mag : 0;
      const ny = mag > 1e-6 ? dy / mag : 0;
      const normMag = clamp01(mag / 8.0);

      const p = (y * size + x) * 4;
      data[p] = Math.round((nx * 0.5 + 0.5) * 255);
      data[p + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[p + 2] = Math.round(normMag * 255);
      data[p + 3] = 255;
    }
  }
  return data;
}

/**
 * Narkowicz ACES Filmic Tone Mapping approximation (scalar in [0, 1]).
 */
export function acesFilmicScalar(x) {
  const v = Math.max(0, Number.isFinite(x) ? x : 0);
  const a = 2.51;
  const b = 0.03;
  const c = 2.43;
  const d = 0.59;
  const e = 0.14;
  return clamp01((v * (a * v + b)) / (v * (c * v + d) + e));
}

export function acesFilmicRgb(r, g, b, exposure = 1.0) {
  const exp = Math.max(0.01, Number.isFinite(exposure) ? exposure : 1.0);
  return [
    acesFilmicScalar(r * exp),
    acesFilmicScalar(g * exp),
    acesFilmicScalar(b * exp)
  ];
}

/**
 * Generates linear HDR equirectangular sky radiance data (Float32Array RGBA).
 * Combines theme-colored atmospheric zenith/horizon scattering, procedural noise clouds,
 * dual softbox studio reflection panels, and a directional key specular sun lobe.
 */
export function generateHdriSkyData(width = 128, height = 64, profile = {}) {
  const data = new Float32Array(width * height * 4);
  const isLight = Boolean(profile?.isLight);
  const coreRgb = hexToRgb01(profile?.coreColor, [1.0, 0.45, 0.15]);
  const secRgb = hexToRgb01(profile?.secondaryColor, [0.13, 0.95, 0.77]);
  const keyRgb = hexToRgb01(profile?.keyColor, [1.0, 0.97, 0.92]);

  const zenith = isLight ? [0.68, 0.78, 0.94] : [0.04, 0.07, 0.14];
  const ground = isLight ? [0.26, 0.30, 0.38] : [0.02, 0.03, 0.06];
  const horizon = isLight
    ? [lerp(0.88, coreRgb[0], 0.18), lerp(0.91, coreRgb[1], 0.18), lerp(0.96, coreRgb[2], 0.18)]
    : [lerp(0.10, coreRgb[0], 0.28), lerp(0.12, coreRgb[1], 0.28), lerp(0.18, coreRgb[2], 0.28)];

  // Key sun direction normalized
  const sunDirX = 0.56;
  const sunDirY = 0.62;
  const sunDirZ = 0.55;
  const sunInv = 1 / Math.hypot(sunDirX, sunDirY, sunDirZ);
  const sx = sunDirX * sunInv;
  const sy = sunDirY * sunInv;
  const sz = sunDirZ * sunInv;

  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const phi = v * Math.PI; // 0 = zenith (+Y), PI = nadir (-Y)
    const sinPhi = Math.sin(phi);
    const dy = Math.cos(phi);

    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const theta = u * Math.PI * 2;
      const dx = sinPhi * Math.cos(theta);
      const dz = sinPhi * Math.sin(theta);

      let r;
      let g;
      let b;
      if (dy >= 0) {
        const t = Math.pow(dy, 0.65);
        r = lerp(horizon[0], zenith[0], t);
        g = lerp(horizon[1], zenith[1], t);
        b = lerp(horizon[2], zenith[2], t);
        // Subtle procedural atmospheric cloud scatter
        const cloud = fbm2D(u, v, { octaves: 3, basePeriod: 6, seed: 809 });
        const cloudMask = Math.max(0, 1 - dy * 1.15) * Math.max(0, cloud - 0.35);
        r += cloudMask * (isLight ? 0.35 : 0.18) * (0.65 + coreRgb[0] * 0.35);
        g += cloudMask * (isLight ? 0.35 : 0.18) * (0.65 + coreRgb[1] * 0.35);
        b += cloudMask * (isLight ? 0.35 : 0.18) * (0.65 + coreRgb[2] * 0.35);
      } else {
        const t = Math.pow(Math.min(1, -dy), 0.7);
        r = lerp(horizon[0] * 0.7, ground[0], t);
        g = lerp(horizon[1] * 0.7, ground[1], t);
        b = lerp(horizon[2] * 0.7, ground[2], t);
      }

      // Studio softbox ribbon A (primary theme accent rim reflection)
      const boxA =
        Math.exp(-Math.pow((dx + 0.72) / 0.28, 2)) *
        Math.exp(-Math.pow((dy - 0.36) / 0.22, 2)) *
        (dz < 0.2 ? 1 : 0.2);
      // Studio softbox ribbon B (secondary theme rim reflection)
      const boxB =
        Math.exp(-Math.pow((dx - 0.74) / 0.26, 2)) *
        Math.exp(-Math.pow((dy - 0.22) / 0.24, 2)) *
        (dz < 0.3 ? 1 : 0.25);

      // Overhead crisp studio strip light for metallic bevels
      const overhead = Math.exp(-Math.pow((dy - 0.92) / 0.18, 2)) * (isLight ? 1.8 : 1.35);

      // Directional HDR sun / key specular lobe
      const sunDot = Math.max(0, dx * sx + dy * sy + dz * sz);
      const sunLobe = Math.pow(sunDot, 48) * (isLight ? 6.5 : 5.2) + Math.pow(sunDot, 6) * 0.48;

      const rimGain = isLight ? 1.4 : 2.1;
      r += boxA * coreRgb[0] * rimGain + boxB * secRgb[0] * rimGain * 0.85 + overhead + sunLobe * keyRgb[0];
      g += boxA * coreRgb[1] * rimGain + boxB * secRgb[1] * rimGain * 0.85 + overhead + sunLobe * keyRgb[1];
      b += boxA * coreRgb[2] * rimGain + boxB * secRgb[2] * rimGain * 0.85 + overhead + sunLobe * keyRgb[2];

      const p = (y * width + x) * 4;
      data[p] = Math.max(0, r);
      data[p + 1] = Math.max(0, g);
      data[p + 2] = Math.max(0, b);
      data[p + 3] = 1.0;
    }
  }
  return data;
}

const FLUID_CAUSTIC_THEMES = new Set([
  'glass-clear-milk',
  'glass-smoked-satin',
  'glass-mica-milk',
  'ironman-jarvis',
  'ironman-mark85',
  'cyberpunk',
  'white-ruby',
  'gold-sovereign'
]);

/**
 * Pure deterministic optical & color-grading profile resolver for all 18 themes.
 * Keeps every technique calibrated per theme so dark neon, warm obsidian, and light
 * porcelain themes all maintain refined cinema-grade contrast.
 */
export function computeThemeColorGrade(profile = {}) {
  const id = profile?.id || 'forged-carbon';
  const isLight = Boolean(profile?.isLight);
  const isFluid = FLUID_CAUSTIC_THEMES.has(id);
  const isPhosphor = profile?.wireframeMode === 'phosphor';
  const isHolo = profile?.wireframeMode === 'holo';
  const isVolcanic = id === 'doomsday-volcanic';
  const isCyber = id === 'cyberpunk' || id === 'spiderman-spiderverse';

  const coreRgb = hexToRgb01(profile?.coreColor, [1, 0.44, 0.14]);
  const secRgb = hexToRgb01(profile?.secondaryColor, [0.13, 0.95, 0.77]);

  return {
    id,
    isLight,
    toneMapping: 'ACESFilmicToneMapping',
    exposure: isLight
      ? Math.max(0.96, Math.min(1.06, (profile?.exposure || 1.0)))
      : Math.max(0.98, Math.min(1.08, (profile?.exposure || 1.04) * 0.98)),
    bloomThreshold: isLight ? 0.98 : isVolcanic || isPhosphor ? 0.90 : 0.94,
    bloomStrength: isLight ? 0.16 : isCyber ? 0.30 : isPhosphor || isHolo ? 0.28 : 0.22,
    bloomRadius: isLight ? 0.28 : 0.34,
    contrast: isLight ? 1.04 : isVolcanic ? 1.12 : 1.09,
    saturation: isLight ? 1.04 : isCyber ? 1.12 : isPhosphor ? 1.08 : 1.06,
    liftRgb: isLight
      ? [0.006, 0.008, 0.012]
      : [coreRgb[0] * 0.006, coreRgb[1] * 0.006, coreRgb[2] * 0.009],
    gainRgb: isLight
      ? [1.0, 1.0, 1.01]
      : [0.98 + coreRgb[0] * 0.04, 0.98 + secRgb[1] * 0.03, 0.99 + secRgb[2] * 0.04],
    vignetteStrength: isLight ? 0.14 : 0.32,
    filmGrainOpacity: isLight ? 0.018 : 0.028,
    causticsIntensity: isFluid ? (isLight ? 0.16 : 0.26) : isVolcanic ? 0.20 : 0.14,
    causticsSpeed: isFluid ? 0.22 : isCyber ? 0.28 : 0.16,
    flowStrength: isFluid ? 0.10 : isVolcanic ? 0.12 : 0.07,
    volumetricIntensity: isLight ? 0.05 : isHolo || isCyber ? 0.10 : 0.08,
    fresnelPower: isLight ? 3.4 : 3.0,
    fresnelIntensity: isLight ? 0.30 : 0.48,
    sssIntensity: isFluid ? 0.32 : isVolcanic ? 0.28 : 0.18,
    reflectionStrength: isLight ? 0.24 : (profile?.textureMode === 'mirror' ? 0.44 : 0.32),
    motionBlurGain: isCyber ? 0.14 : 0.10,
    accentHex: profile?.coreColor || '#ff7024',
    secondaryHex: profile?.secondaryColor || '#22f3c4'
  };
}
