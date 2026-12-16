// Picks where the notes live. Served by the local server (server/server.mjs), the app talks to the
// filesystem through it; served from anywhere else, such as GitHub Pages, it talks to the GitHub API.
// Both modules expose the same surface, so nothing downstream knows which one it got.
const local = await fetch('/api/health', { cache: 'no-store' })
  .then((r) => (r.ok ? r.json() : null))
  .catch(() => null);

export const isLocal = Boolean(local?.ok);
export const serverInfo = local || null;

const backend = isLocal ? await import('./local.js') : await import('./github.js');

export const {
  checkAccess,
  listTree,
  getBlob,
  getBlobsBatch,
  getFile,
  putFile,
  deleteFile,
  deleteFleetingFile,
  commitCleanup,
  pushDraft,
  lastCommitDate,
} = backend;

export { encPath, gitBlobSha, isExistsError } from './notefile.js';
