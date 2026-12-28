const fs = require('fs');
const path = require('path');
const { buildCandidateBrowsers } = require('./cleaner-browsers');

const HIGH_RISK_PERMISSIONS = new Set([
  '<all_urls>',
  '*://*/*',
  'http://*/*',
  'https://*/*',
  'debugger',
  'proxy',
  'webRequestBlocking',
  'nativeMessaging',
  'cookies',
  'clipboardRead',
  'management',
  'privacy'
]);

const PERMISSION_CATEGORIES = {
  system_control: new Set([
    'debugger', 'proxy', 'nativeMessaging', 'management', 'privacy',
    'power', 'vpnProvider', 'system.cpu', 'system.memory', 'system.storage',
    'enterprise.deviceAttributes', 'enterprise.platformKeys', 'processes'
  ]),
  sensitive_data: new Set([
    'cookies', 'history', 'bookmarks', 'downloads', 'downloads.open',
    'clipboardRead', 'clipboardWrite', 'browsingData', 'sessions',
    'identity', 'identity.email', 'topSites', 'passwordsPrivate', 'autofill',
    'geolocation', 'desktopCapture', 'tabCapture', 'audioCapture', 'videoCapture'
  ]),
  broad_host_access: new Set([
    '<all_urls>', '*://*/*', 'http://*/*', 'https://*/*',
    'file://*/*', 'ws://*/*', 'wss://*/*', 'tabs', 'activeTab', 'webNavigation'
  ]),
  network_interception: new Set([
    'webRequest', 'webRequestBlocking', 'scripting', 'contentSettings',
    'declarativeNetRequest', 'declarativeNetRequestFeedback',
    'declarativeNetRequestWithHostAccess'
  ]),
  background_persistence: new Set([
    'background', 'offscreen', 'alarms', 'unlimitedStorage',
    'storage', 'idle', 'notifications', 'contextMenus'
  ])
};

const SCRIPT_FILE_EXT_RE = /\.(?:m?js|cjs|wasm|json)$/i;
const ASSET_FILE_EXT_RE = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|css|html?|map)$/i;
const MAX_FOOTPRINT_FILES = 1500;
const MAX_FOOTPRINT_DEPTH = 6;
const MAX_FOOTPRINT_BYTES = 500 * 1024 * 1024;
const BROAD_HOST_PATTERN_RE = /^(?:<all_urls>|\*:\/\/\*\/\*|https?:\/\/\*\/\*|file:\/\/\*\/\*|wss?:\/\/\*\/\*)$/i;

const CHROMIUM_ID_RE = /^[a-p]{32}$/i;
const MSG_TOKEN_RE = /__MSG_([A-Za-z0-9_@.-]+)__/g;

/**
 * Verified offline catalog of common Chrome / Edge / Brave / Chromium extension IDs
 * used as a high-precision fallback when a browser package omits or obfuscates _locales.
 */
