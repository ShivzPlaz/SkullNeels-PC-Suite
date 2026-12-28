#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const THEMES = [
  'forged-carbon', 'white-ruby', 'gold-bronze', 'gold-sovereign',
  'glass-clear-milk', 'glass-smoked-satin', 'glass-mica-milk',
  'doomsday-latveria', 'doomsday-volcanic', 'doomsday-bunker',
  'matrix', 'cyberpunk', 'spiderman-classic', 'spiderman-symbiote',
  'spiderman-spiderverse', 'ironman-mark85', 'ironman-jarvis', 'ironman-stark'
];
const LIGHT_THEMES = new Set(['white-ruby', 'glass-clear-milk', 'glass-mica-milk']);

function parseHex(hex) {
  const clean = hex.replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
    1
  ];
}

function parseRgba(str) {
  const m = str.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] !== undefined ? Number(m[4]) : 1];
}

function parseColor(raw, accentRgb = '255, 85, 0') {
  const clean = String(raw || '').replace(/var\(--th-accent-rgb\)/g, accentRgb).trim();
  if (clean.startsWith('#')) return parseHex(clean);
  return parseRgba(clean);
}

function compositeOver(fg, bg) {
  const a = fg[3];
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
    1
  ];
}

function relativeLuminance([r, g, b]) {
  const lin = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(c1, c2) {
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractBlock(css, regex) {
  const m = css.match(regex);
  return m ? m[1] : null;
}

function readVar(block, name) {
  if (!block) return null;
  const m = block.match(new RegExp(`${name}\\s*:\\s*([^;]+);`));
  return m ? m[1].trim() : null;
}

function loadHudPalette() {
  const code = fs.readFileSync(path.join(ROOT, 'electron', 'hud-theme.js'), 'utf8');
  const win = {
    document: { documentElement: { style: { setProperty() {} } }, body: { style: {} }, getElementById: () => null }
  };
  win.window = win;
  vm.runInNewContext(code, win, { filename: 'electron/hud-theme.js' });
  return { THEME_HUD: win.THEME_HUD || {}, LEVEL_TONES: win.HUD_LEVEL_TONES || {} };
}

function hexToRgbTuple(hex) {
  const [r, g, b] = parseHex(hex);
  return `${r}, ${g}, ${b}`;
}

export function runContrastAudit() {
  const css = fs.readFileSync(path.join(ROOT, 'src', 'index.css'), 'utf8');
  const rootBlock = extractBlock(css, /:root\s*\{([\s\S]*?)\n\}/);
  const lightSharedBlock = extractBlock(
    css,
    /:root:is\(\[data-theme="white-ruby"\], \[data-theme="glass-clear-milk"\], \[data-theme="glass-mica-milk"\]\)\s*\{([\s\S]*?)\n\}/
  );
  const { THEME_HUD, LEVEL_TONES } = loadHudPalette();

  // Also grab theme accent RGB from src/themes/themes.js when present
  const themesJs = fs.readFileSync(path.join(ROOT, 'src', 'themes', 'themes.js'), 'utf8');
  const accentMap = new Map();
  const accentBtnMap = new Map();
  const themeEntryRe = /id:\s*'([^']+)'[\s\S]*?accent:\s*'([^']+)'[\s\S]*?(?:btnText:\s*'([^']+)')?/g;
  for (const m of themesJs.matchAll(themeEntryRe)) {
    if (THEMES.includes(m[1])) {
      accentMap.set(m[1], m[2]);
      if (m[3]) accentBtnMap.set(m[1], m[3]);
    }
  }

  const failures = [];
  const summary = [];
  const hudBackdropDark = parseHex('#0a0e16');
  const hudBackdropDaylight = compositeOver([10, 14, 22, 0.78], parseHex('#e2e8f0'));

  for (const tid of THEMES) {
    const isLight = LIGHT_THEMES.has(tid);
    const block = tid === 'forged-carbon'
      ? rootBlock
      : extractBlock(css, new RegExp(`:root\\[data-theme="${tid}"\\]\\s*\\{([\\s\\S]*?)\\n\\}`));

    if (!block) {
      failures.push({ theme: tid, token: 'block', ratio: 0, min: 4.5, detail: 'Missing CSS theme block' });
      continue;
    }

    const accentHex = accentMap.get(tid) || '#ff5500';
    const accentRgb = accentHex.startsWith('#') ? hexToRgbTuple(accentHex) : '255, 85, 0';
    const base = isLight ? parseHex('#d4e3f2') : parseHex('#07090d');
    const worstBase = isLight ? parseHex('#9fb6cf') : parseHex('#1f2937');

    const getToken = (name) => readVar(block, name)
      || (isLight ? readVar(lightSharedBlock, name) : null)
      || readVar(rootBlock, name);

    const cardRaw = getToken('--surface-card');
    const wellRaw = getToken('--surface-well');
    const cardTop = cardRaw.includes('rgba') ? compositeOver(parseColor(cardRaw, accentRgb), base) : parseColor(cardRaw, accentRgb);
    const cardWorst = cardRaw.includes('rgba') ? compositeOver(parseColor(cardRaw, accentRgb), worstBase) : parseColor(cardRaw, accentRgb);
    const wellBg = wellRaw.includes('rgba') ? compositeOver(parseColor(wellRaw, accentRgb), base) : parseColor(wellRaw, accentRgb);

    const checks = [
      ['--text-primary', getToken('--text-primary'), cardTop, 7.0],
      ['--text-secondary', getToken('--text-secondary'), cardTop, 7.0],
      ['--text-muted', getToken('--text-muted'), cardTop, 4.5],
      ['--text-placeholder', getToken('--text-placeholder'), wellBg, 4.5],
      ['--accent-text (card)', getToken('--accent-text'), cardTop, 4.5],
      ['--text-option', getToken('--text-option'), parseColor(getToken('--surface-option'), accentRgb), 7.0]
    ];

    const accentSoftRaw = getToken('--accent-soft-bg');
    const accentBadgeBg = compositeOver(parseColor(accentSoftRaw, accentRgb), cardWorst);
    checks.push(['--accent-text (badge)', getToken('--accent-text'), accentBadgeBg, 4.5]);

    // Primary button stops vs --th-btn-text
    const btnTextRaw = getToken('--th-btn-text');
    const btnGradRaw = getToken('--surface-btn-primary') || '';
    const hexStops = btnGradRaw.match(/#[0-9a-fA-F]{3,6}/g) || [];
    const btnStops = hexStops.length > 0
      ? hexStops.map(parseHex)
      : (tid === 'forged-carbon' ? [parseHex('#ff8a47'), parseHex('#ff5500')] : []);
    btnStops.forEach((stop, i) => {
      checks.push([`--th-btn-text (btn stop ${i + 1})`, btnTextRaw, stop, 4.5]);
    });

    // Real-time HUD overlay theme tokens (hud-theme.js) over HUD dark glass backdrop
    const hud = THEME_HUD[tid];
    if (!hud) {
      failures.push({ theme: tid, token: 'hud-theme', ratio: 0, min: 4.5, detail: 'Missing THEME_HUD entry' });
    } else {
      for (const k of ['dl', 'ul', 'fps', 'spark', 'ram', 'badge', 'unit', 'label']) {
        if (hud[k]) {
          checks.push([`hud.${k} (dark)`, hud[k], hudBackdropDark, 4.5]);
          checks.push([`hud.${k} (daylight glass)`, hud[k], hudBackdropDaylight, 4.5]);
        }
      }
    }

    let minRatio = Infinity;
    let themeFailCount = 0;
    for (const [token, fgRaw, bg, min] of checks) {
      const fg = parseColor(fgRaw, accentRgb);
      if (!fg || !bg) {
        failures.push({ theme: tid, token, ratio: 0, min, detail: `Unparseable color (${fgRaw})` });
        themeFailCount += 1;
        continue;
      }
      const ratio = contrastRatio(fg, bg);
      if (ratio < minRatio) minRatio = ratio;
      if (ratio < min) {
        failures.push({ theme: tid, token, ratio: Number(ratio.toFixed(2)), min, fg: fgRaw });
        themeFailCount += 1;
      }
    }

    // Check JS vs CSS --th-btn-text mismatch if btnText defined in themes.js
    const jsBtnText = accentBtnMap.get(tid);
    if (jsBtnText && btnTextRaw && jsBtnText.toLowerCase() !== btnTextRaw.toLowerCase()) {
      failures.push({
        theme: tid,
        token: '--th-btn-text (JS sync)',
        ratio: 0,
        min: 4.5,
        detail: `themes.js=${jsBtnText} vs index.css=${btnTextRaw}`
      });
      themeFailCount += 1;
    }

    summary.push({ theme: tid, mode: isLight ? 'light' : 'dark', minRatio: Number(minRatio.toFixed(2)), failures: themeFailCount });
  }

  // Check HUD LEVEL_TONES against both dark and daylight translucent HUD glass
  for (const [toneName, tone] of Object.entries(LEVEL_TONES)) {
    for (const [bgLabel, bgColor] of [['dark', hudBackdropDark], ['daylight glass', hudBackdropDaylight]]) {
      const ratio = contrastRatio(parseHex(tone.color), bgColor);
      if (ratio < 4.5) {
        failures.push({ theme: 'HUD_LEVEL_TONES', token: `${toneName} (${bgLabel})`, ratio: Number(ratio.toFixed(2)), min: 4.5, fg: tone.color });
      }
    }
  }

  return { themesChecked: THEMES.length, summary, failures };
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  const result = runContrastAudit();
  for (const row of result.summary) {
    const status = row.failures === 0 ? 'PASS' : `FAIL(${row.failures})`;
    console.log(`${status.padEnd(8)} ${row.theme.padEnd(23)} ${row.mode.padEnd(5)} min=${row.minRatio.toFixed(2)}:1`);
  }
  if (result.failures.length > 0) {
    console.error('\nFailing tokens:');
    for (const f of result.failures) {
      const detail = f.detail ? f.detail : `${f.ratio}:1 (< ${f.min}:1) fg=${f.fg}`;
      console.error(`  - [${f.theme}] ${f.token}: ${detail}`);
    }
    process.exit(1);
  }
  console.log(`\n[check-theme-contrast] PASSED: 0 failing tokens across all ${result.themesChecked} themes (CSS + HUD).`);
}
