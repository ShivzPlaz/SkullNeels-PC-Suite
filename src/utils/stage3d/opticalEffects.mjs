/**
 * WebGPU / TSL Optical & Atmospheric Shader Systems for ActionStage3D
 *
 * Provides theme-dynamic, GPU-safe implementations of:
 *   - Flow-mapped animated water / optical caustics
 *   - Fresnel grazing rim light shells
 *   - Subsurface-scattering backlit translucent energy cores
 *   - Soft depth-faded volumetric light shafts (god rays)
 *   - Procedural equirectangular HDRI sky dome + PMREM environment
 *   - Real planar reflection surface (GPU reflector node + software-GL Fresnel fallback)
 *   - UV1 channel helper for PBR ambient occlusion maps
 */

import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  Color,
  DataTexture,
  DoubleSide,
  EquirectangularReflectionMapping,
  FloatType,
  LinearFilter,
  Mesh,
  MeshBasicNodeMaterial,
  MeshPhysicalMaterial,
  MeshPhysicalNodeMaterial,
  NoColorSpace,
  PlaneGeometry,
  RGBAFormat,
  RepeatWrapping,
  SphereGeometry
} from 'three/webgpu';
import {
  cameraPosition,
  color as tslColor,
  float,
  mix,
  normalWorld,
  positionWorld,
  reflector,
  texture as tslTexture,
  time,
  uniform,
  uv,
  vec2,
  vec3
} from 'three/tsl';
import {
  computeThemeColorGrade,
  generateHdriSkyData
} from './proceduralNoise.mjs';

/**
 * Ensures geometry exposes a secondary `uv1` attribute so Three.js `aoMap`
 * modulates crevices cleanly without falling back to empty coordinates.
 */
export function ensureUv1ForAO(geometry) {
  if (!geometry?.attributes) return geometry;
  if (!geometry.attributes.uv1 && geometry.attributes.uv) {
    const src = geometry.attributes.uv;
    geometry.setAttribute('uv1', new BufferAttribute(src.array.slice(), src.itemSize));
  }
  return geometry;
}

/**
 * Builds a linear floating-point procedural equirectangular HDRI sky texture
 * customized for the active theme's zenith, horizon, studio softboxes, and sun lobe.
 */
export function createProceduralHdriTexture(profile, width = 128, height = 64) {
  const hdrData = generateHdriSkyData(width, height, profile);
  const tex = new DataTexture(hdrData, width, height, RGBAFormat, FloatType);
  tex.mapping = EquirectangularReflectionMapping;
  tex.colorSpace = NoColorSpace;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Subtle far-field HDRI sky dome for atmospheric depth behind the studio stage
 * (low opacity so the app's collector backdrop & UI remain harmoniously visible).
 */
export function buildOpticalSkyDome(profile, hdriTexture) {
  const isLight = Boolean(profile?.isLight);
  const mat = new MeshBasicNodeMaterial({
    map: hdriTexture,
    side: BackSide,
    transparent: true,
    opacity: isLight ? 0.16 : 0.22,
    depthWrite: false,
    toneMapped: true
  });
  const geo = new SphereGeometry(18, 28, 16);
  const dome = new Mesh(geo, mat);
  dome.renderOrder = -10;
  return {
    mesh: dome,
    dispose() {
      try { geo.dispose(); } catch {}
      try { mat.dispose(); } catch {}
    }
  };
}

/**
 * Creates a TSL Fresnel rim-light shell material tinted dynamically to the theme.
 */
export function createFresnelRimMaterial(profile, options = {}) {
  const grade = computeThemeColorGrade(profile);
  const rimColor = new Color(options.colorHex || grade.accentHex);
  const power = float(options.power ?? grade.fresnelPower);
  const uIntensity = uniform(options.intensity ?? grade.fresnelIntensity);

  const viewDir = cameraPosition.sub(positionWorld).normalize();
  const nDotV = normalWorld.dot(viewDir).abs().saturate();
  const fresnel = float(1.0).sub(nDotV).pow(power);

  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide
  });
  mat.colorNode = tslColor(rimColor).mul(fresnel.mul(uIntensity));
  mat.opacityNode = fresnel.mul(float(options.opacity ?? 0.65)).saturate();
  mat.userData = { uIntensity };
  return mat;
}