const KNOWN_EXTENSION_CATALOG = {
  // User-verified & high-frequency Windows extensions
  ahmpjcflkgiildlgicmcieglgoilbfdp: { name: 'IDM Integration Module', description: 'Download files with Internet Download Manager.' },
  nimlmejbmnecnaghgmbahmbaddhjbecg: { name: 'Malwarebytes Browser Guard', description: 'Blocks malicious websites, trackers, scams, and ads.' },
  ohahllgiabjaoigichmmfljhkcfikeof: { name: 'AdBlocker Ultimate', description: 'Removes ads, pop-ups, and online tracking domains.' },
  ghbmnnjooekpmoecnnnilnnbdlolhkhi: { name: 'Google Docs Offline', description: 'Create and edit Google Docs, Sheets, and Slides offline.' },

  // Adblockers & Privacy
  cjpalhdlnbpafiamejdnhcphjbkeiagm: { name: 'uBlock Origin', description: 'Efficient wide-spectrum content and tracker blocker.' },
  ddkjiahejlhfcafbddmgiahcphecmpfh: { name: 'uBlock Origin Lite', description: 'Manifest V3 permission-less content blocker.' },
  gighmmpiobklfepjocnamgkkbiglidom: { name: 'AdBlock', description: 'Blocks pop-ups and intrusive ads across websites.' },
  cfhdojbkjhnklbpkdaibdccddilifddb: { name: 'Adblock Plus', description: 'Free ad and tracker blocker for Chromium browsers.' },
  mlomiejdfkolichcflejclcbmpeaniij: { name: 'Ghostery Tracker & Ad Blocker', description: 'Privacy suite blocking trackers, ads, and cookie pop-ups.' },
  pkehgijcmpdhfbdbbnkijodmdjhbjlgp: { name: 'Privacy Badger', description: 'EFF extension that learns to block invisible trackers.' },
  lckanjgmijmafbedllaakclkaicjfmnk: { name: 'ClearURLs', description: 'Strips tracking parameters from URLs automatically.' },
  ldpochfccmkkmhdbclfhpagapcfdljkj: { name: 'Decentraleyes', description: 'Protects against CDN tracking via local emulation.' },
  fhcgjolkccmbidfldomjliifgaodjagh: { name: 'Cookie AutoDelete', description: 'Automatically deletes unused cookies when tabs close.' },

  // Password Managers & Security
  nngceckbapebfimnlniiiahkandclblb: { name: 'Bitwarden Password Manager', description: 'Open-source password manager and passkey vault.' },
  aeblfdkhhhdcdjpifhhbdiojplfjncoa: { name: '1Password – Password Manager', description: 'Password manager and autofill companion.' },
  hdokiejnpimakedhajhdlcegeplioahd: { name: 'LastPass Password Manager', description: 'Password storage and automatic form fill.' },
  fdjamakpfbbddfjaooikfcpapjohcfmg: { name: 'Dashlane Password Manager', description: 'Password vault and identity autofill.' },
  ghmbeldphafepmbegfdlkpapadhbakde: { name: 'Proton Pass', description: 'End-to-end encrypted password manager and email aliases.' },
  fheoggkfdfchfphceeifdbepaooicaho: { name: 'McAfee WebAdvisor', description: 'Website safety ratings and phishing protection.' },
  gomekmidlodglbbmalcneegieacbdmki: { name: 'Avast Online Security & Privacy', description: 'Browser safety checks and anti-tracking protection.' },
  ahkjpbeeocnddjkakilopmfdlnjdpcdm: { name: 'Kaspersky Protection', description: 'Phishing, tracker, and banking protection helper.' },
  fnpbeacklnhmkkilekogeiekaglbmmka: { name: 'Norton Safe Web', description: 'Site reputation and malicious URL guard.' },

  // Productivity, Reading & Media
  eimadpbcbfnmbkopoojfekhnkhdbieeh: { name: 'Dark Reader', description: 'Dynamic dark theme for every website.' },
  kbfnbcaeplbcioakkpcpgfkobkghlhen: { name: 'Grammarly: AI Writing Assistant', description: 'Grammar, clarity, and spelling suggestions across the web.' },
  efaidnbmnnnibpcajpcglclefindmkaj: { name: 'Adobe Acrobat: PDF edit, convert, sign tools', description: 'View, annotate, and convert web pages to PDF.' },
  aapbdbdomjkkjkaonfhkkikfgjllcleb: { name: 'Google Translate', description: 'Translate highlighted text or entire web pages.' },
  ndjpnladcallmjemlbaebfadecfhkepb: { name: 'Microsoft 365', description: 'Quick access to Word, Excel, PowerPoint, and OneDrive.' },
  ppnbnpeolgkicgegkbkbjmhlideopiji: { name: 'Microsoft Single Sign On', description: 'Windows account single sign-on integration.' },
  bmnlcjabgnpnenekpadlanbbkooimhnj: { name: 'PayPal Honey', description: 'Automatic coupon code finder and price tracking.' },
  mnjggcdmjocbbbhaepdhchncahnbgone: { name: 'SponsorBlock for YouTube', description: 'Skips sponsor segments and intros on YouTube.' },
  gebbhagfogifgggkldgodflihgfeippi: { name: 'Return YouTube Dislike', description: 'Restores dislike counts on YouTube videos.' },
  ponfpcnoihfmfllpaingbgckeeldkhle: { name: 'Enhancer for YouTube', description: 'Playback controls, cinema mode, and custom shortcuts.' },
  fdpohaocaechififmbbbbbknoalclacl: { name: 'GoFullPage – Full Page Screen Capture', description: 'Captures complete scrolling webpage screenshots.' },
  chphlpgkkbolifaimnlloiipkdnihall: { name: 'OneTab', description: 'Collapses open tabs into a single memory-saving list.' },
  laookkfknpbbblfpciffpaejjkokdgca: { name: 'Momentum', description: 'Personal new-tab dashboard with focus tools.' },
  knheggckgoiihginacbkhaalnibhilkk: { name: 'Notion Web Clipper', description: 'Save web pages directly into Notion workspaces.' },
  liecbddmkiiihnedobmlmillhodjkdmb: { name: 'Loom – Screen Recorder', description: 'Record browser tabs and camera walkthroughs.' },
  neebplgakaahbhdphmkckjjcegoiijjo: { name: 'Keepa – Amazon Price Tracker', description: 'Price history graphs and deal alerts on Amazon.' },
  cmeakgjggjdlcpncigglobpjbkabhmjl: { name: 'Steam Inventory Helper', description: 'Market pricing and inventory tools for Steam.' },
  dnhpnfgdlenaccegplpojghhmaamnnfp: { name: 'Augmented Steam', description: 'Enhanced store info and price history for Steam.' },

  // Developer, Userscripts & VPNs
  dhdgffkkebhmkfjojejmpbldmpobfkfo: { name: 'Tampermonkey', description: 'Popular userscript manager for Chromium browsers.' },
  jinjaccalgkegednnccohejagnlnfdag: { name: 'Violentmonkey', description: 'Open-source userscript manager.' },
  clngdbkpkpeebahjckkjfobafhncgmne: { name: 'Stylus', description: 'Userstyles manager to customize website appearance.' },
  fmkadmapgofadopljbjfkapdkoienihi: { name: 'React Developer Tools', description: 'Inspect React component hierarchies in DevTools.' },
  lmhkpmbekcpmknklioeibfkpmmfibljd: { name: 'Redux DevTools', description: 'Inspect and time-travel debug Redux state changes.' },
  nhdogjmejiglipccpnnnanhbledajbpd: { name: 'Vue.js devtools', description: 'Browser DevTools extension for debugging Vue apps.' },
  gppongmhjkpfnbhagpmjfkannfbllamg: { name: 'Wappalyzer – Technology profiler', description: 'Identifies frameworks, servers, and tools on websites.' },
  gbmdgpbipfallnflgajpaliibnhdgobh: { name: 'JSON Viewer', description: 'Syntax-highlighted formatter for JSON responses.' },
  fjoaledfpmneenckfbmbhkmimnjnocai: { name: 'NordVPN', description: 'Encrypted VPN proxy extension for browser traffic.' },
  fgddmllnllkalaagkghckoinaemmogpe: { name: 'ExpressVPN', description: 'Browser proxy control for ExpressVPN.' },
  ailoabdmgclmfmhdagmlohpjlbpffblp: { name: 'Surfshark VPN Extension', description: 'Browser VPN proxy and tracker blocker.' },
  nkbihfbeogaeaoehlefnkodbefgpgknn: { name: 'MetaMask', description: 'Ethereum and Web3 browser wallet.' },
  bfnaelmomeimhlpmgjnjophhpkkoljpa: { name: 'Phantom', description: 'Multi-chain crypto wallet extension.' }
};

const MAX_EXT_JSON_BYTES = 5 * 1024 * 1024;
const localeCache = new Map();
const MAX_LOCALE_CACHE = 128;

