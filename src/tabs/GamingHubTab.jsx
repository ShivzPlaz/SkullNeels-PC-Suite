import React, { useState, useEffect, lazy, Suspense } from 'react';
import Icon3D from '../components/Icon3D';
import SubTabBar from '../components/SubTabBar';
import GamingUltraModePanel from '../components/optimizer/GamingUltraModePanel';
import GameProfilesPanel from '../components/optimizer/GameProfilesPanel';
import FrameTimeAnalyticsCard from '../components/optimizer/FrameTimeAnalyticsCard';
import HudStyleGallery from '../components/gaming/HudStyleGallery';
import RigBenchmarkPanel from '../components/gaming/RigBenchmarkPanel';
import PreGameLaunchpadPanel from '../components/gaming/PreGameLaunchpadPanel';

const LatencyStackChecklist = lazy(() => import('../components/gaming/LatencyStackChecklist'));
const SessionHistoryCard = lazy(() => import('../components/gaming/SessionHistoryCard'));
const WorkProfilesPanel = lazy(() => import('../components/profiles/WorkProfilesPanel'));

const GAMING_SUBTABS = [
  { id: 'launchpad', label: 'Launchpad & Boost', icon: 'launchpad', badge: 'FLAGSHIP' },
  { id: 'hudstyles', label: 'HUD & Overlay', icon: 'rig_studio_3d', badge: 'STUDIO' },
  { id: 'profiles', label: 'Profiles & Focus', icon: 'game_profiles', badge: 'AUTO' },
  { id: 'diagnostics', label: 'Frame Pacing & Latency', icon: 'frame_pacing', badge: '1% LOW' },
  { id: 'history', label: 'History & Benchmark', icon: 'session_history', badge: 'COMPARE' }
];

const GAMING_SUBTAB_ALIASES = {
  ultra: 'launchpad',
  workprofiles: 'profiles',
  framepacing: 'diagnostics',
  latency: 'diagnostics',
  benchmark: 'history'
};

const VALID_GAMING_SUBTABS = new Set(GAMING_SUBTABS.map((t) => t.id));

function resolveGamingSubTab(raw) {
  const mapped = GAMING_SUBTAB_ALIASES[raw] || raw;
  return VALID_GAMING_SUBTABS.has(mapped) ? mapped : 'launchpad';
}

function GamingPanelFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="chrono-plate rounded-2xl p-6 text-xs font-mono text-slate-400 animate-pulse"
    >
      Loading Gaming Hub panel…
    </div>
  );
}

export default function GamingHubTab({
  onLog,
  isAdmin,
  initialSubTab = 'launchpad',
  subTabKey = 0,
  traySettings,
  onUpdateTraySetting,
  isOverlayEnabled = false,
  onToggleOverlay,
  isNetOverlayEnabled = true,
  onToggleNetOverlay
}) {
  const [subTab, setSubTab] = useState(() => resolveGamingSubTab(initialSubTab));

  useEffect(() => {
    setSubTab(resolveGamingSubTab(initialSubTab));
  }, [initialSubTab, subTabKey]);

  return (
    <div className="w-full max-w-[104rem] mx-auto space-y-5 font-sans">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div className="flex items-center space-x-3">
          <Icon3D name="gaming" size={34} active />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-extrabold text-white tracking-wider uppercase font-sans">
                Gaming Hub, Launchpad &amp; Rig Benchmark
              </h2>
              <span className="chrono-badge bg-[rgba(var(--th-accent-rgb),0.15)] text-[var(--accent-text)] border border-[rgba(var(--th-accent-rgb),0.4)] font-mono rounded-full">
                5 FOCUSED TABS
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Pre-Game Launchpad &amp; Gaming Ultra boost, HUD Studio, game &amp; focus profiles, frame pacing &amp; latency checklist, session history &amp; benchmarks.
            </p>
          </div>
        </div>
      </div>

      <SubTabBar
        tabs={GAMING_SUBTABS}
        activeId={subTab}
        onChange={setSubTab}
        ariaLabel="Gaming Hub sections"
      />

      {subTab === 'launchpad' && (
        <div className="space-y-5">
          <PreGameLaunchpadPanel onLog={onLog} />
          <GamingUltraModePanel onLog={onLog} isAdmin={isAdmin} />
        </div>
      )}
      {subTab === 'hudstyles' && (
        <HudStyleGallery
          onLog={onLog}
          isAdmin={isAdmin}
          traySettings={traySettings}
          onUpdateTraySetting={onUpdateTraySetting}
          isOverlayEnabled={isOverlayEnabled}
          onToggleOverlay={onToggleOverlay}
          isNetOverlayEnabled={isNetOverlayEnabled}
          onToggleNetOverlay={onToggleNetOverlay}
        />
      )}
      {subTab === 'profiles' && (
        <div className="space-y-5">
          <GameProfilesPanel onLog={onLog} />
          <Suspense fallback={<GamingPanelFallback />}>
            <WorkProfilesPanel onLog={onLog} />
          </Suspense>
        </div>
      )}
      {subTab === 'diagnostics' && (
        <div className="space-y-5">
          <FrameTimeAnalyticsCard onLog={onLog} />
          <Suspense fallback={<GamingPanelFallback />}>
            <LatencyStackChecklist />
          </Suspense>
        </div>
      )}
      {subTab === 'history' && (
        <div className="space-y-5">
          <Suspense fallback={<GamingPanelFallback />}>
            <SessionHistoryCard onLog={onLog} />
          </Suspense>
          <RigBenchmarkPanel onLog={onLog} />
        </div>
      )}
    </div>
  );
}