/**
 * Creates a flow-mapped animated water / optical caustics disc/ring material using
 * dual-layer Voronoi caustics advected by a divergence-free curl-noise flow map.
 */
export function createCausticsFlowMaterial(profile, textureBank) {
  const grade = computeThemeColorGrade(profile);
  const causticsTex = textureBank?.optical?.causticsMap;
  const flowTex = textureBank?.optical?.flowMap;
  const uIntensity = uniform(grade.causticsIntensity);
  const uSpeed = uniform(grade.causticsSpeed);
  const uBlendColor = uniform(new Color(grade.accentHex));
  const secondaryCol = tslColor(new Color(grade.secondaryHex));

  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide
  });

  if (causticsTex && flowTex) {
    causticsTex.wrapS = RepeatWrapping;
    causticsTex.wrapT = RepeatWrapping;
    flowTex.wrapS = RepeatWrapping;
    flowTex.wrapT = RepeatWrapping;

    const baseUv = uv().mul(2.4);
    const t = time.mul(uSpeed);

    // Two-phase flow-map advection prevents stretching artifacts cleanly
    const flowSample = tslTexture(flowTex, baseUv.add(vec2(t.mul(0.08), t.mul(-0.05)))).rg.sub(0.5).mul(2.0);
    const flowOffset = flowSample.mul(float(grade.flowStrength));

    const uvA = baseUv.add(flowOffset).add(vec2(t.mul(0.11), t.mul(0.07)));
    const uvB = baseUv.mul(1.37).sub(flowOffset.mul(0.85)).add(vec2(t.mul(-0.09), t.mul(0.13)));

    const cA = tslTexture(causticsTex, uvA).rgb;
    const cB = tslTexture(causticsTex, uvB).rgb;
    const interference = cA.mul(cB).mul(2.6).add(cA.add(cB).mul(0.28));

    // Soft radial ring mask so caustics concentrate elegantly around the pedestal rim
    const centered = uv().sub(0.5).mul(2.0);
    const dist = centered.length();
    const ringFade = float(1.0).sub(dist.sub(0.72).abs().mul(3.4)).clamp(0.0, 1.0);
    const innerDiscFade = float(1.0).sub(dist.mul(1.06)).clamp(0.0, 1.0).mul(0.45);
    const mask = ringFade.max(innerDiscFade);

    const tintMix = mix(uBlendColor, secondaryCol, cB.r.clamp(0.0, 1.0));
    mat.colorNode = interference.mul(tintMix).mul(uIntensity.mul(1.6));
    mat.opacityNode = mask.mul(interference.g.clamp(0.0, 1.0)).mul(uIntensity).clamp(0.0, 0.72);
  } else {
    mat.colorNode = uBlendColor;
    mat.opacityNode = float(0.18);
  }

  mat.userData = { uIntensity, uSpeed, uBlendColor };
  return mat;
}

/**
 * Creates a translucent backlit subsurface-scattering (SSS) core material
 * combining MeshPhysical sheen/thickness/attenuation with a view-dependent rim scatter node.
 */
export function createSubsurfaceCoreMaterial(profile, textureBank) {
  const grade = computeThemeColorGrade(profile);
  const coreCol = new Color(profile?.coreColor || '#ff7024');
  const secCol = new Color(profile?.secondaryColor || '#22f3c4');
  const roughMap = textureBank?.bank?.frost?.roughnessMap || null;

  const mat = new MeshPhysicalNodeMaterial({
    color: coreCol,
    metalness: 0.08,
    roughness: 0.24,
    roughnessMap: roughMap,
    clearcoat: 0.85,
    clearcoatRoughness: 0.08,
    sheen: 0.65,
    sheenRoughness: 0.35,
    sheenColor: secCol,
    thickness: 0.9,
    attenuationColor: coreCol,
    attenuationDistance: 0.85,
    iridescence: profile?.chassisIridescence || 0.22,
    iridescenceIOR: 1.38,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    side: DoubleSide
  });

  const viewDir = cameraPosition.sub(positionWorld).normalize();
  const nDotV = normalWorld.dot(viewDir).abs().saturate();
  // Wrap-diffuse SSS approximation boosts thin grazing silhouettes + inner transmission
  const wrapRim = float(1.0).sub(nDotV).pow(2.0);
  const pulse = float(0.84).add(time.mul(2.1).sin().mul(0.16));
  const sssStrength = float(grade.sssIntensity).mul(wrapRim.mul(1.15).add(0.18)).mul(pulse);
  mat.emissiveNode = mix(tslColor(coreCol), tslColor(secCol), wrapRim).mul(sssStrength);

  return mat;
}