function safeReadJson(filePath) {
  try {
    if (!filePath || typeof filePath !== 'string') return null;
    const st = fs.lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_EXT_JSON_BYTES) return null;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function compareVersionsDesc(a, b) {
  const pa = String(a || '').split(/[.-]/).map((s) => (/^\d+$/.test(s) ? Number(s) : s));
  const pb = String(b || '').split(/[.-]/).map((s) => (/^\d+$/.test(s) ? Number(s) : s));
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (typeof va === 'number' && typeof vb === 'number') {
      if (va !== vb) return vb - va;
    } else {
      const sa = String(va);
      const sb = String(vb);
      if (sa !== sb) return sb.localeCompare(sa);
    }
  }
  return 0;
}

/**
 * Loads a case-insensitive lookup map of Chromium _locales/<locale>/messages.json strings.
 * Reads only default_locale + en* locales (cached) instead of scanning every locale folder.
 */
function loadExtensionLocaleMessages(installPath, defaultLocale = '') {
  if (!installPath) return {};
  const cacheKey = `${installPath}|${String(defaultLocale || '').toLowerCase()}`;
  if (localeCache.has(cacheKey)) return localeCache.get(cacheKey);

  const localesDir = path.join(installPath, '_locales');
  if (!fs.existsSync(localesDir)) return {};

  let availableDirs = [];
  try {
    availableDirs = fs.readdirSync(localesDir, { withFileTypes: true })
      .filter(d => !d.isSymbolicLink() && d.isDirectory())
      .map(d => d.name);
  } catch {
    return {};
  }
  if (availableDirs.length === 0) return {};

  const dirByLower = new Map(availableDirs.map(name => [name.toLowerCase(), name]));
  const enFallbackDirs = availableDirs.filter(d => /^en(?:[_-]|$)/i.test(d));
  const preferred = [
    String(defaultLocale || '').trim(),
    'en',
    'en_us',
    'en-us',
    'en_gb',
    'en-gb',
    ...enFallbackDirs
  ].filter(Boolean);

  const merged = {};
  const visited = new Set();

  // Read in reverse priority so highest-priority locale wins on key collisions
  const orderedDirs = [];
  for (const cand of preferred) {
    const exact = dirByLower.get(cand.toLowerCase()) || dirByLower.get(cand.toLowerCase().replace('-', '_'));
    if (exact && !visited.has(exact)) {
      visited.add(exact);
      orderedDirs.push(exact);
    }
  }

  for (let i = orderedDirs.length - 1; i >= 0; i -= 1) {
    const msgJson = safeReadJson(path.join(localesDir, orderedDirs[i], 'messages.json'));
    if (!msgJson || typeof msgJson !== 'object') continue;
    for (const [key, entry] of Object.entries(msgJson)) {
      const val = typeof entry === 'string' ? entry : entry?.message;
      if (typeof val === 'string' && val.trim()) {
        merged[key.toLowerCase()] = val.trim();
      }
    }
  }

  if (localeCache.size >= MAX_LOCALE_CACHE) {
    const oldestKey = localeCache.keys().next().value;
    if (oldestKey !== undefined) localeCache.delete(oldestKey);
  }
  localeCache.set(cacheKey, merged);
  return merged;
}

/**
 * Expands Chromium __MSG_<key>__ i18n tokens using case-insensitive messages.json entries.
 */
function expandManifestMessages(rawText, messages = {}) {
  const input = String(rawText || '').trim();
  if (!input) return '';
  if (!input.includes('__MSG_')) return input;

  let unresolved = false;
  const expanded = input.replace(MSG_TOKEN_RE, (_full, key) => {
    const hit = messages[String(key || '').toLowerCase()];
    if (hit) return hit;
    unresolved = true;
    return '';
  }).replace(/\s{2,}/g, ' ').trim();

  if (unresolved && !expanded) return '';
  return expanded;
}

function isUsableHumanName(candidate, extensionId = '') {
  const clean = String(candidate || '').trim();
  if (!clean) return false;
  if (clean.includes('__MSG_')) return false;
  if (CHROMIUM_ID_RE.test(clean)) return false;
  if (extensionId && clean.toLowerCase() === String(extensionId).toLowerCase() && CHROMIUM_ID_RE.test(extensionId)) {
    return false;
  }
  return true;
}

/**
 * Extracts cached extension display names and enabled/disabled state from Chromium
 * profile Preferences / Secure Preferences (read-only, never modifies profiles).
 */
function loadProfilePreferenceHints(profileDir) {
  const hints = {};
  if (!profileDir) return hints;
  for (const fileName of ['Preferences', 'Secure Preferences']) {
    const parsed = safeReadJson(path.join(profileDir, fileName));
    const settings = parsed?.extensions?.settings;
    if (!settings || typeof settings !== 'object') continue;
    for (const [extId, info] of Object.entries(settings)) {
      if (!info || typeof info !== 'object') continue;
      const key = extId.toLowerCase();
      const prev = hints[key] || {};
      const m = info.manifest || {};
      const candName = m.name || m.short_name || m.action?.default_title || m.browser_action?.default_title || '';
      const candDesc = m.description || '';
      const stateNum = typeof info.state === 'number' ? info.state : (typeof prev.state === 'number' ? prev.state : null);
      const disableReasons = Array.isArray(info.disable_reasons)
        ? info.disable_reasons.filter((n) => Number.isFinite(Number(n)))
        : (typeof info.disable_reasons === 'number' && info.disable_reasons > 0 ? [info.disable_reasons] : prev.disableReasons || []);
      const enabled = stateNum !== null
        ? stateNum === 1
        : (disableReasons.length > 0 ? false : (typeof prev.enabled === 'boolean' ? prev.enabled : true));
      hints[key] = {
        name: isUsableHumanName(candName, extId) ? String(candName).trim() : (prev.name || ''),
        description: isUsableHumanName(candDesc, extId) ? String(candDesc).trim() : (prev.description || ''),
        state: stateNum,
        disableReasons,
        enabled,
        incognito: typeof info.incognito === 'boolean' ? info.incognito : Boolean(prev.incognito),
        fromWebstore: typeof info.from_webstore === 'boolean' ? info.from_webstore : prev.fromWebstore
      };
    }
  }
  return hints;
}

