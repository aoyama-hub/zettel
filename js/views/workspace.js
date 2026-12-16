// The wide-screen layout: a ribbon of icons, the note lists in a sidebar that stays put, and the open screens
// as tabs. It only adds to what is on the page; the screens themselves are the ones a phone gets.
import { h } from '../dom.js';
import { encPath } from '../storage.js';
import * as store from '../store.js';
import { lastTab, listView, markCurrent } from './list.js';
import { ribbon } from './nav.js';
import { openPalette } from './palette.js';

const TABS = 'zk.tabs';
const SIDEBAR = 'zk.sidebar';
const HOME = '#/';
const [MIN_WIDTH, MAX_WIDTH] = [200, 480];

const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const modKey = (e) => (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey;
const mod = (key) => (mac ? `⌘${key}` : `Ctrl+${key}`);
const alt = (key) => (mac ? `⌥${key}` : `Alt+${key}`);

const SCREENS = { '/pairs': 'Pairs', '/draft': 'Draft', '/capture': 'Capture', '/settings': 'Settings', '/archive': 'Archive' };

/** The same note is the same tab, whether or not the address says which fleeting note it came from. */
const keyOf = (hash) => hash.replace(/^(#\/note\/[^?]*)\?.*$/, '$1');

const read = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch { return fallback; }
};
const save = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
};

function titleOf(hash) {
  const [path, query = ''] = hash.slice(1).split('?');
  const params = new URLSearchParams(query);
  if (SCREENS[path]) return SCREENS[path];
  if (path === '/new') return params.get('title') || store.state.notes.get(params.get('from'))?.firstLine || 'New note';
  try {
    if (path.startsWith('/ref/')) return decodeURIComponent(path.slice('/ref/'.length)) || 'New reference';
    if (path.startsWith('/note/')) {
      const notePath = decodeURIComponent(path.slice('/note/'.length));
      return store.state.notes.get(notePath)?.title || notePath.split('/').pop().replace(/\.md$/, '');
    }
  } catch {} // a mistyped address
  return 'New tab';
}

/** The tab that was in front last time, to start on. */
export function lastOpen() {
  const { tabs = [], active = 0 } = read(TABS, {});
  return tabs[active] || HOME;
}

const go = (hash) => { location.hash = hash; };
const newNote = () => `#/new?id=${Date.now()}`; // so each new note is a tab of its own

export function createWorkspace(root, viewHost) {
  const before = read(TABS, {});
  const tabs = (before.tabs?.length ? before.tabs : [HOME]).map((hash) => ({ hash, scroll: 0 }));
  let active = Math.min(before.active || 0, tabs.length - 1);
  let inNewTab = false; // the next address opens beside the current tab instead of in it
  let closing = false; // the screen about to go away belongs to a tab that is already gone

  const side = read(SIDEBAR, { open: true, width: 270 });

  // ---- tabs ----

  const strip = h('div', { class: 'ws-tabs', role: 'tablist', 'aria-label': 'Open notes' });

  function renderTabs() {
    strip.replaceChildren(
      ...tabs.map((tab, i) => {
        const title = titleOf(tab.hash);
        return h('div', {
          class: `ws-tab${i === active ? ' active' : ''}`,
          title,
          onMousedown: (e) => { if (e.button === 1) e.preventDefault(); }, // no autoscroll
          onAuxclick: (e) => { if (e.button === 1) close(i); },
        },
          h('button', { type: 'button', class: 'ws-tab-name', role: 'tab', 'aria-selected': String(i === active), onClick: () => go(tab.hash) }, title),
          h('button', { type: 'button', class: 'ws-tab-close', 'aria-label': `Close ${title}`, onClick: () => close(i) }, '×'));
      }),
      h('button', { type: 'button', class: 'ws-tab-add', 'aria-label': 'New tab', title: `New tab (${alt('T')})`, onClick: () => open(HOME, true) }, '+'),
    );
    document.title = tabs[active].hash === HOME ? 'Zettel' : `${titleOf(tabs[active].hash)} · Zettel`;
  }

  const remember = () => save(TABS, { tabs: tabs.map((t) => t.hash), active });

  function open(hash, newTab = false) {
    if (keyOf(hash) === keyOf(location.hash || HOME)) return;
    inNewTab = newTab;
    go(hash);
  }

  function close(i) {
    const current = i === active;
    tabs.splice(i, 1);
    if (!tabs.length) tabs.push({ hash: HOME, scroll: 0 });
    if (i < active || active >= tabs.length) active = Math.max(0, active - 1);
    remember();
    renderTabs();
    if (!current || tabs[active].hash === location.hash) return;
    closing = true;
    go(tabs[active].hash);
  }

  /** A note was saved for the first time, renamed, or finished with its original: its tab follows it. */
  function onMoved({ detail: { from, to } }) {
    const tab = tabs.find((t) => keyOf(t.hash) === keyOf(from));
    if (!tab) return;
    tab.hash = to;
    remember();
    renderTabs();
    markCurrent(sidebar);
    if (location.hash === from) location.replace(to); // came back to it before the move was finished
  }

  // ---- sidebar ----

  const sidebar = h('div', { class: 'ws-side' });
  const grip = h('div', {
    class: 'ws-grip',
    'aria-hidden': 'true',
    onPointerdown: (e) => {
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      const edge = e.clientX - side.width;
      const move = (m) => {
        side.width = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, m.clientX - edge));
        applySidebar();
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('lostpointercapture', () => {
        grip.removeEventListener('pointermove', move);
        save(SIDEBAR, side);
      }, { once: true });
    },
  });

  let closeList = null;
  function showList(tab) {
    closeList?.();
    closeList = listView(sidebar, { tab, onTab: showList });
  }

  function applySidebar() {
    root.style.setProperty('--side-w', `${side.width}px`);
    root.classList.toggle('side-closed', !side.open);
  }

  function toggleSidebar(on = !side.open) {
    side.open = on;
    save(SIDEBAR, side);
    applySidebar();
  }

  function findInNotes() {
    if (root.classList.contains('own-picker')) return viewHost.querySelector('.search').focus();
    toggleSidebar(true);
    sidebar.querySelector('.search').select();
  }

  // ---- going places ----

  const commands = [
    { label: 'New note', hint: alt('N'), run: () => open(newNote(), true) },
    { label: 'Capture a fleeting note', hint: alt('C'), run: (newTab) => open('#/capture', newTab) },
    { label: 'Go to a note', hint: mod('O'), run: () => switcher() },
    { label: 'Search in notes', hint: mod('Shift+F'), run: findInNotes },
    { label: 'Show or hide the sidebar', hint: mod('\\'), run: () => toggleSidebar() },
    { label: 'New tab', hint: alt('T'), run: () => open(HOME, true) },
    { label: 'Close tab', hint: alt('W'), run: () => close(active) },
    { label: 'Open Pairs', run: (newTab) => open('#/pairs', newTab) },
    { label: 'Open Draft', run: (newTab) => open('#/draft', newTab) },
    { label: 'Open Archive', run: (newTab) => open('#/archive', newTab) },
    { label: 'Open Settings', run: (newTab) => open('#/settings', newTab) },
  ];

  const commandPalette = () => openPalette({
    placeholder: 'Type a command',
    search: (q) => commands.filter((c) => c.label.toLowerCase().includes(q.toLowerCase())),
  });

  function switcher() {
    const stamp = (n) => String(n.fm.updated_at || n.fm.created_at || '');
    const place = (label, hash, hint) => ({ label, hint, name: label.toLowerCase(), run: (newTab) => open(hash, newTab) });
    const places = [
      ...store.permanentNotes().sort((a, b) => stamp(b).localeCompare(stamp(a))).map((n) => place(n.title, `#/note/${encPath(n.path)}`)),
      ...store.references().map((g) => place(g.name, `#/ref/${encodeURIComponent(g.name)}`, 'Reference')),
    ];
    openPalette({
      placeholder: 'Find or create a note',
      search: (query) => {
        if (!query) return places;
        const q = query.toLowerCase();
        const words = q.split(/\s+/);
        const found = places.filter((p) => words.every((w) => p.name.includes(w)));
        found.sort((a, b) => b.name.startsWith(q) - a.name.startsWith(q));
        if (found.some((p) => p.name === q)) return found;
        // The offer to create it stays in view however many notes match.
        return [...found.slice(0, 11), place(query, `${newNote()}&title=${encodeURIComponent(query)}`, 'Create note')];
      },
    });
  }

  function shortcut(e) {
    if (modKey(e)) {
      const key = e.key.toLowerCase();
      if (e.shiftKey) return key === 'f' ? findInNotes : null;
      return { o: switcher, p: commandPalette, '\\': () => toggleSidebar() }[key];
    }
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
    // By position: with Option held, a Mac reports a symbol rather than the letter.
    if (/^Digit[1-9]$/.test(e.code)) {
      const tab = tabs[e.code.slice(5) - 1];
      return tab && (() => go(tab.hash));
    }
    return {
      KeyN: () => open(newNote(), true),
      KeyC: () => open('#/capture'),
      KeyT: () => open(HOME, true),
      KeyW: () => close(active),
    }[e.code];
  }

  function onKey(e) {
    const run = !e.isComposing && shortcut(e);
    if (!run) return;
    e.preventDefault();
    run();
  }

  /** Ctrl/Cmd-click or middle-click on one of the app's links opens it in a new tab here, not in the browser. */
  function onLink(e) {
    const link = e.target.closest?.('a[href^="#/"]');
    if (!link || e.defaultPrevented) return;
    if (!(e.type === 'auxclick' ? e.button === 1 : mac ? e.metaKey : e.ctrlKey)) return;
    e.preventDefault();
    open(link.getAttribute('href'), true);
  }

  // ---- the page ----

  const bar = h('nav', { class: 'ws-ribbon', 'aria-label': 'Main' });
  root.classList.add('wide');
  root.prepend(bar, sidebar, grip, strip);
  applySidebar();
  showList(lastTab());

  document.addEventListener('keydown', onKey);
  root.addEventListener('click', onLink);
  root.addEventListener('auxclick', onLink);
  window.addEventListener('zettel:moved', onMoved);
  const unsubscribe = store.subscribe(renderTabs);

  const scroller = () => viewHost.querySelector('.reader, .scroll');

  return {
    showList,

    /** Called before the current screen goes away. */
    leaving() {
      if (!closing) tabs[active].scroll = scroller()?.scrollTop || 0;
      closing = false;
    },

    /** Called once the new screen is up. */
    arrived(hash) {
      const found = tabs.findIndex((t) => keyOf(t.hash) === keyOf(hash));
      if (found >= 0) active = found;
      else if (inNewTab && tabs[active].hash !== HOME) tabs.splice(++active, 0, { scroll: 0 });
      else tabs[active] = { scroll: 0 };
      tabs[active].hash = hash;
      inNewTab = false;
      if (scroller()) scroller().scrollTop = tabs[active].scroll;

      const path = hash.slice(1).split('?')[0];
      root.classList.toggle('own-picker', path === '/draft'); // the board lists the notes itself
      bar.replaceChildren(...ribbon(path, {
        sidebar: ['Show or hide the sidebar', mod('\\'), () => toggleSidebar()],
        switcher: ['Go to a note', mod('O'), switcher],
        newNote: ['New note', alt('N'), () => open(newNote(), true)],
      }));
      remember();
      renderTabs();
      markCurrent(sidebar);
      strip.children[active].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    },

    /** What an empty tab shows. */
    home() {
      const row = (label, keys, run) =>
        h('li', {}, h('button', { type: 'button', class: 'quiet', onClick: run }, label), h('kbd', {}, keys));
      viewHost.replaceChildren(h('main', { class: 'view ws-home' },
        h('ul', {},
          row('Write a new note', alt('N'), () => open(newNote())),
          row('Capture a fleeting note', alt('C'), () => open('#/capture')),
          row('Go to a note', mod('O'), switcher),
          row('All commands', mod('P'), commandPalette))));
    },

    destroy() {
      closeList();
      unsubscribe();
      document.removeEventListener('keydown', onKey);
      root.removeEventListener('click', onLink);
      root.removeEventListener('auxclick', onLink);
      window.removeEventListener('zettel:moved', onMoved);
      root.classList.remove('wide', 'side-closed', 'own-picker');
      document.title = 'Zettel';
      for (const el of [bar, sidebar, grip, strip]) el.remove();
    },
  };
}
