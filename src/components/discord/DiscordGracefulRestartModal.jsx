import { createPortal } from 'react-dom';
import { X, AlertTriangle, RefreshCw } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

export default function DiscordGracefulRestartModal({
  isOpen,
  channelName = 'Discord',
  actionLabel = 'apply this change',
  isBusy = false,
  errorMsg = '',
  onCancel,
  onCloseOnly,
  onCloseAndRelaunch
}) {
  const { theme } = useTheme();
  const isLight = Boolean(theme?.isLight);
  if (!isOpen) return null;

  const modal = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="discord-restart-title"
      className="fixed inset-0 z-[1300] flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
    >
      <div
        className={`w-full max-w-lg rounded-2xl border shadow-2xl overflow-hidden font-sans ${
          isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-[#111621] border-white/[0.12] text-slate-100'
        }`}
      >
        <div className={`px-5 py-4 border-b flex items-center justify-between gap-3 ${isLight ? 'border-slate-200 bg-slate-50' : 'border-white/[0.08] bg-black/25'}`}>
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" aria-hidden="true" />
            <h3 id="discord-restart-title" className="text-[14px] font-bold truncate">
              {channelName} is currently running
            </h3>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onCancel}
            aria-label="Cancel Discord restart prompt"
            className={`p-1.5 rounded-lg cursor-pointer transition-colors disabled:opacity-40 ${
              isLight ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-white/10 text-slate-300'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3 text-[13px] leading-relaxed">
          <p style={{ color: 'var(--text-muted)' }}>
            To safely {actionLabel} without corrupting <span className="font-mono">settings.json</span>, {channelName} should close gracefully first. We never force-kill running apps silently.
          </p>
          <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
            Note: If {channelName} is minimized to your Windows system tray, you may need to right-click its tray icon and choose <strong>Quit</strong>.
          </p>
          {errorMsg && (
            <div className={`p-3 rounded-lg border text-[12px] ${isLight ? 'bg-amber-50 border-amber-300 text-amber-900' : 'bg-amber-500/10 border-amber-400/30 text-amber-200'}`}>
              {errorMsg}
            </div>
          )}
        </div>

        <div className={`px-5 py-3.5 border-t flex flex-wrap sm:flex-nowrap items-center justify-end gap-2 ${isLight ? 'border-slate-200 bg-slate-50/70' : 'border-white/[0.08] bg-black/20'}`}>
          <button
            type="button"
            disabled={isBusy}
            onClick={onCancel}
            className={`px-3.5 py-2 rounded-lg border text-[12px] font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
              isLight ? 'border-slate-300 text-slate-700 hover:bg-slate-100' : 'border-white/15 text-slate-300 hover:bg-white/10'
            }`}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={onCloseOnly}
            className={`px-3.5 py-2 rounded-lg border text-[12px] font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
              isLight ? 'border-slate-300 bg-white text-slate-900 hover:bg-slate-100' : 'border-white/20 bg-white/10 text-white hover:bg-white/15'
            }`}
          >
            Close & Apply
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={onCloseAndRelaunch}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--th-accent)] text-slate-950 text-[12px] font-semibold whitespace-nowrap shrink-0 cursor-pointer hover:opacity-95 disabled:opacity-40"
          >
            {isBusy && <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
            Close, Apply & Relaunch
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}