/**
 * Resolves the exact human-readable name & description for an extension manifest,
 * combining _locales expansion, short_name/action title fallbacks, profile Preferences cache,
 * and verified offline catalog lookup so raw 32-char IDs are auto-corrected cleanly.
 */
function resolveExtensionIdentity(manifest = {}, meta = {}) {
  const extId = String(meta.extensionId || '').trim();
  const extIdLower = extId.toLowerCase();
  const messages = meta.localeMessages && typeof meta.localeMessages === 'object'
    ? meta.localeMessages
    : loadExtensionLocaleMessages(meta.installPath, manifest?.default_locale);
  const catalogHit = KNOWN_EXTENSION_CATALOG[extIdLower] || null;
  const prefHit = meta.preferenceHint || null;

  const rawName = String(manifest?.name || '').trim();
  const expandedName = expandManifestMessages(rawName, messages);
  const expandedShort = expandManifestMessages(manifest?.short_name, messages);
  const expandedActionTitle = expandManifestMessages(
    manifest?.action?.default_title || manifest?.browser_action?.default_title || manifest?.page_action?.default_title,
    messages
  );

  let name = '';
  let resolutionSource = 'fallback';

  if (isUsableHumanName(expandedName, extId)) {
    name = expandedName;
    resolutionSource = rawName.includes('__MSG_') ? 'locales' : 'manifest';
  } else if (isUsableHumanName(expandedShort, extId)) {
    name = expandedShort;
    resolutionSource = 'short_name';
  } else if (isUsableHumanName(expandedActionTitle, extId)) {
    name = expandedActionTitle;
    resolutionSource = 'action_title';
  } else if (prefHit && isUsableHumanName(prefHit.name, extId)) {
    name = prefHit.name;
    resolutionSource = 'preferences';
  } else if (catalogHit?.name) {
    name = catalogHit.name;
    resolutionSource = 'catalog';
  } else if (extId && CHROMIUM_ID_RE.test(extId)) {
    name = `Unidentified Extension (${extId.slice(0, 8)}…)`;
    resolutionSource = 'fallback';
  } else {
    name = extId || 'Browser Extension';
    resolutionSource = extId ? 'manifest' : 'fallback';
  }

  const rawDesc = String(manifest?.description || '').trim();
  const expandedDesc = expandManifestMessages(rawDesc, messages);
  const description = (isUsableHumanName(expandedDesc, extId) ? expandedDesc : '')
    || prefHit?.description
    || catalogHit?.description
    || '';

  return {
    name: name.slice(0, 120),
    description: description.slice(0, 220),
    resolutionSource,
    isUnresolvedId: resolutionSource === 'fallback' && CHROMIUM_ID_RE.test(extId)
  };
}

/**
 * Read-only bounded disk footprint scanner for an extension directory or packed .xpi file.
 * Skips symlinks and caps file count/depth/bytes to keep scans fast and safe.
 */
function getDirectoryFootprintSync(targetPath, options = {}) {
  const empty = { diskBytes: 0, fileCount: 0, scriptBytes: 0, assetBytes: 0, truncated: false };
  if (!targetPath || typeof targetPath !== 'string') return empty;
  const maxFiles = Number.isFinite(options.maxFiles) ? Math.max(1, options.maxFiles) : MAX_FOOTPRINT_FILES;
  const maxDepth = Number.isFinite(options.maxDepth) ? Math.max(1, options.maxDepth) : MAX_FOOTPRINT_DEPTH;
  const maxBytes = Number.isFinite(options.maxBytes) ? Math.max(1024, options.maxBytes) : MAX_FOOTPRINT_BYTES;

  let rootStat;
  try {
    rootStat = fs.lstatSync(targetPath);
    if (rootStat.isSymbolicLink()) return empty;
  } catch {
    return empty;
  }

  if (rootStat.isFile()) {
    const sz = Math.max(0, Math.min(maxBytes, rootStat.size || 0));
    const isXpi = /\.xpi$/i.test(targetPath);
    return {
      diskBytes: sz,
      fileCount: 1,
      scriptBytes: isXpi ? Math.round(sz * 0.55) : (SCRIPT_FILE_EXT_RE.test(targetPath) ? sz : 0),
      assetBytes: isXpi ? Math.round(sz * 0.45) : (ASSET_FILE_EXT_RE.test(targetPath) ? sz : 0),
      truncated: false
    };
  }
  if (!rootStat.isDirectory()) return empty;

  let diskBytes = 0;
  let fileCount = 0;
  let scriptBytes = 0;
  let assetBytes = 0;
  let truncated = false;
  const stack = [{ dir: targetPath, depth: 0 }];

  while (stack.length > 0) {
    const { dir, depth } = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (depth < maxDepth) {
          stack.push({ dir: full, depth: depth + 1 });
        } else {
          truncated = true;
        }
        continue;
      }
      if (!ent.isFile()) continue;
      fileCount += 1;
      if (fileCount > maxFiles) {
        truncated = true;
        fileCount = maxFiles;
        break;
      }
      try {
        const st = fs.lstatSync(full);
        if (st.isSymbolicLink() || !st.isFile()) continue;
        const sz = Math.max(0, st.size || 0);
        diskBytes += sz;
        if (SCRIPT_FILE_EXT_RE.test(ent.name)) scriptBytes += sz;
        else if (ASSET_FILE_EXT_RE.test(ent.name)) assetBytes += sz;
        if (diskBytes >= maxBytes) {
          diskBytes = maxBytes;
          truncated = true;
          break;
        }
      } catch {}
    }
    if (truncated && (fileCount >= maxFiles || diskBytes >= maxBytes)) break;
  }

  return { diskBytes, fileCount, scriptBytes, assetBytes, truncated };
}

