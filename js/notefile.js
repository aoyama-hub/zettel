// What both storage backends (github.js and local.js) need to know about a note file.

export const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');

/** Git blob sha for text content, matching what GitHub and the local server compute. */
export async function gitBlobSha(text) {
  const bytes = new TextEncoder().encode(text);
  const header = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(header.length + bytes.length);
  all.set(header);
  all.set(bytes, header.length);
  const digest = await crypto.subtle.digest('SHA-1', all);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** True when a create failed because the path already exists. */
export const isExistsError = (e) => e.status === 422 && /sha/i.test(e.detail);

// ---- Deletion safety ----
// The app only ever removes notes automatically from fleeting/. Permanent and literature notes are never
// deleted by any automatic path; both backends make this check themselves, so no caller can get around it.
const FLEETING_PATH = /^fleeting\/[^/]+\.md$/;

export function assertFleetingPath(path) {
  if (!FLEETING_PATH.test(path)) throw new Error(`Refusing to remove ${path}: only fleeting notes can be removed.`);
}
