const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

async function loadSuppressor() {
  const modPath = path.join(__dirname, '..', 'src', 'utils', 'suppressorEngine.mjs');
  return import(pathToFileURL(modPath).href);
}

test('softKneeGainSample stays bit-transparent below -3 dBFS and never clips above -0.5 dBFS even at +18 dB boost', async () => {
  const { softKneeGainSample, TRUE_PEAK_CEILING } = await loadSuppressor();

  // Linear transparency region (0.1 * 2.0 = 0.2 <= 0.7079)
  assert.ok(Math.abs(softKneeGainSample(0.1, 2.0) - 0.2) < 1e-9);
  assert.ok(Math.abs(softKneeGainSample(-0.15, 2.0) - (-0.3)) < 1e-9);

  // Heavy +18 dB (7.94x) boost on loud transient smoothly saturates strictly below -0.5 dBFS
  const boostedPos = softKneeGainSample(0.6, 7.94);
  const boostedNeg = softKneeGainSample(-0.6, 7.94);
  assert.ok(boostedPos > 0.85 && boostedPos <= TRUE_PEAK_CEILING, `Expected smooth ceiling saturation, got ${boostedPos}`);
  assert.ok(boostedNeg < -0.85 && boostedNeg >= -TRUE_PEAK_CEILING);
  assert.ok(Number.isFinite(boostedPos) && Number.isFinite(boostedNeg));
});

test('computeAdaptiveSuppressionMix preserves vocal timbre during speech while keeping full cut in silence', async () => {
  const { computeAdaptiveSuppressionMix } = await loadSuppressor();

  const silentMix = computeAdaptiveSuppressionMix(0.9, 0.05, 0.8);
  const speechMix = computeAdaptiveSuppressionMix(0.9, 0.9, 0.8);

  assert.ok(Math.abs(silentMix - 0.9) < 1e-6, 'Silence must keep full suppression depth');
  assert.ok(speechMix < silentMix && speechMix >= 0.5, `Speech should relax mix gently to protect natural tone (${speechMix})`);
});

test('computeToneSignatureScore rewards faithful low-band chest warmth preservation', async () => {
  const { computeToneSignatureScore } = await loadSuppressor();

  const faithful = computeToneSignatureScore({ dryLowRms: 0.04, wetLowRms: 0.039, dryRms: 0.1, wetRms: 0.1 });
  const thinned = computeToneSignatureScore({ dryLowRms: 0.05, wetLowRms: 0.008, dryRms: 0.1, wetRms: 0.08 });
  assert.ok(faithful >= 95, `Faithful tone match expected >= 95, got ${faithful}`);
  assert.ok(thinned < faithful, 'Stripped low-band warmth must score lower than faithful signal');
});

test('evaluateRingBufferHealth and buildSuppressorFallbackChain report accurate grades and priority order', async () => {
  const { evaluateRingBufferHealth, buildSuppressorFallbackChain } = await loadSuppressor();

  const ok = evaluateRingBufferHealth({
    processUsAvg: 180,
    processUsPeak: 900,
    budgetPct: 6.8,
    queueDelayMs: 19.5,
    targetDelayMs: 20,
    underruns: 0,
    overruns: 0
  });
  assert.equal(ok.grade, 'optimal');
  assert.equal(ok.glitches, 0);
  assert.ok(ok.headroomPct > 90);

  const warn = evaluateRingBufferHealth({
    processUsAvg: 500,
    processUsPeak: 2200,
    budgetPct: 18.7,
    queueDelayMs: 22,
    targetDelayMs: 20,
    underruns: 1,
    overruns: 0
  });
  assert.equal(warn.grade, 'warn');

  const crit = evaluateRingBufferHealth({
    processUsAvg: 1900,
    processUsPeak: 5000,
    budgetPct: 71.2,
    queueDelayMs: 38,
    targetDelayMs: 20,
    underruns: 3,
    overruns: 2
  });
  assert.equal(crit.grade, 'critical');

  const chain = buildSuppressorFallbackChain({
    computeBackend: 'cuda_tensor',
    gpuOffloadActive: true,
    isDiscreteGpu: true,
    hasTensorCoreGpu: true,
    hasAmdRx: false,
    hasIntelGpu: false
  });
  assert.deepEqual(chain.map((c) => c.id), ['cuda_tensor', 'amd_compute', 'intel_gpu', 'directml_vulkan']);
  assert.equal(chain[0].status, 'active');
  assert.equal(chain[3].status, 'standby');
});

