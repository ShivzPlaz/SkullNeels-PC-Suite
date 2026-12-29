import * as THREE from 'three';
import { sampleArticulatedHorseRig } from '../../utils/rideTransitionState.mjs';

const _hoofTmp = new THREE.Vector3();

// ---------------------------------------------------------------------------
// Live 3D Hellfire Stream Ribbons (trail behind tail, hooves & skull crown)
// ---------------------------------------------------------------------------
const FLAME_RIBBON_VERT = /* glsl */ `
varying vec2 vUv;
uniform float uTime;
uniform float uFlutterAmp;
uniform float uSeed;
void main() {
  vUv = uv;
  vec3 p = position;
  float tip = smoothstep(0.0, 1.0, vUv.x);
  p.y += sin(uTime * 16.0 + vUv.x * 8.0 + uSeed) * uFlutterAmp * tip;
  p.y += cos(uTime * 11.0 + vUv.x * 4.5 + uSeed * 2.1) * uFlutterAmp * 0.45 * tip;
  p.z += cos(uTime * 13.0 + vUv.x * 6.5 + uSeed * 1.7) * uFlutterAmp * 0.4 * tip;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const FLAME_RIBBON_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform float uSeed;
uniform float uTrailAlpha;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
    mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.56;
  for (int i = 0; i < 3; i++) {
    v += a * vnoise(p);
    p = p * 2.08 + vec2(11.3, 27.9);
    a *= 0.48;
  }
  return v;
}
vec3 hellfireRamp(float t) {
  t = clamp(t, 0.0, 1.32);
  vec3 c0 = vec3(0.45, 0.018, 0.001);
  vec3 c1 = vec3(1.38, 0.10, 0.006);
  vec3 c2 = vec3(2.12, 0.36, 0.016);
  vec3 c3 = vec3(2.58, 0.96, 0.09);
  vec3 c4 = vec3(3.15, 2.15, 0.72);
  vec3 col = mix(c0, c1, smoothstep(0.0, 0.25, t));
  col = mix(col, c2, smoothstep(0.22, 0.56, t));
  col = mix(col, c3, smoothstep(0.54, 0.94, t));
  col = mix(col, c4, smoothstep(0.90, 1.28, t));
  return col;
}
vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  float u = vUv.x;
  float v = abs(vUv.y - 0.5) * 2.0;
  float n = fbm(vec2(u * 4.2 - uTime * 5.6 + uSeed, vUv.y * 5.0 + sin(u * 5.0) * 0.6));
  float n2 = fbm(vec2(u * 8.4 - uTime * 8.2 - uSeed * 0.8, vUv.y * 7.0));
  float turb = mix(n, n2, 0.48);
  float taper = pow(clamp(1.0 - u * 0.90, 0.0, 1.0), 0.58);
  float shape = (1.0 - v / max(0.08, taper * (0.68 + turb * 0.85)));
  float mask = smoothstep(0.0, 0.42, shape) * smoothstep(1.0, 0.78, u);
  float rootBoost = smoothstep(0.32, 0.0, u) * 0.42;
  float energy = clamp((shape * 0.78 + turb * 0.48 + rootBoost) * mask, 0.0, 1.32);
  if (mask <= 0.02 || energy <= 0.04) discard;
  vec3 col = aces(hellfireRamp(energy * 0.95) * 0.90);
  float alpha = clamp(mask * 0.72 * uTrailAlpha, 0.0, 1.0);
  gl_FragColor = vec4(col, alpha);
}
`;