function classifyBackgroundMode(manifest = {}) {
  const mv = Number(manifest?.manifest_version) || 2;
  const perms = Array.isArray(manifest?.permissions) ? manifest.permissions : [];
  const hasOffscreen = perms.includes('offscreen');
  const bg = manifest?.background;
  if (bg && typeof bg === 'object') {
    if (typeof bg.service_worker === 'string' && bg.service_worker.trim()) {
      return hasOffscreen ? 'offscreen' : 'service_worker';
    }
    if (Array.isArray(bg.scripts) && bg.scripts.length > 0) {
      if (mv < 3 && bg.persistent !== false) return 'persistent_page';
      return hasOffscreen ? 'offscreen' : 'event_page';
    }
    if (typeof bg.page === 'string' && bg.page.trim()) {
      if (mv < 3 && bg.persistent !== false) return 'persistent_page';
      return hasOffscreen ? 'offscreen' : 'event_page';
    }
  }
  if (hasOffscreen) return 'offscreen';
  if (perms.includes('background')) return 'persistent_page';
  return 'none';
}

/**
 * Pure deep permission analyzer for Chromium & Gecko extension manifests.
 */
function analyzeExtensionPermissions(manifest = {}, requiredPerms = [], optionalPerms = []) {
  const uniqueRequired = [...new Set(requiredPerms.map((p) => String(p || '').trim()).filter(Boolean))];
  const uniqueOptional = [...new Set(optionalPerms.map((p) => String(p || '').trim()).filter(Boolean))];
  const permissionCategories = {
    system_control: [],
    sensitive_data: [],
    broad_host_access: [],
    network_interception: [],
    background_persistence: []
  };

  let hostPatternCount = 0;
  let hasAllUrlsAccess = false;
  for (const perm of uniqueRequired) {
    const isPattern = perm.includes('://') || perm === '<all_urls>';
    if (isPattern) {
      hostPatternCount += 1;
      if (BROAD_HOST_PATTERN_RE.test(perm)) {
        hasAllUrlsAccess = true;
        if (!permissionCategories.broad_host_access.includes(perm)) {
          permissionCategories.broad_host_access.push(perm);
        }
      }
    }
    for (const [cat, set] of Object.entries(PERMISSION_CATEGORIES)) {
      if (set.has(perm) && !permissionCategories[cat].includes(perm)) {
        permissionCategories[cat].push(perm);
      }
    }
  }

  const contentScripts = Array.isArray(manifest?.content_scripts) ? manifest.content_scripts : [];
  let contentScriptFileCount = 0;
  let contentScriptAllFrames = false;
  let contentScriptRunAtStart = false;
  for (const cs of contentScripts) {
    if (!cs || typeof cs !== 'object') continue;
    const jsLen = Array.isArray(cs.js) ? cs.js.length : 0;
    const cssLen = Array.isArray(cs.css) ? cs.css.length : 0;
    contentScriptFileCount += jsLen + cssLen;
    if (cs.all_frames === true) contentScriptAllFrames = true;
    if (cs.run_at === 'document_start') contentScriptRunAtStart = true;
    if (Array.isArray(cs.matches) && cs.matches.some((m) => BROAD_HOST_PATTERN_RE.test(String(m || '').trim()))) {
      hasAllUrlsAccess = true;
    }
  }

  const backgroundMode = classifyBackgroundMode(manifest);
  const hasPersistentBackground = backgroundMode === 'persistent_page' || backgroundMode === 'offscreen';
  const hasBlockingWebRequest = uniqueRequired.includes('webRequestBlocking');
  const hasDnr = uniqueRequired.includes('declarativeNetRequest') || uniqueRequired.includes('declarativeNetRequestWithHostAccess');

  let score = 0;
  score += permissionCategories.system_control.length * 22;
  score += permissionCategories.sensitive_data.length * 10;
  score += permissionCategories.network_interception.length * 14;
  score += hasAllUrlsAccess ? 20 : Math.min(12, hostPatternCount * 2);
  score += hasPersistentBackground ? 12 : (backgroundMode === 'service_worker' ? 4 : 0);
  if (contentScriptAllFrames) score += 8;
  if (contentScriptRunAtStart && hasAllUrlsAccess) score += 6;
  const permissionRiskScore = Math.max(0, Math.min(100, Math.round(score)));

  return {
    permissionCategories,
    permissionBreakdown: {
      systemControl: permissionCategories.system_control.length,
      sensitiveData: permissionCategories.sensitive_data.length,
      broadHostAccess: permissionCategories.broad_host_access.length,
      networkInterception: permissionCategories.network_interception.length,
      backgroundPersistence: permissionCategories.background_persistence.length
    },
    hostPatternCount,
    hasAllUrlsAccess,
    backgroundMode,
    hasPersistentBackground,
    hasBlockingWebRequest,
    hasDnr,
    contentScriptCount: contentScripts.length,
    contentScriptFileCount,
    contentScriptAllFrames,
    contentScriptRunAtStart,
    permissionRiskScore,
    allPermissions: uniqueRequired.slice(0, 60),
    optionalCount: uniqueOptional.length
  };
}

/**
 * Pure user-mode memory & disk footprint estimator.
 * Clearly labeled as manifest + disk heuristic since Chromium/Gecko multiplex
 * extensions and do not expose per-extension RSS without browser-internal hooks.
 */