/**
 * Soft depth-faded volumetric light-shaft cone material (zero hard cone edges).
 */
export function createVolumetricShaftMaterial(profile, options = {}) {
  const grade = computeThemeColorGrade(profile);
  const shaftColor = new Color(options.colorHex || grade.accentHex);
  const uOpacity = uniform(options.opacity ?? grade.volumetricIntensity);

  const viewDir = cameraPosition.sub(positionWorld).normalize();
  const edgeFade = normalWorld.dot(viewDir).abs().saturate().pow(1.85);
  // UV.y fades smoothly from bright emitter origin (1) down to wispy floor dissipation (0)
  const heightFade = uv().y.pow(1.7).mul(float(1.0).sub(uv().y.pow(6.0)));

  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide
  });
  mat.colorNode = tslColor(shaftColor).mul(float(1.25));
  mat.opacityNode = edgeFade.mul(heightFade).mul(uOpacity).clamp(0.0, 0.55);
  mat.userData = { uOpacity };
  return mat;
}

/**
 * Builds the planar reflection layer sitting flush above the machined turntable deck.
 * Uses real-time WebGPU/TSL `reflector()` on GPU hardware; uses a Fresnel sheen disc
 * on software WebGL so scene framing stays identical without dual-pass stalls.
 */
export function createReflectivePedestalMesh(profile, { isSoftwareGl = false, floorY = -0.84 } = {}) {
  const grade = computeThemeColorGrade(profile);
  const geo = new PlaneGeometry(4.2, 4.2);

  let mat = null;
  let reflectorNode = null;

  if (!isSoftwareGl && typeof reflector === 'function') {
    try {
      reflectorNode = reflector({ resolutionScale: 0.65 });
      const viewDir = cameraPosition.sub(positionWorld).normalize();
      const nDotV = normalWorld.dot(viewDir).abs().saturate();
      const fresnel = float(0.22).add(float(1.0).sub(nDotV).pow(2.6).mul(0.78));
      const centered = uv().sub(0.5).mul(2.0);
      const discMask = float(1.0).sub(centered.length().sub(0.78).div(0.22).clamp(0.0, 1.0));

      mat = new MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false
      });
      const tint = tslColor(new Color(profile?.isLight ? '#dbeafe' : '#0b1220'));
      mat.colorNode = mix(tint, reflectorNode.rgb, float(0.92));
      mat.opacityNode = fresnel.mul(discMask).mul(float(Math.min(0.62, grade.reflectionStrength * 1.18))).clamp(0.0, 0.58);
    } catch {
      reflectorNode = null;
      mat = null;
    }
  }

  if (!mat) {
    mat = new MeshPhysicalMaterial({
      color: new Color(profile?.isLight ? '#cbd5e1' : '#0f172a'),
      metalness: 0.92,
      roughness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      transparent: true,
      opacity: grade.reflectionStrength * 0.58,
      depthWrite: false
    });
  }

  const mesh = new Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = floorY + 0.008;
  // Reflector target needs to be added to scene/parent tree
  if (reflectorNode?.target) {
    mesh.add(reflectorNode.target);
  }

  return {
    mesh,
    hasLiveReflector: Boolean(reflectorNode),
    dispose() {
      try { reflectorNode?.dispose?.(); } catch {}
      try { geo.dispose(); } catch {}
      try { mat.dispose(); } catch {}
    }
  };
}

/**
 * Utility helper returning a radial vec3 shader color safely from hex.
 */
export function hexToVec3Node(hex) {
  const c = new Color(hex);
  return vec3(c.r, c.g, c.b);
}
