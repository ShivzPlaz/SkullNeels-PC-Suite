/**
 * Translates raw OS / Windows / Node error strings into calm, plain English
 * with zero internal error codes, CLI flags, stack tails, or user paths.
 */
export function toPlainError(rawError, fallback = 'Something went wrong. Please wait a moment and try again.') {
  const raw = rawError && typeof rawError === 'object' && typeof rawError.message === 'string'
    ? rawError.message
    : String(rawError || '').trim();
  if (!raw) return fallback;

  const firstLine = raw
    .split(/\r?\n/)[0]
    .replace(/[A-Za-z]:\\Users\\[^\\/\s]+/gi, 'your user folder')
    .trim();

  if (/\b740\b|elevated permissions|requires elevation|run as administrator|access is denied|0x80070005|\bEACCES\b|\bEPERM\b/i.test(firstLine)) {
    return 'Administrator permission is needed for this step. Click Elevate Admin and try again.';
  }
  if (/timed?\s*out|\bETIMEDOUT\b|SIGTERM|SIGKILL/i.test(firstLine)) {
    return 'This took too long because Windows is busy right now. Wait a moment and try again.';
  }
  if (/0x800f081f|0x80070020|0x800f0906|0x800f0831|servicing|trustedinstaller|pending reboot|restart is required|in use by another process|\bEBUSY\b/i.test(firstLine)) {
    return 'Windows is currently updating or using these files. Finish any update or restart your PC, then try again.';
  }
  if (/\bENOENT\b|cannot find the file|cannot find the path|does not exist/i.test(firstLine)) {
    return 'Some items were already removed or moved, so they were skipped.';
  }
  if (/^Command failed:/i.test(firstLine) || /\b0x[0-9a-f]{6,8}\b/i.test(firstLine) || /\bDISM\b|WinSxS|CBS\/TrustedInstaller/i.test(firstLine)) {
    return fallback;
  }

  return firstLine
    .replace(/\s*\(code\s*[:=]?\s*[\w-]+\)/gi, '')
    .replace(/\bHRESULT\s*[:=]?\s*0x[0-9a-f]+/gi, '')
    .trim() || fallback;
}

function formatSimpleBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function humanizeCleanerSummary({
  freedBytes = 0,
  deletedCount = 0,
  lockedCount = 0,
  isEstimate = false
} = {}) {
  const sizeLabel = formatSimpleBytes(freedBytes);
  if (isEstimate) {
    return freedBytes > 0
      ? `Estimated space to free: about ${sizeLabel}`
      : 'No old Windows update backups ready to remove';
  }
  const parts = [];
  if (freedBytes > 0 || deletedCount > 0) {
    const itemWord = deletedCount === 1 ? 'item' : 'items';
    parts.push(`Freed ${sizeLabel}${deletedCount > 0 ? ` (${deletedCount} ${itemWord})` : ''}`);
  } else {
    parts.push('Nothing left to clean');
  }
  if (lockedCount > 0) {
    const fileWord = lockedCount === 1 ? 'file' : 'files';
    parts.push(`${lockedCount} ${fileWord} in use skipped`);
  }
  return parts.join(' · ');
}
