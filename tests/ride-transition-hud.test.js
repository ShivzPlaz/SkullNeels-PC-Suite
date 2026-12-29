'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const readText = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

async function loadStateHelper() {
  return import(pathToFileURL(path.join(ROOT, 'src/utils/rideTransitionState.mjs')).href);
}

test('Ride Transition State: trigger rules honor toggle and OR condition (autoTrigger || activeProfile)', async () => {
  const { shouldTriggerRideTransition, resolveRideModeFromTransition } = await loadStateHelper();

  assert.equal(shouldTriggerRideTransition({ rideEnabled: false, autoTriggerEnabled: true, hasActiveGameProfile: true }), false);
  assert.equal(shouldTriggerRideTransition({ rideEnabled: true, autoTriggerEnabled: false, hasActiveGameProfile: false }), false);
  assert.equal(shouldTriggerRideTransition({ rideEnabled: true, autoTriggerEnabled: true, hasActiveGameProfile: false }), true);
  assert.equal(shouldTriggerRideTransition({ rideEnabled: true, autoTriggerEnabled: false, hasActiveGameProfile: true }), true);
  assert.equal(shouldTriggerRideTransition({ rideEnabled: true, autoTriggerEnabled: true, hasActiveGameProfile: true }), true);

  assert.equal(resolveRideModeFromTransition('game-started'), 'launch');
  assert.equal(resolveRideModeFromTransition('launch'), 'launch');
  assert.equal(resolveRideModeFromTransition('game-exited'), 'exit');
  assert.equal(resolveRideModeFromTransition('exit'), 'exit');
  assert.equal(resolveRideModeFromTransition('unknown'), null);
});

test('Ride Transition State: progress holds while active, completes cleanly after min duration, and fades out', async () => {
  const { computeRideProgress, sampleGallopPose, computeWheelAngle, computeTaskbarOverlayBounds } = await loadStateHelper();

  const start = computeRideProgress({ elapsedMs: 0, phase: 'active' });
  assert.equal(start.progress, 0);
  assert.equal(start.done, false);

  const midHold = computeRideProgress({ elapsedMs: 5000, phase: 'active', minDurationMs: 2600 });
  assert.ok(midHold.progress >= 0.88 && midHold.progress <= 0.94, `Expected hold near edge, got ${midHold.progress}`);
  assert.equal(midHold.done, false);

  const finishDone = computeRideProgress({ elapsedMs: 5000, phase: 'complete', completeAtMs: 2600, minDurationMs: 2600, fadeOutMs: 550 });
  assert.equal(finishDone.progress, 1);
  assert.equal(finishDone.trailAlpha, 0);
  assert.equal(finishDone.done, true);

  const posesSeen = new Set();
  for (let ms = 0; ms < 420; ms += 35) {
    posesSeen.add(sampleGallopPose(ms, 380).poseIndex);
  }
  assert.deepEqual([...posesSeen].sort(), [0, 1, 2], 'Gallop cycle must visit all 3 poses');

  assert.ok(computeWheelAngle(38, 19) === 2, 'Wheel rotation angle must match distance/radius');

  const bounds = computeTaskbarOverlayBounds({ x: 0, y: 0, width: 1920, height: 1032 }, 130);
  assert.deepEqual(bounds, { x: 0, y: 902, width: 1920, height: 130 });
});

