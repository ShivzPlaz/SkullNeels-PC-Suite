/**
 * Full-Width Cinematic Studio Arena Environment for ActionStage3D
 * Eliminates pitch-black void framing by grounding every 3D rig on a machined
 * horological turntable pedestal with procedural radial contact shadow,
 * wide-span orbital telemetry rings, instanced volumetric data motes (1 draw call),
 * and a lock-on completion shockwave.
 */

import {
  AdditiveBlending,
  BoxGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DataTexture,
  DoubleSide,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  RGBAFormat,
  RingGeometry,
  SphereGeometry,
  TorusGeometry
} from 'three/webgpu';
import {
  createCausticsFlowMaterial,
  createFresnelRimMaterial,
  createReflectivePedestalMesh,
  createSubsurfaceCoreMaterial,
  createVolumetricShaftMaterial,
  ensureUv1ForAO
} from './opticalEffects.mjs';
import { computeThemeColorGrade } from './proceduralNoise.mjs';

const _dummy = new Object3D();
const _tmpColor = new Color();

/**
 * Pure deterministic stage backdrop CSS palette generator (works across all 18 dark & light themes).
 */
export function computeStageBackdropStyle(profile, isSettling = false) {
  const accent = profile?.coreColor || '#ff5500';
  const secondary = profile?.secondaryColor || '#22f3c4';
  const primaryGlow = isSettling ? secondary : accent;
  const isLight = Boolean(profile?.isLight);
  const grade = computeThemeColorGrade(profile);

  return {
    background: isLight
      ? `radial-gradient(ellipse 64% 78% at 50% 60%, ${primaryGlow}0e 0%, rgba(12, 17, 27, 0.96) 50%, rgba(5, 8, 14, 1) 100%)`
      : `radial-gradient(ellipse 64% 78% at 50% 60%, ${primaryGlow}0c 0%, rgba(6, 9, 16, 0.97) 52%, rgba(2, 4, 9, 1) 100%)`,
    borderColor: isSettling ? `${secondary}55` : `rgba(255, 255, 255, 0.11)`,
    boxShadow: `inset 0 1px 0 rgba(255, 255, 255, 0.08), inset 0 -18px 36px rgba(1, 3, 8, ${isLight ? 0.34 : 0.78}), 0 18px 44px rgba(1, 3, 8, ${isLight ? 0.22 : 0.56})`,
    opticalGrade: grade
  };
}

/**
 * Pure deterministic orbital coordinate helper for the instanced ambient energy stream.
 */
export function computeParticleOrbitPoint(idx, total, t, progress01, settle01, isSettling) {
  const safeTotal = Math.max(1, total);
  const seed = idx / safeTotal;
  const speed = isSettling ? 0.22 : (0.55 + progress01 * 0.65);
  const angle = seed * Math.PI * 2 + t * speed * (idx % 2 === 0 ? 1 : -0.82);

  // Keep delicate motes strictly along the outer studio perimeter so hero hardware reads crystal clear
  const radiusX = isSettling
    ? 1.95 + (idx % 3) * 0.38
    : 1.78 + (idx % 4) * 0.44;
  const radiusZ = isSettling
    ? 0.68 + (idx % 3) * 0.20
    : 0.62 + (idx % 3) * 0.24;

  const x = Math.cos(angle) * radiusX;
  const z = -0.32 + Math.sin(angle) * radiusZ;
  const bob = Math.sin(t * 1.4 + idx * 1.61) * (isSettling ? 0.05 * (1 - settle01 * 0.6) : 0.14);
  const y = -0.45 + ((idx % 5) / 4) * 0.92 + bob;
  const scale = isSettling
    ? Math.max(0.35, 0.85 - settle01 * 0.30)
    : 0.60 + ((idx * 13) % 8) * 0.055;

  return { x, y, z, scale, spin: angle * 0.8 };
}

