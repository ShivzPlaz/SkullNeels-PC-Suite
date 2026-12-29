import { useEffect, useRef, useState } from 'react';
import {
  WebGPURenderer,
  ACESFilmicToneMapping,
  PCFShadowMap,
  PMREMGenerator,
  RenderPipeline,
  Scene,
  PerspectiveCamera,
  DirectionalLight,
  HemisphereLight,
  PointLight,
  Color
} from 'three/webgpu';
import {
  clamp,
  dot,
  emissive,
  float,
  mix,
  mrt,
  output,
  pass,
  screenUV,
  vec3,
  vec4
} from 'three/tsl';
import { bloom } from 'three/examples/jsm/tsl/display/BloomNode.js';
import { fxaa } from 'three/examples/jsm/tsl/display/FXAANode.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { useTheme } from '../context/ThemeContext';
import { getTheme3DProfile } from '../themes/theme3dProfiles.mjs';
import {
  ACTION_STAGE_SCENES,
  RENDERER_IDLE_DISPOSE_MS,
  SETTLE_DURATION_MS,
  resolveActionStageType
} from '../utils/actionStageRegistry.mjs';
import { createTextureBank } from '../utils/stage3d/textures.mjs';
import { createThemeStageMaterials } from '../utils/stage3d/materials.mjs';
import { buildActionRig } from '../utils/stage3d/actionRigs.mjs';
import {
  buildOpticalSkyDome,
  createProceduralHdriTexture
} from '../utils/stage3d/opticalEffects.mjs';
import { computeThemeColorGrade } from '../utils/stage3d/proceduralNoise.mjs';
import {
  buildStudioStageEnvironment,
  computeStageBackdropStyle
} from '../utils/stage3d/stageEnvironment.mjs';
import { ActionStageOverlayHud, readThemeStageColors } from './ActionStageCommon';
import ActionStageLiteFallback from './ActionStageLiteFallback';

async function disposeThreeResources(ctx) {
  if (ctx.rafId) {
    cancelAnimationFrame(ctx.rafId);
    ctx.rafId = 0;
  }
  if (ctx.timeoutId) {
    clearTimeout(ctx.timeoutId);
    ctx.timeoutId = 0;
  }
  if (ctx.resizeObserver) {
    try { ctx.resizeObserver.disconnect(); } catch {}
    ctx.resizeObserver = null;
  }
  if (ctx.pendingSync && ctx.renderer?.backend?.gl) {
    try {
      ctx.renderer.backend.gl.deleteSync(ctx.pendingSync);
    } catch {}
    ctx.pendingSync = null;
  }

  if (ctx.renderPipeline) {
    try { ctx.renderPipeline.dispose?.(); } catch {}
    ctx.renderPipeline = null;
  }

  if (ctx.skyDome) {
    try { ctx.skyDome.dispose?.(); } catch {}
    ctx.skyDome = null;
  }

  if (ctx.stageEnv) {
    try { ctx.stageEnv.dispose?.(); } catch {}
    ctx.stageEnv = null;
  }

  if (ctx.scene) {
    ctx.scene.traverse((obj) => {
      if (obj.isInstancedMesh && typeof obj.dispose === 'function') {
        try { obj.dispose(); } catch {}
      }
      if (obj.geometry) {
        try { obj.geometry.dispose(); } catch {}
      }
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          for (const key of ['map', 'normalMap', 'roughnessMap', 'aoMap', 'emissiveMap', 'alphaMap']) {
            if (m[key]) {
              try { m[key].dispose(); } catch {}
            }
          }
          try { m.dispose(); } catch {}
        }
      }
    });
    ctx.scene.environment = null;
    ctx.scene = null;
  }

  if (ctx.materials) {
    try { ctx.materials.dispose?.(); } catch {}
    ctx.materials = null;
  }
  if (ctx.textureBank) {
    try { ctx.textureBank.dispose?.(); } catch {}
    ctx.textureBank = null;
  }
  if (ctx.hdriTexture) {
    try { ctx.hdriTexture.dispose(); } catch {}
    ctx.hdriTexture = null;
  }
  if (ctx.envTarget) {
    try { ctx.envTarget.dispose(); } catch {}
    ctx.envTarget = null;
  }
  if (ctx.pmremGenerator) {
    try { ctx.pmremGenerator.dispose(); } catch {}
    ctx.pmremGenerator = null;
  }

  if (ctx.renderer) {
    const renderer = ctx.renderer;
    const gl = renderer.backend?.gl;
    const domElement = renderer.domElement;
    if (domElement && ctx.onContextLost) {
      try { domElement.removeEventListener('webglcontextlost', ctx.onContextLost); } catch {}
      ctx.onContextLost = null;
    }
    try {
      await renderer.dispose();
    } catch {}
    if (gl && typeof gl.getExtension === 'function') {
      try {
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {}
    }
    try {
      domElement?.remove?.();
    } catch {}
    ctx.renderer = null;
  }
}