function estimateExtensionMemoryFootprint(manifest = {}, permAudit = {}, diskFootprint = {}, meta = {}) {
  const mv = Number(manifest?.manifest_version) || 2;
  const enabled = meta.enabled !== false;
  const diskBytes = Math.max(0, Number(diskFootprint?.diskBytes) || 0);
  const scriptBytes = Math.max(0, Number(diskFootprint?.scriptBytes) || 0);
  const assetBytes = Math.max(0, Number(diskFootprint?.assetBytes) || 0);
  const reasons = [];

  if (!enabled) {
    return {
      diskBytes,
      scriptBytes,
      assetBytes,
      fileCount: Number(diskFootprint?.fileCount) || 0,
      truncated: Boolean(diskFootprint?.truncated),
      estimatedRamMb: 0,
      memoryTier: 'light',
      memoryReasons: ['Disabled in browser profile (0 MB active estimate)'],
      measurementBasis: 'estimated_from_manifest_and_disk'
    };
  }

  let estMb = 4; // Minimal registration overhead
  if (permAudit.backgroundMode === 'persistent_page') {
    estMb += 28;
    reasons.push('Persistent MV2 background page stays resident');
  } else if (permAudit.backgroundMode === 'offscreen') {
    estMb += 20;
    reasons.push('Offscreen document keeps background runtime warm');
  } else if (permAudit.backgroundMode === 'service_worker') {
    estMb += 12;
    reasons.push('MV3 service worker lifecycle');
  } else if (permAudit.backgroundMode === 'event_page') {
    estMb += 8;
    reasons.push('Event-driven background page');
  }

  if (mv < 3 && permAudit.backgroundMode !== 'none') {
    estMb += 4;
  }

  const csCount = Number(permAudit.contentScriptCount) || 0;
  if (csCount > 0) {
    const perRule = permAudit.hasAllUrlsAccess ? 5 : 2;
    estMb += Math.min(24, csCount * perRule);
    if (permAudit.hasAllUrlsAccess) {
      reasons.push('Content script injected on all sites');
    } else {
      reasons.push(`${csCount} content script rule(s)`);
    }
  }
  if (permAudit.contentScriptAllFrames) {
    estMb += 8;
    reasons.push('Injects into every iframe (all_frames)');
  }
  if (permAudit.contentScriptRunAtStart && permAudit.hasAllUrlsAccess) {
    estMb += 4;
    reasons.push('Runs early at document_start');
  }

  if (permAudit.hasBlockingWebRequest) {
    estMb += 10;
    reasons.push('Blocking webRequest network filter');
  } else if (permAudit.hasDnr) {
    estMb += 6;
    reasons.push('DeclarativeNetRequest rule tables');
  }

  const scriptMb = scriptBytes / (1024 * 1024);
  if (scriptMb >= 0.5) {
    const heapFactor = Math.min(28, Math.round(scriptMb * 3.5));
    estMb += heapFactor;
    if (scriptMb >= 2) {
      reasons.push(`Large script bundle (${scriptMb.toFixed(1)} MB on disk)`);
    }
  }

  const requiredPerms = Array.isArray(permAudit.allPermissions) ? permAudit.allPermissions : [];
  if (requiredPerms.includes('unlimitedStorage')) {
    estMb += 4;
    reasons.push('Unlimited local storage permission');
  }

  const estimatedRamMb = Math.round(Math.max(2, Math.min(256, estMb)));
  let memoryTier = 'light';
  if (estimatedRamMb >= 45) memoryTier = 'heavy';
  else if (estimatedRamMb >= 20) memoryTier = 'moderate';

  if (reasons.length === 0) {
    reasons.push('Lightweight manifest footprint');
  }

  return {
    diskBytes,
    scriptBytes,
    assetBytes,
    fileCount: Number(diskFootprint?.fileCount) || 0,
    truncated: Boolean(diskFootprint?.truncated),
    estimatedRamMb,
    memoryTier,
    memoryReasons: reasons.slice(0, 4),
    measurementBasis: 'estimated_from_manifest_and_disk'
  };
}

/**
 * Pure risk, permission, and memory classifier for a parsed browser extension manifest.json.
 */
function classifyExtensionManifest(manifest, meta = {}) {
  const contentScriptMatches = [];
  if (Array.isArray(manifest?.content_scripts)) {
    for (const cs of manifest.content_scripts) {
      if (Array.isArray(cs?.matches)) {
        for (const m of cs.matches) {
          if (m) contentScriptMatches.push(String(m).trim());
        }
      }
    }
  }

  const requiredPerms = [
    ...(Array.isArray(manifest?.permissions) ? manifest.permissions : []),
    ...(Array.isArray(manifest?.host_permissions) ? manifest.host_permissions : []),
    ...contentScriptMatches
  ].map(p => String(p || '').trim()).filter(Boolean);

  const optionalPermissions = [
    ...(Array.isArray(manifest?.optional_permissions) ? manifest.optional_permissions : []),
    ...(Array.isArray(manifest?.optional_host_permissions) ? manifest.optional_host_permissions : [])
  ].map(p => String(p || '').trim()).filter(Boolean);

  const flaggedPermissions = [...new Set(requiredPerms.filter(p => HIGH_RISK_PERMISSIONS.has(p)))];
  const flaggedOptionalPermissions = [...new Set(optionalPermissions.filter(p => HIGH_RISK_PERMISSIONS.has(p)))];
  let riskLevel = 'low';
  if (flaggedPermissions.includes('debugger') || flaggedPermissions.includes('proxy') || flaggedPermissions.includes('nativeMessaging') || flaggedPermissions.length >= 3) {
    riskLevel = 'high';
  } else if (flaggedPermissions.length > 0) {
    riskLevel = 'medium';
  }

  const identity = resolveExtensionIdentity(manifest, meta);
  const enabled = typeof meta.enabled === 'boolean'
    ? meta.enabled
    : (typeof meta.preferenceHint?.enabled === 'boolean' ? meta.preferenceHint.enabled : true);
  const permissionAudit = analyzeExtensionPermissions(manifest, requiredPerms, optionalPermissions);
  const diskFootprint = meta.diskFootprint && typeof meta.diskFootprint === 'object'
    ? meta.diskFootprint
    : { diskBytes: 0, fileCount: 0, scriptBytes: 0, assetBytes: 0, truncated: false };
  const memoryFootprint = estimateExtensionMemoryFootprint(manifest, permissionAudit, diskFootprint, { enabled });

  return {
    id: `${meta.browserId || 'browser'}:${meta.extensionId || identity.name}`,
    extensionId: String(meta.extensionId || ''),
    browserId: String(meta.browserId || ''),
    browserName: String(meta.browserName || ''),
    family: meta.family || (['firefox', 'waterfox', 'librewolf', 'zen'].includes(String(meta.browserId || '').toLowerCase()) ? 'gecko' : 'chromium'),
    profileName: String(meta.profileName || 'Default'),
    name: identity.name,
    version: String(manifest?.version || '0.0.0').slice(0, 32),
    manifestVersion: Number(manifest?.manifest_version) || 2,
    description: identity.description,
    resolutionSource: identity.resolutionSource,
    isUnresolvedId: identity.isUnresolvedId,
    enabled,
    incognitoAllowed: Boolean(meta.preferenceHint?.incognito),
    permissionsCount: requiredPerms.length,
    optionalPermissions,
    flaggedOptionalPermissions,
    flaggedPermissions,
    riskLevel,
    permissionRiskScore: permissionAudit.permissionRiskScore,
    backgroundMode: permissionAudit.backgroundMode,
    hasPersistentBackground: permissionAudit.hasPersistentBackground,
    hasAllUrlsAccess: permissionAudit.hasAllUrlsAccess,
    diskBytes: memoryFootprint.diskBytes,
    estimatedRamMb: memoryFootprint.estimatedRamMb,
    memoryTier: memoryFootprint.memoryTier,
    permissionAudit,
    memoryFootprint,
    path: String(meta.installPath || '')
  };
}

