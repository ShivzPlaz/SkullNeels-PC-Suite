'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const readText = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

async function loadNoise() {
  return import(pathToFileURL(path.join(ROOT, 'src/utils/stage3d/proceduralNoise.mjs')).href);
}

async function loadProfiles() {
  return import(pathToFileURL(path.join(ROOT, 'src/themes/theme3dProfiles.mjs')).href);
}

test('Optical Pipeline: mulberry32 and procedural noise fields are deterministic and bounded in [0, 1]', async () => {
  const noise = await loadNoise();

  const r1 = noise.mulberry32(42);
  const r2 = noise.mulberry32(42);
  for (let i = 0; i < 16; i++) {
    const a = r1();
    const b = r2();
    assert.equal(a, b, 'mulberry32 must be deterministic for same seed');
    assert.ok(a >= 0 && a < 1, `PRNG sample out of [0,1): ${a}`);
  }

  for (let iy = 0; iy < 8; iy++) {
    for (let ix = 0; ix < 8; ix++) {
      const u = ix / 8;
      const v = iy / 8;
      const vn = noise.valueNoise2D(u, v, 4, 101);
      const fb = noise.fbm2D(u, v, { octaves: 4, basePeriod: 4, seed: 101 });
      const rd = noise.ridged2D(u, v, { octaves: 4, basePeriod: 4, seed: 211 });
      const vc = noise.voronoiCaustic2D(u, v, 6, 313);
      assert.ok(vn >= 0 && vn <= 1, `valueNoise2D out of bounds: ${vn}`);
      assert.ok(fb >= 0 && fb <= 1, `fbm2D out of bounds: ${fb}`);
      assert.ok(rd >= 0 && rd <= 1, `ridged2D out of bounds: ${rd}`);
      assert.ok(vc >= 0 && vc <= 1, `voronoiCaustic2D out of bounds: ${vc}`);
    }
  }

  // Seamless periodicity check
  assert.ok(
    Math.abs(noise.valueNoise2D(0, 0.35, 6, 77) - noise.valueNoise2D(1, 0.35, 6, 77)) < 1e-9,
    'valueNoise2D must tile seamlessly along U'
  );
  assert.ok(
    Math.abs(noise.valueNoise2D(0.25, 0, 6, 77) - noise.valueNoise2D(0.25, 1, 6, 77)) < 1e-9,
    'valueNoise2D must tile seamlessly along V'
  );
});

test('Optical Pipeline: Sobel normal map produces unit-length tangent normals with positive Z', async () => {
  const noise = await loadNoise();
  const size = 16;
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      height[y * size + x] = noise.fbm2D(x / size, y / size, { octaves: 3, basePeriod: 4 });
    }
  }
  const normalBytes = noise.generateNormalMapData(height, size, 2.5);
  assert.equal(normalBytes.length, size * size * 4);

  for (let i = 0; i < size * size; i++) {
    const p = i * 4;
    const nx = (normalBytes[p] / 255) * 2 - 1;
    const ny = (normalBytes[p + 1] / 255) * 2 - 1;
    const nz = (normalBytes[p + 2] / 255) * 2 - 1;
    const len = Math.hypot(nx, ny, nz);
    assert.ok(nz > 0, `Normal Z must point outward, got ${nz}`);
    assert.ok(Math.abs(len - 1) < 0.04, `Normal must be approximately unit-length, got ${len}`);
    assert.equal(normalBytes[p + 3], 255);
  }
});

test('Optical Pipeline: roughness map bounds and cavity AO darkens recessed crevices', async () => {
  const noise = await loadNoise();
  const size = 16;
  const flat = new Float32Array(size * size).fill(0.5);
  const cavity = new Float32Array(size * size).fill(1.0);
  cavity[8 * size + 8] = 0.0; // Deep pit in center

  const roughFlat = noise.generateRoughnessMapData(flat, size, 120, 80);
  assert.equal(roughFlat[0], 160);
  assert.equal(roughFlat[1], 160);
  assert.equal(roughFlat[2], 160);
  assert.equal(roughFlat[3], 255);

  const aoFlat = noise.generateAoMapData(flat, size, 0.85);
  const aoCavity = noise.generateAoMapData(cavity, size, 0.85);
  const centerPixel = (8 * size + 8) * 4;
  assert.equal(aoFlat[centerPixel], 255, 'Flat plane must have full unoccluded AO');
  assert.ok(
    aoCavity[centerPixel] < aoFlat[centerPixel],
    `Recessed cavity center (${aoCavity[centerPixel]}) must be darker than flat plane (${aoFlat[centerPixel]})`
  );
  assert.ok(aoCavity[centerPixel] >= 48, 'AO floor must prevent harsh pure-black crushing');
});

