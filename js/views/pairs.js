// Pairs: two permanent notes side by side. Either they spark a note that links both, or they don't.
import * as gh from '../github.js';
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
export const joined = (a, b, all) => {
  const [ta, tb] = [a.title.toLowerCase(), b.title.toLowerCase()];
  if (lower(a).includes(tb) || lower(b).includes(ta)) return true;
  return all.some((n) => n !== a && n !== b && lower(n).includes(ta) && lower(n).includes(tb));
};

// Pairs ranked by the weekly sweep (pairs/suggested.json, written by the notes repo's workflow).
// Missing or stale, the draw simply falls back to random.
let suggested = [];
let suggestedAt = '';

export async function loadSuggestions() {
  try {
    const { text } = await gh.getFile('pairs/suggested.json');
    const data = JSON.parse(text);
    suggested = Array.isArray(data.pairs) ? data.pairs : [];
    suggestedAt = data.generated_at || '';
  } catch {
    suggested = []; // no sweep yet, or it couldn't be read
  }
  return suggested.length;
}

let pairQuestions = [];

/** The best-scoring suggested pair still worth showing, if there is one. */
function topSuggestion(notes) {
  const seen = new Set(readSeen());
  const byTitle = new Map(notes.map((n) => [n.title.toLowerCase(), n]));
  for (const entry of suggested) {
    const a = byTitle.get(String(entry.a).toLowerCase());
    const b = byTitle.get(String(entry.b).toLowerCase());
    if (!a || !b || a === b) continue;
    if (seen.has(pairKey(a, b))) continue;
    pairQuestions = Array.isArray(entry.questions) ? entry.questions : [];
    return [a, b];
  }
  return null;
}

/** A pair to show: the best ranked one, else random among those not seen lately. */
export function pickPair(notes = store.permanentNotes()) {
  if (notes.length < 2) return null;
  pairQuestions = [];
  const ranked = topSuggestion(notes);
  if (ranked) return ranked;
  const seen = new Set(readSeen());
  const candidates = [];
  for (let i = 0; i < notes.length; i++) {
    for (let j = i + 1; j < notes.length; j++) candidates.push([notes[i], notes[j]]);
  }
  if (!candidates.length) return null;
  const fresh = candidates.filter(([a, b]) => !seen.has(pairKey(a, b)));
  const pool = fresh.length ? fresh : candidates;
  return pool[Math.floor(Math.random() * pool.length)];
}

export function pairsView(root) {
  const cards = h('div', { class: 'pair-cards' });
  const source = h('span', { class: 'hint-inline' }, 'What do these share?');
  const nudgeList = h('ul', { class: 'nudge-list', hidden: true });
  // Questions stay behind a tap: read the notes first, and only then take a prompt.
  const nudge = h('button', {
    type: 'button',
    class: 'quiet nudge',
    hidden: true,
    onClick: () => {
      nudgeList.hidden = !nudgeList.hidden;
      nudge.textContent = nudgeList.hidden ? 'Nudge' : 'Hide nudge';
    },
  }, 'Nudge');
  const message = h('p', { class: 'empty', hidden: true });
  let pair = null;

  const resolveWiki = (title) => {
    const n = store.findByTitle(title);
    return n
      ? { exists: true, href: `#/note/${gh.encPath(n.path)}` }
      : { exists: false, href: `#/new?title=${encodeURIComponent(title)}` };
  };

  const card = (note) =>
    h('article', { class: 'pair-card' },
      h('a', { class: 'pair-title', href: `#/note/${gh.encPath(note.path)}` }, note.title),
      h('div', { class: 'prose pair-body' }, renderMarkdown(note.body.trim() || '(empty)', { resolveWiki })),
    );

  function show() {
    pair = pickPair();
    if (!pair) {
      cards.replaceChildren();
      nudge.hidden = true;
      nudgeList.hidden = true;
      message.hidden = false;
      message.textContent = 'Two permanent notes are needed before pairs can be drawn.';
      writeBtn.disabled = true;
      return;
    }
    message.hidden = true;
    writeBtn.disabled = false;
    nudgeList.hidden = true;
    nudge.textContent = 'Nudge';
    nudge.hidden = !pairQuestions.length;
    nudgeList.replaceChildren(...pairQuestions.map((q) => h('li', {}, q)));
    const already = joined(pair[0], pair[1], store.permanentNotes());
    cards.replaceChildren(
      card(pair[0]),
      h('span', { class: `pair-join${already ? ' pair-linked' : ''}` }, already ? 'already connected' : '+'),
      card(pair[1]),
    );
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
        source,
      ),
      h('div', { class: 'pair-stack scroll' }, cards, nudgeList, message),
      h('div', { class: 'pairs-actions' }, nextBtn, nudge, writeBtn),
    ),
  );

  show();
  loadSuggestions().then((count) => {
    if (!count) return;
    const days = suggestedAt ? Math.floor((Date.now() - Date.parse(suggestedAt)) / 86400000) : null;
    source.textContent = `${count} ranked · ${days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days}d ago`}`;
    if (!pair) show();
  });
  const unsubscribe = store.subscribe(() => {
    if (!pair) show(); // notes finished loading
  });
  if (!store.state.ready) store.loadCached().then(() => store.refresh());

  return () => {
    unsubscribe();
    document.removeEventListener('keydown', onKey);
  };
}
