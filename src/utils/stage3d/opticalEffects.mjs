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
  CircleGeometry,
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
 * Ultra-subtle obsidian studio dome (zero horizon seam, zero HDR white/pink edge leaks).
 * Raw HDR softboxes stay strictly inside `scene.environment` for crisp PBR metal reflections.
 */
export function buildOpticalSkyDome(profile, _hdriTexture) {
  const isLight = Boolean(profile?.isLight);
  const coreCol = new Color(profile?.coreColor || '#ff7024');
  const secCol = new Color(profile?.secondaryColor || '#22f3c4');
  const baseDark = new Color(isLight ? '#0b1019' : '#020408');

  const mat = new MeshBasicNodeMaterial({
    side: BackSide,
    transparent: true,
    depthWrite: false,
    toneMapped: true
  });

  // Smooth vertical dome gradient — strictly bounded, zero seam discontinuity, zero light leaks
  const dirY = positionWorld.normalize().y;
  const centerGlow = float(1.0).sub(dirY.abs().mul(2.1).clamp(0.0, 1.0)).pow(2.2);
  const sideBias = positionWorld.normalize().x.mul(0.5).add(0.5).clamp(0.0, 1.0);
  const subtleTint = mix(tslColor(coreCol), tslColor(secCol), sideBias).mul(float(isLight ? 0.055 : 0.075));
  mat.colorNode = tslColor(baseDark).add(subtleTint.mul(centerGlow));
  mat.opacityNode = centerGlow.mul(float(isLight ? 0.14 : 0.22)).clamp(0.0, 0.24);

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
 * Creates a crisp TSL Fresnel rim-light shell material tinted dynamically to the theme.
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
  mat.opacityNode = fresnel.mul(float(options.opacity ?? 0.34)).saturate().clamp(0.0, 0.38);
  mat.userData = { uIntensity };
  return mat;
}

/**
 * Creates a delicate flow-mapped animated optical caustics ring material using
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

    const flowSample = tslTexture(flowTex, baseUv.add(vec2(t.mul(0.08), t.mul(-0.05)))).rg.sub(0.5).mul(2.0);
    const flowOffset = flowSample.mul(float(grade.flowStrength));

    const uvA = baseUv.add(flowOffset).add(vec2(t.mul(0.11), t.mul(0.07)));
    const uvB = baseUv.mul(1.37).sub(flowOffset.mul(0.85)).add(vec2(t.mul(-0.09), t.mul(0.13)));

    const cA = tslTexture(causticsTex, uvA).rgb;
    const cB = tslTexture(causticsTex, uvB).rgb;
    // Restrained interference peaks keep dark obsidian pedestal deep and glossy (no milky sludge)
    const interference = cA.mul(cB).mul(1.25).add(cA.add(cB).mul(0.08));

    // Concentrate subtle optical refractions tightly along the machined ring bevel
    const centered = uv().sub(0.5).mul(2.0);
    const dist = centered.length();
    const ringFade = float(1.0).sub(dist.sub(0.76).abs().mul(4.5)).clamp(0.0, 1.0);
    const outerFade = float(1.0).sub(dist.sub(0.86).div(0.14).clamp(0.0, 1.0));
    const mask = ringFade.mul(outerFade);

    const tintMix = mix(uBlendColor, secondaryCol, cB.r.clamp(0.0, 1.0));
    mat.colorNode = interference.mul(tintMix).mul(uIntensity.mul(1.05));
    mat.opacityNode = mask.mul(interference.g.clamp(0.0, 1.0)).mul(uIntensity).clamp(0.0, 0.28);
  } else {
    mat.colorNode = uBlendColor;
    mat.opacityNode = float(0.08);
  }

  mat.userData = { uIntensity, uSpeed, uBlendColor };
  return mat;
}

/**
 * Creates a restrained backlit subsurface-scattering (SSS) core cushion material.
 * Never produces milky white glare underneath hero instruments.
 */