const SOFTWARE_RENDERER_RE = /\b(swiftshader|subzero|microsoft basic render driver|llvmpipe|softpipe|software adapter|mesa offscreen|angle \(google, vulkan .* swiftshader)\b/i;

let cachedIsSoftwareGpuPromise = null;
function isSoftwareGpuRenderer() {
  if (!cachedIsSoftwareGpuPromise) {
    cachedIsSoftwareGpuPromise = (async () => {
      try {
        if (typeof navigator !== 'undefined' && navigator.gpu?.requestAdapter) {
          const adapter = await navigator.gpu.requestAdapter().catch(() => null);
          if (adapter && adapter.isFallbackAdapter) return true;
          const desc = adapter?.info?.description || adapter?.info?.device || '';
          if (desc && SOFTWARE_RENDERER_RE.test(desc)) return true;
          if (adapter) return false;
          // No WebGPU adapter available — fall back cleanly to WebGL2 path
          return true;
        }
      } catch {}

      try {
        if (typeof document !== 'undefined') {
          const probeCanvas = document.createElement('canvas');
          const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
          if (!gl) return true;
          const dbg = gl.getExtension('WEBGL_debug_renderer_info');
          const rendererStr = dbg
            ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
            : String(gl.getParameter(gl.RENDERER) || '');
          try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch {}
          if (SOFTWARE_RENDERER_RE.test(rendererStr)) return true;
        }
      } catch {}

      return false;
    })();
  }
  return cachedIsSoftwareGpuPromise;
}

// Shared warm renderer pool: keeps one WebGPU/WebGL2 context alive while the app
// window is visible to eliminate cold shader/adapter boot flashes on every action.
// Immediately disposed on visualSleep (tray/minimized/fullscreen game) or 60s idle.
const warmPool = {
  renderer: null,
  pmremGenerator: null,
  textureBank: null,
  isSoftwareGl: false,
  isWebGpu: false,
  envCache: new Map(),
  activeUsers: 0,
  idleTimerId: 0
};

function clearWarmIdleTimer() {
  if (warmPool.idleTimerId) {
    clearTimeout(warmPool.idleTimerId);
    warmPool.idleTimerId = 0;
  }
}

export async function disposeWarmStageRenderer() {
  clearWarmIdleTimer();
  const renderer = warmPool.renderer;
  const pmremGenerator = warmPool.pmremGenerator;
  const textureBank = warmPool.textureBank;
  const envEntries = Array.from(warmPool.envCache.values());
  warmPool.renderer = null;
  warmPool.pmremGenerator = null;
  warmPool.textureBank = null;
  warmPool.envCache.clear();
  warmPool.isSoftwareGl = false;
  warmPool.isWebGpu = false;

  for (const entry of envEntries) {
    try { entry?.hdriTexture?.dispose?.(); } catch {}
    try { entry?.envTarget?.dispose?.(); } catch {}
  }
  if (textureBank) {
    try { textureBank.dispose?.(); } catch {}
  }
  if (pmremGenerator) {
    try { pmremGenerator.dispose(); } catch {}
  }
  if (renderer) {
    const gl = renderer.backend?.gl;
    try { renderer.domElement?.remove?.(); } catch {}
    try { await renderer.dispose(); } catch {}
    if (gl && typeof gl.getExtension === 'function') {
      try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch {}
    }
  }
}

function scheduleWarmIdleDispose() {
  clearWarmIdleTimer();
  warmPool.idleTimerId = setTimeout(() => {
    warmPool.idleTimerId = 0;
    if (warmPool.activeUsers <= 0) {
      disposeWarmStageRenderer().catch(() => {});
    }
  }, RENDERER_IDLE_DISPOSE_MS);
}

async function acquireWarmRenderer() {
  clearWarmIdleTimer();
  if (warmPool.renderer) {
    warmPool.activeUsers += 1;
    return warmPool;
  }
  const isSoftwareGl = await isSoftwareGpuRenderer();
  const renderer = new WebGPURenderer({
    alpha: true,
    antialias: !isSoftwareGl,
    forceWebGL: isSoftwareGl
  });
  await renderer.init();
  const isWebGpu = Boolean(renderer.backend?.isWebGPUBackend);
  const pmremGenerator = new PMREMGenerator(renderer);
  const textureBank = createTextureBank();
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.shadowMap.enabled = !isSoftwareGl;
  if (!isSoftwareGl) {
    renderer.shadowMap.type = PCFShadowMap;
  }
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.display = 'block';

  warmPool.renderer = renderer;
  warmPool.pmremGenerator = pmremGenerator;
  warmPool.textureBank = textureBank;
  warmPool.isSoftwareGl = isSoftwareGl;
  warmPool.isWebGpu = isWebGpu;
  warmPool.activeUsers += 1;
  return warmPool;
}

function getOrCreateCachedEnv(pool, themeId, activeProfile) {
  const cached = pool.envCache.get(themeId);
  if (cached) return cached;
  // Cap VRAM cache to 1 active theme: dispose previous theme HDRI/PMREM before allocating new one.
  for (const [prevThemeId, prevEntry] of pool.envCache.entries()) {
    try { prevEntry?.hdriTexture?.dispose?.(); } catch {}
    try { prevEntry?.envTarget?.dispose?.(); } catch {}
    pool.envCache.delete(prevThemeId);
  }
  let hdriTexture = null;
  let envTarget = null;
  try {
    hdriTexture = createProceduralHdriTexture(activeProfile, 256, 128);
    envTarget = pool.pmremGenerator.fromEquirectangular(hdriTexture);
  } catch {
    const roomEnv = new RoomEnvironment();
    envTarget = pool.pmremGenerator.fromScene(roomEnv, 0.04);
    roomEnv.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => m.dispose());
      }
    });
  }
  const entry = { hdriTexture, envTarget };
  pool.envCache.set(themeId, entry);
  return entry;
}

