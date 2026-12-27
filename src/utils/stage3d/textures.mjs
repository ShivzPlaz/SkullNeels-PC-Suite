/**
 * Deterministic Offline Procedural 3D PBR Texture Generators (DataTexture)
 * Supports all 8 surface finishes referenced by THEME_3D_PROFILES.
 */

import { DataTexture, LinearFilter, NoColorSpace, RGBAFormat, RepeatWrapping } from 'three/webgpu';
import {
  fbm2D,
  generateAoMapData,
  generateCausticsMapData,
  generateFlowMapData,
  generateNormalMapData,
  generateRoughnessMapData,
  mulberry32,
  ridged2D
} from './proceduralNoise.mjs';

function makeDataTex(data, size, repeat = 3, isLinear = true) {
  const tex = new DataTexture(data, size, size, RGBAFormat);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.anisotropy = 8;
  if (isLinear) {
    tex.colorSpace = NoColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

function buildMapsFromHeight(height, size, roughBase, roughSpan, repeat = 3, aoStrength = 0.85) {
  const normalData = generateNormalMapData(height, size, 2.6);
  const roughData = generateRoughnessMapData(height, size, roughBase, roughSpan);
  const aoData = generateAoMapData(height, size, aoStrength);

  return {
    normalMap: makeDataTex(normalData, size, repeat, true),
    roughnessMap: makeDataTex(roughData, size, repeat, true),
    aoMap: makeDataTex(aoData, size, repeat, true)
  };
}

function makeBrushed(size = 128) {
  const rand = mulberry32(90210);
  const h = new Float32Array(size * size);
  const rows = new Float32Array(size);
  for (let y = 0; y < size; y++) rows[y] = (rand() - 0.5) * 0.72 + Math.sin(y * 0.45) * 0.24;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const micro = fbm2D(x / size, y / size, { octaves: 3, basePeriod: 8, seed: 121 });
      h[y * size + x] = Math.max(
        0,
        Math.min(1, 0.46 + (Math.sin(x * 0.1 + rows[y] * 4) * 0.22 + rows[y] * 0.58) * 0.42 + (micro - 0.5) * 0.2)
      );
    }
  }
  return buildMapsFromHeight(h, size, 128, 96, 3, 0.72);
}

function makeCarbonWeave(size = 128) {
  const h = new Float32Array(size * size);
  const cell = 16;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tx = Math.floor(x / cell);
      const ty = Math.floor(y / cell);
      const lx = (x % cell) / cell;
      const ly = (y % cell) / cell;
      const isWarp = ((tx + ty) & 1) === 0;
      const profile = isWarp ? Math.sin(ly * Math.PI) : Math.sin(lx * Math.PI);
      const fiber = isWarp ? Math.sin(x * 1.4) * 0.08 : Math.sin(y * 1.4) * 0.08;
      h[y * size + x] = Math.max(0, Math.min(1, 0.22 + profile * 0.68 + fiber));
    }
  }
  return buildMapsFromHeight(h, size, 112, 112, 4, 1.05);
}

function makeVolcanicBasalt(size = 128) {
  const rand = mulberry32(424242);
  const h = new Float32Array(size * size);
  const pts = [];
  for (let i = 0; i < 20; i++) pts.push([rand() * size, rand() * size]);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let d1 = 1e9;
      let d2 = 1e9;
      for (const [px, py] of pts) {
        let dx = Math.abs(x - px);
        let dy = Math.abs(y - py);
        if (dx > size / 2) dx = size - dx;
        if (dy > size / 2) dy = size - dy;
        const d = Math.hypot(dx, dy);
        if (d < d1) { d2 = d1; d1 = d; }
        else if (d < d2) { d2 = d; }
      }
      const edge = d2 - d1;
      const crag = ridged2D(x / size, y / size, { octaves: 3, basePeriod: 6, seed: 404 });
      h[y * size + x] = edge < 2.6 ? 0.04 : Math.max(0.24, Math.min(1.0, 0.62 + crag * 0.26 + Math.min(0.22, edge * 0.014)));
    }
  }
  return buildMapsFromHeight(h, size, 180, 72, 2, 1.2);
}

function makeHexGrid(size = 128) {
  const h = new Float32Array(size * size);
  const s = 18;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = x / s;
      const gy = y / (s * 0.866);
      const row = Math.floor(gy);
      const ox = gx - (row % 2 === 1 ? 0.5 : 0);
      const fx = ox - Math.round(ox);
      const fy = gy - Math.round(gy);
      const dist = Math.hypot(fx, fy);
      h[y * size + x] = dist > 0.42 ? 0.84 : 0.24 + Math.max(0, 0.42 - dist) * 0.84;
    }
  }
  return buildMapsFromHeight(h, size, 126, 98, 4, 0.96);
}

function makeHalftone(size = 128) {
  const h = new Float32Array(size * size);
  const step = 12;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cx = (x % step) / step - 0.5;
      const cy = (y % step) / step - 0.5;
      const d = Math.hypot(cx, cy);
      h[y * size + x] = d < 0.30 ? 0.86 : 0.24;
    }
  }
  return buildMapsFromHeight(h, size, 130, 82, 4, 0.88);
}

function makeFrost(size = 128) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      h[y * size + x] = Math.max(
        0.08,
        Math.min(0.95, fbm2D(x / size, y / size, { octaves: 4, basePeriod: 8, seed: 7711 }))
      );
    }
  }
  return buildMapsFromHeight(h, size, 148, 72, 3, 0.65);
}

function makeSmooth(size = 64, roughBase = 45) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      h[y * size + x] = 0.48 + (fbm2D(x / size, y / size, { octaves: 2, basePeriod: 4, seed: 303 }) - 0.5) * 0.06;
    }
  }
  return buildMapsFromHeight(h, size, roughBase, 16, 2, 0.35);
}

export function createTextureBank() {
  const bank = {
    brushed: makeBrushed(128),
    carbon: makeCarbonWeave(128),
    basalt: makeVolcanicBasalt(128),
    hex: makeHexGrid(128),
    halftone: makeHalftone(128),
    frost: makeFrost(128),
    ceramic: makeSmooth(64, 52),
    mirror: makeSmooth(64, 24)
  };

  const optical = {
    causticsMap: makeDataTex(generateCausticsMapData(128, 6, 313), 128, 2, true),
    flowMap: makeDataTex(generateFlowMapData(128, 4, 557), 128, 1, true)
  };

  return {
    bank,
    optical,
    dispose() {
      for (const pair of Object.values(bank)) {
        pair.normalMap?.dispose?.();
        pair.roughnessMap?.dispose?.();
        pair.aoMap?.dispose?.();
      }
      optical.causticsMap?.dispose?.();
      optical.flowMap?.dispose?.();
    }
  };
}