export function createSubsurfaceCoreMaterial(profile, textureBank) {
  const grade = computeThemeColorGrade(profile);
  const coreCol = new Color(profile?.coreColor || '#ff7024');
  const secCol = new Color(profile?.secondaryColor || '#22f3c4');
  const roughMap = textureBank?.bank?.frost?.roughnessMap || null;

  const mat = new MeshPhysicalNodeMaterial({
    color: coreCol,
    metalness: 0.08,
    roughness: 0.36,
    roughnessMap: roughMap,
    clearcoat: 0.35,
    clearcoatRoughness: 0.22,
    sheen: 0.16,
    sheenRoughness: 0.45,
    sheenColor: secCol,
    thickness: 0.55,
    attenuationColor: coreCol,
    attenuationDistance: 0.9,
    iridescence: (profile?.chassisIridescence || 0.08) * 0.5,
    iridescenceIOR: 1.38,
    envMapIntensity: 0.32,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
    side: DoubleSide
  });

  const viewDir = cameraPosition.sub(positionWorld).normalize();
  const nDotV = normalWorld.dot(viewDir).abs().saturate();
  const wrapRim = float(1.0).sub(nDotV).pow(2.6);
  const pulse = float(0.86).add(time.mul(2.1).sin().mul(0.14));
  const sssStrength = float(grade.sssIntensity).mul(wrapRim.mul(0.85).add(0.10)).mul(pulse);
  mat.emissiveNode = mix(tslColor(coreCol), tslColor(secCol), wrapRim).mul(sssStrength);

  return mat;
}

/**
 * Whisper-soft depth-faded volumetric light-shaft cone material (zero hard edges, zero wash).
 */
export function createVolumetricShaftMaterial(profile, options = {}) {
  const grade = computeThemeColorGrade(profile);
  const shaftColor = new Color(options.colorHex || grade.accentHex);
  const uOpacity = uniform(options.opacity ?? grade.volumetricIntensity);

  const viewDir = cameraPosition.sub(positionWorld).normalize();
  const edgeFade = normalWorld.dot(viewDir).abs().saturate().pow(2.8);
  const heightFade = uv().y.pow(2.0).mul(float(1.0).sub(uv().y.pow(5.0)));

  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide
  });
  mat.colorNode = tslColor(shaftColor).mul(float(0.68));
  mat.opacityNode = edgeFade.mul(heightFade).mul(uOpacity).clamp(0.0, 0.18);
  mat.userData = { uOpacity };
  return mat;
}

/**
 * Builds the circular smoked-obsidian planar reflection layer flush over the turntable deck.
 * Uses CircleGeometry so specular sheen NEVER spills outside the pedestal on ANY backend.
 */
export function createReflectivePedestalMesh(profile, { isSoftwareGl = false, floorY = -0.84 } = {}) {
  const grade = computeThemeColorGrade(profile);
  const geo = new CircleGeometry(2.12, 64);

  let mat = null;
  let reflectorNode = null;

  if (!isSoftwareGl && typeof reflector === 'function') {
    try {
      reflectorNode = reflector({ resolutionScale: 0.5 });
      const viewDir = cameraPosition.sub(positionWorld).normalize();
      const nDotV = normalWorld.dot(viewDir).abs().saturate();
      // Deep smoked-obsidian Fresnel reflection (crisp hero mirror, never milky horizon wash)
      const fresnel = float(0.08).add(float(1.0).sub(nDotV).pow(3.0).mul(0.68));
      const centered = uv().sub(0.5).mul(2.0);
      const discMask = float(1.0).sub(centered.length().sub(0.76).div(0.24).clamp(0.0, 1.0));

      mat = new MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false
      });
      const tint = tslColor(new Color(profile?.isLight ? '#182234' : '#04070e'));
      mat.colorNode = mix(tint, reflectorNode.rgb.mul(float(0.62)), float(0.72));
      mat.opacityNode = fresnel.mul(discMask).mul(float(Math.min(0.46, grade.reflectionStrength * 1.15))).clamp(0.0, 0.42);
    } catch {
      reflectorNode = null;
      mat = null;
    }
  }

  if (!mat) {
    mat = new MeshPhysicalMaterial({
      color: new Color(profile?.isLight ? '#141c2c' : '#04070d'),
      metalness: 0.58,
      roughness: 0.24,
      clearcoat: 0.52,
      clearcoatRoughness: 0.14,
      envMapIntensity: 0.42,
      transparent: true,
      opacity: Math.min(0.36, grade.reflectionStrength * 0.95),
      depthWrite: false
    });
  }

  const mesh = new Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = floorY + 0.004;
  mesh.renderOrder = 1;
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
