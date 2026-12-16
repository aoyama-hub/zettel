// Talks to the local server (server/server.mjs) instead of GitHub, exposing the same surface as
// github.js so the store and views don't know the difference. Notes are files on the machine
// serving this page; the server commits them and pushes to GitHub as a backup.
import { getConfig } from './config.js';
import { assertFleetingPath } from './notefile.js';

class LocalError extends Error {
  constructor(message, status = 0, detail = '') {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

const token = () => getConfig()?.token || '';

async function request(method, route, { query = {}, body } = {}) {
  const url = new URL(`/api/${route}`, location.origin);
  for (const [k, v] of Object.entries(query)) if (v != null) url.searchParams.set(k, v);
  if (token()) url.searchParams.set('t', token());
  let res;
  try {
    res = await fetch(url, {
      method,
      cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new LocalError('The notes server is not responding. Is it running?');
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  const detail = data.message || '';
  if (res.status === 401) throw new LocalError('The notes server rejected the access token.', 401, detail);
  if (res.status === 404) throw new LocalError('Not found (404).', 404, detail);
  throw new LocalError(detail || `Server error ${res.status}`, res.status, detail);
}

/** Settings check: confirm the server is up and reachable with this token. */
export async function checkAccess() {
  const health = await request('GET', 'health');
  if (!health.ok) throw new LocalError('The notes server answered, but not with a healthy status.');
  await request('GET', 'tree'); // proves the token, if one is set
}

export async function listTree() {
  const { tree } = await request('GET', 'tree');
  return tree;
}

/** Content is addressed by path here, so the store's sha-keyed cache is filled from the tree listing. */
export const getBlob = async (sha, path) => (await getFile(path)).text;

export async function getBlobsBatch(shas, paths = []) {
  const out = new Map();
  await Promise.all(paths.map(async (path, i) => {
    const file = await getFile(path).catch(() => null);
    if (file) out.set(shas[i], file.text);
  }));
  return out;
}

export async function getFile(path) {
  const { sha, text } = await request('GET', 'file', { query: { path } });
  return { sha, text };
}

export async function putFile(path, text, sha, message) {
  const { sha: next } = await request('PUT', 'file', { body: { path, text, sha: sha || undefined, message } });
  return next;
}

export const deleteFile = (path, sha, message) => request('DELETE', 'file', { body: { path, sha, message } });

/** Same guard as the GitHub backend: nothing outside fleeting/ is ever removed automatically. */
export function deleteFleetingFile(path, sha, message) {
  assertFleetingPath(path);
  return deleteFile(path, sha, message);
}

export function commitCleanup(changes, message) {
  for (const c of changes) assertFleetingPath(c.path);
  return request('POST', 'commit', { body: { changes, message } });
}

/** Hand a board to md-stylizer by writing it to the shared drafts folder. Returns the file name. */
export const pushDraft = async (draft) => (await request('PUT', 'draft', { body: draft })).file;

export async function lastCommitDate(path, skipPrefix) {
  const { date } = await request('GET', 'history', { query: { path, skip: skipPrefix } });
  return date ? Date.parse(date) : null;
}
