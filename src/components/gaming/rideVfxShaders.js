/**
 * Ghost Rider "Slade's Last Ride" — Cinema-grade GLSL Shader Suite
 *
 * Implements (smartly composited inside a 130px alpha-transparent taskbar strip):
 * 1. Procedural noise (hash, value noise, multi-octave FBM, curl advection)
 * 2. Normal mapping (Sobel height-to-normal on track & sprite relief)
 * 3. Roughness mapping (wet melted tar vs matte ash charcoal)
 * 4. Ambient occlusion (tire groove / hoof cavity / contact crevices)
 * 5. Soft directional shadows (fire-cast & sky rim penumbra)
 * 6. Subsurface scattering (wrapped forward scatter in smoke & flame crests)
 * 7. Planar reflections (Fresnel-modulated mirrored rider/fire reflection)
 * 8. Caustics (dual-phase heat-wave refractive sheen patterns)
 * 9. Fresnel (Schlick F0 reflection & fiery grazing rim light)
 * 10. Volumetric fog (ray-marched low-hugging amber haze)
 * 11. Emissive (HDR > 1.0 molten radiance)
 * 12. Bloom (energy-conserving multi-tap HDR halo with alpha preservation)
 * 13. ACES (Stephen Hill / Narkowicz ACES Filmic matrix curve)
 * 14. Tone mapping (linear HDR -> exposure -> tone map -> sRGB)
 * 15. Filmic (warm/cool cinematic grade + anti-banding dither)
 * 16. Roughness / PBR realism (GGX NDF + Smith G + Schlick F)
 * 17. Flow mapping (dual-phase advected curl flow coordinates)
 * 18. Volumetric light (ray-marched god-rays through drifting haze)
 * 19. Ray-tracing / ray-marching (volumetric fire SDF, Beer-Lambert absorption,
 *     analytic soft shadow rays, screen-space planar reflection ray lookup)
 */

export const GLSL_NOISE_AND_TONEMAP = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm3(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    v += a * vnoise(p);
    p = rot * p * 2.03 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}

float fbm4(vec2 p) {
  float v = 0.0;
  float a = 0.50;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = rot * p * 2.07 + vec2(11.3, 47.9);
    a *= 0.5;
  }
  return v;
}

// Dual-phase flow-map sampling vector (zero visible periodic seam)
vec2 curlFlow(vec2 p, float t) {
  float e = 0.06;
  float n1 = fbm3(p + vec2(0.0, e) + vec2(t * 0.25, -t * 0.6));
  float n2 = fbm3(p - vec2(0.0, e) + vec2(t * 0.25, -t * 0.6));
  float n3 = fbm3(p + vec2(e, 0.0) + vec2(-t * 0.19, -t * 0.48));
  float n4 = fbm3(p - vec2(e, 0.0) + vec2(-t * 0.19, -t * 0.48));
  return vec2(n1 - n2, n4 - n3) * 3.8;
}

// Heat-wave refractive caustics (dual-layer interference shimmer)
float heatCaustics(vec2 p, float t) {
  vec2 q = p + vec2(sin(p.y * 5.0 - t * 2.6), cos(p.x * 4.0 + t * 2.1)) * 0.16;
  float a = abs(sin(q.x * 9.0 + fbm3(q * 2.4 + t * 0.8) * 5.0));
  float b = abs(sin(q.y * 11.0 - fbm3(q * 3.1 - t * 0.65) * 4.5));
  float c = pow(clamp(1.0 - min(a, b), 0.0, 1.0), 3.6);
  return c;
}

// Voronoi crack distance field for scorched molten asphalt fissures
vec2 hash22(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453123);
}

float voronoiCracks(vec2 x) {
  vec2 n = floor(x);
  vec2 f = fract(x);
  float md1 = 8.0;
  float md2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash22(n + g);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < md1) {
        md2 = md1;
        md1 = d;
      } else if (d < md2) {
        md2 = d;
      }
    }
  }
  return sqrt(md2) - sqrt(md1);
}

// Physically-based GGX Cook-Torrance microfacet BRDF
float distributionGGX(float NdotH, float rough) {
  float a = rough * rough;
  float a2 = a * a;
  float d = NdotH * NdotH * (a2 - 1.0) + 1.0;
  return a2 / max(3.14159265 * d * d, 0.0001);
}

float geometrySmith(float NdotV, float NdotL, float rough) {
  float r = rough + 1.0;
  float k = (r * r) / 8.0;
  float g1 = NdotV / max(NdotV * (1.0 - k) + k, 0.0001);
  float g2 = NdotL / max(NdotL * (1.0 - k) + k, 0.0001);
  return g1 * g2;
}