/**
 * Procedural radial contact shadow DataTexture (zero DOM/canvas dependency).
 */
function createContactShadowTexture(size = 64) {
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const dist = Math.min(1, Math.hypot(dx, dy));
      const core = Math.pow(Math.max(0, 1 - dist), 4.2);
      const penumbra = Math.pow(Math.max(0, 1 - dist), 1.8) * 0.42;
      const alpha = Math.min(0.90, (core * 0.78 + penumbra) * 0.90);
      const p = (y * size + x) * 4;
      data[p] = 1;
      data[p + 1] = 2;
      data[p + 2] = 6;
      data[p + 3] = Math.round(alpha * 255);
    }
  }
  const tex = new DataTexture(data, size, size, RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds the grounded studio pedestal, planar reflection disc, flow-mapped caustics surface,
 * Fresnel rim shell, subsurface optic halo, volumetric god-ray light shafts,
 * wide-span holographic telemetry calipers, instanced micro-fins & volumetric data motes,
 * and completion shockwave ring.
 */
export function buildStudioStageEnvironment(mat, { isSoftwareGl = false, textureBank = null } = {}) {
  const root = new Group();
  const floorY = -0.84;
  const disposableExtras = [];
  const profile = mat?.profile || {};
  const grade = computeThemeColorGrade(profile);

  // 1. Machined Obsidian/Titanium Pedestal Disc (with UV1 for cavity AO + soft shadow receiver)
  const deckGeo = ensureUv1ForAO(new CylinderGeometry(2.15, 2.32, 0.08, 48));
  const deck = new Mesh(deckGeo, mat.stageFloor);
  deck.position.y = floorY - 0.04;
  deck.receiveShadow = !isSoftwareGl;
  deck.renderOrder = 0;
  root.add(deck);

  // 1b. Planar Reflection Layer flush over turntable deck (live TSL reflector on GPU, Fresnel disc fallback on software GL)
  const reflectionLayer = createReflectivePedestalMesh(profile, { isSoftwareGl, floorY });
  disposableExtras.push(reflectionLayer);
  root.add(reflectionLayer.mesh);

  // 1c. Flow-Mapped Animated Water / Optical Caustics Ring floating softly over deck
  const causticsGeo = new CircleGeometry(2.06, 48);
  const causticsMat = createCausticsFlowMaterial(profile, textureBank);
  disposableExtras.push(causticsGeo, causticsMat);
  const causticsMesh = new Mesh(causticsGeo, causticsMat);
  causticsMesh.rotation.x = -Math.PI / 2;
  causticsMesh.position.y = floorY + 0.009;
  causticsMesh.renderOrder = 2;
  root.add(causticsMesh);

  // Outer machined bevel bezel ring + Fresnel grazing rim halo
  const outerBezelGeo = ensureUv1ForAO(new TorusGeometry(2.18, 0.026, 12, 64));
  const outerBezel = new Mesh(outerBezelGeo, mat.trim);
  outerBezel.rotation.x = Math.PI / 2;
  outerBezel.position.y = floorY + 0.005;
  outerBezel.renderOrder = 2;
  root.add(outerBezel);

  const fresnelRimMat = createFresnelRimMaterial(profile, {
    colorHex: grade.accentHex,
    power: grade.fresnelPower,
    intensity: grade.fresnelIntensity * 0.78,
    opacity: 0.24
  });
  disposableExtras.push(fresnelRimMat);
  const fresnelHalo = new Mesh(new TorusGeometry(2.22, 0.036, 14, 72), fresnelRimMat);
  fresnelHalo.rotation.x = Math.PI / 2;
  fresnelHalo.position.y = floorY + 0.007;
  fresnelHalo.renderOrder = 2;
  root.add(fresnelHalo);

  // Restrained backlit subsurface-scattering optic halo ring seated flush beneath the hero instrument
  const sssMat = createSubsurfaceCoreMaterial(profile, textureBank);
  const sssGeo = new TorusGeometry(0.64, 0.032, 14, 64);
  disposableExtras.push(sssMat, sssGeo);
  const sssShell = new Mesh(sssGeo, sssMat);
  sssShell.rotation.x = Math.PI / 2;
  sssShell.scale.set(1.0, 1.0, 0.28);
  sssShell.position.y = floorY + 0.008;
  sssShell.renderOrder = 2;
  root.add(sssShell);

  // Fine recessed energy inlay ring in the machined turntable
  const energyRingGeo = new TorusGeometry(1.52, 0.008, 12, 80);
  const energyRing = new Mesh(energyRingGeo, mat.corePrimary);
  energyRing.rotation.x = Math.PI / 2;
  energyRing.position.y = floorY + 0.014;
  energyRing.renderOrder = 4;
  root.add(energyRing);

  // 2. Deep Multi-Lobe Contact Shadow Plane (grounds hardware cleanly with zero milky bleed)
  const shadowTex = createContactShadowTexture(64);
  const shadowMat = new MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.88
  });
  disposableExtras.push(shadowTex, shadowMat);
  const shadowPlane = new Mesh(new CircleGeometry(1.48, 48), shadowMat);
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = floorY + 0.018;
  shadowPlane.renderOrder = 3;
  root.add(shadowPlane);

  // 2b. Ultra-Subtle Volumetric Studio Rim Shafts (never washes the card flanks)
  const shaftKeyMat = createVolumetricShaftMaterial(profile, {
    colorHex: profile.keyColor || grade.accentHex,
    opacity: grade.volumetricIntensity * 0.09
  });
  const shaftRimMat = createVolumetricShaftMaterial(profile, {
    colorHex: grade.secondaryHex,
    opacity: grade.volumetricIntensity * 0.06
  });
  const shaftGeo = new ConeGeometry(1.15, 3.2, 20, 1, true);
  disposableExtras.push(shaftKeyMat, shaftRimMat, shaftGeo);

  const shaftKey = new Mesh(shaftGeo, shaftKeyMat);
  shaftKey.position.set(-1.75, 1.25, -1.65);
  shaftKey.rotation.set(0.18, 0.25, -0.44);
  root.add(shaftKey);

  const shaftRim = new Mesh(shaftGeo, shaftRimMat);
  shaftRim.scale.set(0.62, 0.78, 0.62);
  shaftRim.position.set(1.92, 1.05, -1.75);
  shaftRim.rotation.set(0.22, -0.35, 0.52);
  root.add(shaftRim);

  // 3. 36 Calibrated Horological Compass Ticks around the Pedestal (1 InstancedMesh draw call)
  const primaryCol = new Color(profile.coreColor || '#ff7024');
  const secondaryCol = new Color(profile.secondaryColor || '#22f3c4');
  const trimCol = new Color(profile.trimColor || '#dce4ef');

  const tickCount = 36;
  const tickGeo = ensureUv1ForAO(new BoxGeometry(0.022, 0.012, 0.14));
  const tickInst = new InstancedMesh(tickGeo, mat.trim, tickCount);
  tickInst.frustumCulled = false;
  for (let i = 0; i < tickCount; i++) {
    const a = (i / tickCount) * Math.PI * 2;
    const isMajor = i % 3 === 0;
    const r = 1.88;
    _dummy.position.set(Math.cos(a) * r, floorY + 0.026, Math.sin(a) * r);
    _dummy.rotation.set(0, -a + Math.PI / 2, 0);
    _dummy.scale.set(isMajor ? 1.45 : 0.85, 1, isMajor ? 1.5 : 0.85);
    _dummy.updateMatrix();
    tickInst.setMatrixAt(i, _dummy.matrix);
    _tmpColor.copy(isMajor ? primaryCol : trimCol);
    tickInst.setColorAt(i, _tmpColor);
  }
  tickInst.instanceMatrix.needsUpdate = true;
  if (tickInst.instanceColor) tickInst.instanceColor.needsUpdate = true;
  tickInst.computeBoundingSphere();
  root.add(tickInst);

  // 3b. Low-Profile Machined Bevel Lugs seated flush on the outer turntable bezel (replaces floating shards)
  const finCount = isSoftwareGl ? 12 : 18;
  const finGeo = ensureUv1ForAO(new BoxGeometry(0.055, 0.022, 0.11));
  const finInst = new InstancedMesh(finGeo, mat.secondaryMetal, finCount);
  finInst.frustumCulled = false;
  for (let i = 0; i < finCount; i++) {
    const a = (i / finCount) * Math.PI * 2;
    const r = 2.08;
    _dummy.position.set(Math.cos(a) * r, floorY + 0.016, Math.sin(a) * r);
    _dummy.rotation.set(0, -a + Math.PI / 2, 0);
    _dummy.scale.set(i % 3 === 0 ? 1.25 : 0.9, 1, i % 3 === 0 ? 1.2 : 0.85);
    _dummy.updateMatrix();
    finInst.setMatrixAt(i, _dummy.matrix);
    _tmpColor.copy(i % 6 === 0 ? primaryCol : (i % 3 === 0 ? secondaryCol : trimCol));
    finInst.setColorAt(i, _tmpColor);
  }
  finInst.instanceMatrix.needsUpdate = true;
  if (finInst.instanceColor) finInst.instanceColor.needsUpdate = true;
  finInst.computeBoundingSphere();
  finInst.renderOrder = 3;
  root.add(finInst);

  // 4. Low-Profile Flush Turntable Halo Ring (replaces distracting mid-air bars & diagonal hoops)
  const orbitGroup = new Group();
  const flushArcA = new Mesh(new TorusGeometry(2.04, 0.005, 10, 80, Math.PI * 0.42), mat.holoRing);
  flushArcA.rotation.x = Math.PI / 2;
  const flushArcB = new Mesh(new TorusGeometry(2.04, 0.005, 10, 80, Math.PI * 0.42), mat.holoRing);
  flushArcB.rotation.set(Math.PI / 2, 0, Math.PI);
  const counterArc = new Mesh(new TorusGeometry(1.70, 0.004, 10, 72, Math.PI * 0.85), mat.energySecondaryBeam);
  counterArc.rotation.x = Math.PI / 2;
  orbitGroup.add(flushArcA, flushArcB, counterArc);
  orbitGroup.position.y = floorY + 0.015;
  orbitGroup.renderOrder = 4;
  root.add(orbitGroup);

  // 5. Delicate Outer-Perimeter Micro-Particles (zero foreground clutter, zero bright white speckles)
  const moteCount = isSoftwareGl ? 14 : 24;
  const moteGeo = new SphereGeometry(0.010, 8, 8);
  const moteMat = new MeshBasicMaterial({
    color: new Color('#c9d8ef'),
    transparent: true,
    opacity: 0.24,
    blending: AdditiveBlending,
    depthWrite: false
  });
  disposableExtras.push(moteMat);
  const motes = new InstancedMesh(moteGeo, moteMat, moteCount);
  motes.frustumCulled = false;
  for (let i = 0; i < moteCount; i++) {
    const mixAmt = (i % 5) / 4;
    _tmpColor.copy(primaryCol).lerp(secondaryCol, mixAmt * 0.85);
    motes.setColorAt(i, _tmpColor);
  }
  if (motes.instanceColor) motes.instanceColor.needsUpdate = true;
  root.add(motes);

  // 6. Lock-On Completion Radial Shockwave Ring
  const shockMat = new MeshBasicMaterial({
    color: new Color(profile.secondaryColor || '#22f3c4'),
    transparent: true,
    opacity: 0,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide
  });
  disposableExtras.push(shockMat);
  const shockRing = new Mesh(new RingGeometry(0.76, 0.96, 56), shockMat);
  shockRing.rotation.x = -Math.PI / 2;
  shockRing.position.y = floorY + 0.035;
  root.add(shockRing);

  const update = (t, { progress01 = 0, settle01 = 0, isSettling = false } = {}, dt = 0.016) => {
    const safeDt = Math.min(0.05, Math.max(0.001, Number(dt) || 0.016));
    const rotRate = isSettling ? 0.14 * (1 - settle01 * 0.6) : (0.35 + progress01 * 0.28);
    orbitGroup.rotation.y += rotRate * safeDt;
    counterArc.rotation.z = -t * (isSettling ? 0.18 : 0.62);
    tickInst.rotation.y = t * (isSettling ? 0.04 : 0.16);
    finInst.rotation.y = -t * (isSettling ? 0.03 : 0.11);

    // Dynamic caustics & Fresnel rim modulation with action progress / completion
    if (causticsMat.userData?.uIntensity) {
      const targetC = isSettling
        ? grade.causticsIntensity * (1.28 - settle01 * 0.45)
        : grade.causticsIntensity * (0.85 + progress01 * 0.55);
      causticsMat.userData.uIntensity.value = targetC;
    }
    if (causticsMat.userData?.uBlendColor) {
      _tmpColor.copy(primaryCol).lerp(secondaryCol, isSettling ? settle01 : progress01 * 0.35);
      causticsMat.userData.uBlendColor.value.copy(_tmpColor);
    }
    if (fresnelRimMat.userData?.uIntensity) {
      fresnelRimMat.userData.uIntensity.value = isSettling
        ? grade.fresnelIntensity * (1.15 - settle01 * 0.3)
        : grade.fresnelIntensity * (0.82 + Math.sin(t * 2.4) * 0.18);
    }

    // Subtle volumetric light breathing (kept whisper-soft)
    if (shaftKeyMat.userData?.uOpacity) {
      shaftKeyMat.userData.uOpacity.value =
        grade.volumetricIntensity * (0.08 + Math.sin(t * 0.85) * 0.02) * (isSettling ? 0.65 : 1.0);
    }
    if (shaftRimMat.userData?.uOpacity) {
      shaftRimMat.userData.uOpacity.value =
        grade.volumetricIntensity * (0.05 + Math.cos(t * 0.72) * 0.015) * (isSettling ? 1.1 - settle01 * 0.4 : 1.0);
    }

    moteMat.opacity = isSettling ? Math.max(0.08, 0.24 - settle01 * 0.14) : 0.24;

    for (let i = 0; i < moteCount; i++) {
      const pt = computeParticleOrbitPoint(i, moteCount, t, progress01, settle01, isSettling);
      _dummy.position.set(pt.x, pt.y, pt.z);
      _dummy.rotation.set(pt.spin, pt.spin * 0.7, 0);
      _dummy.scale.setScalar(pt.scale);
      _dummy.updateMatrix();
      motes.setMatrixAt(i, _dummy.matrix);
    }
    motes.instanceMatrix.needsUpdate = true;

    // Expanding radial shockwave pulse during the 1.2s completion settle
    if (isSettling) {
      const s = 0.65 + settle01 * 2.55;
      shockRing.scale.setScalar(s);
      shockMat.opacity = Math.max(0, (1 - settle01) * 0.72);
      energyRing.material = mat.coreSecondary;
    } else {
      shockMat.opacity = 0;
      shockRing.scale.setScalar(0.65);
      energyRing.material = mat.corePrimary;
    }
  };

  return {
    root,
    update,
    hasLiveReflector: reflectionLayer.hasLiveReflector,
    dispose() {
      try { tickInst.dispose(); } catch {}
      try { finInst.dispose(); } catch {}
      try { motes.dispose(); } catch {}
      for (const item of disposableExtras) {
        try { item.dispose(); } catch {}
      }
    }
  };
}
