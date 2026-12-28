const { contextBridge, ipcRenderer } = require('electron');

const activeHudSubs = new Map();

function subscribeHudChannel(channel, callback) {
  if (typeof callback !== 'function') return () => {};
  let channelMap = activeHudSubs.get(channel);
  if (!channelMap) {
    channelMap = new Map();
    activeHudSubs.set(channel, channelMap);
  }
  const existing = channelMap.get(callback);
  if (existing) {
    existing.refCount += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      existing.release();
    };
  }

  let active = true;
  const listener = (_event, payload) => {
    if (!active) return;
    try {
      callback(payload);
    } catch {}
  };

  const entry = {
    refCount: 1,
    release: () => {
      if (!active) return;
      entry.refCount -= 1;
      if (entry.refCount > 0) return;
      active = false;
      try { ipcRenderer.removeListener(channel, listener); } catch {}
      const map = activeHudSubs.get(channel);
      if (map && map.get(callback) === entry) {
        map.delete(callback);
        if (map.size === 0) activeHudSubs.delete(channel);
      }
    }
  };

  channelMap.set(callback, entry);
  ipcRenderer.on(channel, listener);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    entry.release();
  };
}

contextBridge.exposeInMainWorld('hudBridge', {
  onOverlayPayload: (callback) => subscribeHudChannel('hud:payload', callback),
  onNetPayload: (callback) => subscribeHudChannel('hud:netPayload', callback),
  notifySize: (size) => {
    if (!size || typeof size !== 'object') return;
    const width = Number(size.width);
    const height = Number(size.height);
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      ipcRenderer.send('hud:resize', {
        width,
        height,
        force: Boolean(size.force)
      });
    }
  }
});
