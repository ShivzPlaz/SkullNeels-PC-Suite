/**
 * Pure state, timing, and kinematic helpers for the taskbar Ride Transition HUD.
 * Decoupled from React/Electron so behavior is deterministic and unit-testable.
 */

export const RIDE_STRIP_HEIGHT_PX = 130;
export const RIDE_MIN_DURATION_MS = 1800;
export const RIDE_FADE_OUT_MS = 550;

/**
 * Determines whether the taskbar ride overlay should trigger automatically.
 * Fires when the toggle is ON (default) and either Launchpad Auto-Trigger
 * OR an Active Game Profile is set/detected.
 */
export function shouldTriggerRideTransition({
  rideEnabled = true,
  autoTriggerEnabled = false,
  hasActiveGameProfile = false
} = {}) {
  if (rideEnabled === false) return false;
  return Boolean(autoTriggerEnabled) || Boolean(hasActiveGameProfile);
}

/**
 * Maps game/profile transition events to ride direction mode.
 * 'launch' -> Hellcycle left-to-right; 'exit' -> Phantom Horse right-to-left.
 */
export function resolveRideModeFromTransition(eventType) {
  const key = String(eventType || '').trim().toLowerCase();
  if (key === 'launch' || key === 'game-started' || key === 'engaging' || key === 'game_launch') {
    return 'launch';
  }
  if (key === 'exit' || key === 'game-exited' || key === 'reverting' || key === 'game_exit') {
    return 'exit';
  }
  return null;
}

/**
 * Frame-rate independent exponential smoothing helper for butter-smooth progress gliding.
 */
export function dampRideProgress(current = 0, target = 0, lambda = 6.5, dtSec = 0.016) {
  const c = Math.max(0, Math.min(1, Number(current) || 0));
  const t = Math.max(0, Math.min(1, Number(target) || 0));
  const dt = Math.max(0, Math.min(0.1, Number(dtSec) || 0.016));
  const k = Math.max(0.1, Number(lambda) || 6.5);
  return c + (t - c) * (1 - Math.exp(-k * dt));
}

/**
 * Computes normalized horizontal travel progress (0..1) and trail burn fade (0..1).
 * Coordinates directly with live apply/revert action progress when `targetProgress` is provided:
 * - Launch: 0.0 = left edge (0%), 1.0 = right edge (100%).
 * - Exit:   0.0 = right edge (0%), 1.0 = left edge (100%).
 * While phase === 'active', the rider holds at or below 0.94 until the action finishes.
 * Once phase === 'complete', the rider finishes cleanly to 1.0 (off the far edge) and the
 * trail burns out over RIDE_FADE_OUT_MS.
 */
