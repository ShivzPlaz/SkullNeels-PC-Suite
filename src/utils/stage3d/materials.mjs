/**
 * Concept A (Forged Horology & Machined Aerospace) PBR Material Synthesizer
 * Translates any entry in THEME_3D_PROFILES into authentic, high-contrast
 * Three.js WebGPU/WebGL2 PBR materials with dramatic metallic/dielectric separation.
 */

import {
  AdditiveBlending,
  Color,
  DoubleSide,
  LineBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Vector2
} from 'three/webgpu';
import { getTheme3DProfile } from '../../themes/theme3dProfiles.mjs';

export function createThemeStageMaterials(themeId, textureBank, { chassisNeutralOverride = false } = {}) {
  const profile = getTheme3DProfile(themeId);
  const texMode = profile.textureMode || 'brushed';
  const bank = textureBank?.bank || {};
  const fallbackPair = { normalMap: null, roughnessMap: null };
  const texPair = bank[texMode] || bank.brushed || fallbackPair;
  const brushedPair = bank.brushed || texPair;

  const normalScaleVal =
    texMode === 'basalt' ? 0.68
    : texMode === 'ceramic' || texMode === 'mirror' ? 0.08
    : texMode === 'frost' ? 0.24
    : 0.46;

  const isPhosphorWire = profile.wireframeMode === 'phosphor';
  const isHoloTheme = profile.wireframeMode === 'holo';

  // Neutral studio steel mode used ONLY by build-time 2-layer icon baker so runtime
  // Icon3D CSS/theme filters can shift the baked silver/steel chassis across all 18 themes.
  const chassisColor = chassisNeutralOverride
    ? new Color('#8b99ad')
    : new Color(profile.chassisColor);

  // Guard against overly bright washed-out cyan/white chassis obscuring hardware relief in live 3D stages
  const chassisTransparent = !chassisNeutralOverride && typeof profile.chassisOpacity === 'number' && profile.chassisOpacity < 1.0;

  const chassis = new MeshPhysicalMaterial({
    color: chassisColor,
    metalness: chassisNeutralOverride ? 0.72 : Math.max(0.45, profile.chassisMetalness),
    roughness: chassisNeutralOverride ? 0.30 : Math.min(0.46, Math.max(0.18, profile.chassisRoughness)),
    clearcoat: chassisNeutralOverride ? 0.58 : Math.min(0.68, Math.max(0.32, profile.chassisClearcoat || 0.45)),
    clearcoatRoughness: chassisNeutralOverride ? 0.14 : Math.max(0.10, profile.chassisClearcoatRoughness ?? 0.14),
    iridescence: chassisNeutralOverride ? 0.0 : (profile.chassisIridescence || 0.06),
    iridescenceIOR: 1.42,
    normalMap: (chassisNeutralOverride ? brushedPair : texPair).normalMap,
    normalScale: new Vector2(normalScaleVal, normalScaleVal),
    roughnessMap: (chassisNeutralOverride ? brushedPair : texPair).roughnessMap,
    aoMap: (chassisNeutralOverride ? brushedPair : texPair).aoMap || null,
    aoMapIntensity: chassisNeutralOverride ? 0.55 : 0.90,
    envMapIntensity: chassisNeutralOverride ? 0.95 : 0.72,
    transparent: chassisTransparent || (!chassisNeutralOverride && isPhosphorWire),
    opacity: !chassisNeutralOverride && isPhosphorWire
      ? 0.92
      : (chassisNeutralOverride ? 1.0 : Math.max(0.86, profile.chassisOpacity ?? 1.0))
  });

  // High-specular machined alloy trim — crisp bevel gleam rolling smoothly into deep graphite shadows
  const trim = new MeshPhysicalMaterial({
    color: new Color(chassisNeutralOverride ? '#e2e8f0' : profile.trimColor),
    metalness: chassisNeutralOverride ? 0.94 : Math.max(0.86, profile.trimMetalness),
    roughness: chassisNeutralOverride ? 0.18 : Math.min(0.24, Math.max(0.14, profile.trimRoughness)),
    clearcoat: 0.42,
    clearcoatRoughness: 0.12,
    iridescence: chassisNeutralOverride ? 0.0 : (profile.chassisIridescence ? profile.chassisIridescence * 0.55 : 0.04),
    normalMap: brushedPair.normalMap,
    normalScale: new Vector2(0.28, 0.28),
    roughnessMap: brushedPair.roughnessMap,
    aoMap: brushedPair.aoMap || null,
    aoMapIntensity: 0.75,
    envMapIntensity: chassisNeutralOverride ? 1.05 : 0.88,
    emissive: !chassisNeutralOverride && (isPhosphorWire || isHoloTheme)
      ? new Color(profile.trimColor)
      : new Color(0x000000),
    emissiveIntensity: !chassisNeutralOverride && isPhosphorWire ? 0.28 : (!chassisNeutralOverride && isHoloTheme ? 0.22 : 0)
  });

  // Dark brushed titanium / anodized gunmetal for sub-structures & heatsinks (strong silhouette contrast)
  const secondaryMetal = new MeshPhysicalMaterial({
    color: new Color(chassisNeutralOverride ? '#475569' : profile.secondaryMetalColor),
    metalness: chassisNeutralOverride ? 0.82 : Math.max(0.74, profile.secondaryMetalness),
    roughness: chassisNeutralOverride ? 0.28 : Math.min(0.40, Math.max(0.24, profile.secondaryRoughness)),
    clearcoat: 0.24,
    normalMap: brushedPair.normalMap,
    normalScale: new Vector2(0.26, 0.26),
    roughnessMap: brushedPair.roughnessMap,
    aoMap: brushedPair.aoMap || null,
    aoMapIntensity: 0.82,
    envMapIntensity: chassisNeutralOverride ? 0.90 : 0.68
  });

  // Matte-satin dark fiberglass PCB substrate for DIMMs, motherboards, and silicon carriers
  const pcbDark = new MeshStandardMaterial({
    color: new Color(profile.isLight ? '#141c29' : '#080c14'),
    metalness: 0.16,
    roughness: 0.68,
    normalMap: (bank.carbon || fallbackPair).normalMap,
    normalScale: new Vector2(0.18, 0.18),
    aoMap: (bank.carbon || fallbackPair).aoMap || null,
    aoMapIntensity: 0.92,
    envMapIntensity: 0.48
  });

  // Authentic 24K brushed gold connector alloy for DDR5 edge pins, PCIe fingers & precision bolts
  const goldContact = new MeshPhysicalMaterial({
    color: new Color('#f5c542'),
    metalness: 0.96,
    roughness: 0.18,
    clearcoat: 0.44,
    clearcoatRoughness: 0.10,
    envMapIntensity: 1.05
  });

  const cavityDark = new MeshStandardMaterial({
    color: new Color(0x03050a),
    metalness: 0.10,
    roughness: 0.92
  });

  // Anti-reflective optical sapphire crystal — ultra-clear so dials, needles & internal hardware stay razor-sharp
  const glass = new MeshPhysicalMaterial({
    color: new Color(chassisNeutralOverride ? '#bae6fd' : profile.glassColor),
    metalness: 0.04,
    roughness: Math.min(0.08, Math.max(0.03, profile.glassRoughness)),
    transparent: true,
    opacity: Math.min(0.16, Math.max(0.09, profile.glassOpacity * 0.45)),
    ior: profile.glassIor || 1.56,
    reflectivity: 0.62,
    clearcoat: 0.62,
    clearcoatRoughness: 0.04,
    // Subtle physical sheen & attenuation tint without milky white veil
    sheen: 0.08,
    sheenRoughness: 0.35,
    sheenColor: new Color(chassisNeutralOverride ? '#e0f2fe' : profile.coreColor),
    thickness: 0.45,
    attenuationColor: new Color(chassisNeutralOverride ? '#bae6fd' : profile.glassColor),
    attenuationDistance: 1.6,
    iridescence: profile.chassisIridescence ? profile.chassisIridescence * 0.30 : 0.08,
    envMapIntensity: 0.58,
    depthWrite: false,
    side: DoubleSide
  });

  // Guard near-white accent themes (e.g. Symbiote) from blowing out emissive cores into solid white blobs
  const coreColObj = new Color(chassisNeutralOverride ? '#ffffff' : profile.coreColor);
  const coreLum = 0.2126 * coreColObj.r + 0.7152 * coreColObj.g + 0.0722 * coreColObj.b;
  const secColObj = new Color(chassisNeutralOverride ? '#e2e8f0' : profile.secondaryColor);
  const secLum = 0.2126 * secColObj.r + 0.7152 * secColObj.g + 0.0722 * secColObj.b;

  // Vivid emissive primary energy core (calibrated for ACESFilmic — crisp color, zero whiteout)
  const corePrimary = new MeshStandardMaterial({
    color: coreColObj,
    emissive: new Color(chassisNeutralOverride ? '#d8dee9' : profile.coreEmissive),
    emissiveIntensity: chassisNeutralOverride
      ? 0.40
      : (coreLum > 0.72 ? 0.52 : Math.min(1.18, Math.max(0.82, (profile.coreIntensity || 1.2) * 0.42))),
    metalness: 0.14,
    roughness: 0.22
  });

  // Vivid emissive secondary energy core (lock-on completion, clean verified state, secondary accents)
  const coreSecondary = new MeshStandardMaterial({
    color: secColObj,
    emissive: new Color(chassisNeutralOverride ? '#cbd5e1' : profile.secondaryEmissive),
    emissiveIntensity: chassisNeutralOverride
      ? 0.32
      : (secLum > 0.72 ? 0.48 : Math.min(1.10, Math.max(0.76, (profile.secondaryIntensity || 1.1) * 0.42))),
    metalness: 0.16,
    roughness: 0.24
  });

  // Subtle additive optical glow for laser scanner curtains, vortex funnels & shockwaves
  const energyBeam = new MeshStandardMaterial({
    color: new Color(profile.coreColor),
    emissive: new Color(profile.coreEmissive),
    emissiveIntensity: 0.92,
    transparent: true,
    opacity: 0.10,
    roughness: 0.25,
    metalness: 0.0,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide
  });

  // Secondary subtle additive glow for lock-on pulse rings & orbital sweeps
  const energySecondaryBeam = new MeshStandardMaterial({
    color: new Color(profile.secondaryColor),
    emissive: new Color(profile.secondaryEmissive),
    emissiveIntensity: 0.86,
    transparent: true,
    opacity: 0.09,
    roughness: 0.25,
    metalness: 0.0,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide
  });

  // Restrained translucent holographic telemetry ring material
  const holoRing = new MeshStandardMaterial({
    color: new Color(profile.coreColor),
    emissive: new Color(profile.coreEmissive),
    emissiveIntensity: 0.68,
    transparent: true,
    opacity: 0.18,
    roughness: 0.32,
    metalness: 0.40,
    depthWrite: false
  });

  // Grounded deep smoked-obsidian satin studio turntable surface
  const stageFloor = new MeshPhysicalMaterial({
    color: new Color(profile.isLight ? '#0f1624' : '#05070d'),
    metalness: 0.48,
    roughness: 0.28,
    clearcoat: 0.46,
    clearcoatRoughness: 0.18,
    normalMap: brushedPair.normalMap,
    normalScale: new Vector2(0.10, 0.10),
    roughnessMap: brushedPair.roughnessMap,
    aoMap: brushedPair.aoMap || null,
    aoMapIntensity: 0.92,
    envMapIntensity: 0.42,
    transparent: true,
    opacity: 0.98
  });

  const wireMat = new LineBasicMaterial({
    color: new Color(profile.wireframeColor || profile.coreColor),
    transparent: true,
    opacity: isPhosphorWire ? 0.85 : (isHoloTheme ? 0.65 : 0.32)
  });

  const list = [
    chassis,
    trim,
    secondaryMetal,
    pcbDark,
    goldContact,
    cavityDark,
    glass,
    corePrimary,
    coreSecondary,
    energyBeam,
    energySecondaryBeam,
    holoRing,
    stageFloor,
    wireMat
  ];

  return {
    themeId: profile.id,
    profile,
    chassis,
    trim,
    secondaryMetal,
    pcbDark,
    goldContact,
    cavityDark,
    glass,
    corePrimary,
    coreSecondary,
    energyBeam,
    energySecondaryBeam,
    holoRing,
    stageFloor,
    wireMat,
    isPhosphorWire,
    isHoloTheme,
    isConceptA: true,
    isConceptB: false,
    isConceptC: false,
    dispose() {
      for (const m of list) {
        m.dispose();
      }
    }
  };
}
