// Pairs: two permanent notes side by side. Either they spark a note that links both, or they don't.
import { encPath } from '../github.js';
import { h } from '../dom.js';
import { renderMarkdown } from '../markdown.js';
import * as store from '../store.js';

const SEEN = 'zk.pairsSeen';
const SEEN_MAX = 60;

const pairKey = (a, b) => [a.path, b.path].sort().join('|');

const readSeen = () => {
  try { return JSON.parse(localStorage.getItem(SEEN)) || []; } catch { return []; }
};

function remember(key) {
  const seen = [key, ...readSeen().filter((k) => k !== key)].slice(0, SEEN_MAX);
  try { localStorage.setItem(SEEN, JSON.stringify(seen)); } catch {}
}

const lower = (n) => n.links.map((l) => l.toLowerCase());

/** Already joined: either note links the other, or some third note links both (a synthesis exists). */
const joined = (a, b, all) => {
  const [ta, tb] = [a.title.toLowerCase(), b.title.toLowerCase()];
  if (lower(a).includes(tb) || lower(b).includes(ta)) return true;
  return all.some((n) => n !== a && n !== b && lower(n).includes(ta) && lower(n).includes(tb));
};

/** A random pair, preferring ones not seen lately and not already linked to each other. */
export function pickPair(notes = store.permanentNotes()) {
  if (notes.length < 2) return null;
  const seen = new Set(readSeen());
  const candidates = [];
  for (let i = 0; i < notes.length; i++) {
    for (let j = i + 1; j < notes.length; j++) {
      if (joined(notes[i], notes[j], notes)) continue;
      candidates.push([notes[i], notes[j]]);
    }
  }
  if (!candidates.length) return null;
  const fresh = candidates.filter(([a, b]) => !seen.has(pairKey(a, b)));
  const pool = fresh.length ? fresh : candidates;
  return pool[Math.floor(Math.random() * pool.length)];
}

export function pairsView(root) {
  const cards = h('div', { class: 'pair-cards' });
  const message = h('p', { class: 'empty', hidden: true });
  let pair = null;

  const resolveWiki = (title) => {
    const n = store.findByTitle(title);
    return n
      ? { exists: true, href: `#/note/${encPath(n.path)}` }
      : { exists: false, href: `#/new?title=${encodeURIComponent(title)}` };
  };

  const card = (note) =>
    h('article', { class: 'pair-card' },
      h('a', { class: 'pair-title', href: `#/note/${encPath(note.path)}` }, note.title),
      h('div', { class: 'prose pair-body' }, renderMarkdown(note.body.trim() || '(empty)', { resolveWiki })),
    );

  function show() {
    pair = pickPair();
    if (!pair) {
      cards.replaceChildren();
      message.hidden = false;
      message.textContent = store.permanentNotes().length < 2
        ? 'Two permanent notes are needed before pairs can be drawn.'
        : 'Every pair is already linked. Write some new notes.';
      writeBtn.disabled = true;
      return;
    }
    message.hidden = true;
    writeBtn.disabled = false;
    cards.replaceChildren(card(pair[0]), h('span', { class: 'pair-join', 'aria-hidden': 'true' }, '+'), card(pair[1]));
    cards.scrollTop = 0;
  }

  function next() {
    if (pair) remember(pairKey(pair[0], pair[1]));
    show();
  }

  function write() {
    if (!pair) return;
    remember(pairKey(pair[0], pair[1]));
    const titles = [pair[0].title, pair[1].title].map(encodeURIComponent).join('|');
    location.hash = `#/new?links=${titles}`;
  }

  const nextBtn = h('button', { type: 'button', class: 'quiet', onClick: next }, 'Next pair');
  const writeBtn = h('button', { type: 'button', class: 'primary', onClick: write }, 'Write the link');

  const onKey = (e) => {
    if (e.target?.closest?.('input, textarea, [contenteditable]')) return;
    if (e.key === 'ArrowRight' || e.key === 'n') next();
    else if (e.key === 'Enter') write();
  };
  document.addEventListener('keydown', onKey);

  root.replaceChildren(
    h('main', { class: 'view pairs' },
      h('header', { class: 'pairs-head' },
        h('h1', { class: 'page-heading' }, 'Pairs'),
        h('span', { class: 'hint-inline' }, 'What do these share?'),
      ),
      h('div', { class: 'pair-stack scroll' }, cards, message),
      h('div', { class: 'pairs-actions' }, nextBtn, writeBtn),
    ),
  );

  show();
  const unsubscribe = store.subscribe(() => {
    if (!pair) show(); // notes finished loading
  });
  if (!store.state.ready) store.loadCached().then(() => store.refresh());

  return () => {
    unsubscribe();
    document.removeEventListener('keydown', onKey);
  };
}
