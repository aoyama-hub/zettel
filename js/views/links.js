// Where a [[wikilink]] leads: the note with that title, or a new note that will have it.
import { encPath } from '../storage.js';
import { findByTitle } from '../store.js';

export function resolveWiki(title) {
  const n = findByTitle(title);
  return n
    ? { exists: true, href: `#/note/${encPath(n.path)}` }
    : { exists: false, href: `#/new?title=${encodeURIComponent(title)}` };
}