test('Optical Pipeline: caustics map has spectral dispersion and flow map encodes normalized curl vectors', async () => {
  const noise = await loadNoise();
  const size = 24;
  const caustics = noise.generateCausticsMapData(size, 5, 313);
  assert.equal(caustics.length, size * size * 4);

  let dispersionDeltas = 0;
  for (let i = 0; i < size * size; i++) {
    const p = i * 4;
    if (caustics[p] !== caustics[p + 1] || caustics[p + 1] !== caustics[p + 2]) {
      dispersionDeltas++;
    }
    assert.equal(caustics[p + 3], 255);
  }
  assert.ok(dispersionDeltas > size, 'Caustics map should exhibit subtle RGB spectral dispersion');

  const flow = noise.generateFlowMapData(size, 4, 557);
  assert.equal(flow.length, size * size * 4);
  let nonZeroVecs = 0;
  for (let i = 0; i < size * size; i++) {
    const p = i * 4;
    const vx = (flow[p] / 255) * 2 - 1;
    const vy = (flow[p + 1] / 255) * 2 - 1;
    const mag = Math.hypot(vx, vy);
    if (mag > 0.1) {
      nonZeroVecs++;
      assert.ok(Math.abs(mag - 1) < 0.06, `Flow vector must be normalized, got ${mag}`);
    }
    assert.ok(flow[p + 2] >= 0 && flow[p + 2] <= 255);
    assert.equal(flow[p + 3], 255);
  }
  assert.ok(nonZeroVecs > size * 4, 'Flow map must contain active curl velocity vectors');
});

test('Optical Pipeline: ACES filmic tone mapping is monotonic, maps 0->0, and compresses HDR highlights', async () => {
  const noise = await loadNoise();
  assert.equal(noise.acesFilmicScalar(0), 0);
  assert.equal(noise.acesFilmicScalar(-5), 0);

  let prev = -1;
  for (const x of [0, 0.05, 0.2, 0.5, 1, 2, 5, 12, 50]) {
    const y = noise.acesFilmicScalar(x);
    assert.ok(y >= 0 && y <= 1, `ACES output out of [0,1] for x=${x}: ${y}`);
    assert.ok(y >= prev, `ACES must be monotonically non-decreasing at x=${x}`);
    prev = y;
  }

  const hdr = noise.acesFilmicRgb(4.0, 2.0, 0.5, 1.15);
  assert.equal(hdr.length, 3);
  assert.ok(hdr[0] > hdr[1] && hdr[1] > hdr[2]);
  assert.ok(hdr.every((c) => c >= 0 && c <= 1));
});

test('Optical Pipeline: HDRI sky radiance is finite, non-negative, and brighter at sun lobe than nadir', async () => {
  const noise = await loadNoise();
  const width = 32;
  const height = 16;
  const data = noise.generateHdriSkyData(width, height, {
    id: 'forged-carbon',
    isLight: false,
    coreColor: '#ff7024',
    secondaryColor: '#22f3c4',
    keyColor: '#fff5e8'
  });

  assert.equal(data.length, width * height * 4);
  let maxLum = 0;
  let nadirSum = 0;
  let nadirCount = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      assert.ok(Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b));
      assert.ok(r >= 0 && g >= 0 && b >= 0);
      assert.equal(data[p + 3], 1.0);
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (lum > maxLum) maxLum = lum;
      if (y === height - 1) {
        nadirSum += lum;
        nadirCount++;
      }
    }
  }
  const nadirAvg = nadirSum / nadirCount;
  assert.ok(maxLum > 2.5, `HDRI sky must contain bright HDR specular energy, got maxLum=${maxLum}`);
  assert.ok(maxLum > nadirAvg * 10, 'Sun/softbox HDR lobe must far exceed ground nadir radiance');
});