test('Ride Transition Security & Wiring: anti-cheat click-through invariants, clean 4-sprite assets, and UI controls', () => {
  const rideCtrl = readText('electron/ride-overlay.js');
  assert.match(rideCtrl, /sandbox:\s*true/);
  assert.match(rideCtrl, /contextIsolation:\s*true/);
  assert.match(rideCtrl, /nodeIntegration:\s*false/);
  assert.match(rideCtrl, /focusable:\s*false/);
  assert.match(rideCtrl, /setIgnoreMouseEvents\(true\)/);
  assert.doesNotMatch(rideCtrl, /forward:\s*true/, 'Must never pass { forward: true } to setIgnoreMouseEvents');

  const validator = readText('electron/ipc-validator.js');
  assert.match(validator, /patch\.rideTransitionEnabled/);
  assert.match(validator, /'ride:preview'/);
  assert.match(validator, /'ride:finished'/);

  const launchpad = readText('electron/engines/pregame-launchpad.js');
  assert.match(launchpad, /rideTransitionEnabled:\s*true/);

  const overlay = readText('src/components/gaming/RiderTaskbarOverlay.jsx');
  assert.match(overlay, /slade_ref_hellcycle_ltr/);
  assert.match(overlay, /slade_horse_pose_midstance/);
  assert.match(overlay, /slade_horse_pose_gathered/);
  assert.match(overlay, /slade_horse_pose_extended/);
  assert.match(overlay, /pointer-events-none/);
  assert.doesNotMatch(overlay, /new Audio|audioCtx|AudioContext/i, 'Overlay must remain strictly visual and silent');
  assert.match(overlay, /drawSingleFireTrack/);
  assert.match(overlay, /drawHorseshoePrint/);

  const panel = readText('src/components/gaming/PreGameLaunchpadPanel.jsx');
  assert.match(panel, /data-testid="ride-transition-toggle"/);
  assert.match(panel, /data-testid="ride-preview-launch-btn"/);
  assert.match(panel, /data-testid="ride-preview-exit-btn"/);

  const mainJsx = readText('src/main.jsx');
  assert.match(mainJsx, /rideOverlay/);
  assert.match(mainJsx, /RideTransitionHost standalone/);

  const preload = readText('electron/preload.js');
  assert.match(preload, /previewRideTransition/);
  assert.match(preload, /onRideTransition/);
});

