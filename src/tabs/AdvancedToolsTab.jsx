import React, { useState, useEffect, useRef, lazy, Suspense } from 'react';
import Icon3D from '../components/Icon3D';
import SubTabBar from '../components/SubTabBar';
import { useActionModal } from '../context/ActionModalContext';
import { useSafetyAndRig } from '../hooks/useSafetyAndRig';
import { patchTabCache } from '../utils/tabDataCache';
import { useStorageTools } from '../hooks/useStorageTools';
import { useSchedulerTool } from '../hooks/useSchedulerTool';
import OrphanShortcutsPanel from '../components/tools/OrphanShortcutsPanel';
import LargeFilesPanel from '../components/tools/LargeFilesPanel';
import DuplicateHunterPanel from '../components/tools/DuplicateHunterPanel';
import MaintenanceSchedulerPanel from '../components/tools/MaintenanceSchedulerPanel';
import AutomationRulesPanel from '../components/tools/AutomationRulesPanel';
import DiskVisualizerPanel from '../components/tools/DiskVisualizerPanel';
import GameCapturesPanel from '../components/tools/GameCapturesPanel';

const DevCacheAndInstallersPanel = lazy(() => import('../components/tools/DevCacheAndInstallersPanel'));

const SECTION_DEFAULT_SUBTAB = {
  storage: 'visualizer',
  apps: 'automation',
  all: 'visualizer'
};

const ALLOWED_BY_MODE = {
  storage: ['visualizer', 'captures', 'largefiles', 'duplicates', 'shortcuts'],
  apps: ['automation', 'scheduler'],
  all: ['visualizer', 'captures', 'shortcuts', 'largefiles', 'duplicates', 'automation', 'scheduler']
};

function resolveValidSubTab(sectionMode, candidate) {
  const allowed = ALLOWED_BY_MODE[sectionMode] || ALLOWED_BY_MODE.all;
  if (candidate && allowed.includes(candidate)) return candidate;
  return SECTION_DEFAULT_SUBTAB[sectionMode] || 'visualizer';
}

