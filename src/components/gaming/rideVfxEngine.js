import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  FULLSCREEN_QUAD_VERT,
  RIDE_ENVIRONMENT_FRAG,
  INSTANCED_EMBER_VERT,
  INSTANCED_EMBER_FRAG,
  INSTANCED_SMOKE_VERT,
  INSTANCED_SMOKE_FRAG
} from './rideVfxShaders';
import { createPhantomHorseRig } from './phantomHorseRig';

const MAX_HOOFPRINTS = 24;
const MAX_EMBERS = 240;
const MAX_SMOKE = 48;

// Pre-allocated math helpers — zero GC allocations inside the animation loop
const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _zAxis = new THREE.Vector3(0, 0, 1);

/**
 * Probes WebGL2 software renderer (SwiftShader / llvmpipe / WARP) strictly for
 * rendering cost scaling (DPR, ray-march steps, frame pacing) without changing
 * scene content or visual fidelity.
 */
let _cachedWebGLProbe = null;

export function detectSoftwareWebGL() {
  if (_cachedWebGLProbe) return _cachedWebGLProbe;
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) {
      _cachedWebGLProbe = { supported: false, isSoftwareGl: true };
      return _cachedWebGLProbe;
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    _cachedWebGLProbe = {
      supported: true,
      isSoftwareGl: /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu)
    };
    return _cachedWebGLProbe;
  } catch {
    _cachedWebGLProbe = { supported: false, isSoftwareGl: true };
    return _cachedWebGLProbe;
  }
}

/**
 * Generates a linear Sobel normal map CanvasTexture from a transparent hero cutout
 * canvas (combines luminance relief + alpha bevel so fiery rim light wraps organically
 * around horse musculature, hat, duster, exhaust pipes, and tires).
 */