/**
 * Summarizes extension counts, permission exposure, disk footprint, and estimated RAM.
 */
function summarizeExtensionAudit(extensions = []) {
  const byBrowser = {};
  const familyCounts = { chromium: 0, gecko: 0 };
  let totalDiskBytes = 0;
  let totalEstimatedRamMb = 0;
  let heavyMemoryCount = 0;
  let persistentBackgroundCount = 0;
  let broadHostAccessCount = 0;
  let disabledCount = 0;

  for (const ext of extensions) {
    const bid = String(ext.browserId || 'unknown').toLowerCase();
    const fam = ext.family === 'gecko' ? 'gecko' : 'chromium';
    familyCounts[fam] += 1;
    if (!byBrowser[bid]) {
      byBrowser[bid] = {
        browserId: bid,
        count: 0,
        enabledCount: 0,
        highRiskCount: 0,
        mediumRiskCount: 0,
        heavyMemoryCount: 0,
        persistentBackgroundCount: 0,
        broadHostAccessCount: 0,
        totalDiskBytes: 0,
        totalEstimatedRamMb: 0
      };
    }
    const b = byBrowser[bid];
    b.count += 1;
    const isEnabled = ext.enabled !== false;
    if (isEnabled) b.enabledCount += 1;
    else disabledCount += 1;
    if (ext.riskLevel === 'high') b.highRiskCount += 1;
    else if (ext.riskLevel === 'medium') b.mediumRiskCount += 1;

    const disk = Math.max(0, Number(ext.diskBytes ?? ext.memoryFootprint?.diskBytes) || 0);
    const ramMb = isEnabled ? Math.max(0, Number(ext.estimatedRamMb ?? ext.memoryFootprint?.estimatedRamMb) || 0) : 0;
    const isHeavy = isEnabled && (ext.memoryTier === 'heavy' || ramMb >= 45);
    const isPersistent = isEnabled && Boolean(ext.hasPersistentBackground || ext.permissionAudit?.hasPersistentBackground);
    const hasBroadHost = Boolean(ext.hasAllUrlsAccess || ext.permissionAudit?.hasAllUrlsAccess);

    totalDiskBytes += disk;
    b.totalDiskBytes += disk;
    totalEstimatedRamMb += ramMb;
    b.totalEstimatedRamMb += ramMb;
    if (isHeavy) {
      heavyMemoryCount += 1;
      b.heavyMemoryCount += 1;
    }
    if (isPersistent) {
      persistentBackgroundCount += 1;
      b.persistentBackgroundCount += 1;
    }
    if (hasBroadHost) {
      broadHostAccessCount += 1;
      b.broadHostAccessCount += 1;
    }
  }

  return {
    totalDiskBytes,
    totalEstimatedRamMb,
    heavyMemoryCount,
    persistentBackgroundCount,
    broadHostAccessCount,
    disabledCount,
    familyCounts,
    byBrowser
  };
}

function resolveGeckoAddonDiskPath(profPath, addon) {
  if (addon?.path && typeof addon.path === 'string') {
    try {
      if (fs.existsSync(addon.path)) return addon.path;
    } catch {}
  }
  if (addon?.id && profPath) {
    const xpiCand = path.join(profPath, 'extensions', `${addon.id}.xpi`);
    try {
      if (fs.existsSync(xpiCand)) return xpiCand;
    } catch {}
    const dirCand = path.join(profPath, 'extensions', String(addon.id));
    try {
      if (fs.existsSync(dirCand)) return dirCand;
    } catch {}
  }
  return '';
}

/**
 * Read-only scanner enumerating installed browser extensions across Chrome, Edge,
 * Brave, Vivaldi, Opera, Arc, Firefox, Waterfox, LibreWolf, and Zen profiles,
 * resolving localized names, auditing permission depth, and estimating disk/RAM footprint.
 */
