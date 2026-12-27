const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ipcValidator = require('../electron/ipc-validator');
const { verifyReadBack } = require('../electron/engines/action-verifier');
const { createAutomationRulesEngine } = require('../electron/engines/automation-rules');

const ROOT = path.join(__dirname, '..');

test('every engine method invoked in main.js and ipc-extended-routes.js exists on its real module export', () => {
  const enginesDir = path.join(ROOT, 'electron', 'engines');
  const engineExports = {};
  for (const file of fs.readdirSync(enginesDir)) {
    if (!file.endsWith('.js')) continue;
    const modPath = path.join(enginesDir, file);
    const src = fs.readFileSync(modPath, 'utf8');
    const modMatch = src.match(/module\.exports\s*=\s*\{([\s\S]*?)\};/);
    if (!modMatch) continue;
    const keys = modMatch[1]
      .split(',')
      .map((s) => s.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').trim().split(':')[0].trim())
      .filter(Boolean);
    engineExports[file.replace(/\.js$/, '')] = new Set(keys);
  }

  const missing = [];
  for (const rel of ['electron/main.js', 'electron/ipc-extended-routes.js']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const aliases = {};
    const reqRe = /const\s+(\w+)\s*=\s*require\(['"]\.(?:\/engines\/|\/)([a-z0-9_-]+)['"]\)/gi;
    let m;
    while ((m = reqRe.exec(src))) {
      if (engineExports[m[2]]) aliases[m[1]] = m[2];
    }
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const callRe = /\b(\w+)\.(\w+)\s*(?:\?\.)?\(/g;
      let cm;
      while ((cm = callRe.exec(lines[i]))) {
        const eng = aliases[cm[1]];
        if (!eng) continue;
        if (['catch', 'then', 'finally', 'toString'].includes(cm[2])) continue;
        if (!engineExports[eng].has(cm[2])) {
          missing.push(`${rel}:${i + 1} calls ${cm[1]}.${cm[2]}() which is not exported by ${eng}.js`);
        }
      }
    }
  }

  assert.deepEqual(missing, [], `Broken engine method references:\n${missing.join('\n')}`);
});

test('every ipcMain.handle channel in main.js and ipc-extended-routes.js is registered in ipc-validator', () => {
  const unregistered = [];
  for (const rel of ['electron/main.js', 'electron/ipc-extended-routes.js']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const m of src.matchAll(/ipcMain\.handle\(\s*['"]([^'"]+)['"]/g)) {
      const ch = m[1];
      const check = ipcValidator.validateChannelArgs(ch, []);
      if (check && typeof check.error === 'string' && /unregistered|unknown channel/i.test(check.error)) {
        unregistered.push(`${rel}: ${ch}`);
      }
    }
  }
  assert.deepEqual(unregistered, [], `Unregistered IPC channels:\n${unregistered.join('\n')}`);
});

test('verifyReadBack confirms matching state, retries transient delays, and flags mismatches cleanly', async () => {
  // Immediate match
  const okRes = await verifyReadBack({
    label: 'gaming_ultra',
    readFn: async () => ({ active: true }),
    expected: true,
    matchesFn: (st) => st?.active === true
  });
  assert.equal(okRes.verified, true);
  assert.equal(okRes.attempts, 1);

  // Eventual match on retry
  let calls = 0;
  const retryRes = await verifyReadBack({
    label: 'dns_switch',
    readFn: async () => {
      calls += 1;
      return { presetId: calls >= 2 ? 'cloudflare' : 'dhcp' };
    },
    expected: 'cloudflare',
    matchesFn: (st, exp) => st?.presetId === exp,
    retries: 1,
    delayMs: 5
  });
  assert.equal(retryRes.verified, true);
  assert.equal(retryRes.attempts, 2);

  // Persistent mismatch flagged cleanly
  const badRes = await verifyReadBack({
    label: 'dns_switch',
    readFn: async () => ({ presetId: 'dhcp' }),
    expected: 'quad9',
    matchesFn: (st, exp) => st?.presetId === exp,
    retries: 1,
    delayMs: 5
  });
  assert.equal(badRes.verified, false);
  assert.match(badRes.detail, /mismatch/i);

  // Probe throws error
  const errRes = await verifyReadBack({
    label: 'probe_fail',
    readFn: async () => { throw new Error('WMI unavailable'); },
    expected: true,
    retries: 0
  });
  assert.equal(errRes.verified, false);
  assert.match(errRes.detail, /WMI unavailable/);
});

test('automation-rules detects OS read-back mismatch instead of falsely reporting success', async () => {
  const engine = createAutomationRulesEngine({
    userDataPath: '',
    getGamingUltraStatus: async () => ({ active: false, powerScheme: 'Balanced' }),
    setGamingUltraMode: async () => ({ success: true, powerScheme: 'Gaming Ultra' }),
    getCurrentDns: async () => ({ presetId: 'dhcp', presetName: 'System DHCP' }),
    switchDns: async () => ({ success: true, presetName: 'Cloudflare' })
  });

  const saved = engine.saveRule({
    name: 'Silent Failure Probe',
    trigger: { type: 'ram_threshold', thresholdPct: 80 },
    actions: [{ type: 'engage_gaming_ultra' }, { type: 'switch_dns', preset: 'cloudflare' }],
    cooldownMinutes: 0
  });

  const run = await engine.runRule(saved.rule.id, { triggerSource: 'manual' });
  assert.equal(run.success, true);
  const ultraStep = run.logEntry.steps.find((s) => s.type === 'engage_gaming_ultra');
  const dnsStep = run.logEntry.steps.find((s) => s.type === 'switch_dns');
  assert.equal(ultraStep.verified, false);
  assert.equal(ultraStep.status, 'failed');
  assert.match(ultraStep.summary, /mismatch/i);
  assert.equal(dnsStep.verified, false);
  assert.equal(dnsStep.status, 'failed');
  assert.match(dnsStep.summary, /mismatch/i);
});
