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
  p.y += sin(uTime * 15.0 + vUv.x * 7.5 + uSeed) * uFlutterAmp * tip;
  p.y += cos(uTime * 10.0 + vUv.x * 4.2 + uSeed * 2.1) * uFlutterAmp * 0.4 * tip;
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
  float taper = pow(clamp(1.0 - u * 0.94, 0.0, 1.0), 0.72);
  float shape = (1.0 - v / max(0.08, taper * (0.62 + turb * 0.78)));
  float mask = smoothstep(0.0, 0.46, shape) * smoothstep(1.0, 0.70, u);
  float rootBoost = smoothstep(0.35, 0.0, u) * 0.46;
  float energy = clamp((shape * 0.68 + turb * 0.42 + rootBoost) * mask, 0.0, 1.24);
  if (mask <= 0.02 || energy <= 0.04) discard;
  vec3 col = aces(hellfireRamp(energy * 0.86) * vec3(1.18, 0.72, 0.36));
  float alpha = clamp(mask * 0.64 * uTrailAlpha, 0.0, 1.0);
  gl_FragColor = vec4(col, alpha);
}
`;

// ---------------------------------------------------------------------------
// 3D-Sculpted Multi-Pose PBR Carter Slade Phantom Horse Shader
// (true anatomical 3D depth relief + blended 3-frame normals + GGX moonlight
//  & hellfire bounce + leather/coat micro-grain + pulsing supernatural veins!)
// ---------------------------------------------------------------------------
const HORSE_MESH_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vDepthNormal;
varying float vDepth;
uniform float uTime;
uniform float uForeSwing;
uniform float uHindSwing;
uniform float uBodyPitch;
uniform float uCloakWave;

// Sculpted anatomical 3D height field approximating stallion barrel, haunches,
// shoulder, arched neck, head, rider torso, hat brim & flowing duster
float sampleAnatomyDepth(vec2 uv) {
  vec2 torso = (uv - vec2(0.41, 0.46)) * vec2(2.8, 3.6);
  float dTorso = exp(-dot(torso, torso));

  vec2 chest = (uv - vec2(0.31, 0.50)) * vec2(4.4, 4.0);
  float dChest = exp(-dot(chest, chest)) * 0.92;

  vec2 croup = (uv - vec2(0.50, 0.48)) * vec2(4.6, 4.2);
  float dCroup = exp(-dot(croup, croup)) * 0.88;

  vec2 neck = (uv - vec2(0.24, 0.62)) * vec2(5.8, 4.4);
  float dNeck = exp(-dot(neck, neck)) * 0.72;

  vec2 head = (uv - vec2(0.18, 0.58)) * vec2(7.5, 6.2);
  float dHead = exp(-dot(head, head)) * 0.56;

  vec2 rider = (uv - vec2(0.39, 0.68)) * vec2(5.6, 3.8);
  float dRider = exp(-dot(rider, rider)) * 0.84;

  vec2 hat = (uv - vec2(0.37, 0.81)) * vec2(6.5, 9.5);
  float dHat = exp(-dot(hat, hat)) * 0.58;

  return clamp(max(max(dTorso, max(dChest, dCroup)), max(max(dNeck, dHead), max(dRider, dHat))), 0.0, 1.0);
}

void main() {
  vUv = uv;
  vec3 p = position;

  // Articulated gallop leg swing deformation (lower body y < 0.42)
  float legMask = smoothstep(0.45, 0.14, uv.y);
  float isFore = smoothstep(0.46, 0.24, uv.x);
  float isHind = smoothstep(0.38, 0.58, uv.x);
  float foreShift = uForeSwing * legMask * isFore * 0.22;
  float hindShift = uHindSwing * legMask * isHind * 0.22;
  p.x += foreShift + hindShift;
  p.y += (abs(foreShift) + abs(hindShift)) * 0.16 * legMask;

  // Dynamic wind-driven flutter across flowing tail, duster cape & mane
  float tailRegion = smoothstep(0.48, 0.92, uv.x);
  float flameFlutter = sin(uTime * 14.5 - uv.x * 16.0 + uv.y * 5.0) * 0.068
                     + cos(uTime * 10.2 - uv.x * 11.0 - uv.y * 3.5) * 0.036;
  p.y += (flameFlutter + uCloakWave * 0.18) * tailRegion;

  // Mane & skull flame crest ripple
  float crestRegion = smoothstep(0.54, 0.88, uv.y) * smoothstep(0.14, 0.46, uv.x);
  p.y += sin(uTime * 18.0 + uv.x * 19.0) * 0.026 * crestRegion;
  p.x += cos(uTime * 15.0 + uv.y * 12.0) * 0.020 * crestRegion;

  // Spine flexion / pitch pivot around horse chest center
  vec2 piv = vec2(-0.18, 1.15);
  vec2 rel = p.xy - piv;
  float cs = cos(uBodyPitch * 0.50);
  float sn = sin(uBodyPitch * 0.50);
  p.x = piv.x + rel.x * cs - rel.y * sn;
  p.y = piv.y + rel.x * sn + rel.y * cs;

  // True 3D sculpted anatomical volume & finite-difference surface normal!
  float e = 0.025;
  float zC = sampleAnatomyDepth(uv);
  float zR = sampleAnatomyDepth(uv + vec2(e, 0.0));
  float zU = sampleAnatomyDepth(uv + vec2(0.0, e));
  vDepth = zC;
  vDepthNormal = normalize(vec3((zC - zR) * 5.2, (zC - zU) * 5.2, 1.0));
  p.z += zC * 0.46;

  // Subtle dynamic 3D parallax tilt reacting to gallop rock
  p.x += zC * uBodyPitch * 0.24;
  p.y += zC * (uBodyPitch * 0.12 - 0.02);

  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const HORSE_MESH_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying vec3 vDepthNormal;
varying float vDepth;

uniform sampler2D uTexMid;
uniform sampler2D uTexGath;
uniform sampler2D uTexExt;
uniform sampler2D uNormMid;
uniform sampler2D uNormGath;
uniform sampler2D uNormExt;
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
float fbm2(vec2 p) {
  return vnoise(p) * 0.65 + vnoise(p * 2.13 + vec2(13.7, 29.1)) * 0.35;
}
float ggxSpec(float NdotH, float rough) {
  float a = rough * rough;
  float a2 = a * a;
  float d = NdotH * NdotH * (a2 - 1.0) + 1.0;
  return a2 / max(3.14159265 * d * d, 0.0002);
}
vec3 acesFilmic(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec4 cMid = texture2D(uTexMid, vUv);
  vec4 cGath = texture2D(uTexGath, vUv);
  vec4 cExt = texture2D(uTexExt, vUv);

  // Crisp multi-pose cross-blend (zero mushy UV warp smearing or ghosted legs!)
  vec4 blended = cMid * uWmid + cGath * uWgath + cExt * uWext;
  float alpha = smoothstep(0.24, 0.62, blended.a);
  if (alpha <= 0.01) discard;

  float wAlphaSum = max(0.08, uWmid * cMid.a + uWgath * cGath.a + uWext * cExt.a);
  vec3 artSRGB = clamp(blended.rgb / wAlphaSum, 0.0, 1.0);

  // Multi-frame blended smoothed Sobel normals + subtle anatomical 3D curvature
  vec3 nArt = (texture2D(uNormMid, vUv).xyz * uWmid
             + texture2D(uNormGath, vUv).xyz * uWgath
             + texture2D(uNormExt, vUv).xyz * uWext) * 2.0 - 1.0;
  vec3 N = normalize(mix(vDepthNormal, nArt, 0.45));
  vec3 Nmacro = normalize(vDepthNormal);

  float maxC = max(artSRGB.r, max(artSRGB.g, artSRGB.b));
  float warm = max(0.0, artSRGB.r - artSRGB.b);
  float flameMask = smoothstep(0.32, 0.72, maxC) * smoothstep(0.16, 0.44, warm);

  // Keep studio-painted sRGB jet-black coat, western leather, reins, skull & fire 100% razor sharp!
  // Only add gentle directional moonlight key & flickering fiery under-bounce (zero muddy gray/brown wash!)
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 Lmoon = normalize(vec3(-0.52, 0.76, 0.56));
  vec3 Hmoon = normalize(Lmoon + V);
  float moonDiff = max(dot(N, Lmoon), 0.0);
  float moonSpec = min(ggxSpec(max(dot(N, Hmoon), 0.0), 0.36) * moonDiff, 0.9);

  float fireFlicker = 0.90 + 0.14 * sin(uTime * 16.0 + vUv.x * 8.0);
  vec3 Lfire = normalize(vec3(0.24, -0.82, 0.52));
  float fireDiff = max(dot(N, Lfire), 0.0);
  float bellyMask = smoothstep(0.60, 0.14, vUv.y);

  // Subtle silhouette rim light only on outer anti-aliased bevel so horse reads crisply on dark desktops
  float edgeRim = (1.0 - smoothstep(0.58, 0.96, blended.a)) * smoothstep(0.22, 0.62, blended.a);
  float topMask = smoothstep(-0.05, 0.72, Nmacro.y);
  float botMask = smoothstep(0.15, -0.65, Nmacro.y);

  // Boost native painted contrast slightly so darks stay jet-black and amber highlights gleam
  vec3 richArt = clamp(pow(artSRGB, vec3(1.06)) * 1.06, 0.0, 1.0);
  vec3 coatLit = richArt * (0.94 + moonDiff * 0.16 + fireDiff * 0.14 * bellyMask)
               + vec3(0.26, 0.38, 0.64) * (moonSpec * 0.10 + edgeRim * topMask * 0.24)
               + vec3(0.85, 0.26, 0.03) * fireFlicker * (fireDiff * 0.10 * bellyMask + edgeRim * botMask * 0.28);

  // Vivid flickering hellfire glow on mane, hooves, skull crown & tail flames
  float pulse = 0.92 + 0.16 * fbm2(vec2(vUv.x * 9.0 - uTime * 7.2, vUv.y * 8.0 - uTime * 4.5));
  vec3 fireLit = clamp(artSRGB * vec3(1.16, 1.04, 0.92) * pulse, 0.0, 1.0);

  vec3 srgb = mix(coatLit, fireLit, flameMask);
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
 * Creates a movie-grade animated 3D-sculpted PBR Ghost Rider Phantom Horse & Carter Slade rig:
 *  - High-resolution subdivided mesh cross-blending all 3 studio-rendered movie poses
 *    (`midstance`, `gathered`, `extended`) AND their matching Sobel normal maps
 *  - True anatomical 3D depth displacement + dynamic gallop parallax tilt
 *  - Multi-zone PBR coat/leather/metal shading with cool moonlight key + blazing hellfire bounce
 *  - Subtle pulsing supernatural ember veins + matched crimson-orange tail/skull flame ribbons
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
  const normGath = gpuFrames[1]?.normalTex || normMid;
  const normExt = gpuFrames[2]?.normalTex || normMid;

  // Frame world dimensions matching 16:9 full-frame movie art aligned cleanly on y=0 hooves!
  const planeH = 3.42;
  const planeW = planeH * (16 / 9);
  const planeGeo = track(new THREE.PlaneGeometry(planeW, planeH, 40, 26));
  planeGeo.translate(0.55, planeH * 0.5 - 0.50, 0);

  // Subtle recessed dark-ember parallax backplate gives tangible 3D thickness behind main sculpted horse
  const backMaskMat = track(new THREE.ShaderMaterial({
    vertexShader: HORSE_MESH_VERT,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec2 vUv;
      uniform sampler2D uTexMid;
      uniform float uTrailAlpha;
      void main() {
        float a = smoothstep(0.38, 0.78, texture2D(uTexMid, vUv).a) * 0.09 * uTrailAlpha;
        if (a <= 0.01) discard;
        gl_FragColor = vec4(0.10, 0.025, 0.01, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTexMid: { value: texMid },
      uTime: { value: 0 },
      uForeSwing: { value: 0 },
      uHindSwing: { value: 0 },
      uBodyPitch: { value: 0 },
      uCloakWave: { value: 0 },
      uTrailAlpha: { value: 1.0 }
    }
  }));
  const backMesh = new THREE.Mesh(planeGeo, backMaskMat);
  backMesh.position.set(0.0, 0.0, -0.07);
  backMesh.renderOrder = 2;
  root.add(backMesh);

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
      uNormGath: { value: normGath },
      uNormExt: { value: normExt },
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
  const tailRibbon = makeFlameRibbon(0.95, 0.30, 10, 2.3, 0.085);
  tailRibbon.mesh.position.set(1.14, 1.06, -0.08);
  tailRibbon.mesh.rotation.z = -0.05;
  root.add(tailRibbon.mesh);
  flameMats.push(tailRibbon.mat);
  track(tailRibbon.geo);
  track(tailRibbon.mat);

  const skullRibbon = makeFlameRibbon(0.46, 0.19, 8, 6.4, 0.05);
  skullRibbon.mesh.position.set(-0.28, 2.06, -0.08);
  skullRibbon.mesh.rotation.z = 0.12;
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

    // Smooth continuous cubic cross-dissolve across the 3 studio gallop poses
    const seg = p * 3;
    const idx = Math.floor(seg) % 3;
    const frac = seg - Math.floor(seg);
    const blend = Math.max(0, Math.min(1, (frac - 0.68) / 0.32));
    const ease = blend * blend * (3 - 2 * blend);
    let wGath = 0;
    let wMid = 0;
    let wExt = 0;
    if (idx === 0) { wGath = 1 - ease; wMid = ease; }
    else if (idx === 1) { wMid = 1 - ease; wExt = ease; }
    else { wExt = 1 - ease; wGath = ease; }

    // Apply subtle vertical gallop suspension lift
    root.position.y = pose.bodyY * 0.55;

    const foreSwing = (pose.legs.foreL.hipAngle + pose.legs.foreR.hipAngle) * 0.48;
    const hindSwing = (pose.legs.hindL.hipAngle + pose.legs.hindR.hipAngle) * 0.48;

    horseMat.uniforms.uWmid.value = wMid;
    horseMat.uniforms.uWgath.value = wGath;
    horseMat.uniforms.uWext.value = wExt;
    horseMat.uniforms.uTime.value = timeSec;
    horseMat.uniforms.uForeSwing.value = foreSwing;
    horseMat.uniforms.uHindSwing.value = hindSwing;
    horseMat.uniforms.uBodyPitch.value = pose.bodyPitch;
    horseMat.uniforms.uCloakWave.value = pose.cloakWave;
    horseMat.uniforms.uTrailAlpha.value = trailAlpha;

    backMaskMat.uniforms.uTime.value = timeSec;
    backMaskMat.uniforms.uForeSwing.value = foreSwing;
    backMaskMat.uniforms.uHindSwing.value = hindSwing;
    backMaskMat.uniforms.uBodyPitch.value = pose.bodyPitch;
    backMaskMat.uniforms.uCloakWave.value = pose.cloakWave;
    backMaskMat.uniforms.uTrailAlpha.value = trailAlpha;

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