// ---------------------------------------------------------------------------
// Photorealistic Live-Deformed Multi-Pose Carter Slade Phantom Horse Shader
// (butter-smooth pose cross-dissolve + articulated gallop leg/spine wave +
//  live animated GLSL fire flicker across mane, tail, duster & hooves!)
// ---------------------------------------------------------------------------
const HORSE_MESH_VERT = /* glsl */ `
varying vec2 vUv;
uniform float uTime;
uniform float uForeSwing;
uniform float uHindSwing;
uniform float uBodyPitch;
uniform float uCloakWave;

void main() {
  vUv = uv;
  vec3 p = position;

  // Articulated gallop leg swing deformation (lower body y < 0.42)
  float legMask = smoothstep(0.45, 0.14, uv.y);
  float isFore = smoothstep(0.46, 0.24, uv.x);
  float isHind = smoothstep(0.38, 0.58, uv.x);
  float foreShift = uForeSwing * legMask * isFore * 0.26;
  float hindShift = uHindSwing * legMask * isHind * 0.26;
  p.x += foreShift + hindShift;
  p.y += (abs(foreShift) + abs(hindShift)) * 0.18 * legMask;

  // Dynamic wind-driven flutter across flowing tail, duster cape & mane
  float tailRegion = smoothstep(0.48, 0.92, uv.x);
  float flameFlutter = sin(uTime * 14.5 - uv.x * 16.0 + uv.y * 5.0) * 0.085
                     + cos(uTime * 10.2 - uv.x * 11.0 - uv.y * 3.5) * 0.045;
  p.y += (flameFlutter + uCloakWave * 0.22) * tailRegion;

  // Mane & skull flame crest ripple
  float crestRegion = smoothstep(0.54, 0.88, uv.y) * smoothstep(0.14, 0.46, uv.x);
  p.y += sin(uTime * 18.0 + uv.x * 19.0) * 0.032 * crestRegion;
  p.x += cos(uTime * 15.0 + uv.y * 12.0) * 0.024 * crestRegion;

  // Spine flexion / pitch pivot around horse chest center
  vec2 piv = vec2(-0.18, 1.15);
  vec2 rel = p.xy - piv;
  float cs = cos(uBodyPitch * 0.55);
  float sn = sin(uBodyPitch * 0.55);
  p.x = piv.x + rel.x * cs - rel.y * sn;
  p.y = piv.y + rel.x * sn + rel.y * cs;

  // Subtle curved 3D volume bulge across horse torso/ribcage facing camera
  float dx = (uv.x - 0.36) * 2.2;
  float dy = (uv.y - 0.46) * 2.2;
  p.z += exp(-(dx * dx + dy * dy)) * 0.18;

  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const HORSE_MESH_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;

uniform sampler2D uTexMid;
uniform sampler2D uTexGath;
uniform sampler2D uTexExt;
uniform sampler2D uNormMid;
uniform float uWmid;
uniform float uWgath;
uniform float uWext;
uniform float uTime;
uniform float uTrailAlpha;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
    mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.55;
  for (int i = 0; i < 3; i++) {
    v += a * vnoise(p);
    p = p * 2.05 + vec2(17.1, 31.7);
    a *= 0.48;
  }
  return v;
}
vec3 acesFilmic(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  // Subtle turbulent flame-lick UV distortion strictly on bright fiery regions (tail, mane, hooves, hat)
  vec4 baseProbe = texture2D(uTexMid, vUv) * uWmid + texture2D(uTexGath, vUv) * uWgath + texture2D(uTexExt, vUv) * uWext;
  float probeWarm = max(0.0, baseProbe.r - baseProbe.b);
  float probeFlame = smoothstep(0.18, 0.72, probeWarm);

  vec2 fireUvShift = vec2(
    (fbm(vec2(vUv.x * 11.0 - uTime * 4.8, vUv.y * 12.0)) - 0.5) * 0.016,
    (fbm(vec2(vUv.x * 10.0 - uTime * 3.9, vUv.y * 14.0 - uTime * 3.6)) - 0.5) * 0.018
  ) * (0.2 + probeFlame * 1.15);

  vec2 suv = clamp(vUv + fireUvShift, 0.0, 1.0);
  vec4 cMid = texture2D(uTexMid, suv);
  vec4 cGath = texture2D(uTexGath, suv);
  vec4 cExt = texture2D(uTexExt, suv);

  // Smooth multi-pose cross-blend with crisp silhouette cutoff (prevents ghosted double-legs on white bg!)
  vec4 blended = cMid * uWmid + cGath * uWgath + cExt * uWext;
  float alpha = smoothstep(0.22, 0.62, blended.a);
  if (alpha <= 0.01) discard;

  // Recover crisp un-premultiplied color inside blended edge alpha
  float wAlphaSum = max(0.08, uWmid * cMid.a + uWgath * cGath.a + uWext * cExt.a);
  vec3 albedoSRGB = blended.rgb / wAlphaSum;
  // Lift dark obsidian midtones gently so sculpted muscles, saddle & duster folds gleam vividly!
  vec3 albedoLin = pow(clamp(albedoSRGB, 0.0, 1.0), vec3(1.88));

  // Sobel normal-mapped fiery rim lighting + wet obsidian musculature sheen
  vec3 nRaw = texture2D(uNormMid, suv).xyz * 2.0 - 1.0;
  vec3 N = normalize(mix(vec3(0.0, 0.0, 1.0), nRaw, 0.85));
  vec3 fireDir = normalize(vec3(0.32, -0.58, 0.74));
  float wrapDiff = clamp((dot(N, fireDir) + 0.5) / 1.5, 0.0, 1.0);
  float fresnel = pow(clamp(1.0 - max(dot(N, vec3(0.0, 0.0, 1.0)), 0.0), 0.0, 1.0), 2.8);

  // Shift fire hue richer crimson-orange-amber with live flickering heat pulse!
  float lum = max(albedoLin.r, max(albedoLin.g, albedoLin.b));
  float flameMask = smoothstep(0.18, 0.78, lum) * smoothstep(0.06, 0.34, albedoLin.r - albedoLin.b);
  float pulse = 0.84 + 0.32 * fbm(vec2(vUv.x * 9.0 - uTime * 7.2, vUv.y * 8.0 - uTime * 4.5));
  vec3 richFlame = vec3(albedoLin.r * 1.52, albedoLin.g * 0.90, albedoLin.b * 0.38) * pulse;

  vec3 darkCoat = albedoLin * (1.18 + wrapDiff * 0.42) + vec3(1.45, 0.42, 0.06) * fresnel * alpha * 0.36;
  vec3 hdr = mix(darkCoat, richFlame * 1.44, flameMask);

  // ACES filmic tone map + linear-to-sRGB
  vec3 mapped = acesFilmic(hdr * 1.02);
  vec3 srgb = mix(mapped * 12.92, 1.055 * pow(max(mapped, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), mapped));

  gl_FragColor = vec4(srgb, clamp(alpha * uTrailAlpha, 0.0, 1.0));
}
`;