export function computeRideProgress({
  elapsedMs = 0,
  phase = 'active',
  completeAtMs = null,
  targetProgress = null,
  startProgress = null,
  minDurationMs = RIDE_MIN_DURATION_MS,
  fadeOutMs = RIDE_FADE_OUT_MS
} = {}) {
  const elapsed = Math.max(0, Number(elapsedMs) || 0);
  const minDur = Math.max(1200, Number(minDurationMs) || RIDE_MIN_DURATION_MS);
  const fadeDur = Math.max(200, Number(fadeOutMs) || RIDE_FADE_OUT_MS);
  const hasTarget = Number.isFinite(Number(targetProgress)) && targetProgress !== null;
  const clampedTarget = hasTarget ? Math.max(0, Math.min(1, Number(targetProgress))) : null;

  // Smooth baseline crossing curve when no explicit step progress is available yet
  const raw = Math.min(1, elapsed / minDur);
  const activeHoldProgress = 0.88 * (1 - Math.pow(1 - raw, 1.85));

  if (phase !== 'complete') {
    if (clampedTarget !== null) {
      // Strictly track real apply/revert progress (0% -> 94% cap until completion confirmed)
      return {
        progress: Math.min(0.94, Math.max(0, clampedTarget)),
        trailAlpha: 1,
        done: false
      };
    }
    // Gentle asymptotic drift from 0.88 -> 0.94 if work takes longer than minDurationMs
    const overtime = Math.max(0, elapsed - minDur);
    const creep = 0.06 * (1 - Math.exp(-overtime / 2400));
    return {
      progress: Math.min(0.94, activeHoldProgress + creep),
      trailAlpha: 1,
      done: false
    };
  }

  // Work finished: begin the finish sweep immediately from the rider's current position
  // (never slam on the brakes waiting for an artificial hold), using a tiny 180ms floor
  // only for near-instant transitions. Scale exit duration to remaining distance so the
  // rider neither rockets off the screen nor crawls in slow motion.
  const finishStart = Math.max(
    Math.min(180, minDur * 0.1),
    Number.isFinite(completeAtMs) ? completeAtMs : elapsed
  );
  const startRaw = Math.min(1, finishStart / minDur);
  const baseStartP = 0.88 * (1 - Math.pow(1 - startRaw, 1.85));
  const hasStartP = startProgress !== null && Number.isFinite(Number(startProgress));
  const isNearInstantComplete = finishStart <= minDur * 0.25;
  const startP = hasStartP
    ? Math.max(0, Math.min(0.96, Number(startProgress)))
    : (clampedTarget !== null
        ? Math.min(0.95, Math.max(0, (clampedTarget >= 0.99 && isNearInstantComplete) ? baseStartP : (clampedTarget >= 0.99 ? Math.max(baseStartP, 0.94) : clampedTarget)))
        : baseStartP);
  const remainingDist = Math.max(0.06, 1 - startP);
  const exitDuration = Math.max(480, Math.min(1300, remainingDist * 2600));
  const sinceFinish = Math.max(0, elapsed - finishStart);
  const exitT = Math.min(1, sinceFinish / exitDuration);

  const easedExit = 1 - Math.pow(1 - exitT, 2.0);
  const progress = startP + (1 - startP) * easedExit;

  if (exitT < 1) {
    return { progress, trailAlpha: 1, done: false };
  }

  const fadeElapsed = sinceFinish - exitDuration;
  const trailAlpha = Math.max(0, 1 - fadeElapsed / fadeDur);
  return {
    progress: 1,
    trailAlpha,
    done: fadeElapsed >= fadeDur
  };
}

/**
 * Samples the 3-pose equine gallop cycle (0: midstance, 1: gathered, 2: extended)
 * with realistic vertical body bounce, pitch rock, and hoof-strike trigger beats.
 */
export function sampleGallopPose(elapsedMs = 0, cycleMs = 390) {
  const period = Math.max(220, Number(cycleMs) || 390);
  const cyclePos = ((Number(elapsedMs) || 0) % period) / period; // 0..1
  let poseIndex = 0;
  let yBobPx = 0;
  let pitchRad = 0;

  if (cyclePos < 0.34) {
    // Midstance: weight planted low near ground
    poseIndex = 0;
    const t = cyclePos / 0.34;
    yBobPx = 2.6 - Math.sin(t * Math.PI) * 1.4;
    pitchRad = -0.025 + t * 0.03;
  } else if (cyclePos < 0.67) {
    // Gathered suspension: airborne peak tucked tight
    poseIndex = 1;
    const t = (cyclePos - 0.34) / 0.33;
    yBobPx = -5.4 * Math.sin(t * Math.PI * 0.88 + 0.18);
    pitchRad = -0.045 * Math.cos(t * Math.PI);
  } else {
    // Full extension push-off: long horizontal reach
    poseIndex = 2;
    const t = (cyclePos - 0.67) / 0.33;
    yBobPx = -1.8 + t * 3.8;
    pitchRad = 0.035 - t * 0.04;
  }

  const strideIndex = Math.floor((Number(elapsedMs) || 0) / (period / 2));
  return { poseIndex, yBobPx, pitchRad, strideIndex };
}

/**
 * Computes physically proportional wheel rotation angle (radians) from horizontal travel.
 */
export function computeWheelAngle(distancePx = 0, wheelRadiusPx = 19) {
  const r = Math.max(6, Number(wheelRadiusPx) || 19);
  return (Number(distancePx) || 0) / r;
}

/**
 * Pure bounding-box layout helper for Electron's taskbar-aligned overlay window.
 * Keeps the 130px strip strictly flush above the OS taskbar inside the workArea.
 */
