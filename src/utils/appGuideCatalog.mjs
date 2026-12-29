export const GUIDE_DISMISSED_KEY = 'sn_app_guide_dismissed_v1';
export const GUIDE_PROGRESS_KEY = 'sn_app_guide_progress_v1';

export const GUIDE_SHORTCUTS = [
  { keys: ['Ctrl', 'K'], label: 'Command Palette' },
  { keys: ['Ctrl', '1–9'], label: 'Switch tabs' },
  { keys: ['Alt', 'Shift', 'P'], label: 'Toggle Game HUD' },
  { keys: ['←', '→'], label: 'Step tour' },
  { keys: ['Esc'], label: 'Exit tour' }
];

export const GUIDE_SAFETY_META = {
  'read-only': {
    label: 'Read-only',
    detail: 'Inspects health and metrics without changing Windows settings.'
  },
  reversible: {
    label: 'Reversible',
    detail: 'Saves your previous setting first so you can undo anytime.'
  },
  guided: {
    label: 'Guided',
    detail: 'Always previews impact and asks before applying changes.'
  }
};

export const GUIDE_MINI_TOURS = [
  {
    id: 'disk',
    label: 'Free disk space',
    description: 'Clear temp junk, spot large files, and check drive health.',
    stepIds: ['cleaner', 'storage', 'smart'],
    ctaLabel: 'Open Quick Clean',
    ctaTab: 'cleaner',
    ctaSubTab: 'general'
  },
  {
    id: 'gaming',
    label: 'Tune for gaming',
    description: 'Prep your PC, trim background apps, and track live FPS.',
    stepIds: ['overview', 'optimizer', 'gaming', 'speedtest'],
    ctaLabel: 'Open Launchpad',
    ctaTab: 'gaming',
    ctaSubTab: 'launchpad'
  },
  {
    id: 'slow-boot',
    label: 'Fix slow boot',
    description: 'Find heavy startup apps, browser bloat, and scheduled tasks.',
    stepIds: ['optimizer', 'browsers', 'apps'],
    ctaLabel: 'Open Startup',
    ctaTab: 'optimizer',
    ctaSubTab: 'startup'
  },
  {
    id: 'network',
    label: 'Network & speed',
    description: 'Diagnose lag spikes, switch DNS, and benchmark bandwidth.',
    stepIds: ['network', 'speedtest', 'overview'],
    ctaLabel: 'Open Speedtest',
    ctaTab: 'speedtest',
    ctaSubTab: null
  },
  {
    id: 'safety',
    label: 'Backup & safety',
    description: 'Create restore points, review undo logs, and stay anti-cheat safe.',
    stepIds: ['security', 'overview', 'apps'],
    ctaLabel: 'Open Recovery',
    ctaTab: 'security',
    ctaSubTab: null
  }
];

export const GUIDE_RECAP_ACTIONS = [
  { id: 'recap-gaming', label: 'Open Gaming Launchpad', tab: 'gaming', subTab: 'launchpad' },
  { id: 'recap-clean', label: 'Run Quick Clean', tab: 'cleaner', subTab: 'general' },
  { id: 'recap-recovery', label: 'Open Recovery & Backups', tab: 'security', subTab: null }
];

export function resolveTrackSteps(allSteps, trackId = 'full') {
  const safeSteps = Array.isArray(allSteps) ? allSteps : [];
  if (!trackId || trackId === 'full') return safeSteps;
  const track = GUIDE_MINI_TOURS.find((t) => t.id === trackId);
  if (!track) return safeSteps;
  const byId = new Map(safeSteps.map((s) => [s.id, s]));
  const picked = track.stepIds.map((id) => byId.get(id)).filter(Boolean);
  return picked.length ? picked : safeSteps;
}

export function getTrackMeta(trackId = 'full') {
  if (!trackId || trackId === 'full') return null;
  return GUIDE_MINI_TOURS.find((t) => t.id === trackId) || null;
}