test('Ride Transition Coordination: tracks live 0%->100% apply/revert progress smoothly and enables PBR/ray-marched VFX', async () => {
  const { computeRideProgress, dampRideProgress } = await loadStateHelper();

  const p0 = computeRideProgress({ elapsedMs: 100, phase: 'active', targetProgress: 0 });
  assert.equal(p0.progress, 0);
  assert.equal(p0.done, false);

  const pMid = computeRideProgress({ elapsedMs: 1500, phase: 'active', targetProgress: 0.46 });
  assert.equal(pMid.progress, 0.46);
  assert.equal(pMid.done, false);

  const pHold = computeRideProgress({ elapsedMs: 9000, phase: 'active', targetProgress: 0.99 });
  assert.ok(pHold.progress <= 0.94, `Active phase must hold <= 0.94 until complete, got ${pHold.progress}`);
  assert.equal(pHold.done, false);

  const pDone = computeRideProgress({ elapsedMs: 5000, phase: 'complete', completeAtMs: 2600, targetProgress: 1 });
  assert.equal(pDone.progress, 1);
  assert.equal(pDone.done, true);

  // Fast completion finishes smoothly without stalling until 72% of minDurationMs
  const fastStart = computeRideProgress({ elapsedMs: 600, phase: 'complete', completeAtMs: 600, targetProgress: 0.5 });
  const fastMid = computeRideProgress({ elapsedMs: 950, phase: 'complete', completeAtMs: 600, targetProgress: 0.5 });
  const fastEnd = computeRideProgress({ elapsedMs: 2400, phase: 'complete', completeAtMs: 600, targetProgress: 1 });
  assert.ok(fastMid.progress > fastStart.progress, `Expected forward progress on fast finish (${fastStart.progress} -> ${fastMid.progress})`);
  assert.equal(fastEnd.progress, 1);
  assert.equal(fastEnd.done, true);

  // Slow completion (e.g. 6s revert) still exits smoothly and never gets stuck
  const slowHold = computeRideProgress({ elapsedMs: 6000, phase: 'active', targetProgress: 0.85 });
  const slowMid = computeRideProgress({ elapsedMs: 6240, phase: 'complete', completeAtMs: 6000, targetProgress: 0.85 });
  const slowEnd = computeRideProgress({ elapsedMs: 7200, phase: 'complete', completeAtMs: 6000, targetProgress: 1 });
  assert.equal(slowHold.progress, 0.85);
  assert.ok(slowMid.progress > 0.85 && slowMid.progress < 1, `Expected smooth mid-exit sweep, got ${slowMid.progress}`);
  assert.equal(slowEnd.progress, 1);
  assert.equal(slowEnd.done, true);

  // Near-instant completion (action finishes while sprites load) does NOT teleport to 94% on Frame 0
  const instantStart = computeRideProgress({ elapsedMs: 0, phase: 'complete', completeAtMs: 0, targetProgress: 1 });
  assert.ok(instantStart.progress < 0.25, `Expected near-0 start on instant complete, got ${instantStart.progress}`);
  assert.equal(instantStart.done, false);

  // Full 60fps frame-by-frame simulation across instant/fast/slow completes: strictly monotonic, bounded [0,1], always reaches done
  for (const completeAtMs of [0, 50, 600, 1800, 6000]) {
    let prevP = 0;
    let capturedStartP = null;
    let finished = false;
    for (let t = 0; t <= completeAtMs + 4000; t += 16) {
      const isComplete = t >= completeAtMs;
      if (isComplete && capturedStartP === null) capturedStartP = prevP;
      const st = computeRideProgress({
        elapsedMs: t,
        phase: isComplete ? 'complete' : 'active',
        completeAtMs: isComplete ? completeAtMs : null,
        targetProgress: isComplete ? 1 : Math.min(0.92, (t / Math.max(1, completeAtMs)) * 0.92),
        startProgress: isComplete ? capturedStartP : null
      });
      assert.ok(Number.isFinite(st.progress) && st.progress >= 0 && st.progress <= 1, `Out-of-bounds progress ${st.progress} at t=${t}`);
      assert.ok(st.progress + 1e-6 >= prevP, `Non-monotonic progress ${prevP} -> ${st.progress} at t=${t} (completeAt=${completeAtMs})`);
      prevP = st.progress;
      if (st.done) {
        finished = true;
        break;
      }
    }
    assert.equal(finished, true, `Ride never finished for completeAtMs=${completeAtMs}`);
  }

  const d1 = dampRideProgress(0, 1, 6.5, 0.016);
  assert.ok(d1 > 0 && d1 < 0.25, `Damped step should move smoothly toward target, got ${d1}`);

  const rideCtrl = readText('electron/ride-overlay.js');
  assert.match(rideCtrl, /updateProgress/);

  const launchpad = readText('electron/engines/pregame-launchpad.js');
  assert.match(launchpad, /phase:\s*'reverting'/);
  assert.match(launchpad, /revertPercent/);

  const routes = readText('electron/ipc-extended-routes.js');
  assert.match(routes, /reportRideTaskProgress\('launch', 'launchpad'/);
  assert.match(routes, /reportRideTaskProgress\('exit', 'launchpad'/);

  const shaders = readText('src/components/gaming/rideVfxShaders.js');
  assert.match(shaders, /acesFilmic/);
  assert.match(shaders, /distributionGGX/);
  assert.match(shaders, /heatCaustics/);
  assert.match(shaders, /fresnelSchlick/);
  assert.match(shaders, /curlFlow/);
  assert.match(shaders, /INSTANCED_EMBER_FRAG/);
  assert.match(shaders, /INSTANCED_SMOKE_FRAG/);

  const engine = readText('src/components/gaming/rideVfxEngine.js');
  assert.match(engine, /InstancedMesh/);
  assert.match(engine, /buildNormalTextureFromCutout/);
  assert.match(engine, /detectSoftwareWebGL/);
});

test('Articulated 3D Phantom Horse & Test Lab: 4-beat gallop kinematics, hoof-strike triggers, Voronoi cracks, and Lab controls', async () => {
  const { sampleArticulatedHorseRig, detectHoofStrikes } = await loadStateHelper();

  const legKeys = ['hindR', 'hindL', 'foreR', 'foreL'];
  const angleRanges = Object.fromEntries(legKeys.map((k) => [k, { min: Infinity, max: -Infinity }]));
  let minAir = Infinity;
  let maxAir = -Infinity;
  const grounded = { hindR: false, hindL: false, foreR: false, foreL: false };
  const strikeCounts = { hindR: 0, hindL: 0, foreR: 0, foreL: 0 };

  for (let step = 0; step < 64; step++) {
    const phase = step / 64;
    const pose = sampleArticulatedHorseRig(phase);
    minAir = Math.min(minAir, pose.airborneNorm);
    maxAir = Math.max(maxAir, pose.airborneNorm);
    for (const k of legKeys) {
      const a = pose.legs[k].hipAngle;
      angleRanges[k].min = Math.min(angleRanges[k].min, a);
      angleRanges[k].max = Math.max(angleRanges[k].max, a);
    }
    const strikes = detectHoofStrikes(grounded, pose.legs);
    for (const s of strikes) strikeCounts[s] += 1;
  }

  assert.ok(maxAir - minAir > 0.3, `Expected visible airborne suspension oscillation, got [${minAir}, ${maxAir}]`);
  for (const k of legKeys) {
    assert.ok(angleRanges[k].max - angleRanges[k].min > 0.5, `Leg ${k} must articulate widely across gallop cycle`);
    assert.ok(strikeCounts[k] >= 1, `Leg ${k} must trigger at least one ground hoof strike per cycle`);
  }

  const rig = readText('src/components/gaming/phantomHorseRig.js');
  assert.match(rig, /createPhantomHorseRig/);
  assert.match(rig, /FLAME_RIBBON_FRAG/);
  assert.match(rig, /projectHoovesToPx/);

  const shaders = readText('src/components/gaming/rideVfxShaders.js');
  assert.match(shaders, /voronoiCracks/);
  assert.match(shaders, /uSkipSprite/);
  assert.match(shaders, /uScrollX/);

  const engine = readText('src/components/gaming/rideVfxEngine.js');
  assert.match(engine, /RoomEnvironment/);
  assert.match(engine, /createPhantomHorseRig/);
  assert.match(engine, /updateHorsePose/);

  const lab = readText('src/components/gaming/RideAnimationLabModal.jsx');
  assert.match(lab, /data-testid="ride-lab-scrubber"/);
  assert.match(lab, /data-testid="ride-lab-treadmill-toggle"/);
  assert.match(lab, /data-testid="ride-lab-sim-launch"/);
  assert.match(lab, /data-testid="ride-lab-sim-revert"/);
  assert.match(lab, /data-testid=\{`ride-lab-bg-\$\{b\.id\}`\}/);
  assert.match(lab, /id:\s*'dark'/);
  assert.match(lab, /id:\s*'light'/);

  const panel = readText('src/components/gaming/PreGameLaunchpadPanel.jsx');
  assert.match(panel, /data-testid="ride-open-lab-btn"/);
  assert.match(panel, /RideAnimationLabModal/);
});

test('Ride Performance Governor, Cancellation Token & Unified Magma Trail Contracts', async () => {
  const {
    RIDE_MIN_DURATION_MS,
    shouldAcceptRideUpdate,
    createRidePerfGovernor
  } = await loadStateHelper();

  assert.equal(RIDE_MIN_DURATION_MS, 1800, 'Minimum ride duration must be 1800ms for snappy transitions');

  // Monotonic runId token checks
  assert.equal(shouldAcceptRideUpdate(3, null), true);
  assert.equal(shouldAcceptRideUpdate(3, undefined), true);
  assert.equal(shouldAcceptRideUpdate(3, 3), true);
  assert.equal(shouldAcceptRideUpdate(3, 2), false, 'Stale runId must be rejected');
  assert.equal(shouldAcceptRideUpdate(0, 1), false, 'No active run must reject explicit runId');

  // Software WebGL defaults straight to canvas2d
  const swGov = createRidePerfGovernor({ isSoftwareGl: true });
  assert.equal(swGov.getTier(), 'canvas2d');

  // Hardware WebGL skips warm-up frames, then steps full -> lean -> canvas2d
  const hwGov = createRidePerfGovernor({
    isSoftwareGl: false,
    warmupFrames: 3,
    leanThresholdMs: 22,
    fallbackThresholdMs: 38,
    fallbackConsecutive: 4
  });
  assert.equal(hwGov.getTier(), 'full');
  for (let i = 0; i < 3; i++) assert.equal(hwGov.sampleFrameMs(60), 'full', 'Warm-up frames must not downgrade');
  for (let i = 0; i < 4; i++) hwGov.sampleFrameMs(28);
  assert.equal(hwGov.getTier(), 'lean', 'Sustained EMA > 22ms must step down to lean tier');
  for (let i = 0; i < 18; i++) hwGov.sampleFrameMs(46);
  assert.equal(hwGov.getTier(), 'canvas2d', 'Sustained EMA > 38ms must fall back to canvas2d');

  // Immediate fallback on WebGL context loss
  const ctxGov = createRidePerfGovernor({ isSoftwareGl: false });
  assert.equal(ctxGov.getTier(), 'full');
  assert.equal(ctxGov.markContextLost(), 'canvas2d');
  assert.equal(ctxGov.sampleFrameMs(16), 'canvas2d');

  // Wiring contracts across Electron & Renderer
  const rideCtrl = readText('electron/ride-overlay.js');
  assert.match(rideCtrl, /let activeRunId = 0/);
  assert.match(rideCtrl, /cancel/);
  assert.match(rideCtrl, /getActiveRunId/);

  const routes = readText('electron/ipc-extended-routes.js');
  assert.match(routes, /activeRideRunId/);
  assert.match(routes, /switchedProfile/);

  const shaders = readText('src/components/gaming/rideVfxShaders.js');
  assert.match(shaders, /uniform float uQualityLean;/);
  assert.match(shaders, /fissurePool/);

  const engine = readText('src/components/gaming/rideVfxEngine.js');
  assert.match(engine, /webglcontextlost/);
  assert.match(engine, /webglcontextrestored/);
  assert.match(engine, /uQualityLean/);

  const overlay = readText('src/components/gaming/RiderTaskbarOverlay.jsx');
  assert.match(overlay, /createRidePerfGovernor/);
  assert.match(overlay, /data-ride-tier/);
  assert.match(overlay, /switchToCanvas2DFallback/);
});

test('Ride Overlay Load Target & Pending Pull Handshake: never passes file:// URI to loadFile() and prevents did-finish-load race', () => {
  const { resolveOverlayLoadTarget } = require('../electron/ride-overlay.js');
  const fallback = 'C:\\Program Files\\SkullNeel\'s PC Suite\\resources\\app.asar\\dist\\index.html';

  // Packaged Windows file:// URI with spaces/apostrophe must use loadFile() with real filesystem path
  const fromFileUrl = resolveOverlayLoadTarget(
    'file:///C:/Program%20Files/SkullNeel\'s%20PC%20Suite/resources/app.asar/dist/index.html',
    fallback
  );
  assert.deepEqual(fromFileUrl, { kind: 'file', value: fallback, query: { rideOverlay: '1' } });

  // Empty URL falls back to real filesystem path via loadFile()
  const fromEmpty = resolveOverlayLoadTarget('', fallback);
  assert.deepEqual(fromEmpty, { kind: 'file', value: fallback, query: { rideOverlay: '1' } });

  // Vite dev server http(s) URL uses loadURL() with rideOverlay=1 query param
  const fromDev = resolveOverlayLoadTarget('http://localhost:5173', fallback);
  assert.equal(fromDev.kind, 'url');
  assert.match(fromDev.value, /^http:\/\/localhost:5173\/\?rideOverlay=1$/);

  const fromDevWithQuery = resolveOverlayLoadTarget('http://localhost:5173/?tab=gaming', fallback);
  assert.equal(fromDevWithQuery.kind, 'url');
  assert.equal(fromDevWithQuery.value, 'http://localhost:5173/?tab=gaming&rideOverlay=1');

  // Direct local filesystem path stays loadFile()
  const fromPath = resolveOverlayLoadTarget('D:\\app\\dist\\index.html', fallback);
  assert.deepEqual(fromPath, { kind: 'file', value: 'D:\\app\\dist\\index.html', query: { rideOverlay: '1' } });

  // Pull handshake wiring prevents missed initial gaming:rideTransition payload
  assert.match(readText('electron/ride-overlay.js'), /getPending/);
  assert.match(readText('electron/ipc-extended-routes.js'), /'ride:getPending'/);
  assert.match(readText('electron/ipc-validator.js'), /'ride:getPending'/);
  assert.match(readText('electron/preload.js'), /getPendingRideTransition/);
  assert.match(readText('src/components/gaming/RideTransitionHost.jsx'), /getPendingRideTransition/);
});

test('Ride Sync Coordinator & HUD Tune Refresh: gates completion on all active tasks and refreshes HUD immediately', () => {
  const { createRideSyncCoordinator } = require('../electron/ride-overlay.js');
  const coord = createRideSyncCoordinator();

  // Parallel profile + launchpad launch: must NOT complete until BOTH finish
  coord.begin('launch', ['profile', 'launchpad'], 10);
  const p1 = coord.reportProgress('launch', 'profile', 0.5, 10);
  assert.equal(p1, 0.25);
  const p2 = coord.reportProgress('launch', 'launchpad', 0.8, 10);
  assert.equal(p2, 0.65);

  // Stale runId is ignored
  assert.equal(coord.reportProgress('launch', 'profile', 0.9, 9), null);
  assert.deepEqual(coord.finishTask('launch', 'profile', 9), { matched: false, allDone: false, progress: null });

  // Finishing launchpad alone keeps ride active until profile completes
  const lpDone = coord.finishTask('launch', 'launchpad', 10);
  assert.equal(lpDone.matched, true);
  assert.equal(lpDone.allDone, false);
  assert.ok(lpDone.progress >= 0.7 && lpDone.progress <= 0.95);

  // Finishing profile completes the entire ride
  const profDone = coord.finishTask('launch', 'profile', 10);
  assert.deepEqual(profDone, { matched: true, allDone: true, progress: 1 });

  // Profile-only exit completes immediately when profile finishes
  coord.begin('exit', ['profile'], 11);
  assert.equal(coord.reportProgress('exit', 'profile', 0.6, 11), 0.6);
  assert.deepEqual(coord.finishTask('exit', 'profile', 11), { matched: true, allDone: true, progress: 1 });

  // Wiring checks across main.js & ipc-extended-routes.js
  const mainJs = readText('electron/main.js');
  assert.match(mainJs, /pendingForce/);
  assert.match(mainJs, /overlay\.isOverlayVisible\?\.\(\)/, 'Must use real overlay.isOverlayVisible() API');
  assert.match(mainJs, /refreshSystemTuneState:\s*\(force = true\)\s*=>\s*refreshSystemTuneStateAsync\(force\)/);
  assert.match(mainJs, /overlay\.updateOverlayStats\(enrichStatsForOverlay\(hw\)\)/);
  assert.match(mainJs, /tuneTransitionPhase:\s*activeTuneTransition\.phase/);
  assert.match(mainJs, /tuneTransitionProgress:\s*activeTuneTransition\.progress/);
  assert.match(mainJs, /setTuneTransitionState,/);

  const routes = readText('electron/ipc-extended-routes.js');
  assert.match(routes, /createRideSyncCoordinator/);
  assert.match(routes, /completeRideTask\('launch', 'profile'\)/);
  assert.match(routes, /completeRideTask\('exit', 'profile'\)/);
  assert.match(routes, /syncHudTuneWithTimeout/);
  assert.match(routes, /pushTuneFlow\('launch', 0\.08, false\)/, 'HUD-only launch flow must run even when ride toggle is off');
  assert.match(routes, /pushTuneFlow\('exit', 0\.08, false\)/, 'HUD-only exit flow must run even when ride toggle is off');

  // HUD overlay smooth flow CSS & renderer checks (no layout shifts, respects reduced motion)
  const overlayHtml = readText('electron/overlay.html');
  assert.match(overlayHtml, /id="dSyncBar"/);
  assert.match(overlayHtml, /id="dSyncFill"/);
  assert.match(overlayHtml, /\.det-kv-val\.is-transitioning/);
  assert.match(overlayHtml, /@media \(prefers-reduced-motion: reduce\)/);

  const overlayJs = readText('electron/overlay-renderer.js');
  assert.match(overlayJs, /setTuneValWithFlow/);
  assert.match(overlayJs, /Applying… /);
  assert.match(overlayJs, /Reverting… /);
  assert.match(overlayJs, /scaleX\(/);

  // Regression: triggerRide MUST pass explicit initialProgress (never null) when tasks exist
  // so the bike never sprints to 85% while the HUD displays 8%.
  assert.match(routes, /const initialProgress = hasTasks \? 0\.08/);
  assert.match(routes, /rideOverlay\.trigger\(\{\s*mode,\s*phase,\s*progress:\s*initialProgress,\s*runSeq\s*\}\)/);
  // Regression: enrichStatsForOverlay must NOT spoof profile labels while transitioning
  assert.match(mainJs, /const isTransitioning = activeTuneTransition\.phase !== 'idle';/);
});

test('Ride Progress Lockstep: explicit targetProgress=0.08 holds at 8% regardless of elapsed time (never sprints to 85%)', async () => {
  const { computeRideProgress } = await loadStateHelper();
  for (const elapsedMs of [0, 500, 1800, 5000, 12000]) {
    const st = computeRideProgress({ elapsedMs, phase: 'active', targetProgress: 0.08 });
    assert.equal(st.progress, 0.08, `Expected bike locked at 0.08 (8%) at elapsedMs=${elapsedMs}, got ${st.progress}`);
    assert.equal(st.done, false);
  }

  // Full real-world milestone sequence: 0.08 -> 0.25 -> 0.45 -> 0.85 -> complete (1.0)
  const milestones = [0.08, 0.25, 0.45, 0.85];
  let prevP = 0;
  for (let i = 0; i < milestones.length; i++) {
    const st = computeRideProgress({ elapsedMs: i * 900, phase: 'active', targetProgress: milestones[i] });
    assert.equal(st.progress, milestones[i]);
    assert.ok(st.progress >= prevP);
    assert.equal(st.done, false);
    prevP = st.progress;
  }
  const doneSt = computeRideProgress({ elapsedMs: 6000, phase: 'complete', completeAtMs: 3600, targetProgress: 1, startProgress: 0.85 });
  assert.equal(doneSt.progress, 1);
  assert.equal(doneSt.done, true);

  // Verify delayed getPendingRideTransition cannot regress active progress or reopen a completed run
  const hostSrc = readText('src/components/gaming/RideTransitionHost.jsx');
  assert.match(hostSrc, /if \(sameRun && prev\.phase === 'complete' && phase !== 'complete'\) return;/);
  assert.match(hostSrc, /Math\.max\(prev\.progress, progress\)/);
});