test('RNNoise worklet runs tone-preserving +12 dB soft-knee gain with 0 glitches, valid toneMatchPct, and peak <= -0.5 dBFS', () => {
  const root = path.join(__dirname, '..');
  const workletSrc = fs.readFileSync(path.join(root, 'public', 'rnnoise-worklet.js'), 'utf8');
  const wasmBytes = fs.readFileSync(path.join(root, 'public', 'rnnoise.wasm'));

  let Registered = null;
  const statsLog = [];
  const sandbox = {
    Float32Array,
    Uint8Array,
    WebAssembly,
    Math,
    Number,
    Array,
    Object,
    currentTime: 0,
    sampleRate: 48000,
    performance: { now: () => Number(process.hrtime.bigint()) / 1e6 },
    AudioWorkletProcessor: class {
      constructor() {
        this.port = {
          postMessage(m) {
            if (m?.type === 'stats') statsLog.push(m);
          },
          onmessage: null
        };
      }
    },
    registerProcessor: (_name, Cls) => { Registered = Cls; }
  };

  vm.runInNewContext(workletSrc, sandbox);
  const proc = new Registered({
    processorOptions: {
      enabled: true,
      strength: 0.9,
      toneGuardOn: true,
      tonePreserve: 0.75,
      outputGain: Math.pow(10, 12 / 20), // +12 dB boost
      latencyProfile: 'balanced'
    }
  });
  proc.port.onmessage({ data: { type: 'init', wasmBytes } });

  const inQ = new Float32Array(128);
  const outQ = new Float32Array(128);
  let maxAbs = 0;

  for (let q = 0; q < 420; q += 1) {
    for (let i = 0; i < 128; i += 1) {
      // Rich fundamental + harmonic voice-like test signal
      const t = q * 128 + i;
      inQ[i] = 0.22 * Math.sin(t * 0.025) + 0.12 * Math.sin(t * 0.075);
    }
    sandbox.currentTime = (q * 128) / 48000;
    proc.process([[inQ]], [[outQ]]);
    for (let i = 0; i < 128; i += 1) {
      assert.ok(Number.isFinite(outQ[i]), 'Output must never produce NaN/Infinity');
      const a = Math.abs(outQ[i]);
      if (a > maxAbs) maxAbs = a;
    }
  }
  proc.port.onmessage({ data: { type: 'dispose' } });

  assert.ok(maxAbs <= 0.945, `Output must remain soft-knee limited <= -0.5 dBFS (got ${maxAbs})`);
  assert.ok(statsLog.length >= 1, 'Worklet must emit 1 Hz telemetry stats');
  const last = statsLog[statsLog.length - 1];
  assert.equal(last.underruns, 0);
  assert.equal(last.overruns, 0);
  assert.ok(last.toneMatchPct >= 55 && last.toneMatchPct <= 100);
  assert.ok(last.ringFillPct >= 0 && last.ringFillPct <= 100);
  assert.ok(last.peakDbfs <= -0.4);
  assert.ok(Number.isFinite(last.levelerDb) && last.levelerDb >= -6.1 && last.levelerDb <= 6.1);

  // Verify instant Bypass All passes exact untouched dry signal with zero latency
  proc.port.onmessage({ data: { type: 'config', bypassAll: true } });
  const dryTest = new Float32Array(128);
  const dryOut = new Float32Array(128);
  for (let i = 0; i < 128; i += 1) dryTest[i] = Math.sin(i * 0.2) * 0.37;
  proc.process([[dryTest]], [[dryOut]]);
  for (let i = 0; i < 128; i += 1) {
    assert.equal(dryOut[i], dryTest[i], 'bypassAll must pass untouched raw microphone samples');
  }
  proc.port.onmessage({ data: { type: 'dispose' } });
});

test('computeEqResponseCurve matches expected biquad HP, shelf, peaking, and flat responses', async () => {
  const { computeEqResponseCurve } = await loadSuppressor();

  const flat = computeEqResponseCurve({
    highPassOn: false,
    eqOn: false,
    deEsserOn: false
  }, 40, 48000);
  assert.equal(flat.length, 40);
  assert.ok(flat.every((p) => Math.abs(p.db) < 0.01), 'Disabled EQ chain must be flat 0 dB');

  const shaped = computeEqResponseCurve({
    highPassOn: true,
    highPassHz: 120,
    eqOn: true,
    eqLowDb: 4,
    eqMidDb: 3,
    eqHighDb: 2,
    deEsserOn: true,
    deEsserDb: -6
  }, 80, 48000);
  const findNear = (hz) => shaped.reduce((best, p) => (Math.abs(p.hz - hz) < Math.abs(best.hz - hz) ? p : best), shaped[0]);
  assert.ok(findNear(40).db < -12, `High-pass @120 Hz must strongly cut 40 Hz (got ${findNear(40).db})`);
  assert.ok(findNear(1800).db > 1.5, `Mid peak +3 dB must boost 1.8 kHz (got ${findNear(1800).db})`);
  assert.ok(findNear(6500).db < findNear(12000).db, 'De-esser cut at 6.5 kHz must dip below 12 kHz air shelf');
});

test('computeAutoLevelGain boosts quiet speech, trims loud callouts, freezes in silence, and clamps to ±6 dB', async () => {
  const { computeAutoLevelGain } = await loadSuppressor();

  // Silence / low VAD must never pump noise floor
  assert.equal(computeAutoLevelGain(0.002, 1.0, 0.9), 1.0);
  assert.equal(computeAutoLevelGain(0.05, 1.25, 0.1), 1.25);

  // Quiet speech (0.05 RMS) gently boosts upward
  const lifted = computeAutoLevelGain(0.05, 1.0, 0.85);
  assert.ok(lifted > 1.0 && lifted <= 2.0, `Expected gentle lift for quiet speech, got ${lifted}`);

  // Loud callout (0.6 RMS) pulls down faster
  const trimmed = computeAutoLevelGain(0.6, 1.0, 0.9);
  assert.ok(trimmed < 1.0 && trimmed >= 0.5, `Expected trim for loud speech, got ${trimmed}`);

  // Hard bounds ±6 dB ([0.5, 2.0])
  assert.ok(computeAutoLevelGain(0.009, 2.0, 0.95) <= 2.0);
  assert.ok(computeAutoLevelGain(0.95, 0.5, 0.95) >= 0.5);
});