export default function AdvancedToolsTab({
  onLog,
  isAdmin,
  sectionMode = 'all',
  initialSubTab = null,
  subTabKey = 0,
  embedded = false
}) {
  const { runActionModal, showToast } = useActionModal();
  const { resolveSafety } = useSafetyAndRig();
  const [activeSubTab, setActiveSubTab] = useState(() => resolveValidSubTab(sectionMode, initialSubTab));

  useEffect(() => {
    setActiveSubTab(resolveValidSubTab(sectionMode, initialSubTab));
  }, [sectionMode, initialSubTab, subTabKey]);

  const storage = useStorageTools({ sectionMode, onLog, isAdmin, runActionModal, showToast });
  const scheduler = useSchedulerTool({ onLog, isAdmin, showToast });

  const schedulerLoadRef = useRef(scheduler.loadScheduler);
  schedulerLoadRef.current = scheduler.loadScheduler;

  useEffect(() => {
    if (sectionMode === 'all' || sectionMode === 'apps') {
      schedulerLoadRef.current?.();
    }
  }, [sectionMode]);

  useEffect(() => {
    if (sectionMode === 'apps' || sectionMode === 'all') {
      patchTabCache('tools:apps', {
        taskStatus: scheduler.taskStatus,
        scheduleFreq: scheduler.scheduleFreq,
        scheduleTime: scheduler.scheduleTime
      });
    }
  }, [sectionMode, scheduler.taskStatus, scheduler.scheduleFreq, scheduler.scheduleTime]);

  const allUtilityTabs = [
    { id: 'visualizer', label: 'Space Visualizer', icon: 'space_sunburst', badge: 'SUNBURST' },
    { id: 'captures', label: 'Game Captures', icon: 'game_captures', badge: 'CLIPS' },
    { id: 'largefiles', label: 'Large Files', icon: 'largefiles', badge: storage.largeFiles.length > 0 ? `${storage.largeFiles.length}` : '>500MB' },
    { id: 'duplicates', label: 'Duplicate Hunter', icon: 'duplicates', badge: storage.duplicateGroups.length > 0 ? `${storage.duplicateGroups.length} SETS` : 'SHA-256' },
    { id: 'shortcuts', label: 'Orphans & Links', icon: 'shortcuts', badge: (storage.brokenShortcuts.length + storage.emptyDirs.length) > 0 ? `${storage.brokenShortcuts.length + storage.emptyDirs.length}` : 'READY' },
    { id: 'automation', label: 'Automation Rules', icon: 'automation_rules', badge: 'IF → THEN' },
    { id: 'scheduler', label: 'Maintenance Scheduler', icon: 'scheduler', badge: scheduler.taskStatus.exists ? 'ACTIVE' : 'STANDBY' }
  ];

  const modeTabs =
    sectionMode === 'storage'
      ? allUtilityTabs.filter(t => ['visualizer', 'captures', 'largefiles', 'duplicates', 'shortcuts'].includes(t.id))
      : sectionMode === 'apps'
      ? allUtilityTabs.filter(t => ['automation', 'scheduler'].includes(t.id))
      : allUtilityTabs;

  const sectionMeta =
    sectionMode === 'storage'
      ? {
          icon: 'storage',
          title: 'Storage Analyzer & File Tools',
          badge: '5 DISK TOOLS',
          desc: 'Interactive sunburst space visualizer, Xbox/ShadowPlay/OBS game clips manager, >500 MB large file scanner, SHA-256 duplicate hunter, and dead shortcut sweeper.'
        }
      : sectionMode === 'apps'
      ? {
          icon: 'automation_rules',
          title: 'Automation Rules & Scheduler',
          badge: '2 UTILITIES',
          desc: 'Smart IF → THEN automation rules with anti-cheat guards, dry-run previews, undo log, and Windows Task Scheduler maintenance.'
        }
      : {
          icon: 'apps',
          title: 'Advanced System & Storage Tools',
          badge: '7 UTILITIES',
          desc: 'Sunburst visualizer, game captures manager, large file eraser, SHA-256 duplicate hunter, orphan shortcuts cleaner, automation rules, and scheduler. Wi-Fi Keys live under Network & DNS.'
        };

  return (
    <div className="w-full max-w-[104rem] mx-auto space-y-5 lg:space-y-6 font-sans">
      {!embedded && (
        <>
          <div className="flex items-center justify-between border-b border-white/[0.08] pb-4">
            <div className="flex items-center space-x-3">
              <Icon3D name={sectionMeta.icon} size={36} active />
              <div>
                <div className="flex items-center space-x-2">
                  <h2 className="text-base font-extrabold text-white tracking-wider uppercase font-sans">
                    {sectionMeta.title}
                  </h2>
                  <span className="chrono-badge bg-[rgba(var(--th-accent-rgb),0.15)] text-[var(--accent-text)] border border-[rgba(var(--th-accent-rgb),0.4)] font-mono rounded-full">
                    {sectionMeta.badge}
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  {sectionMeta.desc}
                </p>
              </div>
            </div>
          </div>

          {modeTabs.length > 1 && (
            <SubTabBar
              tabs={modeTabs}
              activeId={activeSubTab}
              onChange={setActiveSubTab}
              ariaLabel={sectionMeta.title}
            />
          )}
        </>
      )}

      {activeSubTab === 'shortcuts' && (
        <OrphanShortcutsPanel
          emptyDirs={storage.emptyDirs}
          brokenShortcuts={storage.brokenShortcuts}
          shortcutScanInfo={storage.shortcutScanInfo}
          isScanningShortcuts={storage.isScanningShortcuts}
          isCleaningShortcuts={storage.isCleaningShortcuts}
          safety={resolveSafety('orphan_shortcuts')}
          onLog={onLog}
          showToast={showToast}
          onScanShortcuts={storage.handleScanShortcuts}
          onCleanShortcuts={storage.handleCleanShortcuts}
          onDeleteSingleOrphan={storage.handleDeleteSingleOrphan}
        />
      )}

      {activeSubTab === 'visualizer' && (
        <DiskVisualizerPanel onLog={onLog} />
      )}

      {activeSubTab === 'captures' && (
        <div className="space-y-4">
          <GameCapturesPanel onLog={onLog} />
          <Suspense fallback={null}>
            <DevCacheAndInstallersPanel onLog={onLog} />
          </Suspense>
        </div>
      )}

      {activeSubTab === 'largefiles' && (
        <LargeFilesPanel
          largeFiles={storage.largeFiles}
          largeRootPath={storage.largeRootPath}
          setLargeRootPath={storage.setLargeRootPath}
          largeMaxDepth={storage.largeMaxDepth}
          setLargeMaxDepth={storage.setLargeMaxDepth}
          deleteMode={storage.deleteMode}
          setDeleteMode={storage.setDeleteMode}
          isScanningFiles={storage.isScanningFiles}
          scanProgress={storage.scanProgress}
          confirmDeletePath={storage.confirmDeletePath}
          setConfirmDeletePath={storage.setConfirmDeletePath}
          deletingPath={storage.deletingPath}
          safety={resolveSafety('large_files')}
          onLog={onLog}
          showToast={showToast}
          onScanLargeFiles={storage.handleScanLargeFiles}
          onAbortScan={storage.handleAbortStorageScan}
          onPermanentDeleteFile={storage.handleDeleteFile}
        />
      )}

      {activeSubTab === 'duplicates' && (
        <DuplicateHunterPanel
          dupFolder={storage.dupFolder}
          setDupFolder={storage.setDupFolder}
          dupMaxDepth={storage.dupMaxDepth}
          setDupMaxDepth={storage.setDupMaxDepth}
          deleteMode={storage.deleteMode}
          setDeleteMode={storage.setDeleteMode}
          duplicateGroups={storage.duplicateGroups}
          isScanningDups={storage.isScanningDups}
          scanProgress={storage.scanProgress}
          confirmDeletePath={storage.confirmDeletePath}
          setConfirmDeletePath={storage.setConfirmDeletePath}
          deletingPath={storage.deletingPath}
          safety={resolveSafety('duplicate_hunter')}
          onLog={onLog}
          showToast={showToast}
          onScanDuplicates={storage.handleScanDuplicates}
          onAbortScan={storage.handleAbortStorageScan}
          onPermanentDeleteFile={storage.handleDeleteFile}
        />
      )}

      {activeSubTab === 'automation' && (
        <AutomationRulesPanel onLog={onLog} />
      )}

      {activeSubTab === 'scheduler' && (
        <MaintenanceSchedulerPanel
          taskStatus={scheduler.taskStatus}
          scheduleFreq={scheduler.scheduleFreq}
          setScheduleFreq={scheduler.setScheduleFreq}
          scheduleTime={scheduler.scheduleTime}
          setScheduleTime={scheduler.setScheduleTime}
          isUpdatingTask={scheduler.isUpdatingTask}
          isRunningTaskNow={scheduler.isRunningTaskNow}
          safety={resolveSafety('maintenance_scheduler')}
          onLog={onLog}
          showToast={showToast}
          onRunTaskNow={scheduler.handleRunTaskNow}
          onRemoveTask={scheduler.handleRemoveTask}
          onCreateTask={scheduler.handleCreateTask}
        />
      )}
    </div>
  );
}
