import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Puzzle,
  RefreshCw,
  ShieldAlert,
  AlertTriangle,
  ShieldCheck,
  ExternalLink,
  Search,
  HardDrive,
  Cpu,
  Globe,
  Layers
} from 'lucide-react';
import Icon3D from '../Icon3D';
import SafetyTierBadge from '../SafetyTierBadge';

function getRiskTone(risk) {
  if (risk === 'high') return 'danger';
  if (risk === 'medium') return 'warning';
  return 'keep';
}

function getMemoryTone(tier) {
  if (tier === 'heavy') return 'danger';
  if (tier === 'moderate') return 'warning';
  return 'keep';
}

function getSourceLabel(source) {
  if (source === 'locales') return 'Resolved via _locales';
  if (source === 'catalog') return 'Auto-identified ID';
  if (source === 'preferences') return 'Resolved via Profile';
  if (source === 'short_name' || source === 'action_title') return 'Resolved via Manifest';
  return '';
}

function formatDiskBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n === 0) return '0 KB';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(n >= 20 * 1024 * 1024 ? 1 : 2)} MB`;
}

function formatBgMode(mode) {
  if (mode === 'persistent_page') return 'Persistent MV2';
  if (mode === 'offscreen') return 'Offscreen Doc';
  if (mode === 'service_worker') return 'Service Worker';
  if (mode === 'event_page') return 'Event Page';
  return 'On-demand';
}

const PERM_CATEGORY_META = [
  { key: 'systemControl', label: 'System Control', cls: 'bg-rose-950/60 border-rose-500/35 text-rose-200' },
  { key: 'sensitiveData', label: 'Sensitive Data', cls: 'bg-amber-950/60 border-amber-500/35 text-amber-200' },
  { key: 'networkInterception', label: 'Net Interception', cls: 'bg-orange-950/60 border-orange-500/35 text-orange-200' },
  { key: 'broadHostAccess', label: 'Broad Host Access', cls: 'bg-fuchsia-950/60 border-fuchsia-500/35 text-fuchsia-200' },
  { key: 'backgroundPersistence', label: 'Background', cls: 'bg-cyan-950/60 border-cyan-500/35 text-cyan-200' }
];

const SORT_OPTIONS = [
  { id: 'risk', label: 'Risk First' },
  { id: 'memory', label: 'Memory (High → Low)' },
  { id: 'disk', label: 'Disk Size' },
  { id: 'name', label: 'Name' }
];

const RISK_ORDER = { high: 0, medium: 1, low: 2 };

export default function BrowserExtensionsPanel({ onLog }) {
  const [audit, setAudit] = useState(null);
  const [loading, setLoading] = useState(true);
  const [riskFilter, setRiskFilter] = useState('all');
  const [browserFilter, setBrowserFilter] = useState('all');
  const [sortBy, setSortBy] = useState('risk');
  const [search, setSearch] = useState('');

  const runAudit = useCallback(async () => {
    setLoading(true);
    try {
      const res = await window.electronAPI?.auditBrowserExtensions?.();
      if (res) {
        setAudit(res);
        onLog?.({
          title: 'Browser Extension Audit Complete',
          type: 'info',
          message: `Audited ${res.totalCount || 0} extension(s): ${res.highRiskCount || 0} high-risk, ${res.heavyMemoryCount || 0} heavy-memory (~${res.totalEstimatedRamMb || 0} MB est. RAM).`
        });
      }
    } catch (err) {
      onLog?.({ title: 'Extension Audit Error', type: 'error', message: err?.message || 'Audit failed' });
    } finally {
      setLoading(false);
    }
  }, [onLog]);

  useEffect(() => {
    runAudit();
  }, [runAudit]);

  const extensions = useMemo(
    () => (Array.isArray(audit?.extensions) ? audit.extensions : []),
    [audit]
  );

  const browserCounts = useMemo(() => extensions.reduce((acc, ext) => {
    const bName = String(ext.browserName || 'Unknown Browser').trim();
    acc[bName] = (acc[bName] || 0) + 1;
    return acc;
  }, {}), [extensions]);

  const browserNames = useMemo(
    () => Object.keys(browserCounts).sort((a, b) => a.localeCompare(b)),
    [browserCounts]
  );

  const browserScoped = useMemo(
    () => (browserFilter === 'all'
      ? extensions
      : extensions.filter((ext) => String(ext.browserName || 'Unknown Browser').trim() === browserFilter)),
    [extensions, browserFilter]
  );

  const scopedStats = useMemo(() => {
    let high = 0;
    let medium = 0;
    let totalRamMb = 0;
    let totalDiskBytes = 0;
    let heavyMemory = 0;
    let persistentBg = 0;
    let broadHost = 0;
    for (const ext of browserScoped) {
      const enabled = ext.enabled !== false;
      if (ext.riskLevel === 'high') high += 1;
      else if (ext.riskLevel === 'medium') medium += 1;
      const ramMb = enabled ? Math.max(0, Number(ext.estimatedRamMb ?? ext.memoryFootprint?.estimatedRamMb) || 0) : 0;
      const disk = Math.max(0, Number(ext.diskBytes ?? ext.memoryFootprint?.diskBytes) || 0);
      totalRamMb += ramMb;
      totalDiskBytes += disk;
      if (enabled && (ext.memoryTier === 'heavy' || ramMb >= 45)) heavyMemory += 1;
      if (enabled && (ext.hasPersistentBackground || ext.permissionAudit?.hasPersistentBackground)) persistentBg += 1;
      if (ext.hasAllUrlsAccess || ext.permissionAudit?.hasAllUrlsAccess) broadHost += 1;
    }
    return {
      high,
      medium,
      low: Math.max(0, browserScoped.length - high - medium),
      totalRamMb,
      totalDiskBytes,
      heavyMemory,
      persistentBg,
      broadHost
    };
  }, [browserScoped]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = browserScoped.filter((ext) => {
      if (riskFilter === 'heavy') {
        const isHeavy = ext.enabled !== false && (ext.memoryTier === 'heavy' || (Number(ext.estimatedRamMb) || 0) >= 45);
        if (!isHeavy) return false;
      } else if (riskFilter !== 'all' && ext.riskLevel !== riskFilter) {
        return false;
      }
      if (!q) return true;
      const catNames = Object.keys(ext.permissionAudit?.permissionCategories || {})
        .filter((k) => (ext.permissionAudit?.permissionCategories?.[k] || []).length > 0)
        .map((k) => k.replace(/_/g, ' '));
      return (
        String(ext.name || '').toLowerCase().includes(q) ||
        String(ext.extensionId || '').toLowerCase().includes(q) ||
        String(ext.description || '').toLowerCase().includes(q) ||
        String(ext.browserName || '').toLowerCase().includes(q) ||
        String(ext.family || '').toLowerCase().includes(q) ||
        (ext.flaggedPermissions || []).some((p) => String(p).toLowerCase().includes(q)) ||
        (ext.permissionAudit?.allPermissions || []).some((p) => String(p).toLowerCase().includes(q)) ||
        catNames.some((c) => c.includes(q))
      );
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'memory') {
        const am = a.enabled === false ? 0 : (Number(a.estimatedRamMb ?? a.memoryFootprint?.estimatedRamMb) || 0);
        const bm = b.enabled === false ? 0 : (Number(b.estimatedRamMb ?? b.memoryFootprint?.estimatedRamMb) || 0);
        return (bm - am) || ((RISK_ORDER[a.riskLevel] ?? 2) - (RISK_ORDER[b.riskLevel] ?? 2)) || a.name.localeCompare(b.name);
      }
      if (sortBy === 'disk') {
        const ad = Number(a.diskBytes ?? a.memoryFootprint?.diskBytes) || 0;
        const bd = Number(b.diskBytes ?? b.memoryFootprint?.diskBytes) || 0;
        return (bd - ad) || a.name.localeCompare(b.name);
      }
      if (sortBy === 'name') {
        return String(a.name || '').localeCompare(String(b.name || ''));
      }
      return ((RISK_ORDER[a.riskLevel] ?? 2) - (RISK_ORDER[b.riskLevel] ?? 2))
        || ((Number(b.permissionRiskScore) || 0) - (Number(a.permissionRiskScore) || 0))
        || a.name.localeCompare(b.name);
    });
    return sorted;
  }, [browserScoped, riskFilter, search, sortBy]);

  return (
    <div data-search-target="apps-extensions" className="space-y-4">
      <div className="chrono-plate rounded-2xl p-4 sm:p-5 space-y-4 border-t border-t-amber-500/40">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.08] pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Icon3D name="extensions" size={22} active className="shrink-0" />
            <div className="min-w-0">
              <h3 className="text-xs font-extrabold text-white uppercase tracking-wider font-sans">
                Browser Extension Permission &amp; Memory Audit
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Deep read-only audit of Chromium &amp; Gecko manifests, permission categories, disk package size, and estimated active RAM overhead.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, ID, perm..."
                aria-label="Search browser extensions by name, ID, or permission"
                className="sn-input rounded-xl pl-8 pr-3 py-1.5 text-xs font-mono w-60"
              />
            </div>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              aria-label="Sort browser extensions"
              className="sn-input rounded-xl px-2.5 py-1.5 text-xs font-mono cursor-pointer"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>{opt.label}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={runAudit}
              disabled={loading}
              className="px-3.5 py-2 rounded-xl chrono-btn text-xs font-mono font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>AUDIT</span>
            </button>
          </div>
        </div>

        <SafetyTierBadge
          variant="banner"
          title="Read-Only Extension Permission & Memory Audit"
          safety={{
            tier: 'safe_recommended',
            plainSummary: 'Inspects installed extension manifests, _locales, Preferences, Gecko extensions.json, and package disk sizes without modifying browser profiles. RAM values are heuristic estimates derived from background lifecycle, content scripts, and bundle size.',
            nativeMethod: 'Read-only manifest.json, _locales/*/messages.json, Preferences/Secure Preferences & extensions.json across Chromium & Gecko browsers.'
          }}
        />

        {/* Footprint & Permission Summary Strip */}
        <div
          data-testid="extension-audit-summary"
          className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 font-mono"
        >
          <div className="chrono-well rounded-xl px-3.5 py-2.5 border border-white/10">
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-slate-400">
              <Cpu className="w-3.5 h-3.5 text-cyan-300" />
              <span>Est. Active RAM</span>
            </div>
            <p className="text-base font-extrabold text-white tabular-nums mt-0.5">
              ~{scopedStats.totalRamMb} MB
            </p>
            <p className="text-[10px] text-slate-400 tabular-nums">
              {scopedStats.heavyMemory} heavy footprint
            </p>
          </div>
          <div className="chrono-well rounded-xl px-3.5 py-2.5 border border-white/10">
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-slate-400">
              <HardDrive className="w-3.5 h-3.5 text-emerald-300" />
              <span>Disk Package Size</span>
            </div>
            <p className="text-base font-extrabold text-white tabular-nums mt-0.5">
              {formatDiskBytes(scopedStats.totalDiskBytes)}
            </p>
            <p className="text-[10px] text-slate-400 tabular-nums">
              Across {browserScoped.length} extension(s)
            </p>
          </div>
          <div className="chrono-well rounded-xl px-3.5 py-2.5 border border-white/10">
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-slate-400">
              <Layers className="w-3.5 h-3.5 text-amber-300" />
              <span>Persistent Background</span>
            </div>
            <p className="text-base font-extrabold text-white tabular-nums mt-0.5">
              {scopedStats.persistentBg}
            </p>
            <p className="text-[10px] text-slate-400">
              MV2 pages &amp; offscreen docs
            </p>
          </div>
          <div className="chrono-well rounded-xl px-3.5 py-2.5 border border-white/10">
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-slate-400">
              <Globe className="w-3.5 h-3.5 text-fuchsia-300" />
              <span>All-Site Access</span>
            </div>
            <p className="text-base font-extrabold text-white tabular-nums mt-0.5">
              {scopedStats.broadHost}
            </p>
            <p className="text-[10px] text-slate-400">
              Broad host / script matches
            </p>
          </div>
        </div>

        {/* Browser-Specific Filter Controls */}
        {browserNames.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 font-mono text-xs" role="group" aria-label="Filter extensions by browser">
            <button
              type="button"
              onClick={() => setBrowserFilter('all')}
              className={`px-3 py-1.5 rounded-xl border font-bold cursor-pointer transition whitespace-nowrap ${
                browserFilter === 'all'
                  ? 'border-cyan-400/60 bg-cyan-950/35 text-cyan-200'
                  : 'chrono-well border-white/10 text-slate-400 hover:text-white'
              }`}
            >
              ALL BROWSERS ({extensions.length})
            </button>
            {browserNames.map((bName) => (
              <button
                key={bName}
                type="button"
                onClick={() => setBrowserFilter(bName)}
                className={`px-3 py-1.5 rounded-xl border font-bold cursor-pointer transition whitespace-nowrap ${
                  browserFilter === bName
                    ? 'border-cyan-400/60 bg-cyan-950/35 text-cyan-200'
                    : 'chrono-well border-white/10 text-slate-400 hover:text-white'
                }`}
              >
                {bName} ({browserCounts[bName]})
              </button>
            ))}
          </div>
        )}

        {/* Summary Filter Controls */}
        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          {[
            { id: 'all', label: `ALL (${browserScoped.length})`, Icon: Puzzle },
            { id: 'high', label: `HIGH RISK (${scopedStats.high})`, Icon: ShieldAlert },
            { id: 'medium', label: `MEDIUM (${scopedStats.medium})`, Icon: AlertTriangle },
            { id: 'low', label: `LOW (${scopedStats.low})`, Icon: ShieldCheck },
            { id: 'heavy', label: `HEAVY RAM (${scopedStats.heavyMemory})`, Icon: Cpu }
          ].map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setRiskFilter(id)}
              className={`px-3 py-1.5 rounded-xl border font-bold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap ${
                riskFilter === id
                  ? 'bg-[rgba(var(--th-accent-rgb),0.2)] border-[rgba(var(--th-accent-rgb),0.6)] text-white'
                  : 'chrono-well border-white/10 text-slate-400 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* Extensions List */}
        <div className="space-y-2.5 max-h-[54vh] overflow-y-auto pr-1">
          {filtered.length === 0 ? (
            <div className="chrono-well rounded-xl p-6 text-center text-xs font-mono text-slate-400">
              {loading ? 'Scanning installed browser extension manifests...' : 'No browser extensions match the current filter.'}
            </div>
          ) : (
            filtered.map((ext) => {
              const sourceLabel = getSourceLabel(ext.resolutionSource);
              const isEnabled = ext.enabled !== false;
              const estRamMb = isEnabled ? Math.max(0, Number(ext.estimatedRamMb ?? ext.memoryFootprint?.estimatedRamMb) || 0) : 0;
              const diskBytes = Math.max(0, Number(ext.diskBytes ?? ext.memoryFootprint?.diskBytes) || 0);
              const memoryTier = ext.memoryTier || ext.memoryFootprint?.memoryTier || 'light';
              const memoryReasons = Array.isArray(ext.memoryFootprint?.memoryReasons) ? ext.memoryFootprint.memoryReasons : [];
              const breakdown = ext.permissionAudit?.permissionBreakdown || {};
              const bgMode = ext.backgroundMode || ext.permissionAudit?.backgroundMode || 'none';
              const riskScore = Number(ext.permissionRiskScore ?? ext.permissionAudit?.permissionRiskScore);
              const familyLabel = ext.family === 'gecko' ? 'Gecko' : 'Chromium';

              return (
                <div
                  key={ext.id}
                  className={`chrono-well rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${!isEnabled ? 'opacity-70' : ''}`}
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <span className="text-[13px] font-bold text-white truncate">{ext.name}</span>
                      <span className="text-[10.5px] font-mono text-slate-300">
                        {ext.browserName} ({familyLabel}) · {ext.profileName || 'Default'}
                      </span>
                      <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                        v{ext.version} · MV{ext.manifestVersion || 3}
                      </span>
                      <span
                        className="safety-chip rounded-full border font-mono font-bold text-[10px] px-2 py-0.5 uppercase"
                        data-chip-tone={getRiskTone(ext.riskLevel)}
                      >
                        {ext.riskLevel} risk{Number.isFinite(riskScore) ? ` · ${riskScore}` : ''}
                      </span>
                      {!isEnabled && (
                        <span className="rounded-md border border-white/15 bg-white/5 px-1.5 py-0.5 text-[10px] font-mono font-bold text-slate-300 uppercase">
                          Disabled
                        </span>
                      )}
                    </div>

                    {ext.description && (
                      <p className="text-[11px] text-slate-300/90 leading-snug">{ext.description}</p>
                    )}

                    {/* Footprint & Lifecycle Row */}
                    <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono tabular-nums">
                      <span
                        className="safety-chip rounded-md border px-2 py-0.5 font-bold"
                        data-chip-tone={isEnabled ? getMemoryTone(memoryTier) : 'keep'}
                        title="Heuristic RAM estimate from background lifecycle, content scripts, and disk bundle size"
                      >
                        {isEnabled ? `~${estRamMb} MB est. RAM (${memoryTier})` : '0 MB active (disabled)'}
                      </span>
                      <span className="rounded-md border border-white/10 bg-black/35 px-2 py-0.5 text-slate-200">
                        Disk: {formatDiskBytes(diskBytes)}
                      </span>
                      <span className="rounded-md border border-white/10 bg-black/35 px-2 py-0.5 text-slate-300">
                        {formatBgMode(bgMode)}
                      </span>
                    </div>
                    {memoryReasons.length > 0 && (
                      <p className="text-[10px] font-mono text-slate-400 leading-snug break-words">
                        {memoryReasons.slice(0, 2).join(' · ')}
                      </p>
                    )}

                    {/* Permission Category Breakdown */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {PERM_CATEGORY_META.map(({ key, label, cls }) => {
                        const count = Number(breakdown[key]) || 0;
                        if (count <= 0) return null;
                        return (
                          <span
                            key={key}
                            className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-md border ${cls}`}
                          >
                            {label}: {count}
                          </span>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-mono text-slate-400">
                      {ext.extensionId && (
                        <span title={`Extension ID: ${ext.extensionId}`} className="select-all">
                          ID: {ext.extensionId}
                        </span>
                      )}
                      {sourceLabel && (
                        <span className="text-emerald-300/90">
                          · {sourceLabel}
                        </span>
                      )}
                    </div>

                    {Array.isArray(ext.flaggedPermissions) && ext.flaggedPermissions.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span className="text-[10px] font-mono text-slate-400">FLAGGED:</span>
                        {ext.flaggedPermissions.map((perm) => (
                          <span
                            key={perm}
                            className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-rose-950/60 border border-rose-500/35 text-rose-300"
                          >
                            {perm}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {ext.path && (
                    <button
                      type="button"
                      onClick={() => window.electronAPI?.showItemInFolder?.(ext.path)}
                      title="Open extension folder in Explorer"
                      className="px-3 py-1.5 rounded-xl chrono-btn-subtle text-slate-300 hover:text-white text-[11px] font-mono font-bold flex items-center gap-1.5 cursor-pointer shrink-0 self-end sm:self-center"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>FOLDER</span>
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
