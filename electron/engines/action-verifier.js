/**
 * Pure user-mode read-back verifier for system mutations.
 * Confirms an action actually took effect by re-reading live state
 * instead of trusting a command exit code blindly.
 */

function defaultDelay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function verifyReadBack({
  label = 'action',
  readFn,
  expected,
  matchesFn,
  retries = 1,
  delayMs = 80,
  sleepFn = defaultDelay
} = {}) {
  const startedAt = Date.now();
  if (typeof readFn !== 'function') {
    return {
      verified: false,
      label,
      expected,
      actual: null,
      detail: 'No read-back probe provided.',
      attempts: 0,
      elapsedMs: Date.now() - startedAt
    };
  }

  const check = typeof matchesFn === 'function'
    ? matchesFn
    : (actual, exp) => actual === exp;

  let actual = null;
  let lastError = null;
  const maxAttempts = Math.max(1, Number(retries) + 1);

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      actual = await readFn();
      lastError = null;
      if (check(actual, expected)) {
        return {
          verified: true,
          label,
          expected,
          actual,
          detail: 'Read-back confirmed target state.',
          attempts: attempt,
          elapsedMs: Date.now() - startedAt
        };
      }
    } catch (err) {
      lastError = err?.message || 'Read-back probe threw an error.';
    }

    if (attempt < maxAttempts && delayMs > 0) {
      await sleepFn(delayMs);
    }
  }

  return {
    verified: false,
    label,
    expected,
    actual,
    detail: lastError
      ? `Read-back error: ${lastError}`
      : `Read-back mismatch: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}.`,
    attempts: maxAttempts,
    elapsedMs: Date.now() - startedAt
  };
}

module.exports = {
  verifyReadBack
};