export function sanitizeGuideProgress(raw, validStepIds = [], validTrackIds = ['full']) {
  const stepSet = new Set(validStepIds);
  const trackSet = new Set(['full', ...validTrackIds]);
  const fallbackStep = stepSet.has('welcome') ? 'welcome' : (validStepIds[0] || 'welcome');

  if (!raw || typeof raw !== 'object') {
    return {
      activeTrack: 'full',
      lastStepId: fallbackStep,
      visited: [fallbackStep],
      completedTracks: []
    };
  }

  const activeTrack = trackSet.has(raw.activeTrack) ? raw.activeTrack : 'full';
  const visited = Array.isArray(raw.visited)
    ? [...new Set(raw.visited.filter((id) => stepSet.has(id)))]
    : [];
  const lastStepId = stepSet.has(raw.lastStepId) ? raw.lastStepId : fallbackStep;
  const completedTracks = Array.isArray(raw.completedTracks)
    ? [...new Set(raw.completedTracks.filter((id) => trackSet.has(id)))]
    : [];

  return {
    activeTrack,
    lastStepId,
    visited: visited.length ? visited : [fallbackStep],
    completedTracks
  };
}

export function filterGuideSteps(steps, query) {
  const safeSteps = Array.isArray(steps) ? steps : [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return safeSteps;
  return safeSteps.filter((s) => {
    const haystack = [
      s.title,
      s.group,
      s.kicker,
      s.summary,
      s.proDetails,
      s.safetyNote,
      s.tip,
      s.keywords,
      ...(s.tools || []).map((t) => t.label)
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function computeSpotlightRect(elRect, viewport = { width: 1280, height: 720 }, pad = 4, radius = 12) {
  if (!elRect || elRect.width <= 0 || elRect.height <= 0) return null;
  const vw = Math.max(100, Number(viewport.width) || 1280);
  const vh = Math.max(100, Number(viewport.height) || 720);
  const left = Math.max(2, Math.round(elRect.left - pad));
  const top = Math.max(2, Math.round(elRect.top - pad));
  const right = Math.min(vw - 2, Math.round(elRect.right + pad));
  const bottom = Math.min(vh - 2, Math.round(elRect.bottom + pad));
  return {
    top,
    left,
    right,
    bottom,
    width: Math.max(12, right - left),
    height: Math.max(12, bottom - top),
    radius
  };
}

export function computeVeilPanes(targetRect, viewport = { width: 1280, height: 720 }) {
  const vw = Math.max(1, Math.round(Number(viewport.width) || 1280));
  const vh = Math.max(1, Math.round(Number(viewport.height) || 720));
  if (!targetRect) {
    return [{ id: 'full', top: 0, left: 0, width: vw, height: vh }];
  }
  const t = Math.max(0, Math.min(vh, Math.round(targetRect.top)));
  const b = Math.max(t, Math.min(vh, Math.round(targetRect.bottom)));
  const l = Math.max(0, Math.min(vw, Math.round(targetRect.left)));
  const r = Math.max(l, Math.min(vw, Math.round(targetRect.right)));

  return [
    { id: 'top', top: 0, left: 0, width: vw, height: t },
    { id: 'bottom', top: b, left: 0, width: vw, height: Math.max(0, vh - b) },
    { id: 'left', top: t, left: 0, width: l, height: Math.max(0, b - t) },
    { id: 'right', top: t, left: r, width: Math.max(0, vw - r), height: Math.max(0, b - t) }
  ].filter((p) => p.width > 0 && p.height > 0);
}

export function computeAnchoredLayout(
  targetRect,
  cardSize = { width: 400, height: 340 },
  placement = 'right',
  viewport = { width: 1280, height: 720 }
) {
  const vw = Math.max(320, Number(viewport.width) || 1280);
  const vh = Math.max(320, Number(viewport.height) || 720);
  const margin = 14;
  const gap = 14;
  const preferredWidth = vw < 720 ? vw - margin * 2 : 400;
  const cw = Math.min(preferredWidth, vw - margin * 2);
  const maxCardHeight = Math.max(200, vh - margin * 2);
  const ch = Math.min(cardSize.height || 320, maxCardHeight);

  if (vw < 720 || !targetRect) {
    return {
      left: Math.max(margin, Math.round((vw - cw) / 2)),
      top: Math.max(margin, Math.round(vh - ch - margin)),
      arrowSide: 'none',
      arrowOffset: 0,
      width: cw,
      maxHeight: maxCardHeight
    };
  }

  const clampTop = (val) => Math.max(margin, Math.min(vh - ch - margin, Math.round(val)));
  const clampLeft = (val) => Math.max(margin, Math.min(vw - cw - margin, Math.round(val)));
  const centerX = targetRect.left + targetRect.width / 2;
  const centerY = targetRect.top + targetRect.height / 2;

  const tryBottomEnd = () => {
    const left = clampLeft(targetRect.right - cw + 12);
    const top = clampTop(targetRect.bottom + gap);
    return {
      left,
      top,
      arrowSide: 'top',
      arrowOffset: Math.max(22, Math.min(cw - 24, Math.round(centerX - left))),
      width: cw,
      maxHeight: maxCardHeight
    };
  };

  if (placement === 'bottom-end') {
    return tryBottomEnd();
  }

  if (placement === 'auto') {
    const spaceBelow = vh - margin - (targetRect.bottom + gap);
    const spaceAbove = targetRect.top - gap - margin;
    const spaceRight = vw - margin - (targetRect.right + gap);
    const spaceLeft = targetRect.left - gap - margin;

    if (spaceBelow >= ch) {
      const left = clampLeft(centerX - cw / 2);
      return {
        left,
        top: Math.round(targetRect.bottom + gap),
        arrowSide: 'top',
        arrowOffset: Math.max(22, Math.min(cw - 24, Math.round(centerX - left))),
        width: cw,
        maxHeight: maxCardHeight
      };
    }
    if (spaceLeft >= cw) {
      const top = clampTop(centerY - ch / 2);
      return {
        left: Math.round(targetRect.left - gap - cw),
        top,
        arrowSide: 'right',
        arrowOffset: Math.max(22, Math.min(ch - 26, Math.round(centerY - top))),
        width: cw,
        maxHeight: maxCardHeight
      };
    }
    if (spaceRight >= cw) {
      const top = clampTop(centerY - ch / 2);
      return {
        left: Math.round(targetRect.right + gap),
        top,
        arrowSide: 'left',
        arrowOffset: Math.max(22, Math.min(ch - 26, Math.round(centerY - top))),
        width: cw,
        maxHeight: maxCardHeight
      };
    }
    if (spaceAbove >= ch) {
      const left = clampLeft(centerX - cw / 2);
      return {
        left,
        top: Math.round(targetRect.top - gap - ch),
        arrowSide: 'bottom',
        arrowOffset: Math.max(22, Math.min(cw - 24, Math.round(centerX - left))),
        width: cw,
        maxHeight: maxCardHeight
      };
    }
    // Tight viewport fallback: pick whichever vertical side has more breathing room
    if (spaceBelow >= spaceAbove) {
      const left = clampLeft(centerX - cw / 2);
      return {
        left,
        top: clampTop(targetRect.bottom + gap),
        arrowSide: 'none',
        arrowOffset: 0,
        width: cw,
        maxHeight: maxCardHeight
      };
    }
    const left = clampLeft(centerX - cw / 2);
    return {
      left,
      top: clampTop(targetRect.top - gap - ch),
      arrowSide: 'none',
      arrowOffset: 0,
      width: cw,
      maxHeight: maxCardHeight
    };
  }

  // Default sidebar anchor: right next to the navigation item
  const preferredLeft = Math.round(targetRect.right + gap);
  const fitsRight = preferredLeft + cw <= vw - margin;
  const left = fitsRight ? preferredLeft : clampLeft(vw - cw - margin);
  const top = clampTop(targetRect.top - 18);
  return {
    left,
    top,
    arrowSide: fitsRight ? 'left' : 'none',
    arrowOffset: Math.max(22, Math.min(ch - 26, Math.round(centerY - top))),
    width: cw,
    maxHeight: maxCardHeight
  };
}