function buildNormalTextureFromCutout(sourceCanvas) {
  // Always compute normal maps at <=256px height so startup stays instant even with crisp 480px HD albedo!
  const scale = Math.min(1, 256 / Math.max(1, sourceCanvas.height));
  const w = Math.max(1, Math.round(sourceCanvas.width * scale));
  const h = Math.max(1, Math.round(sourceCanvas.height * scale));
  const normCanvas = document.createElement('canvas');
  normCanvas.width = w;
  normCanvas.height = h;
  const nctx = normCanvas.getContext('2d', { willReadFrequently: true });
  nctx.drawImage(sourceCanvas, 0, 0, w, h);
  const src = nctx.getImageData(0, 0, w, h).data;
  const out = nctx.createImageData(w, h);
  const dst = out.data;

  // Build raw height field using smooth alpha + gentle luminance (no dark-noise power spike!)
  const rawH = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const p = (row + x) * 4;
      const a = src[p + 3] / 255;
      if (a <= 0.02) {
        rawH[row + x] = 0;
        continue;
      }
      const lum = (src[p] * 0.299 + src[p + 1] * 0.587 + src[p + 2] * 0.114) / 255;
      rawH[row + x] = a * 0.68 + lum * 0.32;
    }
  }

  // Single fast weighted 3x3 Gaussian blur removes compression speckle while keeping crisp 3D anatomy
  const smoothH = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1) * w;
    const y1 = y * w;
    const y2 = Math.min(h - 1, y + 1) * w;
    for (let x = 0; x < w; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(w - 1, x + 1);
      smoothH[y1 + x] = (
        rawH[y0 + xm] + rawH[y0 + x] * 2 + rawH[y0 + xp] +
        rawH[y1 + xm] * 2 + rawH[y1 + x] * 4 + rawH[y1 + xp] * 2 +
        rawH[y2 + xm] + rawH[y2 + x] * 2 + rawH[y2 + xp]
      ) * (1 / 16);
    }
  }

  const heightAt = (x, y) => {
    const cx = Math.max(0, Math.min(w - 1, x));
    const cy = Math.max(0, Math.min(h - 1, y));
    return smoothH[cy * w + cx];
  };

  const strength = 1.15;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = heightAt(x - 1, y - 1);
      const t = heightAt(x, y - 1);
      const tr = heightAt(x + 1, y - 1);
      const l = heightAt(x - 1, y);
      const r = heightAt(x + 1, y);
      const bl = heightAt(x - 1, y + 1);
      const b = heightAt(x, y + 1);
      const br = heightAt(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + dz * dz);

      const p = (y * w + x) * 4;
      dst[p] = Math.round(((-dx * invLen) * 0.5 + 0.5) * 255);
      dst[p + 1] = Math.round(((dy * invLen) * 0.5 + 0.5) * 255);
      dst[p + 2] = Math.round(((dz * invLen) * 0.5 + 0.5) * 255);
      dst[p + 3] = 255;
    }
  }
  nctx.putImageData(out, 0, 0);

  const tex = new THREE.CanvasTexture(normCanvas);
  tex.colorSpace = THREE.NoColorSpace; // Linear normal data
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function buildAlbedoTexture(sourceCanvas) {
  const tex = new THREE.CanvasTexture(sourceCanvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Dual-pass transparent Three.js WebGL2 engine:
 *  - Pass 0: PBR cracked molten asphalt, ray-marched hellfire, hoof craters, planar reflection, god-rays & SSS smoke
 *  - Pass 1 (Exit mode): Real articulated 3D Ghost Rider Phantom Horse & Carter Slade rider with PMREM IBL & live GLSL flame ribbons
 *  - Pass 2: Instanced velocity-streaked HDR molten embers in foreground
 */
export function createRideVfxEngine(canvas, sprites, options = {}) {
  const { supported, isSoftwareGl } = detectSoftwareWebGL();
  if (!supported) {
    throw new Error('WebGL unavailable — falling back to 2D canvas renderer');
  }

  const handleContextLost = (event) => {
    event?.preventDefault?.();
    if (typeof options.onContextLost === 'function') {
      options.onContextLost(event);
    }
  };
  const handleContextRestored = (event) => {
    if (typeof options.onContextRestored === 'function') {
      options.onContextRestored(event);
    }
  };
  canvas.addEventListener('webglcontextlost', handleContextLost, false);
  canvas.addEventListener('webglcontextrestored', handleContextRestored, false);

  const isExitMode = sprites.kind === 'exit' || sprites.kind === 'horse';

  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: !isSoftwareGl,
    premultipliedAlpha: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false
  });

  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // Analytical ACES runs inside custom ShaderMaterials (which ignore renderer.toneMapping),
  // while MeshStandardMaterial/MeshPhysicalMaterial on the 3D phantom horse receive native ACES Filmic!
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.autoClear = false;

  const scene = new THREE.Scene();
  const emberScene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, 1280, 130, 0, -10, 10);

  // Build GPU albedo + Sobel normal textures for launch sprite (and fallback)
  const gpuFrames = sprites.frames.map((frame) => ({
    ...frame,
    albedoTex: buildAlbedoTexture(frame.canvas),
    normalTex: buildNormalTextureFromCutout(frame.canvas)
  }));

  const hoofUniforms = [];
  for (let i = 0; i < MAX_HOOFPRINTS; i++) {
    hoofUniforms.push(new THREE.Vector4(-999, -999, 0, 0));
  }

  const envMaterial = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_QUAD_VERT,
    fragmentShader: RIDE_ENVIRONMENT_FRAG,
    transparent: false,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    uniforms: {
      uResolution: { value: new THREE.Vector2(1280, 130) },
      uTime: { value: 0 },
      uMode: { value: isExitMode ? 1.0 : 0.0 },
      uTrailAlpha: { value: 1.0 },
      uGroundY: { value: 16.0 },
      uTrailEndX: { value: 0.0 },
      uRiderRect: { value: [0, 16, 200, 118] },
      uRiderPitch: { value: 0.0 },
      uIsSoftware: { value: isSoftwareGl ? 1.0 : 0.0 },
      uQualityLean: { value: 0.0 },
      uBobNorm: { value: 0.0 },
      uScrollX: { value: 0.0 },
      uSkipSprite: { value: isExitMode ? 1.0 : 0.0 },
      uWheelRear: { value: [0, 0] },
      uWheelFront: { value: [0, 0] },
      uWheelRadius: { value: 18.0 },
      uWheelAngle: { value: 0.0 },
      uRiderTex: { value: gpuFrames[0].albedoTex },
      uRiderNormalTex: { value: gpuFrames[0].normalTex },
      uHoofCount: { value: 0 },
      uHoofs: { value: hoofUniforms }
    }
  });

  // Fullscreen quad in NDC (-1..1), bypassed by camera transform in vertex shader
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const envQuad = new THREE.Mesh(quadGeo, envMaterial);
  envQuad.frustumCulled = false;
  envQuad.renderOrder = 0;
  scene.add(envQuad);

  // ---------------------------------------------------------------------------
  // Pass 1 (Exit Mode): Real Articulated 3D Phantom Horse + Carter Slade Scene
  // ---------------------------------------------------------------------------
  let horseScene = null;
  let horseCamera = null;
  let horseRig = null;
  let pmrem = null;
  let envRT = null;
  let horseViewH = 3.0;
  let horseViewW = 29.5;
  let fireUnderLight = null;

  if (isExitMode) {
    horseScene = new THREE.Scene();

    if (!isSoftwareGl) {
      pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      envRT = pmrem.fromScene(roomEnv, 0.04);
      horseScene.environment = envRT.texture;
      horseScene.environmentIntensity = 0.6;
      roomEnv.dispose();
    }

    // Tight telephoto framing (~90% of 130px height, ground y=0 anchored at groundYFromBottom=16px)
    horseCamera = new THREE.PerspectiveCamera(22, 1280 / 130, 0.1, 40);

    // Three-point + hellfire bounce lighting so wet obsidian horse musculature reads crisply
    // against both pitch-dark and pure-white wallpapers!
    const hemi = new THREE.HemisphereLight(0x8aa4d6, 0xff4608, 0.72);
    horseScene.add(hemi);

    const moonKey = new THREE.DirectionalLight(0xc2d4f8, 2.35);
    moonKey.position.set(-4.0, 5.2, 5.5);
    horseScene.add(moonKey);

    const fireRim = new THREE.DirectionalLight(0xff5e12, 2.9);
    fireRim.position.set(4.5, -0.4, 3.0);
    horseScene.add(fireRim);

    fireUnderLight = new THREE.PointLight(0xff4e06, 9.0, 9.5, 1.6);
    fireUnderLight.position.set(0, 0.28, 1.35);
    horseScene.add(fireUnderLight);

    horseRig = createPhantomHorseRig(gpuFrames);
    horseScene.add(horseRig.group);
  }

  // ---------------------------------------------------------------------------
  // Geometry Instancing #1: Velocity-streaked HDR molten embers (240 instances)
  // ---------------------------------------------------------------------------
  const emberGeo = new THREE.PlaneGeometry(1, 1);
  const emberColors = new Float32Array(MAX_EMBERS * 3);
  const emberLives = new Float32Array(MAX_EMBERS);
  const emberColorAttr = new THREE.InstancedBufferAttribute(emberColors, 3);
  const emberLifeAttr = new THREE.InstancedBufferAttribute(emberLives, 1);
  emberGeo.setAttribute('aColor', emberColorAttr);
  emberGeo.setAttribute('aLife', emberLifeAttr);

  const emberMat = new THREE.ShaderMaterial({
    vertexShader: INSTANCED_EMBER_VERT,
    fragmentShader: INSTANCED_EMBER_FRAG,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    uniforms: {
      uTrailAlpha: { value: 1.0 }
    }
  });

  const emberMesh = new THREE.InstancedMesh(emberGeo, emberMat, MAX_EMBERS);
  emberMesh.frustumCulled = false;
  emberMesh.renderOrder = 2;
  emberScene.add(emberMesh);

  // ---------------------------------------------------------------------------
  // Geometry Instancing #2: SSS billowing smoke wisps (48 instances)
  // ---------------------------------------------------------------------------
  const smokeGeo = new THREE.PlaneGeometry(1, 1);
  const smokeLives = new Float32Array(MAX_SMOKE);
  const smokeSeeds = new Float32Array(MAX_SMOKE);
  const smokeHeats = new Float32Array(MAX_SMOKE);
  const smokeLifeAttr = new THREE.InstancedBufferAttribute(smokeLives, 1);
  const smokeSeedAttr = new THREE.InstancedBufferAttribute(smokeSeeds, 1);
  const smokeHeatAttr = new THREE.InstancedBufferAttribute(smokeHeats, 1);
  smokeGeo.setAttribute('aLife', smokeLifeAttr);
  smokeGeo.setAttribute('aSeed', smokeSeedAttr);
  smokeGeo.setAttribute('aHeat', smokeHeatAttr);

  const smokeMat = new THREE.ShaderMaterial({
    vertexShader: INSTANCED_SMOKE_VERT,
    fragmentShader: INSTANCED_SMOKE_FRAG,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    uniforms: {
      uTime: { value: 0 },
      uTrailAlpha: { value: 1.0 }
    }
  });

  const smokeMesh = new THREE.InstancedMesh(smokeGeo, smokeMat, MAX_SMOKE);
  smokeMesh.frustumCulled = false;
  smokeMesh.renderOrder = 1;
  scene.add(smokeMesh);

  let lastCamKey = '';
  const updateHorseCamera = (cssW, cssH, groundYFromBottom) => {
    if (!horseCamera) return;
    const key = `${cssW}|${cssH}|${groundYFromBottom}`;
    if (key === lastCamKey) return;
    lastCamKey = key;
    // Map world Y = 0 (hoof contact plane) to groundYFromBottom px,
    // and world Y = 2.48 (rider flaming hat crown) cleanly to ~94% of strip height!
    const horseTopWorldY = 2.48;
    const bottomFrac = groundYFromBottom / Math.max(1, cssH);
    const topFrac = 0.96;
    horseViewH = horseTopWorldY / Math.max(0.2, topFrac - bottomFrac);
    horseViewW = horseViewH * (cssW / Math.max(1, cssH));
    const yBottom = -horseViewH * bottomFrac;
    const yMid = yBottom + horseViewH * 0.5;
    const camZ = (horseViewH * 0.5) / Math.tan(THREE.MathUtils.degToRad(horseCamera.fov * 0.5));
    horseCamera.aspect = cssW / Math.max(1, cssH);
    horseCamera.position.set(0, yMid, camZ);
    horseCamera.lookAt(0, yMid, 0);
    horseCamera.updateProjectionMatrix();
  };

  const resize = (cssW, cssH) => {
    const dpr = isSoftwareGl ? 1 : Math.min(1.5, window.devicePixelRatio || 1);
    renderer.setPixelRatio(dpr);
    renderer.setSize(cssW, cssH, false);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    camera.right = cssW;
    camera.top = cssH;
    camera.updateProjectionMatrix();
    envMaterial.uniforms.uResolution.value.set(cssW, cssH);
    updateHorseCamera(cssW, cssH, 16);
  };

  /**
   * Positions and poses the 3D phantom horse for the current frame, returning
   * its exact articulated pose and projected screen-space hoof coordinates.
   */
  const updateHorsePose = ({
    cssW,
    cssH,
    groundYFromBottom = 16,
    riderCenterXPx,
    gallopPhase01,
    timeSec,
    trailAlpha
  }) => {
    if (!horseRig || !horseCamera) return null;
    updateHorseCamera(cssW, cssH, groundYFromBottom);
    const worldX = (riderCenterXPx / Math.max(1, cssW) - 0.5) * horseViewW;
    horseRig.group.position.set(worldX, 0, 0);
    if (fireUnderLight) {
      fireUnderLight.position.set(worldX, 0.25 + Math.sin(timeSec * 17.0) * 0.05, 1.35);
      fireUnderLight.intensity = 8.4 + Math.sin(timeSec * 23.0) * 1.4;
    }
    const pose = horseRig.update(gallopPhase01, timeSec, trailAlpha);
    const hoovesPx = horseRig.projectHoovesToPx(horseCamera, cssW, cssH);
    return { pose, hoovesPx, prevGrounded: horseRig.prevGrounded };
  };

  const renderFrame = ({
    cssW,
    cssH,
    timeSec,
    trailAlpha,
    groundYFromBottom,
    poseIndex = 0,
    riderX,
    riderYFromBottom,
    drawW,
    drawH,
    riderPitch = 0,
    bobNorm = 0,
    scrollX = 0,
    trailEndX = 0,
    wheelRear = [0, 0],
    wheelFront = [0, 0],
    wheelRadius = 18,
    wheelAngle = 0,
    hoofprints = [],
    particles = [],
    smokePuffs = [],
    leanMode = false
  }) => {
    const frameIdx = Math.max(0, Math.min(gpuFrames.length - 1, poseIndex));
    const u = envMaterial.uniforms;
    u.uResolution.value.set(cssW, cssH);
    u.uTime.value = timeSec;
    u.uTrailAlpha.value = trailAlpha;
    u.uGroundY.value = groundYFromBottom;
    u.uTrailEndX.value = trailEndX;
    u.uRiderRect.value[0] = riderX;
    u.uRiderRect.value[1] = riderYFromBottom;
    u.uRiderRect.value[2] = drawW;
    u.uRiderRect.value[3] = drawH;
    u.uRiderPitch.value = riderPitch;
    u.uBobNorm.value = bobNorm;
    u.uScrollX.value = scrollX;
    u.uQualityLean.value = leanMode ? 1.0 : 0.0;
    u.uSkipSprite.value = isExitMode && horseRig ? 1.0 : 0.0;
    u.uWheelRear.value[0] = wheelRear[0];
    u.uWheelRear.value[1] = wheelRear[1];
    u.uWheelFront.value[0] = wheelFront[0];
    u.uWheelFront.value[1] = wheelFront[1];
    u.uWheelRadius.value = wheelRadius;
    u.uWheelAngle.value = wheelAngle;
    u.uRiderTex.value = gpuFrames[frameIdx].albedoTex;
    u.uRiderNormalTex.value = gpuFrames[frameIdx].normalTex;

    const hCount = Math.min(MAX_HOOFPRINTS, hoofprints.length);
    u.uHoofCount.value = hCount;
    for (let i = 0; i < hCount; i++) {
      const hp = hoofprints[hoofprints.length - 1 - i];
      hoofUniforms[i].set(hp.x, cssH - hp.y, Math.max(0, Math.min(1, hp.life)), hp.seed || 0);
    }
    for (let i = hCount; i < MAX_HOOFPRINTS; i++) {
      hoofUniforms[i].set(-999, -999, 0, 0);
    }

    // Update instanced embers (in bottom-up world px matching OrthographicCamera)
    emberMat.uniforms.uTrailAlpha.value = trailAlpha;
    const emberCap = leanMode ? 90 : MAX_EMBERS;
    const eCount = Math.min(emberCap, particles.length);
    emberMesh.count = eCount;
    for (let i = 0; i < eCount; i++) {
      const pt = particles[i];
      const t = Math.max(0, Math.min(1, pt.life / Math.max(1, pt.maxLife)));
      const speed = Math.hypot(pt.vx, pt.vy);
      const streakLen = Math.max(3.5, Math.min(24, speed * 0.055));
      const thickness = Math.max(1.4, pt.size * (0.65 + t * 0.6));
      const ang = Math.atan2(-pt.vy, pt.vx);
      _pos.set(pt.x, cssH - pt.y, 0);
      _quat.setFromAxisAngle(_zAxis, ang);
      _scale.set(streakLen, thickness, 1);
      _mat4.compose(_pos, _quat, _scale);
      emberMesh.setMatrixAt(i, _mat4);
      emberLives[i] = t;
      const bi = i * 3;
      if (pt.hot) {
        emberColors[bi] = 1.85;
        emberColors[bi + 1] = 1.05;
        emberColors[bi + 2] = 0.24;
      } else {
        emberColors[bi] = 1.65;
        emberColors[bi + 1] = 0.28;
        emberColors[bi + 2] = 0.02;
      }
    }
    emberMesh.instanceMatrix.needsUpdate = true;
    emberColorAttr.needsUpdate = true;
    emberLifeAttr.needsUpdate = true;

    // Update instanced billowing smoke cards
    smokeMat.uniforms.uTime.value = timeSec;
    smokeMat.uniforms.uTrailAlpha.value = trailAlpha;
    const smokeCap = leanMode ? 18 : MAX_SMOKE;
    const sCount = Math.min(smokeCap, smokePuffs.length);
    smokeMesh.count = sCount;
    for (let i = 0; i < sCount; i++) {
      const s = smokePuffs[i];
      const t = Math.max(0, Math.min(1, s.life / Math.max(1, s.maxLife)));
      _pos.set(s.x, cssH - s.y, 0);
      _quat.setFromAxisAngle(_zAxis, s.rot || 0);
      _scale.set(s.r * 2.4, s.r * 2.0, 1);
      _mat4.compose(_pos, _quat, _scale);
      smokeMesh.setMatrixAt(i, _mat4);
      smokeLives[i] = t;
      smokeSeeds[i] = s.seed || (i * 0.73);
      smokeHeats[i] = s.heat !== undefined ? s.heat : 0.85;
    }
    smokeMesh.instanceMatrix.needsUpdate = true;
    smokeLifeAttr.needsUpdate = true;
    smokeSeedAttr.needsUpdate = true;
    smokeHeatAttr.needsUpdate = true;

    // Dual-pass transparent composite:
    // Pass 0: Cracked asphalt, molten fire, hoofprints, plumes, god-rays & back smoke
    renderer.clear(true, true, true);
    renderer.render(scene, camera);

    // Pass 1 (Exit Mode): Real articulated 3D Phantom Horse & Carter Slade rider
    if (horseScene && horseCamera && horseRig) {
      renderer.clearDepth();
      renderer.render(horseScene, horseCamera);
    }

    // Pass 2: Foreground molten ember sparks streaking across hero & flames
    renderer.clearDepth();
    renderer.render(emberScene, camera);
  };

  /**
   * Software WebGL frame-pacing helper (avoids starving UI/compositor on SwiftShader/llvmpipe).
   */
  const scheduleNextFrame = (cb) => {
    if (!isSoftwareGl) {
      const id = requestAnimationFrame(cb);
      return () => cancelAnimationFrame(id);
    }
    let alive = true;
    let timerId = 0;
    const gl = renderer.getContext();
    const sync = typeof gl.fenceSync === 'function'
      ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
      : null;
    if (sync) {
      gl.flush();
      const poll = () => {
        if (!alive) {
          gl.deleteSync(sync);
          return;
        }
        const status = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (status === gl.UNSIGNALED) {
          timerId = window.setTimeout(poll, 4);
        } else {
          gl.deleteSync(sync);
          timerId = window.setTimeout(() => { if (alive) cb(performance.now()); }, 16);
        }
      };
      timerId = window.setTimeout(poll, 4);
    } else {
      timerId = window.setTimeout(() => { if (alive) cb(performance.now()); }, 24);
    }
    return () => {
      alive = false;
      clearTimeout(timerId);
    };
  };

  const clear = () => {
    renderer.clear(true, true, true);
  };

  const dispose = () => {
    canvas.removeEventListener('webglcontextlost', handleContextLost, false);
    canvas.removeEventListener('webglcontextrestored', handleContextRestored, false);
    for (const f of gpuFrames) {
      f.albedoTex.dispose();
      f.normalTex.dispose();
    }
    if (horseRig) {
      horseRig.dispose();
      horseRig = null;
    }
    if (envRT) {
      envRT.dispose();
      envRT = null;
    }
    if (pmrem) {
      pmrem.dispose();
      pmrem = null;
    }
    quadGeo.dispose();
    envMaterial.dispose();
    emberGeo.dispose();
    emberMat.dispose();
    smokeGeo.dispose();
    smokeMat.dispose();
    renderer.dispose();
  };

  return {
    isSoftwareGl,
    has3DHorse: Boolean(horseRig),
    resize,
    updateHorsePose,
    renderFrame,
    scheduleNextFrame,
    clear,
    dispose
  };
}