function makeFlameRibbon(len, width, segX, seed, flutterAmp = 0.09) {
  const geo = new THREE.PlaneGeometry(len, width, segX, 4);
  geo.translate(len * 0.5, 0, 0);
  const mat = new THREE.ShaderMaterial({
    vertexShader: FLAME_RIBBON_VERT,
    fragmentShader: FLAME_RIBBON_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    uniforms: {
      uTime: { value: 0 },
      uFlutterAmp: { value: flutterAmp },
      uSeed: { value: seed },
      uTrailAlpha: { value: 1.0 }
    }
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 2;
  return { geo, mat, mesh };
}

/**
 * Creates a movie-grade animated 2.5D Ghost Rider Phantom Horse & Carter Slade rig:
 *  - High-resolution subdivided mesh cross-blending all 3 studio-rendered movie poses
 *    (`midstance`, `gathered`, `extended`) with ZERO hard snapping
 *  - Live GPU vertex deformation driven by `sampleArticulatedHorseRig` (opposing leg sweep,
 *    spine pitch, billowing duster/tail waves, mane flame ripple)
 *  - Live animated GLSL fire shimmer + 3D trailing hellfire ribbons behind tail & skull
 *  - Exact screen-space hoof markers projected straight onto Voronoi cracked molten asphalt!
 */
export function createPhantomHorseRig(gpuFrames = []) {
  const root = new THREE.Group();
  const disposables = [];
  const flameMats = [];

  const track = (obj) => {
    disposables.push(obj);
    return obj;
  };

  const texMid = gpuFrames[0]?.albedoTex || null;
  const texGath = gpuFrames[1]?.albedoTex || texMid;
  const texExt = gpuFrames[2]?.albedoTex || texMid;
  const normMid = gpuFrames[0]?.normalTex || null;

  // Frame world dimensions matching 16:9 full-frame movie art aligned cleanly on y=0 hooves!
  // In the 16:9 art: hooves touch y ≈ 0.14 from bottom, hat flame top reaches y ≈ 0.87.
  // Scale plane height = 3.38 -> usable horse height ≈ 2.47, shifted down -0.45 so hooves hit y = 0!
  const planeH = 3.42;
  const planeW = planeH * (16 / 9); // ~6.08 world units wide
  const planeGeo = track(new THREE.PlaneGeometry(planeW, planeH, 48, 32));
  planeGeo.translate(0.55, planeH * 0.5 - 0.50, 0);

  const horseMat = track(new THREE.ShaderMaterial({
    vertexShader: HORSE_MESH_VERT,
    fragmentShader: HORSE_MESH_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    uniforms: {
      uTexMid: { value: texMid },
      uTexGath: { value: texGath },
      uTexExt: { value: texExt },
      uNormMid: { value: normMid },
      uWmid: { value: 1.0 },
      uWgath: { value: 0.0 },
      uWext: { value: 0.0 },
      uTime: { value: 0 },
      uForeSwing: { value: 0 },
      uHindSwing: { value: 0 },
      uBodyPitch: { value: 0 },
      uCloakWave: { value: 0 },
      uTrailAlpha: { value: 1.0 }
    }
  }));

  const horseMesh = new THREE.Mesh(planeGeo, horseMat);
  horseMesh.renderOrder = 3;
  root.add(horseMesh);

  // Subtle dynamic 3D hellfire accent ribbons tucked neatly behind painted tail & skull crown
  const tailRibbon = makeFlameRibbon(1.15, 0.34, 12, 2.3, 0.10);
  tailRibbon.mesh.position.set(1.18, 1.06, -0.06);
  tailRibbon.mesh.rotation.z = -0.06;
  root.add(tailRibbon.mesh);
  flameMats.push(tailRibbon.mat);
  track(tailRibbon.geo);
  track(tailRibbon.mat);

  const skullRibbon = makeFlameRibbon(0.55, 0.22, 8, 6.4, 0.06);
  skullRibbon.mesh.position.set(-0.26, 2.08, -0.05);
  skullRibbon.mesh.rotation.z = 0.14;
  root.add(skullRibbon.mesh);
  flameMats.push(skullRibbon.mat);
  track(skullRibbon.geo);
  track(skullRibbon.mat);

  // Exact animated hoof contact markers aligned under the horse's 4 stride positions
  const makeHoofMarker = (x, z) => {
    const m = new THREE.Object3D();
    m.position.set(x, 0.04, z);
    root.add(m);
    return m;
  };
  const hoofMarkers = {
    foreL: makeHoofMarker(-0.92, 0.12),
    foreR: makeHoofMarker(-0.54, -0.10),
    hindL: makeHoofMarker(0.28, 0.12),
    hindR: makeHoofMarker(0.68, -0.10)
  };

  const prevGrounded = { hindR: false, hindL: false, foreR: false, foreL: false };

  const update = (cyclePhase01, timeSec, trailAlpha = 1.0) => {
    const p = ((cyclePhase01 % 1) + 1) % 1;
    const pose = sampleArticulatedHorseRig(p);

    // Tight smooth transition across the 3 movie gallop poses (crisp hold + quick smooth blend, zero ghosting!)
    const seg = p * 3;
    const idx = Math.floor(seg) % 3;
    const frac = seg - Math.floor(seg);
    const blend = Math.max(0, Math.min(1, (frac - 0.62) / 0.38));
    const ease = blend * blend * (3 - 2 * blend);
    let wGath = 0;
    let wMid = 0;
    let wExt = 0;
    if (idx === 0) { wGath = 1 - ease; wMid = ease; }
    else if (idx === 1) { wMid = 1 - ease; wExt = ease; }
    else { wExt = 1 - ease; wGath = ease; }

    // Apply subtle vertical gallop suspension lift
    root.position.y = pose.bodyY * 0.55;

    horseMat.uniforms.uWmid.value = wMid;
    horseMat.uniforms.uWgath.value = wGath;
    horseMat.uniforms.uWext.value = wExt;
    horseMat.uniforms.uTime.value = timeSec;
    horseMat.uniforms.uForeSwing.value = (pose.legs.foreL.hipAngle + pose.legs.foreR.hipAngle) * 0.48;
    horseMat.uniforms.uHindSwing.value = (pose.legs.hindL.hipAngle + pose.legs.hindR.hipAngle) * 0.48;
    horseMat.uniforms.uBodyPitch.value = pose.bodyPitch;
    horseMat.uniforms.uCloakWave.value = pose.cloakWave;
    horseMat.uniforms.uTrailAlpha.value = trailAlpha;

    // Move hoof markers gently matching vertex swing so emitted craters lock under hooves!
    hoofMarkers.foreL.position.x = -0.92 + pose.legs.foreL.hipAngle * 0.22;
    hoofMarkers.foreR.position.x = -0.54 + pose.legs.foreR.hipAngle * 0.22;
    hoofMarkers.hindL.position.x = 0.28 + pose.legs.hindL.hipAngle * 0.22;
    hoofMarkers.hindR.position.x = 0.68 + pose.legs.hindR.hipAngle * 0.22;

    for (let i = 0; i < flameMats.length; i++) {
      flameMats[i].uniforms.uTime.value = timeSec;
      flameMats[i].uniforms.uTrailAlpha.value = trailAlpha;
    }

    root.updateMatrixWorld(true);
    return pose;
  };

  const projectHoovesToPx = (camera, cssW, cssH) => {
    const keys = ['hindR', 'hindL', 'foreR', 'foreL'];
    const result = {};
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      hoofMarkers[k].getWorldPosition(_hoofTmp);
      _hoofTmp.project(camera);
      result[k] = {
        x: (_hoofTmp.x * 0.5 + 0.5) * cssW,
        yTopDown: (-_hoofTmp.y * 0.5 + 0.5) * cssH
      };
    }
    return result;
  };

  const dispose = () => {
    for (const d of disposables) {
      try { d.dispose?.(); } catch {}
    }
  };

  return {
    group: root,
    prevGrounded,
    update,
    projectHoovesToPx,
    dispose
  };
}
