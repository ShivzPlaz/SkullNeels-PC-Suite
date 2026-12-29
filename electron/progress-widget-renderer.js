(() => {
  const titleEl = document.getElementById('pw-title');
  const currentEl = document.getElementById('pw-current');
  const pctEl = document.getElementById('pw-pct');
  const barEl = document.getElementById('pw-bar');
  const singleTrackEl = document.getElementById('pw-single-track');
  const dualBarsEl = document.getElementById('pw-dual-bars');
  const dlBarEl = document.getElementById('pw-dl-bar');
  const dlPctEl = document.getElementById('pw-dl-pct');
  const instBarEl = document.getElementById('pw-inst-bar');
  const instPctEl = document.getElementById('pw-inst-pct');
  const queueEl = document.getElementById('pw-queue');
  const failEl = document.getElementById('pw-fail');
  const dotEl = document.getElementById('pw-dot');
  const restoreBtn = document.getElementById('pw-restore');
  const dismissBtn = document.getElementById('pw-dismiss');

  if (restoreBtn) {
    restoreBtn.addEventListener('click', () => {
      window.progressWidgetAPI?.restore?.();
    });
  }
  if (dismissBtn) {
    dismissBtn.addEventListener('click', () => {
      window.progressWidgetAPI?.dismiss?.();
    });
  }

  const applyPayload = (data = {}) => {
    const title = String(data.title || 'Action Running');
    const total = Math.max(0, Number(data.total) || 0);
    const completed = Math.max(0, Number(data.completed) || 0);
    const failed = Math.max(0, Number(data.failed) || 0);
    const queuedCount = Math.max(0, Number(data.queuedCount) || 0);
    const pct = Math.max(0, Math.min(100, Math.round(Number(data.progressPct) || 0)));
    const currentName = String(data.currentName || 'Working...').trim();
    const nextItem = Array.isArray(data.nextItems) && data.nextItems.length > 0 ? String(data.nextItems[0]).trim() : '';

    const hasDual = data.downloadPct !== undefined || data.installPct !== undefined;
    if (singleTrackEl) singleTrackEl.classList.toggle('hidden', hasDual);
    if (dualBarsEl) dualBarsEl.classList.toggle('hidden', !hasDual);

    if (hasDual) {
      const dlPct = Math.max(0, Math.min(100, Math.round(Number(data.downloadPct) || 0)));
      const instRaw = data.installPct;
      const instIndeterminate = Boolean(data.installIndeterminate);
      const instPct = Math.max(0, Math.min(100, Math.round(Number(instRaw) || 0)));
      if (dlBarEl) dlBarEl.style.transform = `scaleX(${(dlPct / 100).toFixed(4)})`;
      if (dlPctEl) dlPctEl.textContent = `${dlPct}%`;
      if (instBarEl) {
        instBarEl.classList.toggle('is-indeterminate', instIndeterminate);
        if (!instIndeterminate) {
          instBarEl.style.transform = `scaleX(${(instPct / 100).toFixed(4)})`;
        }
      }
      if (instPctEl) instPctEl.textContent = instIndeterminate ? 'Working…' : `${instPct}%`;
    }

    if (titleEl) titleEl.textContent = title;
    if (currentEl) currentEl.textContent = pct >= 100 && failed === 0 ? 'Complete' : currentName;
    if (pctEl) pctEl.textContent = total > 0 ? `${pct}% (${completed}/${total})` : `${pct}%`;
    if (barEl) barEl.style.transform = `scaleX(${(pct / 100).toFixed(4)})`;

    if (queueEl) {
      if (completed >= total && total > 0) {
        queueEl.textContent = failed > 0 ? 'Finished with issues' : 'Complete';
      } else if (pct >= 100) {
        queueEl.textContent = failed > 0 ? 'Finished with issues' : 'Complete';
      } else if (queuedCount > 0) {
        queueEl.textContent = nextItem
          ? `${queuedCount} in queue · Next: ${nextItem}`
          : `${queuedCount} remaining in queue`;
      } else {
        queueEl.textContent = 'Last item in queue';
      }
    }

    if (failEl) {
      if (failed > 0) {
        failEl.textContent = `${failed} failed`;
        failEl.classList.remove('hidden');
      } else {
        failEl.classList.add('hidden');
      }
    }
    if (dotEl) {
      dotEl.classList.toggle('has-fail', failed > 0);
    }
  };

  window.progressWidgetAPI?.onUpdate?.(applyPayload);
})();
