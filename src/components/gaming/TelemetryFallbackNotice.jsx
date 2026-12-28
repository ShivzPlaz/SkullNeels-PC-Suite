export default function TelemetryFallbackNotice({ hwStats = null, className = '' }) {
  const isMissing = hwStats?.telemetryBinaryValid === false;
  const isStale = Boolean(hwStats?.telemetryBinaryStale);
  if (!isMissing && !isStale) return null;

  const isMissingStamp = !isMissing && hwStats?.telemetryBinaryReason === 'missing_source_stamp';

  return (
    <div
      role="status"
      data-testid="stale-telemetry-notice"
      className={`rounded-xl border border-amber-500/40 bg-amber-950/35 px-3.5 py-2.5 text-[11px] font-mono text-amber-200 flex flex-wrap items-center justify-between gap-2 ${className}`.trim()}
    >
      <div>
        {isMissing ? (
          <>
            <span className="font-bold text-amber-300">Native telemetry helper missing or unverified.</span>{' '}
            <span className="text-amber-100/85">
              Live FPS and Frame Gen (2x–6x) show Unavailable because <code className="text-amber-300">sn_telemetry.exe</code> failed SHA-256 verification. Run <code className="text-amber-300">npm run build:native</code> on Windows x64 to restore it.
            </span>
          </>
        ) : isMissingStamp ? (
          <>
            <span className="font-bold text-amber-300">Telemetry helper source stamp missing.</span>{' '}
            <span className="text-amber-100/85">
              FG status shows Unavailable because <code className="text-amber-300">sn_telemetry.src.sha256</code> is missing or invalid. Run <code className="text-amber-300">npm run build:native</code> on Windows x64 to regenerate and verify the helper.
            </span>
          </>
        ) : (
          <>
            <span className="font-bold text-amber-300">Telemetry helper needs rebuild for live Frame Gen (2x–6x).</span>{' '}
            <span className="text-amber-100/85">
              The packaged helper binary predates the latest source, so FG status shows Unavailable until you run <code className="text-amber-300">npm run build:native</code> on Windows x64.
            </span>
          </>
        )}
      </div>
    </div>
  );
}
