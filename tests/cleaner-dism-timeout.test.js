const test = require('node:test');
const assert = require('node:assert/strict');
const cleaner = require('../electron/engines/cleaner');

test('DISM analyze uses 60s timeout instead of 5 minutes', () => {
  assert.equal(cleaner.DEFAULT_DISM_ANALYZE_TIMEOUT_MS, 60000);
  assert.equal(cleaner.DEFAULT_DISM_TIMEOUT_MS, 300000);
});

test('DISM analyze fast-fails when TiWorker/TrustedInstaller is busy', async () => {
  let dismSpawned = false;
  const res = await cleaner.analyzeDismComponentStore({
    isAdmin: true,
    checkLockFn: async () => ({ isLocked: true, activeProcesses: ['TiWorker', 'TrustedInstaller'] }),
    execFileFn: () => {
      dismSpawned = true;
    }
  });
  assert.equal(dismSpawned, false);
  assert.equal(res.success, false);
  assert.equal(res.busy, true);
  assert.match(res.error, /TiWorker/);
});

test('DISM analyze reports clean plain-English timeout error', async () => {
  const res = await cleaner.analyzeDismComponentStore({
    isAdmin: true,
    timeoutMs: cleaner.DEFAULT_DISM_ANALYZE_TIMEOUT_MS,
    checkLockFn: async () => ({ isLocked: false, activeProcesses: [] }),
    execFileFn: (_bin, _args, opts, cb) => {
      assert.equal(opts.timeout, 60000);
      const err = new Error('Command timed out');
      err.killed = true;
      err.code = 'ETIMEDOUT';
      cb(err, '', '');
    }
  });
  assert.equal(res.success, false);
  assert.equal(res.timedOut, true);
  assert.match(res.error, /timed out/i);
  assert.doesNotMatch(res.error, /dism\.exe|5 minutes/i);
});

test('analyzeTarget passes 60s analyze timeout to DISM component store', async () => {
  const dismTarget = cleaner.getSystemTargets().find((t) => t.id === 'dism_cleanup');
  let capturedTimeout = null;
  const res = await cleaner.analyzeTarget(dismTarget, {
    isAdmin: true,
    checkLockFn: async () => ({ isLocked: false, activeProcesses: [] }),
    execFileFn: (_bin, _args, opts, cb) => {
      capturedTimeout = opts.timeout;
      cb(null, '', '');
    }
  });
  assert.equal(capturedTimeout, 60000);
  assert.equal(res.isEstimate, true);
});