export default function ActionStage3D({
  actionType = 'clean',
  phase = 'running',
  progressPct = 0,
  speedMbps = 0,
  stage = 'running',
  outcomeCode = '',
  metricValue = null,
  metricUnit = '',
  metricLabel = '',
  metricDecimals = 0,
  statusLabel = '',
  compact = false,
  reducedMotion = false,
  className = '',
  onFirstFrame = null,
  onDismiss = null
}) {
  const { themeId } = useTheme();
  const containerRef = useRef(null);
  const [gpuUnavailable, setGpuUnavailable] = useState(false);
  const [backendLabel, setBackendLabel] = useState('WebGPU');
  const onFirstFrameRef = useRef(onFirstFrame);
  useEffect(() => {
    onFirstFrameRef.current = onFirstFrame;
  }, [onFirstFrame]);

  const resolvedType = resolveActionStageType({ actionType });
  const profile = getTheme3DProfile(themeId);
  const isSettlingNow = phase === 'settling' || phase === 'completed';

  const reducedMotionRef = useRef(reducedMotion);
  useEffect(() => {
    reducedMotionRef.current = reducedMotion;
  }, [reducedMotion]);

  const liveStateRef = useRef({
    progressPct,
    speedMbps,
    stage,
    outcomeCode,
    phase,
    settleStartTime: phase === 'settling' ? performance.now() : null,
    colors: readThemeStageColors()
  });

  useEffect(() => {
    const prevPhase = liveStateRef.current.phase;
    liveStateRef.current.progressPct = progressPct;
    liveStateRef.current.speedMbps = speedMbps;
    liveStateRef.current.stage = stage;
    liveStateRef.current.outcomeCode = outcomeCode;
    liveStateRef.current.phase = phase;
    if (phase === 'settling' && prevPhase !== 'settling') {
      liveStateRef.current.settleStartTime = performance.now();
    } else if (phase !== 'settling') {
      liveStateRef.current.settleStartTime = null;
    }
  }, [progressPct, speedMbps, stage, outcomeCode, phase]);

  useEffect(() => {
    liveStateRef.current.colors = readThemeStageColors();
  }, [themeId]);

  useEffect(() => {
    const host = containerRef.current;
    if (!host || gpuUnavailable) return undefined;

    let disposed = false;
    const ctx = {
      rafId: 0,
      timeoutId: 0,
      pendingSync: null,
      onContextLost: null,
      renderer: null,
      scene: null,
      stageEnv: null,
      skyDome: null,
      hdriTexture: null,
      renderPipeline: null,
      envTarget: null,
      pmremGenerator: null,
      textureBank: null,
      materials: null,
      resizeObserver: null
    };

    let onVisibilityChange = null;

    const boot = async () => {
      let pool = null;
      try {
        pool = await acquireWarmRenderer();
        if (disposed) {
          warmPool.activeUsers = Math.max(0, warmPool.activeUsers - 1);
          if (warmPool.activeUsers === 0) scheduleWarmIdleDispose();
          return;
        }

        const { renderer, isSoftwareGl, isWebGpu, textureBank } = pool;
        ctx.renderer = renderer;
        ctx.sharedPool = true;
        setBackendLabel(isWebGpu ? 'WebGPU' : 'WebGL2');

        const handleContextLost = (ev) => {
          if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
          disposeWarmStageRenderer().catch(() => {});
          if (!disposed) setGpuUnavailable(true);
        };
        ctx.onContextLost = handleContextLost;
        renderer.domElement?.addEventListener?.('webglcontextlost', handleContextLost, false);

        const gpuDevice = renderer.backend?.device;
        if (gpuDevice?.lost && typeof gpuDevice.lost.then === 'function') {
          gpuDevice.lost.then(() => {
            disposeWarmStageRenderer().catch(() => {});
            if (!disposed) setGpuUnavailable(true);
          }).catch(() => {});
        }

        const activeProfile = getTheme3DProfile(themeId);
        const grade = computeThemeColorGrade(activeProfile);
        const width = Math.max(240, host.clientWidth || 560);
        const height = Math.max(120, host.clientHeight || 190);
        const targetDpr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2.0);

        renderer.setPixelRatio(targetDpr);
        renderer.setSize(width, height, false);
        renderer.toneMapping = ACESFilmicToneMapping;
        renderer.toneMappingExposure = grade.exposure;
        renderer.shadowMap.enabled = !isSoftwareGl;
        if (!isSoftwareGl) {
          renderer.shadowMap.type = PCFShadowMap;
        }
        renderer.setClearColor(0x000000, 0);

        if (renderer.domElement.parentNode !== host) {
          host.appendChild(renderer.domElement);
        }

        const scene = new Scene();
        scene.background = null;
        ctx.scene = scene;

        // Cached per-theme HDRI/PMREM environment (falls back cleanly to RoomEnvironment)
        const cachedEnv = getOrCreateCachedEnv(pool, themeId, activeProfile);
        if (cachedEnv.hdriTexture) {
          try {
            const skyDome = buildOpticalSkyDome(activeProfile, cachedEnv.hdriTexture);
            ctx.skyDome = skyDome;
            scene.add(skyDome.mesh);
          } catch {}
        }
        scene.environment = cachedEnv.envTarget.texture;
        scene.environmentIntensity = (activeProfile.envIntensity ?? 1.0) * 0.44;

        const camera = new PerspectiveCamera(30, width / height, 0.1, 40);
        camera.position.set(0, 0.46, 4.22);
        camera.lookAt(0, -0.04, 0);

        const materials = createThemeStageMaterials(themeId, textureBank);
        ctx.materials = materials;

        // Calibrated Cinema 3-Point Studio Lighting (deep obsidian contrast, zero glass/bezel washout)
        const keyLight = new DirectionalLight(
          new Color(activeProfile.keyColor || '#fff4e6'),
          (activeProfile.keyIntensity || 2.2) * 0.68
        );
        keyLight.position.set(3.8, 5.4, 4.4);
        if (!isSoftwareGl) {
          keyLight.castShadow = true;
          keyLight.shadow.mapSize.set(2048, 2048);
          keyLight.shadow.camera.near = 1;
          keyLight.shadow.camera.far = 14;
          const d = 2.35;
          keyLight.shadow.camera.left = -d;
          keyLight.shadow.camera.right = d;
          keyLight.shadow.camera.top = d;
          keyLight.shadow.camera.bottom = -d;
          keyLight.shadow.radius = 3.2;
          keyLight.shadow.bias = -0.0002;
          keyLight.shadow.normalBias = 0.015;
        }

        // Restrained hemisphere fill preserves deep recessed shadows
        const hemiLight = new HemisphereLight(
          new Color(activeProfile.isLight ? '#dde8f8' : '#7ba0cc'),
          new Color(activeProfile.isLight ? '#94a3b8' : '#080c14'),
          activeProfile.isLight ? 0.36 : 0.24
        );

        const accentRim = new DirectionalLight(
          new Color(activeProfile.rimAColor || activeProfile.coreColor),
          (activeProfile.rimAIntensity || 1.45) * 0.46
        );
        accentRim.position.set(-4.6, 2.2, -3.2);

        const secondaryRim = new DirectionalLight(
          new Color(activeProfile.rimBColor || activeProfile.secondaryColor),
          (activeProfile.rimBIntensity || 1.25) * 0.36
        );
        secondaryRim.position.set(4.5, -1.2, -3.2);

        // Offset slightly off-axis so sapphire crystal catches a crisp bevel highlight instead of a white blob
        const coreGlowLight = new PointLight(new Color(activeProfile.coreColor), 0.30, 4.5, 2.2);
        coreGlowLight.position.set(0.32, 0.38, 1.85);

        const floorBounceLight = new PointLight(new Color(activeProfile.secondaryColor), 0.16, 4.2, 2.2);
        floorBounceLight.position.set(0, -1.08, 0.95);

        scene.add(keyLight, hemiLight, accentRim, secondaryRim, coreGlowLight, floorBounceLight);

        // Grounded precision studio turntable pedestal, planar reflection, caustics, Fresnel rim, volumetrics & instanced motes
        const stageEnv = buildStudioStageEnvironment(materials, { isSoftwareGl, textureBank });
        ctx.stageEnv = stageEnv;
        scene.add(stageEnv.root);

        const rig = buildActionRig(resolvedType, materials);
        rig.root.traverse((obj) => {
          if (obj.isMesh && obj.geometry && !isSoftwareGl && !obj.material?.transparent) {
            obj.castShadow = true;
            obj.receiveShadow = true;
          }
        });
        scene.add(rig.root);

        // Selective MRT Emissive Bloom + Zero-Leak Alpha-Weighted Color Grade + LDR FXAA (GPU hardware only)
        let renderPipeline = null;
        if (!isSoftwareGl) {
          try {
            renderPipeline = new RenderPipeline(renderer);
            const scenePass = pass(scene, camera);
            let baseColor;
            let bloomPass;
            try {
              scenePass.setMRT(mrt({ output, emissive }));
              baseColor = scenePass.getTextureNode('output');
              const emissiveColor = scenePass.getTextureNode('emissive');
              bloomPass = bloom(
                emissiveColor,
                grade.bloomStrength * 0.85,
                grade.bloomRadius,
                0.18
              );
            } catch {
              baseColor = scenePass.getTextureNode('output');
              bloomPass = bloom(
                baseColor,
                grade.bloomStrength * 0.55,
                grade.bloomRadius * 0.72,
                Math.min(1.18, Math.max(0.96, grade.bloomThreshold * 1.12))
              );
            }

            const baseAlpha = baseColor.a.clamp(0.0, 1.0);
            const bloomLuma = dot(bloomPass.rgb, vec3(0.2126, 0.7152, 0.0722));
            const outAlpha = baseAlpha.max(bloomLuma.mul(0.55).clamp(0.0, 0.28)).clamp(0.0, 1.0);

            const rawRgb = baseColor.rgb.add(bloomPass.rgb);
            const luma = dot(rawRgb, vec3(0.2126, 0.7152, 0.0722));
            const saturated = mix(vec3(luma), rawRgb, float(grade.saturation));
            const contrasted = saturated.sub(0.5).mul(float(grade.contrast)).add(0.5);
            const gradedRaw = contrasted
              .mul(vec3(grade.gainRgb[0], grade.gainRgb[1], grade.gainRgb[2]))
              .add(vec3(grade.liftRgb[0], grade.liftRgb[1], grade.liftRgb[2]));

            const vigDist = screenUV.sub(0.5).length();
            const vignette = float(1.0).sub(vigDist.mul(float(grade.vignetteStrength * 1.25))).clamp(0.82, 1.0);

            // Weight lift/contrast strictly by baseAlpha so transparent canvas pixels stay pure zero (zero leaks)
            const gradedOpaque = mix(vec3(0.0), clamp(gradedRaw.mul(vignette), 0.0, 1.0), baseAlpha);
            const softHalo = mix(bloomPass.rgb.mul(0.52), vec3(0.0), baseAlpha);
            const preAa = vec4(clamp(gradedOpaque.add(softHalo), 0.0, 1.0), outAlpha);
            renderPipeline.outputNode = fxaa(preAa);
            ctx.renderPipeline = renderPipeline;
          } catch {
            renderPipeline = null;
            ctx.renderPipeline = null;
          }
        }

        if (typeof ResizeObserver === 'function') {
          let lastW = Math.round(width);
          let lastH = Math.round(height);
          ctx.resizeObserver = new ResizeObserver((entries) => {
            if (disposed || !ctx.renderer) return;
            const rect = entries[0]?.contentRect;
            // Ignore collapsed transition frames (height < 60px) and unchanged sizes so
            // WebGPU never reallocates its swapchain during the slide-open/close animation.
            if (!rect || rect.width < 120 || rect.height < 60) return;
            const nextW = Math.round(rect.width);
            const nextH = Math.round(rect.height);
            if (Math.abs(nextW - lastW) < 2 && Math.abs(nextH - lastH) < 2) return;
            lastW = nextW;
            lastH = nextH;
            camera.aspect = nextW / nextH;
            camera.updateProjectionMatrix();
            ctx.renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2.0));
            ctx.renderer.setSize(nextW, nextH, false);
          });
          ctx.resizeObserver.observe(host);
        }

        const startTime = performance.now();
        let lastFrameTime = startTime;
        let camX = 0;
        let camY = 0.46;
        let camZ = 4.22;

        const scheduleAfterDraw = (cb) => {
          const gl = renderer.backend?.gl;
          if (gl && typeof gl.fenceSync === 'function') {
            const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
            ctx.pendingSync = sync || null;
            gl.flush();
            const poll = () => {
              if (disposed || document.hidden) {
                if (ctx.pendingSync) {
                  try { gl.deleteSync(ctx.pendingSync); } catch {}
                  ctx.pendingSync = null;
                }
                return;
              }
              const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
              if (status === gl.UNSIGNALED) {
                ctx.timeoutId = window.setTimeout(poll, 5);
              } else {
                if (sync) {
                  try { gl.deleteSync(sync); } catch {}
                  if (ctx.pendingSync === sync) ctx.pendingSync = null;
                }
                ctx.timeoutId = window.setTimeout(cb, 80);
              }
            };
            ctx.timeoutId = window.setTimeout(poll, 5);
          } else {
            ctx.timeoutId = window.setTimeout(cb, 80);
          }
        };

        const animate = (nowArg) => {
          ctx.rafId = 0;
          if (disposed || document.hidden) return;
          const now = typeof nowArg === 'number' ? nowArg : performance.now();
          const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
          lastFrameTime = now;
          const elapsedSec = (now - startTime) / 1000;
          const st = liveStateRef.current;
          const isReduced = Boolean(reducedMotionRef.current);

          const liveColors = st.colors || readThemeStageColors();
          const isSettling = st.phase === 'settling' || st.phase === 'completed';
          const settle01 = isSettling && st.settleStartTime
            ? Math.min(1, (now - st.settleStartTime) / SETTLE_DURATION_MS)
            : (st.phase === 'completed' ? 1 : 0);
          const progress01 = Math.max(0, Math.min(1, Number(st.progressPct || 0) / 100));

          coreGlowLight.color.set(
            isSettling ? activeProfile.secondaryColor : activeProfile.coreColor
          );
          coreGlowLight.intensity = isSettling
            ? 0.36 - settle01 * 0.12
            : 0.28 + Math.sin(elapsedSec * 2.4) * 0.06 * (isReduced ? 0 : 1);

          const liveMotionFactor = isReduced ? 0 : (1 - settle01 * 0.85);
          const targetCamX = Math.sin(elapsedSec * 0.46) * 0.20 * liveMotionFactor;
          const targetCamY = 0.46 + Math.cos(elapsedSec * 0.38) * 0.05 * liveMotionFactor;
          const targetCamZ = isSettling ? 4.22 - settle01 * 0.24 : 4.22;
          const dampAlpha = 1 - Math.exp(-5.0 * dt);
          camX += (targetCamX - camX) * dampAlpha;
          camY += (targetCamY - camY) * dampAlpha;
          camZ += (targetCamZ - camZ) * dampAlpha;
          camera.position.set(camX, camY, camZ);
          camera.lookAt(0, -0.04, 0);

          const rigState = {
            progress01,
            speedMbps: Number(st.speedMbps || 0),
            stage: st.stage,
            outcomeCode: st.outcomeCode,
            isSettling,
            settle01,
            accentColor: liveColors.accent,
            secondaryColor: liveColors.secondary
          };

          stageEnv.update(elapsedSec, rigState, dt);
          rig.update(elapsedSec, rigState, dt);

          if (renderPipeline) {
            renderPipeline.render();
          } else {
            renderer.render(scene, camera);
          }

          if (isSoftwareGl) {
            scheduleAfterDraw(() => animate(performance.now()));
          } else {
            ctx.rafId = requestAnimationFrame(animate);
          }
        };

        onVisibilityChange = () => {
          if (disposed) return;
          if (document.hidden) {
            if (ctx.rafId) {
              cancelAnimationFrame(ctx.rafId);
              ctx.rafId = 0;
            }
            if (ctx.timeoutId) {
              clearTimeout(ctx.timeoutId);
              ctx.timeoutId = 0;
            }
          } else if (!ctx.rafId && !ctx.timeoutId) {
            lastFrameTime = performance.now();
            ctx.rafId = requestAnimationFrame(animate);
          }
        };
        document.addEventListener('visibilitychange', onVisibilityChange);

        // Draw one immediate Frame 0 so the 3D hero hardware appears instantly without blank flash
        try {
          stageEnv.update(0, {
            progress01: Math.max(0, Math.min(1, Number(liveStateRef.current.progressPct || 0) / 100)),
            speedMbps: Number(liveStateRef.current.speedMbps || 0),
            stage: liveStateRef.current.stage,
            outcomeCode: liveStateRef.current.outcomeCode,
            isSettling: liveStateRef.current.phase === 'settling' || liveStateRef.current.phase === 'completed',
            settle01: 0
          }, 0.016);
          rig.update(0, {
            progress01: Math.max(0, Math.min(1, Number(liveStateRef.current.progressPct || 0) / 100)),
            speedMbps: Number(liveStateRef.current.speedMbps || 0),
            stage: liveStateRef.current.stage,
            outcomeCode: liveStateRef.current.outcomeCode,
            isSettling: liveStateRef.current.phase === 'settling' || liveStateRef.current.phase === 'completed',
            settle01: 0
          }, 0.016);
          if (renderPipeline) renderPipeline.render();
          else renderer.render(scene, camera);
        } catch {}

        // Mark ready ONLY after the browser has had a frame to present the WebGPU buffer
        const notifyReady = () => {
          if (disposed) return;
          try { onFirstFrameRef.current?.(); } catch {}
        };
        if (typeof requestAnimationFrame === 'function') {
          ctx.rafId = requestAnimationFrame(() => {
            ctx.rafId = 0;
            notifyReady();
            if (!disposed && !document.hidden) {
              ctx.rafId = requestAnimationFrame(animate);
            }
          });
        } else {
          notifyReady();
        }
      } catch {
        if (!disposed) {
          setGpuUnavailable(true);
        }
        try { onFirstFrameRef.current?.(); } catch {}
        if (ctx.sharedPool) {
          ctx.renderer = null;
          warmPool.activeUsers = Math.max(0, warmPool.activeUsers - 1);
          if (warmPool.activeUsers === 0) scheduleWarmIdleDispose();
        }
        await disposeThreeResources(ctx);
      }
    };

    boot();

    return () => {
      disposed = true;
      if (onVisibilityChange) {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (ctx.sharedPool && ctx.renderer) {
        const sharedRenderer = ctx.renderer;
        if (ctx.onContextLost) {
          try { sharedRenderer.domElement?.removeEventListener?.('webglcontextlost', ctx.onContextLost); } catch {}
          ctx.onContextLost = null;
        }
        if (sharedRenderer.domElement?.parentNode === host) {
          try { host.removeChild(sharedRenderer.domElement); } catch {}
        }
        ctx.renderer = null;
        warmPool.activeUsers = Math.max(0, warmPool.activeUsers - 1);
        if (warmPool.activeUsers === 0) scheduleWarmIdleDispose();
      }
      disposeThreeResources(ctx);
    };
  }, [resolvedType, themeId, gpuUnavailable]);

  if (gpuUnavailable) {
    return (
      <ActionStageLiteFallback
        actionType={resolvedType}
        phase={phase}
        progressPct={progressPct}
        metricValue={metricValue}
        metricUnit={metricUnit}
        metricLabel={metricLabel}
        metricDecimals={metricDecimals}
        statusLabel={statusLabel}
        compact={compact}
        reducedMotion={reducedMotion}
        className={className}
      />
    );
  }

  const backdropStyle = computeStageBackdropStyle(profile, isSettlingNow);

  return (
    <div
      data-stage-type={resolvedType}
      data-stage-theme={themeId}
      data-stage-backend={backendLabel.toLowerCase()}
      data-scene-name={ACTION_STAGE_SCENES[resolvedType]?.name || ''}
      style={{
        background: backdropStyle.background,
        borderColor: backdropStyle.borderColor,
        boxShadow: backdropStyle.boxShadow
      }}
      className={`action-stage-oled relative w-full ${compact ? 'h-40' : 'h-48 sm:h-52'} rounded-2xl border overflow-hidden select-none ${className}`}
    >
      {/* Subtle architectural perspective grid etched into stage background */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          opacity: profile.isLight ? 0.12 : 0.11,
          backgroundImage: profile.isLight
            ? 'radial-gradient(rgba(15,23,42,0.16) 1px, transparent 1px)'
            : 'radial-gradient(rgba(255,255,255,0.15) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
          maskImage: 'radial-gradient(ellipse 76% 74% at 50% 54%, black 22%, transparent 100%)',
          WebkitMaskImage: 'radial-gradient(ellipse 76% 74% at 50% 54%, black 22%, transparent 100%)'
        }}
      />
      <div
        ref={containerRef}
        className={`w-full ${compact ? 'h-40' : 'h-48 sm:h-52'} relative z-[1]`}
      />
      <ActionStageOverlayHud
        actionType={resolvedType}
        phase={phase}
        progressPct={progressPct}
        metricValue={metricValue}
        metricUnit={metricUnit}
        metricLabel={metricLabel}
        metricDecimals={metricDecimals}
        statusLabel={statusLabel}
        backendLabel={backendLabel}
        compact={compact}
        reducedMotion={reducedMotion}
        isLight={Boolean(profile.isLight)}
        onDismiss={onDismiss}
      />
    </div>
  );
}