function auditBrowserExtensions(env = process.env) {
  const browsers = buildCandidateBrowsers(env);
  const extensions = [];

  for (const b of browsers) {
    if (b.isFirefox) {
      if (!b.profilesDir || !fs.existsSync(b.profilesDir)) continue;
      try {
        const profiles = fs.readdirSync(b.profilesDir, { withFileTypes: true }).filter(d => !d.isSymbolicLink() && d.isDirectory());
        for (const prof of profiles) {
          const profPath = path.join(b.profilesDir, prof.name);
          const extJson = path.join(profPath, 'extensions.json');
          if (!fs.existsSync(extJson)) continue;
          try {
            const parsed = safeReadJson(extJson);
            const addons = Array.isArray(parsed?.addons) ? parsed.addons : [];
            for (const addon of addons) {
              if (!addon || addon.type !== 'extension' || addon.location === 'app-builtin') continue;
              const perms = [
                ...(Array.isArray(addon.userPermissions?.permissions) ? addon.userPermissions.permissions : []),
                ...(Array.isArray(addon.userPermissions?.origins) ? addon.userPermissions.origins : [])
              ];
              const optPerms = [
                ...(Array.isArray(addon.optionalPermissions?.permissions) ? addon.optionalPermissions.permissions : []),
                ...(Array.isArray(addon.optionalPermissions?.origins) ? addon.optionalPermissions.origins : [])
              ];
              const addonDiskPath = resolveGeckoAddonDiskPath(profPath, addon);
              let unpackedManifest = null;
              let diskFootprint = { diskBytes: 0, fileCount: 0, scriptBytes: 0, assetBytes: 0, truncated: false };
              if (addonDiskPath) {
                diskFootprint = getDirectoryFootprintSync(addonDiskPath);
                try {
                  if (fs.lstatSync(addonDiskPath).isDirectory()) {
                    unpackedManifest = safeReadJson(path.join(addonDiskPath, 'manifest.json'));
                  }
                } catch {}
              }
              const enabled = addon.userDisabled === true ? false : (typeof addon.active === 'boolean' ? addon.active : true);
              const synthesizedManifest = unpackedManifest
                ? {
                  ...unpackedManifest,
                  name: unpackedManifest.name || addon.defaultLocale?.name || addon.name || addon.id,
                  version: unpackedManifest.version || addon.version,
                  description: unpackedManifest.description || addon.defaultLocale?.description || '',
                  permissions: [...new Set([...(Array.isArray(unpackedManifest.permissions) ? unpackedManifest.permissions : []), ...perms])],
                  optional_permissions: [...new Set([...(Array.isArray(unpackedManifest.optional_permissions) ? unpackedManifest.optional_permissions : []), ...optPerms])]
                }
                : {
                  name: addon.defaultLocale?.name || addon.name || addon.id,
                  version: addon.version,
                  description: addon.defaultLocale?.description || '',
                  manifest_version: Number(addon.manifestVersion) || 2,
                  permissions: perms,
                  optional_permissions: optPerms,
                  background: perms.includes('background') ? { scripts: ['background.js'], persistent: true } : undefined
                };
              extensions.push(classifyExtensionManifest(synthesizedManifest, {
                extensionId: addon.id,
                browserId: b.id,
                browserName: b.name,
                family: 'gecko',
                profileName: prof.name,
                installPath: addonDiskPath || addon.path || extJson,
                diskFootprint,
                enabled
              }));
            }
          } catch {}
        }
      } catch {}
      continue;
    }

    const profiles = Array.isArray(b.profiles) ? b.profiles : [];
    for (const profDir of profiles) {
      const extRoot = path.join(profDir, 'Extensions');
      if (!fs.existsSync(extRoot)) continue;
      const profileName = path.basename(profDir);
      const preferenceHints = loadProfilePreferenceHints(profDir);
      try {
        const extDirs = fs.readdirSync(extRoot, { withFileTypes: true }).filter(d => !d.isSymbolicLink() && d.isDirectory());
        for (const extEnt of extDirs) {
          if (extEnt.name === 'Temp') continue;
          const extPath = path.join(extRoot, extEnt.name);
          try {
            const versions = fs.readdirSync(extPath, { withFileTypes: true })
              .filter(v => !v.isSymbolicLink() && v.isDirectory())
              .map(v => v.name)
              .sort(compareVersionsDesc);
            if (versions.length === 0) continue;
            const latestVerDir = path.join(extPath, versions[0]);
            const manifestFile = path.join(latestVerDir, 'manifest.json');
            const manifest = safeReadJson(manifestFile);
            if (!manifest) continue;
            const diskFootprint = getDirectoryFootprintSync(latestVerDir);
            const prefHint = preferenceHints[extEnt.name.toLowerCase()] || null;
            extensions.push(classifyExtensionManifest(manifest, {
              extensionId: extEnt.name,
              browserId: b.id,
              browserName: b.name,
              family: 'chromium',
              profileName,
              installPath: latestVerDir,
              preferenceHint: prefHint,
              diskFootprint,
              enabled: prefHint?.enabled
            }));
          } catch {}
        }
      } catch {}
    }
  }

  const order = { high: 0, medium: 1, low: 2 };
  extensions.sort((a, b) => (order[a.riskLevel] - order[b.riskLevel]) || a.name.localeCompare(b.name));
  const summary = summarizeExtensionAudit(extensions);

  return {
    totalCount: extensions.length,
    highRiskCount: extensions.filter(e => e.riskLevel === 'high').length,
    mediumRiskCount: extensions.filter(e => e.riskLevel === 'medium').length,
    ...summary,
    extensions,
    scannedAt: new Date().toISOString()
  };
}

/**
 * Tags Windows Store / AppX packages with clear reinstallability & inbox-system safety metadata.
 */
function classifyAppxReinstallability(appObj = {}) {
  const isStore = Boolean(appObj.isStoreApp || appObj.appxPackageFullName || /WindowsApps/i.test(String(appObj.installLocation || '')));
  if (!isStore) {
    return {
      isStoreApp: false,
      reinstallableFromStore: false,
      badge: 'Win32 / Desktop'
    };
  }
  const name = String(appObj.name || appObj.displayName || '').toLowerCase();
  const isSystemCore = /(windows\.store|vclibs|ui\.xaml|net\.native|appinstaller|desktopappinstaller|secHealthui|shellexperiencehost)/i.test(name);
  return {
    isStoreApp: true,
    reinstallableFromStore: !isSystemCore,
    badge: isSystemCore ? 'Windows System AppX' : 'Microsoft Store (Reinstallable)'
  };
}

module.exports = {
  HIGH_RISK_PERMISSIONS,
  PERMISSION_CATEGORIES,
  KNOWN_EXTENSION_CATALOG,
  loadExtensionLocaleMessages,
  expandManifestMessages,
  loadProfilePreferenceHints,
  resolveExtensionIdentity,
  getDirectoryFootprintSync,
  classifyBackgroundMode,
  analyzeExtensionPermissions,
  estimateExtensionMemoryFootprint,
  summarizeExtensionAudit,
  classifyExtensionManifest,
  compareVersionsDesc,
  auditBrowserExtensions,
  classifyAppxReinstallability
};
