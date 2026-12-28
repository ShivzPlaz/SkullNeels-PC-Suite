import {
  MemoryStick,
  ShieldCheck,
  Loader2,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  X
} from 'lucide-react';
import {
  formatRamMb,
  formatMemoryTrimStatus,
  formatMemoryTrimSummary
} from '../../utils/browserViewModel.mjs';

const THRESHOLD_OPTIONS = [
  { value: 0, label: 'All processes (0 MB+)' },
  { value: 50, label: 'Medium+ (50 MB+)' },
  { value: 100, label: 'Heavy tabs (100 MB+)' },
  { value: 250, label: 'Largest only (250 MB+)' }
];

export default function BrowserMemoryManagerPanel({
  browsers = [],
  selectedIds = [],
  selectionTotals,
  protectForeground = true,
  minWorkingSetMb = 0,
  trimming = false,
  disabled = false,
  lastResult = null,
  onSelectRunning,
  onSelectAll,
  onClearSelection,
  onToggleProtectForeground,
  onChangeMinThreshold,
  onFreeMemory,
  onDismissResult
}) {
  const runningCount = browsers.filter((b) => b.isRunning).length;
  const canTrim = !disabled && !trimming && selectionTotals.runningSelectedCount > 0;

  return (
    <section
      aria-label="Browser memory management"
      className="chrono-plate rounded-2xl p-4 space-y-3.5"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl chrono-well border border-white/[0.08]">
            <MemoryStick className="h-5 w-5 text-[var(--accent-text)]" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-white">
                Browser Memory Manager
              </h3>
              <span className="chrono-badge chrono-well border border-white/[0.08] text-emerald-400 font-mono inline-flex items-center gap-1">
                <ShieldCheck className="h-3 w-3" />
                ON-DEMAND · USER-MODE
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-400 font-mono tabular-nums">
              {selectionTotals.selectedCount} selected ({selectionTotals.runningSelectedCount} running) ·{' '}
              <strong className="text-slate-200">{formatRamMb(selectionTotals.selectedRamMb)}</strong> working set across{' '}
              {selectionTotals.selectedProcesses} processes
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={trimming || runningCount === 0}
            onClick={onSelectRunning}
            className="rounded-xl chrono-btn-subtle px-2.5 py-1.5 text-[11px] font-mono font-bold uppercase tracking-wider cursor-pointer disabled:opacity-45 whitespace-nowrap"
          >
            Select Running ({runningCount})
          </button>
          <button
            type="button"
            disabled={trimming || browsers.length === 0}
            onClick={onSelectAll}
            className="rounded-xl chrono-btn-subtle px-2.5 py-1.5 text-[11px] font-mono font-bold uppercase tracking-wider cursor-pointer disabled:opacity-45 whitespace-nowrap"
          >
            Select All
          </button>
          <button
            type="button"
            disabled={trimming || selectedIds.length === 0}
            onClick={onClearSelection}
            className="rounded-xl chrono-btn-subtle px-2.5 py-1.5 text-[11px] font-mono font-bold uppercase tracking-wider cursor-pointer disabled:opacity-45 whitespace-nowrap"
          >
            Clear
          </button>
          <button
            type="button"
            disabled={!canTrim}
            onClick={onFreeMemory}
            className="inline-flex items-center gap-1.5 rounded-xl chrono-btn px-4 py-1.5 text-[11px] font-mono font-extrabold uppercase tracking-wider shadow-[0_6px_18px_rgba(var(--th-accent-rgb),0.28)] cursor-pointer disabled:opacity-45 disabled:shadow-none whitespace-nowrap"
          >
            {trimming ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <MemoryStick className="h-3.5 w-3.5" />
            )}
            <span>
              {trimming
                ? 'Freeing RAM...'
                : `Free RAM Now (${selectionTotals.runningSelectedCount})`}
            </span>
          </button>
        </div>
      </div>

      {/* Controls Strip */}
      <div className="chrono-well rounded-xl border border-white/[0.06] px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={protectForeground}
            disabled={trimming}
            onChange={(e) => onToggleProtectForeground(e.target.checked)}
            className="h-4 w-4 rounded accent-[var(--th-accent)] cursor-pointer"
          />
          <span>Protect active foreground window</span>
          <span className="text-[11px] text-slate-400 hidden md:inline">
            (skips the focused browser window to prevent tab stutter)
          </span>
        </label>

        <div className="flex items-center gap-2 shrink-0">
          <label
            htmlFor="browser-ram-threshold"
            className="text-[11px] font-mono uppercase tracking-wider text-slate-400 whitespace-nowrap"
          >
            Min Process Size
          </label>
          <select
            id="browser-ram-threshold"
            value={minWorkingSetMb}
            disabled={trimming}
            onChange={(e) => onChangeMinThreshold(Number(e.target.value))}
            className="h-8 rounded-lg sn-input px-2.5 text-xs font-mono cursor-pointer"
          >
            {THRESHOLD_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Per-Browser Trim Result Card */}
      {lastResult && (
        <div
          role="status"
          aria-live="polite"
          className={`chrono-well rounded-xl border p-3.5 space-y-2.5 ${
            lastResult.ok ? 'sn-tone-success' : 'sn-tone-danger'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0">
              {lastResult.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 flex-1 overflow-hidden">
                <p className="text-xs font-bold break-words">
                  {formatMemoryTrimSummary(lastResult)}
                </p>
                {lastResult.ok && lastResult.totalBeforeMb > 0 && (
                  <p className="mt-0.5 text-[11px] font-mono tabular-nums opacity-85 inline-flex items-center gap-1.5 flex-wrap">
                    <span>{formatRamMb(lastResult.totalBeforeMb)}</span>
                    <ArrowRight className="h-3 w-3" />
                    <span>{formatRamMb(lastResult.totalAfterMb)}</span>
                    <span>· {lastResult.trimmedProcessCount} trimmed</span>
                    <span>· {lastResult.skippedProcessCount} skipped</span>
                    {lastResult.durationMs >= 0 && <span>· {lastResult.durationMs} ms</span>}
                  </p>
                )}
                {!lastResult.ok && lastResult.diagnostic && (
                  <div
                    data-testid="browser-trim-diagnostic"
                    className="mt-2 rounded-lg bg-black/30 border border-white/[0.1] px-2.5 py-2 space-y-1 text-[10.5px] font-mono"
                  >
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-200">
                      <span className="uppercase tracking-wider font-bold opacity-90">
                        {String(lastResult.diagnostic.category || 'helper_error').replace(/_/g, ' ')}
                      </span>
                      {Number.isFinite(lastResult.diagnostic.exitCode) && (
                        <span className="opacity-75">· Exit {lastResult.diagnostic.exitCode}</span>
                      )}
                    </div>
                    {lastResult.diagnostic.hint && (
                      <p className="font-sans text-[11px] text-slate-200/90">
                        {lastResult.diagnostic.hint}
                      </p>
                    )}
                    {lastResult.diagnostic.detail && (
                      <p className="opacity-70 break-words">
                        {lastResult.diagnostic.detail}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={onDismissResult}
              aria-label="Dismiss memory trim summary"
              className="p-1 rounded-lg opacity-75 hover:opacity-100 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {Array.isArray(lastResult.perBrowser) && lastResult.perBrowser.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
              {lastResult.perBrowser.map((entry) => (
                <div
                  key={entry.browserId}
                  className="rounded-lg bg-black/20 border border-white/[0.08] px-3 py-2 flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums"
                >
                  <div className="min-w-0">
                    <p className="font-sans font-semibold text-xs truncate text-white">{entry.name}</p>
                    <p className="opacity-80">
                      {entry.status === 'closed'
                        ? 'Closed — nothing to trim'
                        : `${formatRamMb(entry.beforeMb)} → ${formatRamMb(entry.afterMb)} (${entry.trimmedCount} trimmed)`}
                    </p>
                  </div>
                  <span className="shrink-0 font-bold">
                    {entry.status === 'trimmed'
                      ? `-${formatRamMb(entry.freedMb)}`
                      : formatMemoryTrimStatus(entry.status)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