export function computeTaskbarOverlayBounds(workArea, heightPx = RIDE_STRIP_HEIGHT_PX) {
  const wa = workArea && typeof workArea === 'object'
    ? workArea
    : { x: 0, y: 0, width: 1280, height: 720 };
  const h = Math.max(80, Math.min(260, Math.round(Number(heightPx) || RIDE_STRIP_HEIGHT_PX)));
  const x = Math.round(Number(wa.x) || 0);
  const w = Math.max(320, Math.round(Number(wa.width) || 1280));
  const waTop = Math.round(Number(wa.y) || 0);
  const waH = Math.max(h, Math.round(Number(wa.height) || 720));
  return {
    x,
    y: waTop + waH - h,
    width: w,
    height: h
  };
}

/**
 * Evaluates one leg's 3-joint articulated swing (hip/shoulder, knee/hock, fetlock)
 * across a normalized gallop cycle phase (0..1).
 * Positive angles swing leg forward (-X facing left), negative swing back (+X).
 * Returns grounded flag and normalized hoof height above ground (0 = planted, 1 = peak tuck).
 */
function sampleLegAngles(phase01, isFore) {
  const p = ((phase01 % 1) + 1) % 1;
  // Stance phase: 0.00 -> 0.34 (hoof sweeps smoothly backward planted on asphalt)
  // Lift & tuck:  0.34 -> 0.68 (knee bends sharply, hoof sweeps forward high)
  // Reach down:   0.68 -> 1.00 (extends cleanly down to anticipate ground strike)
  let hipAngle = 0;
  let kneeAngle = 0;
  let fetlockAngle = 0;
  let grounded = false;
  let hoofHeight = 0;

  if (p < 0.34) {
    const t = p / 0.34;
    grounded = true;
    hoofHeight = 0;
    if (isFore) {
      hipAngle = 0.62 - t * 1.18;
      kneeAngle = -0.06 - Math.sin(t * Math.PI) * 0.14;
      fetlockAngle = 0.18 - t * 0.32;
    } else {
      hipAngle = 0.54 - t * 1.24;
      kneeAngle = 0.24 - t * 0.38;
      fetlockAngle = -0.14 + t * 0.26;
    }
  } else if (p < 0.68) {
    const t = (p - 0.34) / 0.34;
    const tuck = Math.sin(t * Math.PI);
    grounded = false;
    hoofHeight = tuck;
    if (isFore) {
      hipAngle = -0.56 + t * 0.94;
      kneeAngle = -0.18 - tuck * 1.28;
      fetlockAngle = -0.14 - tuck * 0.42;
    } else {
      hipAngle = -0.70 + t * 1.06;
      kneeAngle = -0.12 + tuck * 1.18;
      fetlockAngle = 0.12 + tuck * 0.44;
    }
  } else {
    const t = (p - 0.68) / 0.32;
    const ease = t * t * (3 - 2 * t);
    grounded = t > 0.94;
    hoofHeight = Math.max(0, (1 - ease) * 0.62);
    if (isFore) {
      hipAngle = 0.38 + ease * 0.24;
      kneeAngle = -0.18 * (1 - ease) - 0.06 * ease;
      fetlockAngle = -0.08 * (1 - ease) + 0.18 * ease;
    } else {
      hipAngle = 0.36 + ease * 0.18;
      kneeAngle = 0.08 + ease * 0.16;
      fetlockAngle = 0.06 - ease * 0.20;
    }
  }

  return { hipAngle, kneeAngle, fetlockAngle, grounded, hoofHeight };
}

/**
 * Continuous 4-beat equine rotary gallop kinematics for the articulated 3D phantom horse.
 * Phase order mirrors real film footage: left hind -> right hind -> left fore -> right fore.
 */
