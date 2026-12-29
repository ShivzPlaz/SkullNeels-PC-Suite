'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

test('ActionStage revamp: registry defines 3-phase playback timing and warm renderer idle disposal constants', async () => {
  const reg = await import(pathToFileURL(path.join(ROOT, 'src', 'utils', 'actionStageRegistry.mjs')).href);
  assert.equal(reg.SETTLE_DURATION_MS, 1200);
  assert.ok(reg.MIN_RUNNING_DISPLAY_MS >= 1800, 'Expected MIN_RUNNING_DISPLAY_MS >= 1800ms');
  assert.ok(reg.COMPLETE_HOLD_MS >= 1200, 'Expected COMPLETE_HOLD_MS >= 1200ms');
  assert.ok(reg.MIN_VISIBLE_DURATION_MS >= 3000, 'Expected MIN_VISIBLE_DURATION_MS >= 3000ms');
  assert.equal(reg.RENDERER_IDLE_DISPOSE_MS, 20000);
});

test('ActionStage revamp: ActionStage3D uses shared warm pool, single 3D animation (no 2D flash), deadbanded ResizeObserver, fast post-FX, and post-rAF onFirstFrame', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'components', 'ActionStage3D.jsx'), 'utf8');
  assert.match(src, /export\s+async\s+function\s+disposeWarmStageRenderer/);
  assert.match(src, /RENDERER_IDLE_DISPOSE_MS/);
  assert.match(src, /onFirstFrameRef\.current\?\.\(\)/);
  assert.match(src, /rect\.height < 60/);
  assert.doesNotMatch(src, /!isFrameReady &&/, 'Must never overlay 2D ActionStageLiteFallback before WebGPU Frame 0');
  assert.match(src, /\bbloom\(/);
  assert.match(src, /\bfxaa\(/);
  assert.doesNotMatch(src, /\bradialBlur\(/);
  assert.doesNotMatch(src, /\bdenoise\(/);
  assert.doesNotMatch(src, /\bsharpen\(/);
  assert.doesNotMatch(src, /\bao\(/);
});

test('ActionStage revamp: ActionStageHost stays collapsed until Frame 0, uses smooth cubic-bezier transition, and GPU scaleX bar', () => {
  const hostSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'ActionStageHost.jsx'), 'utf8');
  assert.match(hostSrc, /isStageRevealed/);
  assert.match(hostSrc, /cubic-bezier\(0\.22,1,0\.36,1\)/);
  assert.match(hostSrc, /<Suspense fallback=\{null\}>/);
  assert.match(hostSrc, /MIN_RUNNING_DISPLAY_MS/);
  assert.match(hostSrc, /COMPLETE_HOLD_MS/);
  assert.match(hostSrc, /EXIT_TRANSITION_MS/);
  assert.match(hostSrc, /pendingCompleteRef/);
  assert.match(hostSrc, /enterCompletePhase/);
  assert.match(hostSrc, /disposeWarmStageRenderer/);
  assert.match(hostSrc, /onFirstFrame=\{handleFirstFrame\}/);
  assert.match(hostSrc, /onDismiss=\{stagePhase === 'settling' \? handleDismiss : null\}/);

  const commonSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'ActionStageCommon.jsx'), 'utf8');
  assert.match(commonSrc, /onDismiss/);
  assert.match(commonSrc, /COMPLETE ×/);
  assert.match(commonSrc, /isSettling \? 100/);
  assert.match(commonSrc, /scaleX\(/);
});