test('Optical Pipeline: computeThemeColorGrade calibrates all 18 themes accurately', async () => {
  const noise = await loadNoise();
  const { THEME_3D_PROFILES } = await loadProfiles();
  const entries = Object.values(THEME_3D_PROFILES);
  assert.equal(entries.length, 18, 'Expected all 18 THEME_3D_PROFILES entries');

  for (const profile of entries) {
    const grade = noise.computeThemeColorGrade(profile);
    assert.equal(grade.id, profile.id);
    assert.equal(grade.toneMapping, 'ACESFilmicToneMapping');
    assert.ok(grade.exposure >= 0.96 && grade.exposure <= 1.26, `${profile.id} exposure=${grade.exposure}`);
    assert.ok(grade.bloomStrength > 0 && grade.bloomStrength < 1, `${profile.id} bloomStrength`);
    assert.ok(grade.bloomThreshold >= 0.7 && grade.bloomThreshold <= 1.0, `${profile.id} bloomThreshold`);
    assert.ok(grade.causticsIntensity > 0 && grade.causticsIntensity <= 0.65, `${profile.id} causticsIntensity`);
    assert.ok(grade.flowStrength > 0 && grade.flowStrength <= 0.25, `${profile.id} flowStrength`);
    assert.ok(grade.volumetricIntensity > 0 && grade.volumetricIntensity <= 0.35, `${profile.id} volumetricIntensity`);
    assert.ok(grade.fresnelIntensity > 0 && grade.fresnelIntensity <= 1.0, `${profile.id} fresnelIntensity`);
    assert.ok(grade.sssIntensity > 0 && grade.sssIntensity <= 0.85, `${profile.id} sssIntensity`);
    assert.ok(grade.reflectionStrength > 0 && grade.reflectionStrength <= 0.6, `${profile.id} reflectionStrength`);
    assert.ok(grade.filmGrainOpacity > 0 && grade.filmGrainOpacity <= 0.06, `${profile.id} filmGrainOpacity`);
    if (profile.isLight) {
      assert.ok(grade.bloomThreshold >= 0.92, `${profile.id} light theme must restrain bloom threshold`);
      assert.ok(grade.vignetteStrength <= 0.2, `${profile.id} light theme must restrain vignette`);
    }
  }
});

