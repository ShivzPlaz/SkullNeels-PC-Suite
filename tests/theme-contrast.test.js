const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const cssPath = path.join(__dirname, '..', 'src', 'index.css');
const css = fs.readFileSync(cssPath, 'utf8');

function extractBlock(selectorRegex) {
  const match = css.match(selectorRegex);
  assert.ok(match, `Missing CSS block for ${selectorRegex}`);
  return match[1];
}

function getVar(block, name) {
  const m = block.match(new RegExp(`${name}\\s*:\\s*([^;]+);`));
  assert.ok(m, `Missing CSS variable ${name}`);
  return m[1].trim();
}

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
  assert.ok(m, `Could not parse rgba from: ${str}`);
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] !== undefined ? Number(m[4]) : 1];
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
  const toLinear = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(c1, c2) {
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

test('forged-carbon default theme tokens meet WCAG AA/AAA contrast and text hierarchy', () => {
  const rootBlock = extractBlock(/:root\s*\{([\s\S]*?)\n\}/);
  const darkBase = parseHex('#07090d');

  // Top highlight stop of --surface-card is the lightest card backdrop (worst-case contrast)
  const cardTop = compositeOver(parseRgba(getVar(rootBlock, '--surface-card')), darkBase);
  const wellBg = compositeOver(parseRgba(getVar(rootBlock, '--surface-well')), darkBase);

  const textPrimary = parseHex(getVar(rootBlock, '--text-primary'));
  const textSecondary = parseHex(getVar(rootBlock, '--text-secondary'));
  const textMuted = parseHex(getVar(rootBlock, '--text-muted'));
  const textPlaceholder = parseHex(getVar(rootBlock, '--text-placeholder'));
  const accentText = parseHex(getVar(rootBlock, '--accent-text'));

  // Primary & secondary exceed WCAG AAA (7:1) on worst-case card surface
  assert.ok(contrastRatio(textPrimary, cardTop) >= 7.0, 'forged-carbon primary text should meet AAA >= 7:1');
  assert.ok(contrastRatio(textSecondary, cardTop) >= 7.0, 'forged-carbon secondary text should meet AAA >= 7:1');

  // Muted, placeholder, and accent meet WCAG AA (>= 4.5:1)
  assert.ok(contrastRatio(textMuted, cardTop) >= 5.5, 'forged-carbon muted text should meet >= 5.5:1');
  assert.ok(contrastRatio(textPlaceholder, wellBg) >= 7.0, 'forged-carbon placeholder on well should meet >= 7:1');
  assert.ok(contrastRatio(accentText, cardTop) >= 4.5, 'forged-carbon accent text should meet AA >= 4.5:1');

  // Distinct visual hierarchy: primary > secondary > muted > placeholder
  assert.ok(relativeLuminance(textPrimary) > relativeLuminance(textSecondary));
  assert.ok(relativeLuminance(textSecondary) > relativeLuminance(textMuted));
  assert.ok(relativeLuminance(textMuted) > relativeLuminance(textPlaceholder));
});

test('glass-smoked-satin theme tokens remain WCAG AA/AAA readable over dark and bright desktop backdrops', () => {
  const smokedBlock = extractBlock(/:root\[data-theme="glass-smoked-satin"\]\s*\{([\s\S]*?)\n\}/);
  const darkBackdrop = parseHex('#07090d');
  const brightBackdrop = parseHex('#e2e8f0');

  const cardTopRgba = parseRgba(getVar(smokedBlock, '--surface-card'));
  const wellRgba = parseRgba(getVar(smokedBlock, '--surface-well'));
  const headerRgba = parseRgba(getVar(smokedBlock, '--surface-header'));

  // Verify frosted surfaces have sufficient smoke opacity (>= 0.78) to protect legibility
  assert.ok(cardTopRgba[3] >= 0.78, 'glass-smoked-satin card alpha must be >= 0.78');
  assert.ok(wellRgba[3] >= 0.80, 'glass-smoked-satin well alpha must be >= 0.80');
  assert.ok(headerRgba[3] >= 0.75, 'glass-smoked-satin header alpha must be >= 0.75');

  const textPrimary = parseHex(getVar(smokedBlock, '--text-primary'));
  const textSecondary = parseHex(getVar(smokedBlock, '--text-secondary'));
  const textMuted = parseHex(getVar(smokedBlock, '--text-muted'));
  const textPlaceholder = parseHex(getVar(smokedBlock, '--text-placeholder'));
  const accentText = parseHex(getVar(smokedBlock, '--accent-text'));

  for (const [label, backdrop] of [['dark', darkBackdrop], ['bright', brightBackdrop]]) {
    const cardEffective = compositeOver(cardTopRgba, backdrop);
    const wellEffective = compositeOver(wellRgba, backdrop);

    assert.ok(
      contrastRatio(textPrimary, cardEffective) >= 7.0,
      `glass-smoked-satin primary text over ${label} backdrop must meet AAA >= 7:1`
    );
    assert.ok(
      contrastRatio(textSecondary, cardEffective) >= 6.0,
      `glass-smoked-satin secondary text over ${label} backdrop must meet >= 6:1`
    );
    assert.ok(
      contrastRatio(textMuted, cardEffective) >= 4.5,
      `glass-smoked-satin muted text over ${label} backdrop must meet AA >= 4.5:1`
    );
    assert.ok(
      contrastRatio(accentText, cardEffective) >= 5.0,
      `glass-smoked-satin accent text over ${label} backdrop must meet >= 5:1`
    );
    assert.ok(
      contrastRatio(textPlaceholder, wellEffective) >= 4.5,
      `glass-smoked-satin placeholder on well over ${label} backdrop must meet AA >= 4.5:1`
    );
  }

  // Distinct visual hierarchy: primary > secondary > muted > placeholder
  assert.ok(relativeLuminance(textPrimary) > relativeLuminance(textSecondary));
  assert.ok(relativeLuminance(textSecondary) > relativeLuminance(textMuted));
  assert.ok(relativeLuminance(textMuted) > relativeLuminance(textPlaceholder));
});

test('all 18 themes declare explicit --th-btn-text and pass WCAG AA >= 4.5:1 on every --surface-btn-primary stop', () => {
  const themes = [
    'forged-carbon', 'white-ruby', 'gold-bronze', 'gold-sovereign',
    'glass-clear-milk', 'glass-smoked-satin', 'glass-mica-milk',
    'doomsday-latveria', 'doomsday-volcanic', 'doomsday-bunker',
    'matrix', 'cyberpunk', 'spiderman-classic', 'spiderman-symbiote',
    'spiderman-spiderverse', 'ironman-mark85', 'ironman-jarvis', 'ironman-stark'
  ];

  const rootBlock = extractBlock(/:root\s*\{([\s\S]*?)\n\}/);
  for (const tid of themes) {
    const block = tid === 'forged-carbon'
      ? rootBlock
      : extractBlock(new RegExp(`:root\\[data-theme="${tid}"\\]\\s*\\{([\\s\\S]*?)\\n\\}`));

    const btnTextHex = getVar(block, '--th-btn-text');
    const btnText = parseHex(btnTextHex);

    let bgStops = [];
    const btnGradMatch = block.match(/--surface-btn-primary\s*:\s*([^;]+);/);
    const hexStops = btnGradMatch ? (btnGradMatch[1].match(/#[0-9a-fA-F]{3,6}/g) || []) : [];
    if (hexStops.length > 0) {
      bgStops = hexStops.map(parseHex);
    } else if (tid === 'forged-carbon') {
      // Forged Carbon uses var(--th-accent-soft) -> var(--th-accent)
      bgStops = [parseHex('#ff8a47'), parseHex('#ff5500')];
    }

    assert.ok(bgStops.length >= 2, `${tid} must define at least 2 primary button gradient stops`);
    for (const stop of bgStops) {
      const r = contrastRatio(btnText, stop);
      assert.ok(
        r >= 4.5,
        `${tid} primary button contrast failed: ${btnTextHex} vs stop rgb(${stop.slice(0, 3).join(',')}) = ${r.toFixed(2)}:1 (< 4.5:1)`
      );
    }
  }
});

test('all 18 themes pass WCAG AA >= 4.5:1 for primary, secondary, muted, placeholder, and accent badge text', () => {
  const themes = [
    'forged-carbon', 'white-ruby', 'gold-bronze', 'gold-sovereign',
    'glass-clear-milk', 'glass-smoked-satin', 'glass-mica-milk',
    'doomsday-latveria', 'doomsday-volcanic', 'doomsday-bunker',
    'matrix', 'cyberpunk', 'spiderman-classic', 'spiderman-symbiote',
    'spiderman-spiderverse', 'ironman-mark85', 'ironman-jarvis', 'ironman-stark'
  ];
  const lightSet = new Set(['white-ruby', 'glass-clear-milk', 'glass-mica-milk']);
  const rootBlock = extractBlock(/:root\s*\{([\s\S]*?)\n\}/);
  const lightSharedBlock = extractBlock(
    /:root:is\(\[data-theme="white-ruby"\], \[data-theme="glass-clear-milk"\], \[data-theme="glass-mica-milk"\]\)\s*\{([\s\S]*?)\n\}/
  );

  const readOpt = (block, name) => {
    const m = block.match(new RegExp(`${name}\\s*:\\s*([^;]+);`));
    return m ? m[1].trim() : null;
  };
  const parseColor = (raw) => {
    const clean = raw.replace('var(--th-accent-rgb)', '255, 85, 0').trim();
    return clean.startsWith('#') ? parseHex(clean) : parseRgba(clean);
  };

  for (const tid of themes) {
    const isLight = lightSet.has(tid);
    const block = tid === 'forged-carbon'
      ? rootBlock
      : extractBlock(new RegExp(`:root\\[data-theme="${tid}"\\]\\s*\\{([\\s\\S]*?)\\n\\}`));

    const base = isLight ? parseHex('#d4e3f2') : parseHex('#07090d');
    const worstBase = isLight ? parseHex('#9fb6cf') : parseHex('#1f2937');
    const cardRaw = readOpt(block, '--surface-card') || getVar(rootBlock, '--surface-card');
    const wellRaw = readOpt(block, '--surface-well') || getVar(rootBlock, '--surface-well');
    const cardTop = cardRaw.includes('rgba') ? compositeOver(parseColor(cardRaw), base) : parseColor(cardRaw);
    const cardWorst = cardRaw.includes('rgba') ? compositeOver(parseColor(cardRaw), worstBase) : parseColor(cardRaw);
    const wellBg = wellRaw.includes('rgba') ? compositeOver(parseColor(wellRaw), base) : parseColor(wellRaw);

    const textPrimary = parseHex(readOpt(block, '--text-primary') || (isLight ? getVar(lightSharedBlock, '--text-primary') : getVar(rootBlock, '--text-primary')));
    const textSecondary = parseHex(readOpt(block, '--text-secondary') || (isLight ? getVar(lightSharedBlock, '--text-secondary') : getVar(rootBlock, '--text-secondary')));
    const textMuted = parseHex(readOpt(block, '--text-muted') || (isLight ? getVar(lightSharedBlock, '--text-muted') : getVar(rootBlock, '--text-muted')));
    const textPlaceholder = parseHex(readOpt(block, '--text-placeholder') || (isLight ? getVar(lightSharedBlock, '--text-placeholder') : getVar(rootBlock, '--text-placeholder')));
    const accentText = parseHex(readOpt(block, '--accent-text') || getVar(rootBlock, '--accent-text'));
    const accentSoftBgRaw = readOpt(block, '--accent-soft-bg') || getVar(rootBlock, '--accent-soft-bg');
    const accentBadgeWorst = compositeOver(parseColor(accentSoftBgRaw), cardWorst);

    assert.ok(contrastRatio(textPrimary, cardTop) >= 7.0, `${tid} primary text < 7.0:1`);
    assert.ok(contrastRatio(textSecondary, cardTop) >= 7.0, `${tid} secondary text < 7.0:1`);
    assert.ok(contrastRatio(textMuted, cardTop) >= 4.5, `${tid} muted text < 4.5:1`);
    assert.ok(contrastRatio(textPlaceholder, wellBg) >= 4.5, `${tid} placeholder text < 4.5:1`);
    assert.ok(contrastRatio(accentText, cardTop) >= 4.5, `${tid} accent text on card < 4.5:1`);
    assert.ok(
      contrastRatio(accentText, accentBadgeWorst) >= 4.5,
      `${tid} accent badge worst-case contrast = ${contrastRatio(accentText, accentBadgeWorst).toFixed(2)}:1 (< 4.5:1)`
    );
  }
});

test('automated 18-theme CSS + real-time HUD contrast audit reports zero failing tokens', async () => {
  const { pathToFileURL } = require('node:url');
  const scriptUrl = pathToFileURL(path.join(__dirname, '..', 'scripts', 'check-theme-contrast.mjs')).href;
  const { runContrastAudit } = await import(scriptUrl);
  const result = runContrastAudit();
  assert.equal(result.themesChecked, 18, 'Expected all 18 themes to be checked');
  assert.equal(
    result.failures.length,
    0,
    `Failing contrast tokens found:\n${result.failures.map((f) => `  - [${f.theme}] ${f.token}: ${f.detail || `${f.ratio}:1 (< ${f.min}:1) fg=${f.fg}`}`).join('\n')}`
  );
});