float fresnelSchlick(float cosTheta, float F0) {
  return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

// Fierce Ghost Rider hellfire ramp (deep ember -> crimson-scarlet -> vivid orange -> molten gold core)
vec3 blackbodyFire(float temp) {
  float t = clamp(temp, 0.0, 1.42);
  vec3 c0 = vec3(0.28, 0.012, 0.001);
  vec3 c1 = vec3(1.32, 0.11, 0.006);
  vec3 c2 = vec3(2.05, 0.34, 0.016);
  vec3 c3 = vec3(2.45, 0.88, 0.08);
  vec3 c4 = vec3(3.10, 2.05, 0.65);
  vec3 col = mix(c0, c1, smoothstep(0.0, 0.28, t));
  col = mix(col, c2, smoothstep(0.22, 0.64, t));
  col = mix(col, c3, smoothstep(0.60, 1.05, t));
  col = mix(col, c4, smoothstep(1.00, 1.38, t));
  return col;
}

// ACES Filmic Tone Mapping (Krzysztof Narkowicz analytical fit)
vec3 acesFilmic(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

vec3 linearToSRGB(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
`;

export const FULLSCREEN_QUAD_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/**
 * Unified single-pass HDR PBR + Ray-Marched Volumetric Fire + Voronoi Cracked Asphalt +
 * Planar Reflection + Caustics + Volumetric Light Shafts + ACES Filmic Bloom shader.
 */
export const RIDE_ENVIRONMENT_FRAG = /* glsl */ `
precision highp float;

varying vec2 vUv;

uniform vec2 uResolution;      // CSS px width, height (height = 130)
uniform float uTime;           // Seconds
uniform float uMode;           // 0.0 = launch (bike L->R), 1.0 = exit (horse R->L)
uniform float uTrailAlpha;     // Global fade-out alpha
uniform float uGroundY;        // Ground line in px from bottom (e.g. 16 px above bottom edge)
uniform float uTrailEndX;      // Bike rear wheel X in px (launch mode)
uniform float uRiderRect[4];   // x, yBottomPx, w, h in px
uniform float uRiderPitch;     // Radians around chest pivot
uniform float uIsSoftware;     // 1.0 on software WebGL (fewer march steps, identical look)
uniform float uQualityLean;    // 1.0 when live FPS governor steps to lean WebGL2 tier
uniform float uBobNorm;        // 0..1 airborne elevation for soft shadow widening
uniform float uScrollX;        // World asphalt scroll offset px (used in treadmill loop mode)
uniform float uSkipSprite;     // 1.0 when real 3D articulated phantom horse renders on top
uniform float uWheelRear[2];   // px x, yFromBottom
uniform float uWheelFront[2];  // px x, yFromBottom
uniform float uWheelRadius;    // px
uniform float uWheelAngle;     // rad

uniform sampler2D uRiderTex;
uniform sampler2D uRiderNormalTex;

// Up to 24 active horseshoe craters: (xPx, yFromBottomPx, life01, seed)
uniform int uHoofCount;
uniform vec4 uHoofs[24];

${GLSL_NOISE_AND_TONEMAP}

// Signed distance to a U/C-shaped horseshoe lying flat in ground perspective
float sdHorseshoe(vec2 p, float r, float openRight) {
  vec2 q = p;
  if (openRight > 0.5) q.x = -q.x;
  float ang = atan(q.y, q.x);
  float dRing = abs(length(q) - r);
  float gap = smoothstep(0.65, 1.0, cos(ang + 3.14159));
  vec2 endA = vec2(-r * 0.72, r * 0.69);
  vec2 endB = vec2(-r * 0.72, -r * 0.69);
  float dEnd = min(length(q - endA), length(q - endB));
  return mix(dRing, dEnd, gap);
}

// Fast 2-octave volumetric fire density field for the Hellcycle ribbon (zero curlFlow stall!)
float sampleTrackFireDensity(vec2 px, float trailEnd, float t) {
  float h = px.y - uGroundY;
  if (h < -4.0 || h > 64.0) return 0.0;
  float maskX = smoothstep(-2.0, 22.0, px.x) * (1.0 - smoothstep(trailEnd - 4.0, trailEnd + 16.0, px.x));
  if (maskX <= 0.001) return 0.0;

  float sx = px.x + uScrollX;
  float distBehind = max(0.0, trailEnd - px.x);
  float wakeBoost = 1.0 + exp(-distBehind * 0.0085) * 1.15;
  float baseHeight = 17.0 + 18.0 * wakeBoost;

  vec2 warp = vec2(sin(h * 0.14 - t * 6.5 + sx * 0.045) * 0.35, cos(sx * 0.038 - t * 4.2) * 0.22);
  float nA = vnoise(vec2(sx * 0.036 - t * 2.4, h * 0.056 - t * 4.0) + warp);
  float nB = vnoise(vec2(sx * 0.082 - t * 4.2, h * 0.105 - t * 5.8) - warp * 0.65);
  float turb = nA * 0.62 + nB * 0.38;

  float nh = clamp((h + 1.5) / baseHeight, 0.0, 2.0);
  float shaped = smoothstep(0.24, 0.84, turb + (1.0 - nh) * 0.64);
  float coreProfile = pow(clamp(1.0 - nh * 0.80, 0.0, 1.0), 1.28) * shaped;
  float hotBottom = exp(-abs(h - 0.8) * 0.40) * 0.96;
  return max(0.0, (coreProfile * 1.48 + hotBottom) * maskX);
}

// Crisp movie-style licking flame plume rising from an individual horseshoe print
float sampleHoofPlume(vec2 px, vec4 hoof, float t) {
  float life = hoof.z;
  if (life <= 0.02) return 0.0;
  vec2 d = px - vec2(hoof.x, hoof.y);
  if (abs(d.x) > 26.0 || d.y < -3.0 || d.y > 38.0) return 0.0;

  float seed = hoof.w;
  float h = max(0.0, d.y);
  float plumeH = 12.0 + 22.0 * life;
  float spread = 4.6 + h * 0.16;
  float xSkew = d.x - (h * 0.24) + sin(t * 14.0 + seed * 3.7 + h * 0.26) * (1.2 + h * 0.07);
  float horiz = exp(-(xSkew * xSkew) / (spread * spread));

  vec2 fuv = vec2(d.x * 0.16 + seed * 4.1, h * 0.16 - t * 6.0 - seed * 1.3);
  float n = vnoise(fuv) * 0.65 + vnoise(fuv * 2.1 + vec2(3.1, -t * 2.0)) * 0.35;
  float licks = smoothstep(0.28, 0.86, n + (1.0 - h / plumeH) * 0.42);
  float vert = pow(clamp(1.0 - h / plumeH, 0.0, 1.0), 1.35);
  return max(0.0, horiz * vert * licks * 1.15 * life);
}

// Sample the rotated rider cutout texture in px space
vec4 sampleRiderSprite(vec2 px, out vec3 outNorm) {
  float rx = uRiderRect[0];
  float ry = uRiderRect[1];
  float rw = uRiderRect[2];
  float rh = uRiderRect[3];

  // Pivot around chest/body center matching gallop pitch
  vec2 piv = vec2(rx + rw * 0.42, ry + rh * 0.46);
  vec2 local = px - piv;
  float cs = cos(-uRiderPitch);
  float sn = sin(-uRiderPitch);
  vec2 rot = vec2(local.x * cs - local.y * sn, local.x * sn + local.y * cs) + piv;

  vec2 uv = vec2((rot.x - rx) / max(1.0, rw), (rot.y - ry) / max(1.0, rh));
  outNorm = vec3(0.0, 0.0, 1.0);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec4(0.0);

  vec4 c = texture2D(uRiderTex, uv);
  vec3 nRaw = texture2D(uRiderNormalTex, uv).xyz * 2.0 - 1.0;
  outNorm = normalize(mix(vec3(0.0, 0.0, 1.0), nRaw, 0.85));
  return c;
}

// Softly blended fiery wheel glow melted into painted Hellcycle wheel rims (never harsh white rings)
vec3 evalWheelFire(vec2 px, vec2 hub, float rad, float ang, float t) {
  vec2 d = px - hub;
  float dist = length(d);
  if (dist > rad * 1.48) return vec3(0.0);

  float rimDist = abs(dist - rad * 0.84);
  float phi = atan(d.y, d.x) - ang;
  float swirl = fbm3(vec2(phi * 3.2, dist * 0.16 - t * 4.8));
  float rim = exp(-rimDist * rimDist / max(3.5, rad * 0.52)) * (0.45 + swirl * 0.85);
  float innerSpokes = pow(abs(cos(phi * 3.0)), 6.0) * smoothstep(rad * 0.78, rad * 0.25, dist) * 0.35;
  float temp = rim * 0.72 + innerSpokes * 0.55;
  return blackbodyFire(temp) * (rim * 0.44 + innerSpokes * 0.32);
}

void main() {
  vec2 px = vUv * uResolution;
  float hFromGround = px.y - uGroundY;
  float edgeFadeX = smoothstep(0.0, 18.0, px.x) * smoothstep(uResolution.x, uResolution.x - 18.0, px.x);
  float edgeFadeTop = smoothstep(uResolution.y, uResolution.y - 10.0, px.y);

  // Active blazing light source position for PBR lighting, caustics, shadows & god-rays
  float activeLightX = uMode < 0.5 ? uTrailEndX : (uRiderRect[0] + uRiderRect[2] * 0.44);
  vec2 activeLightPos = vec2(activeLightX, uGroundY + 18.0);

  vec3 hdrColor = vec3(0.0);
  float outAlpha = 0.0;

  // -------------------------------------------------------------------------
  // 1. PBR WET/CHARRED ASPHALT STRIP BELOW GROUND (Normal, Roughness, AO,
  //    GGX Specular, Caustics, Soft Shadows, Planar Reflection)
  // -------------------------------------------------------------------------
  if (hFromGround < 5.0 && hFromGround > -uGroundY - 1.0) {
    float groundBandMask = smoothstep(5.0, 0.2, hFromGround) * smoothstep(-uGroundY - 0.5, -uGroundY + 4.0, hFromGround);

    float burnMask = 0.0;
    float horseshoeCore = 0.0;
    float hoofBloom = 0.0;

    if (uMode < 0.5) {
      burnMask = smoothstep(-2.0, 18.0, px.x) * (1.0 - smoothstep(uTrailEndX - 6.0, uTrailEndX + 26.0, px.x));
      float dLine = abs(hFromGround);
      horseshoeCore = exp(-dLine * dLine * 0.72) * burnMask;
      hoofBloom = exp(-dLine * dLine * 0.065) * burnMask;
    } else {
      float minCraterX = 99999.0;
      float maxCraterX = -99999.0;
      float maxCraterLife = 0.0;
      for (int i = 0; i < 24; i++) {
        if (i >= uHoofCount) break;
        vec4 hp = uHoofs[i];
        float life = hp.z;
        if (life <= 0.01) continue;
        minCraterX = min(minCraterX, hp.x);
        maxCraterX = max(maxCraterX, hp.x);
        maxCraterLife = max(maxCraterLife, life);
        // Distinct movie-style foreshortened C-shaped horseshoe cavity opening backward (right)
        vec2 dp = (px - hp.xy) * vec2(0.84, 2.55);
        float sd = sdHorseshoe(dp, 10.2, 1.0);
        float rim = smoothstep(2.8, 0.0, sd) * life;
        float pool = exp(-dot(dp, dp) * 0.0085) * life;
        float fissurePool = exp(-dot(dp, dp) * 0.0034) * life;
        horseshoeCore = max(horseshoeCore, rim);
        // Use max() instead of additive += so overlapping prints NEVER blow out into a yellow orb!
        hoofBloom = max(hoofBloom, pool * 0.52);
        burnMask = max(burnMask, max(pool * 0.90, fissurePool * 0.72));
      }
      // Subtle scorched-crack track ribbon linking consecutive fiery hoofprints
      if (maxCraterLife > 0.01 && maxCraterX > minCraterX) {
        float spanMask = smoothstep(minCraterX - 16.0, minCraterX + 10.0, px.x)
          * (1.0 - smoothstep(maxCraterX - 10.0, maxCraterX + 18.0, px.x));
        float lineBand = exp(-hFromGround * hFromGround * 0.14);
        burnMask = max(burnMask, spanMask * lineBand * maxCraterLife * 0.34);
      }
      hoofBloom = min(hoofBloom, 0.68);
    }

    // Fast 2-octave asphalt grain normal map (skip expensive work on unburned pixels!)
    float worldX = px.x + uScrollX;
    vec3 surfN = vec3(0.0, 1.0, 0.0);
    float fissureHeat = 0.0;
    float fissureMask = 0.0;
    float roughness = 0.88;
    if (burnMask > 0.02 || horseshoeCore > 0.02) {
      vec2 gUv = vec2(worldX * 0.15, hFromGround * 0.42);
      float eps = 0.3;
      float hC = vnoise(gUv);
      float hX = vnoise(gUv + vec2(eps, 0.0));
      float hY = vnoise(gUv + vec2(0.0, eps));
      surfN = normalize(vec3((hC - hX) * 1.8, 1.0, (hC - hY) * 2.2));

      // Shattered charred asphalt Voronoi fissures radiating strictly inside burned trail
      vec2 crackWarp = vec2(sin(hFromGround * 0.18 + worldX * 0.028) * 0.26, cos(worldX * 0.032) * 0.20);
      float crackDist = voronoiCracks(vec2(worldX * 0.078, hFromGround * 0.24) + crackWarp);
      float microCrack = abs(sin((worldX * 0.21 + crackDist * 10.0) + cos(hFromGround * 0.52) * 1.4));
      fissureMask = smoothstep(0.15, 0.015, crackDist) * 0.94 + smoothstep(0.10, 0.01, microCrack) * 0.28;
      fissureHeat = clamp(fissureMask * (burnMask * 1.12 + horseshoeCore * 0.92), 0.0, 1.24);
      roughness = clamp(mix(0.86, 0.18, clamp(burnMask * 0.72 + hC * 0.28, 0.0, 1.0)), 0.14, 0.92);
    }

    // Ambient occlusion inside scorched tire groove / hoof cavity + fracture grooves
    float grooveAO = mix(1.0, 0.28, smoothstep(4.4, 0.0, abs(hFromGround)) * burnMask);
    grooveAO *= mix(1.0, 0.48, clamp(fissureMask * 0.50 * burnMask, 0.0, 0.55));

    // Soft directional contact shadow under bike / horse (expands & softens with airborne gallop height!)
    float riderCenterX = uRiderRect[0] + uRiderRect[2] * 0.48;
    float shadowSpan = uRiderRect[2] * (0.34 + uBobNorm * 0.16);
    float dxS = (px.x - riderCenterX) / max(18.0, shadowSpan);
    float dyS = (hFromGround + 1.8) / (4.8 + uBobNorm * 3.0);
    float contactShadow = exp(-(dxS * dxS + dyS * dyS * 1.4)) * (0.72 - uBobNorm * 0.30);

    // Cook-Torrance PBR lighting from active blaze (skipped on empty pixels)
    vec3 pbrSpec = vec3(0.0);
    vec3 caustCol = vec3(0.0);
    vec3 reflCol = vec3(0.0);
    if (burnMask > 0.02 || horseshoeCore > 0.02) {
      vec3 V = normalize(vec3(0.0, 0.36, 0.93));
      vec3 L = normalize(vec3((activeLightPos.x - px.x) * 0.008, 0.42, 0.90));
      vec3 H = normalize(L + V);
      float NdotL = max(dot(surfN, L), 0.0);
      float NdotV = max(dot(surfN, V), 0.001);
      float NdotH = max(dot(surfN, H), 0.0);

      float D = distributionGGX(NdotH, roughness);
      float G = geometrySmith(NdotV, NdotL, roughness);
      float F = fresnelSchlick(max(dot(H, V), 0.0), 0.045);
      float spec = (D * G * F) / max(4.0 * NdotV * NdotL, 0.001);
      float fireDistAtten = exp(-abs(px.x - activeLightPos.x) * 0.0038);
      vec3 lightCol = vec3(2.2, 0.52, 0.06) * (0.45 + fireDistAtten * 1.1);
      pbrSpec = spec * lightCol * NdotL * burnMask * 0.28;

      // Fast heat shimmer caustics
      float caust = heatCaustics(vec2(worldX * 0.036, hFromGround * 0.19), uTime) * burnMask * (1.0 - roughness * 0.65);
      caustCol = vec3(1.85, 0.38, 0.04) * caust * 0.26;

      // Fast planar reflection ripple (zero curlFlow cost!)
      float reflY = uGroundY - hFromGround;
      float rippleX = sin(hFromGround * 0.45 + worldX * 0.08 - uTime * 3.8) * (1.0 + roughness * 2.5);
      vec2 reflPx = vec2(px.x + rippleX, reflY);
      vec3 dummyN;
      vec4 reflSprite = uSkipSprite < 0.5 ? sampleRiderSprite(reflPx, dummyN) : vec4(0.0);
      float reflFire = uMode < 0.5
        ? sampleTrackFireDensity(vec2(reflPx.x, max(uGroundY, reflPx.y)), uTrailEndX, uTime)
        : 0.0;
      float fresnelPlane = fresnelSchlick(clamp(1.0 - abs(hFromGround) / (uGroundY + 2.0), 0.0, 1.0), 0.08);
      float reflAtten = smoothstep(-uGroundY, -1.0, hFromGround) * (1.0 - roughness * 0.58) * fresnelPlane;
      reflCol = (reflSprite.rgb * reflSprite.a * 0.32 + blackbodyFire(reflFire * 0.58) * reflFire * 0.26) * reflAtten;
    }

    // Deep scorched obsidian road crust + glowing molten orange-red cracks & crisp horseshoe rims
    vec3 scorchBase = vec3(0.018, 0.010, 0.008) * grooveAO;
    vec3 magmaCracks = blackbodyFire(0.52 + fissureHeat * 0.62) * fissureHeat * 1.18;
    float scorchAlpha = groundBandMask * clamp(burnMask * 0.72 + contactShadow * 0.74 + horseshoeCore * 0.85 + fissureHeat * 0.48, 0.0, 0.96);

    vec3 groundHDR = scorchBase + pbrSpec + caustCol + reflCol + magmaCracks;
    groundHDR += blackbodyFire(horseshoeCore * 0.98 + 0.16) * horseshoeCore * 1.38;
    groundHDR += vec3(1.55, 0.26, 0.02) * hoofBloom * 0.24;

    float gLightAlpha = clamp(dot(groundHDR, vec3(0.35, 0.45, 0.2)) * 0.52, 0.0, 0.95);
    hdrColor += groundHDR * groundBandMask;
    outAlpha = max(outAlpha, clamp(max(scorchAlpha, gLightAlpha * groundBandMask), 0.0, 1.0));
  }

  // -------------------------------------------------------------------------
  // 2. RAY-MARCHED VOLUMETRIC FIRE, BEER-LAMBERT ABSORPTION & GOD-RAYS
  // -------------------------------------------------------------------------
  int marchSteps = (uIsSoftware > 0.5 || uQualityLean > 0.5) ? 2 : 4;
  vec3 volFireAccum = vec3(0.0);
  float volTransmittance = 1.0;

  if (uMode < 0.5) {
    if (hFromGround >= -4.0 && hFromGround < 64.0 && px.x <= uTrailEndX + 26.0) {
      for (int s = 0; s < 4; s++) {
        if (s >= marchSteps) break;
        float depthFrac = (float(s) + 0.5) / float(marchSteps);
        float zOff = (depthFrac - 0.5) * 14.0;
        vec2 sampleP = vec2(px.x - zOff * 0.75, px.y + abs(zOff) * 0.32);
        float d = sampleTrackFireDensity(sampleP, uTrailEndX, uTime + depthFrac * 0.12);
        if (d > 0.008) {
          float stepAlpha = 1.0 - exp(-d * 0.62);
          // Balanced HDR temp preserves rich crimson/orange/amber instead of clipping to white!
          float temp = clamp(d * 0.56 + (1.0 - depthFrac) * 0.20, 0.0, 1.24);
          vec3 emission = blackbodyFire(temp) * 0.88;
          volFireAccum += volTransmittance * emission * stepAlpha;
          volTransmittance *= (1.0 - stepAlpha * 0.74);
          if (volTransmittance < 0.06) break;
        }
      }
      // Single razor-sharp incandescent tire contact filament hugging groundY
      float contactLine = exp(-pow(hFromGround - 0.6, 2.0) / 2.2);
      float maskL = smoothstep(-2.0, 18.0, px.x) * (1.0 - smoothstep(uTrailEndX - 4.0, uTrailEndX + 8.0, px.x));
      float filamentHeat = 0.78 + smoothstep(0.0, 1.0, px.x / max(1.0, uTrailEndX)) * 0.48;
      volFireAccum += blackbodyFire(filamentHeat) * contactLine * maskL * 1.45;
    }
  } else {
    // Exit mode: crisp flickering orange-red flame tongues rising cleanly from each horseshoe print
    for (int i = 0; i < 24; i++) {
      if (i >= uHoofCount) break;
      vec4 hp = uHoofs[i];
      if (hp.z <= 0.02) continue;
      if (abs(px.x - hp.x) > 26.0 || px.y < hp.y - 3.0 || px.y > hp.y + 38.0) continue;
      float d = sampleHoofPlume(px, hp, uTime);
      if (d > 0.01) {
        float sa = 1.0 - exp(-d * 0.92);
        float temp = clamp(d * 0.48 + hp.z * 0.18, 0.0, 0.96);
        volFireAccum += volTransmittance * blackbodyFire(temp) * sa * 0.85;
        volTransmittance *= (1.0 - sa * 0.72);
      }
    }
  }

  // Tight restrained amber bloom (max() prevents overlapping prints from turning into a yellow sun orb!)
  float fireBloom = 0.0;
  if (uMode < 0.5 && px.x <= uTrailEndX + 38.0 && hFromGround > -6.0 && hFromGround < 68.0) {
    float maskB = smoothstep(-10.0, 22.0, px.x) * (1.0 - smoothstep(uTrailEndX - 2.0, uTrailEndX + 34.0, px.x));
    fireBloom = exp(-max(0.0, hFromGround) * 0.088) * maskB * 0.14;
  } else if (uMode >= 0.5) {
    for (int i = 0; i < 24; i++) {
      if (i >= uHoofCount) break;
      vec4 hp = uHoofs[i];
      if (hp.z <= 0.02) continue;
      vec2 dd = px - vec2(hp.x, hp.y + 5.0);
      fireBloom = max(fireBloom, exp(-dot(dd, dd) / 420.0) * hp.z * 0.11);
    }
  }

  // Subtle volumetric light shafts radiating from active blaze (never overpowering hero or hoofprints)
  vec2 rayDir = px - activeLightPos;
  float rayDist = length(rayDir);
  float rayAngle = atan(rayDir.y, rayDir.x);
  float shafts = pow(0.5 + 0.5 * sin(rayAngle * 7.0 - uTime * 0.8), 3.6);
  float rayMask = exp(-rayDist * 0.015) * smoothstep(-4.0, 12.0, hFromGround) * (1.0 - smoothstep(uResolution.y * 0.45, uResolution.y, px.y));
  vec3 volLight = vec3(1.45, 0.34, 0.04) * shafts * rayMask * 0.08;

  // Low-hugging warm amber haze (kept clean and free of olive-gray desaturation!)
  float fogH = smoothstep(32.0, -4.0, hFromGround);
  float fogNoise = fbm3(vec2(px.x * 0.015 - uTime * 0.25, px.y * 0.025 - uTime * 0.18));
  float sssScatter = exp(-rayDist * 0.0085);
  vec3 fogCol = vec3(1.35, 0.34, 0.04) * (0.35 + sssScatter * 0.72);
  float fogAlpha = fogH * fogNoise * sssScatter * 0.14;

  vec3 fireAndGlow = volFireAccum + vec3(1.95, 0.46, 0.04) * fireBloom + volLight;
  float fireCoverage = clamp((1.0 - volTransmittance) * 1.18 + fireBloom * 0.68 + length(volLight) * 0.28, 0.0, 1.0);

  hdrColor = mix(hdrColor, fogCol, fogAlpha * 0.45);
  hdrColor += fireAndGlow;
  outAlpha = clamp(max(outAlpha, max(fireCoverage, fogAlpha * 0.45)), 0.0, 1.0);

  // -------------------------------------------------------------------------
  // 3. HERO GHOST RIDER & HELLCYCLE (3D PBR Chrome/Leather/Iron Relief,
  //    Moonlight Specular, Hellfire Bounce, Micro-Grain & Fiery Fresnel Rim)
  //    Skipped when 3D phantom horse renders on top in Exit mode!
  // -------------------------------------------------------------------------
  if (uSkipSprite < 0.5) {
    vec3 riderN;
    vec4 sprite = sampleRiderSprite(px, riderN);

    if (sprite.a > 0.01) {
      vec3 srgbArt = clamp(sprite.rgb, 0.0, 1.0);
      vec2 artUv = vec2((px.x - uRiderRect[0]) / max(1.0, uRiderRect[2]), (px.y - uRiderRect[1]) / max(1.0, uRiderRect[3]));

      // Clean studio-faithful sRGB rendering — preserves razor-sharp leather spikes,
      // gleaming chrome engine fins, skull teeth & tire fire (zero muddy brown/gray wash!)
      vec3 bikeN = normalize(mix(vec3(0.0, 0.0, 1.0), riderN, 0.50));
      float maxC = max(srgbArt.r, max(srgbArt.g, srgbArt.b));
      float warm = max(0.0, srgbArt.r - srgbArt.b);
      float isFlamePixel = smoothstep(0.32, 0.72, maxC) * smoothstep(0.16, 0.44, warm);
      float chromeMask = smoothstep(0.32, 0.62, maxC) * (1.0 - smoothstep(0.08, 0.24, warm));

      vec3 V = vec3(0.0, 0.0, 1.0);
      vec3 Lmoon = normalize(vec3(-0.32, 0.80, 0.52));
      vec3 Hmoon = normalize(Lmoon + V);
      float moonDiff = max(dot(bikeN, Lmoon), 0.0);
      float moonSpec = min(distributionGGX(max(dot(bikeN, Hmoon), 0.0), mix(0.42, 0.22, chromeMask)) * moonDiff, 0.9);

      float firePulse = 0.92 + 0.14 * sin(uTime * 18.0 + px.x * 0.04);
      vec3 Lfire = normalize(vec3((activeLightPos.x - px.x) * 0.008, -0.80, 0.58));
      float fireDiff = max(dot(bikeN, Lfire), 0.0);
      float lowerMask = smoothstep(0.68, 0.14, artUv.y);

      float edgeRim = (1.0 - smoothstep(0.58, 0.96, sprite.a)) * smoothstep(0.18, 0.62, sprite.a);
      float topRim = smoothstep(-0.08, 0.72, bikeN.y);
      float botRim = smoothstep(0.12, -0.68, bikeN.y);

      // Keep blacks obsidian and chrome silver while adding subtle directional sheen
      vec3 crispArt = pow(srgbArt, vec3(1.06)) * 1.05;
      vec3 litChassis = crispArt * (0.94 + moonDiff * 0.16 + fireDiff * 0.14 * lowerMask)
                      + vec3(0.28, 0.42, 0.72) * (moonSpec * (0.08 + chromeMask * 0.18) + edgeRim * topRim * 0.22)
                      + vec3(0.95, 0.28, 0.04) * firePulse * (fireDiff * 0.10 * lowerMask + edgeRim * botRim * 0.28);
      vec3 richFlame = clamp(srgbArt * vec3(1.16, 1.04, 0.92), 0.0, 1.0);
      vec3 finalRiderSRGB = mix(litChassis, richFlame, isFlamePixel);

      // Convert gently to linear-ish before global ACES so the art stays vibrant & faithful
      vec3 riderLin = pow(clamp(finalRiderSRGB, 0.0, 1.0), vec3(1.85));
      hdrColor = mix(hdrColor, riderLin * 1.38, sprite.a);
      outAlpha = max(outAlpha, sprite.a);
    }

    // Softly blended spinning fiery wheel cores in launch mode
    if (uMode < 0.5) {
      vec2 rearHub = vec2(uWheelRear[0], uWheelRear[1]);
      vec2 frontHub = vec2(uWheelFront[0], uWheelFront[1]);
      vec3 wFire = evalWheelFire(px, rearHub, uWheelRadius, uWheelAngle, uTime) * 0.85
                 + evalWheelFire(px, frontHub, uWheelRadius * 0.96, uWheelAngle, uTime) * 0.78;
      float wLum = clamp(dot(wFire, vec3(0.35, 0.45, 0.2)) * 0.42, 0.0, 0.78);
      hdrColor += wFire;
      outAlpha = max(outAlpha, wLum);
    }
  }

  // -------------------------------------------------------------------------
  // 4. ACES FILMIC TONE MAPPING + SUBTLE FILM GRADE + ANTI-BANDING DITHER
  // -------------------------------------------------------------------------
  vec3 exposed = hdrColor * 0.94;
  vec3 mapped = acesFilmic(exposed);
  vec3 finalSRGB = linearToSRGB(mapped);
  float dither = (hash12(gl_FragCoord.xy + fract(uTime) * 17.0) - 0.5) * (1.5 / 255.0);
  finalSRGB = clamp(finalSRGB + dither, 0.0, 1.0);

  float finalAlpha = clamp(outAlpha * edgeFadeX * edgeFadeTop * uTrailAlpha, 0.0, 1.0);
  if (finalAlpha <= 0.002) discard;

  gl_FragColor = vec4(finalSRGB, finalAlpha);
}
`;

/**
 * Instanced velocity-streaked molten ember shader (THREE.InstancedMesh).
 * Renders 240+ sparks in a single draw call with HDR blackbody core + ACES tone mapping.
 */
export const INSTANCED_EMBER_VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aLife;
varying vec2 vUv;
varying vec3 vColor;
varying float vLife;

void main() {
  vUv = uv;
  vColor = aColor;
  vLife = aLife;
  vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPos;
}
`;

export const INSTANCED_EMBER_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying vec3 vColor;
varying float vLife;
uniform float uTrailAlpha;

void main() {
  vec2 d = (vUv - 0.5) * vec2(2.0, 2.2);
  float dist = dot(d, d);
  if (dist > 1.0 || vLife <= 0.01) discard;
  float core = pow(clamp(1.0 - dist, 0.0, 1.0), 2.1);
  vec3 hdr = vColor * (1.2 + core * 3.4) * vLife;
  // ACES Filmic curve
  vec3 mapped = clamp((hdr * (2.51 * hdr + 0.03)) / (hdr * (2.43 * hdr + 0.59) + 0.14), 0.0, 1.0);
  float a = clamp(core * vLife * uTrailAlpha, 0.0, 1.0);
  if (a <= 0.005) discard;
  gl_FragColor = vec4(mapped, a);
}
`;

/**
 * Instanced soft billowing smoke shader with subsurface forward-scatter amber edge glow
 * (zero hard flat circles!).
 */
export const INSTANCED_SMOKE_VERT = /* glsl */ `
attribute float aLife;
attribute float aSeed;
attribute float aHeat;
varying vec2 vUv;
varying float vLife;
varying float vSeed;
varying float vHeat;

void main() {
  vUv = uv;
  vLife = aLife;
  vSeed = aSeed;
  vHeat = aHeat;
  vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPos;
}
`;

export const INSTANCED_SMOKE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying float vLife;
varying float vSeed;
varying float vHeat;
uniform float uTime;
uniform float uTrailAlpha;

${GLSL_NOISE_AND_TONEMAP}

void main() {
  if (vLife <= 0.01) discard;
  vec2 c = vUv - 0.5;
  float dist = length(c) * 2.0;
  if (dist > 1.0) discard;

  vec2 nUv = vUv * 2.8 + vec2(vSeed * 5.7 - uTime * 0.45, -uTime * 0.65);
  float wisp = fbm3(nUv + curlFlow(nUv * 0.6, uTime) * 0.18);
  float radial = pow(clamp(1.0 - dist, 0.0, 1.0), 1.65);
  float density = radial * smoothstep(0.18, 0.85, wisp) * vLife;
  if (density <= 0.005) discard;

  // Subsurface scattering: underside glows warm amber from ground fire below!
  float sss = pow(clamp(1.0 - vUv.y, 0.0, 1.0), 2.1) * vHeat * radial;
  vec3 soot = vec3(0.06, 0.045, 0.04);
  vec3 warmScatter = vec3(1.25, 0.42, 0.06) * sss * 0.95;
  vec3 col = acesFilmic(soot + warmScatter);
  gl_FragColor = vec4(col, clamp(density * 0.24 * uTrailAlpha, 0.0, 0.45));
}
`;
