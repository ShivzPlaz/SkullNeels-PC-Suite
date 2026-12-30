import { useState, useEffect, useCallback } from 'react';
import { RotateCcw, ExternalLink, RefreshCw, CheckCircle2, Info, AlertCircle, Wrench, X } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

export default function WindowsAudioHygienePanel({ onLog }) {
  const { theme } = useTheme();
  const isLight = Boolean(theme?.isLight);
  const borderCls = isLight ? 'border-slate-200' : 'border-white/[0.08]';
  const cardCls = isLight ? 'chrono-plate bg-white border-slate-200' : 'chrono-plate border-white/[0.08]';
  const wellCls = isLight ? 'bg-slate-50 border-slate-200' : 'chrono-well border-white/[0.06]';
  const btnCls = isLight
    ? 'bg-slate-100 border-slate-300 text-slate-800 hover:bg-slate-200'
    : 'chrono-well border-white/[0.12] text-slate-100 hover:border-white/25 hover:bg-white/[0.08]';

  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await window.electronAPI?.getAudioStatus?.();
      if (res?.ok) setStatus(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleSetDucking = async (val, actionLabel) => {
    setBusy(true);
    setNote('');
    try {
      const res = await window.electronAPI?.setCommunicationsDucking?.(val);
      if (res?.ok) {
        const msg = actionLabel || `Windows Communications Ducking set to "${res.label}".`;
        onLog?.({ title: 'Audio ducking updated', type: 'success', message: msg });
        setNote(msg);
        await load();
      } else {
        setNote(res?.error || 'Could not update Windows Communications Ducking.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRevertDucking = async () => {
    setBusy(true);
    setNote('');
    try {
      const res = await window.electronAPI?.revertCommunicationsDucking?.();
      if (res?.ok) {
        onLog?.({ title: 'Audio ducking reverted', type: 'info', message: 'Restored original Windows setting.' });
        setNote('Restored original Windows Communications Ducking baseline.');
        await load();
      } else {
        setNote(res?.error || 'Could not revert ducking setting.');
      }
    } finally {
      setBusy(false);
    }
  };

  const openWinUri = (uri) => {
    window.electronAPI?.openWindowsSettings?.(uri).catch(() => {});
  };

  const openOfficialUrl = (url) => {
    if (!url || !/^https:\/\//i.test(url)) return;
    window.electronAPI?.openExternalUrl?.(url).catch(() => {});
  };

  const duck = status?.ducking;
  const defaultDuckVal = Number.isFinite(Number(status?.defaultDuckingValue)) ? Number(status.defaultDuckingValue) : 2;
  const checks = Array.isArray(status?.micChecks) ? status.micChecks : [];
  const options = Array.isArray(status?.guidance?.options) ? status.guidance.options : [];
  const troubleshooting = Array.isArray(status?.troubleshooting) ? status.troubleshooting : [];

  return (
    <div className="space-y-4">
      {/* Windows Mic Checks */}
      <section className={`rounded-2xl border p-4 space-y-3 ${cardCls}`}>
        <div className="flex flex-wrap items-start justify-between gap-3 px-1">
          <div>
            <h2 className="text-[16px] font-bold">Windows Microphone & Audio Hygiene</h2>
            <p className="text-[12.5px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
              Checks Windows ducking, microphone privacy permissions, default mic & 48 kHz / 0 dB gain hygiene.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={load}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[12px] font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${btnCls}`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {note && (
          <div role="status" className={`px-4 py-2.5 rounded-xl border text-[12px] flex items-center justify-between gap-3 ${wellCls}`} style={{ color: 'var(--th-accent)' }}>
            <span className="min-w-0 flex-1">{note}</span>
            <button
              type="button"
              onClick={() => setNote('')}
              aria-label="Dismiss message"
              className={`p-1 rounded-md shrink-0 cursor-pointer transition-colors ${isLight ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-white/10 text-slate-300'}`}
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="space-y-2.5">
          {checks.map((chk) => (
            <div key={chk.id} className={`rounded-xl border px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${wellCls}`}>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 text-[13.5px]">
                  {chk.status === 'optimal' && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />}
                  {chk.status === 'needs_attention' && <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />}
                  <span className="font-semibold">{chk.title}</span>
                  <span aria-hidden="true" style={{ color: 'var(--text-muted)' }}>·</span>
                  <span
                    className={`text-[12px] font-medium ${
                      chk.status === 'optimal'
                        ? 'text-emerald-400'
                        : chk.status === 'needs_attention'
                          ? 'text-amber-400'
                          : ''
                    }`}
                    style={chk.status === 'advisory' ? { color: 'var(--text-muted)' } : undefined}
                  >
                    {chk.currentLabel}
                  </span>
                </div>
                <p className="text-[12px] mt-1 max-w-2xl leading-snug" style={{ color: 'var(--text-muted)' }}>
                  {chk.detail} Target: <strong>{chk.targetLabel}</strong>.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {chk.id === 'comms_ducking' && duck ? (
                  <>
                    {duck.ledger?.canRevert && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleRevertDucking}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11.5px] font-medium whitespace-nowrap cursor-pointer disabled:opacity-45 ${btnCls}`}
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Revert
                      </button>
                    )}
                    {!duck.isWindowsDefault && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSetDucking(defaultDuckVal, 'Reset Windows Communications Ducking to factory default (Reduce by 50%).')}
                        className={`px-2.5 py-1.5 rounded-lg border text-[11.5px] font-medium whitespace-nowrap cursor-pointer disabled:opacity-45 ${btnCls}`}
                      >
                        Reset to Default
                      </button>
                    )}
                    {duck.isOptimal ? (
                      <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-emerald-400 whitespace-nowrap pl-1">
                        Do Nothing Active
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSetDucking(3)}
                        className="px-3 py-1.5 rounded-lg bg-[var(--th-accent)] text-slate-950 text-[12px] font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        Set to Do Nothing
                      </button>
                    )}
                  </>
                ) : chk.msSettingsUri ? (
                  <button
                    type="button"
                    onClick={() => openWinUri(chk.msSettingsUri)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[12px] font-medium whitespace-nowrap cursor-pointer ${btnCls}`}
                  >
                    {chk.id === 'mic_privacy' ? 'Open Privacy Settings' : 'Open Sound Settings'}
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Discord Voice Troubleshooting Checklist */}
      {troubleshooting.length > 0 && (
        <section className={`rounded-2xl border p-4 space-y-3 ${cardCls}`}>
          <div className="px-1">
            <h3 className="text-[15px] font-bold flex items-center gap-2">
              <Wrench className="w-4 h-4 text-[var(--th-accent)]" aria-hidden="true" />
              Discord Voice Troubleshooting Checklist
            </h3>
            <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
              Quick fixes for the most common mic, echo, and robotic-audio issues on any Windows PC.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {troubleshooting.map((item) => (
              <div key={item.id} className={`rounded-xl border p-3.5 text-[12px] space-y-1 ${wellCls}`}>
                <div className="font-semibold text-[13px]" style={{ color: 'var(--text-primary)' }}>
                  {item.symptom}
                </div>
                <div style={{ color: 'var(--text-muted)' }}>
                  <strong>Likely cause:</strong> {item.cause}
                </div>
                <div style={{ color: 'var(--text-muted)' }}>
                  <strong>Fix:</strong> {item.fix}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* All-GPU Noise Suppression Companion Advisor */}
      <section className={`rounded-2xl border p-4 space-y-3 ${cardCls}`}>
        <div className={`px-1 pb-2 border-b ${borderCls}`}>
          <h3 className="text-[15px] font-bold flex items-center gap-2">
            <Info className="w-4 h-4 text-[var(--th-accent)]" aria-hidden="true" />
            All-GPU Noise Suppression Options
          </h3>
          <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Detected GPU: <strong>{status?.guidance?.gpuName || 'Scanning...'}</strong> · Showing universal & compatible vendor tools with trusted official links (zero forced installs).
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {options.map((opt) => (
            <div key={opt.id} className={`rounded-xl border p-4 flex flex-col gap-2 ${wellCls}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                <span className="font-semibold">{opt.title}</span>
                <span className={`text-[11.5px] font-medium ${opt.installed ? 'text-emerald-400' : ''}`} style={!opt.installed ? { color: 'var(--text-muted)' } : undefined}>
                  {opt.installed ? 'Available / Detected' : 'Optional'}
                </span>
              </div>
              <div className="text-[11.5px]" style={{ color: 'var(--th-accent)' }}>
                {opt.worksOn}
              </div>
              <p className="text-[12px] leading-relaxed flex-1" style={{ color: 'var(--text-muted)' }}>
                {opt.summary}
              </p>
              {opt.officialUrl && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => openOfficialUrl(opt.officialUrl)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11.5px] font-medium whitespace-nowrap cursor-pointer ${btnCls}`}
                  >
                    Official Site
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