test('Optical Pipeline: static wiring across WebGPU 3D stage, environment, kinetic canvas, backdrop, and CSS', () => {
  const stage3d = readText('src/components/ActionStage3D.jsx');
  assert.match(stage3d, /\bACESFilmicToneMapping\b/);
  assert.match(stage3d, /\bPCFShadowMap\b/);
  assert.doesNotMatch(stage3d, /\bPCFSoftShadowMap\b/, 'Must not use removed PCFSoftShadowMap in three@0.187 WebGPU');
  assert.match(stage3d, /\bRenderPipeline\b/);
  assert.match(stage3d, /\bbloom\(/);
  assert.match(stage3d, /\bradialBlur\(/);
  assert.match(stage3d, /createProceduralHdriTexture/);
  assert.match(stage3d, /buildOpticalSkyDome/);
  assert.match(stage3d, /ensureUv1ForAO/);

  const optical = readText('src/utils/stage3d/opticalEffects.mjs');
  assert.match(optical, /\breflector\(/);
  assert.match(optical, /createFresnelRimMaterial/);
  assert.match(optical, /createCausticsFlowMaterial/);
  assert.match(optical, /createSubsurfaceCoreMaterial/);
  assert.match(optical, /createVolumetricShaftMaterial/);
  assert.match(optical, /createReflectivePedestalMesh/);

  const textures = readText('src/utils/stage3d/textures.mjs');
  assert.match(textures, /generateNormalMapData/);
  assert.match(textures, /generateRoughnessMapData/);
  assert.match(textures, /generateAoMapData/);
  assert.match(textures, /generateCausticsMapData/);
  assert.match(textures, /generateFlowMapData/);
  assert.match(textures, /causticsMap/);
  assert.match(textures, /flowMap/);

  const materials = readText('src/utils/stage3d/materials.mjs');
  assert.match(materials, /aoMap/);
  assert.match(materials, /sheen/);
  assert.match(materials, /attenuationColor/);

  const env = readText('src/utils/stage3d/stageEnvironment.mjs');
  assert.match(env, /createReflectivePedestalMesh/);
  assert.match(env, /createCausticsFlowMaterial/);
  assert.match(env, /createFresnelRimMaterial/);
  assert.match(env, /createSubsurfaceCoreMaterial/);
  assert.match(env, /createVolumetricShaftMaterial/);
  assert.match(env, /InstancedMesh/);
  assert.match(env, /setColorAt/);

  const kinetic = readText('src/components/ThemeKineticCanvas.jsx');
  assert.match(kinetic, /renderAtmosphericOptics/);
  assert.match(kinetic, /getProceduralGrainCanvas/);
  assert.doesNotMatch(kinetic, /getThemeBloomSprite/, 'ThemeKineticCanvas must not overlay synthetic orbs/lines over collector artwork');
  assert.doesNotMatch(kinetic, /streamline ribbons|caustic shimmer bands|light shafts/i);
  assert.doesNotMatch(kinetic, /0\.768|0\.838|0\.878|getLatveriaPerimeterPoint|bezierCurveTo|strokeRect|getCoverRect/, 'Legacy hardcoded coordinate overlays must never return in ThemeKineticCanvas');

  const backdrop = readText('src/components/ThemeSignatureBackdrop.jsx');
  assert.match(backdrop, /data-optical-tonemap="aces-filmic"/);
  assert.match(backdrop, /sn-optical-ao-vignette/);
  assert.doesNotMatch(backdrop, /inset 0 1px 0 \$\{opticalGrade\.accentHex\}/, 'Backdrop must not draw an extra top horizontal bar across themes');

  const lite = readText('src/components/ActionStageLiteFallback.jsx');
  assert.match(lite, /sn-optical-caustics-ring/);

  const css = readText('src/index.css');
  assert.match(css, /sn-optical-ao-vignette/);
  assert.match(css, /snOpticalCausticsSpin/);
  assert.match(css, /sn-optical-caustics-ring/);
  assert.match(css, /@keyframes a1SurgeHorizontal[\s\S]*?opacity:\s*0;/, 'Surge animation must smoothly fade to 0 at loop seam');
  assert.match(css, /@keyframes a1SurgeMagma[\s\S]*?opacity:\s*0;/, 'Magma surge must smoothly fade to 0 at loop seam');
  assert.doesNotMatch(css, /\.theme-emission-dim/, 'Inverted dim mask must never return (causes gray fog haze over dark themes)');
  assert.match(css, /\.theme-emission-light[\s\S]*?hue-rotate\(180deg\)/, 'Light-theme glow must preserve jewel hue via invert+hue-rotate multiply');
  assert.match(css, /@keyframes a1EmitHalo/, 'Outward soft bloom halo animation must exist');
  assert.match(stage3d, /\bfxaa\(/, 'ActionStage3D must run contrast-aware FXAA');
  assert.match(stage3d, /\bsharpen\(/, 'ActionStage3D must run contrast-adaptive sharpening');
  assert.match(stage3d, /\bao\(/, 'ActionStage3D must run ray-marched GTAO ambient occlusion');
  assert.match(stage3d, /\bdenoise\(/, 'ActionStage3D must run depth-guided edge-preserving denoise reconstruction');
  assert.match(textures, /anisotropy\s*=\s*8/, 'Procedural 3D textures must enable anisotropic filtering');
});

test('HUD Overlay: designated theme SVG watermark covers all 18 themes while preserving top app logo', async () => {
  const { THEME_3D_PROFILES } = await loadProfiles();
  const expectedIds = Object.keys(THEME_3D_PROFILES).sort();
  assert.equal(expectedIds.length, 18);

  const html = readText('electron/overlay.html');
  assert.equal(
    (html.match(/<img class="app-logo-mark" src="\.\.\/public\/logo\.png" alt="" \/>/g) || []).length,
    3,
    'overlay.html must preserve top ../public/logo.png mark on compact, important, and detailed views'
  );
  assert.match(html, /<img class="card-watermark" id="iThemeWatermark" src="" alt="" \/>/);
  assert.match(html, /<img class="card-watermark" id="dThemeWatermark" src="" alt="" \/>/);
  assert.match(html, /img-src 'self' data: file:;/, 'CSP must allow SVG data URI watermarks');

  const renderer = readText('electron/overlay-renderer.js');
  assert.doesNotMatch(renderer, /\.innerHTML\s*=/, 'overlay-renderer.js must not assign innerHTML');
  assert.match(renderer, /data:image\/svg\+xml;charset=utf-8,/);
  assert.match(renderer, /if\s*\(\s*typeof payload\.themeId === 'string' && payload\.themeId\s*\)\s*\{\s*applyThemeWatermark\(payload\.themeId\);/);

  const bodyBlock = renderer.match(/var THEME_WATERMARK_BODIES = \{([\s\S]*?)\n  \};/);
  assert.ok(bodyBlock, 'THEME_WATERMARK_BODIES map must exist');
  const presentIds = [...bodyBlock[1].matchAll(/'([a-z0-9-]+)':/g)].map((m) => m[1]).sort();
  assert.deepEqual(presentIds, expectedIds, 'THEME_WATERMARK_BODIES must cover all 18 themes');

  const gallery = readText('src/components/gaming/HudStyleGallery.jsx');
  assert.match(gallery, /with top app logo and designated theme watermark/i);
});