export function sampleArticulatedHorseRig(cyclePhase01 = 0) {
  const p = ((Number(cyclePhase01) || 0) % 1 + 1) % 1;
  const tau = p * Math.PI * 2;

  // Suspension arc: airborne peak when gathered tight (~0.48), low drive on hind/fore impact
  const bodyY = Math.sin(tau - 0.55) * 0.085 + Math.cos(tau * 2 - 0.3) * 0.028;
  // Pitch rocks nose-down on fore landing, nose-up on hind drive
  const bodyPitch = Math.sin(tau + 0.95) * 0.115;
  // Spine arches upward when tucked, flattens/extends on stretched leap
  const spineArch = Math.sin(tau + 0.35) * 0.14;
  // Counter-balanced neck drive & noble head bob
  const neckPitch = -0.22 + Math.sin(tau + 0.15) * 0.16;
  const headPitch = 0.18 - Math.sin(tau + 0.45) * 0.13;
  // Flaming rider leans aggressively into the gallop with cloak trailing
  const riderLean = 0.24 + Math.sin(tau - 0.25) * 0.065;
  const cloakWave = Math.sin(tau * 1.0 - 0.8) * 0.18 + Math.sin(tau * 2.0 + 0.4) * 0.08;

  // Asymmetric 4-beat gallop phase offsets (realistic horse footfall timing)
  const legs = {
    hindR: sampleLegAngles(p + 0.00, false),
    hindL: sampleLegAngles(p + 0.14, false),
    foreR: sampleLegAngles(p + 0.46, true),
    foreL: sampleLegAngles(p + 0.62, true)
  };

  // Normalized airborne elevation (0 = firmly grounded, 1 = full suspension leap)
  const avgHeight = (legs.hindR.hoofHeight + legs.hindL.hoofHeight + legs.foreR.hoofHeight + legs.foreL.hoofHeight) * 0.25;
  const airborneNorm = Math.max(0, Math.min(1, avgHeight * 1.45));

  return {
    phase01: p,
    bodyY,
    bodyPitch,
    spineArch,
    neckPitch,
    headPitch,
    riderLean,
    cloakWave,
    airborneNorm,
    legs
  };
}

/**
 * Pure downward touchdown detector for hoof-strike crater emission.
 * Returns array of leg keys that crossed from airborne (false) to planted (true).
 */
export function detectHoofStrikes(prevGrounded = {}, nextLegs = {}) {
  const strikes = [];
  const keys = ['hindR', 'hindL', 'foreR', 'foreL'];
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const nowGrounded = Boolean(nextLegs[k]?.grounded);
    if (nowGrounded && !prevGrounded[k]) {
      strikes.push(k);
    }
  }
  return strikes;
}

/**
 * Monotonic run-token cancellation guard.
 * Returns true strictly when an incoming progress/complete event belongs to the active ride.
 */
export function shouldAcceptRideUpdate(activeRunId, incomingRunId) {
  if (incomingRunId === undefined || incomingRunId === null) return true;
  if (!Number.isFinite(Number(activeRunId)) || Number(activeRunId) <= 0) return false;
  return Number(incomingRunId) === Number(activeRunId);
}

/**
 * Automatic 3-tier GPU-to-Canvas2D performance governor.
 * Protects FPS when a launching game spikes shader compilation or VRAM bandwidth:
 * - 'full'     : Full WebGL2 PBR + Voronoi magma + instanced embers
 * - 'lean'     : Lean WebGL2 (reduced march steps & particle budget) when EMA > 22ms
 * - 'canvas2d' : Zero-GPU-contention Canvas2D fallback on software WebGL, context loss,
 *                or sustained frame times > 38ms.
 */
export function createRidePerfGovernor({
  isSoftwareGl = false,
  warmupFrames = 6,
  leanThresholdMs = 22,
  fallbackThresholdMs = 38,
  fallbackConsecutive = 12
} = {}) {
  let tier = isSoftwareGl ? 'canvas2d' : 'full';
  let frameCount = 0;
  let emaMs = 16.6;
  let slowStreak = 0;
  let contextLost = false;

  const sampleFrameMs = (dtMs) => {
    const dt = Math.max(1, Math.min(250, Number(dtMs) || 16.6));
    if (isSoftwareGl || contextLost) {
      tier = 'canvas2d';
      return tier;
    }
    frameCount += 1;
    // Skip warm-up frames so initial WebGL shader compilation never triggers a false downgrade
    if (frameCount <= warmupFrames) {
      return tier;
    }
    emaMs = emaMs * 0.82 + dt * 0.18;
    if (emaMs >= fallbackThresholdMs) {
      slowStreak += 1;
      if (slowStreak >= fallbackConsecutive) {
        tier = 'canvas2d';
      } else if (tier === 'full') {
        tier = 'lean';
      }
    } else if (emaMs >= leanThresholdMs) {
      slowStreak = Math.max(0, slowStreak - 1);
      if (tier === 'full') tier = 'lean';
    } else {
      slowStreak = 0;
    }
    return tier;
  };

  const markContextLost = () => {
    contextLost = true;
    tier = 'canvas2d';
    return tier;
  };

  const getTier = () => tier;
  const getEmaMs = () => emaMs;

  return { sampleFrameMs, markContextLost, getTier, getEmaMs };
}
