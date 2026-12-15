// Talks to the local server (server/server.mjs) instead of GitHub, exposing the same surface as
// github.js so the store and views don't know the difference. Notes are files on the machine
// serving this page; the server commits them and pushes to GitHub as a backup.
import { getConfig } from './config.js';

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

export const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');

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

const FLEETING_PATH = /^fleeting\/[^/]+\.md$/;

/** Same guard as the GitHub backend: nothing outside fleeting/ is ever removed automatically. */
export function deleteFleetingFile(path, sha, message) {
  if (!FLEETING_PATH.test(path)) throw new LocalError(`Refusing to remove ${path}: only fleeting notes can be removed.`);
  return deleteFile(path, sha, message);
}

export async function gitBlobSha(text) {
  const bytes = new TextEncoder().encode(text);
  const header = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(header.length + bytes.length);
  all.set(header);
  all.set(bytes, header.length);
  const digest = await crypto.subtle.digest('SHA-1', all);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function commitCleanup(changes, message) {
  for (const change of changes) {
    if (!FLEETING_PATH.test(change.path)) {
      throw new LocalError(`Refusing to remove ${change.path}: only fleeting notes can be removed.`);
    }
  }
  return request('POST', 'commit', { body: { changes, message } });
}

export const commitNotes = (writes, message) =>
  request('POST', 'commit', { body: { changes: writes.map(({ path, content }) => ({ path, content })), message } });

/** Hand a board to md-stylizer by writing it to the shared drafts folder. Returns the file name. */
export const pushDraft = async (draft) => (await request('PUT', 'draft', { body: draft })).file;

export async function lastCommitDate(path, skipPrefix) {
  const { date } = await request('GET', 'history', { query: { path, skip: skipPrefix } });
  return date ? Date.parse(date) : null;
}

export const isExistsError = (e) => e.status === 422 && /sha/i.test(e.detail);
