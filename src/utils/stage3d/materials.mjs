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
    clearcoat: chassisNeutralOverride ? 0.68 : Math.max(0.45, profile.chassisClearcoat || 0.5),
    clearcoatRoughness: chassisNeutralOverride ? 0.12 : (profile.chassisClearcoatRoughness ?? 0.12),
    iridescence: chassisNeutralOverride ? 0.0 : (profile.chassisIridescence || 0.08),
    iridescenceIOR: 1.42,
    normalMap: (chassisNeutralOverride ? brushedPair : texPair).normalMap,
    normalScale: new Vector2(normalScaleVal, normalScaleVal),
    roughnessMap: (chassisNeutralOverride ? brushedPair : texPair).roughnessMap,
    aoMap: (chassisNeutralOverride ? brushedPair : texPair).aoMap || null,
    aoMapIntensity: chassisNeutralOverride ? 0.45 : 0.72,
    envMapIntensity: chassisNeutralOverride ? 1.45 : 1.65,
    transparent: chassisTransparent || (!chassisNeutralOverride && isPhosphorWire),
    opacity: !chassisNeutralOverride && isPhosphorWire
      ? 0.90
      : (chassisNeutralOverride ? 1.0 : Math.max(0.82, profile.chassisOpacity ?? 1.0))
  });

  // High-specular machined alloy trim — clear roughness/metalness separation from chassis & PCBs
  const trim = new MeshPhysicalMaterial({
    color: new Color(chassisNeutralOverride ? '#e2e8f0' : profile.trimColor),
    metalness: chassisNeutralOverride ? 0.94 : Math.max(0.86, profile.trimMetalness),
    roughness: chassisNeutralOverride ? 0.18 : Math.min(0.22, profile.trimRoughness),
    clearcoat: 0.65,
    clearcoatRoughness: 0.07,
    iridescence: chassisNeutralOverride ? 0.0 : (profile.chassisIridescence ? profile.chassisIridescence * 0.75 : 0.06),
    normalMap: brushedPair.normalMap,
    normalScale: new Vector2(0.28, 0.28),
    roughnessMap: brushedPair.roughnessMap,
    aoMap: brushedPair.aoMap || null,
    aoMapIntensity: 0.55,
    envMapIntensity: 1.85,
    emissive: !chassisNeutralOverride && (isPhosphorWire || isHoloTheme)
      ? new Color(profile.trimColor)
      : new Color(0x000000),
    emissiveIntensity: !chassisNeutralOverride && isPhosphorWire ? 0.32 : (!chassisNeutralOverride && isHoloTheme ? 0.28 : 0)
  });

  // Dark brushed titanium / anodized gunmetal for sub-structures & heatsinks (strong silhouette contrast)
  const secondaryMetal = new MeshPhysicalMaterial({
    color: new Color(chassisNeutralOverride ? '#475569' : profile.secondaryMetalColor),
    metalness: chassisNeutralOverride ? 0.82 : Math.max(0.74, profile.secondaryMetalness),
    roughness: chassisNeutralOverride ? 0.28 : Math.min(0.38, Math.max(0.22, profile.secondaryRoughness)),
    clearcoat: 0.34,
    normalMap: brushedPair.normalMap,
    normalScale: new Vector2(0.26, 0.26),
    roughnessMap: brushedPair.roughnessMap,
    aoMap: brushedPair.aoMap || null,
    aoMapIntensity: 0.65,
    envMapIntensity: 1.50
  });

  // Matte-satin dark fiberglass PCB substrate for DIMMs, motherboards, and silicon carriers
  const pcbDark = new MeshStandardMaterial({
    color: new Color(profile.isLight ? '#182130' : '#0b101a'),
    metalness: 0.18,
    roughness: 0.64,
    normalMap: (bank.carbon || fallbackPair).normalMap,
    normalScale: new Vector2(0.18, 0.18),
    aoMap: (bank.carbon || fallbackPair).aoMap || null,
    aoMapIntensity: 0.8,
    envMapIntensity: 0.95
  });

  // Authentic 24K brushed gold connector alloy for DDR5 edge pins, PCIe fingers & precision bolts
  const goldContact = new MeshPhysicalMaterial({
    color: new Color('#f5c542'),
    metalness: 0.96,
    roughness: 0.18,
    clearcoat: 0.55,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.95
  });

  const cavityDark = new MeshStandardMaterial({
    color: new Color(0x05070c),
    metalness: 0.12,
    roughness: 0.90
  });

  const glass = new MeshPhysicalMaterial({
    color: new Color(chassisNeutralOverride ? '#bae6fd' : profile.glassColor),
    metalness: 0.06,
    roughness: Math.min(0.14, profile.glassRoughness),
    transparent: true,
    opacity: Math.min(0.46, Math.max(0.22, profile.glassOpacity)),
    ior: profile.glassIor || 1.56,
    reflectivity: 1.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    // Subsurface scattering feel via physical sheen, thickness & attenuation tint
    sheen: 0.45,
    sheenRoughness: 0.4,
    sheenColor: new Color(chassisNeutralOverride ? '#e0f2fe' : profile.coreColor),
    thickness: 0.65,
    attenuationColor: new Color(chassisNeutralOverride ? '#bae6fd' : profile.glassColor),
    attenuationDistance: 1.1,
    iridescence: profile.chassisIridescence ? profile.chassisIridescence * 0.45 : 0.12,
    envMapIntensity: 1.85,
    depthWrite: false,
    side: DoubleSide
  });

  // Vivid emissive primary energy core (calibrated for ACESFilmic — crisp color, zero whiteout)
  const corePrimary = new MeshStandardMaterial({
    color: new Color(chassisNeutralOverride ? '#ffffff' : profile.coreColor),
    emissive: new Color(chassisNeutralOverride ? '#d8dee9' : profile.coreEmissive),
    emissiveIntensity: chassisNeutralOverride ? 0.48 : Math.min(1.45, Math.max(1.12, (profile.coreIntensity || 1.2) * 0.52)),
    metalness: 0.16,
    roughness: 0.18
  });

  // Vivid emissive secondary energy core (lock-on completion, clean verified state, secondary accents)
  const coreSecondary = new MeshStandardMaterial({
    color: new Color(chassisNeutralOverride ? '#e2e8f0' : profile.secondaryColor),
    emissive: new Color(chassisNeutralOverride ? '#cbd5e1' : profile.secondaryEmissive),
    emissiveIntensity: chassisNeutralOverride ? 0.36 : Math.min(1.35, Math.max(1.02, (profile.secondaryIntensity || 1.1) * 0.52)),
    metalness: 0.18,
    roughness: 0.20
  });

  // Subtle additive optical glow for laser scanner curtains, vortex funnels & shockwaves
  const energyBeam = new MeshStandardMaterial({
    color: new Color(profile.coreColor),
    emissive: new Color(profile.coreEmissive),
    emissiveIntensity: 1.35,
    transparent: true,
    opacity: 0.16,
    roughness: 0.2,
    metalness: 0.0,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide
  });

  // Secondary subtle additive glow for lock-on pulse rings & orbital sweeps
  const energySecondaryBeam = new MeshStandardMaterial({
    color: new Color(profile.secondaryColor),
    emissive: new Color(profile.secondaryEmissive),
    emissiveIntensity: 1.2,
    transparent: true,
    opacity: 0.14,
    roughness: 0.2,
    metalness: 0.0,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide
  });

  // Restrained translucent holographic telemetry ring material
  const holoRing = new MeshStandardMaterial({
    color: new Color(profile.coreColor),
    emissive: new Color(profile.coreEmissive),
    emissiveIntensity: 0.82,
    transparent: true,
    opacity: 0.24,
    roughness: 0.28,
    metalness: 0.42,
    depthWrite: false
  });

  // Grounded deep obsidian satin studio turntable surface
  const stageFloor = new MeshPhysicalMaterial({
    color: new Color(profile.isLight ? '#141c2c' : '#070a11'),
    metalness: 0.62,
    roughness: 0.24,
    clearcoat: 0.65,
    clearcoatRoughness: 0.14,
    normalMap: brushedPair.normalMap,
    normalScale: new Vector2(0.12, 0.12),
    roughnessMap: brushedPair.roughnessMap,
    aoMap: brushedPair.aoMap || null,
    aoMapIntensity: 0.72,
    envMapIntensity: 1.12,
    transparent: true,
    opacity: 0.94
  });

  const wireMat = new LineBasicMaterial({
    color: new Color(profile.wireframeColor || profile.coreColor),
    transparent: true,
    opacity: isPhosphorWire ? 0.92 : (isHoloTheme ? 0.72 : 0.38)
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
