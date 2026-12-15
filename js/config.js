const KEY = 'zk.config';

// Set once at startup from storage.js. Importing it here would make a cycle, so app.js passes it in.
let localMode = false;
export const setLocalMode = (value) => { localMode = value; };
export const isLocalMode = () => localMode;

const stored = () => {
  try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; }
};

export function getConfig() {
  const c = stored();
  // Served by the local server: the notes are on that machine, so there is nothing to configure.
  // A token is only needed when the server was started with one.
  if (localMode) return { local: true, token: c?.token || '', owner: 'local', repo: 'notes', branch: 'local' };
  if (c && c.token && c.owner && c.repo) return { ...c, branch: c.branch || 'main' };
  return null;
}

export function setConfig(c) {
  localStorage.setItem(KEY, JSON.stringify(c));
  persistStorage();
}

/** Ask the browser not to evict this site's storage (token, outbox, drafts) under storage pressure. */
export function persistStorage() {
  navigator.storage?.persist?.().catch(() => {});
}
